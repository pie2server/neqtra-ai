const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Normalizes a phone number as people type it to E.164, or returns null if it can't be read.
 * shortcut: national formats are understood for India only (others need a leading + or 00);
 * switch to libphonenumber-js if non-Indian national numbers matter.
 */
export function toE164(raw: string | null | undefined, defaultCountry: 'IN' = 'IN'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/[a-z]/i.test(trimmed.replace(/\b(ext|x)\.?\s*\d+$/i, ''))) return null;
  const withoutExt = trimmed.replace(/\s*(ext|x)\.?\s*\d+$/i, '');
  const plus = withoutExt.startsWith('+');
  let digits = withoutExt.replace(/\D/g, '');
  if (!digits) return null;

  let candidate: string;
  if (plus) candidate = `+${digits}`;
  else if (digits.startsWith('00')) candidate = `+${digits.slice(2)}`;
  else if (defaultCountry === 'IN') {
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    // After the trunk 0: 10 digits, mobiles start 6-9, landlines start 1-5 (STD code + number).
    if (digits.length !== 10 || digits.startsWith('0')) return null;
    candidate = `+91${digits}`;
  } else return null;

  return E164.test(candidate) ? candidate : null;
}
