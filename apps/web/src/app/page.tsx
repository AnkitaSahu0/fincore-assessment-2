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
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs font-medium text-amber-900">
        SIMULATED FINTECH ASSESSMENT PLATFORM — Synthetic funds, sandbox webhooks, and test-mode MFA only.
      </div>

      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-obsidian text-white flex items-center justify-center font-bold">
              FC
            </div>
            <div>
              <span className="font-bold text-slate-900 text-lg tracking-tight">FinCore</span>
              <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                v1.0
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {user ? (
              <Link
                href={user.role === 'customer' ? '/dashboard' : '/ops'}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 inline-flex items-center gap-1.5"
              >
                Open Workspace <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  Sign In
                </Link>
                <Link
                  href="/register"
                  className="px-4 py-2 rounded-lg bg-obsidian text-white text-sm font-medium hover:bg-slate-800"
                >
                  Create Account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="bg-obsidian text-white py-14 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-400/30 text-blue-300 text-xs font-medium mb-5">
                <ShieldCheck className="w-4 h-4" /> Double-Entry PostgreSQL Ledger & FastAPI Decimal Analytics
              </div>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight">
                Digital Wallet, Ledger &amp; Payment Processing Platform
              </h1>
              <p className="mt-4 text-slate-300 text-base sm:text-lg max-w-2xl leading-relaxed">
                Built with Next.js App Router, Express REST APIs, immutable PostgreSQL double-entry constraints,
                Python Decimal precision, HMAC-SHA256 webhook deduplication, and multi-role RBAC governance.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  onClick={() => quickDemoLogin('customer@fincore.demo', '/dashboard')}
                  className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm inline-flex items-center gap-2 shadow-lg shadow-blue-600/20"
                >
                  Launch Customer Demo <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => quickDemoLogin('analyst@fincore.demo', '/ops')}
                  className="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-semibold text-sm inline-flex items-center gap-2 border border-slate-700"
                >
                  Open Ops &amp; Risk Console <Activity className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
              {[
                { icon: Database, title: 'Zero-Sum Ledger', desc: 'Immutable entries + deferred SQL balance trigger' },
                { icon: Zap, title: 'Idempotent Transfers', desc: 'Ordered FOR UPDATE locking & payload hash guard' },
                { icon: Cpu, title: 'Decimal Analytics', desc: 'Python FastAPI ROUND_HALF_EVEN & risk heuristics' },
                { icon: Lock, title: 'MFA & Re-Auth', desc: 'Refresh rotation, RBAC & sensitive action grants' },
              ].map((card) => (
                <div key={card.title} className="bg-slate-900/90 border border-slate-800 rounded-xl p-4">
                  <card.icon className="w-5 h-5 text-blue-400 mb-2.5" />
                  <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Instant Role Switcher */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Instant Role-Based Demo Access</h2>
              <p className="text-sm text-slate-600 mt-1">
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

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {DEMO_ROLES.map((item) => (
              <div
                key={item.email}
                className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col justify-between hover:border-blue-300 transition-colors shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                      {item.role.replace('_', ' ')}
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1.5">{item.label}</h3>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">{item.email}</p>
                  <p className="text-sm text-slate-600 mt-3">{item.desc}</p>
                </div>
                <button
                  onClick={() => quickDemoLogin(item.email, item.target)}
                  disabled={loadingEmail === item.email}
                  className="mt-5 w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-blue-600 text-white text-xs font-semibold transition-colors disabled:opacity-50"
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
