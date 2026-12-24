import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, AlertTriangle, Check } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { payWithRazorpay } from '../../lib/razorpay';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Badge, Card, Skeleton, Tabs } from '../../components/ui/Primitives';

interface PlanDTO {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  currency: string;
  yearlyPriceCents?: number;
  maxUsers?: number;
  maxWorkspaces: number;
  maxAgents: number;
  maxActiveWorkflows?: number;
  monthlyAiCredits: number;
}

interface UsageSummaryDTO {
  planName: string;
  metrics: Array<{ key: string; label: string; used: number; limit: number; percentUsed: number; alertLevel: string }>;
  alerts: Array<{ key: string; label: string; percentUsed: number; alertLevel: string }>;
}

export function BillingPage() {
  const { activeOrgId, user } = useAuthStore();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const pushToast = useToastStore((s) => s.push);

  const [yearly, setYearly] = useState(false);

  const subQuery = useQuery({
    queryKey: ['billing-sub', activeOrgId],
    queryFn: () =>
      api.get<{
        status: string;
        provider: string;
        externalCustomerId: string | null;
        cancelledAt: string | null;
        currentPeriodEnd: string;
        billingInterval: 'MONTH' | 'YEAR';
        plan: PlanDTO;
      } | null>('/billing/subscription'),
    enabled: Boolean(activeOrgId),
  });

  const plansQuery = useQuery({
    queryKey: ['billing-plans'],
    queryFn: () => api.get<PlanDTO[]>('/billing/plans'),
    enabled: Boolean(activeOrgId),
  });

  const usageQuery = useQuery({
    queryKey: ['usage-summary', activeOrgId],
    queryFn: () => api.get<UsageSummaryDTO>('/usage'),
    enabled: Boolean(activeOrgId),
  });

  const invoicesQuery = useQuery({
    queryKey: ['billing-invoices', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; provider: string; amountCents: number; currency: string; status: string; createdAt: string }>>(
        '/billing/invoices'
      ),
    enabled: Boolean(activeOrgId),
  });

  const checkoutMutation = useMutation({
    mutationFn: async ({ plan, provider }: { plan: PlanDTO; provider: 'STRIPE' | 'RAZORPAY' }) => {
      const byYear = yearly && Boolean(plan.yearlyPriceCents);
      const body = { planCode: plan.code, provider, interval: byYear ? 'YEAR' : 'MONTH' };
      if (provider === 'STRIPE') {
        const { checkoutUrl } = await api.post<{ checkoutUrl: string }>('/billing/checkout', body);
        window.location.assign(checkoutUrl);
        return;
      }
      const order = await api.post<Parameters<typeof payWithRazorpay>[0]>('/billing/checkout', body);
      const paid = await payWithRazorpay(order, `${plan.name}: ${byYear ? 'one year' : '30 days'}`, user?.email);
      setSearchParams({ status: paid ? 'success' : 'cancelled' }, { replace: true });
      // The payment is confirmed to the server a moment later
      if (paid) setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['billing-sub'] }), 5000);
    },
    onError: (err) =>
      pushToast({
        title: 'Checkout could not start',
        description: err instanceof Error ? err.message : 'Try again in a moment.',
        variant: 'warning',
      }),
  });

  const portalMutation = useMutation({
    mutationFn: () => api.post<{ url: string }>('/billing/portal'),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (err) =>
      pushToast({
        title: 'Payment details could not be opened',
        description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
        variant: 'warning',
      }),
  });

  const sub = subQuery.data;
  const endsAtPeriodEnd = sub?.status === 'ACTIVE' && Boolean(sub.cancelledAt);

  // Stripe sends people back here after paying or leaving its page
  const checkoutStatus = searchParams.get('status');
  useEffect(() => {
    if (!checkoutStatus) return;
    setSearchParams({}, { replace: true });
    if (checkoutStatus === 'success') {
      pushToast({
        title: 'Payment received',
        description: 'Your plan updates here within a minute.',
        variant: 'success',
      });
    } else {
      pushToast({ title: 'Checkout cancelled. Nothing was charged.', variant: 'warning' });
    }
  }, [checkoutStatus, setSearchParams, pushToast]);

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">
          Billing, Subscription & Usage
        </h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Server-verified Stripe & Razorpay billing with durable quota metering.
        </p>
      </div>

      {/* Current Subscription (Corbel Ocean Hero Card) */}
      <div className="cb-ocean p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center text-white">
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              Current Plan: {subQuery.data?.plan.name ?? 'Starter Trial'}
            </p>
            <p className="text-xs text-white/75 mt-0.5">
              Status: {subQuery.data?.status ?? 'TRIALING'}{sub?.billingInterval === 'YEAR' ? ' · Paid yearly' : ''} · {endsAtPeriodEnd ? 'Ends' : 'Renewal'}:{' '}
              {subQuery.data?.currentPeriodEnd
                ? new Date(subQuery.data.currentPeriodEnd).toLocaleDateString()
                : '—'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {sub?.provider === 'STRIPE' && sub.externalCustomerId && (
            <button
              type="button"
              disabled={portalMutation.isPending}
              onClick={() => portalMutation.mutate()}
              className="rounded-full bg-white/15 border border-white/40 px-3 py-1 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-60"
            >
              Manage payment or cancel
            </button>
          )}
          <span className="rounded-full bg-white/15 border border-white/20 px-3 py-1 text-xs font-semibold text-white">
            {subQuery.data?.status ?? 'TRIALING'}
          </span>
        </div>
      </div>

      {/* Usage Quotas */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#111827]">Current Period Usage & Quotas</h2>
          {usageQuery.data && usageQuery.data.alerts.length > 0 && (
            <Badge variant="warning">
              <AlertTriangle className="h-3 w-3" /> {usageQuery.data.alerts.length} threshold alert(s)
            </Badge>
          )}
        </div>
        {usageQuery.data && usageQuery.data.metrics.some((m) => m.used >= m.limit) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Plan limit reached on one or more quotas. Existing workspaces, agents, and team members remain active, while creating additional resources requires upgrading your plan below.
            </span>
          </div>
        )}
        {usageQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {usageQuery.data?.metrics.map((m) => (
              <div key={m.key} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#111827]">{m.label}</span>
                  <span className="font-mono text-[#6B7280] tabular-nums">
                    {m.used} / {m.limit} ({m.percentUsed}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#F1F3F6] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      m.percentUsed >= 100
                        ? 'bg-[#DC2626]'
                        : m.percentUsed >= 85
                          ? 'bg-[#D97706]'
                          : 'bg-[#111827]'
                    }`}
                    style={{ width: `${Math.min(100, m.percentUsed)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Available Plans */}
      <Tabs
        items={[
          { id: 'month', label: 'Pay monthly' },
          { id: 'year', label: 'Pay yearly' },
        ]}
        value={yearly ? 'year' : 'month'}
        onChange={(id) => setYearly(id === 'year')}
      />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {plansQuery.data?.map((plan) => (
          <Card key={plan.id} className="p-5 flex flex-col justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-[#111827]">{plan.name}</h3>
              <p className="text-2xl font-display font-bold mt-2 tabular-nums">
                {((yearly && plan.yearlyPriceCents ? plan.yearlyPriceCents : plan.monthlyPriceCents) / 100).toLocaleString(undefined, {
                  style: 'currency',
                  currency: plan.currency,
                  maximumFractionDigits: 0,
                })}
                <span className="text-xs font-normal text-[#6B7280]">
                  {yearly && plan.yearlyPriceCents ? ' /year' : ' /mo'}
                </span>
              </p>
              <ul className="mt-4 space-y-1.5 text-xs text-[#4B5563]">
                <li className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#059669]" /> {plan.maxUsers ?? 5} team seats
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#059669]" /> {plan.maxWorkspaces} workspaces
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#059669]" /> {plan.maxAgents} AI agents
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#059669]" /> {plan.maxActiveWorkflows ?? 5} active workflows
                </li>
                <li className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-[#059669]" /> {plan.monthlyAiCredits.toLocaleString()} AI credits a month
                </li>
              </ul>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                className="flex-1"
                loading={checkoutMutation.isPending}
                onClick={() => checkoutMutation.mutate({ plan, provider: 'STRIPE' })}
              >
                Stripe
              </Button>
              {/* Razorpay charges in rupees only */}
              {plan.currency === 'INR' && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  loading={checkoutMutation.isPending}
                  onClick={() => checkoutMutation.mutate({ plan, provider: 'RAZORPAY' })}
                >
                  Razorpay
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* Invoices */}
      <Card className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[#111827]">Invoices</h2>
        {!invoicesQuery.data?.length ? (
          <p className="text-xs text-[#6B7280]">No paid invoices recorded yet.</p>
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {invoicesQuery.data.map((inv) => (
              <div key={inv.id} className="py-2.5 flex items-center justify-between text-xs">
                <span className="font-mono">
                  {inv.provider} · {new Date(inv.createdAt).toLocaleDateString()}
                </span>
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">
                    {(inv.amountCents / 100).toFixed(2)} {inv.currency}
                  </span>
                  <Badge variant={inv.status === 'PAID' ? 'success' : 'warning'}>{inv.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
