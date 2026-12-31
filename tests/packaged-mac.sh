#!/bin/bash
# Packs the app that `scripts/build-mac.sh app` made. Meanwhile installs that app, tries it and
# removes it: tests/packaged-mac.sh <scratch folder>. Then checks that the disk image holds
# exactly the app that was tried, and that the published version can be updated to it in pieces.
set -euo pipefail
app="$PWD/release/mac-universal/Margin.app"; installed=/Applications/Margin.app; volume=/tmp/margin
[ ! -e "$installed" ] || { echo "Margin is installed here, and this would remove it."; exit 1; }
rm -f release/packed
scripts/build-mac.sh pack & pack=$!
cp -R "$app" /Applications/
node tests/packaged.mjs "$installed/Contents/MacOS/Margin" "$1"
node tests/packaged-uninstall.mjs "$installed/Contents/MacOS/Margin" "$1"
node tests/packaged-update.mjs release & update=$! # Fetches the published version, then waits for the new files.
wait $pack
touch release/packed
hdiutil attach -nobrowse -readonly -mountpoint "$volume" release/Margin-*-mac.dmg # Checks its checksums too.
diff -r --no-dereference "$app" "$volume/Margin.app"
codesign --verify --deep --strict "$volume/Margin.app"
[ "$(readlink "$volume/Applications")" = /Applications ]
echo "the disk image holds the app that was tried"
hdiutil detach "$volume"
wait $update
