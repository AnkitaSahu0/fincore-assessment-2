# Secure Deployment & Recovery Guide (Assessment 14)

## 1. Environment Separation
| Environment | Compose / Config | Database | Queue | TLS |
|---|---|---|---|---|
| **Local Dev** | `.env` (`USE_PGLITE=true`) | PGlite embedded WASM | In-memory idempotent queue | HTTP localhost |
| **Staging** | `docker-compose.yml` + `docker-compose.staging.yml` | PostgreSQL 16 (`internal_net`) | Redis 7 + BullMQ | Nginx TLS (`443`) |
| **Production** | `docker-compose.yml` + Vault/Secrets Manager | Managed PostgreSQL 16 (private subnet) | Redis 7 + BullMQ | Nginx TLS 1.2/1.3 + HSTS |

## 2. Network Isolation & Least Privilege
- PostgreSQL, Redis, and FastAPI Analytics live exclusively on Docker `internal_net` (`internal: true`) and are never published to host ports.
- All containers (`web`, `api`, `worker`, `analytics`) run as non-root `fincore` UIDs.
- Nginx terminates TLS (`infra/nginx/nginx.conf`), enforces `Strict-Transport-Security`, `X-Frame-Options: DENY`, and rate-limits `/api/` at `30 req/s`.

## 3. Encrypted Backup & Restore Drill Procedure
1. **Create Encrypted Backup**:
   ```bash
   DATABASE_URL=postgres://... BACKUP_PASSPHRASE="..." ./scripts/backup.sh
   ```
   Produces AES-256-CBC encrypted archive + `.sha256` checksum.
2. **Execute Restore & Ledger Invariant Drill**:
   ```bash
   RESTORE_DB_URL=postgres://... BACKUP_PASSPHRASE="..." ./scripts/restore_drill.sh backups/fincore_<ts>.sql.gz.enc
   ```
   Verifies checksum, restores schema + data into an isolated database, and asserts `SUM(CREDIT) - SUM(DEBIT) == 0.0000`.
