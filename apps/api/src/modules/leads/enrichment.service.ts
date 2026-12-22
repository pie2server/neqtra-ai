import { prisma, type Prisma } from '@neqtra/database';
import { NotFoundError, ValidationError } from '@neqtra/shared';
import { recordActivityEvent } from '../../lib/activity.js';

export interface LeadEnrichmentBrief {
  domain: string;
  websiteUrl: string;
  companyName: string;
  industry: string;
  companySummary: string;
  valueProposition: string;
  likelyPainPoints: string[];
  suggestedAngles: string[];
  source: 'website' | 'profile';
  enrichedAt: string;
}

const CONSUMER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
]);

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '::1' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    h.startsWith('169.254.') ||
    h === '0.0.0.0'
  ) {
    return true;
  }
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

function normalizeUrl(raw: string): { domain: string; url: string } {
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Website URL must use http or https');
  }
  const domain = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  if (!domain.includes('.') || isPrivateHost(domain)) {
    throw new ValidationError('Only public company domains can be enriched');
  }
  return { domain, url: `${parsed.protocol}//${parsed.hostname}` };
}

function stripHtmlToSignals(html: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i) ??
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const headings = [...html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((h) => h.length > 3 && h.length < 140)
    .slice(0, 6);

  const cleanText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2400);

  return {
    title: titleMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? '',
    description: metaDescMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? '',
    headings,
    cleanText,
  };
}

function inferIndustry(text: string): string {
  const t = text.toLowerCase();
  if (/\b(saas|software|cloud|api|developer|platform|ai|automation)\b/.test(t)) return 'B2B SaaS / Technology';
  if (/\b(agency|marketing|seo|lead gen|advertising|creative|media)\b/.test(t)) return 'Agency & Growth Services';
  if (/\b(finance|fintech|banking|payments|accounting|insurance)\b/.test(t)) return 'Financial Services';
  if (/\b(health|clinic|medical|patient|pharma|wellness)\b/.test(t)) return 'Healthcare & Life Sciences';
  if (/\b(ecommerce|shop|store|retail|logistics|supply chain)\b/.test(t)) return 'E-Commerce & Retail';
  if (/\b(real estate|property|broker|construction|mortgage)\b/.test(t)) return 'Real Estate & Property';
  if (/\b(consulting|advisory|legal|recruiting|staffing|hr)\b/.test(t)) return 'Professional Services';
  return 'B2B Commercial';
}

export async function enrichLeadCompany(input: {
  organizationId: string;
  workspaceId: string;
  leadId: string;
  actorId: string;
  websiteUrl?: string;
}): Promise<LeadEnrichmentBrief> {
  const lead = await prisma.lead.findFirst({
    where: {
      id: input.leadId,
      organizationId: input.organizationId,
      workspaceId: input.workspaceId,
      deletedAt: null,
    },
    include: { contact: true },
  });
  if (!lead) throw new NotFoundError('Lead');

  const emailDomain = lead.contact.email?.split('@')[1]?.toLowerCase().trim() ?? '';
  const candidate =
    input.websiteUrl?.trim() ||
    lead.contact.website?.trim() ||
    (emailDomain && !CONSUMER_DOMAINS.has(emailDomain) ? emailDomain : '');

  let domain = emailDomain || 'unknown';
  let websiteUrl = '';
  let signals: ReturnType<typeof stripHtmlToSignals> | null = null;

  if (candidate) {
    const normalized = normalizeUrl(candidate);
    domain = normalized.domain;
    websiteUrl = normalized.url;
    try {
      const resp = await fetch(websiteUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'NeqtraResearchBot/1.0 (+https://neqtra.ai)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        const html = (await resp.text()).slice(0, 180_000);
        signals = stripHtmlToSignals(html);
      }
    } catch {
      // Fall back to domain + contact profile metadata cleanly
    }
  }

  const companyName =
    lead.contact.company?.trim() ||
    signals?.title?.split(/[|\-–—:]/)[0]?.trim() ||
    (domain && !CONSUMER_DOMAINS.has(domain)
      ? domain.split('.')[0].replace(/^./, (c) => c.toUpperCase())
      : `${lead.contact.firstName}'s Company`);

  const combinedText = [
    companyName,
    signals?.title ?? '',
    signals?.description ?? '',
    ...(signals?.headings ?? []),
    signals?.cleanText ?? '',
  ].join(' ');

  const industry = inferIndustry(combinedText);
  const companySummary =
    signals?.description ||
    (signals?.headings?.[0]
      ? `${companyName} focuses on "${signals.headings[0]}".`
      : `${companyName} (${industry}) — contact: ${lead.contact.firstName} ${lead.contact.lastName ?? ''}${lead.contact.jobTitle ? `, ${lead.contact.jobTitle}` : ''}.`);

  const valueProposition =
    signals?.headings?.slice(0, 2).join(' · ') ||
    signals?.title ||
    `${industry} solutions delivered via ${domain}`;

  const likelyPainPoints = [
    `Slow inbound reply turnaround causing high-intent ${industry.toLowerCase()} leads to cool off`,
    `Manual inbox triage and calendar back-and-forth across sales reps`,
    `Keeping outbound follow-ups personalized and grounded in accurate company info`,
  ];

  const suggestedAngles = [
    `Reference ${companyName}'s positioning (${valueProposition.slice(0, 90)}) and show how AI replies in under 2 minutes`,
    lead.contact.jobTitle
      ? `Tailor ROI framing for a ${lead.contact.jobTitle}: start in Approval Mode so nothing sends unreviewed`
      : `Offer a 15-minute live walkthrough with Approval Mode enabled so their team stays in full control`,
    `Highlight unified Email + Voice + Calendar booking in one isolated workspace`,
  ];

  const brief: LeadEnrichmentBrief = {
    domain,
    websiteUrl,
    companyName,
    industry,
    companySummary,
    valueProposition,
    likelyPainPoints,
    suggestedAngles,
    source: signals ? 'website' : 'profile',
    enrichedAt: new Date().toISOString(),
  };

  const existingCustom =
    lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
      ? (lead.customFields as Record<string, unknown>)
      : {};

  await prisma.$transaction([
    prisma.lead.update({
      where: { id: lead.id },
      data: {
        customFields: {
          ...existingCustom,
          aiEnrichmentBrief: brief,
        } as unknown as Prisma.InputJsonValue,
      },
    }),
    ...(websiteUrl && !lead.contact.website
      ? [
          prisma.contact.update({
            where: { id: lead.contactId },
            data: {
              website: websiteUrl,
              ...(!lead.contact.company ? { company: companyName } : {}),
            },
          }),
        ]
      : []),
  ]);

  await recordActivityEvent({
    organizationId: input.organizationId,
    workspaceId: input.workspaceId,
    leadId: lead.id,
    contactId: lead.contactId,
    actorId: input.actorId,
    eventType: 'LEAD_UPDATED',
    title: `AI research brief generated for ${companyName}`,
    description: brief.companySummary.slice(0, 160),
  });

  return brief;
}
