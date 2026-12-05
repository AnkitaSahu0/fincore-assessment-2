# FinCore Git & Change Governance (Assessment 10)

## 1. Branch Protection & Review Policy
- **`main`**: Production-ready branch. Direct pushes blocked. Requires:
  - 1+ peer approval (2+ for `/db/migrations/`, `/services/api/src/modules/ledger/`, `/services/analytics/app/calculations.py` via `.github/CODEOWNERS`)
  - All CI checks passing (`secret-and-dependency-scan`, `analytics-tests`, `api-and-web-tests`, `container-build-and-scan`)
- **`staging`**: Pre-production integration branch deployed automatically for verification.

## 2. Semantic Commits & Release Tagging
- Commit format: `type(scope): concise summary` (`feat(ledger): ...`, `fix(webhooks): ...`, `test(concurrency): ...`, `docs(api): ...`, `chore(ci): ...`).
- Annotated release tags: `v1.0.0`, `v1.0.1` trigger `.github/workflows/deploy.yml`.

## 3. Database Migration Review Checklist
1. Additive-first migrations (no destructive drops without two-phase deprecation).
2. Monetary columns strictly `NUMERIC(19, 4)`.
3. Verify immutability triggers (`trg_ledger_entries_immutable`) and deferred balance triggers (`trg_ledger_tx_balanced`) remain intact.

## 4. Safe Hotfix Workflow
1. Branch from the latest production release tag: `git checkout -b hotfix/1.0.1-webhook-dedup v1.0.0`.
2. Write a failing regression test proving the defect first.
3. Implement minimal fix, verify full test suite + CI pipeline passes.
4. Merge via PR to `main` (and cherry-pick/forward-merge to `staging`), tag `v1.0.1`, and deploy through staging smoke check -> production approval gate.
