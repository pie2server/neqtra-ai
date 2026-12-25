/**
 * What a Super Admin may do while impersonating a customer (support session).
 *
 * Deny by default: reads are allowed except bulk exports; writes are allowed only if listed
 * here. Listed writes are internal, support-style fixes that neither create standing access
 * (keys, members, invitations, orgs) nor send customer data to a new external destination
 * (webhooks, integrations, AI providers, workflows, outbound messages, approvals that send).
 */
type Rule = [method: string, path: RegExp];

const ID = '[^/]+';
const rule = (method: string, path: string): Rule => [method, new RegExp(`^/api/v1${path}$`)];

const ALLOWED_WRITES: Rule[] = [
  rule('POST', '/auth/impersonation/end'),
  rule('POST', '/auth/logout'),
  rule('POST', `/notifications/${ID}/read`),
  rule('POST', '/notifications/read-all'),
  // CRM data corrections
  rule('PATCH', `/leads/${ID}`),
  rule('POST', `/leads/${ID}/notes`),
  rule('POST', '/pipelines/move-lead'),
  rule('PATCH', `/contacts/${ID}`),
  // Inbox triage without sending anything
  rule('PATCH', `/conversations/${ID}`),
  rule('POST', `/conversations/${ID}/assign`),
  rule('POST', `/conversations/${ID}/notes`),
  rule('POST', `/ai/approvals/${ID}/reject`),
  rule('POST', `/workflows/approvals/${ID}/reject`),
  // Stopping things that misbehave
  rule('POST', `/ai/agents/${ID}/pause`),
  rule('POST', `/workflows/executions/${ID}/cancel`),
  rule('POST', `/workflows/sequences/${ID}/cancel`),
  // Diagnostics against already-configured destinations
  rule('POST', `/integrations/${ID}/test`),
  rule('POST', `/integrations/${ID}/sync`),
  rule('POST', '/knowledge/retrieve'),
];

const BLOCKED_READS: Rule[] = [
  rule('GET', '/leads/export'),
  rule('GET', '/contacts/export'),
  rule('GET', `/reports/${ID}/export`),
  rule('GET', '/dialer/calls/export'),
  rule('GET', '/dialer/sip-credentials'),
  rule('GET', `/organizations/${ID}/export`),
];

const matches = (rules: Rule[], method: string, path: string) =>
  rules.some(([m, re]) => m === method && re.test(path));

/**
 * Express routing is case-insensitive and ignores repeated/trailing slashes, so the policy must
 * compare the same canonical form. Percent-decoded variants are evaluated too: reads are
 * blocked if any form is blocked, writes are allowed only if every form is allowed.
 */
function canonicalPaths(rawPath: string): string[] {
  const canon = (p: string) => {
    const c = p.toLowerCase().replace(/\/{2,}/g, '/');
    return c.length > 1 ? c.replace(/\/+$/, '') : c;
  };
  const forms = [canon(rawPath)];
  if (rawPath.includes('%')) {
    try {
      forms.push(canon(decodeURIComponent(rawPath)));
    } catch {
      forms.push('%invalid%'); // undecodable: matches no allow rule, so writes are denied
    }
  }
  return forms;
}

export function isImpersonationRequestAllowed(method: string, rawPath: string): boolean {
  const verb = method.toUpperCase();
  const paths = canonicalPaths(rawPath);
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') {
    return !paths.some((p) => matches(BLOCKED_READS, 'GET', p));
  }
  return paths.every((p) => matches(ALLOWED_WRITES, verb, p));
}
