# FinCore — Simulated Digital Wallet, Double-Entry Ledger & Payment Processing Platform

> **Educational & Assessment Notice**: All balances, accounts, payment intents, KYC/MFA codes, and notifications in FinCore are **simulated with synthetic data**. No real funds or banking credentials are used.

FinCore implements all 15 mandatory assessments for **Project 02** across a modular polyglot stack:
- **Frontend**: Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query (`apps/web`)
- **Core Business API & Worker**: Node.js, Express, TypeScript, Zod, JWT + Refresh Rotation, RBAC, Re-auth, BullMQ (`services/api`)
- **Financial Calculations & Risk Analytics**: Python 3, FastAPI, Pydantic v2, exact `decimal.Decimal` arithmetic (`services/analytics`)
- **Database & Cache**: PostgreSQL 16 schema with immutable `ledger_entries` & deferred zero-sum balance triggers (`db/migrations/`), with zero-infra `@electric-sql/pglite` fallback for local dev/testing; Redis 7 + BullMQ with in-memory idempotent queue fallback.

---

## Quick Start (Local Zero-Infra Mode)

### Prerequisites
- Node.js `>= 20` and `npm`
- Python `>= 3.11` and `pip`

### 1. Install Dependencies
```bash
npm install
pip install -r services/analytics/requirements.txt
```

### 2. Configure Environment
```bash
cp .env.example .env
```
*(The default `.env.example` uses `USE_PGLITE=true` and `USE_INMEMORY_QUEUE=true`, so you can boot immediately without external Postgres/Redis servers. Set `USE_PGLITE=false` and `USE_INMEMORY_QUEUE=false` for PostgreSQL 16 + Redis.)*

### 3. Run Database Migrations & Synthetic Seed (optional — auto-runs on API boot)
```bash
npm run db:migrate
npm run db:seed
```

### 4. Start All 3 Services Simultaneously
```bash
npm run dev
```
- **Web UI**: http://localhost:3000
- **Express API + Swagger Docs**: http://localhost:4000/api/v1/docs
- **Python FastAPI Analytics Docs**: http://localhost:8000/docs

### 5. Demo Accounts (Synthetic Data)
Password for all seeded roles: `FinCoreDemo!2026` · Simulated MFA Code: `123456`
- `customer@fincore.demo` (`customer`)
- `bob@fincore.demo` (`customer`)
- `support@fincore.demo` (`support_agent`)
- `analyst@fincore.demo` (`operations_analyst`)
- `finance@fincore.demo` (`finance_admin`)
- `admin@fincore.demo` (`platform_admin`)

---

## Running Automated Tests
```bash
# Run Express API + Ledger + Concurrency + Webhook tests (Vitest + Supertest)
npm run test:api

# Run Next.js Frontend component & accessibility tests (Vitest + React Testing Library)
npm run test:web

# Run Python FastAPI Decimal & Risk tests (pytest + HTTPX)
npm run test:analytics

# Run everything + TypeScript typechecks
npm run typecheck && npm test

# Run Playwright E2E suite (with servers running)
npm run test:e2e
```

---

## Full Containerized Stack (Docker Compose)
```bash
docker compose up --build -d
```
See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), [docs/API_CONTRACTS.md](./docs/API_CONTRACTS.md), [docs/GOVERNANCE.md](./docs/GOVERNANCE.md), [docs/DEPLOYMENT_AND_RECOVERY.md](./docs/DEPLOYMENT_AND_RECOVERY.md), [docs/INCIDENT_SIMULATION.md](./docs/INCIDENT_SIMULATION.md), and [docs/ASSESSMENTS_EVIDENCE.md](./docs/ASSESSMENTS_EVIDENCE.md).

---

## Implemented vs. Sandboxed/Simulated Components
- **Real Implemented Engines**: Double-entry PostgreSQL ledger with `FOR UPDATE` locking & SQL immutability/balance triggers; JWT + refresh rotation + RBAC + re-auth grants; Python `Decimal` fee/interest/statement/reconciliation engine & velocity risk scorer; HMAC-SHA256 webhook verification & `provider_event_id` deduplication; Docker + CI/CD + backup/restore scripts.
- **Explicitly Simulated / Sandboxed**: Payment provider (`SANDBOX_PAY`), TOTP MFA (`123456`), Email/SMS delivery (`notification_outbox` table), and local dev PGlite/in-memory queue fallbacks when external Postgres/Redis are absent.
