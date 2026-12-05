import { env } from '../config/env.js';
import { formatUnitsToMoney, parseMoneyToUnits } from './money.js';

export interface FeeQuote {
  feeAmount: string;
  netTotal: string;
  effectiveRateBps: number;
  source: 'fastapi' | 'local-decimal-fallback';
}

export interface RiskEvaluation {
  riskScore: number;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  recommendedAction: string;
  flags: Array<{ code: string; severity: string; weight: number; explanation: string }>;
  disclaimer: string;
  source: 'fastapi' | 'local-fallback';
}

export async function getTransferFeeQuote(
  amount: string,
  currency: string,
  channel: 'INTERNAL' | 'EXTERNAL_SANDBOX' | 'CARD_TOPUP',
): Promise<FeeQuote> {
  try {
    const res = await fetch(`${env.ANALYTICS_URL}/api/v1/calculate/fee`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, currency, channel }),
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        fee_amount: string;
        net_total: string;
        effective_rate_bps: number;
      };
      return {
        feeAmount: data.fee_amount,
        netTotal: data.net_total,
        effectiveRateBps: data.effective_rate_bps,
        source: 'fastapi',
      };
    }
  } catch {
    // Graceful degradation when analytics service is offline (e.g., isolated API unit tests)
  }

  const units = parseMoneyToUnits(amount);
  let feeUnits = 0n;
  let bps = 0;
  if (channel === 'EXTERNAL_SANDBOX') {
    // 35 bps + $0.50 flat fee using BigInt banker's rounding to nearest cent (100 units)
    const raw = (units * 35n) / 10_000n + 5000n;
    feeUnits = ((raw + 50n) / 100n) * 100n;
    bps = 35;
  } else if (channel === 'CARD_TOPUP') {
    const raw = (units * 150n) / 10_000n + 3000n;
    feeUnits = ((raw + 50n) / 100n) * 100n;
    bps = 150;
  }
  return {
    feeAmount: formatUnitsToMoney(feeUnits),
    netTotal: formatUnitsToMoney(units + feeUnits),
    effectiveRateBps: bps,
    source: 'local-decimal-fallback',
  };
}

export async function evaluateTransferRisk(payload: {
  userId: string;
  proposedAmount: string;
  currency: string;
  channel: 'INTERNAL' | 'EXTERNAL_SANDBOX';
  recentTransactions: Array<{ amount: string; created_at: string; channel: string }>;
  newBeneficiariesLast24h: number;
}): Promise<RiskEvaluation> {
  try {
    const res = await fetch(`${env.ANALYTICS_URL}/api/v1/risk/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        user_id: payload.userId,
        proposed_amount: payload.proposedAmount,
        currency: payload.currency,
        channel: payload.channel,
        recent_transactions: payload.recentTransactions,
        new_beneficiaries_last_24h: payload.newBeneficiariesLast24h,
      }),
      signal: AbortSignal.timeout(env.ANALYTICS_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        risk_score: number;
        severity: RiskEvaluation['severity'];
        recommended_action: string;
        flags: RiskEvaluation['flags'];
        decision_support_disclaimer: string;
      };
      return {
        riskScore: data.risk_score,
        severity: data.severity,
        recommendedAction: data.recommended_action,
        flags: data.flags,
        disclaimer: data.decision_support_disclaimer,
        source: 'fastapi',
      };
    }
  } catch {
    // Graceful fallback
  }

  const units = parseMoneyToUnits(payload.proposedAmount);
  const flags: RiskEvaluation['flags'] = [];
  let score = 0;
  if (payload.recentTransactions.length >= 5) {
    score += 35;
    flags.push({
      code: 'HIGH_VELOCITY',
      severity: 'HIGH',
      weight: 35,
      explanation: `${payload.recentTransactions.length} recent transfers detected.`,
    });
  }
  if (units >= parseMoneyToUnits('10000.00')) {
    score += 25;
    flags.push({
      code: 'HIGH_VALUE_TRANSFER',
      severity: 'MEDIUM',
      weight: 25,
      explanation: 'Transfer exceeds 10,000 review threshold.',
    });
  }
  const severity: RiskEvaluation['severity'] =
    score >= 75 ? 'CRITICAL' : score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW';
  return {
    riskScore: Math.min(100, score),
    severity,
    recommendedAction: score >= 50 ? 'STEP_UP_REAUTH_RECOMMENDED' : 'ALLOW',
    flags,
    disclaimer: 'Decision support indicator only; does not constitute proof of fraud.',
    source: 'local-fallback',
  };
}
