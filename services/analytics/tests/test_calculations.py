from datetime import datetime, timezone
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.benchmark import run_precision_and_throughput_benchmark
from app.calculations import (
    calculate_fee,
    calculate_interest,
    evaluate_reconciliation,
    generate_statement,
)
from app.models import (
    Currency,
    FeeRequest,
    InterestRequest,
    ReconciliationItem,
    ReconciliationRequest,
    RoundingRule,
    StatementLineInput,
    StatementRequest,
    TransferChannel,
)


def test_internal_transfer_has_zero_fee():
    res = calculate_fee(
        FeeRequest(
            amount=Decimal("250.00"),
            currency=Currency.USD,
            channel=TransferChannel.INTERNAL,
        )
    )
    assert res.fee_amount == "0.0000"
    assert res.net_total == "250.0000"
    assert res.effective_rate_bps == 0


def test_rounding_boundary_half_even_vs_half_up():
    # External sandbox: 35 bps (0.0035) + 0.50 flat fee.
    # For amount = 10.00 -> 0.035 + 0.50 = 0.535 (exact half-cent!)
    half_even = calculate_fee(
        FeeRequest(
            amount=Decimal("10.00"),
            channel=TransferChannel.EXTERNAL_SANDBOX,
            rounding=RoundingRule.HALF_EVEN,
        )
    )
    half_up = calculate_fee(
        FeeRequest(
            amount=Decimal("10.00"),
            channel=TransferChannel.EXTERNAL_SANDBOX,
            rounding=RoundingRule.HALF_UP,
        )
    )
    # 0.535 rounds to 0.54 under both ROUND_HALF_EVEN (4 is even) and ROUND_HALF_UP.
    assert half_even.fee_amount == "0.5400"
    assert half_up.fee_amount == "0.5400"

    # Now choose amount where raw fee ends in .525 (even digit 2):
    # amount = 7.142857... let's use CARD_TOPUP (150 bps = 0.015, flat 0.30)
    # amount = 15.00 -> 15 * 0.015 + 0.30 = 0.225 + 0.30 = 0.525
    even_tie = calculate_fee(
        FeeRequest(
            amount=Decimal("15.00"),
            channel=TransferChannel.CARD_TOPUP,
            rounding=RoundingRule.HALF_EVEN,
        )
    )
    up_tie = calculate_fee(
        FeeRequest(
            amount=Decimal("15.00"),
            channel=TransferChannel.CARD_TOPUP,
            rounding=RoundingRule.HALF_UP,
        )
    )
    assert even_tie.fee_amount == "0.5200"
    assert up_tie.fee_amount == "0.5300"


def test_rejects_binary_float_inputs():
    with pytest.raises(ValidationError):
        FeeRequest(amount=10.5)  # type: ignore[arg-type]


def test_interest_zero_and_compound_boundaries():
    zero_res = calculate_interest(
        InterestRequest(principal=Decimal("0.00"), annual_rate_bps=450, days=30)
    )
    assert zero_res.accrued_interest == "0.0000"
    assert zero_res.ending_balance == "0.0000"

    comp_res = calculate_interest(
        InterestRequest(
            principal=Decimal("10000.00"),
            annual_rate_bps=400,
            days=365,
            compounding_periods_per_year=12,
        )
    )
    # 4% nominal compounded monthly on 10,000 -> ~407.42
    assert Decimal(comp_res.accrued_interest) == Decimal("407.4200")
    assert comp_res.effective_apy_percent == "4.07"


def test_statement_running_balance_and_reconciliation():
    t0 = datetime(2026, 11, 1, 0, 0, tzinfo=timezone.utc)
    t1 = datetime(2026, 11, 10, 12, 0, tzinfo=timezone.utc)
    t2 = datetime(2026, 11, 20, 15, 30, tzinfo=timezone.utc)
    t_end = datetime(2026, 11, 30, 23, 59, tzinfo=timezone.utc)

    stmt = generate_statement(
        StatementRequest(
            wallet_id="w-1",
            account_number="FC-1001",
            currency=Currency.USD,
            period_start=t0,
            period_end=t_end,
            opening_balance=Decimal("1000.0000"),
            entries=[
                StatementLineInput(
                    entry_id="e-2",
                    tx_reference="TX-2",
                    tx_type="TRANSFER",
                    entry_type="DEBIT",
                    amount=Decimal("250.5000"),
                    description="Transfer to Bob",
                    created_at=t2,
                ),
                StatementLineInput(
                    entry_id="e-1",
                    tx_reference="TX-1",
                    tx_type="FUNDING",
                    entry_type="CREDIT",
                    amount=Decimal("500.0000"),
                    description="Sandbox top-up",
                    created_at=t1,
                ),
            ],
        )
    )
    assert stmt.total_credits == "500.0000"
    assert stmt.total_debits == "250.5000"
    assert stmt.closing_balance == "1249.5000"
    assert stmt.lines[0].running_balance == "1500.0000"
    assert stmt.lines[1].running_balance == "1249.5000"
    assert "SIMULATED" in stmt.simulated_notice

    recon = evaluate_reconciliation(
        ReconciliationRequest(
            batch_reference="BATCH-01",
            items=[
                ReconciliationItem(reference_id="pi_1", internal_amount=Decimal("100.00"), provider_amount=Decimal("100.00")),
                ReconciliationItem(reference_id="pi_2", internal_amount=Decimal("100.00"), provider_amount=Decimal("99.50")),
                ReconciliationItem(reference_id="pi_3", internal_amount=None, provider_amount=Decimal("25.00")),
            ],
        )
    )
    assert recon.matched_count == 1
    assert recon.mismatch_count == 1
    assert recon.missing_internal_count == 1
    assert recon.total_abs_variance == "25.5000"


def test_decimal_benchmark_proves_zero_drift():
    bench = run_precision_and_throughput_benchmark(500)
    assert bench["decimal_1000x_0_10"] == "100.00"
    assert bench["ops_per_sec"] > 100
