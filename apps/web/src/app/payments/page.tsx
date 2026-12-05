'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, Webhook } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, formatCurrency } from '@/lib/api';

interface WalletItem {
  id: string;
  label: string;
  currency: string;
}

interface PaymentIntentItem {
  id: string;
  provider_intent_id: string;
  amount: string;
  refunded_amount: string;
  currency: string;
  status: string;
  created_at: string;
}

export default function PaymentsPage() {
  const qc = useQueryClient();
  const [walletId, setWalletId] = useState('');
  const [amount, setAmount] = useState('250.00');
  const [description, setDescription] = useState('Sandbox Card Top-Up');
  const [webhookLog, setWebhookLog] = useState<string | null>(null);
  const [lastEventId, setLastEventId] = useState<string | null>(null);

  const walletsQuery = useQuery({
    queryKey: ['wallets'],
    queryFn: () => apiFetch<WalletItem[]>('/wallets'),
  });
  const intentsQuery = useQuery({
    queryKey: ['payment-intents'],
    queryFn: () => apiFetch<PaymentIntentItem[]>('/payments/intents'),
  });

  const wallets = walletsQuery.data ?? [];
  const selectedWalletId = walletId || wallets[0]?.id || '';

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/payments/intents', {
        method: 'POST',
        body: JSON.stringify({ walletId: selectedWalletId, amount, description }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payment-intents'] }),
  });

  const confirmMutation = useMutation({
    mutationFn: ({ id, simulateFailure }: { id: string; simulateFailure: boolean }) =>
      apiFetch(`/payments/intents/${id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ simulateFailure }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payment-intents'] });
      qc.invalidateQueries({ queryKey: ['wallets'] });
    },
  });

  const sendSignedWebhook = async (providerIntentId: string, intentAmount: string, intentCurrency: string, replay = false) => {
    const eventId = replay && lastEventId ? lastEventId : `evt_ui_${Date.now()}`;
    setLastEventId(eventId);
    const payload = {
      eventId,
      eventType: 'payment_intent.succeeded',
      data: {
        providerIntentId,
        amount: intentAmount,
        currency: intentCurrency,
      },
    };
    const signed = await apiFetch<{ signature: string; rawPayload: string }>('/payments/webhooks/test-sign', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const delivered = await apiFetch<{ deduplicated: boolean; action: string }>('/payments/webhooks/sandbox', {
      method: 'POST',
      headers: { 'X-FinCore-Signature': signed.signature },
      body: signed.rawPayload,
    });
    setWebhookLog(
      `Event ${eventId} -> action=${delivered.action}, deduplicated=${String(delivered.deduplicated)}`,
    );
    qc.invalidateQueries({ queryKey: ['payment-intents'] });
    qc.invalidateQueries({ queryKey: ['wallets'] });
  };

  return (
    <AppShell
      title="Payment Intents & Sandbox Webhooks"
      subtitle="Test-mode card funding, HMAC-SHA256 webhook verification, and duplicate replay protection"
    >
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-6 shadow-sm h-fit">
          <h2 className="text-base font-semibold text-slate-900 mb-4">Create Payment Intent</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Wallet</label>
              <select
                value={selectedWalletId}
                onChange={(e) => setWalletId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm bg-white"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label} ({w.currency})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount</label>
              <input
                type="text"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={createMutation.isPending || !selectedWalletId}
              className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <CreditCard className="w-4 h-4" /> Create Sandbox Intent
            </button>
          </form>

          {webhookLog && (
            <div className="mt-4 p-3 rounded-lg bg-slate-900 text-emerald-300 text-xs font-mono break-all">
              {webhookLog}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 space-y-3">
          {(intentsQuery.data ?? []).map((pi) => (
            <div key={pi.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-800">{pi.provider_intent_id}</span>
                    <StatusBadge status={pi.status} />
                  </div>
                  <div className="text-xl font-bold tabular-nums text-slate-900 mt-1.5">
                    {formatCurrency(pi.amount, pi.currency)}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {pi.status === 'REQUIRES_CONFIRMATION' && (
                    <>
                      <button
                        onClick={() => confirmMutation.mutate({ id: pi.id, simulateFailure: false })}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Confirm Top-Up
                      </button>
                      <button
                        onClick={() => confirmMutation.mutate({ id: pi.id, simulateFailure: true })}
                        className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold"
                      >
                        Simulate Fail
                      </button>
                      <button
                        onClick={() => sendSignedWebhook(pi.provider_intent_id, pi.amount, pi.currency, false)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Webhook className="w-3.5 h-3.5" /> Settle via Signed Webhook
                      </button>
                    </>
                  )}
                  {lastEventId && (
                    <button
                      onClick={() => sendSignedWebhook(pi.provider_intent_id, pi.amount, pi.currency, true)}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold"
                    >
                      Replay Last Webhook (Dedup Test)
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
