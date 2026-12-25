import crypto from 'node:crypto';
import { prisma } from '@neqtra/database';
import { AppError, ForbiddenError, NotFoundError } from '@neqtra/shared';

export interface RecordingStorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export function getRecordingStorageConfig(): RecordingStorageConfig {
  return {
    endpoint: (process.env.RECORDINGS_S3_ENDPOINT || 'http://127.0.0.1:9000').replace(/\/$/, ''),
    region: process.env.RECORDINGS_S3_REGION || 'us-east-1',
    bucket: process.env.RECORDINGS_S3_BUCKET || 'neqtra-call-recordings',
    accessKeyId: process.env.RECORDINGS_S3_ACCESS_KEY || '',
    secretAccessKey: process.env.RECORDINGS_S3_SECRET_KEY || '',
    forcePathStyle: process.env.RECORDINGS_S3_PATH_STYLE !== 'false',
  };
}

export function isRecordingStorageConfigured(): boolean {
  const cfg = getRecordingStorageConfig();
  return Boolean(cfg.endpoint && cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

/**
 * Generates a strictly tenant-isolated private object key.
 * Never predictable across tenants and never exposed as a public bucket URL.
 */
export function buildTenantRecordingKey(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  ext?: 'wav' | 'ogg' | 'mp3' | 'gsm';
}): string {
  const ext = params.ext ?? 'wav';
  const id = crypto.randomUUID();
  return `org/${params.organizationId}/ws/${params.workspaceId}/calls/${params.callSessionId}/${id}.${ext}`;
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Zero-dependency AWS SigV4 presigned URL generator compatible with MinIO, AWS S3, R2, and Backblaze B2.
 * Short-lived only (clamped between 60s and 900s). Never embeds secret keys in URLs.
 */
export function signS3PresignedUrl(params: {
  method: 'GET' | 'PUT' | 'DELETE';
  storageKey: string;
  expiresInSec?: number;
  config?: Partial<RecordingStorageConfig>;
  now?: Date;
}): { url: string; expiresAt: string; expiresInSec: number; bucket: string } {
  const cfg = { ...getRecordingStorageConfig(), ...params.config };
  if (!cfg.accessKeyId || !cfg.secretAccessKey) {
    throw new AppError(
      422,
      'RECORDING_STORAGE_NOT_CONFIGURED',
      'Private recording storage credentials (RECORDINGS_S3_ACCESS_KEY / RECORDINGS_S3_SECRET_KEY) are not configured.'
    );
  }

  const expiresInSec = Math.min(900, Math.max(60, Math.floor(params.expiresInSec ?? 300)));
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const endpointUrl = new URL(cfg.endpoint);
  const host = endpointUrl.host;
  const keySegments = params.storageKey
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeRfc3986)
    .join('/');

  const canonicalUri = cfg.forcePathStyle
    ? `/${encodeRfc3986(cfg.bucket)}/${keySegments}`
    : `/${keySegments}`;

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const queryParams: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresInSec)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  queryParams.sort(([a], [b]) => a.localeCompare(b));
  const canonicalQueryString = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const baseHost = cfg.forcePathStyle
    ? `${endpointUrl.protocol}//${host}`
    : `${endpointUrl.protocol}//${cfg.bucket}.${host}`;
  const url = `${baseHost}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;

  return {
    url,
    expiresAt: new Date(now.getTime() + expiresInSec * 1000).toISOString(),
    expiresInSec,
    bucket: cfg.bucket,
  };
}

/**
 * Ensures call recording is explicitly enabled in workspace CallingPolicy before issuing upload URLs.
 */
export async function issueRecordingUploadUrl(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  ext?: 'wav' | 'ogg' | 'mp3' | 'gsm';
}) {
  const [policy, call] = await Promise.all([
    prisma.callingPolicy.findUnique({ where: { workspaceId: params.workspaceId } }),
    prisma.callSession.findFirst({
      where: {
        id: params.callSessionId,
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
      },
    }),
  ]);
  if (!call) throw new NotFoundError('CallSession');
  if (!policy?.recordingEnabled) {
    throw new ForbiddenError(
      'Call recording is disabled by default for this workspace. Enable it in Smart Dialer → Settings after configuring consent notices.'
    );
  }

  const storageKey = buildTenantRecordingKey({
    organizationId: params.organizationId,
    workspaceId: params.workspaceId,
    callSessionId: params.callSessionId,
    ext: params.ext,
  });

  const signed = signS3PresignedUrl({
    method: 'PUT',
    storageKey,
    expiresInSec: 300,
  });

  return {
    storageKey,
    bucket: signed.bucket,
    uploadUrl: signed.url,
    expiresAt: signed.expiresAt,
    retentionDays: policy.recordingRetentionDays,
    consentNoticeRequired: policy.recordingConsentNotice,
  };
}

/**
 * Registers an uploaded private recording and records consent & retention metadata.
 */
export async function registerCallRecording(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  storageKey: string;
  mimeType?: string;
  sizeBytes?: number;
  durationSec?: number;
  consentVerified: boolean;
  actorUserId: string;
}) {
  const expectedPrefix = `org/${params.organizationId}/ws/${params.workspaceId}/calls/${params.callSessionId}/`;
  if (!params.storageKey.startsWith(expectedPrefix)) {
    throw new ForbiddenError('Recording storage key does not match tenant/call isolation path.');
  }

  const [policy, call] = await Promise.all([
    prisma.callingPolicy.findUnique({ where: { workspaceId: params.workspaceId } }),
    prisma.callSession.findFirst({
      where: {
        id: params.callSessionId,
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
      },
    }),
  ]);
  if (!call) throw new NotFoundError('CallSession');
  if (!policy?.recordingEnabled) {
    throw new ForbiddenError('Call recording is disabled for this workspace.');
  }
  if (policy.recordingConsentNotice && !params.consentVerified) {
    throw new AppError(
      400,
      'RECORDING_CONSENT_REQUIRED',
      'Recording notice/consent must be verified before registering this recording.'
    );
  }

  const cfg = getRecordingStorageConfig();
  const retentionDays = Math.max(7, policy.recordingRetentionDays || 90);
  const retentionUntil = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);

  const rec = await prisma.callRecording.create({
    data: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      callSessionId: params.callSessionId,
      storageBucket: cfg.bucket,
      storageKey: params.storageKey,
      mimeType: params.mimeType ?? 'audio/wav',
      sizeBytes: Math.max(0, Math.floor(params.sizeBytes ?? 0)),
      durationSec: Math.max(0, Math.floor(params.durationSec ?? call.durationSec)),
      consentVerified: params.consentVerified,
      retentionUntil,
    },
  });

  await prisma.auditLog.create({
    data: {
      organizationId: params.organizationId,
      userId: params.actorUserId,
      action: 'CALL_RECORDING_CREATED',
      resource: 'CallRecording',
      resourceId: rec.id,
      details: { callSessionId: params.callSessionId, retentionUntil: retentionUntil.toISOString() },
    },
  });

  return rec;
}

/**
 * Generates a short-lived (5-minute) signed playback URL and writes an AuditLog entry.
 */
export async function issueRecordingPlaybackUrl(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  actorUserId: string;
}) {
  const rec = await prisma.callRecording.findFirst({
    where: {
      callSessionId: params.callSessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      deletedAt: null,
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!rec) throw new NotFoundError('CallRecording');

  const signed = signS3PresignedUrl({
    method: 'GET',
    storageKey: rec.storageKey,
    expiresInSec: 300,
  });

  await prisma.auditLog.create({
    data: {
      organizationId: params.organizationId,
      userId: params.actorUserId,
      action: 'CALL_RECORDING_ACCESSED',
      resource: 'CallRecording',
      resourceId: rec.id,
      details: { callSessionId: params.callSessionId, expiresAt: signed.expiresAt },
    },
  });

  return {
    recordingId: rec.id,
    playbackUrl: signed.url,
    expiresAt: signed.expiresAt,
    expiresInSec: signed.expiresInSec,
    mimeType: rec.mimeType,
    durationSec: rec.durationSec,
    consentVerified: rec.consentVerified,
    retentionUntil: rec.retentionUntil?.toISOString() ?? null,
  };
}

/**
 * Erases the files of recordings that were deleted or whose time is over, then their records.
 * With `organizationId`: every recording of a customer that is about to be deleted.
 */
export async function eraseRecordings(organizationId?: string): Promise<{ erased: number; failed: number }> {
  if (!isRecordingStorageConfigured()) return { erased: 0, failed: 0 };
  let erased = 0;
  let failed = 0;
  let after: string | undefined;
  for (;;) {
    const batch = await prisma.callRecording.findMany({
      where: {
        ...(organizationId
          ? { organizationId }
          : { OR: [{ deletedAt: { not: null } }, { retentionUntil: { lt: new Date() } }] }),
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 100,
    });
    const done: string[] = [];
    for (const rec of batch) {
      const { url } = signS3PresignedUrl({
        method: 'DELETE',
        storageKey: rec.storageKey,
        config: { bucket: rec.storageBucket },
      });
      const res = await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (res?.ok || res?.status === 404) done.push(rec.id);
      else failed++;
    }
    erased += (await prisma.callRecording.deleteMany({ where: { id: { in: done } } })).count;
    if (batch.length < 100) return { erased, failed };
    after = batch[batch.length - 1].id;
  }
}

/** Hides a call recording at once and audits it. The file itself is erased by the next sweep. */
export async function deleteCallRecording(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId?: string;
  recordingId: string;
  actorUserId: string;
}) {
  const rec = await prisma.callRecording.findFirst({
    where: {
      id: params.recordingId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      ...(params.callSessionId ? { callSessionId: params.callSessionId } : {}),
      deletedAt: null,
    },
  });
  if (!rec) throw new NotFoundError('CallRecording');

  await prisma.callRecording.update({
    where: { id: rec.id },
    data: { deletedAt: new Date() },
  });

  await prisma.auditLog.create({
    data: {
      organizationId: params.organizationId,
      userId: params.actorUserId,
      action: 'CALL_RECORDING_DELETED',
      resource: 'CallRecording',
      resourceId: rec.id,
      details: { callSessionId: rec.callSessionId },
    },
  });

  return { deleted: true, recordingId: rec.id };
}
