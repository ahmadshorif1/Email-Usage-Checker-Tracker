import React, { useMemo, useState } from 'react';
import { Calendar, Download, Eye, Search, Users } from 'lucide-react';
import { DatabaseSnapshot, PlanTier, SheetEmailRecord, SheetUser } from '../types';
import { escapeCsvCell, formatDateTime, normalizeEmail } from '../lib/validation';
import { getLocalDateKey } from '../lib/sheetsDb';
import { formatMonthLabel } from '../lib/dateGroups';

interface DailyWorkViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  planTier?: PlanTier;
  onRequirePro?: (feature: string) => void;
  onViewRecord: (record: SheetEmailRecord) => void;
}

type RangePreset = 'TODAY' | 'YESTERDAY' | 'THIS_MONTH' | 'ALL' | 'CUSTOM_DATE';

interface WorkerDayRow {
  key: string;
  date: string;
  workerEmail: string;
  workerName: string;
  newCount: number;
  duplicateCount: number;
  totalHandled: number;
}

function getYesterdayKey(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return getLocalDateKey(d);
}

function formatReadableDate(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export const DailyWorkView: React.FC<DailyWorkViewProps> = ({
  snapshot,
  currentUser,
  planTier,
  onRequirePro,
  onViewRecord,
}) => {
  const isAdmin = currentUser.role === 'ADMIN';
  const canExportCsv = isAdmin || planTier === 'PRO';
  const todayKey = getLocalDateKey();
  const yesterdayKey = getYesterdayKey();
  const thisMonthKey = todayKey.slice(0, 7);

  const [preset, setPreset] = useState<RangePreset>('TODAY');
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [workerFilter, setWorkerFilter] = useState<string>(
    isAdmin ? 'ALL' : currentUser.googleEmail
  );
  const [search, setSearch] = useState('');

  // Merge Daily_Stats + actual Email_Records counts per (date, workerEmail)
  // so historical daily registrations always appear accurately even before Daily_Stats existed.
  const allWorkerDays = useMemo<WorkerDayRow[]>(() => {
    const map = new Map<string, WorkerDayRow>();
    const userNames = new Map(snapshot.users.map((u) => [u.googleEmail, u.displayName]));

    const ensureRow = (date: string, workerEmail: string, workerName?: string): WorkerDayRow => {
      const norm = normalizeEmail(workerEmail);
      const key = `${date}::${norm}`;
      const existing = map.get(key);
      if (existing) {
        if (!existing.workerName && workerName) existing.workerName = workerName;
        return existing;
      }
      const created: WorkerDayRow = {
        key,
        date,
        workerEmail: norm,
        workerName: workerName || userNames.get(norm) || norm.split('@')[0] || 'Unknown',
        newCount: 0,
        duplicateCount: 0,
        totalHandled: 0,
      };
      map.set(key, created);
      return created;
    };

    // 1. Seed from compact Daily_Stats sheet
    for (const s of snapshot.dailyStats) {
      const row = ensureRow(s.date, s.workerEmail, s.workerName);
      row.newCount = Math.max(row.newCount, s.newCount);
      row.duplicateCount += s.duplicateCount;
    }

    // 2. Count actual Email_Records per (local date, createdByEmail)
    const recordCounts = new Map<string, number>();
    for (const rec of snapshot.records) {
      const email = normalizeEmail(rec.createdByEmail || rec.createdBy);
      if (!email) continue;
      const date = getLocalDateKey(rec.createdAt);
      const key = `${date}::${email}`;
      recordCounts.set(key, (recordCounts.get(key) || 0) + 1);
      ensureRow(date, email, rec.createdBy);
    }

    for (const [key, count] of recordCounts.entries()) {
      const row = map.get(key);
      if (row) {
        row.newCount = Math.max(row.newCount, count);
      }
    }

    return Array.from(map.values())
      .map((r) => ({ ...r, totalHandled: r.newCount + r.duplicateCount }))
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.totalHandled - a.totalHandled;
      });
  }, [snapshot.dailyStats, snapshot.records, snapshot.users]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>([thisMonthKey]);
    allWorkerDays.forEach((r) => set.add(r.date.slice(0, 7)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allWorkerDays, thisMonthKey]);

  const workerOptions = useMemo(() => {
    const set = new Map<string, string>();
    snapshot.users.forEach((u) => set.set(u.googleEmail, u.displayName || u.googleEmail));
    allWorkerDays.forEach((r) => {
      if (!set.has(r.workerEmail)) set.set(r.workerEmail, r.workerName || r.workerEmail);
    });
    return Array.from(set.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [snapshot.users, allWorkerDays]);

  const matchesPeriod = (dateKey: string): boolean => {
    if (preset === 'TODAY') return dateKey === todayKey;
    if (preset === 'YESTERDAY') return dateKey === yesterdayKey;
    if (preset === 'THIS_MONTH') return dateKey.startsWith(thisMonthKey);
    if (preset === 'CUSTOM_DATE') return dateKey === selectedDate;
    if (selectedMonth !== 'ALL') return dateKey.startsWith(selectedMonth);
    return true;
  };

  const activeWorkerFilter = isAdmin ? workerFilter : currentUser.googleEmail;

  const filteredWorkerDays = useMemo(() => {
    return allWorkerDays.filter((r) => {
      if (!matchesPeriod(r.date)) return false;
      if (activeWorkerFilter !== 'ALL' && r.workerEmail !== activeWorkerFilter) return false;
      return true;
    });
  }, [allWorkerDays, preset, selectedDate, selectedMonth, activeWorkerFilter, todayKey, yesterdayKey, thisMonthKey]);

  // Aggregate per-worker totals across the selected period
  const workerTotals = useMemo(() => {
    const map = new Map<
      string,
      { workerEmail: string; workerName: string; newCount: number; duplicateCount: number; totalHandled: number; activeDays: number }
    >();
    for (const r of filteredWorkerDays) {
      const prev = map.get(r.workerEmail);
      if (prev) {
        prev.newCount += r.newCount;
        prev.duplicateCount += r.duplicateCount;
        prev.totalHandled += r.totalHandled;
        prev.activeDays += 1;
      } else {
        map.set(r.workerEmail, {
          workerEmail: r.workerEmail,
          workerName: r.workerName,
          newCount: r.newCount,
          duplicateCount: r.duplicateCount,
          totalHandled: r.totalHandled,
          activeDays: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalHandled - a.totalHandled);
  }, [filteredWorkerDays]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.records
      .filter((rec) => {
        const recDate = getLocalDateKey(rec.createdAt);
        if (!matchesPeriod(recDate)) return false;
        const workerEmail = normalizeEmail(rec.createdByEmail || rec.createdBy);
        if (activeWorkerFilter !== 'ALL' && workerEmail !== activeWorkerFilter) return false;
        if (
          q &&
          !rec.normalizedEmail.includes(q) &&
          !rec.sectorName.toLowerCase().includes(q) &&
          !rec.createdBy.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [snapshot.records, preset, selectedDate, selectedMonth, activeWorkerFilter, search, todayKey, yesterdayKey, thisMonthKey]);

  const kpis = useMemo(() => {
    const newCount = filteredWorkerDays.reduce((sum, r) => sum + r.newCount, 0);
    const duplicateCount = filteredWorkerDays.reduce((sum, r) => sum + r.duplicateCount, 0);
    return {
      newCount,
      duplicateCount,
      totalHandled: newCount + duplicateCount,
      activeWorkers: workerTotals.length,
    };
  }, [filteredWorkerDays, workerTotals.length]);

  const handleExportCsv = () => {
    if (!canExportCsv) {
      onRequirePro?.('CSV export of Daily Work Reports');
      return;
    }
    const headers = ['Date', 'Worker_Name', 'Worker_Email', 'New_Contacts_Assigned', 'Repeated_Lookups', 'Total_Handled'];
    const rows = filteredWorkerDays.map((r) => [
      r.date,
      r.workerName,
      r.workerEmail,
      String(r.newCount),
      String(r.duplicateCount),
      String(r.totalHandled),
    ]);
    const csv = [headers, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `daily_worker_report_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Period & Worker Filter Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'TODAY', label: 'Today' },
                { id: 'YESTERDAY', label: 'Yesterday' },
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'ALL', label: 'All Dates' },
              ] as Array<{ id: RangePreset; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setPreset(opt.id);
                  if (opt.id !== 'ALL') setSelectedMonth('ALL');
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  preset === opt.id
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Calendar
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="date"
                aria-label="Filter by exact date"
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  setPreset('CUSTOM_DATE');
                }}
                className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by month"
              value={selectedMonth}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setPreset('ALL');
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Months</option>
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>

            {isAdmin && (
              <div className="relative">
                <Users
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <select
                  aria-label="Filter by worker"
                  value={workerFilter}
                  onChange={(e) => setWorkerFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="ALL">All Workers</option>
                  {workerOptions.map(([email, name]) => (
                    <option key={email} value={email}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={canExportCsv && filteredWorkerDays.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              title={canExportCsv ? 'Export report to CSV' : 'Pro feature: Upgrade to export CSV'}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {canExportCsv ? 'CSV' : 'CSV (Pro)'}
            </button>
          </div>
        </div>
        <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
          Lookup totals are stored in the compact <span className="font-mono font-medium text-slate-700">Daily_Stats</span> sheet (only 1 row per worker per day) so Activity History stays clean and lightweight.
        </p>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">New Contacts Assigned</p>
          <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">{kpis.newCount}</p>
          <p className="mt-1 text-xs text-slate-400">Saved contact-department records</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Repeated Lookups</p>
          <p className="mt-2 text-2xl font-bold text-amber-700 tabular-nums">{kpis.duplicateCount}</p>
          <p className="mt-1 text-xs text-slate-400">Already-assigned contacts found</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Handled</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{kpis.totalHandled}</p>
          <p className="mt-1 text-xs text-slate-400">New + repeated combined</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Active Workers</p>
          <p className="mt-2 text-2xl font-bold text-blue-700 tabular-nums">{kpis.activeWorkers}</p>
          <p className="mt-1 text-xs text-slate-400">With activity in this period</p>
        </div>
      </section>

      {/* Per-Worker Totals */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Worker Performance Summary</h2>
          <p className="text-xs text-slate-500">
            Combined work total per worker for the selected date or period.
          </p>
        </div>
        {workerTotals.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            No worker activity recorded for the selected period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-3">Worker</th>
                  <th className="px-4 py-3 text-right">Days Active</th>
                  <th className="px-4 py-3 text-right">New Assigned</th>
                  <th className="px-4 py-3 text-right">Repeated Lookups</th>
                  <th className="px-5 py-3 text-right">Total Handled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workerTotals.map((w) => (
                  <tr key={w.workerEmail} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="text-xs font-semibold text-slate-900">{w.workerName}</p>
                      <p className="font-mono text-xs text-slate-500">{w.workerEmail}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {w.activeDays}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      {w.newCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-amber-700 tabular-nums">
                      {w.duplicateCount}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                      {w.totalHandled}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Day-by-Day Breakdown */}
      {filteredWorkerDays.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Daily Breakdown</h2>
            <p className="text-xs text-slate-500">
              One compact row per worker per day from <span className="font-mono">Daily_Stats</span> and <span className="font-mono">Email_Records</span>.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Worker</th>
                  <th className="px-4 py-3 text-right">New</th>
                  <th className="px-4 py-3 text-right">Repeated</th>
                  <th className="px-5 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredWorkerDays.map((r) => (
                  <tr key={r.key} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                      {formatReadableDate(r.date)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-medium text-slate-900">{r.workerName}</span>
                      <span className="ml-2 font-mono text-xs text-slate-400">{r.workerEmail}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      {r.newCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-amber-700 tabular-nums">
                      {r.duplicateCount}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                      {r.totalHandled}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Registered Emails List for Selected Period */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Assigned Contacts ({filteredRecords.length})
            </h2>
            <p className="text-xs text-slate-500">
              Contacts assigned during the selected period (pulled directly from Email_Records).
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter emails or sectors..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>
        {filteredRecords.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            No new contacts were assigned during this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-4 py-3">Contact Email</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Worker</th>
                  <th className="px-5 py-3 text-right">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((rec) => (
                  <tr key={rec.recordId} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap tabular-nums">
                      {formatDateTime(rec.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900">
                      {rec.normalizedEmail}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                      {rec.sectorName}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                      {rec.createdBy}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onViewRecord(rec)}
                        aria-label={`View record ${rec.recordId}`}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
