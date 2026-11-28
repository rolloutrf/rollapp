#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pattern='import WebKit|WKWebView|SFSafariViewController|UIApplication\.shared\.open|openURL\('
if rg -n "$pattern" "$root/ios/Rollapp"; then
  echo 'iOS target must not embed web content or open product links externally.' >&2
  exit 1
fi
rg -q 'ASWebAuthenticationSession' "$root/ios/Rollapp/RollappSession.swift"
plutil -lint "$root/ios/Rollapp/Info.plist" "$root/ios/Rollapp.xcodeproj/project.pbxproj"
echo 'PASS iOS native-only product navigation audit'
