#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "$0")" && pwd)"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/rollapp-native-prose.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT

swiftc -module-cache-path "$scratch/SwiftCache" \
  "$root/Rollapp/NativeProseSource.swift" "$root/Rollapp/NativeProseLinks.swift" \
  "$root/Rollapp/NativeProseTable.swift" "$root/Rollapp/NativeTableHTML.swift" \
  "$root/Rollapp/NativeProseImage.swift" "$root/Rollapp/NativeProseColumns.swift" \
  "$root/Rollapp/NativeProseList.swift" \
  "$root/tests/NativeProseSourceChecks.swift" \
  -o "$scratch/native-prose-checks"
"$scratch/native-prose-checks"
