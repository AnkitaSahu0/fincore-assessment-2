'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function LoginPage() {
  const { setSession } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('customer@fincore.demo');
  const [password, setPassword] = useState('FinCoreDemo!2026');
  const [mfaCode, setMfaCode] = useState('123456');
  const [mfaStep, setMfaStep] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        mfaRequired?: boolean;
        mfaHint?: string;
        accessToken?: string;
        refreshToken?: string;
        user?: {
          id: string;
          email: string;
          fullName: string;
          role: 'customer' | 'support_agent' | 'operations_analyst' | 'finance_admin' | 'platform_admin';
        };
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, mfaCode: mfaStep || mfaCode ? mfaCode : undefined }),
      });

      if (res.mfaRequired) {
        setMfaStep(true);
        setLoading(false);
        return;
      }

      if (res.accessToken && res.refreshToken && res.user) {
        setSession({
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          user: res.user,
        });
        router.push(res.user.role === 'customer' ? '/dashboard' : '/ops');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-xl bg-obsidian text-white flex items-center justify-center font-bold">
            FC
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Sign in to FinCore</h1>
            <p className="text-xs text-slate-500">Simulated environment with MFA verification</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label htmlFor="mfa" className="block text-xs font-medium text-slate-700 mb-1">
              Simulated MFA Code <span className="text-slate-400">(demo: 123456)</span>
            </label>
            <input
              id="mfa"
              type="text"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              placeholder="123456"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {error && <p className="text-xs text-rose-600 bg-rose-50 px-3 py-2 rounded-lg">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            {loading ? 'Signing in...' : 'Sign In with MFA'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <Link href="/" className="hover:text-blue-600">
            ← Back to Demo Launcher
          </Link>
          <Link href="/register" className="text-blue-600 font-medium hover:underline">
            Create simulated account
          </Link>
        </div>
      </div>
    </div>
  );
}
