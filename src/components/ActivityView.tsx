import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { ActivityAction, DatabaseSnapshot } from '../types';
import { escapeCsvCell, formatDateTime } from '../lib/validation';

interface ActivityViewProps {
  snapshot: DatabaseSnapshot;
}

const ACTION_OPTIONS: Array<'ALL' | ActivityAction> = [
  'ALL',
  'LOGIN',
  'EMAIL_CHECK',
  'EMAIL_REGISTER',
  'DUPLICATE_ATTEMPT',
  'EMAIL_UPDATE',
  'EMAIL_ARCHIVE',
  'EMAIL_RESTORE',
  'SECTOR_CREATE',
  'SECTOR_UPDATE',
  'USER_CREATE',
  'USER_STATUS_CHANGE',
  'SETTINGS_UPDATE',
];

export const ActivityView: React.FC<ActivityViewProps> = ({ snapshot }) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<'ALL' | ActivityAction>('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  const pageSize = 20;

  const uniqueUsers = useMemo(
    () => Array.from(new Set(snapshot.logs.map((l) => l.userEmail).filter(Boolean))).sort(),
    [snapshot.logs]
  );

  const uniqueSectors = useMemo(
    () => Array.from(new Set(snapshot.logs.map((l) => l.sectorName).filter(Boolean))).sort(),
    [snapshot.logs]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;

    return snapshot.logs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (userFilter !== 'ALL' && l.userEmail !== userFilter) return false;
      if (sectorFilter !== 'ALL' && l.sectorName !== sectorFilter) return false;
      if (
        q &&
        !l.email.toLowerCase().includes(q) &&
        !l.details.toLowerCase().includes(q) &&
        !l.result.toLowerCase().includes(q) &&
        !l.userEmail.toLowerCase().includes(q)
      ) {
        return false;
      }
      const ts = new Date(l.timestamp).getTime();
      if (fromTime && !Number.isNaN(ts) && ts < fromTime) return false;
      if (toTime && !Number.isNaN(ts) && ts > toTime) return false;
      return true;
    });
  }, [snapshot.logs, search, actionFilter, userFilter, sectorFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleExportCsv = () => {
    const headers = [
      'Log_ID',
      'Timestamp',
      'User_Email',
      'Action',
      'Email',
      'Sector_Name',
      'Result',
      'Details',
    ];
    const rows = filtered.map((l) => [
      l.logId,
      l.timestamp,
      l.userEmail,
      l.action,
      l.email,
      l.sectorName,
      l.result,
      l.details,
    ]);
    const csv = [headers, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `activity_logs_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-3">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search email or details..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by action"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value as 'ALL' | ActivityAction);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {ACTION_OPTIONS.map((a) => (
                <option key={a} value={a}>
                  {a === 'ALL' ? 'All Actions' : a.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by user"
              value={userFilter}
              onChange={(e) => {
                setUserFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Users</option>
              {uniqueUsers.map((email) => (
                <option key={email} value={email}>
                  {email}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by sector"
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Sectors</option>
              {uniqueSectors.map((sector) => (
                <option key={sector} value={sector}>
                  {sector}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 flex gap-2">
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-700"
            />
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-700"
            />
          </div>

          <div className="md:col-span-1">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              CSV
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white">
        {paginated.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-800">No activity logs found</p>
            <p className="mt-1 text-xs text-slate-500">
              Actions such as checks, registrations, duplicate blocks, and user updates are logged automatically.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Timestamp</th>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Sector</th>
                    <th className="px-4 py-3">Result</th>
                    <th className="px-5 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((log) => (
                    <tr key={log.logId} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDateTime(log.timestamp)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        {log.userEmail || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {log.action.replace(/_/g, ' ')}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {log.email || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {log.sectorName || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            log.result.includes('DUPLICATE')
                              ? 'text-red-700'
                              : log.result === 'AVAILABLE' || log.result === 'REGISTERED'
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                          }
                        >
                          {log.result}
                        </span>
                      </td>
                      <td className="max-w-xs truncate px-5 py-3 text-xs text-slate-500">
                        {log.details || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3.5 text-xs text-slate-500">
              <span className="tabular-nums">
                Page {safePage} of {totalPages} · {filtered.length} events
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
