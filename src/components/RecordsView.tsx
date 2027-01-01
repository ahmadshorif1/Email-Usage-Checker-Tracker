import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  List,
  RotateCcw,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { DatabaseSnapshot, PlanTier, RecordStatus, SheetEmailRecord, SheetUser } from '../types';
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

interface RecordsViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  planTier?: PlanTier;
  onRequirePro?: (feature: string) => void;
  initialSectorFilter?: string;
  onViewRecord: (record: SheetEmailRecord) => void;
  onArchiveRecord: (record: SheetEmailRecord) => void;
  onRestoreRecord: (record: SheetEmailRecord) => void;
  onDeleteRecords?: (recordIds: string[], label: string) => void;
}

export const RecordsView: React.FC<RecordsViewProps> = ({
  snapshot,
  currentUser,
  planTier,
  onRequirePro,
  initialSectorFilter = 'ALL',
  onViewRecord,
  onArchiveRecord,
  onRestoreRecord,
  onDeleteRecords,
}) => {
  const isAdmin = currentUser.role === 'ADMIN' && Boolean(onDeleteRecords);
  const canExportCsv = currentUser.role === 'ADMIN' || planTier === 'PRO';

  const [search, setSearch] = useState('');
  const [sectorFilter, setSectorFilter] = useState(initialSectorFilter);
  const [statusFilter, setStatusFilter] = useState<'ALL' | RecordStatus>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [ageFilter, setAgeFilter] = useState<AgeFilter>('ALL');
  const [monthFilter, setMonthFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'monthly'>('table');
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);

  const pageSizeSetting = Number(
    snapshot.settings.find((s) => s.key === 'RECORDS_PER_PAGE')?.value || 15
  );
  const pageSize = Number.isFinite(pageSizeSetting) && pageSizeSetting >= 5 ? pageSizeSetting : 15;

  // Keep selections valid when snapshot changes (e.g. after deletion or sync)
  useEffect(() => {
    const validIds = new Set(snapshot.records.map((r) => r.recordId).filter(Boolean));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [snapshot.records]);

  const ageCounts = useMemo(
    () => countByAgeFilter(snapshot.records, (r) => r.createdAt),
    [snapshot.records]
  );

  const monthOptions = useMemo(
    () => buildMonthOptions(snapshot.records, (r) => r.createdAt),
    [snapshot.records]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;
    const nowMs = Date.now();

    return snapshot.records
      .filter((r) => {
        if (q && !r.normalizedEmail.includes(q) && !r.notes.toLowerCase().includes(q) && !r.recordId.toLowerCase().includes(q)) {
          return false;
        }
        if (sectorFilter !== 'ALL' && r.sectorId !== sectorFilter) return false;
        if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
        if (ageFilter !== 'ALL' && getAgeBucket(r.createdAt, nowMs) !== ageFilter) return false;
        if (monthFilter !== 'ALL' && getMonthKey(r.createdAt) !== monthFilter) return false;
        const createdTime = new Date(r.createdAt).getTime();
        if (fromTime && !Number.isNaN(createdTime) && createdTime < fromTime) return false;
        if (toTime && !Number.isNaN(createdTime) && createdTime > toTime) return false;
        return true;
      })
      .sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        return sortOrder === 'newest' ? -diff : diff;
      });
  }, [snapshot.records, search, sectorFilter, statusFilter, ageFilter, monthFilter, dateFrom, dateTo, sortOrder]);

  const monthGroups = useMemo(
    () => groupItemsByMonth(filtered, (r) => r.createdAt),
    [filtered]
  );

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
    () => filtered.map((r) => r.recordId).filter(Boolean),
    [filtered]
  );
  const deletablePageIds = useMemo(
    () => paginated.map((r) => r.recordId).filter(Boolean),
    [paginated]
  );

  const allPageSelected =
    deletablePageIds.length > 0 && deletablePageIds.every((id) => selectedIds.has(id));
  const selectedInFiltered = deletableFilteredIds.filter((id) => selectedIds.has(id));

  const toggleSelectOne = (recordId: string) => {
    if (!recordId) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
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
    if (!isAdmin || !onDeleteRecords || ids.length === 0) return;
    onDeleteRecords(ids, label);
  };

  const handleExportCsv = () => {
    if (!canExportCsv) {
      onRequirePro?.('CSV export of Contact Records');
      return;
    }
    const headers = [
      'Record_ID',
      'Email',
      'Normalized_Email',
      'Sector_ID',
      'Sector_Name',
      'Notes',
      'Status',
      'Created_At',
      'Created_By',
      'Created_By_Email',
      'Updated_At',
    ];
    const rows = filtered.map((r) => [
      r.recordId,
      r.email,
      r.normalizedEmail,
      r.sectorId,
      r.sectorName,
      r.notes,
      r.status,
      r.createdAt,
      r.createdBy,
      r.createdByEmail,
      r.updatedAt,
    ]);
    const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `email_records_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const renderRecordRow = (rec: SheetEmailRecord) => {
    const checked = Boolean(rec.recordId && selectedIds.has(rec.recordId));
    return (
      <tr key={rec.recordId} className={`transition-colors ${checked ? 'bg-red-50/40' : 'hover:bg-slate-50'}`}>
        {isAdmin && (
          <td className="w-10 pl-5 pr-2 py-3">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggleSelectOne(rec.recordId)}
              aria-label={`Select record ${rec.recordId}`}
              className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
            />
          </td>
        )}
        <td className={`${isAdmin ? 'px-3' : 'px-5'} py-3 font-mono text-xs text-slate-500 whitespace-nowrap`}>
          {rec.recordId}
        </td>
        <td className="px-4 py-3">
          <p className="font-mono text-xs font-medium text-slate-900">
            {rec.normalizedEmail}
          </p>
          {rec.notes && (
            <p className="mt-0.5 max-w-xs truncate text-xs text-slate-500">
              {rec.notes}
            </p>
          )}
        </td>
        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
          {rec.sectorName}
        </td>
        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
          {rec.createdBy}
        </td>
        <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
          {formatDateTime(rec.createdAt)}
        </td>
        <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
          <span
            className={
              rec.status === 'ACTIVE' ? 'text-emerald-700' : 'text-amber-700'
            }
          >
            {rec.status}
          </span>
        </td>
        <td className="px-5 py-3 text-right whitespace-nowrap">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => onViewRecord(rec)}
              aria-label={`View record ${rec.recordId}`}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <Eye className="h-4 w-4" />
            </button>
            {rec.status === 'ACTIVE' ? (
              <button
                type="button"
                onClick={() => onArchiveRecord(rec)}
                aria-label={`Archive record ${rec.recordId}`}
                className="rounded-md p-1.5 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
              >
                <Archive className="h-4 w-4" />
              </button>
            ) : currentUser.role === 'ADMIN' ? (
              <button
                type="button"
                onClick={() => onRestoreRecord(rec)}
                aria-label={`Restore record ${rec.recordId}`}
                className="rounded-md p-1.5 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            ) : null}
            {isAdmin && (
              <button
                type="button"
                onClick={() => handleDeleteSelection([rec.recordId], rec.normalizedEmail)}
                aria-label={`Delete record ${rec.recordId}`}
                className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-5">
      {/* Filters */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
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
              placeholder="Search contact email, record ID, or notes..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter by sector"
              value={sectorFilter}
              onChange={(e) => {
                setSectorFilter(e.target.value);
                resetSelectionAndPage();
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              <option value="ALL">All Departments</option>
              {snapshot.sectors.map((s) => (
                <option key={s.sectorId} value={s.sectorId}>
                  {s.sectorName}
                  {s.status === 'INACTIVE' ? ' (Inactive)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                resetSelectionAndPage();
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                resetSelectionAndPage();
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-1 flex justify-end">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={canExportCsv && filtered.length === 0}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              title={canExportCsv ? 'Export filtered rows to CSV' : 'Pro feature: Upgrade to export CSV'}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {canExportCsv ? 'CSV' : 'CSV (Pro)'}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(['ALL', 'ACTIVE', 'ARCHIVED'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => {
                  setStatusFilter(status);
                  resetSelectionAndPage();
                }}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status === 'ALL' ? 'All Records' : status === 'ACTIVE' ? 'Active' : 'Archived'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-slate-500 tabular-nums">
              {filtered.length} matching record{filtered.length === 1 ? '' : 's'}
            </span>
            <select
              aria-label="Sort order"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest')}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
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
                    : 'Selected email records'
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
          <p className="text-sm font-medium text-slate-800">No records match the current filters</p>
          <p className="mt-1 text-xs text-slate-500">
            Archived records remain searchable here and continue to reserve their contact-department assignment.
          </p>
        </section>
      ) : viewMode === 'monthly' ? (
        <div className="space-y-3">
          {monthGroups.map((group) => {
            const expanded = expandedMonths.has(group.key);
            const groupIds = group.items.map((r) => r.recordId).filter(Boolean);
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
                      ({group.items.length} record{group.items.length === 1 ? '' : 's'})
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
                                aria-label={`Select all records in ${group.label}`}
                                className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
                              />
                            </th>
                          )}
                          <th className={`${isAdmin ? 'px-3' : 'px-5'} py-2.5`}>Record ID</th>
                          <th className="px-4 py-2.5">Contact Email</th>
                          <th className="px-4 py-2.5">Department</th>
                          <th className="px-4 py-2.5">Assigned By</th>
                          <th className="px-4 py-2.5">Created</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-5 py-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {group.items.map(renderRecordRow)}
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
                        aria-label="Select all records on this page"
                        className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
                      />
                    </th>
                  )}
                  <th className={`${isAdmin ? 'px-3' : 'px-5'} py-3`}>Record ID</th>
                  <th className="px-4 py-3">Contact Email</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Assigned By</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map(renderRecordRow)}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3.5 text-xs text-slate-500">
            <span className="tabular-nums">
              Page {safePage} of {totalPages}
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
