import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { SheetUser } from '../types';
import { getFirebaseIdToken } from '../lib/googleAuth';
import {
  CUSTOM_DOMAIN_SQL_STATEMENTS,
  CustomMailbox,
  CustomMailNotConfiguredError,
  DEFAULT_CUSTOM_DOMAIN,
  MailboxVisibility,
  createOrAssignCustomMailbox,
  deleteCustomMailbox,
  listCustomMailboxes,
  updateCustomMailboxAdmin,
} from '../lib/tempMail';
import { normalizeEmail, validateEmail } from '../lib/validation';

interface AdminMailboxManagerProps {
  users: SheetUser[];
  onNotify?: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const AdminMailboxManager: React.FC<AdminMailboxManagerProps> = ({ users, onNotify }) => {
  const [domain, setDomain] = useState(DEFAULT_CUSTOM_DOMAIN);
  const [mailboxes, setMailboxes] = useState<CustomMailbox[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [notConfiguredMsg, setNotConfiguredMsg] = useState<string | null>(null);

  const [prefix, setPrefix] = useState('');
  const [ownerEmail, setOwnerEmail] = useState(() => users[0]?.googleEmail || '');
  const [visibility, setVisibility] = useState<MailboxVisibility>('SHARED');
  const [note, setNote] = useState('');
  const [isAssigning, setIsAssigning] = useState(false);

  const [filterVis, setFilterVis] = useState<'ALL' | MailboxVisibility>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!ownerEmail && users.length > 0) {
      setOwnerEmail(users[0].googleEmail);
    }
  }, [ownerEmail, users]);

  const copySql = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.('success', 'Copied', 'SQL command copied to clipboard.');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onNotify?.('error', 'Copy failed', 'Please copy manually.');
    }
  };

  const loadList = useCallback(async () => {
    setIsLoading(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      const data = await listCustomMailboxes(idToken);
      setDomain(data.domain || DEFAULT_CUSTOM_DOMAIN);
      setMailboxes(data.mailboxes);
      setNotConfiguredMsg(null);
    } catch (err) {
      if (err instanceof CustomMailNotConfiguredError) {
        setNotConfiguredMsg(err.message);
      } else {
        onNotify?.('error', 'Failed to load mailboxes', err instanceof Error ? err.message : 'Try again.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prefix.trim()) {
      onNotify?.('error', 'Address required', 'Enter an email name before @' + domain);
      return;
    }
    const trimmedOwner = ownerEmail.trim();
    if (trimmedOwner) {
      const check = validateEmail(trimmedOwner);
      if (!check.valid) {
        onNotify?.('error', 'Invalid Gmail address', check.error || 'Enter a valid email address.');
        return;
      }
    }
    setIsAssigning(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      const res = await createOrAssignCustomMailbox(idToken, {
        prefix: prefix.trim(),
        ownerEmail: trimmedOwner ? normalizeEmail(trimmedOwner) : undefined,
        visibility,
        note: note.trim(),
      });
      setPrefix('');
      setNote('');
      setMailboxes((prev) => [
        res.mailbox,
        ...prev.filter((m) => m.address !== res.mailbox.address),
      ]);
      onNotify?.(
        'success',
        res.reused ? 'Mailbox Assignment Updated' : 'Mailbox Assigned',
        `${res.mailbox.address} → ${res.mailbox.ownerEmail} (${res.mailbox.visibility})`
      );
    } catch (err) {
      onNotify?.('error', 'Assign failed', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setIsAssigning(false);
    }
  };

  const handleToggleVisibility = async (mb: CustomMailbox) => {
    const nextVis: MailboxVisibility = mb.visibility === 'PRIVATE' ? 'SHARED' : 'PRIVATE';
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      const res = await updateCustomMailboxAdmin(idToken, {
        address: mb.address,
        visibility: nextVis,
      });
      setMailboxes((prev) =>
        prev.map((m) => (m.address === mb.address ? { ...m, ...res.mailbox } : m))
      );
      onNotify?.(
        'info',
        'Visibility Updated',
        `${mb.address} is now ${nextVis === 'PRIVATE' ? 'Private (restricted)' : 'Shared (team can reuse)'}.`
      );
    } catch (err) {
      onNotify?.('error', 'Update failed', err instanceof Error ? err.message : 'Try again.');
    }
  };

  const handleDelete = async (address: string) => {
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) throw new Error('Sign in required.');
      await deleteCustomMailbox(idToken, address);
      setPendingDelete(null);
      setMailboxes((prev) => prev.filter((m) => m.address !== address));
      onNotify?.('info', 'Mailbox deleted', address);
    } catch (err) {
      onNotify?.('error', 'Delete failed', err instanceof Error ? err.message : 'Try again.');
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mailboxes.filter((m) => {
      if (filterVis !== 'ALL' && m.visibility !== filterVis) return false;
      if (!q) return true;
      return (
        m.address.toLowerCase().includes(q) ||
        m.ownerEmail.toLowerCase().includes(q) ||
        (m.note || '').toLowerCase().includes(q)
      );
    });
  }, [mailboxes, filterVis, searchQuery]);

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Team @{domain} Mailbox Assignment
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Assign real @{domain} addresses to specific users. Mark an address <strong>Shared</strong> so teammates can reuse it across platforms, or <strong>Private</strong> so only the assigned user and Admins can view its OTPs. Secrets stay hidden on the server.
            </p>
          </div>
          {!notConfiguredMsg && (
            <button
              type="button"
              onClick={loadList}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>

        {notConfiguredMsg ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900 space-y-2">
            <p className="font-semibold">Server proxy environment variables needed on Vercel:</p>
            <p>{notConfiguredMsg}</p>
            <ul className="list-disc pl-5 font-mono text-[11px] space-y-0.5 text-amber-950">
              <li>CUSTOM_INBOX_WORKER_URL (e.g. https://otp-inbox.yourname.workers.dev)</li>
              <li>CUSTOM_INBOX_API_KEY (same secret saved in Cloudflare Worker)</li>
              <li>CUSTOM_INBOX_ADMIN_EMAILS (your admin Gmail address, comma-separated)</li>
            </ul>
          </div>
        ) : (
          <>
            <form
              onSubmit={handleAssign}
              className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-12"
            >
              <div className="flex md:col-span-4">
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="client01"
                  className="min-w-0 flex-1 rounded-l-lg border border-r-0 border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <span className="inline-flex items-center rounded-r-lg border border-slate-300 bg-slate-100 px-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                  @{domain}
                </span>
              </div>
              <div className="md:col-span-3">
                <input
                  type="email"
                  list="custom-domain-user-emails"
                  aria-label="Assign to Gmail address"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="customer@gmail.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <datalist id="custom-domain-user-emails">
                  {users.map((u) => (
                    <option key={u.userId} value={u.googleEmail}>
                      {u.displayName || u.googleEmail} ({u.role})
                    </option>
                  ))}
                </datalist>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Visibility"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as MailboxVisibility)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="SHARED">Shared</option>
                  <option value="PRIVATE">Private</option>
                </select>
              </div>
              <div className="md:col-span-3 flex gap-2">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Note"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isAssigning}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Assign
                </button>
              </div>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['ALL', 'SHARED', 'PRIVATE'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setFilterVis(v)}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      filterVis === v
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {v === 'ALL' ? `All (${mailboxes.length})` : v === 'SHARED' ? 'Shared' : 'Private'}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search mailboxes..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {filtered.length === 0 ? (
              <p className="rounded-lg border border-slate-100 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
                No mailboxes match your filter yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {filtered.map((mb) => {
                  const confirming = pendingDelete === mb.address;
                  return (
                    <div
                      key={mb.address}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-semibold text-slate-900">
                          {mb.address}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          Owner: {mb.ownerEmail}
                          {mb.note ? ` · ${mb.note}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleVisibility(mb)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                            mb.visibility === 'PRIVATE'
                              ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {mb.visibility === 'PRIVATE' ? (
                            <>
                              <Lock className="h-3 w-3" /> Private
                            </>
                          ) : (
                            <>
                              <Globe className="h-3 w-3" /> Shared
                            </>
                          )}
                        </button>
                        {confirming ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPendingDelete(null)}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(mb.address)}
                              className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                            >
                              Confirm
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDelete(mb.address)}
                            aria-label={`Delete ${mb.address}`}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          One-Time D1 Database Upgrade (2 Commands)
        </h3>
        <p className="text-xs text-slate-500">
          Run each line separately inside Cloudflare <strong>D1 → inbox_db → Console</strong> before deploying Worker v2 below.
        </p>
        <div className="space-y-2.5">
          {CUSTOM_DOMAIN_SQL_STATEMENTS.map((item, idx) => (
            <div
              key={item.label}
              className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-700">
                  {idx + 1}. {item.label}
                </p>
                <p className="mt-1 break-all font-mono text-[11px] text-slate-600">
                  {item.sql}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copySql(item.sql, `sql-${idx}`)}
                className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {copiedKey === `sql-${idx}` ? (
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Copy SQL
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
