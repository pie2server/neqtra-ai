export * from './inbox-search.js';

export enum OrganizationRole {
  ORG_OWNER = 'ORG_OWNER',
  AGENCY_ADMIN = 'AGENCY_ADMIN',
  SALES_MANAGER = 'SALES_MANAGER',
  SALES_REP = 'SALES_REP',
  VIEWER = 'VIEWER',
}

export type Permission =
  | 'org:read'
  | 'org:write'
  | 'org:billing'
  | 'org:members:manage'
  | 'workspace:read'
  | 'workspace:write'
  | 'workspace:delete'
  | 'inbox:read'
  | 'inbox:reply'
  | 'inbox:assign'
  | 'inbox:approve'
  | 'leads:read'
  | 'leads:write'
  | 'leads:import'
  | 'leads:export'
  | 'agents:read'
  | 'agents:write'
  | 'agents:activate'
  | 'integrations:read'
  | 'integrations:manage'
  | 'workflows:read'
  | 'workflows:write'
  | 'knowledge:read'
  | 'knowledge:write'
  | 'meetings:read'
  | 'meetings:write'
  | 'analytics:read'
  | 'voice:read'
  | 'voice:calls:control'
  | 'voice:numbers:manage'
  | 'voice:consent:manage'
  | 'voice:campaigns:write'
  | 'voice:settings:manage'
  | 'apikeys:manage'
  | 'platform:admin';

export const ROLE_PERMISSIONS: Record<OrganizationRole, Permission[]> = {
  [OrganizationRole.ORG_OWNER]: [
    'org:read',
    'org:write',
    'org:billing',
    'org:members:manage',
    'workspace:read',
    'workspace:write',
    'workspace:delete',
    'inbox:read',
    'inbox:reply',
    'inbox:assign',
    'inbox:approve',
    'leads:read',
    'leads:write',
    'leads:import',
    'leads:export',
    'agents:read',
    'agents:write',
    'agents:activate',
    'integrations:read',
    'integrations:manage',
    'workflows:read',
    'workflows:write',
    'knowledge:read',
    'knowledge:write',
    'meetings:read',
    'meetings:write',
    'analytics:read',
    'voice:read', 'voice:calls:control', 'voice:numbers:manage', 'voice:consent:manage', 'voice:campaigns:write', 'voice:settings:manage',
    'apikeys:manage',
  ],
  [OrganizationRole.AGENCY_ADMIN]: [
    'org:read',
    'org:members:manage',
    'workspace:read',
    'workspace:write',
    'workspace:delete',
    'inbox:read',
    'inbox:reply',
    'inbox:assign',
    'inbox:approve',
    'leads:read',
    'leads:write',
    'leads:import',
    'leads:export',
    'agents:read',
    'agents:write',
    'agents:activate',
    'integrations:read',
    'integrations:manage',
    'workflows:read',
    'workflows:write',
    'knowledge:read',
    'knowledge:write',
    'meetings:read',
    'meetings:write',
    'analytics:read',
    'voice:read', 'voice:calls:control', 'voice:numbers:manage', 'voice:consent:manage', 'voice:campaigns:write', 'voice:settings:manage',
  ],
  [OrganizationRole.SALES_MANAGER]: [
    'org:read',
    'workspace:read',
    'inbox:read',
    'inbox:reply',
    'inbox:assign',
    'inbox:approve',
    'leads:read',
    'leads:write',
    'leads:import',
    'leads:export',
    'agents:read',
    'agents:write',
    'integrations:read',
    'workflows:read',
    'knowledge:read',
    'meetings:read',
    'meetings:write',
    'analytics:read',
    'voice:read', 'voice:calls:control',
  ],
  [OrganizationRole.SALES_REP]: [
    'org:read',
    'workspace:read',
    'inbox:read',
    'inbox:reply',
    'leads:read',
    'leads:write',
    'agents:read',
    'knowledge:read',
    'meetings:read',
    'meetings:write',
    'analytics:read',
    'voice:read',
  ],
  [OrganizationRole.VIEWER]: [
    'org:read',
    'workspace:read',
    'inbox:read',
    'leads:read',
    'agents:read',
    'analytics:read',
    'meetings:read',
  ],
};

// Tenant permissions come only from an org membership role. Platform admins get no implicit
// tenant rights; they use the /admin control plane or an audited impersonation session.
export function hasPermission(role: OrganizationRole | string, permission: Permission): boolean {
  if (permission === 'platform:admin') return false;
  const perms = ROLE_PERMISSIONS[role as OrganizationRole];
  return Array.isArray(perms) && perms.includes(permission);
}

