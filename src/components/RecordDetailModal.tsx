import React, { useEffect, useMemo, useState } from 'react';
import { Archive, RotateCcw, Save, X } from 'lucide-react';
import { DatabaseSnapshot, SheetEmailRecord, SheetUser } from '../types';
import { formatDateTime } from '../lib/validation';

interface RecordDetailModalProps {
  record: SheetEmailRecord | null;
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  onClose: () => void;
  onArchive: (record: SheetEmailRecord) => void;
  onRestore: (record: SheetEmailRecord) => void;
  onSaveNotes: (record: SheetEmailRecord, notes: string) => void;
}

export const RecordDetailModal: React.FC<RecordDetailModalProps> = ({
  record,
  snapshot,
  currentUser,
  onClose,
  onArchive,
  onRestore,
  onSaveNotes,
}) => {
  const [notesDraft, setNotesDraft] = useState('');

  useEffect(() => {
    setNotesDraft(record?.notes || '');
  }, [record]);

  useEffect(() => {
    if (!record) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [record, onClose]);

  const usageHistory = useMemo(() => {
    if (!record) return [];
    return snapshot.records.filter((r) => r.normalizedEmail === record.normalizedEmail);
  }, [record, snapshot.records]);

  const emailLogs = useMemo(() => {
    if (!record) return [];
    return snapshot.logs
      .filter((l) => l.email.toLowerCase() === record.normalizedEmail)
      .slice(0, 8);
  }, [record, snapshot.logs]);

  if (!record) return null;

  const notesChanged = notesDraft.trim() !== (record.notes || '').trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-detail-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0">
            <p className="font-mono text-xs text-slate-500">{record.recordId}</p>
            <h2
              id="record-detail-title"
              className="mt-0.5 break-all font-mono text-lg font-bold text-slate-900"
            >
              {record.normalizedEmail}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close record details"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-slate-500">Sector</dt>
              <dd className="mt-0.5 font-semibold text-slate-900">{record.sectorName}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Status</dt>
              <dd
                className={`mt-0.5 font-semibold ${
                  record.status === 'ACTIVE' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {record.status}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Assigned At</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800 tabular-nums">
                {formatDateTime(record.createdAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Last Updated</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800 tabular-nums">
                {formatDateTime(record.updatedAt)}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-slate-500">Assigned By</dt>
              <dd className="mt-0.5 text-xs text-slate-800">
                {record.createdBy} ({record.createdByEmail})
              </dd>
            </div>
          </dl>

          <div className="border-t border-slate-100 pt-5">
            <label htmlFor="detail-notes" className="block text-xs font-semibold text-slate-700">
              Notes
            </label>
            <textarea
              id="detail-notes"
              rows={2}
              maxLength={500}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            {notesChanged && (
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => onSaveNotes(record, notesDraft)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Notes
                </button>
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Cross-Department Assignment History ({usageHistory.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              All departments where this exact contact email is currently assigned.
            </p>
            <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
              {usageHistory.map((item) => (
                <li key={item.recordId} className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{item.sectorName}</span>
                    <span className="ml-2 text-slate-500">{item.recordId}</span>
                  </div>
                  <span
                    className={
                      item.status === 'ACTIVE'
                        ? 'font-medium text-emerald-700'
                        : 'font-medium text-amber-700'
                    }
                  >
                    {item.status} · {formatDateTime(item.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {emailLogs.length > 0 && (
            <div className="border-t border-slate-100 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">Recent Audit Events</h3>
              <ul className="mt-2 divide-y divide-slate-100 text-xs">
                {emailLogs.map((log) => (
                  <li key={log.logId} className="flex items-baseline justify-between gap-4 py-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="ml-2 text-slate-500">
                        {log.sectorName} · {log.result} · {log.userEmail}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-slate-400 tabular-nums">
                      {formatDateTime(log.timestamp)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
          <div>
            {record.status === 'ACTIVE' ? (
              <button
                type="button"
                onClick={() => onArchive(record)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-800 hover:bg-amber-50"
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archive Record
              </button>
            ) : currentUser.role === 'ADMIN' ? (
              <button
                type="button"
                onClick={() => onRestore(record)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Restore Record
              </button>
            ) : (
              <span className="text-xs text-slate-500">
                Archived records stay reserved and can only be restored by an administrator.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
