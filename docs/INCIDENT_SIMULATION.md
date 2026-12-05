# Financial Incident Simulation & Capstone Proof (Assessment 15 & Section 7)

This document details the controlled incident scenarios verified both via automated tests (`services/api/tests/webhooks_reconciliation_capstone.test.ts`, `services/api/tests/ledger_and_concurrency.test.ts`) and live via the **Incident Lab** in `/ops` (`POST /api/v1/ops/incidents/simulate`).

## Incident 1: Duplicate Payment Webhook Replay
- **Timeline**: Provider delivered `evt_test_replay_001` twice for `payment_intent.succeeded` (500.0000 USD).
- **Root Cause**: Network timeout caused provider retry of an already-settled webhook event.
- **Corrective Action & Prevention**: `webhook_events.provider_event_id` UNIQUE constraint inside the atomic transaction returns `{ deduplicated: true, action: "DUPLICATE_IGNORED" }`. Invalid-signature attempts are logged to `audit_logs` rather than `webhook_events` so unauthenticated attackers cannot poison deduplication keys.
- **Proof of Recovery**: Customer wallet balance increases by exactly `500.0000`, never `1000.0000`.

## Incident 2: Concurrent Overdraft Race Condition
- **Timeline**: 4 parallel `POST /api/v1/transfers` requests of `3,000.0000` USD each fired simultaneously against a wallet holding `8,920.5000` USD.
- **Root Cause**: Concurrent requests attempting to spend overlapping available balance.
- **Corrective Action & Prevention**: `postDoubleEntryTransaction` acquires deterministic `SELECT ... FROM accounts WHERE id = ANY($1) ORDER BY id ASC FOR UPDATE` row locks before computing `ledger_balance - active_holds`.
- **Proof of Recovery**: Exactly 2 transfers settle (`6,000.0000`); 2 fail cleanly with `422 INSUFFICIENT_FUNDS`. Ledger zero-sum variance remains `0.0000`.

## Incident 3: Unbalanced Ledger Attempt
- **Timeline**: Injected `DEBIT 100.0000` vs `CREDIT 99.0000` transaction directly at service & SQL layers.
- **Root Cause**: Malformed or corrupted posting attempt.
- **Corrective Action & Prevention**: Rejected by both `postDoubleEntryTransaction` validation and PostgreSQL `DEFERRABLE INITIALLY DEFERRED` constraint trigger `trg_ledger_tx_balanced`.

## Incident 4: Mismatched Provider Settlement
- **Timeline**: Provider reported `495.0000` USD vs internal `500.0000` USD (`745.0000` vs `750.0000` in batch test).
- **Root Cause**: Unrecorded provider fee deduction.
- **Corrective Action & Prevention**: Python FastAPI reconciliation evaluator & `POST /api/v1/ops/reconcile` flag record as `MISMATCH_AMOUNT`, surfacing it for `finance_admin` resolution with sensitive re-auth (`PATCH /api/v1/ops/settlements/:id/resolve`).

## Incident 5: Suspicious Velocity Burst
- **Timeline**: 6+ rapid transfers in 10 minutes + high-value spike (`>= 4x` median).
- **Root Cause**: High-velocity automated/anomalous activity.
- **Corrective Action & Prevention**: FastAPI `/api/v1/risk/score` scores `100/100 (CRITICAL)` and inserts a `risk_alerts` row with the explicit decision-support disclaimer.
