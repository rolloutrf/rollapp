#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
output="${ROLLAPP_MACOS_OUTPUT:-$root/dist-macos}"
identity="${ROLLAPP_MACOS_SIGNING_IDENTITY:--}"

if [[ "$(uname -s)" != Darwin ]]; then
  echo 'Building Rollapp for macOS requires macOS and the Xcode Command Line Tools.' >&2
  exit 1
fi

if [[ "${ROLLAPP_RELEASE_VERIFICATION:-full}" == "none" ]]; then
  echo 'Skipping macOS tests for the requested no-test release.'
else
  bash "$root/macos/test.sh"
fi

mkdir -p "$output"
stage="$(mktemp -d "${TMPDIR:-/tmp}/rollapp-macos.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
app="$stage/image/Rollapp.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$stage/AppIcon.iconset"
cp "$root/macos/Info.plist" "$app/Contents/Info.plist"
cp "$root/ios/Rollapp/Resources/Geist.ttf" "$root/ios/Rollapp/Resources/Geist-OFL.txt" "$app/Contents/Resources/"
cp "$root/android/app/src/main/res/drawable-nodpi/rollapp_mark.png" "$app/Contents/Resources/RollappMark.png"
if [[ "$identity" == - ]]; then
  plutil -insert RollappLocalSigning -bool YES "$app/Contents/Info.plist"
fi

sdk="$(xcrun --show-sdk-path --sdk macosx)"
for architecture in arm64 x86_64; do
  xcrun --sdk macosx swiftc -parse-as-library -sdk "$sdk" -target "$architecture-apple-macosx12.0" -O \
    -whole-module-optimization -num-threads 1 \
    -module-cache-path "$stage/ModuleCache" \
    "$root/macos/RollappApplication.swift" \
    "$root/macos/Planning.swift" \
    "$root/macos/RollappStyle.swift" \
    "$root/macos/WishlistModels.swift" \
    "$root/macos/Wishlist.swift" \
    "$root/macos/WishlistBoard.swift" \
    -o "$stage/Rollapp-$architecture"
  rm -rf "$stage/ModuleCache"
done
xcrun lipo -create "$stage/Rollapp-arm64" "$stage/Rollapp-x86_64" -output "$app/Contents/MacOS/Rollapp"

xcrun --sdk macosx swift -module-cache-path "$stage/ModuleCache" "$root/macos/MakeIcon.swift" "$root/РОЛАПП_оранжевый.png" "$stage/AppIcon.png"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$stage/AppIcon.png" --out "$stage/AppIcon.iconset/icon_${size}x${size}.png" >/dev/null
  retina=$((size * 2))
  sips -z "$retina" "$retina" "$stage/AppIcon.png" --out "$stage/AppIcon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
xcrun --sdk macosx swift -module-cache-path "$stage/ModuleCache" "$root/macos/MakeIcns.swift" "$app/Contents/Resources/AppIcon.icns" \
  "$stage/AppIcon.iconset/icon_128x128.png" "$stage/AppIcon.iconset/icon_128x128@2x.png" \
  "$stage/AppIcon.iconset/icon_256x256@2x.png" "$stage/AppIcon.iconset/icon_512x512@2x.png"

signing_options=(--force --sign "$identity")
if [[ "$identity" != - ]]; then signing_options+=(--options runtime --timestamp); fi
codesign "${signing_options[@]}" "$app"
codesign --verify --strict "$app"

ln -s /Applications "$stage/image/Applications"
hdiutil create -quiet -volname Rollapp -srcfolder "$stage/image" -format UDZO "$stage/Rollapp.dmg"
rm -rf "$output/Rollapp.app"
mv "$app" "$output/Rollapp.app"
mv -f "$stage/Rollapp.dmg" "$output/Rollapp.dmg"
printf '%s\n' "$output/Rollapp.app" "$output/Rollapp.dmg"
