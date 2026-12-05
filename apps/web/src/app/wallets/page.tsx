'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Coins, Eye } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, formatCurrency } from '@/lib/api';

interface WalletItem {
  id: string;
  accountNumber: string;
  label: string;
  currency: 'USD' | 'EUR' | 'GBP';
  status: string;
  availableBalance: string;
  heldBalance: string;
  dailyTransferLimit: string;
}

interface LedgerEntryItem {
  id: string;
  entry_type: 'DEBIT' | 'CREDIT';
  amount: string;
  currency: string;
  balance_after: string;
  reference_code: string;
  tx_type: string;
  description: string;
  created_at: string;
}

export default function WalletsPage() {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'EUR' | 'GBP'>('USD');
  const [selectedWalletId, setSelectedWalletId] = useState<string | null>(null);
  const [fundAmount, setFundAmount] = useState('500.00');
  const [feedback, setFeedback] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => apiFetch<WalletItem[]>('/wallets'),
  });

  const entriesQuery = useQuery({
    queryKey: ['wallet-entries', selectedWalletId],
    queryFn: () => apiFetch<LedgerEntryItem[]>(`/wallets/${selectedWalletId}/entries`),
    enabled: Boolean(selectedWalletId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/wallets', {
        method: 'POST',
        body: JSON.stringify({ label, currency }),
      }),
    onSuccess: () => {
      setLabel('');
      setFeedback('Simulated wallet created.');
      qc.invalidateQueries({ queryKey: ['wallets'] });
    },
  });

  const fundMutation = useMutation({
    mutationFn: (walletId: string) =>
      apiFetch(`/wallets/${walletId}/simulate-funding`, {
        method: 'POST',
        body: JSON.stringify({ amount: fundAmount, description: 'Simulated UI sandbox funding' }),
      }),
    onSuccess: () => {
      setFeedback(`Added ${fundAmount} simulated funds via double-entry treasury posting.`);
      qc.invalidateQueries({ queryKey: ['wallets'] });
      qc.invalidateQueries({ queryKey: ['wallet-entries'] });
    },
  });

  const wallets = walletsQuery.data ?? [];

  return (
    <AppShell title="Simulated Wallets & Accounts" subtitle="Multi-currency ledger-backed wallets with simulated funds">
      {feedback && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex justify-between">
          <span>{feedback}</span>
          <button onClick={() => setFeedback(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        {/* Wallets List */}
        <div className="lg:col-span-8 space-y-4">
          {wallets.map((w) => (
            <div
              key={w.id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{w.label}</span>
                  <StatusBadge status={w.status} />
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono">
                  {w.accountNumber} · Daily Limit: {formatCurrency(w.dailyTransferLimit, w.currency)}
                </div>
                <div className="mt-3 flex flex-wrap items-baseline gap-4">
                  <div>
                    <span className="text-xs text-slate-500 block">Available (Simulated)</span>
                    <span className="text-2xl font-bold tabular-nums text-slate-900">
                      {formatCurrency(w.availableBalance, w.currency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">Active Holds</span>
                    <span className="text-sm font-semibold tabular-nums text-slate-600">
                      {formatCurrency(w.heldBalance, w.currency)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap sm:flex-col gap-2">
                <button
                  onClick={() => fundMutation.mutate(w.id)}
                  disabled={fundMutation.isPending}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Coins className="w-3.5 h-3.5" /> +{fundAmount} {w.currency} Sandbox
                </button>
                <button
                  onClick={() => setSelectedWalletId(w.id)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" /> Ledger Entries
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Create Wallet & Funding Control */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Create Simulated Wallet</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Wallet Label</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Travel Reserve (Simulated)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as 'USD' | 'EUR' | 'GBP')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="w-full py-2.5 rounded-lg bg-obsidian hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Provision Wallet
              </button>
            </form>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="text-sm font-semibold text-slate-900 mb-2">Sandbox Funding Amount</h3>
            <input
              type="text"
              value={fundAmount}
              onChange={(e) => setFundAmount(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
            />
            <p className="text-[11px] text-slate-500 mt-1.5">
              Posts an atomic DEBIT on SYSTEM_TREASURY and CREDIT on your wallet.
            </p>
          </div>
        </div>
      </div>

      {/* Ledger Entries Drawer/Panel */}
      {selectedWalletId && (
        <div className="mt-6 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Immutable Ledger Entries</h2>
            <button onClick={() => setSelectedWalletId(null)} className="text-xs text-slate-500 hover:text-slate-900">
              Close
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Dr / Cr</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(entriesQuery.data ?? []).map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2.5 font-mono text-xs">{entry.reference_code}</td>
                    <td className="px-4 py-2.5 text-xs">{entry.tx_type}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`text-xs font-semibold ${
                          entry.entry_type === 'CREDIT' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {entry.entry_type}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{entry.description}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{entry.amount}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {entry.balance_after}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AppShell>
  );
}
