import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LandingPage from '@/app/page';
import { StatusBadge } from '@/components/StatusBadge';
import { Providers } from '@/lib/auth-context';

describe('FinCore Frontend UI & Accessibility Tests', () => {
  it('renders clean hero without top banner and shows all 5 role demo launchers', () => {
    render(
      <Providers>
        <LandingPage />
      </Providers>,
    );

    expect(screen.queryByText(/SIMULATED FINTECH ASSESSMENT PLATFORM/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Digital Wallet, Ledger & Payment Processing Platform/i)).toBeInTheDocument();
    expect(screen.getByText(/Customer \(Alice Mercer\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Support Agent \(Clara Chen\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Operations Analyst \(David Park\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Finance Admin \(Elena Rostova\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Platform Admin \(Marcus Sterling\)/i)).toBeInTheDocument();
  });

  it('renders semantic status badges cleanly', () => {
    render(
      <div>
        <StatusBadge status="SETTLED" />
        <StatusBadge status="MISMATCH_AMOUNT" />
      </div>,
    );
    expect(screen.getByText('SETTLED')).toBeInTheDocument();
    expect(screen.getByText('MISMATCH AMOUNT')).toBeInTheDocument();
  });
});
