#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
if rg -n 'WebKit|WKWebView|SFSafariViewController|ASWebAuthenticationSession|import AuthenticationServices|NSWorkspace\.shared\.open|@Environment\(\.openURL\)|openURL\(' "$root/macos" --glob '*.swift'; then
  echo 'macOS target must not contain embedded web views or external navigation.' >&2
  exit 1
fi
if plutil -extract CFBundleURLTypes xml1 -o - "$root/macos/Info.plist" 2>/dev/null; then
  echo 'macOS target must not register an authorization callback URL.' >&2
  exit 1
fi
rg -q '/api/auth/native-device/' "$root/macos/RollappApplication.swift"
rg -q 'willPerformHTTPRedirection' "$root/macos/RollappApplication.swift"
rg -Fq 'completionHandler(nil)' "$root/macos/RollappApplication.swift"
for source in "$root"/macos/*.swift; do
  xcrun swiftc -frontend -parse "$source"
done
plutil -lint "$root/macos/Info.plist"
echo 'PASS native macOS source audit and Swift parse'

stage="$(mktemp -d "${TMPDIR:-/tmp}/rollapp-macos-check.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
xcrun --sdk macosx swiftc -parse-as-library -module-cache-path "$stage/ModuleCache" \
  "$root/macos/WishlistModels.swift" "$root/macos/tests/WishListDraftChecks.swift" \
  -o "$stage/wish-list-draft-checks"
"$stage/wish-list-draft-checks"
