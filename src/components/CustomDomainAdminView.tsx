import React, { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { SheetUser } from '../types';
import {
  CLOUDFLARE_WORKER_TEMPLATE,
  CustomDomainMessage,
  extractOtpCodes,
  fetchCustomDomainMessages,
} from '../lib/tempMail';
import { formatDateTime } from '../lib/validation';
import { AdminMailboxManager } from './AdminMailboxManager';

const CUSTOM_WORKER_URL_KEY = 'email_tracker_custom_worker_url';

interface CustomDomainAdminViewProps {
  users: SheetUser[];
  onNotify?: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const CustomDomainAdminView: React.FC<CustomDomainAdminViewProps> = ({
  users,
  onNotify,
}) => {
  const [workerUrl, setWorkerUrl] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CUSTOM_WORKER_URL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [workerKey, setWorkerKey] = useState('');
  const [customAddressFilter, setCustomAddressFilter] = useState('');
  const [customMessages, setCustomMessages] = useState<CustomDomainMessage[]>([]);
  const [selectedCustomMsg, setSelectedCustomMsg] = useState<CustomDomainMessage | null>(null);
  const [isFetchingCustom, setIsFetchingCustom] = useState(false);
  const [showWorkerTemplate, setShowWorkerTemplate] = useState(true);
  const [copiedWorkerKey, setCopiedWorkerKey] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <AdminMailboxManager users={users} onNotify={onNotify} />

      <section className="rounded-xl border border-blue-200 bg-blue-50/50 p-5 space-y-2.5">
        <h2 className="text-sm font-semibold text-slate-900">
          Multi-Domain Pool &amp; Safety Hardening (Paid Feature)
        </h2>
        <p className="text-xs leading-relaxed text-slate-700">
          Keep your main brand domain (<strong>newmail.store</strong>) and <span className="font-mono">support@newmail.store</span> clean by connecting 2–3 extra low-cost domains to your <strong>existing Cloudflare Worker &amp; D1</strong>. Extra domains are automatically selected by default and restricted to <strong>Pro / Business</strong> plans and Admins.
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-slate-700">
          <li>Add each extra domain (e.g. <span className="font-mono">domain2.com</span>, <span className="font-mono">domain3.com</span>) to Cloudflare and set <strong>Email Routing → Catch-all address → Send to Worker</strong> (receive-only, no outbound SMTP).</li>
          <li>In Vercel Environment Variables, add <span className="font-mono">CUSTOM_INBOX_DOMAINS=newmail.store,domain2.com,domain3.com</span> (primary brand domain first). Optional daily safety caps: <span className="font-mono">FREE_DAILY_MAILBOX_LIMIT=5</span>, <span className="font-mono">PRO_DAILY_MAILBOX_LIMIT=50</span>, <span className="font-mono">BUSINESS_DAILY_MAILBOX_LIMIT=150</span>.</li>
          <li>Update your Cloudflare Worker with the <strong>v3 script below</strong>, run the <span className="font-mono">idx_emails_received_at</span> index SQL in D1, add a daily <strong>Cron Trigger</strong> (<span className="font-mono">0 3 * * *</span>), and optionally set <span className="font-mono">RETENTION_DAYS=14</span> so old OTP emails auto-delete cleanly.</li>
        </ol>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Direct Worker Connection Test (Admin)
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Admin-only setup. Connect your own domain using <strong>Cloudflare Email Routing + Email Worker + D1 (Free Tier)</strong>. Route all addresses (<span className="font-mono">*@yourdomain.com</span>) to one Worker with zero mailbox passwords and no account-ban risk.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-5">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Cloudflare Worker URL
            </label>
            <input
              type="url"
              value={workerUrl}
              onChange={(e) => setWorkerUrl(e.target.value)}
              placeholder="https://otp-inbox.yourname.workers.dev"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Access Key (optional)
            </label>
            <input
              type="password"
              value={workerKey}
              onChange={(e) => setWorkerKey(e.target.value)}
              placeholder="X-Inbox-Key value"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Address Filter
            </label>
            <input
              type="text"
              value={customAddressFilter}
              onChange={(e) => setCustomAddressFilter(e.target.value)}
              placeholder="offer001@..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex items-end md:col-span-2">
            <button
              type="button"
              disabled={isFetchingCustom}
              onClick={async () => {
                if (!workerUrl.trim()) {
                  onNotify?.('error', 'Worker URL required', 'Enter your deployed Cloudflare Email Worker URL.');
                  return;
                }
                setIsFetchingCustom(true);
                try {
                  try {
                    window.localStorage.setItem(CUSTOM_WORKER_URL_KEY, workerUrl.trim());
                  } catch {
                    // Ignore storage errors
                  }
                  const list = await fetchCustomDomainMessages(workerUrl, workerKey, customAddressFilter);
                  setCustomMessages(list);
                  setSelectedCustomMsg(list[0] || null);
                  if (list.length === 0) {
                    onNotify?.('info', 'No messages yet', 'No incoming emails matched your filter.');
                  }
                } catch (err) {
                  onNotify?.('error', 'Custom inbox error', err instanceof Error ? err.message : 'Check Worker URL.');
                } finally {
                  setIsFetchingCustom(false);
                }
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetchingCustom ? 'animate-spin' : ''}`} />
              Fetch OTP
            </button>
          </div>
        </div>
      </section>

      {customMessages.length > 0 && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 lg:col-span-5">
            {customMessages.map((msg) => {
              const active = selectedCustomMsg?.id === msg.id;
              const otps = extractOtpCodes(`${msg.subject} ${msg.text}`);
              return (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => setSelectedCustomMsg(msg)}
                  className={`w-full px-4 py-3 text-left ${active ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                >
                  <p className="truncate text-xs font-semibold text-slate-900">{msg.subject}</p>
                  <p className="mt-0.5 truncate font-mono text-xs text-slate-500">To: {msg.to}</p>
                  {otps.length > 0 && (
                    <p className="mt-1 inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800">
                      OTP: {otps[0]}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            {selectedCustomMsg && (
              <>
                <h3 className="text-base font-semibold text-slate-900">{selectedCustomMsg.subject}</h3>
                <p className="mt-1 font-mono text-xs text-slate-500">
                  To: {selectedCustomMsg.to} · From: {selectedCustomMsg.from} · {formatDateTime(selectedCustomMsg.receivedAt)}
                </p>
                {extractOtpCodes(`${selectedCustomMsg.subject} ${selectedCustomMsg.text}`).length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                    <span className="text-xs font-medium text-emerald-900">Detected OTP:</span>
                    {extractOtpCodes(`${selectedCustomMsg.subject} ${selectedCustomMsg.text}`).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(code);
                            setCopiedWorkerKey(`otp-${code}`);
                            onNotify?.('success', 'Copied', 'OTP code copied to clipboard.');
                            window.setTimeout(() => setCopiedWorkerKey(null), 1800);
                          } catch {
                            // Ignore clipboard errors
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 font-mono text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        {code}
                        {copiedWorkerKey === `otp-${code}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      </button>
                    ))}
                  </div>
                )}
                <pre className="mt-4 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-700">
                  {selectedCustomMsg.text}
                </pre>
              </>
            )}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Cloudflare Email Worker Setup Blueprint (Free Tier)
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWorkerTemplate((v) => !v)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {showWorkerTemplate ? 'Hide Code' : 'Show Code'}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(CLOUDFLARE_WORKER_TEMPLATE);
                  setCopiedWorkerKey('worker');
                  onNotify?.('success', 'Copied', 'Worker code copied to clipboard.');
                  window.setTimeout(() => setCopiedWorkerKey(null), 1800);
                } catch {
                  // Ignore clipboard errors
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {copiedWorkerKey === 'worker' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              Copy Worker Code
            </button>
          </div>
        </div>

        <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-600">
          <li>Buy one custom domain (around $1–$10/year) and add its DNS to a free Cloudflare account.</li>
          <li>Create a free <strong>Cloudflare D1</strong> database, run the <span className="font-mono">CREATE TABLE emails</span> SQL from the script below, and bind it as <span className="font-mono">INBOX_DB</span>.</li>
          <li>Deploy the Worker script below and set a secret variable named <span className="font-mono">INBOX_API_KEY</span> in Worker Settings.</li>
          <li>In Cloudflare <strong>Email Routing → Catch-all address</strong>, forward all mail to this Worker.</li>
          <li>Paste your Worker URL and access key above to read OTPs for 1,000+ custom-domain addresses right here.</li>
        </ol>

        {showWorkerTemplate && (
          <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
            {CLOUDFLARE_WORKER_TEMPLATE}
          </pre>
        )}
      </section>
    </div>
  );
};
