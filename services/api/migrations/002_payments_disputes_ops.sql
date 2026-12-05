-- =============================================================================
-- Migration 002: Transfers, Idempotency, Payment Intents, Webhooks, Disputes,
-- Settlements, Reconciliation, Risk Alerts & Sandbox Notifications
-- =============================================================================

-- Idempotency Keys (Assessment 07)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(128) NOT NULL,
  route VARCHAR(128) NOT NULL,
  request_hash VARCHAR(128) NOT NULL,
  status_code INTEGER NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, idempotency_key, route)
);

-- Transfers
CREATE TABLE IF NOT EXISTS transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  source_wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  destination_wallet_id UUID REFERENCES wallets(id) ON DELETE RESTRICT,
  beneficiary_id UUID REFERENCES beneficiaries(id) ON DELETE RESTRICT,
  ledger_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  fee_ledger_transaction_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  fee_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (fee_amount >= 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  status VARCHAR(24) NOT NULL CHECK (
    status IN ('PENDING', 'PROCESSING', 'SETTLED', 'FAILED', 'REVERSED')
  ),
  idempotency_key VARCHAR(128),
  failure_reason TEXT,
  memo VARCHAR(240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transfers_user_created ON transfers(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status);

-- Payment Intents (Test-mode provider integration)
CREATE TABLE IF NOT EXISTS payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  wallet_id UUID NOT NULL REFERENCES wallets(id) ON DELETE RESTRICT,
  provider VARCHAR(40) NOT NULL DEFAULT 'SANDBOX_PAY',
  provider_intent_id VARCHAR(96) NOT NULL UNIQUE,
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  status VARCHAR(32) NOT NULL CHECK (
    status IN ('REQUIRES_CONFIRMATION', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED')
  ),
  refunded_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (refunded_amount >= 0),
  ledger_transaction_id UUID REFERENCES ledger_transactions(id),
  idempotency_key VARCHAR(128),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_intents_user ON payment_intents(user_id, created_at DESC);

-- Webhook Events (Deduplicated by provider_event_id)
CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider VARCHAR(40) NOT NULL DEFAULT 'SANDBOX_PAY',
  provider_event_id VARCHAR(128) NOT NULL UNIQUE,
  event_type VARCHAR(64) NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  payload JSONB NOT NULL,
  processing_status VARCHAR(24) NOT NULL DEFAULT 'PROCESSED' CHECK (
    processing_status IN ('RECEIVED', 'PROCESSED', 'DUPLICATE_IGNORED', 'FAILED')
  ),
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

-- Settlements & Reconciliation Records
CREATE TABLE IF NOT EXISTS settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_reference VARCHAR(64) NOT NULL,
  payment_intent_id UUID REFERENCES payment_intents(id),
  provider_event_id VARCHAR(128),
  expected_amount NUMERIC(19, 4) NOT NULL,
  provider_amount NUMERIC(19, 4) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  reconciliation_status VARCHAR(32) NOT NULL CHECK (
    reconciliation_status IN ('MATCHED', 'MISMATCH_AMOUNT', 'MISSING_INTERNAL', 'MISSING_PROVIDER', 'RESOLVED')
  ),
  notes TEXT,
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_settlements_status ON settlements(reconciliation_status);

-- Disputes
CREATE TABLE IF NOT EXISTS disputes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  transfer_id UUID REFERENCES transfers(id) ON DELETE RESTRICT,
  payment_intent_id UUID REFERENCES payment_intents(id) ON DELETE RESTRICT,
  reason_code VARCHAR(48) NOT NULL CHECK (
    reason_code IN ('UNAUTHORIZED_ACTIVITY', 'DUPLICATE_CHARGE', 'INCORRECT_AMOUNT', 'SERVICE_NOT_RECEIVED', 'OTHER')
  ),
  description TEXT NOT NULL,
  disputed_amount NUMERIC(19, 4) NOT NULL CHECK (disputed_amount > 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'UNDER_REVIEW', 'RESOLVED_REFUNDED', 'REJECTED')
  ),
  assigned_to UUID REFERENCES users(id),
  resolution_notes TEXT,
  refund_ledger_transaction_id UUID REFERENCES ledger_transactions(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_disputes_user ON disputes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes(status);

-- Risk Alerts (Decision support only — not proof of fraud)
CREATE TABLE IF NOT EXISTS risk_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transfer_id UUID REFERENCES transfers(id) ON DELETE SET NULL,
  risk_score INTEGER NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  disclaimer TEXT NOT NULL DEFAULT 'Decision support indicator only; does not constitute proof of fraud.',
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (
    status IN ('OPEN', 'ACKNOWLEDGED', 'ESCALATED', 'DISMISSED')
  ),
  reviewed_by UUID REFERENCES users(id),
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_risk_alerts_status ON risk_alerts(status, severity);

-- Notification Sandbox Outbox (Email / SMS simulation)
CREATE TABLE IF NOT EXISTS notification_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('EMAIL', 'SMS')),
  recipient VARCHAR(255) NOT NULL,
  subject VARCHAR(200),
  body TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'SENT_SANDBOX' CHECK (status IN ('QUEUED', 'SENT_SANDBOX', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 1,
  correlation_id VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Background Job Dead-Letter / Execution Registry (Retry-safe recovery)
CREATE TABLE IF NOT EXISTS background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_key VARCHAR(128) NOT NULL UNIQUE,
  job_type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
