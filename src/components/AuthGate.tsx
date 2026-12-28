import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  FileSpreadsheet,
  Gift,
  Inbox,
  Link2,
  Lock,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PromoCountdown } from './PromoCountdown';
import { extractSpreadsheetId } from '../lib/validation';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

const NEWYEAR_PROMO_START_MS = Date.parse('2026-12-28T18:00:00.000Z');
const NEWYEAR_PROMO_END_ISO = '2027-01-15T23:59:59.999Z';
const NEWYEAR_PROMO_END_MS = Date.parse(NEWYEAR_PROMO_END_ISO);
const REFERRAL_STORAGE_KEY = 'newmail_referral_code_v1';

export const SignedOutScreen: React.FC<SignedOutScreenProps> = ({
  onSignIn,
  isSigningIn,
  notice,
}) => {
  const [promoActive, setPromoActive] = useState(() => {
    const now = Date.now();
    return now >= NEWYEAR_PROMO_START_MS && now <= NEWYEAR_PROMO_END_MS;
  });

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawRef = params.get('ref');
      if (rawRef) {
        const sanitized = rawRef.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (sanitized.length >= 6 && sanitized.length <= 16) {
          window.localStorage.setItem(REFERRAL_STORAGE_KEY, sanitized);
        }
      }
    } catch {
      // Ignore URL or storage access errors
    }

    const now = Date.now();
    setPromoActive(now >= NEWYEAR_PROMO_START_MS && now <= NEWYEAR_PROMO_END_MS);
  }, []);

  const [copiedCode, setCopiedCode] = useState(false);
  const handleCopyPromoCode = async () => {
    try {
      await navigator.clipboard.writeText('NEWYEAR2027');
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/NewMail.store_Smart_Email_Logo_8f2fbe80.png"
              alt="NewMail.store — Smart Email Management, Track Every Usage, Receive OTPs Instantly"
              className="h-12 w-auto shrink-0 rounded-lg object-contain bg-white"
            />
          </div>
          <nav className="hidden items-center gap-5 text-xs font-medium text-slate-600 sm:flex whitespace-nowrap">
            <a href="#features" className="hover:text-blue-700">Features</a>
            <a href="#pricing" className="hover:text-blue-700">Pricing</a>
            <a href="#safety" className="hover:text-blue-700">Safety</a>
            <a href="#faq" className="hover:text-blue-700">FAQ</a>
          </nav>
        </div>
      </header>

      {promoActive && (
        <div className="border-b border-blue-950 bg-gradient-to-r from-blue-900 via-blue-800 to-indigo-900 px-6 py-3 text-white shadow-sm">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-4 gap-y-2 text-center">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wide text-slate-950">
              <Gift className="h-4 w-4 shrink-0" aria-hidden="true" />
              New Year 2027 Gift
            </span>
            <span className="text-sm font-bold text-white">
              7 Days Free Pro Trial
              <span className="ml-1 font-normal text-blue-200">(No Card Required)</span>
            </span>
            <span className="hidden text-blue-400 sm:inline" aria-hidden="true">|</span>
            <span className="text-sm font-bold text-emerald-300">
              Invite a Friend = +7 Days Each
            </span>
            <span className="hidden text-blue-400 md:inline" aria-hidden="true">|</span>
            <span className="text-sm font-medium text-blue-100">
              20% Off First Month:{' '}
              <button
                type="button"
                onClick={handleCopyPromoCode}
                className="ml-1 inline-flex items-center gap-1 rounded border border-amber-300/60 bg-white/10 px-2 py-0.5 font-mono text-sm font-extrabold tracking-wider text-amber-300 hover:bg-white/20"
              >
                NEWYEAR2027
                {copiedCode ? (
                  <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </span>
            <span className="text-xs font-semibold text-blue-200">
              Dec 29, 2026 – Jan 15, 2027
            </span>
          </div>
        </div>
      )}

      <main className="flex-1">
        {/* Hero */}
        <div className="mx-auto flex w-full max-w-6xl items-center px-6 py-12 lg:py-16">
          <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-7">
              <p className="text-sm font-semibold text-blue-700">
                Independent Team Platform · newmail.store
              </p>
              <h1 className="mt-3 max-w-xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
                Check Email Usage. Track Team Hours. Receive OTP Codes Instantly.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600">
                NewMail.store helps teams prevent duplicate email registrations by sector, track daily work hours and detailed member activity, and read receive-only verification codes from <span className="font-mono text-sm text-slate-800">@newmail.store</span> or free disposable temp mail — all in one private workspace.
              </p>

              {notice && (
                <div className="mt-6 flex max-w-xl items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  <span>{notice}</span>
                </div>
              )}

              <div className="mt-8 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <GoogleSignInButton
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                />
                <p className="text-xs leading-relaxed text-slate-500">
                  Standard Google Sign-In only — we never read your personal Gmail or Drive files.
                </p>
              </div>

              <div className="mt-10 grid max-w-xl grid-cols-1 gap-6 border-t border-slate-200 pt-8 sm:grid-cols-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Per-Sector Registry</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Blocks duplicate email-sector entries while permitting reuse across separate categories.
                  </p>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Team Time Tracking</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Tracks shift start/end times, total active duration, and member-level activity history.
                  </p>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Receive-Only OTP</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Clean <span className="font-mono">@newmail.store</span> &amp; free temp mail inboxes built strictly for reading verification codes.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5">
              {promoActive ? (
                <div className="flex h-full flex-col overflow-hidden rounded-2xl border-2 border-blue-700 bg-white shadow-lg shadow-blue-900/10">
                  <div className="bg-gradient-to-br from-blue-900 via-blue-800 to-indigo-900 px-6 py-5 text-white">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-slate-950">
                        <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                        New Year 2027 Gift
                      </span>
                      <span className="text-xs font-semibold text-blue-100">
                        Dec 29 – Jan 15
                      </span>
                    </div>
                    <h2 className="mt-3 text-2xl font-extrabold tracking-tight text-white">
                      Claim 3 Launch Gifts Free
                    </h2>
                    <p className="mt-1 text-xs text-blue-100">
                      1 bonus per Google account. No card needed for the free trial.
                    </p>
                    <PromoCountdown endsAt={NEWYEAR_PROMO_END_ISO} />
                  </div>

                  <div className="flex flex-1 flex-col justify-between gap-4 p-5">
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
                        <div className="min-w-0">
                          <p className="text-xs font-bold uppercase tracking-wide text-blue-800">
                            Gift 1 · Free Pro Trial
                          </p>
                          <p className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900">
                            7 Days FREE Pro
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            Unlimited mailboxes &amp; private locks. Auto-returns to Free with all data kept.
                          </p>
                        </div>
                        <span className="shrink-0 rounded-lg bg-blue-700 px-2.5 py-1 text-[11px] font-bold text-white">
                          No Card
                        </span>
                      </div>

                      <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                        <div className="min-w-0">
                          <p className="text-xs font-bold uppercase tracking-wide text-emerald-800 flex items-center gap-1">
                            <Users className="h-3.5 w-3.5" aria-hidden="true" />
                            Gift 2 · Invite a Friend
                          </p>
                          <p className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900">
                            +7 Days for Both
                          </p>
                          <p className="mt-1 text-xs text-slate-600">
                            Share your invite link — you &amp; your friend each get +7 days Pro.
                          </p>
                        </div>
                        <span className="shrink-0 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white">
                          Bonus
                        </span>
                      </div>

                      <div className="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/70 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold uppercase tracking-wide text-amber-900">
                              Gift 3 · First Month Discount
                            </p>
                            <p className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900">
                              20% OFF First Month
                            </p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-slate-950">
                            -20%
                          </span>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2">
                          <span className="font-mono text-base font-extrabold tracking-wider text-blue-900">
                            NEWYEAR2027
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyPromoCode}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800"
                          >
                            {copiedCode ? (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {copiedCode ? 'Copied!' : 'Copy Code'}
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onSignIn}
                      disabled={isSigningIn}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-800 disabled:opacity-60"
                    >
                      <Gift className="h-4 w-4" aria-hidden="true" />
                      {isSigningIn ? 'Signing in...' : 'Sign in & Claim Your New Year Gift'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-7">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      How NewMail.store Is Built
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-600">
                      Your workspace runs securely on a server-managed backend with structured audit &amp; billing records:
                    </p>
                    <ul className="mt-6 divide-y divide-slate-100 border-t border-b border-slate-100 text-sm">
                      {[
                        { name: 'Email & Sectors', desc: 'Normalized duplicate checker, notes, and archiving' },
                        { name: 'OTP Inboxes', desc: 'Separate @newmail.store and free Guerrilla temp mail views' },
                        { name: 'Daily Work & Time', desc: 'Worker counts, live shift hours, and detailed action history' },
                        { name: 'Team Seats', desc: 'Business owners share Pro access with 5 or 10 Gmail seats' },
                        { name: 'Verified Billing', desc: 'Polar.sh (USD) & UddoktaPay (BDT) server-verified checkout' },
                        { name: 'Prepaid Credits', desc: 'Optional non-withdrawable wallet credits for 1-click renewal' },
                      ].map((row) => (
                        <li key={row.name} className="flex items-start justify-between gap-4 py-3">
                          <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                            {row.name}
                          </span>
                          <span className="text-right text-xs text-slate-500">{row.desc}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 flex items-start gap-2 text-xs text-slate-500">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    <span>
                      Independent platform operated at <strong className="text-slate-700">newmail.store</strong> (separate from newmail.com &amp; newmail.net).
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* How NewMail.store Is Built (shown below hero during New Year 2027 campaign so nothing is hidden) */}
        {promoActive && (
          <section className="border-t border-slate-200 bg-white px-6 py-12">
            <div className="mx-auto max-w-6xl">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      How NewMail.store Is Built
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Your workspace runs securely on a server-managed backend with structured audit &amp; billing records:
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    <span>
                      Independent platform operated at <strong className="text-slate-800">newmail.store</strong>
                    </span>
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    { name: 'Email & Sectors', desc: 'Normalized duplicate checker, notes, and archiving' },
                    { name: 'OTP Inboxes', desc: 'Separate @newmail.store and free Guerrilla temp mail views' },
                    { name: 'Daily Work & Time', desc: 'Worker counts, live shift hours, and detailed action history' },
                    { name: 'Team Seats', desc: 'Business owners share Pro access with 5 or 10 Gmail seats' },
                    { name: 'Verified Billing', desc: 'Polar.sh (USD) & UddoktaPay (BDT) server-verified checkout' },
                    { name: 'Prepaid Credits', desc: 'Optional non-withdrawable wallet credits for 1-click renewal' },
                  ].map((row) => (
                    <div key={row.name} className="rounded-lg border border-slate-200 bg-white p-4">
                      <p className="text-xs font-bold text-slate-900">{row.name}</p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">{row.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Features */}
        <section
          id="features"
          aria-labelledby="features-heading"
          className="border-t border-slate-200 bg-white px-6 py-14"
        >
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <h2
                id="features-heading"
                className="text-2xl font-bold tracking-tight text-slate-900"
              >
                Everything Your Team Needs for Clean Email Operations
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Built specifically for operational teams that need reliable duplicate checks, transparent time tracking, and instant receive-only OTP verification.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  icon: ShieldCheck,
                  title: 'Instant Duplicate Detection',
                  description:
                    'Check normalized email-and-sector pairs before registration to prevent accidental double entries. Archived records stay reserved too.',
                },
                {
                  icon: Mail,
                  title: '@newmail.store Team Inbox',
                  description:
                    'Create real receive-only @newmail.store addresses with My, Team, and Favorites tabs, private mailbox locks, and auto-refresh OTP extraction.',
                },
                {
                  icon: Inbox,
                  title: 'Free Temp Mail (Guerrilla Mail)',
                  description:
                    'Generate instant free disposable addresses in a dedicated tab for quick sign-up verification codes—no mailbox password required.',
                },
                {
                  icon: BarChart3,
                  title: 'Work Hours & Activity Tracking',
                  description:
                    'Business & Agency owners can monitor member shift windows (start to end time), active duration, daily totals, and full action history with CSV export.',
                },
                {
                  icon: Database,
                  title: 'Records Search & Archiving',
                  description:
                    'Filter and search every registered email-sector pair, edit notes, archive or restore entries, and export formula-safe CSV backups.',
                },
                {
                  icon: Lock,
                  title: 'Role-Controlled Privacy',
                  description:
                    'Your workspace database remains private on the server. Administrators control roles, custom domain assignments, and explicit visibility.',
                },
              ].map(({ icon: Icon, title, description }) => (
                <article
                  key={title}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-5"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-sm font-semibold text-slate-900">{title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section
          aria-labelledby="how-it-works-heading"
          className="border-t border-slate-200 bg-slate-50 px-6 py-14"
        >
          <div className="mx-auto max-w-6xl">
            <h2
              id="how-it-works-heading"
              className="text-2xl font-bold tracking-tight text-slate-900"
            >
              How It Works
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              {[
                {
                  step: '01',
                  title: 'Sign in with Google',
                  description:
                    'Authenticate securely with standard Google Sign-In. NewMail.store only verifies your email address and display name—never your personal inbox or Drive files.',
                },
                {
                  step: '02',
                  title: 'Check, Register & Read OTPs',
                  description:
                    'Select a sector, verify availability, save clean records to the private central database, and receive verification codes in separate @newmail.store or free temp mail views.',
                },
                {
                  step: '03',
                  title: 'Manage Team & Reports',
                  description:
                    'Review daily output, invite team seats on Business plans, track active work hours and activity history, and export clean CSV summaries anytime.',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-slate-200 bg-white p-6"
                >
                  <span className="font-mono text-xs font-semibold text-blue-700">
                    {item.step}
                  </span>
                  <h3 className="mt-2 text-base font-semibold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Transparent Plans & Pricing */}
        <section
          id="pricing"
          aria-labelledby="pricing-heading"
          className="border-t border-slate-200 bg-white px-6 py-14"
        >
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <h2
                id="pricing-heading"
                className="text-2xl font-bold tracking-tight text-slate-900"
              >
                Transparent Plans &amp; Pricing
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Pay securely via <strong>Polar.sh</strong> (international cards, Apple Pay, Google Pay in USD) or <strong>UddoktaPay</strong> (bKash, Nagad, Rocket &amp; cards in BDT). No hidden fees.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  name: 'Free',
                  priceUsd: '$0',
                  priceBdt: '৳0 / month',
                  badge: 'Starter',
                  highlight: false,
                  items: [
                    'Email duplicate checking',
                    'Free Temp Mail (Guerrilla)',
                    'Up to 5 @newmail.store addresses',
                    'Daily work dashboard',
                  ],
                },
                {
                  name: 'Pro Monthly',
                  priceUsd: '$5',
                  priceBdt: '৳500 / month',
                  badge: 'Popular',
                  highlight: true,
                  items: [
                    'Unlimited @newmail.store mailboxes',
                    'Private locked inboxes',
                    'Full team reports & CSV export',
                    'Server-verified 30-day renewal',
                  ],
                },
                {
                  name: 'Business (Monthly)',
                  priceUsd: '$12',
                  priceBdt: '৳999 / month',
                  badge: '5 Seats',
                  highlight: false,
                  items: [
                    'Everything in Pro',
                    'Up to 5 team member seats',
                    'Work-hour & activity tracking',
                    'In-app Priority Support tickets',
                  ],
                },
                {
                  name: 'Business (Yearly)',
                  priceUsd: '$120',
                  priceBdt: '৳9,999 / year',
                  badge: '10 Seats',
                  highlight: false,
                  items: [
                    'Everything in Pro',
                    'Up to 10 team member seats',
                    'Work-hour & activity tracking',
                    'In-app Priority Support tickets',
                  ],
                },
              ].map((plan) => (
                <article
                  key={plan.name}
                  className={`flex flex-col rounded-xl p-5 ${
                    plan.highlight
                      ? 'border-2 border-blue-700 bg-white'
                      : 'border border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{plan.name}</h3>
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                        plan.highlight
                          ? 'border-blue-200 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {plan.badge}
                    </span>
                  </div>
                  <div className="mt-4 border-b border-slate-200 pb-4">
                    <span className="text-2xl font-bold text-slate-900 tabular-nums">{plan.priceUsd}</span>
                    <span className="ml-1.5 text-xs text-slate-500">USD · {plan.priceBdt}</span>
                  </div>
                  <ul className="mt-4 flex-1 space-y-2 text-xs text-slate-700">
                    {plan.items.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Important Safety Notice */}
        <section
          id="safety"
          aria-labelledby="safety-heading"
          className="border-t border-slate-200 bg-slate-50 px-6 py-12"
        >
          <div className="mx-auto max-w-6xl">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
                <div className="space-y-2">
                  <h2 id="safety-heading" className="text-base font-bold text-slate-900">
                    Important Safety &amp; Usage Guidelines
                  </h2>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-slate-700">
                    <li>
                      <strong>Receive-Only Verification Inboxes:</strong> <span className="font-mono">@newmail.store</span> and Free Temp Mail are built strictly for receiving OTPs and verification codes. Outbound email sending and file attachments are not supported.
                    </li>
                    <li>
                      <strong>Never Use for Sensitive Accounts:</strong> Do not use disposable or temporary inboxes for banking, payment gateways, legal/tax records, or permanent personal accounts.
                    </li>
                    <li>
                      <strong>Prepaid Wallet Credits:</strong> Optional BDT and USD prepaid credits are software credits redeemable solely for NewMail.store plans—they are non-withdrawable, non-transferable, and have no cash value.
                    </li>
                    <li>
                      <strong>Payment Security:</strong> NewMail.store never sees or stores your card numbers, bKash PIN, or Nagad PIN. All transactions are verified server-side via <strong>Polar.sh</strong> or <strong>UddoktaPay</strong>.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section
          id="faq"
          aria-labelledby="faq-heading"
          className="border-t border-slate-200 bg-white px-6 py-14"
        >
          <div className="mx-auto max-w-6xl">
            <h2
              id="faq-heading"
              className="text-2xl font-bold tracking-tight text-slate-900"
            >
              Frequently Asked Questions
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
              {[
                {
                  q: 'What is NewMail.store? Is it related to newmail.com?',
                  a: 'NewMail.store is an independent email usage checker, team tracker, and receive-only OTP inbox workspace operated at newmail.store. It is not affiliated with newmail.com or newmail.net.',
                },
                {
                  q: 'Does signing in give access to my Gmail or Google Drive?',
                  a: 'No. Sign-in uses standard Google authentication solely to verify your identity. NewMail.store never requests access to your personal emails, contacts, or Google Drive files.',
                },
                {
                  q: 'Can the same email be used in different sectors?',
                  a: 'Yes. Duplicate protection is scoped per sector, so one email address can be registered across separate sectors while preventing duplicates within the same sector.',
                },
                {
                  q: 'How do Business team seats and work-hour tracking work?',
                  a: 'Business Monthly includes 5 team seats and Yearly includes 10 seats. Owners invite members by Gmail, who automatically inherit Pro & private mailbox access. Owners can monitor shift start/end times, active duration, and detailed activity logs.',
                },
                {
                  q: 'Which payment methods are supported?',
                  a: 'International customers can pay in USD via Polar.sh (cards, Apple Pay, Google Pay). Customers in Bangladesh can pay in BDT via UddoktaPay (bKash, Nagad, Rocket, cards) or renew in one click using prepaid wallet credits.',
                },
                {
                  q: 'How do I contact support or request a refund?',
                  a: 'Business / Agency teams can open Priority Support tickets directly inside the app. Anyone can also email the administrator at support@newmail.store for support or billing assistance within 7 days of a duplicate/failed charge.',
                },
              ].map((item) => (
                <div
                  key={item.q}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">{item.q}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50 px-6 py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 text-xs text-slate-500 md:flex-row md:items-center">
          <div className="space-y-1">
            <p className="font-semibold text-slate-800">
              NewMail.store &middot; Email Usage Checker, Team Tracker &amp; OTP Inbox
            </p>
            <p>
              Payments secured by Polar.sh (USD) &amp; UddoktaPay (BDT) &middot; Support:{' '}
              <a
                href="mailto:support@newmail.store"
                className="font-medium text-blue-700 hover:underline"
              >
                support@newmail.store
              </a>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="/privacy-policy.html"
              className="font-medium text-slate-600 transition-colors hover:text-blue-700 hover:underline whitespace-nowrap"
            >
              Privacy Policy
            </a>
            <span aria-hidden="true">&middot;</span>
            <a
              href="/terms-of-service.html"
              className="font-medium text-slate-600 transition-colors hover:text-blue-700 hover:underline whitespace-nowrap"
            >
              Terms of Service
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ConnectSpreadsheetProps {
  userEmail: string;
  userName: string;
  defaultInput: string;
  isLoading: boolean;
  error: string | null;
  onCreateNew: () => void;
  onConnectExisting: (spreadsheetId: string) => void;
  onSignOut: () => void;
}

export const ConnectSpreadsheetScreen: React.FC<ConnectSpreadsheetProps> = ({
  userEmail,
  userName,
  defaultInput,
  isLoading,
  error,
  onCreateNew,
  onConnectExisting,
  onSignOut,
}) => {
  const [input, setInput] = useState(defaultInput);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const id = extractSpreadsheetId(input);
    if (!id) {
      setLocalError('Paste a valid Google Sheets URL or Spreadsheet ID.');
      return;
    }
    onConnectExisting(id);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/NewMail.store_Smart_Email_Logo_8f2fbe80.png"
              alt="NewMail.store — Smart Email Management, Track Every Usage, Receive OTPs Instantly"
              className="h-11 w-auto shrink-0 rounded-lg object-contain bg-white"
            />
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-slate-900">{userName}</p>
              <p className="text-xs text-slate-500">{userEmail}</p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-12">
        <div className="w-full">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Connect your Google Sheets database
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Select a shared <span className="font-mono text-xs text-slate-900">Email_Usage_Checker_DB</span> spreadsheet so all authorized users synchronize against one central ledger, or create a brand-new database spreadsheet in your Google Drive.
          </p>

          {(error || localError) && (
            <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{localError || error}</span>
            </div>
          )}

          <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">
                  Create new spreadsheet
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Creates <span className="font-mono text-xs text-slate-900">Email_Usage_Checker_DB</span> with all 5 tabs, formatted headers, 9 default sectors, default settings, and registers your Google account as the first Administrator.
                </p>
              </div>
              <button
                type="button"
                onClick={onCreateNew}
                disabled={isLoading}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                {isLoading ? 'Creating database...' : 'Create Email_Usage_Checker_DB'}
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6"
            >
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <Link2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-base font-semibold text-slate-900">
                  Connect existing spreadsheet
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Paste the URL or ID of an existing shared spreadsheet. Missing tabs or headers are initialized automatically without overwriting existing records.
                </p>
                <div className="mt-4">
                  <label htmlFor="spreadsheet-input" className="block text-xs font-semibold text-slate-700">
                    Google Sheets URL or Spreadsheet ID
                  </label>
                  <input
                    id="spreadsheet-input"
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={isLoading}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
              >
                {isLoading ? 'Connecting...' : 'Connect Spreadsheet'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};

interface SessionReconnectProps {
  userName: string;
  userEmail: string;
  isSigningIn: boolean;
  notice: string | null;
  onContinue: () => void;
  onSignOut: () => void;
}

export const SessionReconnectScreen: React.FC<SessionReconnectProps> = ({
  userName,
  userEmail,
  isSigningIn,
  notice,
  onContinue,
  onSignOut,
}) => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/NewMail.store_Smart_Email_Logo_8f2fbe80.png"
            alt="NewMail.store — Smart Email Management, Track Every Usage, Receive OTPs Instantly"
            className="h-10 w-auto shrink-0 rounded-lg object-contain bg-white"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Resume your session</h1>
            <p className="text-xs text-slate-500">NewMail.store &middot; Email Usage Checker &amp; Tracker</p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-600">
          You are still signed in with Google. For security, your Google Sheets access token clears on page refresh—click below to resume immediately.
        </p>

        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="truncate text-sm font-semibold text-slate-900">{userName}</p>
          <p className="truncate font-mono text-xs text-slate-600">{userEmail}</p>
        </div>

        {notice && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2.5">
          <GoogleSignInButton
            onClick={onContinue}
            disabled={isSigningIn}
            label={isSigningIn ? 'Reconnecting...' : `Continue as ${userName.split(' ')[0] || 'User'}`}
          />
          <button
            type="button"
            onClick={onSignOut}
            disabled={isSigningIn}
            className="mt-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Use another account / Sign out
          </button>
        </div>
      </div>
    </div>
  );
};

interface CentralDbErrorProps {
  userEmail: string;
  error: string;
  isRetrying: boolean;
  onRetry: () => void;
  onSignOut: () => void;
}

export const CentralDatabaseErrorScreen: React.FC<CentralDbErrorProps> = ({
  userEmail,
  error,
  isRetrying,
  onRetry,
  onSignOut,
}) => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-red-50 text-red-700">
          <AlertCircle className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-900">
          Cannot access the central database
        </h1>
        <p className="mt-2 break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-slate-600">{error}</p>
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
          <span className="text-slate-500">Signed-in Google account: </span>
          <span className="font-mono font-semibold text-slate-900">{userEmail}</span>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          This workspace connects privately to the administrator&apos;s central Google Sheet through the secure server backend. Make sure the server environment variables (<span className="font-mono font-medium text-slate-700">GOOGLE_SERVICE_ACCOUNT_EMAIL</span>, <span className="font-mono font-medium text-slate-700">GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY</span>, and <span className="font-mono font-medium text-slate-700">GOOGLE_SPREADSHEET_ID</span>) are configured on Vercel and that the spreadsheet is shared with the service account as <span className="font-mono font-medium text-slate-700">Editor</span>.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            disabled={isRetrying}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
          >
            {isRetrying ? 'Checking...' : 'Retry Connection'}
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};

interface AccessDeniedProps {
  userEmail: string;
  spreadsheetUrl?: string;
  reason: string;
  onSwitchSpreadsheet?: () => void;
  onRetry: () => void;
  onSignOut: () => void;
}

export const AccessDeniedScreen: React.FC<AccessDeniedProps> = ({
  userEmail,
  spreadsheetUrl,
  reason,
  onSwitchSpreadsheet,
  onRetry,
  onSignOut,
}) => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-red-50 text-red-700">
          <ShieldAlert className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-xl font-bold text-slate-900">Access denied</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{reason}</p>
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
          <span className="text-slate-500">Signed-in Google account: </span>
          <span className="font-mono font-semibold text-slate-900">{userEmail}</span>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          Ask an active administrator to add your Google email with status <span className="font-mono font-medium text-slate-700">ACTIVE</span> inside the <span className="font-mono font-medium text-slate-700">Users</span> worksheet of the shared database spreadsheet.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
          >
            Check access again
          </button>
          {onSwitchSpreadsheet && (
            <button
              type="button"
              onClick={onSwitchSpreadsheet}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Switch spreadsheet
            </button>
          )}
          {spreadsheetUrl && (
            <a
              href={spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Open Sheet
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};
