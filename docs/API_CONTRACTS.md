# FinCore Financial API Contracts (Assessment 13)

## 1. Consistent Response & Error Envelope
Every `/api/v1/*` response returns:
```json
{
  "success": true,
  "data": {},
  "error": null,
  "meta": null,
  "requestId": "uuid-correlation-id"
}
```
Error responses never expose stack traces or database internals:
| HTTP | `error.code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Schema or decimal format validation failed |
| 401 | `UNAUTHORIZED` | Missing/expired/revoked JWT or invalid MFA code |
| 401 | `INVALID_WEBHOOK_SIGNATURE` | HMAC-SHA256 verification or replay window check failed |
| 403 | `REAUTH_REQUIRED` | Sensitive action requires `X-Reauth-Token` from `/auth/reauth` |
| 403 | `FORBIDDEN` | RBAC role or resource-ownership check failed |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `Idempotency-Key` reused with a different request payload |
| 422 | `INSUFFICIENT_FUNDS` | Available balance (`ledger - active_holds`) insufficient |
| 422 | `LEDGER_INVARIANT_REJECTED` | Double-entry balance or immutability trigger rejected mutation |

## 2. Transaction Lifecycle & Ledger Semantics
```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PROCESSING
    PROCESSING --> SETTLED
    PROCESSING --> FAILED
    SETTLED --> REVERSED: Offsetting REVERSAL tx (original entries immutable)
```
- **Zero-Sum Rule**: Every `ledger_transaction` enforces `SUM(DEBIT) == SUM(CREDIT)` via both application checks and PostgreSQL `DEFERRABLE INITIALLY DEFERRED` constraint trigger `trg_ledger_tx_balanced`.
- **Immutability**: `UPDATE` and `DELETE` on `ledger_entries` are rejected by `trg_ledger_entries_immutable`.

## 3. Idempotency Contract
- `POST /api/v1/transfers` requires `Idempotency-Key` header (min 4 chars).
- We store `(user_id, idempotency_key, route)` -> `SHA-256(canonical_payload)` + `status_code` + `response_body`.
- Identical retries replay the exact stored response (`idempotentReplay: true`) without re-executing ledger postings.
- Reusing the same key with a different payload returns `409 IDEMPOTENCY_KEY_REUSED`.

## 4. Webhook Signature Verification
- Header: `X-FinCore-Signature: t=<unix_seconds>,v1=<hex_hmac_sha256>`
- Signed message: `${t}.${rawRequestBody}` using `WEBHOOK_SIGNING_SECRET`.
- Tolerance window: `WEBHOOK_TOLERANCE_SECONDS` (default `300s`).
- Deduplication: `webhook_events.provider_event_id` unique constraint ensures replayed signed events return `200 { deduplicated: true, action: "DUPLICATE_IGNORED" }` without double-crediting.

## 5. Statement Exports & Test-Mode Setup
- `GET /api/v1/statements/:walletId?start=...&end=...&format=json|csv`
- Seeded demo accounts (password `FinCoreDemo!2026`, simulated MFA `123456`):
  - `customer@fincore.demo`, `bob@fincore.demo`, `support@fincore.demo`, `analyst@fincore.demo`, `finance@fincore.demo`, `admin@fincore.demo`.
