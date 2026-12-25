import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Inbox,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  TempMailAccount,
  TempMailMessageDetail,
  TempMailMessageSummary,
  createTempMailAccount,
  deleteTempMailAccount,
  extractOtpCodes,
  fetchTempMailDomains,
  fetchTempMailMessageDetail,
  fetchTempMailMessages,
} from '../lib/tempMail';
import { formatDateTime } from '../lib/validation';
import { PlanTier, SheetUser } from '../types';
import { CustomDomainInbox } from './CustomDomainInbox';

const TEMP_ACCOUNT_STORAGE_KEY = 'email_tracker_temp_mail_account_v2';

interface TempMailViewProps {
  currentUser: SheetUser;
  planTier?: PlanTier;
  onNavigateBilling?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const TempMailView: React.FC<TempMailViewProps> = ({
  currentUser,
  planTier,
  onNavigateBilling,
  onNotify,
}) => {
  const [mode, setMode] = useState<'custom' | 'free'>('custom');
  const [domains, setDomains] = useState<string[]>([]);
  const [selectedDomain, setSelectedDomain] = useState('');
  const [customPrefix, setCustomPrefix] = useState('');
  const [account, setAccount] = useState<TempMailAccount | null>(() => {
    try {
      const raw = window.sessionStorage.getItem(TEMP_ACCOUNT_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as TempMailAccount) : null;
    } catch {
      return null;
    }
  });
  const [messages, setMessages] = useState<TempMailMessageSummary[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<TempMailMessageDetail | null>(null);
  const [isLoadingDomains, setIsLoadingDomains] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isOpeningMessage, setIsOpeningMessage] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify('success', 'Copied', `${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      onNotify('error', 'Copy failed', 'Please copy manually.');
    }
  };

  const loadDomains = useCallback(async () => {
    setIsLoadingDomains(true);
    try {
      const list = await fetchTempMailDomains();
      setDomains(list);
      setSelectedDomain((prev) => (prev && list.includes(prev) ? prev : list[0]));
    } catch (err) {
      onNotify('error', 'Temp mail unavailable', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setIsLoadingDomains(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (domains.length === 0) {
      loadDomains();
    }
  }, [domains.length, loadDomains]);

  useEffect(() => {
    try {
      if (account) window.sessionStorage.setItem(TEMP_ACCOUNT_STORAGE_KEY, JSON.stringify(account));
      else window.sessionStorage.removeItem(TEMP_ACCOUNT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, [account]);

  const refreshInbox = useCallback(
    async (silent = false) => {
      if (!account) return;
      if (!silent) setIsRefreshing(true);
      try {
        const list = await fetchTempMailMessages(account.token);
        setMessages(list);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Try again.';
        if (msg === 'MAILBOX_EXPIRED' || msg.includes('401')) {
          setAccount(null);
          setMessages([]);
          setSelectedMessage(null);
          onNotify('info', 'Mailbox expired', 'That temporary inbox expired. Create a new one to continue.');
          return;
        }
        if (!silent) {
          onNotify('error', 'Inbox refresh failed', msg);
        }
      } finally {
        if (!silent) setIsRefreshing(false);
      }
    },
    [account, onNotify]
  );

  useEffect(() => {
    if (!account) return;
    refreshInbox(true);
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      refreshInbox(true);
    }, 10000);
    return () => window.clearInterval(id);
  }, [account, autoRefresh, refreshInbox]);

  const handleCreateMailbox = async (useRandomPrefix = false) => {
    const domain = selectedDomain || domains[0];
    if (!domain) {
      onNotify('error', 'No domain available', 'Click refresh domains and try again.');
      return;
    }
    setIsCreating(true);
    try {
      const next = await createTempMailAccount(domain, useRandomPrefix ? '' : customPrefix);
      setAccount(next);
      setMessages([]);
      setSelectedMessage(null);
      setCustomPrefix('');
      onNotify('success', 'Temporary Email Ready', next.address);
    } catch (err) {
      onNotify('error', 'Creation failed', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteMailbox = async () => {
    if (!account) return;
    const current = account;
    setAccount(null);
    setMessages([]);
    setSelectedMessage(null);
    try {
      await deleteTempMailAccount(current.token, current.id);
    } catch {
      // Even if remote delete fails, local session is cleared cleanly
    }
    onNotify('info', 'Mailbox closed', 'Temporary inbox cleared from this session.');
  };

  const handleOpenMessage = async (msg: TempMailMessageSummary) => {
    if (!account) return;
    setIsOpeningMessage(true);
    try {
      const detail = await fetchTempMailMessageDetail(account.token, msg.id);
      setSelectedMessage(detail);
    } catch (err) {
      onNotify('error', 'Unable to open email', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setIsOpeningMessage(false);
    }
  };

  const activeOtpCodes = selectedMessage
    ? extractOtpCodes(`${selectedMessage.subject}\n${selectedMessage.text}`)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {[
          { id: 'custom', label: '@newmail.store Inbox' },
          { id: 'free', label: 'Free Temp Mail' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMode(tab.id as 'custom' | 'free')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {mode === 'custom' ? (
        <CustomDomainInbox
          currentUser={currentUser}
          planTier={planTier}
          onNavigateBilling={onNavigateBilling}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* Generator Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Instant Free Temporary Email (Guerrilla Mail)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Generate a disposable address and receive OTP codes directly below. Public domains may be blocked by some sites and expire automatically.
            </p>
          </div>
          {account && (
            <button
              type="button"
              onClick={handleDeleteMailbox}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Close Inbox
            </button>
          )}
        </div>

        {account ? (
          <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium text-blue-800">Active Temporary Address</p>
              <p className="mt-0.5 truncate font-mono text-sm font-bold text-slate-900">
                {account.address}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => copyText(account.address, 'addr', 'Email address')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
              >
                {copiedKey === 'addr' ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Copy Email
              </button>
              <button
                type="button"
                disabled={isCreating}
                onClick={() => handleCreateMailbox(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Random
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <input
                type="text"
                value={customPrefix}
                onChange={(e) => setCustomPrefix(e.target.value)}
                placeholder="Optional prefix (e.g. offer1)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-4">
              <select
                value={selectedDomain}
                onChange={(e) => setSelectedDomain(e.target.value)}
                disabled={isLoadingDomains || domains.length === 0}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:opacity-50"
              >
                {domains.length === 0 ? (
                  <option value="">Loading domains...</option>
                ) : (
                  domains.map((d) => (
                    <option key={d} value={d}>
                      @{d}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="flex gap-2 sm:col-span-4">
              <button
                type="button"
                disabled={isCreating || !selectedDomain}
                onClick={() => handleCreateMailbox(false)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {isCreating ? 'Creating...' : 'Create Email'}
              </button>
              <button
                type="button"
                onClick={loadDomains}
                disabled={isLoadingDomains}
                aria-label="Refresh domains"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${isLoadingDomains ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Inbox + Message Viewer */}
      {account && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white lg:col-span-5 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <Inbox className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Inbox ({messages.length})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={(e) => setAutoRefresh(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  Auto 10s
                </label>
                <button
                  type="button"
                  onClick={() => refreshInbox(false)}
                  disabled={isRefreshing}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {messages.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">Waiting for emails...</p>
                <p className="mt-1 text-xs text-slate-500">
                  Use the address above to request an OTP. New messages appear here automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {messages.map((msg) => {
                  const active = selectedMessage?.id === msg.id;
                  const otpPreview = extractOtpCodes(`${msg.subject} ${msg.intro}`);
                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => handleOpenMessage(msg)}
                      className={`w-full px-4 py-3.5 text-left transition-colors ${
                        active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-slate-900">
                          {msg.subject || '(No Subject)'}
                        </p>
                        <span className="shrink-0 font-mono text-[11px] text-slate-400">
                          {formatDateTime(msg.createdAt)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-xs text-slate-500">
                        {msg.from?.address || 'Unknown sender'}
                      </p>
                      {otpPreview.length > 0 && (
                        <p className="mt-1.5 inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800">
                          OTP: {otpPreview[0]}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white lg:col-span-7 overflow-hidden">
            {isOpeningMessage ? (
              <div className="px-6 py-16 text-center text-xs text-slate-500">
                Loading message...
              </div>
            ) : !selectedMessage ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-700">Select an email to read</p>
                <p className="mt-1 text-xs text-slate-500">
                  Detected OTP verification codes appear highlighted at the top for quick copying.
                </p>
              </div>
            ) : (
              <div>
                <div className="border-b border-slate-100 px-5 py-4">
                  <h3 className="text-base font-semibold text-slate-900">
                    {selectedMessage.subject}
                  </h3>
                  <p className="mt-1 font-mono text-xs text-slate-500">
                    From: {selectedMessage.from?.name ? `${selectedMessage.from.name} <${selectedMessage.from.address}>` : selectedMessage.from?.address}
                    {' · '}
                    {formatDateTime(selectedMessage.createdAt)}
                  </p>

                  {activeOtpCodes.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                      <KeyRound className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                      <span className="text-xs font-medium text-emerald-900">Detected OTP:</span>
                      {activeOtpCodes.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => copyText(code, `otp-${code}`, 'OTP code')}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-2.5 py-1 font-mono text-xs font-bold text-white hover:bg-emerald-800"
                        >
                          {code}
                          {copiedKey === `otp-${code}` ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-5">
                  <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-700">
                    {selectedMessage.text}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
};
