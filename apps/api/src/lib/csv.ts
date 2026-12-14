/**
 * Escapes a CSV cell and neutralizes formula injection (=, +, -, @, tab, CR)
 * so spreadsheet clients cannot execute active formulas from user-entered fields.
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
