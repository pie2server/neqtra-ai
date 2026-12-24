import { once } from 'node:events';
import type { Response } from 'express';
import { logger } from './logger.js';


/**
 * Escapes a CSV cell and neutralizes formula injection (=, +, -, @, tab, CR)
 * so spreadsheet clients cannot execute active formulas from user-entered fields.
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

/** Parses CSV text (quoted commas, quotes and line breaks included); blank rows are dropped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      cell = '';
      quoted = true;
    } else if (char === ',') endCell();
    else if (char === '\n' || char === '\r') endRow();
    else cell += char;
  }
  endRow();
  return rows;
}

const BATCH = 1000;

/** Sends a table of any size as CSV, reading it from the database piece by piece. */
export async function sendCsv<Row extends { id: string }>(
  res: Response,
  fileName: string,
  header: string,
  read: (page: { take: number; skip?: number; cursor?: { id: string } }) => Promise<Row[]>,
  toCells: (row: Row) => string[]
): Promise<void> {
  // The first piece is read before anything is sent, so an error can still be reported normally
  let rows = await read({ take: BATCH });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.write(header);
  try {
    while (rows.length) {
      const flushed = res.write(rows.map((row) => `\n${toCells(row).join(',')}`).join(''));
      if (res.destroyed) return;
      if (!flushed) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      if (rows.length < BATCH) break;
      rows = await read({ take: BATCH, skip: 1, cursor: { id: rows[rows.length - 1].id } });
    }
    res.end();
  } catch (err) {
    logger.error({ err: (err as Error).message, fileName }, 'csv.export_failed');
    // Too late for an error message: break the download off, so it can't pass for complete
    res.destroy();
  }
}
