import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * D-4 architectural guard: the only way an application reaches a provider's send is
 * BaseChannelAdapter.sendMessage (apps/api/src/lib/adapters.ts), where the A-16 allowlist runs
 * first. This scans source text, so a new bypass fails CI even before anyone calls it.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rel = (p: string) => path.relative(root, p).split(path.sep).join('/');

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return ['node_modules', 'dist', 'build'].includes(e.name) ? [] : sourceFiles(p);
    return /\.(ts|tsx|js|mjs|cjs)$/.test(e.name) && !/\.test\.|\.spec\./.test(e.name) ? [p] : [];
  });
}

const appFiles = fs.readdirSync(path.join(root, 'apps')).flatMap((a) => sourceFiles(path.join(root, 'apps', a, 'src')));
const integrationFiles = sourceFiles(path.join(root, 'packages/integrations/src'));
const read = (f: string) => fs.readFileSync(f, 'utf8');

/** Raw provider send endpoints and helpers that must never be used outside their provider module. */
const RAW_SEND = /gmail\/v1\/users\/[^'"`/]+\/messages\/send|gmail\/v1\/users\/[^'"`/]+\/drafts\/send|\/me\/sendMail|\bsendGmailMessage\b|\bsendOutlookMessage\b|smtp\.gmail\.com|nodemailer|googleapis['"]/;

export function bypassViolations(files: Array<{ file: string; text: string }>): string[] {
  const out: string[] = [];
  for (const { file, text } of files) {
    const isApp = file.startsWith('apps/');
    if (isApp && RAW_SEND.test(text)) out.push(`${file}: raw provider send in application code`);
    // getChannelAdapter(...).sendMessage( is BaseChannelAdapter.sendMessage, so the guard runs; anything else is a bypass
    const unguarded = text.replace(/getChannelAdapter\([^()]*\)\.sendMessage\(/g, '');
    if (isApp && /\.sendMessage\b\s*[!?.]*\s*\(/.test(unguarded) && file !== 'apps/api/src/lib/adapters.ts') {
      out.push(`${file}: calls sendMessage outside the channel adapter`);
    }
    if (isApp && /getProviderAdapter/.test(text) && /\bsendMessage\b/.test(text) && file !== 'apps/api/src/lib/adapters.ts') {
      out.push(`${file}: reaches a provider adapter's sendMessage directly`);
    }
    if (file.startsWith('packages/integrations/') && /\bsendGmailMessage\s*\(|\bsendOutlookMessage\s*\(/.test(text)) {
      const allowed = ['packages/integrations/src/providers/gmail.ts', 'packages/integrations/src/providers/outlook.ts', 'packages/integrations/src/providers/tier-adapters.ts'];
      if (!allowed.includes(file)) out.push(`${file}: calls a raw provider send helper outside the provider adapters`);
    }
  }
  return out;
}

describe('D-4: no outbound send bypasses BaseChannelAdapter.sendMessage', () => {
  it('scans real files (sanity: the scan sees the code it guards)', () => {
    expect(appFiles.map(rel)).toContain('apps/api/src/lib/adapters.ts');
    expect(appFiles.map(rel)).toContain('apps/api/src/modules/messaging/outbox.service.ts');
    expect(integrationFiles.map(rel)).toContain('packages/integrations/src/providers/gmail.ts');
  });

  it('application and integration source have no bypass', () => {
    const files = [...appFiles, ...integrationFiles].map((f) => ({ file: rel(f), text: read(f) }));
    expect(bypassViolations(files)).toEqual([]);
  });

  it('the outbox calls only the channel adapter (which runs the guard)', () => {
    const outbox = read(path.join(root, 'apps/api/src/modules/messaging/outbox.service.ts'));
    const calls = outbox.match(/[\w.()]+\.sendMessage\s*\(/g) ?? [];
    expect(calls).toEqual(['getChannelAdapter(d.channel).sendMessage(']);
  });

  it('inside BaseChannelAdapter.sendMessage the guard runs before integration lookup, token refresh and the provider call', () => {
    const src = read(path.join(root, 'apps/api/src/lib/adapters.ts'));
    const body = src.slice(src.indexOf('async sendMessage(req: OutboundMessageRequest)'));
    const at = (needle: string) => {
      const i = body.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const guard = at('outboundSendBlockReason(req.organizationId)');
    expect(guard).toBeLessThan(at('this.findConnection('));
    expect(guard).toBeLessThan(at('getAccessToken('));
    expect(guard).toBeLessThan(at('adapter.sendMessage('));
    expect(guard).toBeLessThan(at('req.beforeDispatch?.()'));
  });

  it('the scanner catches each kind of bypass (self-check)', () => {
    const v = bypassViolations([
      { file: 'apps/api/src/modules/x/a.ts', text: "await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')" },
      { file: 'apps/api/src/modules/x/b.ts', text: 'getProviderAdapter(p)!.sendMessage!(creds, input)' },
      { file: 'apps/api/src/modules/x/c.ts', text: "import { sendGmailMessage } from '@neqtra/integrations'" },
      { file: 'apps/web/src/d.ts', text: "fetch('https://graph.microsoft.com/v1.0/me/sendMail')" },
      { file: 'packages/integrations/src/core/e.ts', text: 'await sendGmailMessage(input)' },
      { file: 'apps/api/src/modules/x/f.ts', text: "import nodemailer from 'nodemailer'" },
    ]);
    expect(v).toHaveLength(7); // b.ts trips two rules
  });
});
