#!/bin/bash
# Packs the Mac app into release/ for GitHub, as `npm run app:build -- --mac` does, and makes the
# pieces small updates are built from. The disk image and the pieces are made side by side.
set -euo pipefail
version="$(node -p 'require("./package.json").version')"; app=release/mac-universal/Margin.app
build="npx electron-builder --config desktop/electron-builder.yml --publish never"
$build --mac dir --universal
$build --mac dmg --universal --prepackaged "$app" & image=$!
node desktop/pieces.mjs "$app" "$version" "release/Margin-$version-mac" & pieces=$!
wait $image; wait $pieces
