'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, CreditCard, ShieldCheck, Wallet as WalletIcon } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, formatCurrency } from '@/lib/api';

interface WalletItem {
  id: string;
  accountNumber: string;
  label: string;
  currency: string;
  status: string;
  availableBalance: string;
  heldBalance: string;
  simulatedLabel: string;
}

interface TransferItem {
  id: string;
  amount: string;
  fee_amount: string;
  currency: string;
  status: string;
  memo: string | null;
  reference_code: string | null;
  created_at: string;
}

export default function DashboardPage() {
  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => apiFetch<WalletItem[]>('/wallets'),
  });

  const transfersQuery = useQuery({
    queryKey: ['transfers'],
    queryFn: () => apiFetch<TransferItem[]>('/transfers?limit=8'),
  });

  const disputesQuery = useQuery({
    queryKey: ['disputes'],
    queryFn: () => apiFetch<Array<{ id: string; status: string }>>('/disputes'),
  });

  const wallets = walletsQuery.data ?? [];
  const transfers = transfersQuery.data ?? [];
  const openDisputes = (disputesQuery.data ?? []).filter((d) => ['OPEN', 'UNDER_REVIEW'].includes(d.status)).length;

  return (
    <AppShell title="Customer Financial Overview" subtitle="Simulated balances, double-entry transfers, and account health">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {walletsQuery.isLoading ? (
          [1, 2, 3].map((n) => <div key={n} className="h-32 rounded-xl bg-slate-200 animate-pulse" />)
        ) : (
          wallets.slice(0, 3).map((w) => (
            <div key={w.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500 uppercase">{w.currency} Wallet</span>
                <StatusBadge status={w.status} />
              </div>
              <div className="mt-3 text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrency(w.availableBalance, w.currency)}
              </div>
              <div className="mt-1 text-[11px] text-amber-700 font-medium">Simulated Balance · {w.accountNumber}</div>
            </div>
          ))
        )}

        <div className="bg-obsidian text-white rounded-xl p-5 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300 uppercase">Account Posture</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <div className="text-2xl font-bold tabular-nums">{openDisputes} Open Disputes</div>
            <div className="text-xs text-slate-400 mt-1">MFA Protected · Double-Entry Enforced</div>
          </div>
          <Link href="/transfers" className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 mt-2">
            Initiate Transfer <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid sm:grid-cols-3 gap-4 mb-6">
        <Link
          href="/transfers"
          className="bg-white rounded-xl border border-slate-200 p-4 hover:border-blue-400 transition-colors flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-blue-50 text-blue-600">
              <ArrowUpRight className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Send Simulated Funds</div>
              <div className="text-xs text-slate-500">Idempotent atomic transfer</div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400" />
        </Link>

        <Link
          href="/payments"
          className="bg-white rounded-xl border border-slate-200 p-4 hover:border-blue-400 transition-colors flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-600">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Payment Intent Top-up</div>
              <div className="text-xs text-slate-500">Test-mode provider &amp; webhooks</div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400" />
        </Link>

        <Link
          href="/statements"
          className="bg-white rounded-xl border border-slate-200 p-4 hover:border-blue-400 transition-colors flex items-center justify-between"
        >
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-purple-50 text-purple-600">
              <WalletIcon className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Download Statements</div>
              <div className="text-xs text-slate-500">Decimal-exact CSV &amp; JSON</div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400" />
        </Link>
      </div>

      {/* Recent Transfers Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Recent Transfer Activity</h2>
          <Link href="/transfers" className="text-xs font-medium text-blue-600 hover:underline">
            View all →
          </Link>
        </div>

        {transfersQuery.isLoading ? (
          <div className="p-6 text-sm text-slate-500">Loading recent transfers...</div>
        ) : transfers.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No transfers recorded yet. Start by sending simulated funds!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3 font-medium">Reference</th>
                  <th className="px-5 py-3 font-medium">Memo</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium text-right">Amount</th>
                  <th className="px-5 py-3 font-medium text-right">Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-xs text-slate-700">
                      {t.reference_code || t.id.slice(0, 8)}
                    </td>
                    <td className="px-5 py-3 text-slate-700">{t.memo || 'Simulated Transfer'}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="px-5 py-3 text-right font-semibold tabular-nums text-slate-900">
                      {formatCurrency(t.amount, t.currency)}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-slate-500">
                      {formatCurrency(t.fee_amount, t.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
