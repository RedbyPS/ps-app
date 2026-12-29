#!/bin/bash
# Installs a Master web build (web/dist-ps) where Master reads it, without touching the app
# itself, so macOS keeps Master's Accessibility permission. Old hashed files are kept so an open Master
# window never breaks; index.html goes in last. An open Master lights its refresh button.
set -euo pipefail
SRC="${1:?usage: install-web.sh <dist-ps folder>}"
DEST="$HOME/Library/Application Support/PS/web"
mkdir -p "$DEST"
rsync -a --exclude index.html "$SRC"/ "$DEST"/
cp "$SRC/index.html" "$DEST/index.html.new"
mv "$DEST/index.html.new" "$DEST/index.html"
echo "Master web files installed: $(cat "$DEST/version.json")"
