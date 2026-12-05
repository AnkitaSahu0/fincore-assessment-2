import React from 'react';

const STATUS_STYLES: Record<string, string> = {
  SETTLED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  SUCCEEDED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  MATCHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RESOLVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  RESOLVED_REFUNDED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ACTIVE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PROCESSED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  OPEN: 'bg-amber-50 text-amber-800 border-amber-200',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  PROCESSING: 'bg-blue-50 text-blue-700 border-blue-200',
  REQUIRES_CONFIRMATION: 'bg-blue-50 text-blue-700 border-blue-200',
  UNDER_REVIEW: 'bg-blue-50 text-blue-700 border-blue-200',
  ACKNOWLEDGED: 'bg-slate-100 text-slate-700 border-slate-200',
  DUPLICATE_IGNORED: 'bg-slate-100 text-slate-700 border-slate-200',
  FAILED: 'bg-rose-50 text-rose-700 border-rose-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  FROZEN: 'bg-rose-50 text-rose-700 border-rose-200',
  REVERSED: 'bg-purple-50 text-purple-700 border-purple-200',
  REFUNDED: 'bg-purple-50 text-purple-700 border-purple-200',
  MISMATCH_AMOUNT: 'bg-rose-50 text-rose-700 border-rose-200',
  MISSING_INTERNAL: 'bg-rose-50 text-rose-700 border-rose-200',
  CRITICAL: 'bg-rose-50 text-rose-700 border-rose-200',
  HIGH: 'bg-orange-50 text-orange-700 border-orange-200',
  MEDIUM: 'bg-amber-50 text-amber-800 border-amber-200',
  LOW: 'bg-slate-100 text-slate-700 border-slate-200',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_STYLES[status] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}
