import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, type OrgRole } from '@neqtra/database';
import { ConflictError, ForbiddenError, NotFoundError, sha256 } from '@neqtra/shared';
import { hasPermission } from '@neqtra/types';
import {
  rejectDuringImpersonation,
  requireAuth,
  requirePermission,
  requireTenantContext,
  type AuthenticatedRequest,
} from '../../middleware/auth.js';
import { realtimeBus } from '../../lib/realtime.js';
import { notifyMembers } from '../notifications/notify.js';
import {
  assertOwnerWouldRemain,
  revokeIneligibleMemberApiKeys,
  revokeStaleMemberInvitations,
  withOrgOwnershipLock,
} from '../../lib/org-ownership.js';
import { acceptInvitationInTx, findUsableInvitation, invitationPublicSelect } from '../../lib/invitations.js';
import { enforcePlanQuota } from '../../lib/plan-limits.js';

export const teamRouter = Router();

const ORG_ROLES = [
  'ORG_OWNER',
  'AGENCY_ADMIN',
  'SALES_MANAGER',
  'SALES_REP',
  'VIEWER',
] as const;

/** ORG_ROLES is ordered most → least privileged; true if role a ranks above role b. */
const outranks = (a: string, b: string) =>
  ORG_ROLES.indexOf(a as (typeof ORG_ROLES)[number]) < ORG_ROLES.indexOf(b as (typeof ORG_ROLES)[number]);

function assertNoUpwardRoleChange(actorRole: string, ...roles: string[]): void {
  if (roles.some((r) => outranks(r, actorRole))) {
    throw new ForbiddenError('You cannot assign or manage a role above your own');
  }
}

/**
 * POST /api/v1/team/invitations/accept
 * Authenticated user accepts an invitation token (does not require X-Organization-Id header yet).
 */
