#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pattern='import WebKit|WKWebView|import SafariServices|SFSafariViewController|ASWebAuthenticationSession|UIApplication\.shared\.open|@Environment\(\.openURL\)|openURL\(|\bLink\s*\(|\bAsyncImage\s*\(|URLSession\.shared'
if rg -n "$pattern" "$root/ios/Rollapp"; then
  echo 'iOS target must not embed web content, start browser authentication or open product links externally.' >&2
  exit 1
fi
if plutil -p "$root/ios/Rollapp/Info.plist" | rg -q 'CFBundleURLTypes'; then
  echo 'iOS target must not register a browser-auth callback URL scheme.' >&2
  exit 1
fi
rg -q 'willPerformHTTPRedirection' "$root/ios/Rollapp/RollappAPI.swift"
rg -q 'completionHandler\(nil\)' "$root/ios/Rollapp/RollappAPI.swift"
rg -q 'api/auth/native-device/' "$root/ios/Rollapp/RollappAPI.swift"
rg -q 'willPerformHTTPRedirection' "$root/ios/Rollapp/NativeRemoteImage.swift"
rg -q 'completionHandler\(nil\)' "$root/ios/Rollapp/NativeRemoteImage.swift"
plutil -lint "$root/ios/Rollapp/Info.plist" "$root/ios/Rollapp.xcodeproj/project.pbxproj"
echo 'PASS iOS native-only navigation and authentication audit'
