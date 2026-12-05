#!/usr/bin/env bash
set -euo pipefail

# Assessment 14: Automated Restore & Ledger Invariant Drill
BACKUP_FILE="${1:?Usage: restore_drill.sh <encrypted_backup_file>}"
RESTORE_DB_URL="${RESTORE_DB_URL:?RESTORE_DB_URL must be set (isolated drill database)}"
PASSPHRASE="${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE must be set}"

echo "[drill] Verifying SHA-256 checksum..."
sha256sum -c "${BACKUP_FILE}.sha256"

echo "[drill] Decrypting and restoring into isolated drill database..."
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "${BACKUP_FILE}" \
  | gunzip \
  | psql "${RESTORE_DB_URL}" -v ON_ERROR_STOP=1

echo "[drill] Verifying double-entry zero-sum invariant post-restore..."
VARIANCE=$(psql "${RESTORE_DB_URL}" -tAc "
  SELECT COALESCE(SUM(CASE WHEN entry_type='CREDIT' THEN amount ELSE -amount END), 0)
  FROM ledger_entries;
")
echo "[drill] Post-restore ledger variance: ${VARIANCE}"
if [ "${VARIANCE}" != "0.0000" ] && [ "${VARIANCE}" != "0" ]; then
  echo "[drill] ERROR: Ledger variance non-zero after restore!" >&2
  exit 1
fi
echo "[drill] SUCCESS: Restore drill verified with zero ledger variance."
