# FinCore System Architecture & Data Design

## 1. High-Level Service Architecture
```mermaid
flowchart LR
    User["Customer / Ops Browser"] -->|HTTPS TLS| Nginx["Nginx Reverse Proxy"]
    Nginx -->|"/"| Web["Next.js App Router (Port 3000)"]
    Nginx -->|"/api/*"| API["Express.js Business API (Port 4000)"]
    API -->|SQL / Row Locks| PG[("PostgreSQL 16 System of Record")]
    API -->|Decimal Fees, Statements, Risk| Analytics["Python FastAPI Analytics (Port 8000)"]
    API -->|Async Jobs| Redis[("Redis 7 / BullMQ")]
    Redis --> Worker["Background Notification Worker"]
    Worker -->|Outbox| PG
```

## 2. Database Entity-Relationship Diagram (ER)
```mermaid
erDiagram
    USERS ||--o{ WALLETS : owns
    USERS ||--o{ BENEFICIARIES : saves
    USERS ||--o{ TRANSFERS : initiates
    USERS ||--o{ DISPUTES : files
    ACCOUNTS ||--|| WALLETS : backs
    ACCOUNTS ||--o{ LEDGER_ENTRIES : records
    ACCOUNTS ||--o{ ACCOUNT_HOLDS : locks
    LEDGER_TRANSACTIONS ||--|{ LEDGER_ENTRIES : contains
    TRANSFERS }o--|| LEDGER_TRANSACTIONS : posts
    PAYMENT_INTENTS ||--o{ SETTLEMENTS : reconciles
    DISPUTES }o--o| LEDGER_TRANSACTIONS : refunds
```

## 3. Service Boundaries & Data Ownership
| Service | Owned Entities & Responsibilities |
|---|---|
| **Next.js Frontend (`apps/web`)** | UI state, TanStack Query cache, form validation, MFA/Re-auth modal UX. Never authoritative for balances or auth. |
| **Express Core API (`services/api`)** | System-of-record orchestrator: Auth/RBAC, Wallets, Transfers, Double-Entry Ledger Engine, Webhooks, Disputes, Audit Logs. |
| **FastAPI Analytics (`services/analytics`)** | Stateless pure computation using Python `Decimal` (`ROUND_HALF_EVEN`): fee schedules, compound APY interest, statement rollups, reconciliation variance, velocity risk heuristics. |
| **BullMQ Worker (`services/api/src/worker.ts`)** | Idempotent async jobs keyed by `background_jobs.job_key` for Sandbox Email/SMS notifications with dead-letter recovery. |

## 4. Concurrency Control & Key Trade-Offs
1. **Deterministic Sorted Account Locking (`SELECT ... FOR UPDATE ORDER BY id ASC`)**:
   - Chosen over optimistic retries because hot system accounts (`SYS-FEE-USD`, `SYS-SETTLEMENT-USD`) or popular merchant wallets would suffer high retry contention under optimistic concurrency. Sorting UUIDs eliminates circular-wait deadlocks.
2. **Integer 4dp `BigInt` (Node.js) + `decimal.Decimal` (Python) + `NUMERIC(19,4)` (PostgreSQL)**:
   - Binary IEEE-754 floats are prohibited across all three layers.
3. **Dual Database Runtime (`pg` Pool + `@electric-sql/pglite`)**:
   - Production and Docker Compose run PostgreSQL 16; local zero-infra development and unit/API tests can run the exact same SQL migrations, triggers, and `FOR UPDATE` transactions inside PGlite WASM.
