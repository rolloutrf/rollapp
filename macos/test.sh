#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if rg -n 'WebKit|WKWebView|SFSafariViewController|NSWorkspace\.shared\.open' "$root/macos" --glob '*.swift'; then
  echo 'macOS target must not contain embedded web views or external navigation.' >&2
  exit 1
fi
for source in "$root/macos/RollappApplication.swift" "$root/macos/Planning.swift" "$root/macos/MakeIcon.swift" "$root/macos/MakeIcns.swift"; do
  xcrun swiftc -frontend -parse "$source"
done
plutil -lint "$root/macos/Info.plist"
echo 'PASS native macOS source audit and Swift parse'
