-- =============================================================================
-- Migration 001: Identity, RBAC, Sessions, Accounts, Wallets & Double-Entry Ledger
-- Assessment 03 (Double-entry ledger database) & Assessment 04 (Identity & Auth)
-- =============================================================================

-- Users & Roles
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  phone VARCHAR(32),
  role VARCHAR(32) NOT NULL CHECK (
    role IN ('customer', 'support_agent', 'operations_analyst', 'finance_admin', 'platform_admin')
  ),
  kyc_status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED' CHECK (
    kyc_status IN ('PENDING', 'VERIFIED', 'RESTRICTED')
  ),
  mfa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  mfa_secret_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- Refresh Tokens & Revocation List
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  user_agent TEXT,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);

-- Sensitive-Action Re-Authentication Grants
CREATE TABLE IF NOT EXISTS reauth_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_hash TEXT NOT NULL UNIQUE,
  action_scope VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ledger Chart of Accounts (Asset, Liability, Revenue, Clearing, System)
CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  account_number VARCHAR(32) NOT NULL UNIQUE,
  account_type VARCHAR(32) NOT NULL CHECK (
    account_type IN ('CUSTOMER_WALLET', 'SYSTEM_TREASURY', 'FEE_REVENUE', 'CLEARING_SUSPENSE', 'SETTLEMENT_POOL')
  ),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('ACTIVE', 'FROZEN', 'CLOSED')
  ),
  allow_negative BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_accounts_currency ON accounts(currency);

-- Customer Wallets (1:1 view/metadata over CUSTOMER_WALLET accounts)
CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  label VARCHAR(80) NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  daily_transfer_limit NUMERIC(19, 4) NOT NULL DEFAULT 25000.0000 CHECK (daily_transfer_limit >= 0),
  cached_available_balance NUMERIC(19, 4) NOT NULL DEFAULT 0.0000,
  cached_held_balance NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (cached_held_balance >= 0),
  is_simulated BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallets_user_id ON wallets(user_id);

-- Beneficiaries
CREATE TABLE IF NOT EXISTS beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  destination_type VARCHAR(24) NOT NULL CHECK (destination_type IN ('INTERNAL_WALLET', 'EXTERNAL_SANDBOX')),
  target_account_number VARCHAR(32) NOT NULL,
  bank_name VARCHAR(120) NOT NULL DEFAULT 'FinCore Simulated Bank',
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  status VARCHAR(24) NOT NULL DEFAULT 'VERIFIED' CHECK (status IN ('PENDING', 'VERIFIED', 'BLOCKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_beneficiaries_user_id ON beneficiaries(user_id);

-- Double-Entry Ledger Transactions (Header)
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code VARCHAR(64) NOT NULL UNIQUE,
  tx_type VARCHAR(32) NOT NULL CHECK (
    tx_type IN ('FUNDING', 'TRANSFER', 'PAYMENT', 'FEE', 'REFUND', 'REVERSAL', 'INTEREST', 'ADJUSTMENT')
  ),
  status VARCHAR(24) NOT NULL CHECK (
    status IN ('PENDING', 'PROCESSING', 'POSTED', 'SETTLED', 'FAILED', 'REVERSED')
  ),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  total_amount NUMERIC(19, 4) NOT NULL CHECK (total_amount > 0),
  description TEXT NOT NULL,
  correlation_id VARCHAR(64),
  reversed_transaction_id UUID REFERENCES ledger_transactions(id),
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ledger_tx_created_at ON ledger_transactions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_tx_status ON ledger_transactions(status);

-- Double-Entry Ledger Entries (Immutable Lines)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ledger_transaction_id UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  entry_type VARCHAR(6) NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT')),
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  balance_after NUMERIC(19, 4) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(ledger_transaction_id);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_account ON ledger_entries(account_id, created_at DESC);

-- Immutability Trigger: Ledger entries cannot be updated or deleted once written
CREATE OR REPLACE FUNCTION prevent_ledger_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'FinCore Ledger Invariant Violation: ledger_entries are immutable and cannot be %', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_entry_mutation();

-- Deferred Balance Trigger: Every ledger transaction must balance (SUM(DEBIT) == SUM(CREDIT)) at COMMIT
CREATE OR REPLACE FUNCTION check_ledger_transaction_balanced()
RETURNS TRIGGER AS $$
DECLARE
  v_debit NUMERIC(19, 4);
  v_credit NUMERIC(19, 4);
  v_count INTEGER;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN entry_type = 'CREDIT' THEN amount ELSE 0 END), 0),
    COUNT(*)
  INTO v_debit, v_credit, v_count
  FROM ledger_entries
  WHERE ledger_transaction_id = NEW.ledger_transaction_id;

  IF v_count < 2 OR v_debit <> v_credit THEN
    RAISE EXCEPTION 'FinCore Double-Entry Violation on tx %: DEBIT (%) != CREDIT (%) across % entries',
      NEW.ledger_transaction_id, v_debit, v_credit, v_count;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_tx_balanced ON ledger_entries;
CREATE CONSTRAINT TRIGGER trg_ledger_tx_balanced
AFTER INSERT ON ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_ledger_transaction_balanced();

-- Account Holds (Pending authorizations & dispute freezes)
CREATE TABLE IF NOT EXISTS account_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  amount NUMERIC(19, 4) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP')),
  reason VARCHAR(120) NOT NULL,
  reference_id VARCHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CAPTURED', 'RELEASED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_holds_account_status ON account_holds(account_id, status);

-- Audit Logs (Append-only)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id),
  actor_role VARCHAR(32),
  action VARCHAR(80) NOT NULL,
  resource_type VARCHAR(48) NOT NULL,
  resource_id VARCHAR(64),
  request_id VARCHAR(64),
  ip_address VARCHAR(64),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id);
