import React, { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  RefreshCw,
  Save,
} from 'lucide-react';
import { DatabaseSnapshot, SheetSetting } from '../types';
import {
  APPS_SCRIPT_FILES,
  DEPLOYMENT_STEPS,
  QUOTA_NOTES,
} from '../lib/appsScriptBundle';
import { normalizeEmail } from '../lib/validation';

interface SettingsViewProps {
  snapshot: DatabaseSnapshot;
  onSaveSetting: (setting: SheetSetting, value: string) => void;
  onUpdateSheetViewers?: (emails: string[], targetEmail: string, grant: boolean) => void;
  onSwitchSpreadsheet: () => void;
  onRepairSchema: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  snapshot,
  onSaveSetting,
  onUpdateSheetViewers,
  onSwitchSpreadsheet,
  onRepairSchema,
}) => {
  const [activeTab, setActiveTab] = useState<'database' | 'appsscript' | 'deployment'>('database');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [selectedFile, setSelectedFile] = useState(APPS_SCRIPT_FILES[0].filename);
  const [copied, setCopied] = useState(false);

  const currentFile =
    APPS_SCRIPT_FILES.find((f) => f.filename === selectedFile) || APPS_SCRIPT_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentFile.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored if blocked by browser policy.
    }
  };

  const handleDownload = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
        {[
          { id: 'database', label: 'Database & Settings' },
          { id: 'appsscript', label: 'Apps Script Source Files' },
          { id: 'deployment', label: 'Deployment & Future EXE' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as typeof activeTab)}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'database' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                  <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {snapshot.spreadsheetTitle}
                  </h2>
                  <p className="mt-0.5 break-all font-mono text-xs text-slate-500">
                    {snapshot.spreadsheetId}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {snapshot.spreadsheetUrl && (
                  <a
                    href={snapshot.spreadsheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Open in Google Sheets
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={onRepairSchema}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Verify Schema
                </button>
                <button
                  type="button"
                  onClick={onSwitchSpreadsheet}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Switch Spreadsheet
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Sheet Button Access Permissions
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Control which regular <span className="font-mono text-slate-700">USER</span> accounts can see the <span className="font-semibold text-slate-700">Sheet</span> link button in the top header. Administrators always have access.
            </p>
            {(() => {
              const rawAllowed =
                snapshot.settings.find((s) => s.key === 'SHEET_VIEWER_EMAILS')?.value || '';
              const allowedList = rawAllowed
                .split(',')
                .map((e) => normalizeEmail(e))
                .filter(Boolean);
              const allowedSet = new Set(allowedList);
              const regularUsers = snapshot.users.filter((u) => u.role !== 'ADMIN');

              if (regularUsers.length === 0) {
                return (
                  <p className="mt-4 border-t border-slate-100 pt-4 text-xs text-slate-500">
                    No regular USER accounts are registered yet. All non-admin users are hidden from the Sheet button by default.
                  </p>
                );
              }

              return (
                <>
                  <p className="mt-3 text-xs text-slate-500">
                    Regular users cannot request access to the spreadsheet. Toggle a user to <span className="font-semibold text-emerald-700">Allowed</span> only if you choose to share the Sheet link with them (and share the file as Viewer in Google Drive).
                  </p>
                  <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                    {regularUsers.map((u) => {
                      const isAllowed = allowedSet.has(normalizeEmail(u.googleEmail));
                      return (
                        <div
                          key={u.userId}
                          className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {u.displayName || u.googleEmail}
                            </p>
                            <p className="truncate font-mono text-xs text-slate-500">
                              {u.googleEmail} · {u.status}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (!onUpdateSheetViewers) return;
                              const norm = normalizeEmail(u.googleEmail);
                              const next = isAllowed
                                ? allowedList.filter((e) => e !== norm)
                                : Array.from(new Set([...allowedList, norm]));
                              onUpdateSheetViewers(next, norm, !isAllowed);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              isAllowed
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {isAllowed ? (
                              <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                Allowed
                              </>
                            ) : (
                              <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                Hidden
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900">Application Settings</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Non-sensitive settings stored in the <span className="font-mono text-slate-700">Settings</span> worksheet.
            </p>
            <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
              {snapshot.settings
                .filter(
                  (s) => s.key !== 'SHEET_VIEWER_EMAILS' && s.key !== 'SHEET_REQUEST_EMAILS'
                )
                .map((setting) => {
                const value = drafts[setting.key] ?? setting.value;
                const changed = value !== setting.value;
                return (
                  <div
                    key={setting.key}
                    className="grid grid-cols-1 gap-3 py-4 md:grid-cols-12 md:items-center"
                  >
                    <div className="md:col-span-5">
                      <p className="font-mono text-xs font-semibold text-slate-900">{setting.key}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{setting.description}</p>
                    </div>
                    <div className="md:col-span-5">
                      <input
                        type="text"
                        aria-label={setting.key}
                        value={value}
                        onChange={(e) =>
                          setDrafts((prev) => ({ ...prev, [setting.key]: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div className="flex justify-end md:col-span-2">
                      <button
                        type="button"
                        disabled={!changed}
                        onClick={() => {
                          onSaveSetting(setting, value);
                          setDrafts((prev) => {
                            const next = { ...prev };
                            delete next[setting.key];
                            return next;
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        Save
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'appsscript' && (
        <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-4 xl:col-span-4">
            <h2 className="px-2 text-sm font-semibold text-slate-900">
              Google Apps Script Files ({APPS_SCRIPT_FILES.length})
            </h2>
            <p className="mt-0.5 px-2 text-xs text-slate-500">
              Ready to copy into script.google.com without hardcoded secrets.
            </p>
            <ul className="mt-3 space-y-1">
              {APPS_SCRIPT_FILES.map((file) => {
                const active = file.filename === currentFile.filename;
                return (
                  <li key={file.filename}>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(file.filename)}
                      className={`w-full rounded-lg px-3 py-2 text-left transition-colors ${
                        active
                          ? 'bg-blue-50 text-blue-800'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-mono text-xs font-semibold">
                        <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {file.filename}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-500">{file.role}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white xl:col-span-8 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
              <div>
                <h3 className="font-mono text-sm font-semibold text-slate-900">
                  {currentFile.filename}
                </h3>
                <p className="text-xs text-slate-500">{currentFile.role}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(currentFile.filename, currentFile.code)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
              </div>
            </div>
            <pre className="max-h-[600px] overflow-auto bg-slate-950 p-5 font-mono text-xs leading-relaxed text-slate-100 rounded-b-xl">
              <code>{currentFile.code}</code>
            </pre>
          </div>
        </section>
      )}

      {activeTab === 'deployment' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-7">
            <h2 className="text-base font-semibold text-slate-900">
              Google Apps Script Deployment Steps
            </h2>
            <ol className="mt-4 space-y-3 text-sm text-slate-700">
              {DEPLOYMENT_STEPS.map((step, idx) => (
                <li key={idx} className="flex gap-3">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 font-mono text-xs font-semibold text-slate-700">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>

            <div className="mt-6 border-t border-slate-100 pt-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Future Windows EXE Compatibility (Tauri)
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Business logic, validation, and database operations are cleanly separated from React presentation components. In a future release, the same frontend can be wrapped inside Tauri while connecting to the exact same Google Sheets database and Google Apps Script backend with no second database.
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-5">
            <h2 className="text-base font-semibold text-slate-900">Google Free-Tier Quotas</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Practical limits for small-team operation on Google&apos;s free tier.
            </p>
            <dl className="mt-4 divide-y divide-slate-100 border-t border-slate-100 text-xs">
              {QUOTA_NOTES.map((q) => (
                <div key={q.item} className="py-3">
                  <dt className="font-semibold text-slate-900">{q.item}</dt>
                  <dd className="mt-0.5 text-slate-600">{q.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      )}
    </div>
  );
};
