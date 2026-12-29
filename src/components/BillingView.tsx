import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Gift,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import {
  AdminBillingOverview,
  BillingStatus,
  PlanConfig,
  SheetUser,
  WalletCurrency,
} from '../types';
import {
  BillingApiError,
  apiAdminAdjustWallet,
  apiAdminSetPlan,
  apiClaimNewYearTrial,
  apiClaimReferral,
  apiCreateCheckout,
  apiCreateTopup,
  apiGetAdminBillingOverview,
  apiGetBillingStatus,
  apiVerifyPolar,
  apiVerifyUddoktaPay,
  apiWalletPurchase,
} from '../lib/billingClient';
import { formatDateTime } from '../lib/validation';
import { PromoCountdown } from './PromoCountdown';

interface BillingViewProps {
  currentUser: SheetUser;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onStatusChange?: (status: BillingStatus) => void;
}

const DEFAULT_USD_PACKS = [5, 10, 25];
const REFERRAL_STORAGE_KEY = 'newmail_referral_code_v1';

function formatMoney(amount: number, currency: WalletCurrency): string {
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

function buildFallbackPlans(bdt: number, usd: number, freeMailboxLimit: number): PlanConfig[] {
  return [
    {
      planId: 'FREE',
      name: 'Free',
      priceBdt: 0,
      priceUsd: 0,
      durationDays: 0,
      mailboxLimit: freeMailboxLimit,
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

  const [adjustEmail, setAdjustEmail] = useState('');
  const [adjustCurrency, setAdjustCurrency] = useState<WalletCurrency>('BDT');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [isAdjustingWallet, setIsAdjustingWallet] = useState(false);

  // New Year 2027 Gift state
  const [isClaimingTrial, setIsClaimingTrial] = useState(false);
  const [referralInput, setReferralInput] = useState(() => {
    try {
      return window.localStorage.getItem(REFERRAL_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isClaimingReferral, setIsClaimingReferral] = useState(false);
  const [copiedPromoKey, setCopiedPromoKey] = useState<'link' | 'code' | 'ref' | null>(null);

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
    const purpose = (params.get('purpose') || '').toLowerCase();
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
      onNotify('info', 'Payment Cancelled', 'No charge was made. You can upgrade or top up anytime.');
      return;
    }

    if (billingFlag === 'success') {
      const successTitle = (isTopup: boolean) =>
        isTopup ? 'Wallet Credited' : 'Plan Activated';
      const returnKey = `${gateway}:${purpose}:${invoiceId || checkoutId || 'none'}`;
      if (processedReturnRef.current.has(returnKey)) return;
      processedReturnRef.current.add(returnKey);
      // Clear URL query params immediately so re-renders or StrictMode cannot fire verify twice.
      cleanUrl();

      if (gateway === 'uddoktapay' && invoiceId) {
        setIsVerifyingReturn(true);
        apiVerifyUddoktaPay(invoiceId)
          .then((res) => {
            const isTopup = purpose === 'topup' || res.purpose === 'WALLET_TOPUP';
            onNotify('success', successTitle(isTopup), res.message);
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
            const isTopup = purpose === 'topup' || res.purpose === 'WALLET_TOPUP';
            onNotify('success', successTitle(isTopup), res.message);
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
          purpose === 'topup'
            ? 'Your wallet top-up is being confirmed automatically by our server. Refresh shortly.'
            : 'Your payment is being confirmed automatically by our server. Refresh shortly if your plan is not active yet.'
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

  const handleStartTopup = async (gateway: 'UDDOKTAPAY' | 'POLAR', amount: number) => {
    const key = `topup:${gateway}:${amount}`;
    setBusyAction(key);
    try {
      const { checkoutUrl } = await apiCreateTopup(gateway, amount);
      window.location.assign(checkoutUrl);
    } catch (err) {
      onNotify(
        'error',
        'Top-Up Unavailable',
        err instanceof Error ? err.message : 'Unable to start wallet top-up.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleWalletPurchase = async (plan: PlanConfig, currency: WalletCurrency) => {
    const key = `wallet:${currency}:${plan.planId}`;
    setBusyAction(key);
    try {
      const res = await apiWalletPurchase(plan.planId, currency);
      onNotify('success', 'Plan Renewed with Wallet', res.message);
      await loadBilling(true);
    } catch (err) {
      onNotify(
        'error',
        'Wallet Payment Failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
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

  const handleAdminAdjustWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = adjustEmail.trim().toLowerCase();
    const amount = Number(adjustAmount);
    if (!email || !email.includes('@')) {
      onNotify('error', 'Invalid Email', 'Enter a valid user Google email address.');
      return;
    }
    if (!Number.isFinite(amount) || amount === 0) {
      onNotify('error', 'Invalid Amount', 'Enter a positive or negative non-zero amount.');
      return;
    }
    setIsAdjustingWallet(true);
    try {
      const res = await apiAdminAdjustWallet({
        email,
        currency: adjustCurrency,
        amount,
        note: adjustNote.trim() || undefined,
      });
      onNotify('success', 'Wallet Adjusted', res.message);
      setAdjustAmount('');
      setAdjustNote('');
      await loadBilling(true);
    } catch (err) {
      onNotify('error', 'Adjustment Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsAdjustingWallet(false);
    }
  };

  const handleCopyPromoValue = async (key: 'link' | 'code' | 'ref', value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPromoKey(key);
      window.setTimeout(() => {
        setCopiedPromoKey((prev) => (prev === key ? null : prev));
      }, 2000);
      onNotify('success', 'Copied', `${label} copied to clipboard.`);
    } catch {
      onNotify('info', 'Copy Manually', value);
    }
  };

  const handleClaimNewYearTrial = async () => {
    setIsClaimingTrial(true);
    try {
      const res = await apiClaimNewYearTrial();
      onNotify('success', 'New Year 2027 Gift Activated', res.message);
      await loadBilling(true);
    } catch (err) {
      onNotify(
        'error',
        'Offer Unavailable',
        err instanceof Error ? err.message : 'Unable to activate free trial right now.'
      );
    } finally {
      setIsClaimingTrial(false);
    }
  };

  const handleClaimReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = referralInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned || cleaned.length < 6) {
      onNotify('error', 'Invalid Referral Code', 'Enter a valid friend referral code.');
      return;
    }
    setIsClaimingReferral(true);
    try {
      const res = await apiClaimReferral(cleaned);
      try {
        window.localStorage.removeItem(REFERRAL_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setReferralInput('');
      onNotify('success', 'Referral Bonus Applied', res.message);
      await loadBilling(true);
    } catch (err) {
      onNotify(
        'error',
        'Referral Unavailable',
        err instanceof Error ? err.message : 'Unable to apply referral code.'
      );
    } finally {
      setIsClaimingReferral(false);
    }
  };

  const pricing = status?.pricing || { bdt: 500, usd: 5, freeMailboxLimit: 5 };
  const plans =
    status?.plans && status.plans.length > 0
      ? status.plans
      : buildFallbackPlans(pricing.bdt, pricing.usd, pricing.freeMailboxLimit);
  const selectablePaidPlans = plans.filter((p) => p.planId !== 'FREE');
  const effectivePlan = isAdmin || status?.effectivePlan === 'PRO' ? 'PRO' : 'FREE';
  const activePlanId = isAdmin ? 'ADMIN' : status?.planId || (effectivePlan === 'PRO' ? 'PRO_MONTHLY' : 'FREE');
  const activePlanLabel = isAdmin
    ? 'Admin (Full Access)'
    : status?.planName || (effectivePlan === 'PRO' ? 'Pro Monthly' : 'Free');
  const uddoktaReady = Boolean(status?.gateways.uddoktapay);
  const polarReady = Boolean(status?.gateways.polar);
  const walletBdt = status?.wallet?.bdt ?? 0;
  const walletUsd = status?.wallet?.usd ?? 0;
  const walletLedger = status?.wallet?.ledger ?? [];
  const bdtPacks = status?.creditPacks?.bdt?.length ? status.creditPacks.bdt : [500, 1000, 2000];
  const configuredUsdPacks = new Set(status?.creditPacks?.usd ?? []);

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
              ? 'Administrator accounts include unlimited @newmail.store addresses, private mailboxes, and CSV exports automatically.'
              : status?.plan === 'PRO' && status.expiresAt
                ? status.gateway === 'PROMO'
                  ? `New Year 2027 free Pro trial active through ${formatDateTime(status.expiresAt)}. Returns to Free automatically with all data kept.`
                  : `Active through ${formatDateTime(status.expiresAt)} via ${status.gateway || 'Billing'}.`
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

      {/* New Year 2027 Gift Campaign */}
      {status?.promo?.active && (() => {
        const promo = status.promo;
        const shareUrl = `${window.location.origin}/?ref=${promo.referralCode}`;
        return (
          <section className="overflow-hidden rounded-2xl border-2 border-blue-700 bg-white shadow-sm">
            <div className="bg-gradient-to-r from-blue-900 via-blue-800 to-indigo-900 px-5 py-4 text-white">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-slate-950">
                      <Gift className="h-4 w-4" aria-hidden="true" />
                      New Year 2027 Gift
                    </span>
                    <span className="rounded border border-white/25 bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-blue-100">
                      Dec 29, 2026 – Jan 15, 2027
                    </span>
                  </div>
                  <p className="text-xs text-blue-100">
                    Limited-time launch offer. 1 bonus per Google account. No card required for the free trial — automatically returns to Free after expiry with all data kept.
                  </p>
                </div>
                <PromoCountdown endsAt={promo.endsAt} compact />
              </div>
            </div>

            <div className="p-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* 1. 7 Days Free Pro Trial */}
              <div className="flex flex-col justify-between rounded-xl border border-blue-200 bg-blue-50/50 p-5 space-y-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-blue-800">
                    Gift 1 · Free Pro Trial
                  </p>
                  <p className="text-2xl font-extrabold tracking-tight text-slate-900">
                    {promo.trialDays} Days FREE
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Try unlimited mailboxes, private locks, and CSV exports free. No card required. Auto-returns to Free after {promo.trialDays} days with all data kept.
                  </p>
                </div>
                {promo.trialEligible ? (
                  <button
                    type="button"
                    disabled={isClaimingTrial || busyAction !== null}
                    onClick={handleClaimNewYearTrial}
                    className="w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isClaimingTrial ? 'Activating...' : `Activate ${promo.trialDays}-Day Free Pro`}
                  </button>
                ) : (
                  <div className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-medium text-slate-700">
                    {promo.trialClaimed
                      ? 'Activated on your account.'
                      : promo.trialIneligibleReason || 'Available for new accounts only.'}
                  </div>
                )}
              </div>

              {/* 2. Invite a Friend (+7 Days Each) */}
              <div className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-emerald-50/50 p-5 space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800 flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      Gift 2 · Invite a Friend
                    </p>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 whitespace-nowrap tabular-nums">
                      {promo.referralsCompleted} rewarded · +{promo.referralsCompleted * promo.referralDays}d
                    </span>
                  </div>
                  <p className="text-2xl font-extrabold tracking-tight text-slate-900">
                    +{promo.referralDays} Days Each
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Share your invite link. When a new friend applies it, both of you receive +{promo.referralDays} days of Pro.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      aria-label="Your referral link"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 font-mono text-[11px] text-slate-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyPromoValue('link', shareUrl, 'Invite link')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      {copiedPromoKey === 'link' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedPromoKey === 'link' ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  {promo.referralEligibleToClaim ? (
                    <form onSubmit={handleClaimReferral} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={referralInput}
                        onChange={(e) => setReferralInput(e.target.value.toUpperCase())}
                        placeholder="Friend's code"
                        aria-label="Friend referral code"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isClaimingReferral || !referralInput.trim()}
                        className="shrink-0 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isClaimingReferral ? 'Applying...' : 'Apply'}
                      </button>
                    </form>
                  ) : promo.referralClaimed ? (
                    <p className="text-xs font-semibold text-emerald-700">
                      Referral bonus already claimed on your account.
                    </p>
                  ) : (
                    <p className="text-xs text-slate-600">
                      Your code:{' '}
                      <button
                        type="button"
                        onClick={() => handleCopyPromoValue('ref', promo.referralCode, 'Referral code')}
                        className="font-mono font-bold text-slate-900 hover:text-blue-700 hover:underline"
                      >
                        {promo.referralCode}
                      </button>
                    </p>
                  )}
                  {promo.referralClaimed && (
                    <p className="text-[11px] font-semibold text-emerald-800">
                      Total referral bonus counted: +{(promo.referralsCompleted + 1) * promo.referralDays} days
                    </p>
                  )}
                  {!promo.referralClaimed && promo.referralsCompleted > 0 && (
                    <p className="text-[11px] font-semibold text-emerald-800">
                      Total referral bonus counted: +{promo.referralsCompleted * promo.referralDays} days
                    </p>
                  )}
                </div>
              </div>

              {/* 3. 20% Off First Month (NEWYEAR2027) */}
              <div className="flex flex-col justify-between rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/50 p-5 space-y-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                    Gift 3 · First Month Discount
                  </p>
                  <p className="text-2xl font-extrabold tracking-tight text-slate-900">
                    {promo.discountPercent}% OFF
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Enter code <strong>{promo.code}</strong> at Polar.sh checkout for {promo.discountPercent}% off your first month on subscription plans only (not wallet top-ups). Valid Dec 29, 2026 – Jan 15, 2027.
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2.5">
                  <span className="font-mono text-base font-extrabold tracking-wider text-blue-900">
                    {promo.code}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyPromoValue('code', promo.code, 'Discount code')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800"
                  >
                    {copiedPromoKey === 'code' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedPromoKey === 'code' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Prepaid Wallet Balance */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">Prepaid Wallet Balance</h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Add credit once and renew plans with one click — no repeated PIN entry needed.
            </p>
          </div>
          <a
            href="/terms-of-service.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium text-blue-700 hover:underline"
          >
            Credit Policy (Terms)
          </a>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* BDT Wallet */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                BDT Wallet (Bangladesh)
              </span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {formatMoney(walletBdt, 'BDT')}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {bdtPacks.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  disabled={!uddoktaReady || busyAction !== null}
                  onClick={() => handleStartTopup('UDDOKTAPAY', amount)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busyAction === `topup:UDDOKTAPAY:${amount}` ? 'Opening...' : `+ ৳${amount.toLocaleString('en-US')}`}
                </button>
              ))}
            </div>
            {!uddoktaReady && (
              <p className="text-[11px] text-slate-500">
                UddoktaPay keys are not configured yet on Vercel.
              </p>
            )}
          </div>

          {/* USD Wallet */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                USD Credit Balance (Intl)
              </span>
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {formatMoney(walletUsd, 'USD')}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {DEFAULT_USD_PACKS.map((amount) => {
                const enabled = polarReady && configuredUsdPacks.has(amount);
                return (
                  <button
                    key={amount}
                    type="button"
                    disabled={!enabled || busyAction !== null}
                    onClick={() => handleStartTopup('POLAR', amount)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busyAction === `topup:POLAR:${amount}` ? 'Opening...' : `+ $${amount}`}
                  </button>
                );
              })}
            </div>
            {(!polarReady || configuredUsdPacks.size === 0) && (
              <p className="text-[11px] text-slate-500">
                Optional: add Polar credit pack product IDs on Vercel to enable USD top-ups.
              </p>
            )}
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          Prepaid credits are redeemable solely for NewMail.store subscription plans and features. They are
          non-withdrawable, non-transferable, and have no cash value.
        </p>
      </section>

      {/* Dynamic Plan Grid */}
      <section className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {plans.map((plan) => {
          const isFree = plan.planId === 'FREE';
          const isProHighlighted = plan.planId === 'PRO_MONTHLY';
          const isBusiness = plan.planId.startsWith('BUSINESS');
          const isCurrent =
            (isFree && effectivePlan === 'FREE') ||
            (!isFree && (activePlanId === plan.planId || (activePlanId === 'PRO' && isProHighlighted)));
          const durationLabel =
            plan.durationDays === 365
              ? 'year'
              : plan.durationDays === 30
                ? 'month'
                : `${plan.durationDays} days`;
          const canPayBdtWallet = !isFree && plan.priceBdt > 0 && walletBdt >= plan.priceBdt;
          const canPayUsdWallet = !isFree && plan.priceUsd > 0 && walletUsd >= plan.priceUsd;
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
                    {!isFree && <Sparkles className={`h-4 w-4 ${isProHighlighted ? 'text-blue-700' : 'text-slate-700'}`} />}
                    <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {isFree
                      ? 'Essential email duplicate checks & starter OTP inboxes.'
                      : isBusiness
                        ? 'High-capacity plan for teams & agencies with priority support.'
                        : 'Built for daily workflows with unlimited @newmail.store addresses.'}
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
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${isFree ? 'text-emerald-600' : 'text-blue-700'}`} />
                  <span>
                    {plan.mailboxLimit === 'UNLIMITED'
                      ? <><strong>Unlimited</strong> @newmail.store email addresses</>
                      : `Up to ${plan.mailboxLimit} personal @newmail.store addresses`}
                  </span>
                </li>
                {isFree ? (
                  <>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>Email duplicate checking &amp; sector registration</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <span>Instant Free Temp Mail (Guerrilla Mail)</span>
                    </li>
                  </>
                ) : (
                  <>
                    {plan.allowPrivate && (
                      <li className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                        <span><strong>Private locked</strong> @newmail.store mailboxes</span>
                      </li>
                    )}
                    {plan.allowCsv && (
                      <li className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                        <span>Full team reports &amp; <strong>CSV Export</strong></span>
                      </li>
                    )}
                    <li className="flex items-start gap-2.5">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                      <span>
                        {isBusiness
                          ? 'Team member access & priority support'
                          : `Server-verified ${plan.durationDays}-day renewal`}
                      </span>
                    </li>
                  </>
                )}
              </ul>

              {!isFree && (
                <div className="mt-6 space-y-2">
                  {(canPayBdtWallet || canPayUsdWallet) && (
                    <div className="flex flex-col gap-2">
                      {canPayBdtWallet && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleWalletPurchase(plan, 'BDT')}
                          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <Wallet className="h-3.5 w-3.5" />
                          {busyAction === `wallet:BDT:${plan.planId}`
                            ? 'Processing...'
                            : `Activate with BDT Wallet (${formatMoney(plan.priceBdt, 'BDT')})`}
                        </button>
                      )}
                      {canPayUsdWallet && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleWalletPurchase(plan, 'USD')}
                          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <Wallet className="h-3.5 w-3.5" />
                          {busyAction === `wallet:USD:${plan.planId}`
                            ? 'Processing...'
                            : `Activate with USD Wallet (${formatMoney(plan.priceUsd, 'USD')})`}
                        </button>
                      )}
                    </div>
                  )}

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
                    <Wallet className="h-4 w-4" />
                    {busyAction === `checkout:UDDOKTAPAY:${plan.planId}`
                      ? 'Opening UddoktaPay...'
                      : `Pay ${formatMoney(plan.priceBdt, 'BDT')} (bKash / Nagad / Card)`}
                  </button>

                  <button
                    type="button"
                    disabled={!canPayPolar || busyAction !== null}
                    onClick={() => handleStartCheckout('POLAR', plan.planId)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Globe className="h-4 w-4" />
                    {busyAction === `checkout:POLAR:${plan.planId}`
                      ? 'Opening Polar Checkout...'
                      : `Pay ${formatMoney(plan.priceUsd, 'USD')} Internationally`}
                  </button>

                  {polarReady && !plan.hasPolarProduct && (
                    <p className="text-[11px] text-slate-500">
                      Add a Polar Product ID for this plan in the Google Sheet <strong>Plans</strong> tab to enable international checkout.
                    </p>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </section>

      {/* Security Note */}
      <section className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4 flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <p className="text-xs leading-relaxed text-slate-600">
          All payments are processed securely by <strong>UddoktaPay</strong> (Bangladesh) or{' '}
          <strong>Polar</strong> (International). NewMail.store never sees or stores your bKash PIN,
          Nagad PIN, or credit card details. Plan pricing and wallet balances are verified strictly server-side.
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

      {/* User's Wallet Activity */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex items-center gap-2">
          <Wallet className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">Wallet Activity</h3>
        </div>
        {walletLedger.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500">
            No wallet top-ups or credit transactions yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Note</th>
                  <th className="px-5 py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {walletLedger.map((entry) => {
                  const isPositive = entry.amount >= 0;
                  return (
                    <tr key={entry.entryId}>
                      <td className="px-5 py-3 font-mono text-slate-600 whitespace-nowrap">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 whitespace-nowrap">
                        {entry.type}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {entry.note || entry.referenceId || '—'}
                      </td>
                      <td
                        className={`px-5 py-3 text-right font-mono font-semibold whitespace-nowrap ${
                          isPositive ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isPositive ? '+' : '-'}
                        {formatMoney(Math.abs(entry.amount), entry.currency)}
                      </td>
                    </tr>
                  );
                })}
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
              Monitor active subscriptions, verified cash revenue (wallet purchases excluded to prevent double counting), user credit balances, and manage plans manually.
            </p>
          </div>

          <div className="p-5 space-y-5">
            {adminOverview && (
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Active Paid Users</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                    {adminOverview.summary.activeProUsers}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Verified Cash Payments</p>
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
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">User Wallet Liability (BDT)</p>
                  <p className="mt-1 text-2xl font-bold text-slate-800 tabular-nums">
                    {formatMoney(adminOverview.summary.totalWalletBdt, 'BDT')}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">User Wallet Liability (USD)</p>
                  <p className="mt-1 text-2xl font-bold text-slate-800 tabular-nums">
                    {formatMoney(adminOverview.summary.totalWalletUsd, 'USD')}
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

            {/* Adjust User Wallet */}
            <form
              onSubmit={handleAdminAdjustWallet}
              className="grid grid-cols-1 gap-3 md:grid-cols-12 rounded-lg border border-slate-200 bg-slate-50/70 p-4"
            >
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Adjust Wallet Email
                </label>
                <input
                  type="email"
                  value={adjustEmail}
                  onChange={(e) => setAdjustEmail(e.target.value)}
                  placeholder="member@gmail.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Currency
                </label>
                <select
                  value={adjustCurrency}
                  onChange={(e) => setAdjustCurrency(e.target.value === 'USD' ? 'USD' : 'BDT')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="BDT">BDT (৳)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (+/-)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={adjustAmount}
                  onChange={(e) => setAdjustAmount(e.target.value)}
                  placeholder="500"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Note
                </label>
                <input
                  type="text"
                  value={adjustNote}
                  onChange={(e) => setAdjustNote(e.target.value)}
                  placeholder="Manual credit"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={isAdjustingWallet}
                  className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {isAdjustingWallet ? 'Saving...' : 'Adjust Credit'}
                </button>
              </div>
            </form>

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
