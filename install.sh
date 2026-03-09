#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ALMA_HOME="${ALMA_HOME:-$HOME/.config/alma}"

PLUGIN_SRC="$REPO_DIR/plugins/telegram-stickers-brain"
PLUGIN_DST="$ALMA_HOME/plugins/telegram-stickers-brain"

SKILL_TG_SRC="$REPO_DIR/skills/telegram/SKILL.md"
SKILL_TG_DST="$ALMA_HOME/skills/telegram/SKILL.md"

SKILL_STICKER_SRC="$REPO_DIR/skills/telegram-stickers-brain/SKILL.md"
SKILL_STICKER_DST="$ALMA_HOME/skills/telegram-stickers-brain/SKILL.md"

mkdir -p "$ALMA_HOME/plugins" "$ALMA_HOME/skills/telegram" "$ALMA_HOME/skills/telegram-stickers-brain"

rm -rf "$PLUGIN_DST"
mkdir -p "$PLUGIN_DST"
cp -R "$PLUGIN_SRC"/. "$PLUGIN_DST"/

cp "$SKILL_TG_SRC" "$SKILL_TG_DST"
cp "$SKILL_STICKER_SRC" "$SKILL_STICKER_DST"

cd "$PLUGIN_DST"
npm install

cat <<EOF
Installed:
  Plugin: $PLUGIN_DST
  Skills: $SKILL_TG_DST
          $SKILL_STICKER_DST

Next steps:
  1. Restart Alma
  2. Check status:
     node "$ALMA_HOME/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" stats
  3. Sync a sticker set:
     node "$ALMA_HOME/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" sync "https://t.me/addstickers/uma903"
EOF

