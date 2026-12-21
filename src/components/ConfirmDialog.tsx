import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { ConfirmationState } from '../types';

interface ConfirmDialogProps {
  state: ConfirmationState | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ state, onCancel, onConfirm }) => {
  useEffect(() => {
    if (!state?.isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !state.isProcessing) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [state, onCancel]);

  if (!state?.isOpen) return null;

  const confirmBtnClass =
    state.variant === 'danger'
      ? 'bg-red-700 hover:bg-red-800 text-white'
      : state.variant === 'warning'
      ? 'bg-amber-700 hover:bg-amber-800 text-white'
      : 'bg-blue-700 hover:bg-blue-800 text-white';

  const Icon =
    state.variant === 'danger'
      ? AlertTriangle
      : state.variant === 'warning'
      ? AlertTriangle
      : state.confirmLabel.toLowerCase().includes('register')
      ? CheckCircle2
      : Info;

  const iconColor =
    state.variant === 'danger'
      ? 'text-red-700 bg-red-50'
      : state.variant === 'warning'
      ? 'text-amber-700 bg-amber-50'
      : 'text-blue-700 bg-blue-50';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconColor}`}>
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="confirm-dialog-title" className="text-base font-semibold text-slate-900">
                {state.title}
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{state.description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={state.isProcessing}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {state.details && state.details.length > 0 && (
          <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-4">
            <dl className="space-y-2 text-sm">
              {state.details.map((item) => (
                <div key={item.label} className="flex items-baseline justify-between gap-4">
                  <dt className="shrink-0 text-slate-500">{item.label}</dt>
                  <dd className="truncate text-right font-mono text-xs font-medium text-slate-900">
                    {item.value || '—'}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 px-6 py-4">
          <button
            type="button"
            onClick={onCancel}
            disabled={state.isProcessing}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={state.isProcessing}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 ${confirmBtnClass}`}
          >
            {state.isProcessing
              ? state.variant === 'danger'
                ? 'Deleting...'
                : 'Saving...'
              : state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
