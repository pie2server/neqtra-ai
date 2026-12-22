import dns from 'node:dns/promises';
import { prisma } from '@neqtra/database';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface DomainDeliverabilityReport {
  domain: string;
  mailboxes: string[];
  score: number;
  mx: { status: CheckStatus; detail: string };
  spf: { status: CheckStatus; record: string | null; detail: string };
  dmarc: { status: CheckStatus; record: string | null; detail: string };
  dkim: { status: CheckStatus; selector: string | null; detail: string };
  recommendations: string[];
}

export interface WorkspaceDeliverabilityDTO {
  checkedAt: string;
  outbound30d: {
    sent: number;
    failed: number;
    bounced: number;
    deliveryRatePct: number;
  };
  domains: DomainDeliverabilityReport[];
}

const DKIM_SELECTORS = ['google', 'selector1', 'selector2', 'default', 'k1', 's1', 'mail'];
const CONSUMER_PROVIDERS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'yahoo.com',
]);

async function withTimeout<T>(promise: Promise<T>, ms = 2500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS lookup timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function resolveTxtSafe(host: string): Promise<string[]> {
  try {
    const rows = await withTimeout(dns.resolveTxt(host));
    return rows.map((parts) => parts.join(''));
  } catch {
    return [];
  }
}

async function inspectDomain(domain: string, mailboxes: string[]): Promise<DomainDeliverabilityReport> {
  const isConsumer = CONSUMER_PROVIDERS.has(domain);

  const [mxRecords, rootTxt, dmarcTxt, dkimHits] = await Promise.all([
    withTimeout(dns.resolveMx(domain)).catch(() => []),
    resolveTxtSafe(domain),
    resolveTxtSafe(`_dmarc.${domain}`),
    isConsumer
      ? Promise.resolve<Array<{ selector: string; record: string }>>([])
      : Promise.all(
          DKIM_SELECTORS.map(async (selector) => {
            const recs = await resolveTxtSafe(`${selector}._domainkey.${domain}`);
            const found = recs.find((r) => /v=DKIM1/i.test(r) || /p=[A-Za-z0-9+/=]{16,}/.test(r));
            return found ? { selector, record: found } : null;
          })
        ).then((arr) => arr.filter((x): x is { selector: string; record: string } => Boolean(x))),
  ]);

  const recommendations: string[] = [];

  // 1. MX
  const mx: DomainDeliverabilityReport['mx'] =
    mxRecords.length > 0
      ? { status: 'pass', detail: `${mxRecords.length} MX record(s) active` }
      : { status: 'fail', detail: 'No MX records found for this domain' };
  if (mx.status === 'fail') {
    recommendations.push(`Configure MX records for ${domain} so replies can be received.`);
  }

  // 2. SPF
  const spfRecord = rootTxt.find((r) => /^v=spf1\b/i.test(r.trim())) ?? null;
  let spf: DomainDeliverabilityReport['spf'];
  if (!spfRecord) {
    spf = { status: 'fail', record: null, detail: 'No SPF record found' };
    recommendations.push(
      `Add a TXT record on ${domain}: v=spf1 include:_spf.google.com ~all (adjust for your provider).`
    );
  } else if (/\+all\b/i.test(spfRecord)) {
    spf = { status: 'warn', record: spfRecord, detail: 'SPF uses +all (allows any server)' };
    recommendations.push(`Change +all to ~all or -all in your SPF record on ${domain}.`);
  } else {
    spf = { status: 'pass', record: spfRecord, detail: 'Valid SPF policy published' };
  }

  // 3. DMARC
  const dmarcRecord = dmarcTxt.find((r) => /^v=DMARC1\b/i.test(r.trim())) ?? null;
  let dmarc: DomainDeliverabilityReport['dmarc'];
  if (!dmarcRecord) {
    dmarc = { status: 'fail', record: null, detail: 'No DMARC policy published' };
    recommendations.push(
      `Add a TXT record on _dmarc.${domain}: v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@${domain}`
    );
  } else if (/\bp=(quarantine|reject)\b/i.test(dmarcRecord)) {
    dmarc = { status: 'pass', record: dmarcRecord, detail: 'Enforced DMARC policy active' };
  } else {
    dmarc = { status: 'warn', record: dmarcRecord, detail: 'DMARC is in monitor mode (p=none)' };
    recommendations.push(`Upgrade _dmarc.${domain} from p=none to p=quarantine once verified.`);
  }

  // 4. DKIM
  let dkim: DomainDeliverabilityReport['dkim'];
  if (isConsumer) {
    dkim = {
      status: 'pass',
      selector: 'provider-managed',
      detail: 'Automatically signed by email provider',
    };
  } else if (dkimHits.length > 0) {
    dkim = {
      status: 'pass',
      selector: dkimHits[0].selector,
      detail: `DKIM active (selector: ${dkimHits[0].selector})`,
    };
  } else {
    dkim = {
      status: 'warn',
      selector: null,
      detail: 'No standard DKIM selector detected (may use a custom selector)',
    };
    recommendations.push(
      `Ensure DKIM signing is enabled in your email admin console for ${domain}.`
    );
  }

  if (isConsumer) {
    recommendations.push(
      `For high-volume outreach, connect a custom business domain instead of ${domain} for stronger sender reputation.`
    );
  }

  const pts = (s: CheckStatus) => (s === 'pass' ? 25 : s === 'warn' ? 15 : 0);
  const score = pts(mx.status) + pts(spf.status) + pts(dmarc.status) + pts(dkim.status);

  return { domain, mailboxes, score, mx, spf, dmarc, dkim, recommendations };
}

export async function getWorkspaceDeliverability(
  organizationId: string,
  workspaceId: string
): Promise<WorkspaceDeliverabilityDTO> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [integrations, accounts, outboundStats] = await Promise.all([
    prisma.integration.findMany({
      where: {
        organizationId,
        workspaceId,
        provider: { in: ['GMAIL', 'OUTLOOK', 'SMTP_IMAP'] },
        status: { in: ['CONNECTED', 'REQUIRES_REAUTH'] },
      },
      select: { displayName: true },
    }),
    prisma.integrationAccount.findMany({
      where: { workspaceId, accountEmail: { not: null } },
      select: { accountEmail: true },
    }),
    prisma.message.groupBy({
      by: ['deliveryStatus'],
      where: {
        organizationId,
        conversation: { workspaceId },
        direction: 'OUTBOUND',
        createdAt: { gte: since },
      },
      _count: { _all: true },
    }),
  ]);

  const domainMap = new Map<string, Set<string>>();
  const addEmail = (raw: string | null | undefined) => {
    if (!raw || !raw.includes('@')) return;
    const email = raw.trim().toLowerCase();
    const domain = email.split('@').pop()?.trim();
    if (!domain || !domain.includes('.')) return;
    if (!domainMap.has(domain)) domainMap.set(domain, new Set());
    domainMap.get(domain)!.add(email);
  };

  for (const i of integrations) addEmail(i.displayName);
  for (const a of accounts) addEmail(a.accountEmail);

  const domains = await Promise.all(
    [...domainMap.entries()]
      .slice(0, 6)
      .map(([domain, emails]) => inspectDomain(domain, [...emails]))
  );

  let sent = 0;
  let failed = 0;
  let bounced = 0;
  for (const row of outboundStats) {
    if (row.deliveryStatus === 'SENT' || row.deliveryStatus === 'DELIVERED') {
      sent += row._count._all;
    } else if (row.deliveryStatus === 'FAILED') {
      failed += row._count._all;
    } else if (row.deliveryStatus === 'BOUNCED') {
      bounced += row._count._all;
    }
  }
  const totalAttempted = sent + failed + bounced;
  const deliveryRatePct =
    totalAttempted > 0 ? Math.round((sent / totalAttempted) * 1000) / 10 : 100;

  return {
    checkedAt: new Date().toISOString(),
    outbound30d: { sent, failed, bounced, deliveryRatePct },
    domains,
  };
}
