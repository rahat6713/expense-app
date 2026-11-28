#!/usr/bin/env bash
set -euo pipefail
if [[ -z "${MONGODB_URI:-}" ]]; then echo "MONGODB_URI is required" >&2; exit 1; fi
OUT="${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$OUT"
mongodump --uri="$MONGODB_URI" --db="${MONGODB_DATABASE:-worker_expense_management}" --out="$OUT"
echo "MongoDB and GridFS backup created at $OUT"
