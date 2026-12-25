import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  AdminBillingOverview,
  BillingStatus,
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

export const BillingView: React.FC<BillingViewProps> = ({
  currentUser,
  onNotify,
  onStatusChange,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startingGateway, setStartingGateway] = useState<'UDDOKTAPAY' | 'POLAR' | null>(null);
  const [isVerifyingReturn, setIsVerifyingReturn] = useState(false);

  // Admin state
  const [adminOverview, setAdminOverview] = useState<AdminBillingOverview | null>(null);
  const [grantEmail, setGrantEmail] = useState('');
  const [grantDays, setGrantDays] = useState('30');
  const [isUpdatingGrant, setIsUpdatingGrant] = useState(false);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const loadBilling = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setLoadError(null);
      try {
        const nextStatus = await apiGetBillingStatus();
        setStatus(nextStatus);
        onStatusChangeRef.current?.(nextStatus);
        if (nextStatus.isAdmin || isAdmin) {
          const overview = await apiGetAdminBillingOverview().catch(() => null);
          if (overview) setAdminOverview(overview);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load billing information.';
        setLoadError(msg);
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    loadBilling(false);
  }, [loadBilling]);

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
      onNotify('info', 'Payment Cancelled', 'No charge was made. You can upgrade whenever you are ready.');
      return;
    }

    if (billingFlag === 'success') {
      if (gateway === 'uddoktapay' && invoiceId) {
        setIsVerifyingReturn(true);
        apiVerifyUddoktaPay(invoiceId)
          .then((res) => {
            onNotify('success', 'Pro Plan Activated', res.message);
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
            cleanUrl();
          });
      } else if (gateway === 'polar' && checkoutId) {
        setIsVerifyingReturn(true);
        apiVerifyPolar(checkoutId)
          .then((res) => {
            onNotify('success', 'Pro Plan Activated', res.message);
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
            cleanUrl();
          });
      } else {
        cleanUrl();
        onNotify(
          'info',
          'Payment Received',
          'Your payment is being confirmed automatically by our server. Refresh shortly if Pro is not active yet.'
        );
        window.setTimeout(() => loadBilling(true), 2500);
      }
    }
  }, [loadBilling, onNotify]);

  const handleStartCheckout = async (gateway: 'UDDOKTAPAY' | 'POLAR') => {
    setStartingGateway(gateway);
    try {
      const { checkoutUrl } = await apiCreateCheckout(gateway);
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
      setStartingGateway(null);
    }
  };

  const handleAdminPlanAction = async (plan: 'PRO' | 'FREE', targetEmail?: string) => {
    const email = (targetEmail ?? grantEmail).trim().toLowerCase();
    if (!email || !email.includes('@')) {
      onNotify('error', 'Invalid Email', 'Enter a valid user Google email address.');
      return;
    }
    setIsUpdatingGrant(true);
    try {
      const res = await apiAdminSetPlan({
        email,
        plan,
        days: plan === 'PRO' ? Number(grantDays) || 30 : undefined,
      });
      onNotify('success', plan === 'PRO' ? 'Pro Plan Granted' : 'Moved to Free Plan', res.message);
      setGrantEmail('');
      await loadBilling(true);
    } catch (err) {
      onNotify('error', 'Update Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsUpdatingGrant(false);
    }
  };

  const pricing = status?.pricing || { bdt: 299, usd: 5, freeMailboxLimit: 5 };
  const effectivePlan = isAdmin || status?.effectivePlan === 'PRO' ? 'PRO' : 'FREE';
  const uddoktaReady = Boolean(status?.gateways.uddoktapay);
  const polarReady = Boolean(status?.gateways.polar);

  return (
    <div className="space-y-6">
      {isVerifyingReturn && (
        <section className="rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 flex items-center gap-3">
          <RefreshCw className="h-4 w-4 animate-spin text-blue-700" />
          <p className="text-sm font-medium text-blue-900">
            Verifying your payment securely with the payment gateway...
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
                {isAdmin ? 'Admin (Pro Included)' : effectivePlan === 'PRO' ? 'Pro Monthly' : 'Free'}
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
          </div>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'Administrator accounts include unlimited @newmail.store addresses, private mailboxes, and CSV exports automatically.'
              : status?.plan === 'PRO' && status.expiresAt
                ? `Active through ${formatDateTime(status.expiresAt)} via ${status.gateway || 'Billing'}.`
                : `Free plan includes email checks, Free Temp Mail, and up to ${pricing.freeMailboxLimit} @newmail.store addresses.`}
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

      {/* Plan Comparison */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Free Card */}
        <article className="flex flex-col rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-lg font-bold text-slate-900">Free</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Essential email duplicate checks &amp; starter OTP inboxes.
              </p>
            </div>
            {effectivePlan === 'FREE' && (
              <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                Current
              </span>
            )}
          </div>

          <div className="mt-5 pb-5 border-b border-slate-100">
            <span className="text-3xl font-bold text-slate-900 tabular-nums">৳0</span>
            <span className="ml-2 text-xs text-slate-500">/ $0 per month</span>
          </div>

          <ul className="mt-5 space-y-3 text-sm text-slate-700 flex-1">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>Email duplicate checking &amp; sector registration</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>Instant Free Temp Mail (Guerrilla Mail)</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>Up to {pricing.freeMailboxLimit} personal @newmail.store addresses</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>Standard records &amp; daily work dashboard</span>
            </li>
          </ul>
        </article>

        {/* Pro Card */}
        <article className="flex flex-col rounded-xl border-2 border-blue-700 bg-white p-6">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-700" />
                <h3 className="text-lg font-bold text-slate-900">Pro Monthly</h3>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Built for power teams managing high-volume @newmail.store accounts &amp; reports.
              </p>
            </div>
            {effectivePlan === 'PRO' && (
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
                Active
              </span>
            )}
          </div>

          <div className="mt-5 pb-5 border-b border-slate-100 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <div>
              <span className="text-3xl font-bold text-slate-900 tabular-nums">
                ৳{pricing.bdt}
              </span>
              <span className="ml-1 text-xs text-slate-500">/ month (BD)</span>
            </div>
            <span className="text-slate-300">|</span>
            <div>
              <span className="text-2xl font-bold text-slate-800 tabular-nums">
                ${pricing.usd}
              </span>
              <span className="ml-1 text-xs text-slate-500">/ month (Intl)</span>
            </div>
          </div>

          <ul className="mt-5 space-y-3 text-sm text-slate-700 flex-1">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                <strong>Unlimited</strong> @newmail.store email addresses
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                <strong>Private locked</strong> @newmail.store mailboxes
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Full team reports &amp; <strong>CSV Export</strong> (Records &amp; Daily Work)
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>Server-verified 30-day renewal with instant activation</span>
            </li>
          </ul>

          <div className="mt-6 space-y-2.5">
            <button
              type="button"
              disabled={!uddoktaReady || startingGateway !== null}
              onClick={() => handleStartCheckout('UDDOKTAPAY')}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Wallet className="h-4 w-4" />
              {startingGateway === 'UDDOKTAPAY'
                ? 'Opening UddoktaPay...'
                : `Pay ৳${pricing.bdt} with bKash / Nagad / Card`}
            </button>

            <button
              type="button"
              disabled={!polarReady || startingGateway !== null}
              onClick={() => handleStartCheckout('POLAR')}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Globe className="h-4 w-4" />
              {startingGateway === 'POLAR'
                ? 'Opening Polar Checkout...'
                : `Pay $${pricing.usd} Internationally (Card / Apple Pay)`}
            </button>

            {(!uddoktaReady || !polarReady) && (
              <p className="pt-1 text-[11px] leading-relaxed text-slate-500">
                {!uddoktaReady && !polarReady
                  ? 'Payment gateways are waiting for Vercel environment variables (UddoktaPay & Polar).'
                  : !uddoktaReady
                    ? 'UddoktaPay (bKash/Nagad) keys are not configured yet on Vercel.'
                    : 'Polar (International USD) keys are not configured yet on Vercel.'}
              </p>
            )}
          </div>
        </article>
      </section>

      {/* Security Note */}
      <section className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4 flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <p className="text-xs leading-relaxed text-slate-600">
          All payments are processed securely by <strong>UddoktaPay</strong> (Bangladesh) or{' '}
          <strong>Polar</strong> (International). NewMail.store never sees or stores your bKash PIN,
          Nagad PIN, or credit card details, and every transaction is verified server-side before activating Pro.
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
            <h3 className="text-sm font-semibold text-slate-900">Admin Billing Management</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Monitor active Pro subscriptions, total verified revenue, or grant/revoke Pro access manually.
            </p>
          </div>

          <div className="p-5 space-y-5">
            {adminOverview && (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Active Pro Users</p>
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
                    ৳{adminOverview.summary.revenueBdt}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">USD Revenue</p>
                  <p className="mt-1 text-2xl font-bold text-blue-700 tabular-nums">
                    ${adminOverview.summary.revenueUsd}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
              <div className="md:col-span-6">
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
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Duration (Days)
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
              <div className="md:col-span-4 flex items-end gap-2">
                <button
                  type="button"
                  disabled={isUpdatingGrant}
                  onClick={() => handleAdminPlanAction('PRO')}
                  className="flex-1 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  Grant Pro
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
                    {adminOverview.subscriptions.map((sub) => (
                      <tr key={sub.email}>
                        <td className="px-4 py-2.5 font-mono text-slate-800">{sub.email}</td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{sub.plan}</td>
                        <td className="px-4 py-2.5 text-slate-600">{sub.status}</td>
                        <td className="px-4 py-2.5 text-slate-600">{sub.gateway || '—'}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {sub.expiresAt ? formatDateTime(sub.expiresAt) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {sub.plan === 'PRO' && sub.status === 'ACTIVE' ? (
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
                              onClick={() => handleAdminPlanAction('PRO', sub.email)}
                              className="text-blue-700 hover:underline font-medium"
                            >
                              Grant 30d
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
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
