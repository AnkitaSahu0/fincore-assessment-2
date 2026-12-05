'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Send } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ReauthModal } from '@/components/ReauthModal';
import { StatusBadge } from '@/components/StatusBadge';
import { ApiError, apiFetch, formatCurrency } from '@/lib/api';

interface WalletItem {
  id: string;
  label: string;
  currency: string;
  availableBalance: string;
}

interface BeneficiaryItem {
  id: string;
  name: string;
  destination_type: string;
  target_account_number: string;
  currency: string;
}

interface TransferItem {
  id: string;
  amount: string;
  fee_amount: string;
  currency: string;
  status: string;
  memo: string | null;
  reference_code: string | null;
  failure_reason: string | null;
  created_at: string;
}

export default function TransfersPage() {
  const qc = useQueryClient();
  const [sourceWalletId, setSourceWalletId] = useState('');
  const [beneficiaryId, setBeneficiaryId] = useState('');
  const [amount, setAmount] = useState('125.00');
  const [memo, setMemo] = useState('Monthly invoice settlement');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [idemKey, setIdemKey] = useState(() => `idem-${Date.now()}`);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [resultBanner, setResultBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => apiFetch<WalletItem[]>('/wallets'),
  });

  const benQuery = useQuery({
    queryKey: ['beneficiaries'],
    queryFn: () => apiFetch<BeneficiaryItem[]>('/wallets/beneficiaries/list'),
  });

  const transfersQuery = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiFetch<TransferItem[]>('/transfers?limit=25'),
  });

  const wallets = walletsQuery.data ?? [];
  const beneficiaries = benQuery.data ?? [];
  const selectedSourceId = sourceWalletId || wallets[0]?.id || '';
  const selectedBenId = beneficiaryId || beneficiaries[0]?.id || '';

  const transferMutation = useMutation({
    mutationFn: (reauthToken?: string) =>
      apiFetch<{
        transferId: string;
        referenceCode?: string;
        status: string;
        amount: string;
        feeAmount: string;
        currency: string;
        idempotentReplay?: boolean;
      }>('/transfers', {
        method: 'POST',
        idempotencyKey: idemKey,
        reauthToken,
        body: JSON.stringify({
          sourceWalletId: selectedSourceId,
          beneficiaryId: selectedBenId,
          amount,
          memo,
          simulateFailure,
        }),
      }),
    onSuccess: (data) => {
      setResultBanner({
        type: 'ok',
        text: `Transfer ${data.status}: ${data.amount} ${data.currency} (Fee: ${data.feeAmount}) · Ref: ${
          data.referenceCode ?? data.transferId
        }`,
      });
      setIdemKey(`idem-${Date.now()}`);
      qc.invalidateQueries({ queryKey: ['wallets'] });
      qc.invalidateQueries({ queryKey: ['transfers'] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthOpen(true);
        return;
      }
      setResultBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Transfer failed',
      });
    },
  });

  return (
    <AppShell title="Simulated Transfers" subtitle="Atomic double-entry transfers with Idempotency-Key protection">
      <ReauthModal
        open={reauthOpen}
        actionScope="HIGH_VALUE_TRANSFER"
        description="Transfers of 5,000.00 or more require fresh password & MFA confirmation."
        onClose={() => setReauthOpen(false)}
        onVerified={(token) => {
          setReauthOpen(false);
          transferMutation.mutate(token);
        }}
      />

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Transfer Form */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 shadow-sm h-fit">
          <h2 className="text-base font-semibold text-slate-900 mb-4">Initiate Transfer</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setResultBanner(null);
              transferMutation.mutate(undefined);
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Source Wallet</label>
              <select
                value={selectedSourceId}
                onChange={(e) => setSourceWalletId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label} — {formatCurrency(w.availableBalance, w.currency)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Beneficiary</label>
              <select
                value={selectedBenId}
                onChange={(e) => setBeneficiaryId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {beneficiaries.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.destination_type === 'INTERNAL_WALLET' ? '0 fee' : '35bps + 0.50 fee'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Amount <span className="text-slate-400">(&gt;= 5,000 triggers MFA re-auth)</span>
              </label>
              <input
                type="text"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Memo</label>
              <input
                type="text"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Idempotency-Key</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={idemKey}
                  onChange={(e) => setIdemKey(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setIdemKey(`idem-${Date.now()}`)}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-xs hover:bg-slate-50"
                  title="Generate fresh key"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={simulateFailure}
                onChange={(e) => setSimulateFailure(e.target.checked)}
                className="rounded border-slate-300"
              />
              Simulate clearing failure (verifies failed state without debiting ledger)
            </label>

            {resultBanner && (
              <div
                className={`p-3 rounded-lg text-xs ${
                  resultBanner.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {resultBanner.text}
              </div>
            )}

            <button
              type="submit"
              disabled={transferMutation.isPending || !selectedSourceId || !selectedBenId}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {transferMutation.isPending ? 'Posting Atomic Entry...' : 'Execute Simulated Transfer'}
            </button>
          </form>
        </div>

        {/* Transfer History */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Transfer Ledger History</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Memo</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(transfersQuery.data ?? []).map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono text-xs">{t.reference_code || t.id.slice(0, 8)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-4 py-3 text-slate-600">{t.failure_reason || t.memo || '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {formatCurrency(t.amount, t.currency)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-500">
                      {formatCurrency(t.fee_amount, t.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
