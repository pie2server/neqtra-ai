import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, CreditCard, Sparkles, X, Zap } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { Button } from '../ui/Button';

interface TrialStatusResponse {
  status: string;
  planCode: string | null;
  planName: string | null;
  isTrial: boolean;
  trialEndsAt: string | null;
  daysRemaining: number | null;
  creditsRemaining: number;
  monthlyAiCredits: number;
  trialExpired: boolean;
  creditsDepleted: boolean;
  requiresPayment: boolean;
  alertSeverity: 'none' | 'warning' | 'critical';
  alertKind: 'TRIAL_ENDING_3D' | 'TRIAL_ENDING_1D' | 'TRIAL_EXPIRED' | 'CREDITS_DEPLETED' | null;
  alertTitle: string | null;
  alertMessage: string | null;
  isOwner: boolean;
}

export function TrialStatusModal() {
  const navigate = useNavigate();
  const location = useLocation();
  const { activeOrgId } = useAuthStore();
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  const trialQuery = useQuery({
    queryKey: ['billing-trial-status', activeOrgId],
    queryFn: () => api.get<TrialStatusResponse>('/billing/trial-status'),
    enabled: Boolean(activeOrgId),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });

  const data = trialQuery.data;
  const sessionKey =
    activeOrgId && data?.alertKind
      ? `neqtra-trial-alert:${activeOrgId}:${data.alertKind}`
      : null;

  useEffect(() => {
    if (!sessionKey) {
      setDismissedKey(null);
      return;
    }
    try {
      const stored = sessionStorage.getItem(sessionKey);
      if (stored === '1') {
        setDismissedKey(sessionKey);
      } else {
        setDismissedKey(null);
      }
    } catch {
      setDismissedKey(null);
    }
  }, [sessionKey]);

  // Only alert the Organization Owner, and never block the Billing page itself
  const onBillingPage = location.pathname.startsWith('/app/billing');
  if (!data || !data.isOwner || data.alertSeverity === 'none' || onBillingPage) {
    return null;
  }

  const isCritical = data.alertSeverity === 'critical';
  const isOpen = Boolean(sessionKey && dismissedKey !== sessionKey);

  const handleDismiss = () => {
    if (sessionKey) {
      try {
        sessionStorage.setItem(sessionKey, '1');
      } catch {
        // ignore storage errors
      }
      setDismissedKey(sessionKey);
    }
  };

  const handleUpgrade = () => {
    handleDismiss();
    navigate('/app/billing');
  };

  if (!isOpen) {
    if (!data.requiresPayment) return null;
    return (
      <div className="fixed bottom-20 lg:bottom-5 right-4 z-40">
        <button
          type="button"
          onClick={() => navigate('/app/billing')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#0A0F14] text-white text-xs font-semibold border border-emerald-500/40 shadow-xl hover:bg-slate-900 transition-all"
        >
          <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
          <span>{data.trialExpired ? (data.alertTitle ?? 'Your free trial has ended') : '0 AI credits left'}</span>
          <span className="text-emerald-400">Upgrade plan →</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trial-alert-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-surface border border-slate-200 shadow-2xl overflow-hidden">
        {/* Obsidian & Emerald Header */}
        <div
          className="relative px-6 py-5 bg-[#0A0F14] text-white"
          style={{
            backgroundImage: isCritical
              ? 'radial-gradient(ellipse 80% 100% at 100% 0%, rgba(244, 63, 94, 0.25), transparent 65%)'
              : 'radial-gradient(ellipse 80% 100% at 100% 0%, rgba(16, 185, 129, 0.25), transparent 65%)',
          }}
        >
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close billing alert"
            className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold mb-3 border bg-white/10 border-white/15">
            {isCritical ? (
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            )}
            <span className={isCritical ? 'text-rose-200' : 'text-emerald-300'}>
              {data.trialExpired
                ? '14-Day Free Trial Ended'
                : data.creditsDepleted
                  ? 'Free AI Credits Exhausted'
                  : 'Trial Ending Soon'}
            </span>
          </div>

          <h2 id="trial-alert-title" className="text-lg font-display font-bold tracking-tight text-white">
            {data.alertTitle ?? 'Upgrade your Neqtra AI plan'}
          </h2>
          <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
            {data.alertMessage}
          </p>
        </div>

        {/* Status Metrics */}
        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                Trial Status
              </p>
              <p className="mt-1 text-sm font-bold text-slate-900">
                {data.trialExpired
                  ? 'Expired (0 days)'
                  : data.daysRemaining !== null
                    ? `${data.daysRemaining} day${data.daysRemaining === 1 ? '' : 's'} left`
                    : data.status}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                AI Credits Left
              </p>
              <p
                className={`mt-1 text-sm font-bold tabular-nums ${
                  data.creditsRemaining <= 0 ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {data.creditsRemaining.toLocaleString()} credits
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3 flex items-start gap-2.5 text-xs text-emerald-950">
            <Zap className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              An alert has also been sent to your Organization Owner email. Upgrading unlocks uninterrupted AI inbox agents, workflows, and monthly AI credits immediately.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-end gap-2.5 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full sm:w-auto"
              onClick={handleDismiss}
            >
              {isCritical ? 'Continue to Workspace (Read-Only AI)' : 'Remind Me Later'}
            </Button>
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white border-0"
              onClick={handleUpgrade}
            >
              <CreditCard className="h-3.5 w-3.5" />
              Upgrade &amp; Pay for a Plan
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
