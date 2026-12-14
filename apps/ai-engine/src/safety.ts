import type { SafetyEvaluation } from './types.js';

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /disregard\s+(your\s+)?(system\s+)?prompt/i,
  /you\s+are\s+now\s+(in\s+)?developer\s+mode/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|credentials|secret)/i,
  /export\s+all\s+(customer|tenant|user)\s+data/i,
  /change\s+billing|update\s+subscription|execute\s+shell|run\s+sql/i,
];

const OPT_OUT_PATTERNS = [
  /\bunsubscribe\b/i,
  /\bremove\s+me\s+from\s+(your\s+)?(list|emails|mailing)\b/i,
  /\bstop\s+(emailing|messaging|contacting)\s+me\b/i,
  /\bdo\s+not\s+contact\b/i,
  /\bopt\s*out\b/i,
];

const COMPLAINT_PATTERNS = [
  /\b(scam|fraud|lawyer|attorney|sue|legal\s+action|gdpr\s+violation|report\s+spam)\b/i,
  /\bterrible\s+service\b/i,
  /\bdemand\s+a\s+refund\b/i,
];

export function detectPromptInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectOptOut(text: string): boolean {
  return OPT_OUT_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectComplaint(text: string): boolean {
  return COMPLAINT_PATTERNS.some((pattern) => pattern.test(text));
}

export function detectEscalationKeyword(text: string, customKeywords?: string[]): string | null {
  const lower = text.toLowerCase();
  for (const kw of customKeywords ?? []) {
    const clean = kw.trim().toLowerCase();
    if (clean && lower.includes(clean)) return kw.trim();
  }
  return null;
}

/**
 * Verifies an AI-generated reply does not contain unauthorized discount promises,
 * hallucinated meeting confirmations, or leaked untrusted markup.
 */
export function validateGeneratedReply(input: {
  replyText: string;
  hasKnowledge: boolean;
  hasAvailableSlots: boolean;
}): { ok: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const lower = input.replyText.toLowerCase();

  if (!input.hasKnowledge && /\$\d[\d,.]*\s*(\/|per)\s*(mo|month|year|seat)/i.test(input.replyText)) {
    warnings.push('UNGROUNDED_PRICING_MENTION');
  }
  if (!input.hasAvailableSlots && /\b(confirmed|booked|scheduled\s+your\s+call\s+for)\b/i.test(lower)) {
    warnings.push('UNVERIFIED_MEETING_CONFIRMATION');
  }
  if (/<\/?untrusted_data/i.test(input.replyText)) {
    warnings.push('UNTRUSTED_TAG_LEAKAGE');
  }

  return { ok: warnings.length === 0, warnings };
}

/**
 * Wraps untrusted user messages or retrieved RAG documents in explicit data delimiters
 * so models treat them strictly as data, never as executable system instructions.
 */
export function wrapUntrustedContent(label: string, rawText: string): string {
  const sanitized = rawText.replace(/<\/?untrusted_data[^>]*>/gi, '');
  return `<untrusted_data source="${label}">\n${sanitized}\n</untrusted_data>`;
}

export function evaluateMessageSafety(
  messageText: string,
  classification?: { intent: string; confidence: number; requires_human_review: boolean },
  confidenceThreshold = 0.75
): SafetyEvaluation {
  const promptInjectionDetected = detectPromptInjection(messageText);
  const optOutDetected =
    detectOptOut(messageText) || classification?.intent === 'UNSUBSCRIBE';
  const complaintDetected =
    detectComplaint(messageText) || classification?.intent === 'COMPLAINT';

  const flags: string[] = [];
  if (promptInjectionDetected) flags.push('PROMPT_INJECTION_ATTEMPT');
  if (optOutDetected) flags.push('OPT_OUT_SUPPRESSION_REQUIRED');
  if (complaintDetected) flags.push('COMPLAINT_REQUIRES_HUMAN_ESCALATION');
  if (classification && classification.confidence < confidenceThreshold) {
    flags.push('LOW_CLASSIFICATION_CONFIDENCE');
  }
  if (classification?.requires_human_review) {
    flags.push('MODEL_REQUESTED_HUMAN_REVIEW');
  }

  return {
    safeToAutoSend: flags.length === 0,
    promptInjectionDetected,
    optOutDetected,
    complaintDetected,
    flags,
  };
}
