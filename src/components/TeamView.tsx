import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { SheetUser, TeamStatus } from '../types';
import {
  apiAddTeamMember,
  apiGetTeamStatus,
  apiRemoveTeamMember,
} from '../lib/agencyClient';
import { formatDateTime, validateEmail } from '../lib/validation';

interface TeamViewProps {
  currentUser: SheetUser;
  workspaceUsers: SheetUser[];
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onNavigateBilling: () => void;
}

export const TeamView: React.FC<TeamViewProps> = ({
  currentUser,
  workspaceUsers,
  onNotify,
  onNavigateBilling,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const [team, setTeam] = useState<TeamStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [memberEmail, setMemberEmail] = useState('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  const loadTeam = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setLoadError(null);
    try {
      const next = await apiGetTeamStatus();
      setTeam(next);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load team members.');
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTeam(false);
  }, [loadTeam]);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateEmail(memberEmail);
    if (!check.valid) {
      onNotify('error', 'Invalid Email', check.error || 'Enter a valid Gmail address.');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiAddTeamMember({
        memberEmail: check.normalized,
        note: note.trim() || undefined,
      });
      onNotify('success', 'Team Member Added', res.message);
      setMemberEmail('');
      setNote('');
      await loadTeam(true);
    } catch (err) {
      onNotify('error', 'Could Not Add Member', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemove = async (targetEmail: string, ownerEmail?: string) => {
    const key = `${ownerEmail || ''}:${targetEmail}`;
    setRemovingKey(key);
    try {
      const res = await apiRemoveTeamMember({ memberEmail: targetEmail, ownerEmail });
      onNotify('success', 'Member Removed', res.message);
      await loadTeam(true);
    } catch (err) {
      onNotify('error', 'Remove Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setRemovingKey(null);
    }
  };

  const hasAccess = isAdmin || Boolean(team?.hasBusinessAccess);
  const canManage = isAdmin || Boolean(team?.isOwner);

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin text-blue-700" />
        <p className="mt-2 text-xs text-slate-500">Loading team workspace...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
        <p className="text-sm font-medium text-amber-900">{loadError}</p>
        <button
          type="button"
          onClick={() => loadTeam(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </section>
    );
  }

  if (!hasAccess) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8 space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Business / Agency Feature</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Upgrade to <strong>Business / Agency</strong> to invite your team members by Gmail and share Pro features
              (unlimited <code>@newmail.store</code> mailboxes, private locked inboxes, CSV exports, and Priority Support)
              under one subscription.
            </p>
          </div>
        </div>

        <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs text-slate-700">
          <li className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" />
            <span>Up to <strong>5 team seats</strong> (Business Monthly)</span>
          </li>
          <li className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" />
            <span>Up to <strong>10 team seats</strong> (Business Yearly)</span>
          </li>
          <li className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" />
            <span>Automatic Pro &amp; private mailbox inheritance</span>
          </li>
          <li className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-700" />
            <span>Team usage summary report &amp; CSV export</span>
          </li>
        </ul>

        <button
          type="button"
          onClick={onNavigateBilling}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
        >
          View Business / Agency Plans
        </button>
      </section>
    );
  }

  const members = team?.members ?? [];
  const seatLimit = team?.seatLimit ?? 5;
  const seatsUsed = team?.seatsUsed ?? members.length;

  return (
    <div className="space-y-6">
      {/* Summary Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="h-4 w-4 text-blue-700" />
            <h2 className="text-base font-bold text-slate-900">
              {isAdmin ? 'All Team Seats (Admin View)' : 'My Team Workspace'}
            </h2>
            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
              {team?.planId || 'BUSINESS'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {team?.isTeamMember
              ? `You are using an active team seat provided by ${team.ownerEmail}.`
              : isAdmin
                ? 'Manage all Business/Agency team seat assignments across the platform.'
                : `Invited team members automatically inherit Pro access, private mailboxes, and Priority Support.`}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {!isAdmin && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-right">
              <p className="text-[11px] font-medium text-slate-500">Seats Used</p>
              <p className="text-sm font-bold text-slate-900 tabular-nums">
                {seatsUsed} / {seatLimit}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => loadTeam(false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </section>

      {/* Invite Form (Owner / Admin only) */}
      {canManage && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">Add Team Member</h3>
          </div>
          <form onSubmit={handleAddMember} className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-5">
              <label className="mb-1 block text-xs font-medium text-slate-700">Member Gmail</label>
              <input
                type="email"
                list="team-workspace-emails"
                required
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="teammate@gmail.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <datalist id="team-workspace-emails">
                {workspaceUsers.map((u) => (
                  <option key={u.googleEmail} value={u.googleEmail} />
                ))}
              </datalist>
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-slate-700">Role / Note (Optional)</label>
              <input
                type="text"
                maxLength={120}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Verification Team"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="md:col-span-3 flex items-end">
              <button
                type="submit"
                disabled={isSubmitting || (!isAdmin && seatsUsed >= seatLimit)}
                className="w-full rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting ? 'Adding...' : 'Add Member'}
              </button>
            </div>
          </form>
          {!isAdmin && seatsUsed >= seatLimit && (
            <p className="mt-2 text-xs text-amber-700">
              Seat limit reached ({seatLimit}). Remove a member or upgrade to Business Yearly for 10 seats.
            </p>
          )}
        </section>
      )}

      {/* Members Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Active Team Members ({members.length})
          </h3>
        </div>
        {members.length === 0 ? (
          <div className="px-5 py-10 text-center text-xs text-slate-500">
            No team members added yet. Add a member&rsquo;s Gmail above to share your Business access.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                <tr>
                  <th className="px-5 py-3">Member Email</th>
                  {isAdmin && <th className="px-4 py-3">Team Owner</th>}
                  <th className="px-4 py-3">Note</th>
                  <th className="px-4 py-3">Added</th>
                  {canManage && <th className="px-5 py-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => {
                  const key = `${m.ownerEmail}:${m.memberEmail}`;
                  return (
                    <tr key={m.memberId}>
                      <td className="px-5 py-3 font-mono text-slate-900">{m.memberEmail}</td>
                      {isAdmin && (
                        <td className="px-4 py-3 font-mono text-slate-600">{m.ownerEmail}</td>
                      )}
                      <td className="px-4 py-3 text-slate-600">{m.note || '—'}</td>
                      <td className="px-4 py-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatDateTime(m.addedAt)}
                      </td>
                      {canManage && (
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={removingKey === key}
                            onClick={() => handleRemove(m.memberEmail, m.ownerEmail)}
                            className="inline-flex items-center gap-1 font-medium text-red-700 hover:underline disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {removingKey === key ? 'Removing...' : 'Remove'}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
