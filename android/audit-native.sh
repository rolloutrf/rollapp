#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pattern='android\.webkit|WebView|androidx\.browser|CustomTabsIntent|LocalUriHandler|openUri\('
if rg -n "$pattern" "$root/android/app/src/main" "$root/android/app/build.gradle"; then
  echo 'Android product UI must not embed web content or open product links externally.' >&2
  exit 1
fi
echo 'PASS Android native-only product navigation audit'
