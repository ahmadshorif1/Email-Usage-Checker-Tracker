import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  ApiResponse,
  CheckResultData,
  DatabaseSnapshot,
  SheetEmailRecord,
  SheetUser,
} from '../types';
import { formatDateTime, normalizeEmail, validateEmail } from '../lib/validation';

interface EmailCheckerViewProps {
  snapshot: DatabaseSnapshot;
  currentUser: SheetUser;
  initialEmail?: string;
  initialSectorId?: string;
  onCheckEmail: (email: string, sectorId: string, notes: string) => Promise<ApiResponse<CheckResultData>>;
  onRequestRegister: (data: CheckResultData) => Promise<void>;
  onViewRecord: (record: SheetEmailRecord) => void;
  externalResult?: ApiResponse<CheckResultData> | null;
  onClearExternalResult?: () => void;
}

export const EmailCheckerView: React.FC<EmailCheckerViewProps> = ({
  snapshot,
  initialEmail = '',
  initialSectorId = '',
  onCheckEmail,
  onRequestRegister,
  onViewRecord,
  externalResult,
  onClearExternalResult,
}) => {
  const activeSectors = useMemo(
    () => snapshot.sectors.filter((s) => s.status === 'ACTIVE'),
    [snapshot.sectors]
  );

  const [email, setEmail] = useState(initialEmail);
  const [sectorId, setSectorId] = useState(initialSectorId || activeSectors[0]?.sectorId || '');
  const [notes, setNotes] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiResponse<CheckResultData> | null>(null);

  useEffect(() => {
    if (initialEmail) setEmail(initialEmail);
    if (initialSectorId) setSectorId(initialSectorId);
  }, [initialEmail, initialSectorId]);

  useEffect(() => {
    if (!sectorId && activeSectors.length > 0) {
      setSectorId(activeSectors[0].sectorId);
    }
  }, [activeSectors, sectorId]);

  useEffect(() => {
    if (externalResult) {
      setResult(externalResult);
    }
  }, [externalResult]);

  const normalizedPreview = useMemo(() => normalizeEmail(email), [email]);

  const otherSectorUsages = useMemo(() => {
    if (!normalizedPreview || !result?.data) return [];
    return snapshot.records.filter(
      (r) => r.normalizedEmail === result.data!.normalizedEmail
    );
  }, [normalizedPreview, result, snapshot.records]);

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setResult(null);
    onClearExternalResult?.();

    const validation = validateEmail(email);
    if (!validation.valid) {
      setFormError(validation.error || 'Please enter a valid email address.');
      return;
    }
    if (!sectorId) {
      setFormError('Please select a usage sector.');
      return;
    }

    setIsChecking(true);
    try {
      const response = await onCheckEmail(email.trim(), sectorId, notes.trim());
      setResult(response);
    } finally {
      setIsChecking(false);
    }
  };

  const handleClear = () => {
    setEmail('');
    setNotes('');
    setFormError(null);
    setResult(null);
    onClearExternalResult?.();
    if (activeSectors.length > 0) {
      setSectorId(activeSectors[0].sectorId);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Check form */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-6">
        <h2 className="text-lg font-semibold text-slate-900">Look Up Contact Assignment</h2>
        <p className="mt-1 text-sm text-slate-600">
          Verifies live against <span className="font-mono text-xs text-slate-900">Email_Records</span>. The same contact can be assigned across multiple departments, with one entry per department to avoid double outreach.
        </p>

        <form onSubmit={handleCheck} className="mt-6 space-y-5" noValidate>
          <div>
            <label htmlFor="checker-email" className="block text-sm font-medium text-slate-800">
              Email Address <span className="text-red-700">*</span>
            </label>
            <input
              id="checker-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setFormError(null);
              }}
              placeholder="example@gmail.com"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Trimmed and lowercased only. Gmail dots and plus-addressing (+tag) are strictly preserved.
            </p>
          </div>

          <div>
            <label htmlFor="checker-sector" className="block text-sm font-medium text-slate-800">
              Department / Sector <span className="text-red-700">*</span>
            </label>
            <select
              id="checker-sector"
              value={sectorId}
              onChange={(e) => {
                setSectorId(e.target.value);
                setFormError(null);
              }}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {activeSectors.length === 0 ? (
                <option value="">No active departments available</option>
              ) : (
                activeSectors.map((sector) => (
                  <option key={sector.sectorId} value={sector.sectorId}>
                    {sector.sectorName}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="checker-notes" className="block text-sm font-medium text-slate-800">
              Notes <span className="text-xs font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="checker-notes"
              rows={3}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contact owner, client project, department note, or campaign reference..."
              className="mt-1.5 w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            <p className="mt-1 text-right text-xs text-slate-400 tabular-nums">
              {notes.length}/500
            </p>
          </div>

          {formError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={isChecking || activeSectors.length === 0}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {isChecking ? 'Checking Google Sheets...' : 'Look Up Contact'}
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={isChecking}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Clear Form
            </button>
          </div>
        </form>
      </section>

      {/* Result panel */}
      <div className="flex flex-col gap-6 xl:col-span-6">
        {isChecking && (
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center gap-3">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-200 border-t-blue-700" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Verifying against database</h3>
                <p className="text-xs text-slate-500">
                  Reading authorized users, active sectors, and email records from Google Sheets...
                </p>
              </div>
            </div>
          </section>
        )}

        {!isChecking && !result && (
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h3 className="text-base font-semibold text-slate-900">Department Assignment Rules</h3>
            <p className="mt-1 text-sm text-slate-600">
              Every assignment verifies directly against Google Sheets before saving to keep department records unique.
            </p>
            <dl className="mt-5 divide-y divide-slate-100 border-t border-slate-100 text-sm">
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-slate-700">Same Contact + Same Department</dt>
                <dd className="text-xs font-semibold text-red-700">Already Assigned</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-slate-700">Same Contact + Different Department</dt>
                <dd className="text-xs font-semibold text-emerald-700">Allowed</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-slate-700">New Contact + Any Active Department</dt>
                <dd className="text-xs font-semibold text-emerald-700">Allowed</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-slate-700">Archived Department Record</dt>
                <dd className="text-xs font-semibold text-amber-700">Remains Reserved</dd>
              </div>
            </dl>
          </section>
        )}

        {!isChecking && result?.status === 'AVAILABLE' && result.data && (
          <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Ready to Assign</h3>
                <p className="mt-1 text-sm text-slate-700">
                  This contact email is not yet assigned in the selected department.
                </p>
              </div>
            </div>

            <dl className="mt-5 divide-y divide-emerald-100 rounded-lg border border-emerald-200/80 bg-white px-4 text-sm">
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-slate-500">Email</dt>
                <dd className="break-all font-mono text-xs font-semibold text-slate-900">
                  {result.data.normalizedEmail}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-slate-500">Department</dt>
                <dd className="text-xs font-semibold text-slate-900">{result.data.sectorName}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-slate-500">Date Checked</dt>
                <dd className="font-mono text-xs text-slate-700 tabular-nums">
                  {formatDateTime(result.data.checkedAt)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-slate-500">Checked By</dt>
                <dd className="text-xs text-slate-700">{result.data.checkedBy}</dd>
              </div>
              {result.data.notes && (
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Notes</dt>
                  <dd className="max-w-xs text-right text-xs text-slate-700">{result.data.notes}</dd>
                </div>
              )}
            </dl>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onRequestRegister(result.data!)}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-800 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Save Contact Record
              </button>
              <span className="text-xs text-slate-600">
                Requires confirmation before saving to Google Sheets.
              </span>
            </div>
          </section>
        )}

        {!isChecking && result?.status === 'DUPLICATE' && result.data && (
          <section className="rounded-xl border border-red-200 bg-red-50/40 p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Already Assigned in Department</h3>
                <p className="mt-1 text-sm text-slate-700">
                  This contact email is already assigned to this department.
                </p>
              </div>
            </div>

            {result.data.existingRecord && (
              <dl className="mt-5 divide-y divide-red-100 rounded-lg border border-red-200/80 bg-white px-4 text-sm">
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Email</dt>
                  <dd className="break-all font-mono text-xs font-semibold text-slate-900">
                    {result.data.existingRecord.normalizedEmail}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Assigned Department</dt>
                  <dd className="text-xs font-semibold text-slate-900">
                    {result.data.existingRecord.sectorName}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Assigned Date</dt>
                  <dd className="font-mono text-xs text-slate-700 tabular-nums">
                    {formatDateTime(result.data.existingRecord.createdAt)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Assigned By</dt>
                  <dd className="text-xs text-slate-700">
                    {result.data.existingRecord.createdBy} ({result.data.existingRecord.createdByEmail})
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-3">
                  <dt className="text-slate-500">Current Status</dt>
                  <dd className="text-xs font-semibold text-slate-900">
                    {result.data.existingRecord.status}
                  </dd>
                </div>
              </dl>
            )}

            {result.data.existingRecord && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => onViewRecord(result.data!.existingRecord!)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  View Previous Record
                </button>
              </div>
            )}
          </section>
        )}

        {!isChecking && result && (result.status === 'ERROR' || result.status === 'UNAUTHORIZED') && (
          <section className="rounded-xl border border-red-200 bg-red-50 p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
              <div>
                <h3 className="text-base font-semibold text-red-900">
                  {result.status === 'UNAUTHORIZED' ? 'Authorization Error' : 'Unable to Complete Check'}
                </h3>
                <p className="mt-1 text-sm text-red-800">{result.message}</p>
              </div>
            </div>
          </section>
        )}

        {/* Cross-sector usage context */}
        {!isChecking && result?.data && otherSectorUsages.length > 0 && (
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Existing usage for {result.data.normalizedEmail}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Assigned in {otherSectorUsages.length} department{otherSectorUsages.length === 1 ? '' : 's'} so far.
            </p>
            <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
              {otherSectorUsages.map((rec) => (
                <li
                  key={rec.recordId}
                  className="flex items-center justify-between gap-4 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{rec.sectorName}</span>
                    <span className="ml-2 text-slate-500">
                      {rec.status} · {formatDateTime(rec.createdAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onViewRecord(rec)}
                    className="font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    Inspect
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};
