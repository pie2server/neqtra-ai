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
