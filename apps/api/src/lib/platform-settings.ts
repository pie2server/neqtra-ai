import { z } from 'zod';
import { prisma, type Plan } from '@neqtra/database';
import { decryptSecret, encryptSecret } from '@neqtra/shared';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const SETTINGS = {
  maintenance_mode: z.boolean(),
  signups_enabled: z.boolean(),
  outbound_calls_stopped: z.boolean(),
  admin_two_factor_required: z.boolean(),
  default_plan_code: z.string().trim().min(1),
  default_trial_days: z.number().int().min(1).max(365),
  default_ai_credit_limit: z.number().int().min(0).max(10_000_000),
  inbound_calls_paused: z.boolean(),
  call_credits_per_minute: z.number().int().min(1).max(100),
  call_max_minutes: z.number().int().min(1).max(60),
  low_credit_warning: z.number().int().min(0).max(100_000),
};

/** Throws a ZodError when a known setting gets a value of the wrong kind. */
export function parseSettingValue(key: string, value: unknown): unknown {
  const schema = SETTINGS[key as keyof typeof SETTINGS];
  return schema ? z.object({ [key]: schema }).parse({ [key]: value })[key] : value;
}

/** The plan, length and credits a new organization's trial starts with. */
export async function getTrialDefaults(): Promise<{
  plan: Plan | null;
  periodEnd: Date;
  credits: number;
}> {
  const stored = await prisma.platformSetting.findMany({
    where: { key: { in: ['default_plan_code', 'default_trial_days', 'default_ai_credit_limit'] } },
  });
  const read = <K extends keyof typeof SETTINGS>(key: K): z.infer<(typeof SETTINGS)[K]> | undefined =>
    SETTINGS[key].safeParse(stored.find((s) => s.key === key)?.value).data as
      | z.infer<(typeof SETTINGS)[K]>
      | undefined;

  const chosen = await prisma.plan.findFirst({
    where: { code: read('default_plan_code') ?? 'starter', isActive: true },
  });
  const plan = chosen ?? (await prisma.plan.findUnique({ where: { code: 'starter' } }));
  return {
    plan,
    periodEnd: new Date(Date.now() + (read('default_trial_days') ?? 14) * 86_400_000),
    credits: read('default_ai_credit_limit') ?? plan?.monthlyAiCredits ?? 0,
  };
}

/** Rules for calls that an admin can change. Read on every call, so they are kept in memory. */
export const callRules = {
  inbound_calls_paused: false,
  call_credits_per_minute: 2,
  call_max_minutes: 15,
  low_credit_warning: 100,
};
const CALL_RULE_DEFAULTS = { ...callRules };

export async function loadCallRules(): Promise<void> {
  const stored = await prisma.platformSetting.findMany({ where: { key: { in: Object.keys(callRules) } } });
  const valid = stored.filter((s) => SETTINGS[s.key as keyof typeof callRules].safeParse(s.value).success);
  Object.assign(callRules, CALL_RULE_DEFAULTS, Object.fromEntries(valid.map((s) => [s.key, s.value])));
}

/** Keys of outside services that an admin saved. They replace the ones in the server's own settings. */
export const SECRET_PREFIX = 'secret:';
const serverValues = new Map<string, string | undefined>();

function apply(name: string, value: string | null): void {
  if (!serverValues.has(name)) serverValues.set(name, process.env[name]);
  const next = value ?? serverValues.get(name);
  if (next === undefined) delete process.env[name];
  else process.env[name] = next;
}

// shortcut: only this process learns of a change at once, tell the others over Redis when a second API runs
export async function loadServiceKeys(): Promise<void> {
  const rows = await prisma.platformSetting.findMany({ where: { key: { startsWith: SECRET_PREFIX } } });
  for (const row of rows) {
    const name = row.key.slice(SECRET_PREFIX.length);
    try {
      apply(name, decryptSecret(String(row.value), env.ENCRYPTION_KEY));
    } catch {
      logger.error({ name }, 'service_keys.unreadable');
    }
  }
}

export async function saveServiceKeys(values: Record<string, string>, userId: string): Promise<void> {
  await prisma.$transaction(
    Object.entries(values).map(([name, plain]) => {
      const value = encryptSecret(plain, env.ENCRYPTION_KEY);
      const key = SECRET_PREFIX + name;
      return prisma.platformSetting.upsert({
        where: { key },
        update: { value, updatedById: userId },
        create: { key, value, updatedById: userId },
      });
    })
  );
  for (const [name, plain] of Object.entries(values)) apply(name, plain);
}

export async function removeServiceKeys(names: string[]): Promise<void> {
  await prisma.platformSetting.deleteMany({ where: { key: { in: names.map((n) => SECRET_PREFIX + n) } } });
  for (const name of names) apply(name, null);
}
