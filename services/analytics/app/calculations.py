from __future__ import annotations

from decimal import Decimal, ROUND_HALF_EVEN, ROUND_HALF_UP, getcontext
from typing import Dict, Tuple

from app.models import (
    FeeRequest,
    FeeResponse,
    InterestRequest,
    InterestResponse,
    ReconciliationRequest,
    ReconciliationResponse,
    ReconciliationResultItem,
    RoundingRule,
    StatementLineOutput,
    StatementRequest,
    StatementResponse,
    TransferChannel,
)

# High internal precision (28 digits) before explicit 2dp or 4dp quantization
getcontext().prec = 28

CENTS = Decimal("0.01")
LEDGER_DP = Decimal("0.0001")
ZERO = Decimal("0.0000")

ROUNDING_MAP = {
    RoundingRule.HALF_EVEN: ROUND_HALF_EVEN,
    RoundingRule.HALF_UP: ROUND_HALF_UP,
}

# Fee schedules expressed strictly in basis points (1 bps = 0.01% = 0.0001) + flat Decimal fee
CHANNEL_FEE_SCHEDULE: Dict[TransferChannel, Tuple[int, Decimal, Decimal]] = {
    # channel: (bps, flat_fee, min_fee_if_nonzero)
    TransferChannel.INTERNAL: (0, Decimal("0.0000"), Decimal("0.0000")),
    TransferChannel.EXTERNAL_SANDBOX: (35, Decimal("0.5000"), Decimal("0.5000")),
    TransferChannel.CARD_TOPUP: (150, Decimal("0.3000"), Decimal("0.3000")),
}

TIER_DISCOUNT_MULTIPLIER: Dict[str, Decimal] = {
    "STANDARD": Decimal("1.00"),
    "PREMIUM": Decimal("0.50"),
    "ENTERPRISE": Decimal("0.25"),
}


def quantize_money(value: Decimal, scale: Decimal = CENTS, rule: RoundingRule = RoundingRule.HALF_EVEN) -> Decimal:
    return value.quantize(scale, rounding=ROUNDING_MAP[rule])


def format_4dp(value: Decimal) -> str:
    return f"{value.quantize(LEDGER_DP, rounding=ROUND_HALF_EVEN):.4f}"


def calculate_fee(req: FeeRequest) -> FeeResponse:
    bps, flat_fee, min_fee = CHANNEL_FEE_SCHEDULE[req.channel]
    tier_mult = TIER_DISCOUNT_MULTIPLIER[req.tier]

    if bps == 0 and flat_fee == ZERO:
        fee = ZERO
        effective_bps = 0
    else:
        variable_fee = (req.amount * Decimal(bps) / Decimal("10000")) * tier_mult
        raw_fee = (variable_fee + flat_fee * tier_mult)
        fee = quantize_money(max(raw_fee, min_fee * tier_mult), CENTS, req.rounding)
        effective_bps = int(((fee / req.amount) * Decimal("10000")).to_integral_value(rounding=ROUND_HALF_UP))

    net_total = quantize_money(req.amount + fee, LEDGER_DP, req.rounding)
    return FeeResponse(
        principal=format_4dp(req.amount),
        fee_amount=format_4dp(fee),
        net_total=format_4dp(net_total),
        effective_rate_bps=effective_bps,
        rounding_rule=req.rounding.value,
        currency=req.currency,
    )


def calculate_interest(req: InterestRequest) -> InterestResponse:
    annual_rate = Decimal(req.annual_rate_bps) / Decimal("10000")
    if annual_rate == Decimal("0") or req.principal == Decimal("0"):
        return InterestResponse(
            principal=format_4dp(req.principal),
            accrued_interest="0.0000",
            ending_balance=format_4dp(req.principal),
            effective_apy_percent="0.00",
            rounding_rule=req.rounding.value,
        )

    n = Decimal(req.compounding_periods_per_year)
    t_years = Decimal(req.days) / Decimal(req.day_count_basis)
    # Compound interest with exact Decimal exponentiation via integer periods + fractional simple remainder
    total_periods = n * t_years
    whole_periods = int(total_periods)
    remainder_period = total_periods - Decimal(whole_periods)

    periodic_rate = annual_rate / n
    compounded = req.principal * ((Decimal("1") + periodic_rate) ** whole_periods)
    if remainder_period > Decimal("0"):
        compounded = compounded * (Decimal("1") + periodic_rate * remainder_period)

    raw_interest = compounded - req.principal
    accrued = quantize_money(raw_interest, CENTS, req.rounding)
    ending = req.principal + accrued
    apy = (((Decimal("1") + periodic_rate) ** req.compounding_periods_per_year) - Decimal("1")) * Decimal("100")

    return InterestResponse(
        principal=format_4dp(req.principal),
        accrued_interest=format_4dp(accrued),
        ending_balance=format_4dp(ending),
        effective_apy_percent=f"{quantize_money(apy, CENTS, req.rounding):.2f}",
        rounding_rule=req.rounding.value,
    )


