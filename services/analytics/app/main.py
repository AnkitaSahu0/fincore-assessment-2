from __future__ import annotations

import time
import uuid
from typing import Dict

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from app.benchmark import run_precision_and_throughput_benchmark
from app.calculations import (
    calculate_fee,
    calculate_interest,
    evaluate_reconciliation,
    generate_statement,
)
from app.models import (
    FeeRequest,
    FeeResponse,
    InterestRequest,
    InterestResponse,
    OpsReportRequest,
    OpsReportResponse,
    ReconciliationRequest,
    ReconciliationResponse,
    RiskScoreRequest,
    RiskScoreResponse,
    StatementRequest,
    StatementResponse,
)
from app.risk import generate_ops_report, score_transaction_risk

app = FastAPI(
    title="FinCore Financial Calculations & Risk Analytics API",
    version="1.0.0",
    description="Decimal-exact fee, interest, statement, reconciliation, and decision-support risk analytics service.",
)

METRICS: Dict[str, int] = {
    "requests_total": 0,
    "fee_calculations": 0,
    "interest_calculations": 0,
    "risk_evaluations": 0,
}


@app.middleware("http")
async def attach_request_id_and_metrics(request: Request, call_next) -> Response:
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    METRICS["requests_total"] += 1
    try:
        response = await call_next(request)
    except Exception:
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "ANALYTICS_INTERNAL_ERROR", "message": "Internal analytics failure"}, "requestId": req_id},
        )
    elapsed_ms = (time.perf_counter() - start) * 1000.0
    response.headers["x-request-id"] = req_id
    response.headers["x-response-time-ms"] = f"{elapsed_ms:.2f}"
    return response


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "fincore-analytics", "decimalPrecision": True}


@app.get("/ready")
def ready() -> dict:
    return {"status": "ready", "service": "fincore-analytics"}


@app.get("/metrics")
def metrics() -> dict:
    return METRICS


@app.post("/api/v1/calculate/fee", response_model=FeeResponse)
def api_calculate_fee(payload: FeeRequest) -> FeeResponse:
    METRICS["fee_calculations"] += 1
    return calculate_fee(payload)


@app.post("/api/v1/calculate/interest", response_model=InterestResponse)
def api_calculate_interest(payload: InterestRequest) -> InterestResponse:
    METRICS["interest_calculations"] += 1
    return calculate_interest(payload)


@app.post("/api/v1/statements/generate", response_model=StatementResponse)
def api_generate_statement(payload: StatementRequest) -> StatementResponse:
    return generate_statement(payload)


@app.post("/api/v1/reconciliation/evaluate", response_model=ReconciliationResponse)
def api_evaluate_reconciliation(payload: ReconciliationRequest) -> ReconciliationResponse:
    return evaluate_reconciliation(payload)


@app.post("/api/v1/risk/score", response_model=RiskScoreResponse)
def api_score_risk(payload: RiskScoreRequest) -> RiskScoreResponse:
    METRICS["risk_evaluations"] += 1
    return score_transaction_risk(payload)


@app.post("/api/v1/risk/report", response_model=OpsReportResponse)
def api_ops_report(payload: OpsReportRequest) -> OpsReportResponse:
    return generate_ops_report(payload)


@app.get("/api/v1/benchmark")
def api_benchmark() -> dict:
    return run_precision_and_throughput_benchmark(5000)
