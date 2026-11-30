#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "$0")" && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/rollapp-native-purchase-import.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT

python3 "$root/tests/make-purchase-import-fixtures.py" "$scratch"

swiftc -module-cache-path "$scratch/SwiftCache" \
  "$root/Rollapp/NativePurchaseXLSX.swift" "$root/Rollapp/NativePurchaseImportParser.swift" \
  "$root/tests/NativePurchaseImportChecks.swift" \
  -lz -o "$scratch/native-purchase-import-checks"
"$scratch/native-purchase-import-checks" "$root/../scripts/fixtures/purchase-history.xlsx" "$scratch"
