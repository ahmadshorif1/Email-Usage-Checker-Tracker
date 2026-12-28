import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';

interface PromoCountdownProps {
  endsAt: string;
  compact?: boolean;
}

interface TimeRemaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

function getTimeRemaining(endsAtMs: number): TimeRemaining {
  const totalMs = Math.max(0, endsAtMs - Date.now());
  const totalSeconds = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, totalMs };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export const PromoCountdown: React.FC<PromoCountdownProps> = ({ endsAt, compact = false }) => {
  const endsAtMs = Date.parse(endsAt);
  const [remaining, setRemaining] = useState<TimeRemaining>(() =>
    Number.isFinite(endsAtMs) ? getTimeRemaining(endsAtMs) : { days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: 0 }
  );

  useEffect(() => {
    if (!Number.isFinite(endsAtMs)) return;
    setRemaining(getTimeRemaining(endsAtMs));
    const timer = window.setInterval(() => {
      const next = getTimeRemaining(endsAtMs);
      setRemaining(next);
      if (next.totalMs <= 0) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [endsAtMs]);

  if (!Number.isFinite(endsAtMs) || remaining.totalMs <= 0) {
    return null;
  }

  const units = [
    { label: 'Days', value: pad(remaining.days) },
    { label: 'Hrs', value: pad(remaining.hours) },
    { label: 'Min', value: pad(remaining.minutes) },
    { label: 'Sec', value: pad(remaining.seconds) },
  ];

  if (compact) {
    return (
      <div className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-white">
        <Clock className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-blue-100 whitespace-nowrap">
          Ends in
        </span>
        <div className="flex items-center gap-1 font-mono text-sm font-extrabold tabular-nums text-amber-300">
          {units.map((u, idx) => (
            <React.Fragment key={u.label}>
              <span title={u.label}>{u.value}{u.label === 'Days' ? 'd' : u.label === 'Hrs' ? 'h' : u.label === 'Min' ? 'm' : 's'}</span>
              {idx < units.length - 1 && <span className="text-white/40">:</span>}
            </React.Fragment>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl border border-white/20 bg-white/10 p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-300">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Offer Ends In
        </span>
        <span className="text-[11px] font-medium text-blue-100">Jan 15, 2027</span>
      </div>
      <div className="grid grid-cols-4 gap-2 text-center">
        {units.map((u) => (
          <div
            key={u.label}
            className="rounded-lg bg-slate-950/35 border border-white/15 py-2 px-1"
          >
            <p className="font-mono text-lg font-extrabold leading-none text-white tabular-nums">
              {u.value}
            </p>
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-blue-200">
              {u.label}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};
