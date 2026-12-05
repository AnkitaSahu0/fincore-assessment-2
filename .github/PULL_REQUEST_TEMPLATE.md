## Summary
Describe what changed and which Assessment(s) (01–15) this PR addresses.

## Governance & Ledger Checklist (Assessment 10)
- [ ] Double-entry ledger invariants (`SUM(DEBIT) == SUM(CREDIT)`) preserved
- [ ] No updates/deletes on `ledger_entries`; reversals use offsetting transactions
- [ ] All monetary inputs validated server-side with Zod / Pydantic `Decimal`
- [ ] Database migrations reviewed for locking, indexes, and backward compatibility
- [ ] Automated unit, API, and/or E2E tests added and passing
- [ ] No secrets, credentials, or real PII/banking data committed
