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
import { PremiumDomainGenerator } from './PremiumDomainGenerator';

const TEMP_ACCOUNT_STORAGE_KEY = 'email_tracker_temp_mail_account_v2';
const TEMP_INBOX_CACHE_KEY = 'email_tracker_temp_mail_inbox_v3';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface CachedTempInbox {
  account: TempMailAccount;
  messages: TempMailMessageSummary[];
  details: Record<string, TempMailMessageDetail>;
  savedAt: string;
  upstreamExpired?: boolean;
}

function pruneExpiredMessages<T extends { createdAt: string }>(items: T[]): T[] {
  const cutoffMs = Date.now() - SEVEN_DAYS_MS;
  return items.filter((item) => {
    const ts = Date.parse(item.createdAt);
    return !Number.isFinite(ts) || ts >= cutoffMs;
  });
}

function loadCachedInbox(): CachedTempInbox | null {
  try {
    const raw = window.localStorage.getItem(TEMP_INBOX_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CachedTempInbox>;
      if (parsed?.account?.address && parsed?.account?.token) {
        const savedMs = Date.parse(String(parsed.savedAt || parsed.account.createdAt || ''));
        if (Number.isFinite(savedMs) && Date.now() - savedMs > SEVEN_DAYS_MS) {
          window.localStorage.removeItem(TEMP_INBOX_CACHE_KEY);
          return null;
        }
        const msgs = Array.isArray(parsed.messages) ? pruneExpiredMessages(parsed.messages) : [];
        const details: Record<string, TempMailMessageDetail> = {};
        if (parsed.details && typeof parsed.details === 'object') {
          for (const [k, v] of Object.entries(parsed.details)) {
            if (v && typeof v === 'object') details[k] = v;
          }
        }
        return {
          account: parsed.account,
          messages: msgs,
          details,
          savedAt: parsed.savedAt || parsed.account.createdAt || new Date().toISOString(),
          upstreamExpired: Boolean(parsed.upstreamExpired),
        };
      }
    }
    // Seamless fallback migration from old sessionStorage key
    const legacy = window.sessionStorage.getItem(TEMP_ACCOUNT_STORAGE_KEY);
    if (legacy) {
      const acc = JSON.parse(legacy) as TempMailAccount;
      if (acc?.address && acc?.token) {
        return {
          account: acc,
          messages: [],
          details: {},
          savedAt: acc.createdAt || new Date().toISOString(),
          upstreamExpired: false,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function mergeTempMessages(
  existing: TempMailMessageSummary[],
  incoming: TempMailMessageSummary[]
): TempMailMessageSummary[] {
  const byId = new Map<string, TempMailMessageSummary>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    const prev = byId.get(item.id);
    byId.set(item.id, prev ? { ...prev, ...item, seen: prev.seen || item.seen } : item);
  }
  return pruneExpiredMessages(Array.from(byId.values())).sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  );
}

interface TempMailViewProps {
  currentUser?: SheetUser;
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
  const [domains, setDomains] = useState<string[]>([]);
  const [selectedDomain, setSelectedDomain] = useState('');
  const [customPrefix, setCustomPrefix] = useState('');
  const initialCache = React.useMemo(() => loadCachedInbox(), []);
  const [account, setAccount] = useState<TempMailAccount | null>(initialCache?.account || null);
  const [messages, setMessages] = useState<TempMailMessageSummary[]>(initialCache?.messages || []);
  const [messageDetails, setMessageDetails] = useState<Record<string, TempMailMessageDetail>>(
    initialCache?.details || {}
  );
  const [upstreamExpired, setUpstreamExpired] = useState<boolean>(
    Boolean(initialCache?.upstreamExpired)
  );
  const [selectedMessage, setSelectedMessage] = useState<TempMailMessageDetail | null>(() => {
    const first = initialCache?.messages?.[0];
    return first && initialCache?.details?.[first.id] ? initialCache.details[first.id] : null;
  });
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
      if (account) {
        const payload: CachedTempInbox = {
          account,
          messages: pruneExpiredMessages(messages),
          details: messageDetails,
          savedAt: account.createdAt || new Date().toISOString(),
          upstreamExpired,
        };
        window.localStorage.setItem(TEMP_INBOX_CACHE_KEY, JSON.stringify(payload));
        window.sessionStorage.setItem(TEMP_ACCOUNT_STORAGE_KEY, JSON.stringify(account));
      } else {
        window.localStorage.removeItem(TEMP_INBOX_CACHE_KEY);
        window.sessionStorage.removeItem(TEMP_ACCOUNT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [account, messages, messageDetails, upstreamExpired]);

  const refreshInbox = useCallback(
    async (silent = false) => {
      if (!account || upstreamExpired) return;
      if (!silent) setIsRefreshing(true);
      try {
        const list = await fetchTempMailMessages(account.token);
        setUpstreamExpired(false);
        setMessages((prev) => {
          const merged = mergeTempMessages(prev, list);
          return merged;
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Try again.';
        if (msg === 'MAILBOX_EXPIRED' || msg.includes('401')) {
          // Keep account & all received OTP messages visible for 7 days instead of wiping them
          setUpstreamExpired(true);
          onNotify(
            'info',
            'Mailbox session ended upstream',
            'Your received OTP messages remain saved and readable here for 7 days.'
          );
          return;
        }
        if (!silent) {
          onNotify('error', 'Inbox refresh failed', msg);
        }
      } finally {
        if (!silent) setIsRefreshing(false);
      }
    },
    [account, upstreamExpired, onNotify]
  );

  useEffect(() => {
    if (!account || upstreamExpired) return;
    refreshInbox(true);
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      refreshInbox(true);
    }, 10000);
    return () => window.clearInterval(id);
  }, [account, upstreamExpired, autoRefresh, refreshInbox]);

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
      setMessageDetails({});
      setSelectedMessage(null);
      setUpstreamExpired(false);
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
    setMessageDetails({});
    setSelectedMessage(null);
    setUpstreamExpired(false);
    try {
      await deleteTempMailAccount(current.token, current.id);
    } catch {
      // Even if remote delete fails, local session is cleared cleanly
    }
    onNotify('info', 'Mailbox closed', 'Temporary inbox cleared from this browser.');
  };

  const handleOpenMessage = async (msg: TempMailMessageSummary) => {
    if (!account) return;
    const cached = messageDetails[msg.id];
    if (cached) {
      setSelectedMessage(cached);
      return;
    }
    if (upstreamExpired) {
      setSelectedMessage({
        ...msg,
        text: msg.intro || '(Full message body unavailable because the temporary session expired upstream.)',
      });
      return;
    }
    setIsOpeningMessage(true);
    try {
      const detail = await fetchTempMailMessageDetail(account.token, msg.id);
      setMessageDetails((prev) => ({ ...prev, [msg.id]: detail }));
      setSelectedMessage(detail);
    } catch (err) {
      setSelectedMessage({
        ...msg,
        text: msg.intro || '(Unable to load full message body right now.)',
      });
      onNotify('error', 'Unable to open full email', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setIsOpeningMessage(false);
    }
  };

  const activeOtpCodes = selectedMessage
    ? extractOtpCodes(`${selectedMessage.subject}\n${selectedMessage.text}`)
    : [];

  return (
    <div className="space-y-5">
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
              <p className="text-xs font-medium text-blue-800">
                Active Temporary Address · Messages saved for 7 days
                {upstreamExpired ? ' (session ended upstream)' : ''}
              </p>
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

      {/* Paid Premium Multi-Domain Email & OTP Generator */}
      <PremiumDomainGenerator
        currentUser={currentUser}
        planTier={planTier}
        onNavigateBilling={onNavigateBilling}
        onNotify={onNotify}
      />
    </div>
  );
};
