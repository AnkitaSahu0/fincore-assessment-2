# Assessment 01–15 Traceability Matrix

| # | Assessment | Implementation Files | Automated Verification |
|---|---|---|---|
| 01 | Financial customer frontend | `apps/web/src/app/**`, `apps/web/src/components/**` | `apps/web/src/__tests__/landing_and_badges.test.tsx`, `apps/web/e2e/fincore.spec.ts` |
| 02 | Financial REST APIs | `services/api/src/modules/**`, `services/api/src/app.ts` | `services/api/tests/*.test.ts` |
| 03 | Double-entry ledger DB | `db/migrations/001_init_ledger_and_identity.sql`, `ledger.service.ts` | `services/api/tests/ledger_and_concurrency.test.ts` |
| 04 | Financial identity & auth | `services/api/src/modules/auth/`, `middleware/auth.ts` | `services/api/tests/auth_rbac_disputes.test.ts` |
| 05 | Python financial calculations | `services/analytics/app/calculations.py`, `benchmark.py` | `services/analytics/tests/test_calculations.py` |
| 06 | FastAPI risk analytics | `services/analytics/app/risk.py`, `main.py` | `services/analytics/tests/test_risk_api.py` |
| 07 | Transfer consistency engine | `services/api/src/modules/transfers/transfers.routes.ts` | `services/api/tests/ledger_and_concurrency.test.ts` |
| 08 | Payment & notification integrations | `payments.routes.ts`, `notifications.service.ts`, `jobs/queue.ts` | `services/api/tests/webhooks_reconciliation_capstone.test.ts` |
| 09 | Containerized financial stack | `docker-compose.yml`, `*/Dockerfile*`, `infra/nginx/nginx.conf` | Docker multi-stage non-root definitions & healthchecks |
| 10 | Git & change governance | `docs/GOVERNANCE.md`, `CONTRIBUTING.md`, `.github/CODEOWNERS` | Git commit history + PR checklist |
| 11 | Secure financial CI/CD | `.github/workflows/ci.yml`, `deploy.yml`, `.gitleaks.toml` | CI workflow covering lint, tests, audit, Trivy |
| 12 | Ledger & payment testing | `services/api/tests/*`, `services/analytics/tests/*` | All unit, API, concurrency & boundary suites |
| 13 | Financial API contracts | `docs/API_CONTRACTS.md`, `docs/openapi.yaml`, `postman_collection.json` | Swagger UI mounted at `/api/v1/docs` |
| 14 | Secure deployment & recovery | `docs/DEPLOYMENT_AND_RECOVERY.md`, `scripts/backup.sh`, `restore_drill.sh` | Automated checksum + invariant drill script |
| 15 | Financial incident simulation | `ops.routes.ts (/incidents/simulate)`, `docs/INCIDENT_SIMULATION.md` | `webhooks_reconciliation_capstone.test.ts` + `/ops` Lab |
