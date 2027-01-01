import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  AdminBillingOverview,
  BillingStatus,
  PlanConfig,
  SheetUser,
} from '../types';
import {
  BillingApiError,
  apiAdminSetPlan,
  apiCreateCheckout,
  apiGetAdminBillingOverview,
  apiGetBillingStatus,
  apiVerifyPolar,
  apiVerifyUddoktaPay,
} from '../lib/billingClient';
import { formatDateTime } from '../lib/validation';

interface BillingViewProps {
  currentUser: SheetUser;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onStatusChange?: (status: BillingStatus) => void;
}

function formatMoney(amount: number, currency: 'BDT' | 'USD'): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return currency === 'USD'
    ? `$${Number.isInteger(num) ? num : num.toFixed(2)}`
    : `৳${Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(2)}`;
}

function formatDaysRemaining(expiresAt: string): string | null {
  if (!expiresAt) return null;
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const totalHours = Math.ceil(diffMs / (1000 * 60 * 60));
  if (totalHours < 24) {
    return `${totalHours} ${totalHours === 1 ? 'hour' : 'hours'} left`;
  }
  const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  return `${days} ${days === 1 ? 'day' : 'days'} left`;
}

function buildFallbackPlans(bdt: number, usd: number, freeSectorLimit: number): PlanConfig[] {
  return [
    {
      planId: 'FREE',
      name: 'Free',
      priceBdt: 0,
      priceUsd: 0,
      durationDays: 0,
      mailboxLimit: freeSectorLimit,
      allowPrivate: false,
      allowCsv: false,
      hasPolarProduct: false,
      active: true,
    },
    {
      planId: 'PRO_MONTHLY',
      name: 'Pro Monthly',
      priceBdt: bdt,
      priceUsd: usd,
      durationDays: 30,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      hasPolarProduct: true,
      active: true,
    },
    {
      planId: 'BUSINESS_MONTHLY',
      name: 'Business / Agency (Monthly)',
      priceBdt: 999,
      priceUsd: 12,
      durationDays: 30,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      hasPolarProduct: false,
      active: true,
    },
    {
      planId: 'BUSINESS_YEARLY',
      name: 'Business / Agency (Yearly)',
      priceBdt: 9999,
      priceUsd: 120,
      durationDays: 365,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      hasPolarProduct: false,
      active: true,
    },
  ];
}

const billingStatusCache = new Map<string, { data: BillingStatus; ts: number }>();
const adminOverviewCache = new Map<string, { data: AdminBillingOverview; ts: number }>();
const BILLING_CACHE_TTL_MS = 60_000;
const ADMIN_CACHE_TTL_MS = 30_000;

