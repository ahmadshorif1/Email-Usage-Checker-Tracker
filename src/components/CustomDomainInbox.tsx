import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Inbox,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { PlanTier, SheetUser } from '../types';
import { getFirebaseIdToken } from '../lib/googleAuth';
import {
  CustomDomainMessage,
  CustomMailbox,
  CustomMailNotConfiguredError,
  CustomMailPlanLimitError,
  DEFAULT_CUSTOM_DOMAIN,
  createOrAssignCustomMailbox,
  deleteCustomMailbox,
  extractOtpCodes,
  fetchCustomInboxMessages,
  listCustomMailboxes,
  setCustomMailboxFavorite,
} from '../lib/tempMail';
import { formatDateTime, normalizeEmail } from '../lib/validation';

interface CustomDomainInboxProps {
  currentUser: SheetUser;
  planTier?: PlanTier;
  onNavigateBilling?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

type ListFilter = 'mine' | 'team' | 'favorites';

export const CustomDomainInbox: React.FC<CustomDomainInboxProps> = ({
  currentUser,
  planTier,
  onNavigateBilling,
  onNotify,
}) => {
  const [domain, setDomain] = useState(DEFAULT_CUSTOM_DOMAIN);
  const [mailboxes, setMailboxes] = useState<CustomMailbox[]>([]);
  const [serverPlanTier, setServerPlanTier] = useState<PlanTier | null>(null);
  const [freeLimit, setFreeLimit] = useState<number>(5);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [notConfiguredMsg, setNotConfiguredMsg] = useState<string | null>(null);

  const [prefix, setPrefix] = useState('');
  const [note, setNote] = useState('');
  const [makePrivate, setMakePrivate] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const [filterTab, setFilterTab] = useState<ListFilter>('mine');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const [pendingDeleteAddress, setPendingDeleteAddress] = useState<string | null>(null);

  const [messages, setMessages] = useState<CustomDomainMessage[]>([]);
  const [selectedMsg, setSelectedMsg] = useState<CustomDomainMessage | null>(null);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const myEmail = normalizeEmail(currentUser.googleEmail);
  const isAdmin = currentUser.role === 'ADMIN';
  const isPro = isAdmin || (serverPlanTier || planTier) === 'PRO';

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

  const loadMailboxes = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoadingList(true);
      try {
        const idToken = await getFirebaseIdToken();
        if (!idToken) {
          throw new Error('Your Google login session needs to be refreshed.');
        }
        const data = await listCustomMailboxes(idToken);
        setDomain(data.domain || DEFAULT_CUSTOM_DOMAIN);
        setMailboxes(data.mailboxes);
        if (data.planTier) setServerPlanTier(data.planTier);
        if (data.freeMailboxLimit) setFreeLimit(data.freeMailboxLimit);
        setNotConfiguredMsg(null);
        setSelectedAddress((prev) => {
          if (prev && data.mailboxes.some((m) => m.address === prev)) return prev;
          return data.mailboxes[0]?.address || null;
        });
      } catch (err) {
        if (err instanceof CustomMailNotConfiguredError) {
          setNotConfiguredMsg(err.message);
          return;
        }
        if (!silent) {
          onNotify(
            'error',
            'Unable to load addresses',
            err instanceof Error ? err.message : 'Please try again.'
          );
        }
      } finally {
        if (!silent) setIsLoadingList(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    loadMailboxes(false);
  }, [loadMailboxes]);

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
            'Unable to load inbox',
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
    if (!selectedAddress || notConfiguredMsg) {
      setMessages([]);
      setSelectedMsg(null);
      return;
    }
    loadMessages(selectedAddress, false);
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      loadMessages(selectedAddress, true);
    }, 20000);
    return () => window.clearInterval(id);
  }, [selectedAddress, autoRefresh, notConfiguredMsg, loadMessages]);

  const handleCreateOrOpen = async (useRandom = false) => {
    setIsCreating(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        throw new Error('Please sign in again to create an address.');
      }
      const res = await createOrAssignCustomMailbox(idToken, {
        prefix: useRandom ? '' : prefix.trim(),
        note: useRandom ? '' : note.trim(),
        visibility: isPro && makePrivate ? 'PRIVATE' : 'SHARED',
      });
      setPrefix('');
      setNote('');
      setMakePrivate(false);
      setMailboxes((prev) => {
        const rest = prev.filter((m) => m.address !== res.mailbox.address);
        return [res.mailbox, ...rest];
      });
      setSelectedAddress(res.mailbox.address);
      setFilterTab('mine');
      onNotify(
        res.reused ? 'info' : 'success',
        res.reused ? 'Saved to Favorites for Reuse' : 'Email Address Ready',
        res.mailbox.address
      );
    } catch (err) {
      if (err instanceof CustomMailPlanLimitError) {
        onNotify('info', 'Free Plan Limit Reached', err.message);
        onNavigateBilling?.();
        return;
      }
      onNotify(
        'error',
        'Could not create address',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleFavorite = async (mb: CustomMailbox) => {
    const nextFav = !mb.isFavorite;
    setMailboxes((prev) =>
      prev.map((item) =>
        item.address === mb.address ? { ...item, isFavorite: nextFav } : item
      )
    );
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      await setCustomMailboxFavorite(idToken, mb.address, nextFav);
      onNotify(
        'info',
        nextFav ? 'Saved to Favorites' : 'Removed from Favorites',
        mb.address
      );
    } catch (err) {
      setMailboxes((prev) =>
        prev.map((item) =>
          item.address === mb.address ? { ...item, isFavorite: !nextFav } : item
        )
      );
      onNotify('error', 'Update failed', err instanceof Error ? err.message : 'Try again.');
    }
  };

  const handleDelete = async (address: string) => {
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      await deleteCustomMailbox(idToken, address);
      setPendingDeleteAddress(null);
      setMailboxes((prev) => {
        const next = prev.filter((m) => m.address !== address);
        if (selectedAddress === address) {
          setSelectedAddress(next[0]?.address || null);
        }
        return next;
      });
      onNotify('info', 'Address removed', address);
    } catch (err) {
      onNotify('error', 'Delete failed', err instanceof Error ? err.message : 'Try again.');
    }
  };

  const counts = useMemo(() => {
    let mine = 0;
    let owned = 0;
    let team = 0;
    let fav = 0;
    for (const m of mailboxes) {
      if (m.ownerEmail === myEmail) owned += 1;
      if (m.ownerEmail === myEmail || m.isFavorite) mine += 1;
      if (m.visibility === 'SHARED') team += 1;
      if (m.isFavorite) fav += 1;
    }
    return { mine, owned, team, fav };
  }, [mailboxes, myEmail]);

  const filteredMailboxes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mailboxes.filter((m) => {
      if (filterTab === 'mine' && m.ownerEmail !== myEmail && !m.isFavorite) return false;
      if (filterTab === 'team' && m.visibility !== 'SHARED') return false;
      if (filterTab === 'favorites' && !m.isFavorite) return false;
      if (!q) return true;
      return (
        m.address.toLowerCase().includes(q) ||
        m.ownerEmail.toLowerCase().includes(q) ||
        (m.note || '').toLowerCase().includes(q)
      );
    });
  }, [mailboxes, filterTab, myEmail, searchQuery]);

  const activeMailbox = useMemo(
    () => mailboxes.find((m) => m.address === selectedAddress) || null,
    [mailboxes, selectedAddress]
  );

  const activeOtpCodes = selectedMsg
    ? extractOtpCodes(`${selectedMsg.subject}\n${selectedMsg.text}`)
    : [];

  if (notConfiguredMsg) {
    return (
      <section className="rounded-xl border border-amber-200 bg-amber-50 p-6 space-y-2">
        <h2 className="text-sm font-semibold text-amber-950">
          @{domain} Team Inbox Setup Pending
        </h2>
        <p className="text-xs leading-relaxed text-amber-900">{notConfiguredMsg}</p>
        <p className="text-xs text-amber-800">
          In the meantime, you can use <strong>Temp Mail</strong> from the sidebar. Administrators can finish connecting the server settings inside <strong>Custom Domain</strong> in the sidebar.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Create / Reuse Address Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Real @{domain} Email Addresses (No Passwords)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Create unlimited @{domain} addresses or reopen shared team addresses across platforms. Save favorites with the star icon for instant reuse—no passwords required.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadMailboxes(false)}
            disabled={isLoadingList}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
            Refresh List
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="flex lg:col-span-5">
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isCreating) handleCreateOrOpen(false);
              }}
              placeholder="name (e.g. offer01)"
              className="min-w-0 flex-1 rounded-l-lg border border-r-0 border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            <span className="inline-flex items-center rounded-r-lg border border-slate-300 bg-slate-100 px-3 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
              @{domain}
            </span>
          </div>
          <div className="lg:col-span-3">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (e.g. Facebook)"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex gap-2 lg:col-span-4">
            <button
              type="button"
              disabled={isCreating}
              onClick={() => handleCreateOrOpen(false)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {isCreating ? 'Creating...' : prefix.trim() ? 'Create / Open' : 'Create Random'}
            </button>
            <button
              type="button"
              disabled={isCreating}
              onClick={() => handleCreateOrOpen(true)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              Random
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          {isPro ? (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={makePrivate}
                onChange={(e) => setMakePrivate(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
              />
              <Lock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Make new address Private (only you &amp; admins can view)
            </label>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                Free Plan: {counts.owned}/{freeLimit} owned @{domain} addresses
              </span>
              <span className="text-slate-400">·</span>
              <span>Need unlimited or private mailboxes?</span>
            </div>
          )}

          {!isPro && onNavigateBilling && (
            <button
              type="button"
              onClick={onNavigateBilling}
              className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
            >
              Upgrade to Pro
            </button>
          )}
        </div>
      </section>

      {/* Mailboxes + Inbox Split View */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Saved & Shared Addresses */}
        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-5 flex flex-col overflow-hidden">
          <div className="border-b border-slate-100 p-3.5 space-y-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {[
                { id: 'mine', label: `My & Saved (${counts.mine})` },
                { id: 'team', label: `Team (${counts.team})` },
                { id: 'favorites', label: `Favorites (${counts.fav})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilterTab(t.id as ListFilter)}
                  className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    filterTab === t.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search address, creator, or note..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-100">
            {isLoadingList && mailboxes.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                Loading @{domain} addresses...
              </div>
            ) : filteredMailboxes.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">No addresses here yet</p>
                <p className="mt-1 text-xs text-slate-500">
                  {filterTab === 'favorites'
                    ? 'Star any address to keep it saved for quick reuse.'
                    : 'Create your first @' + domain + ' address above.'}
                </p>
              </div>
            ) : (
              filteredMailboxes.map((mb) => {
                const selected = selectedAddress === mb.address;
                const canDelete = isAdmin || mb.ownerEmail === myEmail;
                const isConfirming = pendingDeleteAddress === mb.address;
                const isAssignedToMe = mb.ownerEmail === myEmail && mb.assignedBy !== myEmail;
                return (
                  <div
                    key={mb.address}
                    className={`px-4 py-3 transition-colors ${
                      selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedAddress(mb.address)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-semibold text-slate-900">
                            {mb.address}
                          </span>
                          {mb.visibility === 'PRIVATE' && (
                            <span
                              title="Private assigned mailbox"
                              className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                            >
                              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                              Private
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {isAssignedToMe
                            ? 'Assigned to you by Admin'
                            : mb.ownerEmail === myEmail
                              ? 'Created by you'
                              : `By ${mb.ownerEmail}`}
                          {mb.note ? ` · ${mb.note}` : ''}
                        </p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => copyText(mb.address, `copy-${mb.address}`, 'Email address')}
                          aria-label={`Copy ${mb.address}`}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          {copiedKey === `copy-${mb.address}` ? (
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleFavorite(mb)}
                          aria-label={mb.isFavorite ? 'Remove favorite' : 'Save to favorites'}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-amber-500"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              mb.isFavorite ? 'fill-amber-400 text-amber-500' : ''
                            }`}
                          />
                        </button>
                        {canDelete && !isConfirming && (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteAddress(mb.address)}
                            aria-label={`Delete ${mb.address}`}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isConfirming && (
                      <div className="mt-2 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                        <span className="text-[11px] text-slate-600">Remove address?</span>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteAddress(null)}
                          className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(mb.address)}
                          className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Active Mailbox OTP Inbox */}
        <div className="rounded-xl border border-slate-200 bg-white lg:col-span-7 flex flex-col overflow-hidden">
          {!activeMailbox ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
              <Inbox className="h-7 w-7 text-slate-300" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-slate-700">
                Select or create an @{domain} address
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Incoming emails and extracted OTP verification codes will appear right here.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
                <div className="min-w-0">
                  <p className="truncate font-mono text-sm font-bold text-slate-900">
                    {activeMailbox.address}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {messages.length} message{messages.length === 1 ? '' : 's'}
                    {activeMailbox.note ? ` · ${activeMailbox.note}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyText(activeMailbox.address, 'active-addr', 'Email address')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                  >
                    {copiedKey === 'active-addr' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={autoRefresh}
                      onChange={(e) => setAutoRefresh(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    Auto 20s
                  </label>
                  <button
                    type="button"
                    onClick={() => loadMessages(activeMailbox.address, false)}
                    disabled={isLoadingMessages}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isLoadingMessages ? 'animate-spin' : ''}`}
                    />
                    Refresh
                  </button>
                </div>
              </div>

              {messages.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <p className="text-sm font-medium text-slate-700">Waiting for emails...</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Use <span className="font-mono">{activeMailbox.address}</span> on any site to receive OTP codes here automatically.
                  </p>
                </div>
              ) : (
                <div className="grid flex-1 grid-cols-1 divide-y divide-slate-100 md:grid-cols-12 md:divide-x md:divide-y-0">
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 md:col-span-5">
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
                            <span className="mt-1.5 inline-block rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800">
                              OTP: {otpPreview[0]}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="p-5 md:col-span-7">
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
                          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                            <KeyRound className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                            <span className="text-xs font-medium text-emerald-900">
                              Detected OTP:
                            </span>
                            {activeOtpCodes.map((code) => (
                              <button
                                key={code}
                                type="button"
                                onClick={() => copyText(code, `otp-${code}`, 'OTP code')}
                                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 font-mono text-xs font-bold text-white hover:bg-emerald-800"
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

                        <pre className="mt-4 max-h-[300px] overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-700">
                          {selectedMsg.text}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};
