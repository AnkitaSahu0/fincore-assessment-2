'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  Lock,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

const DEMO_ROLES = [
  {
    role: 'customer',
    label: 'Customer (Alice Mercer)',
    email: 'customer@fincore.demo',
    desc: 'Wallets, transfers, beneficiaries, statements, payment intents & disputes',
    target: '/dashboard',
  },
  {
    role: 'support_agent',
    label: 'Support Agent (Clara Chen)',
    email: 'support@fincore.demo',
    desc: 'Investigate customer disputes, inspect audit trails & sandbox notifications',
    target: '/ops',
  },
  {
    role: 'operations_analyst',
    label: 'Operations Analyst (David Park)',
    email: 'analyst@fincore.demo',
    desc: 'Risk alerts triage, settlement reconciliation & incident simulation drills',
    target: '/ops',
  },
  {
    role: 'finance_admin',
    label: 'Finance Admin (Elena Rostova)',
    email: 'finance@fincore.demo',
    desc: 'Resolve settlement variances, reverse transfers & inspect ledger invariants',
    target: '/ops',
  },
  {
    role: 'platform_admin',
    label: 'Platform Admin (Marcus Sterling)',
    email: 'admin@fincore.demo',
    desc: 'Full RBAC user governance, system observability & all operations tools',
    target: '/ops',
  },
];

export default function LandingPage() {
  const { user, setSession } = useAuth();
  const router = useRouter();
  const [loadingEmail, setLoadingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quickDemoLogin = async (email: string, target: string) => {
    setLoadingEmail(email);
    setError(null);
    try {
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        user: {
          id: string;
          email: string;
          fullName: string;
          role: 'customer' | 'support_agent' | 'operations_analyst' | 'finance_admin' | 'platform_admin';
        };
      }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password: 'FinCoreDemo!2026',
          mfaCode: '123456',
        }),
      });
      setSession({
        accessToken: res.accessToken,
        refreshToken: res.refreshToken,
        user: res.user,
      });
      router.push(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach FinCore API');
    } finally {
      setLoadingEmail(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col w-full overflow-x-clip">
      <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-obsidian text-white flex items-center justify-center font-bold text-sm shrink-0">
              FC
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-slate-900 text-base sm:text-lg tracking-tight truncate">FinCore</span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium shrink-0">
                v1.0
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {user ? (
              <Link
                href={user.role === 'customer' ? '/dashboard' : '/ops'}
                className="px-3 sm:px-4 py-2 rounded-lg bg-blue-600 text-white text-xs sm:text-sm font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                Open Workspace <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  Sign In
                </Link>
                <Link
                  href="/register"
                  className="px-3 sm:px-4 py-2 rounded-lg bg-obsidian text-white text-xs sm:text-sm font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  Create Account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        {/* Hero */}
        <section className="bg-obsidian text-white py-10 sm:py-16 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-7 min-w-0">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-400/30 text-blue-300 text-[11px] sm:text-xs font-medium mb-4 sm:mb-5 max-w-full">
                <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">Double-Entry PostgreSQL Ledger &amp; FastAPI Decimal Analytics</span>
              </div>
              <h1 className="text-[clamp(1.75rem,4.5vw,3.125rem)] font-bold tracking-tight leading-[1.12]">
                Digital Wallet, Ledger &amp; Payment Processing Platform
              </h1>
              <p className="mt-4 text-slate-300 text-sm sm:text-base lg:text-lg max-w-2xl leading-relaxed">
                Built with Next.js App Router, Express REST APIs, immutable PostgreSQL double-entry constraints,
                Python Decimal precision, HMAC-SHA256 webhook deduplication, and multi-role RBAC governance.
              </p>
              <div className="mt-6 sm:mt-8 flex flex-col sm:flex-row flex-wrap gap-3">
                <button
                  onClick={() => quickDemoLogin('customer@fincore.demo', '/dashboard')}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 transition-colors"
                >
                  Launch Customer Demo <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => quickDemoLogin('analyst@fincore.demo', '/ops')}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-sm inline-flex items-center justify-center gap-2 border border-slate-700 transition-colors"
                >
                  Open Ops &amp; Risk Console <Activity className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-1 min-[420px]:grid-cols-2 gap-3 sm:gap-3.5 min-w-0">
              {[
                { icon: Database, title: 'Zero-Sum Ledger', desc: 'Immutable entries + deferred SQL balance trigger' },
                { icon: Zap, title: 'Idempotent Transfers', desc: 'Ordered FOR UPDATE locking & payload hash guard' },
                { icon: Cpu, title: 'Decimal Analytics', desc: 'Python FastAPI ROUND_HALF_EVEN & risk heuristics' },
                { icon: Lock, title: 'MFA & Re-Auth', desc: 'Refresh rotation, RBAC & sensitive action grants' },
              ].map((card) => (
                <div key={card.title} className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 min-w-0">
                  <card.icon className="w-5 h-5 text-blue-400 mb-2.5" />
                  <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Instant Role Switcher */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900">Instant Role-Based Demo Access</h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                Sign in with one click using seeded synthetic accounts (password:{' '}
                <code className="bg-slate-200 px-1.5 py-0.5 rounded text-xs">FinCoreDemo!2026</code>, simulated MFA:{' '}
                <code className="bg-slate-200 px-1.5 py-0.5 rounded text-xs">123456</code>).
              </p>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error} — Ensure the Express API is running on port 4000.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {DEMO_ROLES.map((item) => (
              <div
                key={item.email}
                className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between hover:border-blue-300 transition-colors shadow-sm min-w-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-blue-600 truncate">
                      {item.role.replace('_', ' ')}
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1.5 break-words">{item.label}</h3>
                  <p className="text-xs text-slate-500 font-mono mt-0.5 truncate">{item.email}</p>
                  <p className="text-sm text-slate-600 mt-3">{item.desc}</p>
                </div>
                <button
                  onClick={() => quickDemoLogin(item.email, item.target)}
                  disabled={loadingEmail === item.email}
                  className="mt-5 w-full min-h-[42px] py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-blue-600 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {loadingEmail === item.email ? 'Authenticating...' : `Sign in as ${item.role.replace('_', ' ')}`}
                </button>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