export const BillingView: React.FC<BillingViewProps> = ({
  currentUser,
  onNotify,
  onStatusChange,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const userEmailKey = currentUser.googleEmail.trim().toLowerCase();
  const initialCachedStatus = (() => {
    const entry = billingStatusCache.get(userEmailKey);
    return entry && Date.now() - entry.ts < BILLING_CACHE_TTL_MS ? entry.data : null;
  })();
  const initialCachedAdmin = (() => {
    if (!isAdmin) return null;
    const entry = adminOverviewCache.get(userEmailKey);
    return entry && Date.now() - entry.ts < ADMIN_CACHE_TTL_MS ? entry.data : null;
  })();

  const [status, setStatus] = useState<BillingStatus | null>(initialCachedStatus);
  const [isLoading, setIsLoading] = useState(!initialCachedStatus);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [isVerifyingReturn, setIsVerifyingReturn] = useState(false);

  // Admin state
  const [adminOverview, setAdminOverview] = useState<AdminBillingOverview | null>(initialCachedAdmin);
  const [grantEmail, setGrantEmail] = useState('');
  const [grantPlanId, setGrantPlanId] = useState('PRO_MONTHLY');
  const [grantDays, setGrantDays] = useState('30');
  const [isUpdatingGrant, setIsUpdatingGrant] = useState(false);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const processedReturnRef = useRef<Set<string>>(new Set());

  const loadBilling = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const nextStatus = await apiGetBillingStatus();
        billingStatusCache.set(userEmailKey, { data: nextStatus, ts: Date.now() });
        setStatus(nextStatus);
        onStatusChangeRef.current?.(nextStatus);
        if (nextStatus.isAdmin || isAdmin) {
          const overview = await apiGetAdminBillingOverview().catch(() => null);
          if (overview) {
            adminOverviewCache.set(userEmailKey, { data: overview, ts: Date.now() });
            setAdminOverview(overview);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load billing information.';
        setLoadError(msg);
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [isAdmin, userEmailKey]
  );

  useEffect(() => {
    const entry = billingStatusCache.get(userEmailKey);
    const hasFreshCache = Boolean(entry && Date.now() - entry.ts < BILLING_CACHE_TTL_MS);
    loadBilling(hasFreshCache);
  }, [loadBilling, userEmailKey]);

  // Handle redirect return from UddoktaPay or Polar.sh
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billingFlag = params.get('billing');
    if (!billingFlag) return;

    const gateway = (params.get('gateway') || '').toLowerCase();
    const invoiceId = params.get('invoice_id') || params.get('invoiceId') || '';
    const checkoutId = params.get('checkout_id') || params.get('checkoutId') || '';

    const cleanUrl = () => {
      params.delete('billing');
      params.delete('gateway');
      params.delete('purpose');
      params.delete('invoice_id');
      params.delete('invoiceId');
      params.delete('checkout_id');
      params.delete('checkoutId');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    };

    if (billingFlag === 'cancel') {
      cleanUrl();
      onNotify('info', 'Payment Cancelled', 'No charge was made. You can subscribe anytime.');
      return;
    }

    if (billingFlag === 'success') {
      const returnKey = `${gateway}:${invoiceId || checkoutId || 'none'}`;
      if (processedReturnRef.current.has(returnKey)) return;
      processedReturnRef.current.add(returnKey);
      cleanUrl();

      if (gateway === 'uddoktapay' && invoiceId) {
        setIsVerifyingReturn(true);
        apiVerifyUddoktaPay(invoiceId)
          .then((res) => {
            onNotify('success', 'Plan Activated', res.message);
            return loadBilling(true);
          })
          .catch((err) => {
            onNotify(
              'error',
              'Verification Pending',
              err instanceof Error ? err.message : 'Please refresh in a moment.'
            );
          })
          .finally(() => {
            setIsVerifyingReturn(false);
          });
      } else if (gateway === 'polar' && checkoutId) {
        setIsVerifyingReturn(true);
        apiVerifyPolar(checkoutId)
          .then((res) => {
            onNotify('success', 'Plan Activated', res.message);
            return loadBilling(true);
          })
          .catch((err) => {
            onNotify(
              'error',
              'Verification Pending',
              err instanceof Error ? err.message : 'Please refresh in a moment.'
            );
          })
          .finally(() => {
            setIsVerifyingReturn(false);
          });
      } else {
        onNotify(
          'info',
          'Payment Received',
          'Your subscription is being confirmed automatically by our server. Refresh shortly if your plan is not active yet.'
        );
        window.setTimeout(() => loadBilling(true), 2500);
      }
    }
  }, [loadBilling, onNotify]);

  const handleStartCheckout = async (gateway: 'UDDOKTAPAY' | 'POLAR', planId: string) => {
    const key = `checkout:${gateway}:${planId}`;
    setBusyAction(key);
    try {
      const { checkoutUrl } = await apiCreateCheckout(gateway, planId);
      window.location.assign(checkoutUrl);
    } catch (err) {
      const message =
        err instanceof BillingApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Unable to start checkout.';
      onNotify('error', 'Checkout Unavailable', message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdminPlanAction = async (planId: string, targetEmail?: string, daysOverride?: number) => {
    const email = (targetEmail ?? grantEmail).trim().toLowerCase();
    if (!email || !email.includes('@')) {
      onNotify('error', 'Invalid Email', 'Enter a valid user Google email address.');
      return;
    }
    const isFree = planId === 'FREE';
    setIsUpdatingGrant(true);
    try {
      const res = await apiAdminSetPlan({
        email,
        plan: isFree ? 'FREE' : planId,
        planId,
        days: isFree ? undefined : (daysOverride ?? (Number(grantDays) || 30)),
      });
      onNotify('success', isFree ? 'Moved to Free Plan' : 'Plan Updated', res.message);
      setGrantEmail('');
      await loadBilling(true);
    } catch (err) {
      onNotify('error', 'Update Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsUpdatingGrant(false);
    }
  };

  const pricing = status?.pricing || { bdt: 500, usd: 5, freeSectorLimit: 5 };
  const plans =
    status?.plans && status.plans.length > 0
      ? status.plans
      : buildFallbackPlans(pricing.bdt, pricing.usd, pricing.freeSectorLimit);
  const selectablePaidPlans = plans.filter((p) => p.planId !== 'FREE');
  const effectivePlan = isAdmin || status?.effectivePlan === 'PRO' ? 'PRO' : 'FREE';
  const activePlanId = isAdmin ? 'ADMIN' : status?.planId || (effectivePlan === 'PRO' ? 'PRO_MONTHLY' : 'FREE');
  const activePlanLabel = isAdmin
    ? 'Admin (Full Access)'
    : status?.planName || (effectivePlan === 'PRO' ? 'Pro Monthly' : 'Free');
  const uddoktaReady = Boolean(status?.gateways.uddoktapay);
  const polarReady = Boolean(status?.gateways.polar);

  return (
    <div className="space-y-6">
      {isVerifyingReturn && (
        <section className="rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 flex items-center gap-3">
          <RefreshCw className="h-4 w-4 animate-spin text-blue-700" />
          <p className="text-sm font-medium text-blue-900">
            Verifying your subscription securely with the payment gateway...
          </p>
        </section>
      )}

      {/* Current Plan Summary */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-slate-900">
              Current Plan:{' '}
              <span className={effectivePlan === 'PRO' ? 'text-blue-700' : 'text-slate-700'}>
                {activePlanLabel}
              </span>
            </h2>
            <span
              className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                effectivePlan === 'PRO'
                  ? 'border-blue-200 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
              }`}
            >
              {isAdmin ? 'Full Access' : status?.status || 'FREE'}
            </span>
            {!isAdmin && status?.plan === 'PRO' && status.expiresAt && (() => {
              const remainingLabel = formatDaysRemaining(status.expiresAt);
              return remainingLabel ? (
                <span className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 tabular-nums">
                  {remainingLabel}
                </span>
              ) : null;
            })()}
          </div>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'Administrator accounts include unlimited department records, team reports, CSV exports, and Priority Support.'
              : status?.plan === 'PRO' && status.expiresAt
                ? `Active through ${formatDateTime(status.expiresAt)} via ${status.gateway || 'Billing'}.`
                : `Free plan includes contact lookups, up to ${pricing.freeSectorLimit} active departments, and the daily work dashboard.`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadBilling(false)}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </section>

      {loadError && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          {loadError}
        </section>
      )}

      {/* Standard SaaS Subscription Plans */}
      <section className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {plans.map((plan) => {
          const isFree = plan.planId === 'FREE';
          const isProHighlighted = plan.planId === 'PRO_MONTHLY';
          const isBusiness = plan.planId.startsWith('BUSINESS');
          const isYearly = plan.planId === 'BUSINESS_YEARLY';
          const isCurrent =
            (isFree && effectivePlan === 'FREE') ||
            (!isFree && (activePlanId === plan.planId || (activePlanId === 'PRO' && isProHighlighted)));
          const durationLabel =
            plan.durationDays === 365
              ? 'year'
              : plan.durationDays === 30
                ? 'month'
                : `${plan.durationDays} days`;
          const canPayPolar = !isFree && polarReady && plan.hasPolarProduct && plan.priceUsd > 0;

          return (
            <article
              key={plan.planId}
              className={`flex flex-col rounded-xl bg-white p-6 ${
                isProHighlighted
                  ? 'border-2 border-blue-700'
                  : isBusiness
                    ? 'border border-slate-300'
                    : 'border border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    {!isFree && (
                      <Sparkles className={`h-4 w-4 ${isProHighlighted ? 'text-blue-700' : 'text-slate-700'}`} />
                    )}
                    <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {isFree
                      ? 'Starter contact lookup & department directory for small workflows.'
                      : isYearly
                        ? 'Best value for growing agencies with 10 team seats and annual billing.'
                        : isBusiness
                          ? 'Built for teams & agencies with shared seats, work-hour tracking & support.'
                          : 'Unlimited department records, daily work reports, and CSV exports.'}
                  </p>
                </div>
                {isCurrent && (
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                      isFree
                        ? 'border-slate-200 bg-slate-100 text-slate-700'
                        : 'border-blue-200 bg-blue-50 text-blue-800'
                    }`}
                  >
                    {isFree ? 'Current' : 'Active'}
                  </span>
                )}
              </div>

              <div className="mt-5 pb-5 border-b border-slate-100 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                {isFree ? (
                  <>
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">৳0</span>
                    <span className="text-xs text-slate-500">/ $0 per month</span>
                  </>
                ) : (
                  <>
                    <div>
                      <span className="text-3xl font-bold text-slate-900 tabular-nums">
                        {formatMoney(plan.priceBdt, 'BDT')}
                      </span>
                      <span className="ml-1 text-xs text-slate-500">/ {durationLabel} (BD)</span>
                    </div>
                    <span className="text-slate-300">|</span>
                    <div>
                      <span className="text-2xl font-bold text-slate-800 tabular-nums">
                        {formatMoney(plan.priceUsd, 'USD')}
                      </span>
                      <span className="ml-1 text-xs text-slate-500">/ {durationLabel} (Intl)</span>
                    </div>
                  </>
                )}
              </div>

              <ul className="mt-5 space-y-2.5 text-sm text-slate-700 flex-1">
                {isFree ? (
                  <>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>Contact lookup &amp; internal directory assignment</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>Up to <strong>{pricing.freeSectorLimit}</strong> active departments / sectors</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>Daily work summary dashboard</span>
                    </li>
                  </>
                ) : isBusiness ? (
                  <>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>Everything in Pro Monthly</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>
                        <strong>{isYearly ? '10' : '5'} team member seats</strong> with shared workspace access
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>Live work-hour tracking, shift logs &amp; team activity reports</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>Priority Support ticket queue</span>
                    </li>
                  </>
                ) : (
                  <>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span><strong>Unlimited</strong> departments &amp; contact records</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>Full daily work logs &amp; audit trail search</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>One-click <strong>CSV Export</strong> for reporting</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>Server-verified {plan.durationDays}-day subscription</span>
                    </li>
                  </>
                )}
              </ul>

              {!isFree && (
                <div className="mt-6 space-y-2">
                  <button
                    type="button"
                    disabled={!uddoktaReady || busyAction !== null}
                    onClick={() => handleStartCheckout('UDDOKTAPAY', plan.planId)}
                    className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      isProHighlighted
                        ? 'bg-blue-700 text-white hover:bg-blue-800'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    <CreditCard className="h-4 w-4" />
                    {busyAction === `checkout:UDDOKTAPAY:${plan.planId}`
                      ? 'Opening UddoktaPay...'
                      : `Subscribe ${formatMoney(plan.priceBdt, 'BDT')} (bKash / Nagad / Card)`}
                  </button>

                  <button
                    type="button"
                    disabled={!canPayPolar || busyAction !== null}
                    onClick={() => handleStartCheckout('POLAR', plan.planId)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Globe className="h-4 w-4" />
                    {busyAction === `checkout:POLAR:${plan.planId}`
                      ? 'Opening Checkout...'
                      : `Subscribe ${formatMoney(plan.priceUsd, 'USD')} Internationally`}
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {/* Security & Subscription Note */}
      <section className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4 flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <p className="text-xs leading-relaxed text-slate-600">
          All subscription payments are processed securely by <strong>UddoktaPay</strong> (Bangladesh) or{' '}
          <strong>Polar.sh</strong> (International). TeamWorkspace.site never sees or stores your bKash PIN,
          Nagad PIN, or credit card details. You can review our cancellation and refund terms anytime in the{' '}
          <a href="/terms-of-service.html" target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 hover:underline">
            Terms of Service
          </a>
          .
        </p>
      </section>

      {/* User's Payment History */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">Your Payment History</h3>
        </div>
        {!status || status.payments.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500">
            No payments recorded for your account yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Gateway</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {status.payments.map((p) => (
                  <tr key={`${p.paymentId}-${p.invoiceId}`}>
                    <td className="px-5 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatDateTime(p.verifiedAt || p.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">
                      {p.plan || '—'}
                    </td>
                    <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{p.gateway}</td>
                    <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                      {p.invoiceId || p.paymentId}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {p.currency === 'USD' ? `$${p.amount}` : `৳${p.amount}`}
                    </td>
                    <td className="px-5 py-3 font-semibold text-emerald-700 whitespace-nowrap">
                      {p.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Admin Billing Console */}
      {isAdmin && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Admin Subscription Management</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Monitor active subscriptions, verified revenue, and manage user plans manually.
            </p>
          </div>

          <div className="p-5 space-y-5">
            {adminOverview && (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Active Paid Users</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                    {adminOverview.summary.activeProUsers}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Verified Payments</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                    {adminOverview.summary.totalPayments}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">BDT Revenue</p>
                  <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatMoney(adminOverview.summary.revenueBdt, 'BDT')}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">USD Revenue</p>
                  <p className="mt-1 text-2xl font-bold text-blue-700 tabular-nums">
                    {formatMoney(adminOverview.summary.revenueUsd, 'USD')}
                  </p>
                </div>
              </div>
            )}

            {/* Grant / Revoke Plan */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  User Google Email
                </label>
                <input
                  type="email"
                  value={grantEmail}
                  onChange={(e) => setGrantEmail(e.target.value)}
                  placeholder="member@gmail.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Plan
                </label>
                <select
                  value={grantPlanId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setGrantPlanId(nextId);
                    const matched = selectablePaidPlans.find((p) => p.planId === nextId);
                    if (matched && matched.durationDays > 0) {
                      setGrantDays(String(matched.durationDays));
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {selectablePaidPlans.map((p) => (
                    <option key={p.planId} value={p.planId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Days
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={grantDays}
                  onChange={(e) => setGrantDays(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="md:col-span-3 flex items-end gap-2">
                <button
                  type="button"
                  disabled={isUpdatingGrant}
                  onClick={() => handleAdminPlanAction(grantPlanId)}
                  className="flex-1 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  Grant Plan
                </button>
                <button
                  type="button"
                  disabled={isUpdatingGrant}
                  onClick={() => handleAdminPlanAction('FREE')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Set Free
                </button>
              </div>
            </div>

            {adminOverview && adminOverview.subscriptions.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">User Email</th>
                      <th className="px-4 py-2.5">Plan</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Gateway</th>
                      <th className="px-4 py-2.5">Expires</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {adminOverview.subscriptions.map((sub) => {
                      const isPaidActive = sub.plan !== 'FREE' && sub.status === 'ACTIVE';
                      return (
                        <tr key={sub.email}>
                          <td className="px-4 py-2.5 font-mono text-slate-800">{sub.email}</td>
                          <td className="px-4 py-2.5 font-semibold text-slate-900">{sub.plan}</td>
                          <td className="px-4 py-2.5 text-slate-600">{sub.status}</td>
                          <td className="px-4 py-2.5 text-slate-600">{sub.gateway || '—'}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                            {sub.expiresAt ? formatDateTime(sub.expiresAt) : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {isPaidActive ? (
                              <button
                                type="button"
                                disabled={isUpdatingGrant}
                                onClick={() => handleAdminPlanAction('FREE', sub.email)}
                                className="text-red-700 hover:underline font-medium"
                              >
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isUpdatingGrant}
                                onClick={() => handleAdminPlanAction('PRO_MONTHLY', sub.email, 30)}
                                className="text-blue-700 hover:underline font-medium"
                              >
                                Grant 30d
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
