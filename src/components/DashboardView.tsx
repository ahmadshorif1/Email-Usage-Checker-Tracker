import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
} from 'recharts';
import { ArrowRight, CheckCircle2, Search, ShieldAlert } from 'lucide-react';
import {
  DatabaseSnapshot,
  NavPage,
  SheetEmailRecord,
  SheetUser,
} from '../types';
import { formatDateTime, isTodayIso } from '../lib/validation';

interface DashboardViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  isLoading: boolean;
  onNavigate: (page: NavPage) => void;
  onQuickCheck: (email: string, sectorId: string) => void;
  onViewRecord: (record: SheetEmailRecord) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  snapshot,
  isLoading,
  onNavigate,
  onQuickCheck,
  onViewRecord,
}) => {
  const activeSectors = useMemo(
    () => snapshot.sectors.filter((s) => s.status === 'ACTIVE'),
    [snapshot.sectors]
  );

  const [quickEmail, setQuickEmail] = useState('');
  const [quickSectorId, setQuickSectorId] = useState(activeSectors[0]?.sectorId || '');

  const stats = useMemo(() => {
    const uniqueEmails = new Set(snapshot.records.map((r) => r.normalizedEmail));
    const authorizedUsers = snapshot.users.filter((u) => u.status === 'ACTIVE').length;
    const todayRegistrations = snapshot.records.filter((r) => isTodayIso(r.createdAt)).length;
    const todayDuplicates = snapshot.logs.filter(
      (l) => l.action === 'DUPLICATE_ATTEMPT' && isTodayIso(l.timestamp)
    ).length;

    return {
      totalRecords: snapshot.records.length,
      uniqueEmails: uniqueEmails.size,
      activeSectors: activeSectors.length,
      authorizedUsers,
      todayRegistrations,
      todayDuplicates,
    };
  }, [snapshot.records, snapshot.users, snapshot.logs, activeSectors.length]);

  const sectorChartData = useMemo(() => {
    const counts = new Map<string, number>();
    snapshot.sectors.forEach((s) => counts.set(s.sectorName, 0));
    snapshot.records.forEach((r) => {
      counts.set(r.sectorName, (counts.get(r.sectorName) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [snapshot.sectors, snapshot.records]);

  const trendData = useMemo(() => {
    const days: Array<{ key: string; label: string; registrations: number; duplicates: number }> = [];
    const today = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const label = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      days.push({ key, label, registrations: 0, duplicates: 0 });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));

    const toKey = (iso: string) => {
      const parsed = new Date(iso);
      if (Number.isNaN(parsed.getTime())) return '';
      return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
        parsed.getDate()
      ).padStart(2, '0')}`;
    };

    snapshot.records.forEach((r) => {
      const bucket = dayMap.get(toKey(r.createdAt));
      if (bucket) bucket.registrations += 1;
    });
    snapshot.logs.forEach((l) => {
      if (l.action === 'DUPLICATE_ATTEMPT') {
        const bucket = dayMap.get(toKey(l.timestamp));
        if (bucket) bucket.duplicates += 1;
      }
    });

    return days;
  }, [snapshot.records, snapshot.logs]);

  const recentRegistrations = useMemo(
    () =>
      [...snapshot.records]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 6),
    [snapshot.records]
  );

  const recentDuplicates = useMemo(
    () => snapshot.logs.filter((l) => l.action === 'DUPLICATE_ATTEMPT').slice(0, 5),
    [snapshot.logs]
  );

  const recentActivity = useMemo(() => snapshot.logs.slice(0, 6), [snapshot.logs]);

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetSector = quickSectorId || activeSectors[0]?.sectorId || '';
    onQuickCheck(quickEmail.trim(), targetSector);
  };

  const kpis = [
    { label: 'Total Contact Records', value: stats.totalRecords, sub: 'Across all departments' },
    { label: 'Unique Contact Emails', value: stats.uniqueEmails, sub: 'Distinct normalized addresses' },
    { label: 'Active Departments', value: stats.activeSectors, sub: `${snapshot.sectors.length} total configured` },
    { label: 'Authorized Users', value: stats.authorizedUsers, sub: `${snapshot.users.length} listed in Users` },
    { label: "Today's New Contacts", value: stats.todayRegistrations, sub: 'Saved today' },
    { label: "Today's Repeated Lookups", value: stats.todayDuplicates, sub: 'Already assigned' },
  ];

  return (
    <div className="space-y-6">
      {/* Live KPI row */}
      <section aria-label="Key metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {kpis.map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white px-4 py-4"
            >
              <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
              {isLoading ? (
                <div className="mt-2 h-8 w-16 animate-pulse rounded bg-slate-100" />
              ) : (
                <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {kpi.value.toLocaleString()}
                </p>
              )}
              <p className="mt-1 text-xs text-slate-400">{kpi.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Quick Email Checker */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Quick Contact Lookup</h2>
            <p className="text-xs text-slate-500">
              Verify whether a contact email is already assigned to the selected department.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('checker')}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
          >
            Open full lookup
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <form
          onSubmit={handleQuickSubmit}
          className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12"
        >
          <div className="md:col-span-6">
            <label htmlFor="quick-email" className="sr-only">
              Email Address
            </label>
            <input
              id="quick-email"
              type="email"
              value={quickEmail}
              onChange={(e) => setQuickEmail(e.target.value)}
              placeholder="name@example.com"
              required
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-4">
            <label htmlFor="quick-sector" className="sr-only">
              Usage Sector
            </label>
            <select
              id="quick-sector"
              value={quickSectorId || activeSectors[0]?.sectorId || ''}
              onChange={(e) => setQuickSectorId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {activeSectors.length === 0 ? (
                <option value="">No active sectors</option>
              ) : (
                activeSectors.map((sector) => (
                  <option key={sector.sectorId} value={sector.sectorId}>
                    {sector.sectorName}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={activeSectors.length === 0}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              Look Up Contact
            </button>
          </div>
        </form>
      </section>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Department Usage Distribution</h2>
            <p className="text-xs text-slate-500">Assigned contact count per department</p>
          </div>
          {sectorChartData.every((d) => d.count === 0) ? (
            <div className="flex h-60 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center">
              <p className="text-sm font-medium text-slate-700">No department assignments yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Save your first contact record to see distribution across departments.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={sectorChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={130}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Records" fill="#1d4ed8" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">14-Day Activity Trend</h2>
            <p className="text-xs text-slate-500">New contact assignments vs repeated lookups</p>
          </div>
          {trendData.every((d) => d.registrations === 0 && d.duplicates === 0) ? (
            <div className="flex h-60 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center">
              <p className="text-sm font-medium text-slate-700">No trend data for the last 14 days</p>
              <p className="mt-1 text-xs text-slate-500">
                Contact assignments and lookups will populate this timeline automatically.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 4, right: 16, left: -12, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="registrations"
                    name="New Contacts"
                    stroke="#047857"
                    fill="#d1fae5"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="duplicates"
                    name="Repeated Lookups"
                    stroke="#b91c1c"
                    fill="#fee2e2"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      {/* Recent tables */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white xl:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Recent Assignments</h2>
              <p className="text-xs text-slate-500">Latest records saved in Email_Records</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('records')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              View all records
            </button>
          </div>
          {recentRegistrations.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm font-medium text-slate-700">No contact records saved yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Use Contact Lookup to verify and assign your first contact-department record.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('checker')}
                className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
              >
                Look Up First Contact
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Contact Email</th>
                    <th className="px-4 py-2.5">Department</th>
                    <th className="px-4 py-2.5">Assigned</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentRegistrations.map((rec) => (
                    <tr
                      key={rec.recordId}
                      onClick={() => onViewRecord(rec)}
                      className="cursor-pointer transition-colors hover:bg-slate-50"
                    >
                      <td className="px-5 py-3 font-mono text-xs font-medium text-slate-900">
                        {rec.normalizedEmail}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{rec.sectorName}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDateTime(rec.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            rec.status === 'ACTIVE' ? 'text-emerald-700' : 'text-amber-700'
                          }
                        >
                          {rec.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="flex flex-col gap-6 xl:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Recent Repeated Lookups</h2>
              <ShieldAlert className="h-4 w-4 text-red-700" aria-hidden="true" />
            </div>
            {recentDuplicates.length === 0 ? (
              <div className="flex flex-col items-center px-5 py-8 text-center">
                <CheckCircle2 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                <p className="mt-2 text-xs font-medium text-slate-700">No repeated lookups recorded</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Already-assigned same-department lookups appear here automatically.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentDuplicates.map((log) => (
                  <li key={log.logId} className="px-5 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-xs font-medium text-slate-900">
                        {log.email || '—'}
                      </span>
                      <span className="shrink-0 text-xs font-medium text-red-700">Assigned</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {log.sectorName} · {log.userEmail} · {formatDateTime(log.timestamp)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
              <button
                type="button"
                onClick={() => onNavigate('activity')}
                className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
              >
                View history
              </button>
            </div>
            {recentActivity.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No activity logs recorded yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentActivity.map((log) => (
                  <li key={log.logId} className="px-5 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-slate-400 tabular-nums">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {log.userEmail}
                      {log.email ? ` · ${log.email}` : ''}
                      {log.sectorName ? ` · ${log.sectorName}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
