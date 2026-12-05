'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  CreditCard,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';

const CUSTOMER_NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/wallets', label: 'Wallets', icon: Wallet },
  { href: '/transfers', label: 'Transfers', icon: ArrowLeftRight },
  { href: '/beneficiaries', label: 'Beneficiaries', icon: Users },
  { href: '/payments', label: 'Payment Intents', icon: CreditCard },
  { href: '/statements', label: 'Statements', icon: FileSpreadsheet },
  { href: '/disputes', label: 'Disputes', icon: AlertTriangle },
  { href: '/security', label: 'Security & MFA', icon: ShieldCheck },
];

export function AppShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  const { user, isReady, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isStaff =
    user && ['support_agent', 'operations_analyst', 'finance_admin', 'platform_admin'].includes(user.role);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-6 text-center">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 shadow-sm">
          <h2 className="text-xl font-semibold text-slate-900">Sign in required</h2>
          <p className="text-sm text-slate-600 mt-2">
            Please sign in with a FinCore simulated account to access {title}.
          </p>
          <div className="mt-6 flex flex-wrap gap-3 justify-center">
            <Link
              href="/login"
              className="px-4 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Go to Sign In
            </Link>
            <Link
              href="/"
              className="px-4 py-2.5 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Demo Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const NavLinks = ({ onClick }: { onClick?: () => void }) => (
    <nav className="space-y-1 flex-1 px-3 py-4 overflow-y-auto" aria-label="Main navigation">
      {CUSTOMER_NAV.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onClick}
            className={`flex items-center gap-3 px-3 py-2.5 min-h-[42px] rounded-lg text-sm font-medium transition-colors ${
              active
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
      {isStaff && (
        <div className="pt-4 mt-4 border-t border-slate-800">
          <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Operations &amp; Risk
          </p>
          <Link
            href="/ops"
            onClick={onClick}
            className={`flex items-center gap-3 px-3 py-2.5 min-h-[42px] rounded-lg text-sm font-medium transition-colors ${
              pathname === '/ops'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-emerald-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            <span className="truncate">Ops &amp; Ledger Console</span>
          </Link>
        </div>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 w-full overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-obsidian text-white border-r border-slate-800">
        <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white shrink-0">
              FC
            </div>
            <div>
              <span className="font-bold tracking-tight text-white">FinCore</span>
              <span className="block text-[10px] uppercase tracking-widest text-amber-400 font-semibold">
                Simulated Ledger
              </span>
            </div>
          </Link>
        </div>
        <NavLinks />
        <div className="p-4 border-t border-slate-800 bg-slate-900/60">
          <div className="text-xs font-medium text-white truncate">{user.fullName}</div>
          <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-blue-500/20 text-blue-300 border border-blue-500/30 truncate">
              {user.role.replace('_', ' ')}
            </span>
            <button
              onClick={handleLogout}
              className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1 shrink-0"
              title="Sign out"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile / Tablet Slide-out Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-obsidian text-white flex flex-col h-full shadow-2xl">
            <div className="px-4 py-4 border-b border-slate-800 flex items-center justify-between">
              <span className="font-bold text-white">FinCore Navigation</span>
              <button
                onClick={() => setMobileOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <NavLinks onClick={() => setMobileOpen(false)} />
            <div className="p-4 border-t border-slate-800 space-y-2">
              <div className="text-xs text-slate-300 truncate">{user.fullName}</div>
              <button
                onClick={handleLogout}
                className="w-full min-h-[42px] py-2 px-3 rounded-lg bg-slate-800 text-slate-200 text-sm flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 w-full">
        {/* Top Header */}
        <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 min-h-[56px] sm:h-16 py-2 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                onClick={() => setMobileOpen(true)}
                className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base sm:text-xl font-semibold text-slate-900 truncate">{title}</h1>
                {subtitle && <p className="text-xs text-slate-500 truncate hidden md:block">{subtitle}</p>}
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                Simulated
              </span>
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Double-Entry Active
              </span>
              {isStaff && pathname !== '/ops' && (
                <Link
                  href="/ops"
                  className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  Ops Console
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
