import React, { useMemo, useState } from 'react';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  RotateCcw,
  Search,
} from 'lucide-react';
import { DatabaseSnapshot, RecordStatus, SheetEmailRecord, SheetUser } from '../types';
import { escapeCsvCell, formatDateTime } from '../lib/validation';

interface RecordsViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  initialSectorFilter?: string;
  onViewRecord: (record: SheetEmailRecord) => void;
  onArchiveRecord: (record: SheetEmailRecord) => void;
  onRestoreRecord: (record: SheetEmailRecord) => void;
}

export const RecordsView: React.FC<RecordsViewProps> = ({
  snapshot,
  currentUser,
  initialSectorFilter = 'ALL',
  onViewRecord,
  onArchiveRecord,
  onRestoreRecord,
}) => {
  const [search, setSearch] = useState('');
  const [sectorFilter, setSectorFilter] = useState(initialSectorFilter);
  const [statusFilter, setStatusFilter] = useState<'ALL' | RecordStatus>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);

  const pageSizeSetting = Number(
    snapshot.settings.find((s) => s.key === 'RECORDS_PER_PAGE')?.value || 15
  );
  const pageSize = Number.isFinite(pageSizeSetting) && pageSizeSetting >= 5 ? pageSizeSetting : 15;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59`).getTime() : null;

    return snapshot.records
      .filter((r) => {
        if (q && !r.normalizedEmail.includes(q) && !r.notes.toLowerCase().includes(q) && !r.recordId.toLowerCase().includes(q)) {
          return false;
        }
        if (sectorFilter !== 'ALL' && r.sectorId !== sectorFilter) return false;
        if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
        const createdTime = new Date(r.createdAt).getTime();
        if (fromTime && !Number.isNaN(createdTime) && createdTime < fromTime) return false;
        if (toTime && !Number.isNaN(createdTime) && createdTime > toTime) return false;
        return true;
      })
      .sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        return sortOrder === 'newest' ? -diff : diff;
      });
  }, [snapshot.records, search, sectorFilter, statusFilter, dateFrom, dateTo, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleExportCsv = () => {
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
                setPage(1);
              }}
              placeholder="Search email, record ID, or notes..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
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
                setPage(1);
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
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="md:col-span-1 flex justify-end">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              title="Export filtered rows to CSV"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              CSV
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
                  setPage(1);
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

          <div className="flex items-center gap-3">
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
      </section>

      {/* Table */}
      <section className="rounded-xl border border-slate-200 bg-white">
        {paginated.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-800">No records match the current filters</p>
            <p className="mt-1 text-xs text-slate-500">
              Archived records remain searchable here and continue to reserve their email-sector combination.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Record ID</th>
                    <th className="px-4 py-3">Normalized Email</th>
                    <th className="px-4 py-3">Sector</th>
                    <th className="px-4 py-3">Registered By</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginated.map((rec) => (
                    <tr key={rec.recordId} className="transition-colors hover:bg-slate-50">
                      <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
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
                        </div>
                      </td>
                    </tr>
                  ))}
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
          </>
        )}
      </section>
    </div>
  );
};
