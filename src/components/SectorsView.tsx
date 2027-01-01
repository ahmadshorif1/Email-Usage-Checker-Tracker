import React, { useMemo, useState } from 'react';
import { FolderOpen, Pencil, Plus, Power, X } from 'lucide-react';
import { DatabaseSnapshot, SectorStatus, SheetSector } from '../types';
import { formatDateTime } from '../lib/validation';

interface SectorsViewProps {
  snapshot: DatabaseSnapshot;
  onCreateSector: (name: string, description: string) => void;
  onUpdateSector: (sector: SheetSector, name: string, description: string, status: SectorStatus) => void;
  onViewSectorRecords: (sectorId: string) => void;
}

export const SectorsView: React.FC<SectorsViewProps> = ({
  snapshot,
  onCreateSector,
  onUpdateSector,
  onViewSectorRecords,
}) => {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editing, setEditing] = useState<SheetSector | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const recordCounts = useMemo(() => {
    const map = new Map<string, number>();
    snapshot.records.forEach((r) => {
      map.set(r.sectorId, (map.get(r.sectorId) || 0) + 1);
    });
    return map;
  }, [snapshot.records]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = newName.trim();
    if (!trimmed) {
      setFormError('Sector name is required.');
      return;
    }
    if (snapshot.sectors.some((s) => s.normalizedSectorName === trimmed.toLowerCase().replace(/\s+/g, ' '))) {
      setFormError(`A sector named "${trimmed}" already exists.`);
      return;
    }
    onCreateSector(trimmed, newDesc.trim());
    setNewName('');
    setNewDesc('');
  };

  const startEdit = (sector: SheetSector) => {
    setEditing(sector);
    setEditName(sector.sectorName);
    setEditDesc(sector.description);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editName.trim()) return;
    onUpdateSector(editing, editName.trim(), editDesc.trim(), editing.status);
    setEditing(null);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Create New Department</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Department names must be unique. Departments containing records are deactivated rather than deleted.
        </p>

        <form onSubmit={handleCreate} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label htmlFor="sector-name" className="block text-xs font-medium text-slate-700">
              Department Name <span className="text-red-700">*</span>
            </label>
            <input
              id="sector-name"
              type="text"
              maxLength={80}
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setFormError(null);
              }}
              placeholder="e.g., LinkedIn Outreach"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="md:col-span-6">
            <label htmlFor="sector-desc" className="block text-xs font-medium text-slate-700">
              Description
            </label>
            <input
              id="sector-desc"
              type="text"
              maxLength={240}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Brief note about what contacts or projects belong in this department"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex items-end md:col-span-2">
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Department
            </button>
          </div>
        </form>
        {formError && <p className="mt-2 text-xs font-medium text-red-700">{formError}</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-5 py-3">Sector</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3 text-right">Records</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.sectors.map((sector) => {
                const count = recordCounts.get(sector.sectorId) || 0;
                const isEditingRow = editing?.sectorId === sector.sectorId;
                return (
                  <tr key={sector.sectorId} className="transition-colors hover:bg-slate-50">
                    <td className="px-5 py-3">
                      {isEditingRow ? (
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full rounded border border-blue-500 px-2 py-1 text-xs text-slate-900"
                        />
                      ) : (
                        <div>
                          <p className="font-semibold text-slate-900">{sector.sectorName}</p>
                          <p className="font-mono text-xs text-slate-400">{sector.sectorId}</p>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {isEditingRow ? (
                        <input
                          type="text"
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          className="w-full rounded border border-blue-500 px-2 py-1 text-xs text-slate-900"
                        />
                      ) : (
                        sector.description || '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-medium text-slate-800 tabular-nums">
                      {count}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                      <span
                        className={
                          sector.status === 'ACTIVE' ? 'text-emerald-700' : 'text-slate-500'
                        }
                      >
                        {sector.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(sector.updatedAt)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      {isEditingRow ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleSaveEdit}
                            className="rounded-md bg-blue-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-800"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            aria-label="Cancel editing"
                            className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onViewSectorRecords(sector.sectorId)}
                            title="View sector records"
                            aria-label={`View records in ${sector.sectorName}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <FolderOpen className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(sector)}
                            title="Edit sector"
                            aria-label={`Edit ${sector.sectorName}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSector(
                                sector,
                                sector.sectorName,
                                sector.description,
                                sector.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
                              )
                            }
                            title={sector.status === 'ACTIVE' ? 'Deactivate sector' : 'Activate sector'}
                            aria-label={
                              sector.status === 'ACTIVE'
                                ? `Deactivate ${sector.sectorName}`
                                : `Activate ${sector.sectorName}`
                            }
                            className={`rounded-md p-1.5 ${
                              sector.status === 'ACTIVE'
                                ? 'text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                                : 'text-emerald-700 hover:bg-emerald-50'
                            }`}
                          >
                            <Power className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
