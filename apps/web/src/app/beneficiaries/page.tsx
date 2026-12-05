'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2, UserPlus } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';

interface Beneficiary {
  id: string;
  name: string;
  destination_type: 'INTERNAL_WALLET' | 'EXTERNAL_SANDBOX';
  target_account_number: string;
  bank_name: string;
  currency: string;
  status: string;
}

export default function BeneficiariesPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [destinationType, setDestinationType] = useState<'INTERNAL_WALLET' | 'EXTERNAL_SANDBOX'>('EXTERNAL_SANDBOX');
  const [targetAccountNumber, setTargetAccountNumber] = useState('');
  const [bankName, setBankName] = useState('Sandbox Clearing Corp');
  const [currency, setCurrency] = useState<'USD' | 'EUR' | 'GBP'>('USD');
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ['beneficiaries'],
    queryFn: () => apiFetch<Beneficiary[]>('/wallets/beneficiaries/list'),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch('/wallets/beneficiaries', {
        method: 'POST',
        body: JSON.stringify({ name, destinationType, targetAccountNumber, bankName, currency }),
      }),
    onSuccess: () => {
      setName('');
      setTargetAccountNumber('');
      setError(null);
      qc.invalidateQueries({ queryKey: ['beneficiaries'] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to add beneficiary'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/wallets/beneficiaries/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['beneficiaries'] }),
  });

  return (
    <AppShell title="Beneficiaries" subtitle="Manage internal wallet and external sandbox recipients">
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 shadow-sm h-fit">
          <h2 className="text-base font-semibold text-slate-900 mb-4">Add Recipient</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addMutation.mutate();
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Recipient Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme Cloud Sandbox"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Channel Type</label>
              <select
                value={destinationType}
                onChange={(e) => setDestinationType(e.target.value as 'INTERNAL_WALLET' | 'EXTERNAL_SANDBOX')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="EXTERNAL_SANDBOX">External Sandbox Bank</option>
                <option value="INTERNAL_WALLET">Internal FinCore Wallet (e.g. FC-20002001)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Account Number</label>
              <input
                type="text"
                required
                value={targetAccountNumber}
                onChange={(e) => setTargetAccountNumber(e.target.value)}
                placeholder={destinationType === 'INTERNAL_WALLET' ? 'FC-20002001' : 'SBX-EXT-88210'}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name</label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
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
            </div>
            {error && <p className="text-xs text-rose-600 bg-rose-50 p-2.5 rounded-lg">{error}</p>}
            <button
              type="submit"
              disabled={addMutation.isPending}
              className="w-full py-2.5 rounded-lg bg-obsidian hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <UserPlus className="w-4 h-4" /> Save Beneficiary
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 space-y-3">
          {(listQuery.data ?? []).map((b) => (
            <div
              key={b.id}
              className="bg-white rounded-xl border border-slate-200 p-4 flex items-center justify-between gap-4 shadow-sm"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{b.name}</span>
                  <StatusBadge status={b.status} />
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono">
                  {b.target_account_number} · {b.bank_name} · {b.currency}
                </div>
              </div>
              <button
                onClick={() => deleteMutation.mutate(b.id)}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                title="Remove beneficiary"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
