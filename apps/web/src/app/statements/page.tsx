'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { API_BASE_URL, apiFetch, formatCurrency, loadStoredAuth } from '@/lib/api';

interface WalletItem {
  id: string;
  label: string;
  currency: string;
  accountNumber: string;
}

interface StatementResponse {
  wallet_id: string;
  account_number: string;
  currency: string;
  opening_balance: string;
  total_credits: string;
  total_debits: string;
  net_change: string;
  estimated_period_interest: string;
  closing_balance: string;
  entry_count: number;
  simulated_notice: string;
  lines: Array<{
    entry_id: string;
    tx_reference: string;
    tx_type: string;
    entry_type: string;
    amount: string;
    running_balance: string;
    description: string;
    created_at: string;
  }>;
}

export default function StatementsPage() {
  const [walletId, setWalletId] = useState('');
  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => apiFetch<WalletItem[]>('/wallets'),
  });
  const wallets = walletsQuery.data ?? [];
  const selectedWalletId = walletId || wallets[0]?.id || '';

  const stmtQuery = useQuery({
    queryKey: ['statement', selectedWalletId],
    queryFn: () => apiFetch<StatementResponse>(`/statements/${selectedWalletId}`),
    enabled: Boolean(selectedWalletId),
  });

  const downloadCsv = async () => {
    const auth = loadStoredAuth();
    if (!selectedWalletId || !auth) return;
    const res = await fetch(`${API_BASE_URL}/statements/${selectedWalletId}?format=csv`, {
      headers: { Authorization: `Bearer ${auth.accessToken}` },
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fincore-statement-${selectedWalletId.slice(0, 8)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stmt = stmtQuery.data;

  return (
    <AppShell title="Financial Statements" subtitle="Decimal-exact running balances, APY estimate, and CSV export">
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-sm mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
          <label className="text-xs font-semibold uppercase text-slate-500 shrink-0">Select Wallet</label>
          <select
            value={selectedWalletId}
            onChange={(e) => setWalletId(e.target.value)}
            className="w-full sm:w-auto max-w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
          >
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label} ({w.accountNumber})
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={downloadCsv}
          disabled={!stmt}
          className="w-full sm:w-auto justify-center px-4 py-2.5 rounded-lg bg-obsidian hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 shrink-0"
        >
          <Download className="w-4 h-4" /> Export CSV Statement
        </button>
      </div>

      {stmt && (
        <>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
            {[
              { label: 'Opening Balance', value: formatCurrency(stmt.opening_balance, stmt.currency) },
              { label: 'Total Credits', value: formatCurrency(stmt.total_credits, stmt.currency) },
              { label: 'Total Debits', value: formatCurrency(stmt.total_debits, stmt.currency) },
              { label: 'Est. Period Interest', value: formatCurrency(stmt.estimated_period_interest, stmt.currency) },
              { label: 'Closing Balance', value: formatCurrency(stmt.closing_balance, stmt.currency) },
            ].map((card) => (
              <div key={card.label} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <div className="text-xs text-slate-500">{card.label}</div>
                <div className="text-lg font-bold tabular-nums text-slate-900 mt-1">{card.value}</div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs font-medium text-amber-900">
              {stmt.simulated_notice}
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
                    <th className="px-4 py-3 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stmt.lines.map((line) => (
                    <tr key={line.entry_id}>
                      <td className="px-4 py-3 font-mono text-xs">{line.tx_reference}</td>
                      <td className="px-4 py-3 text-xs">{line.tx_type}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            line.entry_type === 'CREDIT' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {line.entry_type}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{line.description}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{line.amount}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {line.running_balance}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
