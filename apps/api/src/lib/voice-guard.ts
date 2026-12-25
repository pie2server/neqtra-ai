import { prisma } from '@neqtra/database';
import { AppError } from '@neqtra/shared';

export const VOICE_OUTBOUND_DISABLED_CODE = 'VOICE_OUTBOUND_DISABLED';

/**
 * Global kill switch for outbound voice. Off unless VOICE_OUTBOUND_ENABLED is exactly "true";
 * the org flag, number, agent and approved campaign are separate gates checked later.
 */
export function voiceOutboundBlockReason(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.VOICE_OUTBOUND_ENABLED === 'true'
    ? null
    : 'Outbound voice calling is disabled on this deployment (VOICE_OUTBOUND_ENABLED is not "true").';
}

/** Every adapter that places a call runs this first, before contacting the phone provider. */
export function assertVoiceOutboundEnabled(): void {
  const reason = voiceOutboundBlockReason();
  if (reason) throw new AppError(403, VOICE_OUTBOUND_DISABLED_CODE, reason);
}

const STOP_KEY = 'outbound_calls_stopped';

/** The admin's emergency stop. It also covers workspaces that are created after it was pressed. */
export async function setOutboundCallsStopped(stopped: boolean, updatedById: string): Promise<void> {
  await prisma.platformSetting.upsert({
    where: { key: STOP_KEY },
    update: { value: stopped, updatedById },
    create: { key: STOP_KEY, value: stopped, updatedById, description: 'Emergency stop for all outbound calls' },
  });
}

export async function assertOutboundCallsNotStopped(): Promise<void> {
  const stop = await prisma.platformSetting.findUnique({ where: { key: STOP_KEY } });
  if (stop?.value === true) {
    throw new AppError(403, VOICE_OUTBOUND_DISABLED_CODE, 'Outbound calls are stopped for everyone right now.');
  }
}
