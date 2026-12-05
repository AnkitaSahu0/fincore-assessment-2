from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from statistics import median
from typing import List

from app.calculations import ZERO, format_4dp
from app.models import (
    OpsReportRequest,
    OpsReportResponse,
    RiskFlag,
    RiskScoreRequest,
    RiskScoreResponse,
    TransferChannel,
)

DECISION_SUPPORT_DISCLAIMER = (
    "Risk scores and flags are automated decision-support indicators based on synthetic velocity "
    "and pattern heuristics. They do NOT constitute proof of fraud and require human review."
)


def _severity_from_score(score: int) -> str:
    if score >= 75:
        return "CRITICAL"
    if score >= 50:
        return "HIGH"
    if score >= 25:
        return "MEDIUM"
    return "LOW"


def score_transaction_risk(req: RiskScoreRequest) -> RiskScoreResponse:
    now = req.evaluated_at or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)

    flags: List[RiskFlag] = []
    score = 0

    # 1. Short-window transaction velocity (last 10 minutes & last 1 hour)
    recent_10m = []
    recent_1h = []
    for tx in req.recent_transactions:
        tx_dt = tx.created_at if tx.created_at.tzinfo else tx.created_at.replace(tzinfo=timezone.utc)
        delta = now - tx_dt
        if timedelta(0) <= delta <= timedelta(minutes=10):
            recent_10m.append(tx)
        if timedelta(0) <= delta <= timedelta(hours=1):
            recent_1h.append(tx)

    if len(recent_10m) >= 5:
        weight = 35
        score += weight
        flags.append(
            RiskFlag(
                code="HIGH_VELOCITY_10M",
                severity="HIGH",
                weight=weight,
                explanation=f"{len(recent_10m)} transfers initiated in the last 10 minutes.",
            )
        )
    elif len(recent_1h) >= 8:
        weight = 20
        score += weight
        flags.append(
            RiskFlag(
                code="ELEVATED_VELOCITY_1H",
                severity="MEDIUM",
                weight=weight,
                explanation=f"{len(recent_1h)} transfers initiated in the last 60 minutes.",
            )
        )

    # 2. Unusual amount spike relative to user's historical median
    if len(req.recent_transactions) >= 3:
        hist_amounts = [float(tx.amount) for tx in req.recent_transactions]
        med = Decimal(str(median(hist_amounts)))
        if med > Decimal("0") and req.proposed_amount >= med * Decimal("4"):
            weight = 30
            score += weight
            flags.append(
                RiskFlag(
                    code="AMOUNT_SPIKE_VS_MEDIAN",
                    severity="HIGH",
                    weight=weight,
                    explanation=f"Proposed amount ({req.proposed_amount}) is >= 4x historical median ({med}).",
                )
            )

    # 3. Absolute high-value threshold check
    if req.proposed_amount >= Decimal("10000.00"):
        weight = 20
        score += weight
        flags.append(
            RiskFlag(
                code="HIGH_VALUE_TRANSFER",
                severity="MEDIUM",
                weight=weight,
                explanation=f"High-value transfer ({req.proposed_amount} {req.currency.value}) exceeds 10,000 review threshold.",
            )
        )

    # 4. Beneficiary churn + external sandbox channel
    if req.new_beneficiaries_last_24h >= 3:
        weight = 20
        score += weight
        flags.append(
            RiskFlag(
                code="RAPID_BENEFICIARY_CHURN",
                severity="MEDIUM",
                weight=weight,
                explanation=f"{req.new_beneficiaries_last_24h} new beneficiaries added within 24 hours.",
            )
        )

    if req.channel == TransferChannel.EXTERNAL_SANDBOX and req.proposed_amount >= Decimal("5000.00"):
        weight = 10
        score += weight
        flags.append(
            RiskFlag(
                code="LARGE_EXTERNAL_OUTFLOW",
                severity="LOW",
                weight=weight,
                explanation="Large outflow routed to external sandbox destination.",
            )
        )

    # 5. Auth anomaly signal
    if req.failed_auth_attempts_last_1h >= 3:
        weight = 25
        score += weight
        flags.append(
            RiskFlag(
                code="RECENT_AUTH_FAILURES",
                severity="HIGH",
                weight=weight,
                explanation=f"{req.failed_auth_attempts_last_1h} failed authentication attempts in the last hour.",
            )
        )

    bounded_score = min(100, score)
    severity = _severity_from_score(bounded_score)
    if bounded_score >= 75:
        action = "HOLD_FOR_ANALYST_REVIEW"
    elif bounded_score >= 50:
        action = "STEP_UP_REAUTH_RECOMMENDED"
    elif bounded_score >= 25:
        action = "MONITOR_AND_LOG"
    else:
        action = "ALLOW"

    return RiskScoreResponse(
        user_id=req.user_id,
        risk_score=bounded_score,
        severity=severity,
        recommended_action=action,
        flags=flags,
        decision_support_disclaimer=DECISION_SUPPORT_DISCLAIMER,
    )


def generate_ops_report(req: OpsReportRequest) -> OpsReportResponse:
    total_vol = ZERO
    settled_vol = ZERO
    rev_fail_vol = ZERO
    high_risk = 0

    for tx in req.transactions:
        total_vol += tx.amount
        if tx.status in ("SETTLED", "POSTED", "SUCCEEDED"):
            settled_vol += tx.amount
        elif tx.status in ("REVERSED", "FAILED"):
            rev_fail_vol += tx.amount
        if tx.risk_score >= 50:
            high_risk += 1

    count = len(req.transactions)
    avg_ticket = (total_vol / Decimal(count)) if count > 0 else ZERO

    return OpsReportResponse(
        window_label=req.window_label,
        total_volume=format_4dp(total_vol),
        settled_volume=format_4dp(settled_vol),
        reversed_or_failed_volume=format_4dp(rev_fail_vol),
        tx_count=count,
        high_risk_flagged_count=high_risk,
        average_ticket_size=format_4dp(avg_ticket),
        decision_support_disclaimer=DECISION_SUPPORT_DISCLAIMER,
    )
