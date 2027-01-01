import React, { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Database,
  ExternalLink,
  FileSpreadsheet,
  FolderKanban,
  Link2,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { extractSpreadsheetId } from '../lib/validation';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export const SignedOutScreen: React.FC<SignedOutScreenProps> = ({
  onSignIn,
  isSigningIn,
  notice,
}) => {

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/teamworkspace-logo.png"
              alt="TeamWorkspace.site — Team Operations, Contact Directory & Work Tracker"
              className="h-8 sm:h-9 w-auto shrink-0 object-contain bg-white"
            />
          </div>
          <nav className="hidden items-center gap-5 text-xs font-medium text-slate-600 sm:flex whitespace-nowrap">
            <a href="#features" className="hover:text-blue-700">Features</a>
            <a href="#pricing" className="hover:text-blue-700">Pricing</a>
            <a href="#compliance" className="hover:text-blue-700">Security</a>
            <a href="#faq" className="hover:text-blue-700">FAQ</a>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <div className="mx-auto flex w-full max-w-6xl items-center px-6 py-12 lg:py-16">
          <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-7">
              <p className="text-sm font-semibold text-blue-700">
                B2B Team Operations Platform · teamworkspace.site
              </p>
              <h1 className="mt-3 max-w-xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
                Organize Team Contacts. Track Work Hours. Manage Operations Cleanly.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600">
                TeamWorkspace.site is an internal workspace for operations teams and agencies to maintain a shared contact directory by department, avoid double outreach, monitor daily work hours and shift logs, and generate audit-ready CSV reports — all synchronized privately with your team database.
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
                  <h2 className="text-sm font-semibold text-slate-900">Contact Directory</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Organize contacts by department or project and prevent accidental double outreach.
                  </p>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Work-Hour Tracking</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Tracks shift start/end times, active duration, and member-level activity history.
                  </p>
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Audit &amp; CSV Reports</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Immutable activity logs and one-click CSV exports built for agency operations.
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-7">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    How TeamWorkspace.site Is Built
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    Your workspace runs securely on a server-managed backend with role-based permissions and clean operational records:
                  </p>
                  <ul className="mt-6 divide-y divide-slate-100 border-t border-b border-slate-100 text-sm">
                    {[
                      { name: 'Contact Lookup', desc: 'Check department assignments before team outreach' },
                      { name: 'Department Registry', desc: 'Categorize contacts across clients, teams & projects' },
                      { name: 'Daily Work Logs', desc: 'Daily added contacts, repeated lookups & team totals' },
                      { name: 'Shift Tracking', desc: 'Business owners monitor active hours & work sessions' },
                      { name: 'Team Seats & Roles', desc: 'Admin/User access controls with 5 or 10 shared seats' },
                      { name: 'Standard Billing', desc: 'Transparent SaaS plans via Polar.sh (USD) & UddoktaPay (BDT)' },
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
                    Independent B2B SaaS platform operated at <strong className="text-slate-700">teamworkspace.site</strong> with server-side role-based isolation.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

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
                Everything Your Team Needs for Structured Operations
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Built for growing businesses and remote agencies that need a central contact directory, clear department ownership, and transparent team work reporting.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  icon: ShieldCheck,
                  title: 'Contact Lookup & Assignment',
                  description:
                    'Check whether a contact email is already assigned to a department before team outreach so colleagues never work the same lead twice.',
                },
                {
                  icon: FolderKanban,
                  title: 'Department & Project Categories',
                  description:
                    'Group records by department, campaign, or client project. Administrators can activate, update, or retire categories anytime.',
                },
                {
                  icon: ClipboardList,
                  title: 'Daily Work Logs',
                  description:
                    'Automatic daily totals for each team member showing new contacts added, repeated lookups checked, and overall progress.',
                },
                {
                  icon: BarChart3,
                  title: 'Work Hours & Shift Reporting',
                  description:
                    'Business & Agency owners can monitor member shift windows (start to end time), active duration, and full activity reports with CSV export.',
                },
                {
                  icon: Database,
                  title: 'Directory Search & Archiving',
                  description:
                    'Search and filter every contact-department record, edit notes, archive or restore entries, and export formula-safe CSV backups.',
                },
                {
                  icon: Lock,
                  title: 'Role-Controlled Team Access',
                  description:
                    'Your central database stays private on the server. Administrators control authorized Google accounts, team seats, and roles.',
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
                    'Authenticate securely with standard Google Sign-In. TeamWorkspace.site only verifies your email address and display name—never your personal inbox or Drive files.',
                },
                {
                  step: '02',
                  title: 'Look Up & Assign Contacts',
                  description:
                    'Select a department, confirm whether a contact is already assigned, and record clean notes in your team’s shared operational directory.',
                },
                {
                  step: '03',
                  title: 'Track Work Hours & Export',
                  description:
                    'Review daily output, invite team seats on Business plans, track shift hours and audit logs, and export clean CSV summaries anytime.',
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

        {/* Transparent SaaS Plans & Pricing */}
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
                Simple SaaS Plans &amp; Pricing
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Straightforward subscriptions with no prepaid wallets or hidden fees. Pay internationally via <strong>Polar.sh</strong> (USD) or in Bangladesh via <strong>UddoktaPay</strong> (bKash, Nagad, Rocket &amp; cards in BDT).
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
                    'Contact lookup & assignment',
                    'Up to 5 active departments',
                    'Daily work summary dashboard',
                    'Standard Google Sign-In',
                  ],
                },
                {
                  name: 'Pro Monthly',
                  priceUsd: '$5',
                  priceBdt: '৳500 / month',
                  badge: 'Popular',
                  highlight: true,
                  items: [
                    'Unlimited departments & records',
                    'Full daily work logs & audit trail',
                    'One-click CSV exports',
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
                    'Everything in Pro Monthly',
                    'Up to 5 team member seats',
                    'Work-hour & shift tracking',
                    'Priority Support ticket queue',
                  ],
                },
                {
                  name: 'Business (Yearly)',
                  priceUsd: '$120',
                  priceBdt: '৳9,999 / year',
                  badge: '10 Seats',
                  highlight: false,
                  items: [
                    'Everything in Pro Monthly',
                    'Up to 10 team member seats',
                    'Work-hour & shift tracking',
                    'Priority Support ticket queue',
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

        {/* Security & Acceptable Use */}
        <section
          id="compliance"
          aria-labelledby="compliance-heading"
          className="border-t border-slate-200 bg-slate-50 px-6 py-12"
        >
          <div className="mx-auto max-w-6xl">
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-start gap-3">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
                <div className="space-y-2">
                  <h2 id="compliance-heading" className="text-base font-bold text-slate-900">
                    Security, Privacy &amp; Acceptable Use
                  </h2>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-slate-700">
                    <li>
                      <strong>Internal Operations Software:</strong> TeamWorkspace.site is strictly a team contact directory, department assignment ledger, and work-hour tracking SaaS. We do not offer email hosting, disposable/temporary email services, or verification-code inboxes.
                    </li>
                    <li>
                      <strong>Minimal Google Auth Scope:</strong> Standard Google Sign-In is used solely to authenticate workspace members. We never read Gmail messages, personal contacts, or Google Drive files.
                    </li>
                    <li>
                      <strong>Standard SaaS Billing:</strong> Subscriptions are billed on clear monthly or annual terms via <strong>Polar.sh</strong> or <strong>UddoktaPay</strong>. TeamWorkspace.site never sees or stores payment card numbers or mobile banking PINs.
                    </li>
                    <li>
                      <strong>Acceptable Use:</strong> Teams must use the platform lawfully for internal record-keeping and operations. Unlawful outreach, spam, fraud, or policy abuse is strictly prohibited.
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
                  q: 'What is TeamWorkspace.site?',
                  a: 'TeamWorkspace.site is an independent B2B team operations, contact directory, and work-hour tracking SaaS operated at teamworkspace.site. It helps teams coordinate contacts by department and track daily work output cleanly.',
                },
                {
                  q: 'Does signing in give access to my Gmail or Google Drive?',
                  a: 'No. Sign-in uses standard Google authentication solely to verify your identity. TeamWorkspace.site never requests access to your personal emails, contacts, or Google Drive files.',
                },
                {
                  q: 'Can the same contact be assigned to multiple departments?',
                  a: 'Yes. Assignments are scoped per department, so a single contact email can belong to separate departments or projects while warning your team against duplicate entries inside the same department.',
                },
                {
                  q: 'How do Business team seats and work-hour tracking work?',
                  a: 'Business Monthly includes 5 team seats and Business Yearly includes 10 seats. Owners invite members by email, and can review shift start/end times, active duration, daily logs, and full activity history.',
                },
                {
                  q: 'Which payment methods are supported?',
                  a: 'International customers can subscribe in USD via Polar.sh (cards, Apple Pay, Google Pay). Customers in Bangladesh can subscribe in BDT via UddoktaPay (bKash, Nagad, Rocket, cards).',
                },
                {
                  q: 'How do I cancel, contact support, or request a refund?',
                  a: 'Business / Agency teams can open Priority Support tickets directly inside the app. Anyone can email support@teamworkspace.site for cancellation help, support, or refund requests for duplicate/failed charges within 7 days.',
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
              TeamWorkspace.site &middot; Team Operations, Contact Directory &amp; Work Tracker
            </p>
            <p>
              Subscriptions secured by Polar.sh (USD) &amp; UddoktaPay (BDT) &middot; Support:{' '}
              <a
                href="mailto:support@teamworkspace.site"
                className="font-medium text-blue-700 hover:underline"
              >
                support@teamworkspace.site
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
              src="/teamworkspace-logo.png"
              alt="TeamWorkspace.site — Team Operations, Contact Directory & Work Tracker"
              className="h-8 w-auto shrink-0 object-contain bg-white"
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
            Select a shared <span className="font-mono text-xs text-slate-900">Team_Workspace_DB</span> spreadsheet so all authorized users synchronize against one central ledger, or create a brand-new database spreadsheet in your Google Drive.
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
                  Creates <span className="font-mono text-xs text-slate-900">Team_Workspace_DB</span> with all required tabs, formatted headers, 7 default departments, default settings, and registers your Google account as the first Administrator.
                </p>
              </div>
              <button
                type="button"
                onClick={onCreateNew}
                disabled={isLoading}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60"
              >
                <Database className="h-4 w-4" aria-hidden="true" />
                {isLoading ? 'Creating database...' : 'Create Team Workspace DB'}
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
        <div className="flex flex-col gap-3">
          <img
            src="/teamworkspace-logo.png"
            alt="TeamWorkspace.site — Team Operations, Contact Directory & Work Tracker"
            className="h-8 w-auto self-start shrink-0 object-contain bg-white"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Resume your session</h1>
            <p className="text-xs text-slate-500">TeamWorkspace.site &middot; Team Operations &amp; Contact Directory</p>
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
