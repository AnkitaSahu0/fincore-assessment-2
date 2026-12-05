"""Benchmark comparing Decimal exact arithmetic vs binary float drift (Assessment 05)."""
from __future__ import annotations

import time
from decimal import Decimal

from app.calculations import calculate_fee
from app.models import Currency, FeeRequest, TransferChannel


def run_precision_and_throughput_benchmark(iterations: int = 10_000) -> dict:
    # Demonstrate binary float classic accumulation drift: 0.1 + 0.2 != 0.3
    float_sum = 0.0
    decimal_sum = Decimal("0.00")
    for _ in range(1000):
        float_sum += 0.1
        decimal_sum += Decimal("0.10")

    start = time.perf_counter()
    for i in range(iterations):
        amt = Decimal("100.00") + Decimal(i % 97) * Decimal("0.01")
        calculate_fee(
            FeeRequest(
                amount=amt,
                currency=Currency.USD,
                channel=TransferChannel.EXTERNAL_SANDBOX,
            )
        )
    elapsed_ms = (time.perf_counter() - start) * 1000.0

    return {
        "iterations": iterations,
        "elapsed_ms": round(elapsed_ms, 2),
        "ops_per_sec": round(iterations / (elapsed_ms / 1000.0), 1),
        "float_1000x_0_1": repr(float_sum),
        "decimal_1000x_0_10": str(decimal_sum),
        "float_drift": repr(float_sum - 100.0),
    }


if __name__ == "__main__":
    print(run_precision_and_throughput_benchmark())
