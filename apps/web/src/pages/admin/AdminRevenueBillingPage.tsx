import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CreditCard, DollarSign, Receipt, Repeat } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { Badge, Card, EmptyState, Tabs } from '../../components/ui/Primitives';
import {
  ErrorState,
  FilterBar,
  LoadingSkeleton,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';
import { CorbelCount } from '../../components/charts/CorbelCharts';
import { AdminDataTable, type AdminColumn } from '../../components/admin/AdminDataTable';

interface SubscriptionRow {
  id: string;
  provider: string;
  status: string;
  creditsRemaining: number;
  currentPeriodEnd: string;
  externalSubId: string | null;
  plan: { id: string; code: string; name: string; monthlyPriceCents: number; currency: string };
  organization: { id: string; name: string; slug: string; status: string; billingEmail: string | null };
}

interface BillingOverviewDTO {
  summary: {
    estimatedMrrCents: number;
    collectedRevenueCents: number;
    refundedCents: number;
    otherCurrencies: Array<{ currency: string; collectedRevenueCents: number; refundedCents: number }>;
    failedPaymentsCount: number;
    totalTransactions: number;
    totalInvoices: number;
  };
  transactions: Array<{
    id: string;
    organizationId: string;
    provider: string;
    externalPaymentId: string;
    amountCents: number;
    currency: string;
    status: string;
    failureReason: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
  invoices: Array<{
    id: string;
    provider: string;
    externalInvoiceId: string | null;
    amountCents: number;
    currency: string;
    status: string;
    createdAt: string;
    organization?: { name: string };
  }>;
  webhookEvents: Array<{
    id: string;
    provider: string;
    externalEventId: string;
    eventType: string;
    verified: boolean;
    error: string | null;
    createdAt: string;
  }>;
}

export function AdminSubscriptionsPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, status]);

  const query = useQuery({
    queryKey: ['admin-subscriptions', search, status, page],
    queryFn: () =>
      api.getPage<SubscriptionRow>(
        `/admin/subscriptions?search=${encodeURIComponent(search)}&status=${status}&page=${page}&limit=50`
      ),
  });

  const columns: AdminColumn<SubscriptionRow>[] = [
    {
      key: 'org',
      header: 'Organization',
      render: (s) => (
        <div>
          <p className="font-semibold text-[#111827]">{s.organization.name}</p>
          <p className="text-[11px] text-[#6B7280]">{s.organization.billingEmail ?? s.organization.slug}</p>
        </div>
      ),
    },
    {
      key: 'plan',
      header: 'Plan',
      render: (s) => (
        <div>
          <p className="font-medium">{s.plan.name}</p>
          <p className="text-[11px] text-[#6B7280] font-mono">
            {s.plan.currency} {(s.plan.monthlyPriceCents / 100).toFixed(2)}/mo · {s.provider}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => <StatusIndicator status={s.status} />,
    },
    {
      key: 'credits',
      header: 'AI Credits',
      render: (s) => <span className="font-mono tabular-nums">{s.creditsRemaining.toLocaleString()}</span>,
    },
    {
      key: 'periodEnd',
      header: 'Period End',
      align: 'right',
      render: (s) => (
        <span className="text-xs text-[#6B7280] tabular-nums">
          {new Date(s.currentPeriodEnd).toLocaleDateString()}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Subscriptions Directory</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Monitor active, trialing, past-due, and cancelled tenant subscriptions across Stripe and Razorpay.
          </p>
        </div>
        <Link
          to="/admin/plans"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F3F4F6]"
        >
          <CreditCard className="h-3.5 w-3.5" /> Plan Catalog &amp; Quotas
        </Link>
      </div>

      <FilterBar search={search} onSearchChange={setSearch} searchPlaceholder="Search organization...">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
        >
          <option value="ALL">All Statuses</option>
          {['ACTIVE', 'TRIALING', 'PAST_DUE', 'GRACE_PERIOD', 'CANCELLED', 'PAUSED'].map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </FilterBar>

      <AdminDataTable
        columns={columns}
        rows={query.data?.data ?? []}
        page={page}
        totalPages={query.data?.meta.totalPages}
        total={query.data?.meta.total}
        onPageChange={setPage}
        rowKey={(s) => s.id}
        loading={query.isLoading}
        error={
          query.isError
            ? query.error instanceof ApiClientError
              ? query.error.message
              : 'Failed to load subscriptions'
            : null
        }
        onRetry={() => query.refetch()}
        emptyIcon={<Repeat className="h-5 w-5" />}
        emptyTitle="No subscriptions match"
      />
    </div>
  );
}

export function AdminBillingPage() {
  const [tab, setTab] = useState<'transactions' | 'invoices' | 'webhooks'>('transactions');

  const billingQuery = useQuery({
    queryKey: ['admin-billing'],
    queryFn: () => api.get<BillingOverviewDTO>('/admin/billing'),
  });

  const d = billingQuery.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Billing &amp; Payment Ledger</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Webhook-verified Stripe and Razorpay transactions, invoices, failed charges, and refunds.
          </p>
        </div>
        <Badge variant="neutral">Read-only ledger · Webhook lifecycle enforced</Badge>
      </div>

      {billingQuery.isError ? (
        <ErrorState onRetry={() => billingQuery.refetch()} />
      ) : billingQuery.isLoading || !d ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="cb-tile cb-mint p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" /> Collected Cash Revenue
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount
                  value={d.summary.collectedRevenueCents / 100}
                  format={(n) => `$${Math.round(n).toLocaleString()}`}
                />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                {d.summary.totalTransactions} payment records
                {d.summary.otherCurrencies.map(
                  (c) => ` · plus ${(c.collectedRevenueCents / 100).toLocaleString()} ${c.currency}`
                )}
              </p>
            </div>
            <div className="cb-tile cb-sky p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <DollarSign className="h-3.5 w-3.5" /> Estimated Monthly Recurring
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount
                  value={d.summary.estimatedMrrCents / 100}
                  format={(n) => `$${Math.round(n).toLocaleString()}`}
                />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                Derived from ACTIVE subscriptions (estimated)
              </p>
            </div>
            <div className="cb-tile cb-coral p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Failed Payments
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount value={d.summary.failedPaymentsCount} />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                Requires webhook retry or card update
              </p>
            </div>
            <div className="cb-tile cb-lemon p-5">
              <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
                <Receipt className="h-3.5 w-3.5" /> Refunded Total
              </p>
              <p className="text-[30px] font-bold mt-2 tabular-nums leading-none tracking-[-0.03em]">
                <CorbelCount
                  value={d.summary.refundedCents / 100}
                  format={(n) => `$${n.toFixed(2)}`}
                />
              </p>
              <p className="text-[11.5px] opacity-75 mt-1.5">
                {d.summary.totalInvoices} generated invoices
              </p>
            </div>
          </div>

          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { id: 'transactions', label: 'Payment Transactions', count: d.summary.totalTransactions },
              { id: 'invoices', label: 'Invoices', count: d.summary.totalInvoices },
              { id: 'webhooks', label: 'Billing Webhooks', count: d.webhookEvents.length },
            ]}
          />

          {tab === 'transactions' && (
            <AdminDataTable
              rows={d.transactions}
              rowKey={(t) => t.id}
              emptyIcon={<Receipt className="h-5 w-5" />}
              emptyTitle="No payment transactions recorded"
              emptyDescription="Transactions appear automatically when Stripe or Razorpay webhooks are delivered."
              columns={[
                {
                  key: 'provider',
                  header: 'Provider / ID',
                  render: (t) => (
                    <div>
                      <p className="font-semibold">{t.provider}</p>
                      <p className="text-[11px] font-mono text-[#6B7280]">{t.externalPaymentId}</p>
                    </div>
                  ),
                },
                {
                  key: 'amount',
                  header: 'Amount',
                  render: (t) => (
                    <span className="font-mono font-semibold">
                      {(t.amountCents / 100).toFixed(2)} {t.currency}
                    </span>
                  ),
                },
                { key: 'status', header: 'Status', render: (t) => <StatusIndicator status={t.status} /> },
                {
                  key: 'note',
                  header: 'Reason',
                  render: (t) => <span className="text-xs text-[#6B7280]">{t.failureReason ?? '—'}</span>,
                },
                {
                  key: 'createdAt',
                  header: 'Recorded',
                  align: 'right',
                  render: (t) => (
                    <span className="text-xs text-[#6B7280] tabular-nums">
                      {new Date(t.createdAt).toLocaleString()}
                    </span>
                  ),
                },
              ]}
            />
          )}

          {tab === 'invoices' && (
            <AdminDataTable
              rows={d.invoices}
              rowKey={(i) => i.id}
              emptyTitle="No invoices generated yet"
              columns={[
                {
                  key: 'org',
                  header: 'Organization',
                  render: (i) => <span className="font-medium">{i.organization?.name ?? '—'}</span>,
                },
                {
                  key: 'ext',
                  header: 'Invoice ID',
                  render: (i) => <span className="font-mono text-xs">{i.externalInvoiceId ?? i.id.slice(0, 8)}</span>,
                },
                {
                  key: 'amount',
                  header: 'Amount',
                  render: (i) => (
                    <span className="font-mono">
                      {(i.amountCents / 100).toFixed(2)} {i.currency}
                    </span>
                  ),
                },
                { key: 'status', header: 'Status', render: (i) => <StatusIndicator status={i.status} /> },
                {
                  key: 'createdAt',
                  header: 'Date',
                  align: 'right',
                  render: (i) => <span className="text-xs text-[#6B7280]">{new Date(i.createdAt).toLocaleDateString()}</span>,
                },
              ]}
            />
          )}

          {tab === 'webhooks' && (
            <Card className="p-4">
              {d.webhookEvents.length === 0 ? (
                <EmptyState
                  icon={<Receipt className="h-4 w-4" />}
                  title="No billing webhook events logged"
                  description="Cryptographically verified Stripe & Razorpay webhook logs will appear here."
                />
              ) : (
                <div className="divide-y divide-[#F0F0F0] text-xs">
                  {d.webhookEvents.map((w) => (
                    <div key={w.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold">{w.eventType}</span> · {w.provider} ·{' '}
                        <span className="text-[#6B7280]">{w.externalEventId}</span>
                      </div>
                      <Badge variant={w.verified ? 'success' : 'danger'}>
                        {w.verified ? 'Verified' : 'Rejected'}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
