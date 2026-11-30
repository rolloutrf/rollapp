#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "$0")" && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/rollapp-native-receipts.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT

swiftc -module-cache-path "$scratch/SwiftCache" \
  "$root/Rollapp/NativeRollReceipt.swift" "$root/tests/NativeRollReceiptChecks.swift" \
  -o "$scratch/native-receipt-checks"
"$scratch/native-receipt-checks"
