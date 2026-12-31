#!/bin/bash
# Installs the disk image in release/ as a person would, tries it and removes it, while the
# published version is updated to the new one from its pieces: tests/packaged-mac.sh <scratch folder>
set -euo pipefail
hdiutil attach -nobrowse -readonly -mountpoint /tmp/margin release/Margin-*-mac.dmg
cp -R /tmp/margin/Margin.app /Applications/
hdiutil detach /tmp/margin
node tests/packaged-update.mjs release > "$1-update.txt" 2>&1 & update=$!
# The pieces were made from this very app.
diff -r --no-dereference release/mac-universal/Margin.app /Applications/Margin.app
codesign --verify --deep --strict /Applications/Margin.app
program=/Applications/Margin.app/Contents/MacOS/Margin
node tests/packaged.mjs "$program" "$1"
node tests/packaged-uninstall.mjs "$program" "$1"
wait $update || { cat "$1-update.txt"; exit 1; }
cat "$1-update.txt"
