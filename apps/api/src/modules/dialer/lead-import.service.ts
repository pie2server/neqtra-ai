import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { prisma, type ConsentStatus } from '@neqtra/database';

export interface RawLeadImportRow {
  first_name?: string;
  last_name?: string;
  phone?: string;
  email?: string;
  company?: string;
  country?: string;
  timezone?: string;
  list_name?: string;
  assigned_sdr?: string;
  consent_status?: string;
  source?: string;
}

export interface ValidatedImportRow {
  rowIndex: number;
  firstName: string;
  lastName: string;
  phoneE164: string;
  email: string | null;
  company: string | null;
  country: string | null;
  timezone: string;
  listName: string | null;
  assignedSdrEmail: string | null;
  consentStatus: ConsentStatus;
  source: string;
}

export interface ImportIssue {
  rowIndex: number;
  phone: string;
  reason: 'INVALID_NUMBER' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_IN_QUEUE' | 'DNC_SUPPRESSED' | 'CONSENT_REVOKED' | 'MISSING_NAME';
  message: string;
}

export interface LeadImportPreviewResult {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  suppressedCount: number;
  invalidCount: number;
  validSample: ValidatedImportRow[];
  issues: ImportIssue[];
}

export interface LeadImportCommitResult extends LeadImportPreviewResult {
  importedCount: number;
  listId: string | null;
}

/**
 * Validates and formats a phone number to strict E.164 using libphonenumber-js.
 */
export function parseToE164(
  rawPhone: string,
  defaultCountry?: string
): { valid: true; e164: string; country: string | null } | { valid: false; reason: string } {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return { valid: false, reason: 'Phone number is empty' };

  const countryHint =
    defaultCountry && /^[A-Za-z]{2}$/.test(defaultCountry.trim())
      ? (defaultCountry.trim().toUpperCase() as CountryCode)
      : undefined;

  const parsed = parsePhoneNumberFromString(trimmed, countryHint ?? 'US');
  if (!parsed || !parsed.isValid()) {
    return { valid: false, reason: `Invalid telephone number "${trimmed}"` };
  }
  return {
    valid: true,
    e164: parsed.number,
    country: parsed.country ?? countryHint ?? null,
  };
}

function normalizeConsent(raw?: string): ConsentStatus {
  const s = (raw || '').trim().toUpperCase();
  if (s === 'GRANTED' || s === 'OPTED_IN' || s === 'YES' || s === 'TRUE') return 'GRANTED';
  if (s === 'REVOKED' || s === 'OPTED_OUT' || s === 'DNC' || s === 'NO' || s === 'FALSE') {
    return 'REVOKED';
  }
  return 'UNKNOWN';
}

