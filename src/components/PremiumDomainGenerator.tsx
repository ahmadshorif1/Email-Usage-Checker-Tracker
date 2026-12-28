import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Inbox,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { PlanTier, SheetUser } from '../types';
import { getFirebaseIdToken } from '../lib/googleAuth';
import {
  CustomDomainMessage,
  CustomMailNotConfiguredError,
  CustomMailPlanLimitError,
  CustomMailbox,
  DEFAULT_CUSTOM_DOMAIN,
  MailboxVisibility,
  createOrAssignCustomMailbox,
  extractOtpCodes,
  fetchCustomInboxMessages,
  listCustomMailboxes,
} from '../lib/tempMail';
import { formatDateTime } from '../lib/validation';

interface PremiumDomainGeneratorProps {
  currentUser?: SheetUser;
  planTier?: PlanTier;
  onNavigateBilling?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

type UsernameMode = 'RANDOM' | 'SEQUENTIAL';

export const PremiumDomainGenerator: React.FC<PremiumDomainGeneratorProps> = ({
  currentUser,
  planTier,
  onNavigateBilling,
  onNotify,
}) => {
  const isAdmin = currentUser?.role === 'ADMIN';
  const [serverPlanTier, setServerPlanTier] = useState<PlanTier | null>(null);
  const isPaid = isAdmin || (serverPlanTier || planTier) === 'PRO';

  const [domains, setDomains] = useState<string[]>([DEFAULT_CUSTOM_DOMAIN]);
  const [primaryDomain, setPrimaryDomain] = useState<string>(DEFAULT_CUSTOM_DOMAIN);
  const [selectedDomain, setSelectedDomain] = useState<string>(DEFAULT_CUSTOM_DOMAIN);
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  const [usernameMode, setUsernameMode] = useState<UsernameMode>('RANDOM');
  const [inboxMode, setInboxMode] = useState<MailboxVisibility>('PRIVATE');
  const [prefix, setPrefix] = useState('');
  const [note, setNote] = useState('');

  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [notConfiguredMsg, setNotConfiguredMsg] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);