teamRouter.post(
  '/invitations/accept',
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { token } = z.object({ token: z.string().min(10) }).parse(req.body);
      const invitation = await findUsableInvitation(token);
      if (invitation.email.toLowerCase() !== req.auth!.email.toLowerCase()) {
        throw new ForbiddenError('This invitation was issued for a different email address');
      }
      const member = await withOrgOwnershipLock(invitation.organizationId, (tx) =>
        acceptInvitationInTx(tx, invitation, req.auth!.userId)
      );

      realtimeBus.emit(invitation.organizationId, 'team.updated', {
        action: 'member_joined',
        userId: req.auth!.userId,
      });
      await notifyMembers({
        organizationId: invitation.organizationId,
        workspaceId: null,
        permission: 'org:members:manage',
        exceptUserId: req.auth!.userId,
        type: 'TEAM',
        title: 'Someone joined your team',
        body: `${req.auth!.email} accepted the invitation.`,
        linkUrl: '/app/team',
      });

      res.json({
        success: true,
        data: {
          member,
          organization: invitation.organization,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/team/invitations/preview?token=
 * Public: what the invite link is for, so the accept page can explain it. Only the token holder can ask.
 */
teamRouter.get('/invitations/preview', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.query);
    const inv = await findUsableInvitation(token);
    res.json({
      success: true,
      data: { email: inv.email, role: inv.role, organizationName: inv.organization.name, expiresAt: inv.expiresAt },
    });
  } catch (err) {
    next(err);
  }
});

teamRouter.use(requireAuth, requireTenantContext);

/**
 * GET /api/v1/team
 * Lists organization members with real workload counts (assigned leads & open conversations)
 * and pending invitations.
 */
teamRouter.get(
  '/',
  requirePermission('org:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = req.tenant!.organizationId;
      const [members, invitations] = await Promise.all([
        prisma.organizationMember.findMany({
          where: { organizationId },
          include: {
            user: {
              select: {
                id: true,
                email: true,
                fullName: true,
                avatarUrl: true,
                lastLoginAt: true,
                twoFactorEnabledAt: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.teamInvitation.findMany({
          where: { organizationId, status: 'PENDING', expiresAt: { gt: new Date() } },
          select: invitationPublicSelect,
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      const workloads = await Promise.all(
        members.map(async (m) => {
          const [assignedLeads, openConversations] = await Promise.all([
            prisma.lead.count({
              where: { organizationId, ownerId: m.userId, deletedAt: null },
            }),
            prisma.conversation.count({
              where: {
                organizationId,
                assignedToId: m.userId,
                status: { notIn: ['ARCHIVED', 'CLOSED', 'RESOLVED'] },
              },
            }),
          ]);
          return {
            id: m.id,
            role: m.role,
            joinedAt: m.joinedAt,
            user: { ...m.user, twoFactorEnabledAt: undefined, twoFactorEnabled: Boolean(m.user.twoFactorEnabledAt) },
            workload: { assignedLeads, openConversations },
          };
        })
      );

      res.json({
        success: true,
        data: {
          members: workloads,
          invitations,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/team/invitations
 */
teamRouter.post(
  '/invitations',
  requirePermission('org:members:manage'),
  // An impersonating admin must not mint a standing invitation (e.g. to their own email).
  rejectDuringImpersonation,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          email: z.string().trim().email().toLowerCase(),
          role: z.enum(ORG_ROLES).default('SALES_REP'),
        })
        .parse(req.body);

      const organizationId = req.tenant!.organizationId;
      assertNoUpwardRoleChange(req.tenant!.role, input.role);

      const existingMember = await prisma.organizationMember.findFirst({
        where: { organizationId, user: { email: input.email } },
      });
      if (existingMember) {
        throw new ConflictError('This user is already a member of the organization');
      }

      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = sha256(rawToken);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const invitation = await prisma.$transaction(async (tx) => {
        // Re-evaluating quota under row/advisory lock prevents concurrent invite races past maxUsers.
        const existingForEmail = await tx.teamInvitation.count({
          where: { organizationId, email: input.email, status: 'PENDING', expiresAt: { gt: new Date() } },
        });
        if (existingForEmail === 0) {
          await enforcePlanQuota(tx, organizationId, 'users');
        }
        await tx.teamInvitation.updateMany({
          where: { organizationId, email: input.email, status: 'PENDING' },
          data: { status: 'REVOKED' },
        });
        return tx.teamInvitation.create({
          select: invitationPublicSelect,
          data: {
            organizationId,
            email: input.email,
            role: input.role as OrgRole,
            tokenHash,
            invitedById: req.auth!.userId,
            expiresAt,
          },
        });
      });

      await prisma.auditLog.create({
        data: {
          organizationId,
          userId: req.auth!.userId,
          action: 'TEAM_INVITATION_CREATED',
          resource: 'TeamInvitation',
          resourceId: invitation.id,
          details: { email: input.email, role: input.role },
        },
      });

      res.status(201).json({
        success: true,
        data: {
          invitation,
          // Returned once so the admin can share or email the invite link
          inviteToken: rawToken,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

teamRouter.delete(
  '/invitations/:id',
  requirePermission('org:members:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const inv = await prisma.teamInvitation.findFirst({
        where: {
          id: String(req.params.id),
          organizationId: req.tenant!.organizationId,
        },
      });
      if (!inv) throw new NotFoundError('TeamInvitation');

      const revoked = await prisma.teamInvitation.updateMany({
        where: { id: inv.id, status: 'PENDING' },
        data: { status: 'REVOKED' },
      });
      if (revoked.count) {
        await prisma.auditLog.create({
          data: {
            organizationId: req.tenant!.organizationId,
            userId: req.auth!.userId,
            action: 'TEAM_INVITATION_REVOKED',
            resource: 'TeamInvitation',
            resourceId: inv.id,
            details: { email: inv.email, role: inv.role },
          },
        });
      }

      res.json({ success: true, data: { revoked: true } });
    } catch (err) {
      next(err);
    }
  }
);

teamRouter.patch(
  '/members/:memberId',
  requirePermission('org:members:manage'),
  rejectDuringImpersonation,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { role } = z.object({ role: z.enum(ORG_ROLES) }).parse(req.body);
      const organizationId = req.tenant!.organizationId;

      const updated = await withOrgOwnershipLock(organizationId, async (tx) => {
        const member = await tx.organizationMember.findFirst({
          where: { id: String(req.params.memberId), organizationId },
        });
        if (!member) throw new NotFoundError('OrganizationMember');
        // Blocks e.g. AGENCY_ADMIN → ORG_OWNER on itself, and touching members ranked above the actor.
        assertNoUpwardRoleChange(req.tenant!.role, role, member.role);
        if (role !== 'ORG_OWNER') {
          await assertOwnerWouldRemain(tx, organizationId, member.role, () =>
            new ForbiddenError('Cannot demote the last Organization Owner')
          );
        }
        const nextMember = await tx.organizationMember.update({
          where: { id: member.id },
          data: { role: role as OrgRole },
          include: { user: { select: { id: true, email: true, fullName: true } } },
        });
        await revokeStaleMemberInvitations(tx, {
          organizationId,
          userId: member.userId,
          newRole: role,
        });
        await revokeIneligibleMemberApiKeys(tx, {
          organizationId,
          userId: member.userId,
          newRole: role,
          actorUserId: req.auth!.userId,
          reason: 'MEMBER_ROLE_DOWNGRADED',
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            userId: req.auth!.userId,
            action: 'TEAM_MEMBER_ROLE_CHANGED',
            resource: 'OrganizationMember',
            resourceId: member.id,
            details: { targetUserId: member.userId, from: member.role, to: role },
          },
        });
        return nextMember;
      });

      realtimeBus.emit(organizationId, 'team.updated', {
        action: 'role_updated',
        memberId: updated.id,
        role: updated.role,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

teamRouter.delete(
  '/members/:memberId',
  requirePermission('org:members:manage'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const organizationId = req.tenant!.organizationId;
      const member = await withOrgOwnershipLock(organizationId, async (tx) => {
        const target = await tx.organizationMember.findFirst({
          where: { id: String(req.params.memberId), organizationId },
        });
        if (!target) throw new NotFoundError('OrganizationMember');
        assertNoUpwardRoleChange(req.tenant!.role, target.role);
        await assertOwnerWouldRemain(tx, organizationId, target.role, () =>
          new ForbiddenError('Cannot remove the last Organization Owner')
        );
        await tx.organizationMember.delete({ where: { id: target.id } });
        await revokeStaleMemberInvitations(tx, {
          organizationId,
          userId: target.userId,
          newRole: null,
        });
        await revokeIneligibleMemberApiKeys(tx, {
          organizationId,
          userId: target.userId,
          newRole: null,
          actorUserId: req.auth!.userId,
          reason: 'MEMBER_REMOVED',
        });
        await tx.auditLog.create({
          data: {
            organizationId,
            userId: req.auth!.userId,
            action: 'TEAM_MEMBER_REMOVED',
            resource: 'OrganizationMember',
            resourceId: target.id,
            details: { targetUserId: target.userId, role: target.role },
          },
        });
        return target;
      });

      realtimeBus.emit(organizationId, 'team.updated', {
        action: 'member_removed',
        memberId: member.id,
      });

      res.json({ success: true, data: { removed: true } });
    } catch (err) {
      next(err);
    }
  }
);
