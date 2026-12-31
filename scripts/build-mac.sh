#!/bin/bash
# Packs the Mac app into release/ for GitHub, as `npm run app:build -- --mac` does, and makes the
# pieces small updates are built from: scripts/build-mac.sh app, then scripts/build-mac.sh pack.
set -euo pipefail
version="$(node -p 'require("./package.json").version')"; app=release/mac-universal/Margin.app
build="npx electron-builder --config desktop/electron-builder.yml --publish never"
case "$1" in
  app) $build --mac dir --universal ;;
  pack) # The disk image and the pieces, side by side.
    $build --mac dmg --universal --prepackaged "$app" & image=$!
    node desktop/pieces.mjs "$app" "$version" "release/Margin-$version-mac"
    wait $image ;;
esac
