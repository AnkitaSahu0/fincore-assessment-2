'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AlertOctagon, CheckCircle2, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ReauthModal } from '@/components/ReauthModal';
import { StatusBadge } from '@/components/StatusBadge';
import { ApiError, apiFetch, formatCurrency } from '@/lib/api';

interface OpsOverview {
  ledgerInvariant: {
    balanced: boolean;
    totalDebits: string;
    totalCredits: string;
    variance: string;
    entryCount: number;
  };
  transfersCount: number;
  settledVolume: string;
  openRiskAlerts: number;
  openDisputes: number;
  mismatchedSettlements: number;
}

type TabKey = 'risk' | 'reconciliation' | 'disputes' | 'ledger' | 'outbox' | 'audit' | 'incidents';

export default function OpsConsolePage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabKey>('risk');
  const [reauthAction, setReauthAction] = useState<{
    scope: string;
    desc: string;
    run: (token: string) => void;
  } | null>(null);
  const [incidentOutput, setIncidentOutput] = useState<Record<string, unknown> | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['ops-overview'],
    queryFn: () => apiFetch<OpsOverview>('/ops/overview'),
  });
  const riskQuery = useQuery({
    queryKey: ['ops-risk'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/ops/risk-alerts'),
    enabled: tab === 'risk',
  });
  const settlementsQuery = useQuery({
    queryKey: ['ops-settlements'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/ops/settlements'),
    enabled: tab === 'reconciliation',
  });
  const disputesQuery = useQuery({
    queryKey: ['disputes'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/disputes'),
    enabled: tab === 'disputes',
  });
  const ledgerQuery = useQuery({
    queryKey: ['ops-ledger'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/ops/ledger/transactions'),
    enabled: tab === 'ledger',
  });
  const outboxQuery = useQuery({
    queryKey: ['ops-outbox'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/ops/notifications/outbox'),
    enabled: tab === 'outbox',
  });
  const auditQuery = useQuery({
    queryKey: ['ops-audit'],
    queryFn: () => apiFetch<Array<Record<string, unknown>>>('/ops/audit-logs'),
    enabled: tab === 'audit',
  });

  const reviewAlertMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch(`/ops/risk-alerts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reviewNotes: `Analyst marked ${status}` }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ops-risk'] });
      qc.invalidateQueries({ queryKey: ['ops-overview'] });
    },
  });

  const resolveDisputeMutation = useMutation({
    mutationFn: ({ id, decision, reauthToken }: { id: string; decision: string; reauthToken?: string }) =>
      apiFetch(`/disputes/${id}/resolve`, {
        method: 'PATCH',
        reauthToken,
        body: JSON.stringify({ decision, resolutionNotes: `Operations decision: ${decision}` }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['disputes'] });
      qc.invalidateQueries({ queryKey: ['ops-overview'] });
    },
    onError: (err, vars) => {
      if (err instanceof ApiError && err.code === 'REAUTH_REQUIRED') {
        setReauthAction({
          scope: 'DISPUTE_RESOLVE',
          desc: 'Resolving or refunding a customer dispute requires fresh re-authentication.',
          run: (token) => resolveDisputeMutation.mutate({ ...vars, reauthToken: token }),
        });
      }
    },
  });

  const runIncidentMutation = useMutation({
    mutationFn: (scenario: string) =>
      apiFetch<Record<string, unknown>>('/ops/incidents/simulate', {
        method: 'POST',
        body: JSON.stringify({ scenario }),
      }),
    onSuccess: (data) => {
      setIncidentOutput(data);
      qc.invalidateQueries({ queryKey: ['ops-overview'] });
    },
  });

  const ov = overviewQuery.data;

  return (
    <AppShell title="Operations, Risk & Ledger Console" subtitle="Double-entry invariant monitor, risk triage, reconciliation & incident drills">
      <ReauthModal
        open={Boolean(reauthAction)}
        actionScope={reauthAction?.scope ?? 'ANY'}
        description={reauthAction?.desc ?? ''}
        onClose={() => setReauthAction(null)}
        onVerified={(token) => {
          const fn = reauthAction?.run;
          setReauthAction(null);
          fn?.(token);
        }}
      />

      {/* Ledger Invariant Hero Banner */}
      {ov && (
        <div
          className={`mb-6 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            ov.ledgerInvariant.balanced
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : 'bg-rose-50 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
            <div>
              <div className="text-sm font-bold">
                Double-Entry Ledger Zero-Sum Invariant: {ov.ledgerInvariant.balanced ? 'BALANCED (0.0000 VARIANCE)' : 'UNBALANCED'}
              </div>
              <div className="text-xs font-mono mt-0.5">
                Debits: {ov.ledgerInvariant.totalDebits} | Credits: {ov.ledgerInvariant.totalCredits} | Entries:{' '}
                {ov.ledgerInvariant.entryCount}
              </div>
            </div>
          </div>
          <div className="flex gap-4 text-xs font-semibold">
            <span>Open Alerts: {ov.openRiskAlerts}</span>
            <span>Open Disputes: {ov.openDisputes}</span>
            <span>Mismatches: {ov.mismatchedSettlements}</span>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 mb-6 border-b border-slate-200 pb-3">
        {(
          [
            ['risk', 'Risk Alerts'],
            ['reconciliation', 'Reconciliation'],
            ['disputes', 'Disputes Queue'],
            ['ledger', 'Ledger Explorer'],
            ['outbox', 'Sandbox Outbox'],
            ['audit', 'Audit Trail'],
            ['incidents', 'Incident Lab (A15)'],
          ] as Array<[TabKey, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === key ? 'bg-obsidian text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'risk' && (
        <div className="space-y-3">
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
            <strong>Decision Support Policy:</strong> Risk scores are heuristic velocity and anomaly indicators — they do NOT constitute proof of fraud.
          </div>
          {(riskQuery.data ?? []).map((a) => (
            <div key={String(a.id)} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">Score: {String(a.risk_score)}/100</span>
                  <StatusBadge status={String(a.severity)} />
                  <StatusBadge status={String(a.status)} />
                </div>
                <div className="text-xs text-slate-500 mt-1">{String(a.customer_email)}</div>
                <div className="text-xs text-slate-600 mt-1">{String(a.disclaimer)}</div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => reviewAlertMutation.mutate({ id: String(a.id), status: 'ACKNOWLEDGED' })}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                >
                  Acknowledge
                </button>
                <button
                  onClick={() => reviewAlertMutation.mutate({ id: String(a.id), status: 'ESCALATED' })}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
                >
                  Escalate
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'reconciliation' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3">Provider Intent</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Expected</th>
                <th className="px-4 py-3 text-right">Provider</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(settlementsQuery.data ?? []).map((s) => (
                <tr key={String(s.id)}>
                  <td className="px-4 py-3 font-mono text-xs">{String(s.batch_reference)}</td>
                  <td className="px-4 py-3 font-mono text-xs">{String(s.provider_intent_id ?? s.provider_event_id)}</td>
                  <td className="px-4 py-3"><StatusBadge status={String(s.reconciliation_status)} /></td>
                  <td className="px-4 py-3 text-right tabular-nums">{String(s.expected_amount)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{String(s.provider_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'disputes' && (
        <div className="space-y-3">
          {(disputesQuery.data ?? []).map((d) => (
            <div key={String(d.id)} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{String(d.reason_code)}</span>
                  <StatusBadge status={String(d.status)} />
                </div>
                <div className="text-sm font-bold tabular-nums mt-1">
                  {formatCurrency(String(d.disputed_amount), String(d.currency))}
                </div>
                <p className="text-xs text-slate-600 mt-1">{String(d.description)}</p>
              </div>
              {['OPEN', 'UNDER_REVIEW'].includes(String(d.status)) && (
                <div className="flex gap-2">
                  <button
                    onClick={() => resolveDisputeMutation.mutate({ id: String(d.id), decision: 'RESOLVED_REFUNDED' })}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                  >
                    Refund via Reversal
                  </button>
                  <button
                    onClick={() => resolveDisputeMutation.mutate({ id: String(d.id), decision: 'REJECTED' })}
                    className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 text-xs font-semibold hover:bg-rose-50"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'ledger' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Description</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(ledgerQuery.data ?? []).map((tx) => (
                <tr key={String(tx.id)}>
                  <td className="px-4 py-3 font-mono text-xs">{String(tx.reference_code)}</td>
                  <td className="px-4 py-3 text-xs">{String(tx.tx_type)}</td>
                  <td className="px-4 py-3"><StatusBadge status={String(tx.status)} /></td>
                  <td className="px-4 py-3 text-slate-700">{String(tx.description)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                    {formatCurrency(String(tx.total_amount), String(tx.currency))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'outbox' && (
        <div className="space-y-2.5">
          {(outboxQuery.data ?? []).map((n) => (
            <div key={String(n.id)} className="bg-white rounded-xl border border-slate-200 p-4 text-xs shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  [{String(n.channel)}] {String(n.recipient)}
                </span>
                <StatusBadge status={String(n.status)} />
              </div>
              {Boolean(n.subject) && <div className="font-medium text-slate-700 mt-1">{String(n.subject)}</div>}
              <div className="text-slate-600 mt-1">{String(n.body)}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Resource</th>
                <th className="px-4 py-3">Request ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(auditQuery.data ?? []).map((a) => (
                <tr key={String(a.id)}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{String(a.action)}</td>
                  <td className="px-4 py-2.5 text-slate-600">{String(a.actor_email ?? 'SYSTEM')}</td>
                  <td className="px-4 py-2.5 font-mono">{String(a.resource_type)}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{String(a.request_id ?? '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'incidents' && (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { key: 'unbalanced_ledger_attempt', label: 'Unbalanced Ledger Attack', desc: 'Verifies DB trigger blocks DEBIT != CREDIT' },
              { key: 'duplicate_webhook', label: 'Duplicate Payment Webhook', desc: 'Verifies provider_event_id deduplication' },
              { key: 'settlement_mismatch', label: 'Settlement Variance', desc: 'Flags $5 provider fee discrepancy' },
              { key: 'velocity_burst', label: 'Velocity Alert Burst', desc: 'Triggers critical decision-support flag' },
            ].map((item) => (
              <button
                key={item.key}
                onClick={() => runIncidentMutation.mutate(item.key)}
                className="bg-white rounded-xl border border-slate-200 p-4 text-left hover:border-blue-400 transition-colors shadow-sm"
              >
                <div className="flex items-center gap-2 text-rose-600 text-xs font-semibold mb-1">
                  <AlertOctagon className="w-4 h-4" /> Simulate Drill
                </div>
                <div className="font-semibold text-sm text-slate-900">{item.label}</div>
                <div className="text-xs text-slate-500 mt-1">{item.desc}</div>
              </button>
            ))}
          </div>

          {incidentOutput && (
            <div className="bg-obsidian text-emerald-300 rounded-xl p-5 font-mono text-xs overflow-x-auto">
              <div className="text-white font-semibold mb-2 flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" /> Incident Drill Evidence Output
              </div>
              <pre>{JSON.stringify(incidentOutput, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
