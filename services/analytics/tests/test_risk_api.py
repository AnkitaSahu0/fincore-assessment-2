from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_ready():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["decimalPrecision"] is True
    assert "x-request-id" in r.headers

    r_ready = client.get("/ready")
    assert r_ready.status_code == 200


def test_fee_api_rejects_invalid_and_negative_amounts():
    bad = client.post("/api/v1/calculate/fee", json={"amount": "-5.00", "currency": "USD"})
    assert bad.status_code == 422

    ok = client.post(
        "/api/v1/calculate/fee",
        json={"amount": "100.00", "currency": "USD", "channel": "EXTERNAL_SANDBOX", "tier": "PREMIUM"},
    )
    assert ok.status_code == 200
    data = ok.json()
    assert data["fee_amount"] == "0.4200"
    assert data["net_total"] == "100.4200"


def test_risk_scoring_velocity_spike_and_disclaimer():
    now = datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc)
    recent = [
        {"amount": "50.00", "created_at": (now - timedelta(minutes=i)).isoformat()}
        for i in range(1, 7)
    ]
    res = client.post(
        "/api/v1/risk/score",
        json={
            "user_id": "user-1",
            "proposed_amount": "12000.00",
            "currency": "USD",
            "channel": "EXTERNAL_SANDBOX",
            "recent_transactions": recent,
            "new_beneficiaries_last_24h": 4,
            "failed_auth_attempts_last_1h": 3,
            "evaluated_at": now.isoformat(),
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["risk_score"] == 100
    assert body["severity"] == "CRITICAL"
    assert body["recommended_action"] == "HOLD_FOR_ANALYST_REVIEW"
    assert "NOT constitute proof of fraud" in body["decision_support_disclaimer"]
    flag_codes = {f["code"] for f in body["flags"]}
    assert "HIGH_VELOCITY_10M" in flag_codes
    assert "AMOUNT_SPIKE_VS_MEDIAN" in flag_codes
    assert "RECENT_AUTH_FAILURES" in flag_codes


def test_ops_report_endpoint():
    now = datetime.now(timezone.utc).isoformat()
    res = client.post(
        "/api/v1/risk/report",
        json={
            "window_label": "daily_ops",
            "transactions": [
                {"tx_id": "t1", "user_id": "u1", "amount": "100.00", "status": "SETTLED", "risk_score": 10, "created_at": now},
                {"tx_id": "t2", "user_id": "u2", "amount": "500.00", "status": "REVERSED", "risk_score": 65, "created_at": now},
            ],
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["total_volume"] == "600.0000"
    assert data["settled_volume"] == "100.0000"
    assert data["reversed_or_failed_volume"] == "500.0000"
    assert data["high_risk_flagged_count"] == 1
