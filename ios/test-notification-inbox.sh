#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
swiftc Rollapp/NativeNotificationsScreen.swift tests/NotificationInboxChecks.swift -o "$scratch/check"
"$scratch/check"
