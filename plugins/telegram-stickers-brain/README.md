# Telegram Stickers Brain

Alma-native port of the OpenClaw `telegram-stickers-brain` workflow.

## What it does

- Manually syncs a Telegram sticker set by set name or `https://t.me/addstickers/...` URL
- Uses Gemini Vision to describe each sticker
- Writes one `.qmd` document per sticker
- Builds a dedicated QMD index for semantic search
- Returns Telegram sticker `file_id` values for downstream sending

## Current scope

- `autoCollect` is present as a setting but is not active yet
- Sync is queue-based and runs in the background
- Sticker sending is delegated to Alma's existing Telegram tooling

## Install

```bash
cd ~/.config/alma/plugins/telegram-stickers-brain
npm install
```

`qmd` is resolved in this order:

1. `plugins/telegram-stickers-brain/node_modules/.bin/qmd`
2. `qmd` from your shell `PATH`

## Configure

- Open Alma settings and verify:
  - `telegramStickersBrain.notifyChatId = 5302056006`
  - `telegramStickersBrain.vlmModel = gemini-3.1-flash-lite-preview`
- Run `Set Gemini API Key` if the plugin cannot reuse your existing Alma Gemini provider key

## Commands

- `Set Gemini API Key`
- `Sync Sticker Set`
- `Rebuild Sticker Index`
- `Show Sticker Plugin Status`
- `Clear Sticker Sync Queue`

## CLI Fallback

- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs init`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs stats`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs sync "<setNameOrUrl>"`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs repair "<setNameOrUrl>"`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs search "<query>"`

## Tools

- `sync_sticker_set_by_name`
- `search_sticker_by_semantics`
- `get_sticker_stats`

## Data locations

- Metadata: plugin `globalStoragePath` under `stickers/metadata`
- Cached sticker assets: plugin `globalStoragePath` under `stickers/files`
- QMD index name: `alma-telegram-stickers-brain`

## Notes

- First `qmd embed` can download local embedding models and take a while
- Animated or video stickers use their Telegram thumbnail for Gemini description when available
