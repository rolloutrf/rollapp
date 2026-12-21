#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo 'extension String { var nonempty: String? { isEmpty ? nil : self } }' > "$tmp/String.swift"
swiftc ios/Rollapp/RollappURL.swift ios/tests/EmailLinkChecks.swift "$tmp/String.swift" -o "$tmp/links"
paths="$(node --input-type=module -e 'import {localizedPageUrl} from "./shared/modules/shell/page-urls.js"; for(const path of ["/register#invite=", "/reset-password#token="]) console.log(localizedPageUrl(path+"a".repeat(43)))')"
"$tmp/links" "$(head -1 <<< "$paths")" "$(tail -1 <<< "$paths")"
