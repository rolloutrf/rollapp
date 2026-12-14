#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pattern='import WebKit|WKWebView|import SafariServices|SFSafariViewController|ASWebAuthenticationSession|UIApplication\.shared\.open|@Environment\(\.openURL\)|openURL\(|(^|[^[:alnum:]_])(Link|AsyncImage)[[:space:]]*\(|URLSession\.shared|import MapKit'
if grep -Enr "$pattern" "$root/ios/Rollapp"; then
  echo 'iOS target must not embed web content, start browser authentication or open product links externally.' >&2
  exit 1
elif [[ $? -ne 1 ]]; then
  echo 'Unable to scan the iOS sources.' >&2
  exit 1
fi
plist="$(plutil -p "$root/ios/Rollapp/Info.plist")"
if grep -Fq 'CFBundleURLTypes' <<<"$plist"; then
  echo 'iOS target must not register a browser-auth callback URL scheme.' >&2
  exit 1
fi
grep -Fq 'willPerformHTTPRedirection' "$root/ios/Rollapp/RollappAPI.swift"
grep -Fq 'completionHandler(nil)' "$root/ios/Rollapp/RollappAPI.swift"
grep -Fq 'api/auth/native-device/' "$root/ios/Rollapp/RollappAPI.swift"
grep -Fq 'willPerformHTTPRedirection' "$root/ios/Rollapp/NativeRemoteImage.swift"
grep -Fq 'completionHandler(nil)' "$root/ios/Rollapp/NativeRemoteImage.swift"
grep -Fq 'willPerformHTTPRedirection' "$root/ios/Rollapp/NativeMapCanvas.swift"
grep -Fq 'completionHandler(nil)' "$root/ios/Rollapp/NativeMapCanvas.swift"
grep -Fq 'override func showAttribution' "$root/ios/Rollapp/NativeMapCanvas.swift"
plutil -lint "$root/ios/Rollapp/Info.plist" "$root/ios/Rollapp.xcodeproj/project.pbxproj"
python3 "$root/ios/check-store.py" "$@"
grep -Eq '^LD_RUNPATH_SEARCH_PATHS[[:space:]]*=.*@executable_path/Frameworks' "$root/ios/Rollapp.xcconfig"
if [[ $# -gt 0 ]]; then
  app="$1"
  executable="$(plutil -extract CFBundleExecutable raw "$app/Info.plist")"
  test -f "$app/Frameworks/MapLibre.framework/MapLibre"
  load_commands="$(xcrun otool -l "$app/$executable")"
  grep -Fq 'path @executable_path/Frameworks (offset ' <<<"$load_commands"
fi
echo 'PASS iOS native-only navigation and authentication audit'