export async function previewLeadImport(params: {
  organizationId: string;
  workspaceId: string;
  rows: RawLeadImportRow[];
  defaultCountry?: string;
  defaultListName?: string;
  defaultSource?: string;
}): Promise<{ preview: LeadImportPreviewResult; validRows: ValidatedImportRow[] }> {
  const [existingLeads, dncEntries] = await Promise.all([
    prisma.dialerLead.findMany({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        queueStatus: { not: 'REMOVED' },
      },
      select: { phoneE164: true },
    }),
    prisma.doNotCallEntry.findMany({
      where: { organizationId: params.organizationId },
      select: { phoneE164: true },
    }),
  ]);

  const existingPhones = new Set(existingLeads.map((l) => l.phoneE164));
  const dncPhones = new Set(dncEntries.map((d) => d.phoneE164));
  const seenInBatch = new Set<string>();

  const validRows: ValidatedImportRow[] = [];
  const issues: ImportIssue[] = [];
  let duplicateCount = 0;
  let suppressedCount = 0;
  let invalidCount = 0;

  params.rows.forEach((row, idx) => {
    const rowIndex = idx + 1;
    const rawPhone = String(row.phone ?? '').trim();
    const firstName = String(row.first_name ?? '').trim();

    if (!firstName) {
      invalidCount += 1;
      issues.push({
        rowIndex,
        phone: rawPhone,
        reason: 'MISSING_NAME',
        message: 'first_name is required',
      });
      return;
    }

    const parsed = parseToE164(rawPhone, row.country || params.defaultCountry);
    if (!parsed.valid) {
      invalidCount += 1;
      issues.push({
        rowIndex,
        phone: rawPhone,
        reason: 'INVALID_NUMBER',
        message: parsed.reason,
      });
      return;
    }

    const consentStatus = normalizeConsent(row.consent_status);
    if (consentStatus === 'REVOKED') {
      suppressedCount += 1;
      issues.push({
        rowIndex,
        phone: parsed.e164,
        reason: 'CONSENT_REVOKED',
        message: 'Contact has revoked consent',
      });
      return;
    }

    if (dncPhones.has(parsed.e164)) {
      suppressedCount += 1;
      issues.push({
        rowIndex,
        phone: parsed.e164,
        reason: 'DNC_SUPPRESSED',
        message: 'Number is on organization Do-Not-Call suppression list',
      });
      return;
    }

    if (seenInBatch.has(parsed.e164)) {
      duplicateCount += 1;
      issues.push({
        rowIndex,
        phone: parsed.e164,
        reason: 'DUPLICATE_IN_FILE',
        message: 'Duplicate phone number within import file',
      });
      return;
    }

    if (existingPhones.has(parsed.e164)) {
      duplicateCount += 1;
      issues.push({
        rowIndex,
        phone: parsed.e164,
        reason: 'DUPLICATE_IN_QUEUE',
        message: 'Already exists in this workspace Smart Dialer queue',
      });
      return;
    }

    seenInBatch.add(parsed.e164);
    validRows.push({
      rowIndex,
      firstName,
      lastName: String(row.last_name ?? '').trim(),
      phoneE164: parsed.e164,
      email: row.email?.trim() || null,
      company: row.company?.trim() || null,
      country: parsed.country,
      timezone: row.timezone?.trim() || 'UTC',
      listName: row.list_name?.trim() || params.defaultListName?.trim() || null,
      assignedSdrEmail: row.assigned_sdr?.trim().toLowerCase() || null,
      consentStatus,
      source: row.source?.trim() || params.defaultSource || 'CSV',
    });
  });

  return {
    preview: {
      totalRows: params.rows.length,
      validCount: validRows.length,
      duplicateCount,
      suppressedCount,
      invalidCount,
      validSample: validRows.slice(0, 25),
      issues: issues.slice(0, 100),
    },
    validRows,
  };
}

export async function commitLeadImport(params: {
  organizationId: string;
  workspaceId: string;
  userId: string;
  rows: RawLeadImportRow[];
  defaultCountry?: string;
  defaultListName?: string;
  defaultSource?: string;
}): Promise<LeadImportCommitResult> {
  const { preview, validRows } = await previewLeadImport(params);

  if (validRows.length === 0) {
    return { ...preview, importedCount: 0, listId: null };
  }

  // Map SDR emails to organization member userIds
  const members = await prisma.organizationMember.findMany({
    where: { organizationId: params.organizationId },
    include: { user: { select: { id: true, email: true } } },
  });
  const sdrByEmail = new Map(members.map((m) => [m.user.email.toLowerCase(), m.user.id]));

  // Resolve or create primary list if defaultListName provided
  let primaryListId: string | null = null;
  if (params.defaultListName?.trim()) {
    const existing = await prisma.dialerList.findFirst({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        name: params.defaultListName.trim(),
      },
    });
    if (existing) {
      primaryListId = existing.id;
    } else {
      const created = await prisma.dialerList.create({
        data: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          name: params.defaultListName.trim(),
          source: params.defaultSource || 'CSV',
          createdById: params.userId,
        },
      });
      primaryListId = created.id;
    }
  }

  let importedCount = 0;
  for (const row of validRows) {
    const assignedSdrUserId =
      (row.assignedSdrEmail ? sdrByEmail.get(row.assignedSdrEmail) : undefined) ?? params.userId;

    await prisma.dialerLead.upsert({
      where: {
        workspaceId_phoneE164: {
          workspaceId: params.workspaceId,
          phoneE164: row.phoneE164,
        },
      },
      update: {
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email ?? undefined,
        company: row.company ?? undefined,
        country: row.country ?? undefined,
        timezone: row.timezone,
        listId: primaryListId ?? undefined,
        assignedSdrUserId,
        consentStatus: row.consentStatus,
        queueStatus: 'QUEUED',
      },
      create: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        listId: primaryListId,
        firstName: row.firstName,
        lastName: row.lastName,
        phoneE164: row.phoneE164,
        email: row.email,
        company: row.company,
        country: row.country,
        timezone: row.timezone,
        assignedSdrUserId,
        consentStatus: row.consentStatus,
        source: row.source,
        queueStatus: 'QUEUED',
      },
    });
    importedCount += 1;
  }

  return {
    ...preview,
    importedCount,
    listId: primaryListId,
  };
}
