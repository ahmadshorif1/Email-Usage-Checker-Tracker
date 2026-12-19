import React, { useMemo, useState } from 'react';
import { History, Plus, Search, X } from 'lucide-react';
import { DatabaseSnapshot, SheetUser, UserRole, UserStatus } from '../types';
import { formatDateTime, validateEmail } from '../lib/validation';

interface UsersViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  onAddUser: (email: string, displayName: string, role: UserRole, status: UserStatus) => void;
  onUpdateUser: (user: SheetUser, role: UserRole, status: UserStatus) => void;
}

export const UsersView: React.FC<UsersViewProps> = ({
  snapshot,
  onAddUser,
  onUpdateUser,
}) => {
  const [search, setSearch] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('USER');
  const [status, setStatus] = useState<UserStatus>('ACTIVE');
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedActivityUser, setSelectedActivityUser] = useState<SheetUser | null>(null);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return snapshot.users;
    return snapshot.users.filter(
      (u) =>
        u.googleEmail.includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [snapshot.users, search]);

  const userActivity = useMemo(() => {
    if (!selectedActivityUser) return [];
    return snapshot.logs
      .filter((l) => l.userEmail.toLowerCase() === selectedActivityUser.googleEmail)
      .slice(0, 25);
  }, [selectedActivityUser, snapshot.logs]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const check = validateEmail(email);
    if (!check.valid) {
      setFormError(check.error || 'Enter a valid Google email address.');
      return;
    }
    if (snapshot.users.some((u) => u.googleEmail === check.normalized)) {
      setFormError(`${check.normalized} is already registered.`);
      return;
    }
    onAddUser(check.normalized, displayName.trim(), role, status);
    setEmail('');
    setDisplayName('');
    setRole('USER');
    setStatus('ACTIVE');
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Add Authorized Google User</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Only users listed as ACTIVE in the Users worksheet can access the application. Remember to share the Google Spreadsheet with the new user as well.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label htmlFor="new-user-email" className="block text-xs font-medium text-slate-700">
              Google Email <span className="text-red-700">*</span>
            </label>
            <input
              id="new-user-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setFormError(null);
              }}
              placeholder="teammate@gmail.com"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label htmlFor="new-user-name" className="block text-xs font-medium text-slate-700">
              Display Name
            </label>
            <input
              id="new-user-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Full name"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="new-user-role" className="block text-xs font-medium text-slate-700">
              Role
            </label>
            <select
              id="new-user-role"
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="USER">USER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
          </div>
          <div className="md:col-span-1">
            <label htmlFor="new-user-status" className="block text-xs font-medium text-slate-700">
              Status
            </label>
            <select
              id="new-user-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as UserStatus)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="PENDING">PENDING</option>
              <option value="INACTIVE">INACTIVE</option>
            </select>
          </div>
          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add User
            </button>
          </div>
        </form>
        {formError && <p className="mt-2 text-xs font-medium text-red-700">{formError}</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search users..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {filteredUsers.length} authorized account{filteredUsers.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-5 py-3">User</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Last Login</th>
                <th className="px-4 py-3">Added By</th>
                <th className="px-5 py-3 text-right">Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredUsers.map((u) => (
                <tr key={u.userId} className="transition-colors hover:bg-slate-50">
                  <td className="px-5 py-3">
                    <p className="font-semibold text-slate-900">{u.displayName || '—'}</p>
                    <p className="font-mono text-xs text-slate-500">{u.googleEmail}</p>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Role for ${u.googleEmail}`}
                      value={u.role}
                      onChange={(e) => onUpdateUser(u, e.target.value as UserRole, u.status)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    >
                      <option value="ADMIN">ADMIN</option>
                      <option value="USER">USER</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Status for ${u.googleEmail}`}
                      value={u.status}
                      onChange={(e) => onUpdateUser(u, u.role, e.target.value as UserStatus)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="INACTIVE">INACTIVE</option>
                      <option value="PENDING">PENDING</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {formatDateTime(u.lastLogin)}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{u.addedBy || '—'}</td>
                  <td className="px-5 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedActivityUser(u)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      Logs
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selectedActivityUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Activity for {selectedActivityUser.displayName}
                </h3>
                <p className="font-mono text-xs text-slate-500">
                  {selectedActivityUser.googleEmail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedActivityUser(null)}
                aria-label="Close activity modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {userActivity.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No activity logged for this user yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {userActivity.map((log) => (
                    <li key={log.logId} className="py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {log.action.replace(/_/g, ' ')} · {log.result}
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {formatDateTime(log.timestamp)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-600">
                        {log.email ? `${log.email} · ` : ''}
                        {log.sectorName ? `${log.sectorName} · ` : ''}
                        {log.details}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
