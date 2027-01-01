import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  List,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { ActivityAction, DatabaseSnapshot, SheetActivityLog, SheetUser } from '../types';
import { escapeCsvCell, formatDateTime } from '../lib/validation';
import {
  AGE_FILTER_OPTIONS,
  AgeFilter,
  buildMonthOptions,
  countByAgeFilter,
  getAgeBucket,
  getMonthKey,
  groupItemsByMonth,
} from '../lib/dateGroups';

interface ActivityViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  onDeleteLogs?: (logIds: string[], label: string) => void;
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
  'EMAIL_DELETE',
  'SECTOR_CREATE',
  'SECTOR_UPDATE',
  'USER_CREATE',
  'USER_STATUS_CHANGE',
  'SETTINGS_UPDATE',
  'LOG_CLEANUP',
];

export const ActivityView: React.FC<ActivityViewProps> = ({
  snapshot,
  currentUser,
  onDeleteLogs,
}) => {
  const isAdmin = currentUser.role === 'ADMIN' && Boolean(onDeleteLogs);

  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState<'ALL' | ActivityAction>('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [ageFilter, setAgeFilter] = useState<AgeFilter>('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'monthly'>('table');
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);

  const pageSize = 20;

  // Keep selections valid when snapshot changes (e.g. after deletion or sync)
  useEffect(() => {
    const validIds = new Set(snapshot.logs.map((l) => l.logId).filter(Boolean));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [snapshot.logs]);

  const uniqueUsers = useMemo(
    () => Array.from(new Set(snapshot.logs.map((l) => l.userEmail).filter(Boolean))).sort(),
    [snapshot.logs]
  );

  const uniqueSectors = useMemo(
    () => Array.from(new Set(snapshot.logs.map((l) => l.sectorName).filter(Boolean))).sort(),
    [snapshot.logs]
  );

  const ageCounts = useMemo(
    () => countByAgeFilter(snapshot.logs, (l) => l.timestamp),
    [snapshot.logs]
  );

  const monthOptions = useMemo(
    () => buildMonthOptions(snapshot.logs, (l) => l.timestamp),
    [snapshot.logs]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;
    const nowMs = Date.now();

    return snapshot.logs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (userFilter !== 'ALL' && l.userEmail !== userFilter) return false;
      if (sectorFilter !== 'ALL' && l.sectorName !== sectorFilter) return false;
      if (ageFilter !== 'ALL' && getAgeBucket(l.timestamp, nowMs) !== ageFilter) return false;
      if (monthFilter !== 'ALL' && getMonthKey(l.timestamp) !== monthFilter) return false;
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
  }, [snapshot.logs, search, actionFilter, userFilter, sectorFilter, ageFilter, monthFilter, dateFrom, dateTo]);

  const monthGroups = useMemo(
    () => groupItemsByMonth(filtered, (l) => l.timestamp),
    [filtered]
  );

  // Auto-expand the first month when switching to monthly view
  useEffect(() => {
    if (viewMode === 'monthly' && monthGroups.length > 0) {
      setExpandedMonths((prev) => {
        if (prev.size > 0) return prev;
        return new Set([monthGroups[0].key]);
      });
    }
  }, [viewMode, monthGroups]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const deletableFilteredIds = useMemo(
    () => filtered.map((l) => l.logId).filter(Boolean),
    [filtered]
  );
  const deletablePageIds = useMemo(
    () => paginated.map((l) => l.logId).filter(Boolean),
    [paginated]
  );

  const allPageSelected =
    deletablePageIds.length > 0 && deletablePageIds.every((id) => selectedIds.has(id));
  const selectedInFiltered = deletableFilteredIds.filter((id) => selectedIds.has(id));

  const toggleSelectOne = (logId: string) => {
    if (!logId) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(logId)) next.delete(logId);
      else next.add(logId);
      return next;
    });
  };

  const toggleSelectIds = (ids: string[]) => {
    if (ids.length === 0) return;
    setSelectedIds((prev) => {
      const allSelected = ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allSelected) {
        ids.forEach((id) => next.delete(id));
      } else {
        ids.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const resetSelectionAndPage = () => {
    setPage(1);
    setSelectedIds(new Set());
  };

  const toggleMonthExpand = (key: string) => {
    setExpandedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDeleteSelection = (ids: string[], label: string) => {
    if (!isAdmin || !onDeleteLogs || ids.length === 0) return;
    onDeleteLogs(ids, label);
  };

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

  const renderLogRow = (log: SheetActivityLog) => {
    const checked = Boolean(log.logId && selectedIds.has(log.logId));
    return (
      <tr key={log.logId || `${log.rowIndex}-${log.timestamp}`} className={checked ? 'bg-red-50/40' : 'hover:bg-slate-50'}>
        {isAdmin && (
          <td className="w-10 pl-5 pr-2 py-3">
            <input
              type="checkbox"
              disabled={!log.logId}
              checked={checked}
              onChange={() => toggleSelectOne(log.logId)}
              aria-label={`Select log ${log.logId}`}
              className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
            />
          </td>
        )}
        <td className={`${isAdmin ? 'px-3' : 'px-5'} py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap`}>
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
    );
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
                resetSelectionAndPage();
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
                resetSelectionAndPage();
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
                resetSelectionAndPage();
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
                resetSelectionAndPage();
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
                resetSelectionAndPage();
              }}
              className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-700"
            />
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                resetSelectionAndPage();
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

        {/* Period & Monthly List Controls */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {AGE_FILTER_OPTIONS.map((opt) => {
              const active = ageFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAgeFilter(opt.id);
                    resetSelectionAndPage();
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {opt.label}{' '}
                  <span className="ml-1 font-mono text-[11px] opacity-75 tabular-nums">
                    {ageCounts[opt.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Calendar
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <select
                aria-label="Filter by month"
                value={monthFilter}
                onChange={(e) => {
                  setMonthFilter(e.target.value);
                  resetSelectionAndPage();
                }}
                className="rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="ALL">All Months</option>
                {monthOptions.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label} ({m.count})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center rounded-lg bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('monthly')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'monthly'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                Monthly List
              </button>
            </div>
          </div>
        </div>

        {/* Admin Selection Action Bar */}
        {isAdmin && (selectedInFiltered.length > 0 || (filtered.length > 0 && (ageFilter !== 'ALL' || monthFilter !== 'ALL'))) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
              <span className="font-semibold tabular-nums">
                {selectedInFiltered.length} selected
              </span>
              {selectedInFiltered.length < deletableFilteredIds.length && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set(deletableFilteredIds))}
                  className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  Select all {deletableFilteredIds.length} matching
                </button>
              )}
              {selectedInFiltered.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
                >
                  Clear
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={selectedInFiltered.length === 0}
              onClick={() =>
                handleDeleteSelection(
                  selectedInFiltered,
                  monthFilter !== 'ALL'
                    ? monthOptions.find((m) => m.key === monthFilter)?.label || 'Selected period'
                    : ageFilter !== 'ALL'
                    ? AGE_FILTER_OPTIONS.find((a) => a.id === ageFilter)?.label || 'Selected period'
                    : 'Selected history logs'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-40 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete Selected ({selectedInFiltered.length})
            </button>
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-800">No activity logs found</p>
          <p className="mt-1 text-xs text-slate-500">
            Actions such as lookups, contact assignments, repeated lookup alerts, and user updates are logged automatically.
          </p>
        </section>
      ) : viewMode === 'monthly' ? (
        <div className="space-y-3">
          {monthGroups.map((group) => {
            const expanded = expandedMonths.has(group.key);
            const groupIds = group.items.map((l) => l.logId).filter(Boolean);
            const allGroupSelected =
              groupIds.length > 0 && groupIds.every((id) => selectedIds.has(id));
            return (
              <section key={group.key} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleMonthExpand(group.key)}
                    className="flex items-center gap-2 text-left"
                  >
                    <ChevronDown
                      className={`h-4 w-4 text-slate-500 transition-transform ${
                        expanded ? '' : '-rotate-90'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-sm font-semibold text-slate-900">{group.label}</span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      ({group.items.length} event{group.items.length === 1 ? '' : 's'})
                    </span>
                  </button>

                  {isAdmin && groupIds.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleSelectIds(groupIds)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {allGroupSelected ? 'Unselect Month' : 'Select Month'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSelection(groupIds, group.label)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete Month
                      </button>
                    </div>
                  )}
                </div>

                {expanded && (
                  <div className="overflow-x-auto border-t border-slate-100">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-white text-xs font-semibold text-slate-500">
                        <tr>
                          {isAdmin && (
                            <th className="w-10 pl-5 pr-2 py-2.5">
                              <input
                                type="checkbox"
                                checked={allGroupSelected}
                                onChange={() => toggleSelectIds(groupIds)}
                                aria-label={`Select all logs in ${group.label}`}
                                className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
                              />
                            </th>
                          )}
                          <th className={`${isAdmin ? 'px-3' : 'px-5'} py-2.5`}>Timestamp</th>
                          <th className="px-4 py-2.5">User</th>
                          <th className="px-4 py-2.5">Action</th>
                          <th className="px-4 py-2.5">Email</th>
                          <th className="px-4 py-2.5">Sector</th>
                          <th className="px-4 py-2.5">Result</th>
                          <th className="px-5 py-2.5">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {group.items.map(renderLogRow)}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <tr>
                  {isAdmin && (
                    <th className="w-10 pl-5 pr-2 py-3">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={() => toggleSelectIds(deletablePageIds)}
                        aria-label="Select all logs on this page"
                        className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
                      />
                    </th>
                  )}
                  <th className={`${isAdmin ? 'px-3' : 'px-5'} py-3`}>Timestamp</th>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Sector</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-5 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map(renderLogRow)}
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
        </section>
      )}
    </div>
  );
};
