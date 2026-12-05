'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';

interface MeResponse {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: string;
    kycStatus: string;
    mfaEnabled: boolean;
  };
  sessions: Array<{
    id: string;
    user_agent: string | null;
    ip_address: string | null;
    created_at: string;
    revoked_at: string | null;
  }>;
}

export default function SecurityPage() {
  const qc = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<MeResponse>('/auth/me'),
  });

  const mfaMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      apiFetch('/auth/me/mfa', { method: 'PATCH', body: JSON.stringify({ mfaEnabled: enabled }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth-me'] }),
  });

  const revokeAllMutation = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth-me'] }),
  });

  const data = meQuery.data;

  return (
    <AppShell title="Security, MFA & Active Sessions" subtitle="Simulated TOTP MFA, refresh token revocation & KYC posture">
      {data && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-600">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">Simulated MFA &amp; KYC</h2>
                <p className="text-xs text-slate-500">Demo OTP code: 123456</p>
              </div>
            </div>
            <div className="flex items-center justify-between py-3 border-y border-slate-100">
              <div>
                <div className="text-sm font-medium text-slate-900">MFA Challenge on Login</div>
                <div className="text-xs text-slate-500">Required for transfers &gt;= 5,000.00</div>
              </div>
              <button
                onClick={() => mfaMutation.mutate(!data.user.mfaEnabled)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  data.user.mfaEnabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {data.user.mfaEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-700">Simulated KYC Status</span>
              <StatusBadge status={data.user.kycStatus} />
            </div>
            <button
              onClick={() => revokeAllMutation.mutate()}
              className="w-full py-2 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5" /> Revoke All Refresh Tokens
            </button>
          </div>

          <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">Refresh Token Session History</h2>
            </div>
            <div className="divide-y divide-slate-100">
              {data.sessions.map((s) => (
                <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <div className="font-mono text-slate-700">{s.id}</div>
                    <div className="text-slate-500 mt-0.5 truncate max-w-md">{s.user_agent || 'FinCore Client'}</div>
                  </div>
                  <StatusBadge status={s.revoked_at ? 'FAILED' : 'ACTIVE'} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
