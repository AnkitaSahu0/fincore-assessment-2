import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/lib/auth-context';

export const metadata: Metadata = {
  title: 'FinCore — Simulated Digital Wallet, Ledger & Payment Platform',
  description:
    'Educational digital finance platform featuring a double-entry PostgreSQL ledger, FastAPI Decimal analytics, and payment operations console.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