export type AdminPermission =
  | 'admin:*'
  | 'admin:overview:read'
  | 'admin:orgs:read'
  | 'admin:orgs:manage'
  | 'admin:users:read'
  | 'admin:users:manage'
  | 'admin:workspaces:read'
  | 'admin:workspaces:manage'
  | 'admin:billing:read'
  | 'admin:billing:manage'
  | 'admin:ai:read'
  | 'admin:ai:manage'
  | 'admin:operations:read'
  | 'admin:operations:manage'
  | 'admin:integrations:read'
  | 'admin:integrations:manage'
  | 'admin:security:read'
  | 'admin:security:manage'
  | 'admin:support:read'
  | 'admin:support:manage'
  | 'admin:impersonate'
  | 'admin:settings:manage'
  | 'admin:studio:read'
  | 'admin:studio:write'
  | 'admin:studio:publish'
  | 'admin:media:manage';

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'admin:overview:read',
  'admin:orgs:read',
  'admin:orgs:manage',
  'admin:users:read',
  'admin:users:manage',
  'admin:workspaces:read',
  'admin:workspaces:manage',
  'admin:billing:read',
  'admin:billing:manage',
  'admin:ai:read',
  'admin:ai:manage',
  'admin:operations:read',
  'admin:operations:manage',
  'admin:integrations:read',
  'admin:integrations:manage',
  'admin:security:read',
  'admin:security:manage',
  'admin:support:read',
  'admin:support:manage',
  'admin:impersonate',
  'admin:settings:manage',
  'admin:studio:read',
  'admin:studio:write',
  'admin:studio:publish',
  'admin:media:manage',
];

export function hasAdminPermission(
  isPlatformAdmin: boolean,
  adminPermissions: string[] | undefined,
  required: AdminPermission
): boolean {
  if (!isPlatformAdmin) return false;
  if (!adminPermissions || adminPermissions.length === 0) return false;
  if (adminPermissions.includes('*') || adminPermissions.includes('admin:*')) return true;
  if (adminPermissions.includes(required)) return true;
  const parts = required.split(':');
  if (parts.length >= 2 && adminPermissions.includes(`${parts[0]}:${parts[1]}:*`)) return true;
  return false;
}

export interface ApiResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface AuthImpersonationDTO {
  sessionId: string;
  adminUserId: string;
  targetUserId: string;
  targetEmail: string;
  organizationId: string;
  organizationName: string;
  reason: string;
  expiresAt: string;
}

export interface AuthUserDTO {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  /** Shown to customers of meetings this person is assigned to. */
  jobTitle: string | null;
  phone: string | null;
  isPlatformAdmin: boolean;
  adminPermissions?: string[];
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
  /** For platform admins: the console only opens with two-step sign-in. */
  adminTwoFactorRequired?: boolean;
  impersonation?: AuthImpersonationDTO | null;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    role: OrganizationRole;
    status: string;
    /** Members need two-step sign-in to open it. */
    requireTwoFactor?: boolean;
    workspaces: Array<{
      id: string;
      name: string;
      slug: string;
      timezone: string;
    }>;
  }>;
}

export interface DashboardMetricsDTO {
  /** Incoming calls the AI talked on; misdials don't count. */
  callsAnswered: number;
  callsToday: number;
  urgentCalls: number;
  callbacksRequested: number;
  totalLeads: number;
  newLeadsToday: number;
  totalConversations: number;
  unreadConversations: number;
  /** AI replies that really went out; failed and unsent ones don't count. */
  aiRepliesSent: number;
  /** Every reply the AI has ever written, sent or not. */
  repliesDrafted: number;
  repliesAwaitingApproval: number;
  qualifiedLeads: number;
  meetingsBooked: number;
  conversionRate: number;
  activeAgents: number;
  positiveRate?: number;
  intentBreakdown?: {
    positive: {
      meetingRequest: number;
      interested: number;
      infoRequest: number;
      referral: number;
    };
    other: {
      followUp: number;
      uncategorized: number;
    };
    negative: {
      notInterested: number;
      unsubscribe: number;
      doNotContact: number;
    };
  };
  receivedBreakdown?: {
    humanReplies: number;
    automatedReplies: number;
  };
  sentBreakdown?: {
    sent: number;
    pending: number;
    failed: number;
  };
  agentsSummary?: Array<{
    id: string;
    name: string;
    status: string;
    type: string;
    executionMode: string;
    executionsCount: number;
    approvalsCount: number;
  }>;
  channelBreakdown: Array<{ channel: string; conversations: number; positiveRate: number }>;
  dailyActivity: Array<{ date: string; leads: number; aiReplies: number; meetings: number }>;
  recentConversations: Array<{
    id: string;
    workspaceId: string;
    contactName: string;
    contactEmail: string | null;
    company: string | null;
    channel: string;
    status: string;
    intent: string | null;
    lastMessageAt: string | null;
    unreadCount: number;
  }>;
}

export * from './experience.js';
