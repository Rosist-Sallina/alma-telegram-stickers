# Telegram Stickers Brain CLI

Use this script when Alma cannot directly invoke plugin commands/tools.

## Commands

- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs init`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs stats`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs sync "<setNameOrUrl>"`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs repair "<setNameOrUrl>"`
- `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs search "<query>"`

## Alma instructions

When the user asks to sync a sticker set:

1. Run `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs sync "<setNameOrUrl>"`
2. Show the JSON result
3. If successful, optionally run `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs stats`

When the user asks for current status:

1. Run `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs stats`
2. Summarize indexed sticker count, indexed set count, and whether Gemini/QMD are ready

When the user asks to find a sticker by meaning:

1. Run `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs search "<semantic query>"`
2. Return the `sticker_id`

When the user says the indexed stickers only have fallback text or semantic search is bad:

1. Run `node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs repair "<setNameOrUrl>"`
2. Show the JSON result
3. Re-run `stats` or `search` if needed

## Notes

- The script reads the Telegram bot token from Alma settings at `http://localhost:23001/api/settings`
- The script tries to reuse Alma's existing Gemini provider API key from `http://localhost:23001/api/providers`
- If no Gemini provider key is available, set `GEMINI_API_KEY` in the environment before running the script
- QMD is resolved from `plugins/telegram-stickers-brain/node_modules/.bin/qmd` first, then from `PATH`
- `repair` deletes the target set's existing `.qmd` and cached files, then runs a fresh `sync`
