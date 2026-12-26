import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  Download,
  Lock,
  RefreshCw,
  Search,
} from 'lucide-react';
import { DatabaseSnapshot, SheetUser, TeamStatus, WorkSessionItem } from '../types';
import { apiGetTeamStatus, apiGetTeamTracking } from '../lib/agencyClient';
import { escapeCsvCell, formatDateTime, normalizeEmail } from '../lib/validation';

interface TeamReportViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onNavigateBilling: () => void;
}

type RangeKey = 'TODAY' | '7D' | '30D' | 'ALL';
type ReportTab = 'summary' | 'hours' | 'activity';

interface DisplayShift {
  id: string;
  userEmail: string;
  userName: string;
  date: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  actionsCount: number;
  source: 'LIVE' | 'LOG_WINDOW';
}

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodayStr(): string {
  return toLocalDateStr(new Date());
}

function getCutoffDateStr(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return toLocalDateStr(d);
}

function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function dateMatchesRange(dateStr: string, range: RangeKey, today: string, cutoff: string): boolean {
  if (range === 'ALL') return true;
  if (range === 'TODAY') return dateStr === today;
  return dateStr >= cutoff;
}

export const TeamReportView: React.FC<TeamReportViewProps> = ({
  snapshot,
  currentUser,
  onNotify,
  onNavigateBilling,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const [team, setTeam] = useState<TeamStatus | null>(null);
  const [sessions, setSessions] = useState<WorkSessionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ReportTab>('summary');
  const [range, setRange] = useState<RangeKey>('30D');
  const [selectedMember, setSelectedMember] = useState<string>('ALL');
  const [selectedAction, setSelectedAction] = useState<string>('ALL');
  const [logSearch, setLogSearch] = useState('');

  const loadTrackingData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [teamRes, trackingRes] = await Promise.all([
        apiGetTeamStatus().catch(() => null),
        apiGetTeamTracking().catch(() => null),
      ]);
      if (teamRes) setTeam(teamRes);
      if (trackingRes) setSessions(trackingRes.sessions || []);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTrackingData();
  }, [loadTrackingData]);

  const hasAccess = isAdmin || Boolean(team?.hasBusinessAccess);

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of snapshot.users) {
      map.set(normalizeEmail(u.googleEmail), u.displayName || u.googleEmail.split('@')[0]);
    }
    return map;
  }, [snapshot.users]);

  const memberEmails = useMemo(() => {
    if (isAdmin) {
      const set = new Set(snapshot.users.map((u) => normalizeEmail(u.googleEmail)));
      for (const s of sessions) set.add(normalizeEmail(s.userEmail));
      return set;
    }
    const set = new Set<string>();
    set.add(normalizeEmail(currentUser.googleEmail));
    if (team?.isOwner) {
      for (const m of team.members || []) {
        set.add(normalizeEmail(m.memberEmail));
      }
    }
    return set;
  }, [isAdmin, snapshot.users, sessions, currentUser.googleEmail, team]);

  const memberOptions = useMemo(
    () =>
      Array.from(memberEmails)
        .map((email) => ({ email, name: memberMap.get(email) || email.split('@')[0] }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [memberEmails, memberMap]
  );

  // Build unified shifts: live tracked Work_Sessions + Activity_Logs fallback windows for days without live pings
  const allShifts = useMemo((): DisplayShift[] => {
    const today = getTodayStr();
    const cutoff = range === '7D' ? getCutoffDateStr(6) : range === '30D' ? getCutoffDateStr(29) : '';
    const liveKeys = new Set<string>();
    const out: DisplayShift[] = [];

    for (const s of sessions) {
      const email = normalizeEmail(s.userEmail);
      if (!isAdmin && !memberEmails.has(email)) continue;
      if (selectedMember !== 'ALL' && email !== selectedMember) continue;
      const shiftDate = s.startAt ? toLocalDateStr(new Date(s.startAt)) : s.date;
      if (!dateMatchesRange(shiftDate, range, today, cutoff)) continue;
      liveKeys.add(`${email}|${shiftDate}`);
      out.push({
        id: s.sessionId,
        userEmail: email,
        userName: memberMap.get(email) || email.split('@')[0],
        date: shiftDate,
        startAt: s.startAt,
        endAt: s.lastActiveAt || s.startAt,
        durationMinutes: s.durationMinutes,
        actionsCount: s.actionsCount,
        source: 'LIVE',
      });
    }

    // Fallback: group Activity_Logs into shifts by (email, day) where no live Work_Session exists
    const grouped = new Map<string, { email: string; date: string; minMs: number; maxMs: number; minIso: string; maxIso: string; count: number }>();
    for (const log of snapshot.logs) {
      const email = normalizeEmail(log.userEmail);
      if (!email) continue;
      if (!isAdmin && !memberEmails.has(email)) continue;
      if (selectedMember !== 'ALL' && email !== selectedMember) continue;
      const ts = new Date(log.timestamp);
      const ms = ts.getTime();
      if (!Number.isFinite(ms)) continue;
      const dayStr = toLocalDateStr(ts);
      if (!dateMatchesRange(dayStr, range, today, cutoff)) continue;
      const key = `${email}|${dayStr}`;
      if (liveKeys.has(key)) continue;
      const cur = grouped.get(key);
      if (!cur) {
        grouped.set(key, { email, date: dayStr, minMs: ms, maxMs: ms, minIso: log.timestamp, maxIso: log.timestamp, count: 1 });
      } else {
        if (ms < cur.minMs) {
          cur.minMs = ms;
          cur.minIso = log.timestamp;
        }
        if (ms > cur.maxMs) {
          cur.maxMs = ms;
          cur.maxIso = log.timestamp;
        }
        cur.count += 1;
      }
    }

    for (const [key, g] of grouped.entries()) {
      const durationMinutes = Math.max(1, Math.round((g.maxMs - g.minMs) / 60000));
      out.push({
        id: `LOG-${key}`,
        userEmail: g.email,
        userName: memberMap.get(g.email) || g.email.split('@')[0],
        date: g.date,
        startAt: g.minIso,
        endAt: g.maxIso,
        durationMinutes,
        actionsCount: g.count,
        source: 'LOG_WINDOW',
      });
    }

    return out.sort((a, b) => b.endAt.localeCompare(a.endAt));
  }, [sessions, snapshot.logs, memberEmails, memberMap, isAdmin, range, selectedMember]);

  // Member summary rows (includes active time & shift counts)
  const summaryRows = useMemo(() => {
    const today = getTodayStr();
    const cutoff = range === '7D' ? getCutoffDateStr(6) : range === '30D' ? getCutoffDateStr(29) : '';
    const map = new Map<
      string,
      {
        email: string;
        name: string;
        newCount: number;
        duplicateCount: number;
        activeRecords: number;
        shifts: number;
        activeMinutes: number;
        lastActiveAt: string;
      }
    >();

    for (const email of memberEmails) {
      if (selectedMember !== 'ALL' && email !== selectedMember) continue;
      map.set(email, {
        email,
        name: memberMap.get(email) || email.split('@')[0],
        newCount: 0,
        duplicateCount: 0,
        activeRecords: 0,
        shifts: 0,
        activeMinutes: 0,
        lastActiveAt: '',
      });
    }

    for (const stat of snapshot.dailyStats) {
      const email = normalizeEmail(stat.workerEmail);
      if (!isAdmin && !memberEmails.has(email)) continue;
      if (selectedMember !== 'ALL' && email !== selectedMember) continue;
      if (!dateMatchesRange(stat.date, range, today, cutoff)) continue;
      const entry =
        map.get(email) || {
          email,
          name: stat.workerName || memberMap.get(email) || email.split('@')[0],
          newCount: 0,
          duplicateCount: 0,
          activeRecords: 0,
          shifts: 0,
          activeMinutes: 0,
          lastActiveAt: '',
        };
      entry.newCount += stat.newCount;
      entry.duplicateCount += stat.duplicateCount;
      map.set(email, entry);
    }

    for (const rec of snapshot.records) {
      if (rec.status !== 'ACTIVE') continue;
      const email = normalizeEmail(rec.createdByEmail);
      if (!isAdmin && !memberEmails.has(email)) continue;
      if (selectedMember !== 'ALL' && email !== selectedMember) continue;
      const entry =
        map.get(email) || {
          email,
          name: rec.createdBy || memberMap.get(email) || email.split('@')[0],
          newCount: 0,
          duplicateCount: 0,
          activeRecords: 0,
          shifts: 0,
          activeMinutes: 0,
          lastActiveAt: '',
        };
      entry.activeRecords += 1;
      map.set(email, entry);
    }

    for (const shift of allShifts) {
      const entry =
        map.get(shift.userEmail) || {
          email: shift.userEmail,
          name: shift.userName,
          newCount: 0,
          duplicateCount: 0,
          activeRecords: 0,
          shifts: 0,
          activeMinutes: 0,
          lastActiveAt: '',
        };
      entry.shifts += 1;
      entry.activeMinutes += shift.durationMinutes;
      if (!entry.lastActiveAt || shift.endAt > entry.lastActiveAt) {
        entry.lastActiveAt = shift.endAt;
      }
      map.set(shift.userEmail, entry);
    }

    return Array.from(map.values())
      .map((r) => ({ ...r, totalChecks: r.newCount + r.duplicateCount }))
      .sort((a, b) => b.totalChecks - a.totalChecks || b.activeMinutes - a.activeMinutes);
  }, [snapshot.dailyStats, snapshot.records, memberEmails, memberMap, allShifts, isAdmin, range, selectedMember]);

  // Detailed activity logs scoped strictly to allowed team members
  const filteredLogs = useMemo(() => {
    const today = getTodayStr();
    const cutoff = range === '7D' ? getCutoffDateStr(6) : range === '30D' ? getCutoffDateStr(29) : '';
    const q = logSearch.trim().toLowerCase();

    return snapshot.logs.filter((log) => {
      const email = normalizeEmail(log.userEmail);
      if (!isAdmin && !memberEmails.has(email)) return false;
      if (selectedMember !== 'ALL' && email !== selectedMember) return false;
      if (selectedAction !== 'ALL' && log.action !== selectedAction) return false;
      const d = new Date(log.timestamp);
      if (Number.isFinite(d.getTime()) && !dateMatchesRange(toLocalDateStr(d), range, today, cutoff)) {
        return false;
      }
      if (q) {
        const hay = `${log.userEmail} ${log.email} ${log.sectorName} ${log.action} ${log.result} ${log.details}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.logs, memberEmails, isAdmin, range, selectedMember, selectedAction, logSearch]);

  const totals = useMemo(
    () =>
      summaryRows.reduce(
        (acc, r) => ({
          newCount: acc.newCount + r.newCount,
          duplicateCount: acc.duplicateCount + r.duplicateCount,
          totalChecks: acc.totalChecks + r.totalChecks,
          activeRecords: acc.activeRecords + r.activeRecords,
          activeMinutes: acc.activeMinutes + r.activeMinutes,
        }),
        { newCount: 0, duplicateCount: 0, totalChecks: 0, activeRecords: 0, activeMinutes: 0 }
      ),
    [summaryRows]
  );

  const actionOptions = useMemo(() => {
    const set = new Set<string>();
    for (const l of snapshot.logs) {
      if (l.action) set.add(l.action);
    }
    return Array.from(set).sort();
  }, [snapshot.logs]);

  const downloadCsv = (filename: string, header: string[], bodyRows: Array<Array<string | number>>) => {
    const lines = [
      header.map(escapeCsvCell).join(','),
      ...bodyRows.map((row) => row.map(escapeCsvCell).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('success', 'CSV Exported', `Exported ${bodyRows.length} rows.`);
  };

  const handleExportCurrentTab = () => {
    const stamp = getTodayStr();
    if (activeTab === 'summary') {
      downloadCsv(
        `team-summary-${range.toLowerCase()}-${stamp}.csv`,
        ['Member Name', 'Email', 'New Emails', 'Duplicates Blocked', 'Total Checks', 'Active Records', 'Shifts', 'Active Minutes', 'Last Active'],
        summaryRows.map((r) => [
          r.name,
          r.email,
          r.newCount,
          r.duplicateCount,
          r.totalChecks,
          r.activeRecords,
          r.shifts,
          r.activeMinutes,
          r.lastActiveAt ? formatDateTime(r.lastActiveAt) : '',
        ])
      );
      return;
    }
    if (activeTab === 'hours') {
      downloadCsv(
        `team-work-hours-${range.toLowerCase()}-${stamp}.csv`,
        ['Member Name', 'Email', 'Date', 'Start Time', 'End Time', 'Duration (Minutes)', 'Duration', 'Actions', 'Source'],
        allShifts.map((s) => [
          s.userName,
          s.userEmail,
          s.date,
          formatClockTime(s.startAt),
          formatClockTime(s.endAt),
          s.durationMinutes,
          formatDuration(s.durationMinutes),
          s.actionsCount,
          s.source === 'LIVE' ? 'Live Shift' : 'Activity Window',
        ])
      );
      return;
    }
    downloadCsv(
      `team-activity-log-${range.toLowerCase()}-${stamp}.csv`,
      ['Timestamp', 'Member Email', 'Action', 'Target Email', 'Sector', 'Result', 'Details'],
      filteredLogs.map((l) => [
        formatDateTime(l.timestamp),
        l.userEmail,
        l.action,
        l.email,
        l.sectorName,
        l.result,
        l.details,
      ])
    );
  };

  if (isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <RefreshCw className="mx-auto h-5 w-5 animate-spin text-blue-700" />
        <p className="mt-2 text-xs text-slate-500">Loading team tracking &amp; activity history...</p>
      </div>
    );
  }

  if (!hasAccess) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 md:p-8 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Agency Work Time &amp; Activity Tracking</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Upgrade to <strong>Business / Agency</strong> to track when each team member starts and finishes work,
              total active hours, and a complete detailed activity history with one-click CSV export.
            </p>
          </div>
        </div>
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

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isAdmin ? 'Workspace Work Time & Activity Tracking' : 'Team Work Time & Activity Tracking'}
              </h2>
              <p className="text-xs text-slate-500">
                Track member shift hours (start to end time), total active duration, and full detailed action history.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadTrackingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCurrentTab}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Tabs + Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'summary' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Summary
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('hours')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'hours' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              Work Hours
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('activity')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'activity' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Activity Log
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedMember}
              onChange={(e) => setSelectedMember(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Members ({memberOptions.length})</option>
              {memberOptions.map((m) => (
                <option key={m.email} value={m.email}>
                  {m.name} ({m.email})
                </option>
              ))}
            </select>

            {(['TODAY', '7D', '30D', 'ALL'] as RangeKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  range === key
                    ? 'border-blue-700 bg-blue-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {key === 'TODAY' ? 'Today' : key === '7D' ? '7 Days' : key === '30D' ? '30 Days' : 'All'}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* KPIs */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Tracked Members</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{summaryRows.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Total Active Time</p>
          <p className="mt-1 text-2xl font-bold text-blue-700 tabular-nums">
            {formatDuration(totals.activeMinutes)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">New Emails</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">{totals.newCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Duplicates Blocked</p>
          <p className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{totals.duplicateCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Logged Actions</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{filteredLogs.length}</p>
        </div>
      </section>

      {/* Tab 1: Member Summary */}
      {activeTab === 'summary' && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Member Summary</h3>
          </div>
          {summaryRows.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No member activity found for the selected timeframe.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3 text-right">Active Time</th>
                    <th className="px-4 py-3 text-right">Shifts</th>
                    <th className="px-4 py-3 text-right">New</th>
                    <th className="px-4 py-3 text-right">Duplicates</th>
                    <th className="px-4 py-3 text-right">Checks</th>
                    <th className="px-4 py-3 text-right">Records</th>
                    <th className="px-5 py-3 text-right">Last Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summaryRows.map((r) => (
                    <tr key={r.email}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{r.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">{r.email}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-blue-700 tabular-nums">
                        {formatDuration(r.activeMinutes)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">{r.shifts}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        {r.newCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-700 tabular-nums">
                        {r.duplicateCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {r.totalChecks}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                        {r.activeRecords}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {r.lastActiveAt ? formatDateTime(r.lastActiveAt) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Work Hours (Start Time -> End Time) */}
      {activeTab === 'hours' && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Work Hours &amp; Shift Log</h3>
              <p className="text-[11px] text-slate-500">
                Active shifts automatically split after 30 minutes of inactivity so idle breaks are not over-counted.
              </p>
            </div>
          </div>
          {allShifts.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No work shifts recorded for the selected filters yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Start Time</th>
                    <th className="px-4 py-3">End Time</th>
                    <th className="px-4 py-3 text-right">Duration</th>
                    <th className="px-4 py-3 text-right">Check-ins / Actions</th>
                    <th className="px-5 py-3">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allShifts.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{s.userName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{s.userEmail}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">{s.date}</td>
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {formatClockTime(s.startAt)}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {formatClockTime(s.endAt)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-blue-700 whitespace-nowrap">
                        {formatDuration(s.durationMinutes)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700 tabular-nums">
                        {s.actionsCount}
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                            s.source === 'LIVE'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-slate-100 text-slate-600'
                          }`}
                        >
                          {s.source === 'LIVE' ? 'Live Session' : 'Activity Log'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Detailed Activity History */}
      {activeTab === 'activity' && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Detailed Activity History ({filteredLogs.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search email, sector, detail..."
                  className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <select
                value={selectedAction}
                onChange={(e) => setSelectedAction(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">All Actions</option>
                {actionOptions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No detailed activity entries match the current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                  <tr>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Sector</th>
                    <th className="px-4 py-3">Result</th>
                    <th className="px-5 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.slice(0, 250).map((log) => (
                    <tr key={log.logId}>
                      <td className="px-5 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-800 whitespace-nowrap">
                        {log.userEmail}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {log.email || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {log.sectorName || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">
                        {log.result || '—'}
                      </td>
                      <td className="px-5 py-2.5 text-slate-500 max-w-xs truncate" title={log.details}>
                        {log.details || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
