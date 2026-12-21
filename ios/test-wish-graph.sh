#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
swiftc Rollapp/WishGraph.swift tests/WishGraphChecks.swift -o "$scratch/check"
"$scratch/check"