def generate_statement(req: StatementRequest) -> StatementResponse:
    sorted_entries = sorted(req.entries, key=lambda e: (e.created_at, e.entry_id))
    running = req.opening_balance
    total_credits = ZERO
    total_debits = ZERO
    lines: list[StatementLineOutput] = []

    for entry in sorted_entries:
        if entry.entry_type == "CREDIT":
            running = running + entry.amount
            total_credits = total_credits + entry.amount
        else:
            running = running - entry.amount
            total_debits = total_debits + entry.amount

        lines.append(
            StatementLineOutput(
                entry_id=entry.entry_id,
                tx_reference=entry.tx_reference,
                tx_type=entry.tx_type,
                entry_type=entry.entry_type,
                amount=format_4dp(entry.amount),
                running_balance=format_4dp(running),
                description=entry.description,
                created_at=entry.created_at,
            )
        )

    days_in_period = max(1, (req.period_end - req.period_start).days or 1)
    avg_balance = max(ZERO, (req.opening_balance + running) / Decimal("2"))
    interest_resp = calculate_interest(
        InterestRequest(
            principal=avg_balance,
            annual_rate_bps=req.annual_interest_bps,
            days=days_in_period,
        )
    )

    net_change = total_credits - total_debits
    return StatementResponse(
        wallet_id=req.wallet_id,
        account_number=req.account_number,
        currency=req.currency,
        period_start=req.period_start,
        period_end=req.period_end,
        opening_balance=format_4dp(req.opening_balance),
        total_credits=format_4dp(total_credits),
        total_debits=format_4dp(total_debits),
        net_change=format_4dp(net_change),
        estimated_period_interest=interest_resp.accrued_interest,
        closing_balance=format_4dp(running),
        entry_count=len(lines),
        simulated_notice="SIMULATED FINANCIAL STATEMENT — FOR ASSESSMENT & EDUCATIONAL USE ONLY",
        lines=lines,
    )


def evaluate_reconciliation(req: ReconciliationRequest) -> ReconciliationResponse:
    matched = 0
    mismatch = 0
    missing_internal = 0
    missing_provider = 0
    total_abs_variance = ZERO
    results: list[ReconciliationResultItem] = []

    for item in req.items:
        if item.internal_amount is None and item.provider_amount is not None:
            status = "MISSING_INTERNAL"
            variance = item.provider_amount
            missing_internal += 1
        elif item.provider_amount is None and item.internal_amount is not None:
            status = "MISSING_PROVIDER"
            variance = item.internal_amount
            missing_provider += 1
        elif item.internal_amount is None and item.provider_amount is None:
            status = "MISSING_BOTH"
            variance = ZERO
            mismatch += 1
        else:
            assert item.internal_amount is not None and item.provider_amount is not None
            diff = item.provider_amount - item.internal_amount
            if diff == Decimal("0"):
                status = "MATCHED"
                variance = ZERO
                matched += 1
            else:
                status = "MISMATCH_AMOUNT"
                variance = diff
                mismatch += 1

        total_abs_variance += abs(variance)
        results.append(
            ReconciliationResultItem(
                reference_id=item.reference_id,
                status=status,
                variance=format_4dp(variance),
                internal_amount=format_4dp(item.internal_amount) if item.internal_amount is not None else None,
                provider_amount=format_4dp(item.provider_amount) if item.provider_amount is not None else None,
            )
        )

    return ReconciliationResponse(
        batch_reference=req.batch_reference,
        total_items=len(req.items),
        matched_count=matched,
        mismatch_count=mismatch,
        missing_internal_count=missing_internal,
        missing_provider_count=missing_provider,
        total_abs_variance=format_4dp(total_abs_variance),
        results=results,
    )
