import React, { useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Database,
  ExternalLink,
  FileSpreadsheet,
  Inbox,
  Link2,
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
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/Email_Usage_Checker__Tracker-100kb_71ef3743.jpg"
              alt="Email Usage Checker & Tracker logo"
              className="h-9 w-9 shrink-0 rounded-lg object-contain bg-white"
            />
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Email Usage Checker &amp; Tracker
            </span>
          </div>
          <span className="text-xs font-medium text-slate-500 hidden sm:inline">
            Google Sheets Database Edition
          </span>
        </div>
      </header>

      <main className="flex-1">
        <div className="mx-auto flex w-full max-w-6xl items-center px-6 py-12 lg:py-16">
          <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
          <div className="flex flex-col justify-center lg:col-span-7">
            <p className="text-sm font-semibold text-blue-700">
              Centralized Email Registry
            </p>
            <h1 className="mt-3 max-w-xl text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl [text-wrap:balance]">
              Smart Email Management. Track Every Usage. Prevent Duplicates.
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600">
              Connect your Google account to verify whether an email address is already registered in a specific sector. Powered directly by a shared Google Sheets database—same email allowed across different sectors, blocked twice in the same sector.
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
              <p className="text-xs text-slate-500">
                Sign in securely with Google — no Sheets permission required.
              </p>
            </div>

            <div className="mt-10 grid max-w-xl grid-cols-1 gap-6 border-t border-slate-200 pt-8 sm:grid-cols-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Per-Sector Rules</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Prevents duplicate email-sector pairs while allowing reuse across separate sectors.
                </p>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Sheets-Only Storage</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Stores Users, Sectors, Email_Records, Activity_Logs, and Settings in one spreadsheet.
                </p>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Multi-User Roles</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Checks every signed-in account against the Users tab for Admin or User access.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-7">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Database Schema Ready
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  Backed privately by <span className="font-mono text-xs font-medium text-slate-900">Email_Usage_Checker_DB</span> with structured worksheets:
                </p>
                <ul className="mt-6 divide-y divide-slate-100 border-t border-b border-slate-100 text-sm">
                  {[
                    { name: 'Users', desc: 'Authorized accounts, roles, and statuses' },
                    { name: 'Sectors', desc: 'Facebook, YouTube, Fiverr, Google Account, and more' },
                    { name: 'Email_Records', desc: 'Normalized email + sector registry' },
                    { name: 'Activity_Logs', desc: 'Checks, registrations, duplicates, and admin changes' },
                    { name: 'Settings', desc: 'Non-sensitive application preferences' },
                  ].map((sheet) => (
                    <li key={sheet.name} className="flex items-start justify-between gap-4 py-3">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {sheet.name}
                      </span>
                      <span className="text-right text-xs text-slate-500">{sheet.desc}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 flex items-center gap-2 text-xs text-slate-500">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>Tokens remain in memory only and are never saved to browser storage.</span>
              </div>
            </div>
          </div>
          </div>
        </div>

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
                Built for Clean, Duplicate-Free Email Operations
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Email Usage Checker &amp; Tracker gives teams a fast, structured workspace to check email availability, log daily work, and manage disposable verification inboxes without spreadsheets breaking down.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: ShieldCheck,
                  title: 'Instant Duplicate Detection',
                  description:
                    'Check normalized email and sector pairs in seconds before registration to stop accidental double entries.',
                },
                {
                  icon: BarChart3,
                  title: 'Daily Work Reports',
                  description:
                    'Monitor daily registered emails and duplicate attempts by team member with month filters and CSV export.',
                },
                {
                  icon: Inbox,
                  title: 'Free Temp Mail Inbox',
                  description:
                    'Create disposable email addresses directly in the workspace to receive messages and detect OTP codes quickly.',
                },
                {
                  icon: Users,
                  title: 'Role-Based Admin Control',
                  description:
                    'Approve team users, manage sectors, clean up old records, and control direct spreadsheet link visibility.',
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
                    'Authenticate securely with your authorized Google account. Access tokens stay in memory only and are never stored in the browser.',
                },
                {
                  step: '02',
                  title: 'Verify & Register Emails',
                  description:
                    'Select a sector, check whether the address was already used, and save valid entries straight to your shared Google Sheets database.',
                },
                {
                  step: '03',
                  title: 'Review Team Reports',
                  description:
                    'Admins and team members review daily progress, export summaries, and keep records organized by month and sector.',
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

        <section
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
                  q: 'What is Email Usage Checker & Tracker?',
                  a: 'It is a web application for teams that need to check whether an email address has already been used for a specific platform or sector, log daily activity, and prevent duplicates.',
                },
                {
                  q: 'Can the same email be used in different sectors?',
                  a: 'Yes. Duplicate checks are scoped per sector, so one email address can be registered in separate sectors while blocking duplicate entries inside the same sector.',
                },
                {
                  q: 'Where is team data stored?',
                  a: 'All users, sectors, email records, daily stats, activity logs, and settings are stored in your team’s shared Google Sheets database for easy ownership and backup.',
                },
                {
                  q: 'Who can access the workspace?',
                  a: 'Only authorized Google accounts marked ACTIVE by an administrator can sign in and use the central team registry.',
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

      <footer className="border-t border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 text-xs text-slate-500 sm:flex-row">
          <span>Email Usage Checker &amp; Tracker</span>
          <div className="flex items-center gap-4">
            <a
              href="/privacy-policy.html"
              className="font-medium text-slate-600 transition-colors hover:text-blue-700 hover:underline whitespace-nowrap"
            >
              Privacy Policy
            </a>
            <span aria-hidden="true">·</span>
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
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/Email_Usage_Checker__Tracker-100kb_71ef3743.jpg"
              alt="Email Usage Checker & Tracker logo"
              className="h-9 w-9 shrink-0 rounded-lg object-contain bg-white"
            />
            <span className="text-base font-bold tracking-tight text-slate-900">
              Email Usage Checker &amp; Tracker
            </span>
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
            src="/assets/aistudio/Email_Usage_Checker__Tracker-100kb_71ef3743.jpg"
            alt="Email Usage Checker & Tracker logo"
            className="h-10 w-10 shrink-0 rounded-lg object-contain bg-white"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900">Resume your session</h1>
            <p className="text-xs text-slate-500">Email Usage Checker &amp; Tracker</p>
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
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{error}</p>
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
