import React from 'react';

export const ListSkeleton: React.FC<{ rows?: number; compact?: boolean }> = ({
  rows = 4,
  compact = false,
}) => (
  <div className="space-y-2.5" aria-busy="true" aria-label="読み込み中">
    {Array.from({ length: rows }).map((_, idx) => (
      <div
        key={idx}
        className={`rounded-xl border border-slate-200 bg-white ${compact ? 'p-3' : 'p-4'} space-y-2.5`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="h-4 w-44 rounded bg-slate-200/80 animate-pulse" />
          <div className="h-4 w-20 rounded bg-slate-100 animate-pulse" />
        </div>
        <div className="h-3.5 w-3/4 rounded bg-slate-100 animate-pulse" />
        {!compact && <div className="h-3 w-1/2 rounded bg-slate-100 animate-pulse" />}
      </div>
    ))}
  </div>
);

export const CardGridSkeleton: React.FC<{ cards?: number; colsClassName?: string }> = ({
  cards = 4,
  colsClassName = 'grid grid-cols-1 md:grid-cols-2 gap-3',
}) => (
  <div className={colsClassName} aria-busy="true" aria-label="読み込み中">
    {Array.from({ length: cards }).map((_, idx) => (
      <div key={idx} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="h-3.5 w-24 rounded bg-slate-200/80 animate-pulse" />
          <div className="h-3.5 w-14 rounded bg-slate-100 animate-pulse" />
        </div>
        <div className="h-4 w-2/3 rounded bg-slate-200/70 animate-pulse" />
        <div className="h-3 w-full rounded bg-slate-100 animate-pulse" />
        <div className="h-3 w-4/5 rounded bg-slate-100 animate-pulse" />
      </div>
    ))}
  </div>
);

export const StatPillSkeleton: React.FC<{ widthClassName?: string }> = ({
  widthClassName = 'w-14',
}) => (
  <span
    className={`inline-block h-4 ${widthClassName} rounded bg-slate-200/80 align-middle animate-pulse`}
    aria-label="読込中"
  />
);