  const [activeMailbox, setActiveMailbox] = useState<CustomMailbox | null>(null);
  const [recentMailboxes, setRecentMailboxes] = useState<CustomMailbox[]>([]);
  const [messages, setMessages] = useState<CustomDomainMessage[]>([]);
  const [selectedMsg, setSelectedMsg] = useState<CustomDomainMessage | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify('success', 'Copied', `${label} copied to clipboard.`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      onNotify('error', 'Copy failed', 'Please copy manually.');
    }
  };

  const loadDomainMeta = useCallback(async () => {
    if (!currentUser) return;
    setIsLoadingMeta(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) return;
      const res = await listCustomMailboxes(idToken);
      const primary = res.domain || DEFAULT_CUSTOM_DOMAIN;
      const list = Array.isArray(res.domains) && res.domains.length > 0
        ? res.domains
        : [primary];
      setPrimaryDomain(primary);
      setDomains(list);
      setSelectedDomain((prev) => (prev && list.includes(prev) ? prev : list.length > 1 ? list[1] : list[0]));
      if (res.planTier) setServerPlanTier(res.planTier);
      setDailyLimit(typeof res.dailyMailboxLimit === 'number' ? res.dailyMailboxLimit : null);
      setNotConfiguredMsg(null);
      if (res.mailboxes.length > 0) {
        setRecentMailboxes(res.mailboxes.slice(0, 6));
      }
    } catch (err) {
      if (err instanceof CustomMailNotConfiguredError) {
        setNotConfiguredMsg(err.message);
      }
    } finally {
      setIsLoadingMeta(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadDomainMeta();
  }, [loadDomainMeta]);

  const loadMessages = useCallback(
    async (address: string, silent = false) => {
      if (!silent) setIsLoadingMessages(true);
      try {
        const idToken = await getFirebaseIdToken();
        if (!idToken) return;
        const list = await fetchCustomInboxMessages(idToken, address);
        setMessages((prev) => {
          if (!silent) return list;
          if (list.length === 0 && prev.length > 0) return prev;
          const byId = new Map<string, CustomDomainMessage>();
          for (const item of prev) byId.set(item.id, item);
          for (const item of list) byId.set(item.id, item);
          const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
          return Array.from(byId.values())
            .filter((m) => {
              const ts = Date.parse(m.receivedAt);
              return !Number.isFinite(ts) || ts >= cutoff;
            })
            .sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0));
        });
        setSelectedMsg((prev) => {
          if (prev && list.some((m) => m.id === prev.id)) return prev;
          if (silent && prev) return prev;
          return list[0] || null;
        });
      } catch (err) {
        if (!silent) {
          onNotify(
            'error',
            'Unable to load OTP inbox',
            err instanceof Error ? err.message : 'Please try again.'
          );
        }
      } finally {
        if (!silent) setIsLoadingMessages(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (!activeMailbox || !isPaid || notConfiguredMsg) {
      setMessages([]);
      setSelectedMsg(null);
      return;
    }
    loadMessages(activeMailbox.address, false);
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      loadMessages(activeMailbox.address, true);
    }, 15000);
    return () => window.clearInterval(id);
  }, [activeMailbox, isPaid, notConfiguredMsg, autoRefresh, loadMessages]);

  const handleGenerate = async () => {
    if (!isPaid) {
      onNotify(
        'info',
        'Paid Feature',
        'Upgrade to Pro or Business to unlock Premium Multi-Domain OTP addresses.'
      );
      onNavigateBilling?.();
      return;
    }
    setIsGenerating(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        throw new Error('Please sign in again to generate a premium address.');
      }
      const res = await createOrAssignCustomMailbox(idToken, {
        prefix: prefix.trim(),
        domain: selectedDomain,
        usernameType: usernameMode,
        note: note.trim(),
        visibility: inboxMode,
      });
      setActiveMailbox(res.mailbox);
      setRecentMailboxes((prev) => [
        res.mailbox,
        ...prev.filter((m) => m.address !== res.mailbox.address),
      ].slice(0, 6));
      if (usernameMode === 'RANDOM') {
        setPrefix('');
      }
      setNote('');
      onNotify(
        res.reused ? 'info' : 'success',
        res.reused ? 'Existing Address Opened' : 'Premium Address Generated',
        res.mailbox.address
      );
    } catch (err) {
      if (err instanceof CustomMailPlanLimitError) {
        onNotify('info', 'Upgrade Required', err.message);
        onNavigateBilling?.();
        return;
      }
      onNotify(
        'error',
        'Generation failed',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const activeOtpCodes = selectedMsg
    ? extractOtpCodes(`${selectedMsg.subject}\n${selectedMsg.text}`)
    : [];

  return (
    <section className="rounded-xl border border-blue-200 bg-white overflow-hidden">
      <div className="border-b border-blue-100 bg-blue-50/60 px-5 py-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Premium Multi-Domain Email &amp; OTP Generator
            </h2>
            <span className="rounded border border-blue-200 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-800">
              Paid Plan
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Generate real, private custom-domain addresses routed through your own Cloudflare Worker + D1. Receive OTP codes directly below with zero ban risk.
          </p>
        </div>

        <button
          type="button"
          onClick={loadDomainMeta}
          disabled={isLoadingMeta}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoadingMeta ? 'animate-spin' : ''}`} />
          Sync Domains
        </button>
      </div>

      <div className="p-5 space-y-5">
        {notConfiguredMsg ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
            <p className="font-semibold text-amber-950">Custom-domain Worker setup pending</p>
            <p className="mt-1">{notConfiguredMsg}</p>
            {isAdmin && (
              <p className="mt-1 text-amber-800">
                Open <strong>Custom Domain</strong> from the admin sidebar to verify your Cloudflare Worker &amp; multi-domain list.
              </p>
            )}
          </div>
        ) : (
          <>
            {!isPaid && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-950">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Available on Pro &amp; Business plans</p>
                    <p className="mt-0.5 text-amber-900">
                      Upgrade to generate unlimited real custom-domain addresses, sequential numbering, and private locked OTP inboxes.
                    </p>
                  </div>
                </div>
                {onNavigateBilling && (
                  <button
                    type="button"
                    onClick={onNavigateBilling}
                    className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                  >
                    Upgrade to Unlock
                  </button>
                )}
              </div>
            )}

            {/* Preview / Live Config */}
            <div className={`space-y-4 ${!isPaid ? 'opacity-65' : ''}`}>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Username Type */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-800">Username Type</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!isPaid}
                      onClick={() => setUsernameMode('RANDOM')}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed ${
                        usernameMode === 'RANDOM'
                          ? 'border-blue-600 bg-blue-50/60 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-semibold">Random</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Unique address</p>
                    </button>
                    <button
                      type="button"
                      disabled={!isPaid}
                      onClick={() => setUsernameMode('SEQUENTIAL')}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed ${
                        usernameMode === 'SEQUENTIAL'
                          ? 'border-blue-600 bg-blue-50/60 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-xs font-semibold">Sequential</p>
                      <p className="mt-0.5 text-[11px] text-amber-700 font-medium">
                        Auto 01, 02, 03...
                      </p>
                    </button>
                  </div>
                </div>

                {/* Inbox Mode */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-800">Inbox Mode</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={!isPaid}
                      onClick={() => setInboxMode('PRIVATE')}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed ${
                        inboxMode === 'PRIVATE'
                          ? 'border-blue-600 bg-blue-50/60 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="flex items-center gap-1.5 text-xs font-semibold">
                        <ShieldCheck className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                        Private Locked
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Only you &amp; admin</p>
                    </button>
                    <button
                      type="button"
                      disabled={!isPaid}
                      onClick={() => setInboxMode('SHARED')}
                      className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed ${
                        inboxMode === 'SHARED'
                          ? 'border-blue-600 bg-blue-50/60 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="flex items-center gap-1.5 text-xs font-semibold">
                        <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        Shared Team
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Team workspace</p>
                    </button>
                  </div>
                </div>
              </div>

              {/* Domain + Prefix + Note + Generate */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    {usernameMode === 'SEQUENTIAL' ? 'Base Prefix' : 'Optional Prefix'}
                  </label>
                  <input
                    type="text"
                    disabled={!isPaid}
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && isPaid && !isGenerating) handleGenerate();
                    }}
                    placeholder={usernameMode === 'SEQUENTIAL' ? 'e.g. offer' : 'e.g. client'}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                  />
                </div>

                <div className="md:col-span-4">
                  <label className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <Globe className="h-3 w-3 text-slate-400" aria-hidden="true" />
                    Domain Pool ({domains.length})
                  </label>
                  <select
                    disabled={!isPaid || domains.length === 0}
                    value={selectedDomain}
                    onChange={(e) => setSelectedDomain(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                  >
                    {domains.map((d) => (
                      <option key={d} value={d}>
                        @{d}{domains.length > 1 ? (d === primaryDomain ? ' (Brand)' : ' (OTP Pool)') : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Optional Note
                  </label>
                  <input
                    type="text"
                    disabled={!isPaid}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. Signup OTP"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                  />
                </div>

                <div className="flex items-end md:col-span-2">
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={handleGenerate}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    {isGenerating ? 'Creating...' : isPaid ? 'Generate' : 'Unlock'}
                  </button>
                </div>
              </div>

              {isAdmin && domains.length === 1 && (
                <p className="text-[11px] text-slate-500">
                  Admin tip: Keep <span className="font-mono">@{primaryDomain}</span> clean for your brand &amp; support, and add 2–3 extra domains in Vercel (<span className="font-mono">CUSTOM_INBOX_DOMAINS={primaryDomain},domain2.com</span>) for OTP workflows.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600">
                <span>
                  <strong className="text-slate-800">Safety Notice:</strong> Receive-only QA/testing &amp; team OTP inbox. Never use these addresses for banking, payments, crypto, or critical personal accounts. Messages remain available for 7 days before auto-deletion, and workspace admins retain technical oversight for abuse prevention.
                </span>
                {isPaid ? (
                  <span className="shrink-0 font-mono font-semibold text-emerald-700">
                    Unlimited
                  </span>
                ) : dailyLimit !== null ? (
                  <span className="shrink-0 font-mono font-semibold text-slate-700">
                    Limit: {dailyLimit}/24h
                  </span>
                ) : null}
              </div>
            </div>

            {/* Active Generated Address + Quick Recent Switcher */}
            {isPaid && (activeMailbox || recentMailboxes.length > 0) && (
              <div className="space-y-4 border-t border-slate-100 pt-4">
                {recentMailboxes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-medium text-slate-500">Recent:</span>
                    {recentMailboxes.map((mb) => {
                      const active = activeMailbox?.address === mb.address;
                      return (
                        <button
                          key={mb.address}
                          type="button"
                          onClick={() => setActiveMailbox(mb)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                            active
                              ? 'border-blue-600 bg-blue-50 font-semibold text-blue-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {mb.visibility === 'PRIVATE' && (
                            <Lock className="h-2.5 w-2.5 text-amber-600" aria-hidden="true" />
                          )}
                          {mb.address}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeMailbox && (
                  <div className="space-y-4">
                    <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-blue-800">
                          Active Premium Address
                          {activeMailbox.visibility === 'PRIVATE' ? ' · Private Locked' : ' · Shared Team'}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-sm font-bold text-slate-900">
                          {activeMailbox.address}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyText(activeMailbox.address, 'prem-addr', 'Email address')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                        >
                          {copiedKey === 'prem-addr' ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Copy Email
                        </button>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={autoRefresh}
                            onChange={(e) => setAutoRefresh(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                          />
                          Auto 15s
                        </label>
                        <button
                          type="button"
                          onClick={() => loadMessages(activeMailbox.address, false)}
                          disabled={isLoadingMessages}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isLoadingMessages ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      </div>
                    </div>

                    {/* Inline OTP Inbox */}
                    <div className="rounded-lg border border-slate-200 overflow-hidden">
                      <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2.5">
                        <Inbox className="h-4 w-4 text-slate-500" aria-hidden="true" />
                        <span className="text-xs font-semibold text-slate-900">
                          OTP Inbox ({messages.length})
                        </span>
                      </div>

                      {messages.length === 0 ? (
                        <div className="px-5 py-8 text-center">
                          <p className="text-xs font-medium text-slate-700">Waiting for emails...</p>
                          <p className="mt-1 text-[11px] text-slate-500">
                            Send an OTP to <span className="font-mono">{activeMailbox.address}</span> and it will appear here automatically.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-12 md:divide-x md:divide-y-0">
                          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 md:col-span-5">
                            {messages.map((msg) => {
                              const active = selectedMsg?.id === msg.id;
                              const otpPreview = extractOtpCodes(`${msg.subject} ${msg.text}`);
                              return (
                                <button
                                  key={msg.id}
                                  type="button"
                                  onClick={() => setSelectedMsg(msg)}
                                  className={`w-full px-4 py-3 text-left transition-colors ${
                                    active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <p className="truncate text-xs font-semibold text-slate-900">
                                    {msg.subject || '(No Subject)'}
                                  </p>
                                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                                    {msg.from || 'Unknown sender'}
                                  </p>
                                  <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                                    {formatDateTime(msg.receivedAt)}
                                  </p>
                                  {otpPreview.length > 0 && (
                                    <span className="mt-1 inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                                      OTP: {otpPreview[0]}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          <div className="p-4 md:col-span-7">
                            {!selectedMsg ? (
                              <p className="text-xs text-slate-500">Select an email to read.</p>
                            ) : (
                              <div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                  {selectedMsg.subject || '(No Subject)'}
                                </h3>
                                <p className="mt-1 font-mono text-[11px] text-slate-500">
                                  From: {selectedMsg.from} · {formatDateTime(selectedMsg.receivedAt)}
                                </p>
                                {activeOtpCodes.length > 0 && (
                                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                                    <KeyRound className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                                    <span className="text-xs font-medium text-emerald-900">
                                      Detected OTP:
                                    </span>
                                    {activeOtpCodes.map((code) => (
                                      <button
                                        key={code}
                                        type="button"
                                        onClick={() => copyText(code, `prem-otp-${code}`, 'OTP code')}
                                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 font-mono text-xs font-bold text-white hover:bg-emerald-800"
                                      >
                                        {code}
                                        {copiedKey === `prem-otp-${code}` ? (
                                          <Check className="h-3 w-3" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <pre className="mt-3 max-h-56 overflow-y-auto whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-700">
                                  {selectedMsg.text}
                                </pre>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
