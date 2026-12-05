'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, formatCurrency } from '@/lib/api';

interface TransferItem {
  id: string;
  amount: string;
  currency: string;
  status: string;
  reference_code: string | null;
}

interface DisputeItem {
  id: string;
  reason_code: string;
  description: string;
  disputed_amount: string;
  currency: string;
  status: string;
  resolution_notes: string | null;
  created_at: string;
}

export default function DisputesPage() {
  const qc = useQueryClient();
  const [transferId, setTransferId] = useState('');
  const [reasonCode, setReasonCode] = useState('INCORRECT_AMOUNT');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const transfersQuery = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiFetch<TransferItem[]>('/transfers?limit=25'),
  });
  const disputesQuery = useQuery({
    queryKey: ['disputes'],
    queryFn: () => apiFetch<DisputeItem[]>('/disputes'),
  });

  const settledTransfers = (transfersQuery.data ?? []).filter((t) => t.status === 'SETTLED');
  const selectedTransferId = transferId || settledTransfers[0]?.id || '';

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/disputes', {
        method: 'POST',
        body: JSON.stringify({ transferId: selectedTransferId, reasonCode, description }),
      }),
    onSuccess: () => {
      setDescription('');
      setError(null);
      qc.invalidateQueries({ queryKey: ['disputes'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to submit dispute'),
  });

  return (
    <AppShell title="Disputes & Chargebacks" subtitle="Raise disputes on settled transfers for support & ops review">
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 shadow-sm h-fit">
          <h2 className="text-base font-semibold text-slate-900 mb-4">Open New Dispute</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Settled Transfer</label>
              <select
                value={selectedTransferId}
                onChange={(e) => setTransferId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {settledTransfers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.reference_code || t.id.slice(0, 8)} — {formatCurrency(t.amount, t.currency)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason Code</label>
              <select
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="INCORRECT_AMOUNT">Incorrect Amount</option>
                <option value="UNAUTHORIZED_ACTIVITY">Unauthorized Activity</option>
                <option value="DUPLICATE_CHARGE">Duplicate Charge</option>
                <option value="SERVICE_NOT_RECEIVED">Service Not Received</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Details (min 10 chars)</label>
              <textarea
                rows={3}
                required
                minLength={10}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the discrepancy for operations investigation..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            {error && <p className="text-xs text-rose-600 bg-rose-50 p-2.5 rounded-lg">{error}</p>}
            <button
              type="submit"
              disabled={createMutation.isPending || !selectedTransferId}
              className="w-full py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <AlertTriangle className="w-4 h-4" /> Submit Dispute
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 space-y-3">
          {(disputesQuery.data ?? []).map((d) => (
            <div key={d.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {d.reason_code.replace(/_/g, ' ')}
                </span>
                <StatusBadge status={d.status} />
              </div>
              <div className="text-lg font-bold tabular-nums text-slate-900 mt-1">
                {formatCurrency(d.disputed_amount, d.currency)}
              </div>
              <p className="text-sm text-slate-700 mt-2">{d.description}</p>
              {d.resolution_notes && (
                <div className="mt-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  Resolution: {d.resolution_notes}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
