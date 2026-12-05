#!/usr/bin/env bash
set -euo pipefail

# Assessment 14: Encrypted PostgreSQL Backup Script
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/fincore_${TIMESTAMP}.sql.gz.enc"
PASSPHRASE="${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE must be set}"

mkdir -p "${BACKUP_DIR}"
echo "[backup] Dumping FinCore PostgreSQL database..."
pg_dump "${DATABASE_URL:?DATABASE_URL must be set}" --format=plain --no-owner \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "${OUT_FILE}"

sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
echo "[backup] Encrypted backup written to ${OUT_FILE}"
