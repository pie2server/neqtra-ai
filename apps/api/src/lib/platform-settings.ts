import { z } from 'zod';
import { prisma, type Plan } from '@neqtra/database';

const SETTINGS = {
  maintenance_mode: z.boolean(),
  signups_enabled: z.boolean(),
  outbound_calls_stopped: z.boolean(),
  admin_two_factor_required: z.boolean(),
  default_plan_code: z.string().trim().min(1),
  default_trial_days: z.number().int().min(1).max(365),
  default_ai_credit_limit: z.number().int().min(0).max(10_000_000),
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
