---
name: telegram-stickers-brain
description: "Maintenance skill for Telegram Stickers Brain. Use for syncing sticker sets, repairing bad sticker descriptions, inspecting index status, or debugging broken semantic sticker search. Prefer the main `telegram` skill for normal chat-time sticker sending behavior."
allowed-tools:
  - Bash
---

# Telegram Stickers Brain

Use the script at:

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs"
```

Do not call raw `qmd` commands unless debugging. The script already sets the correct dedicated QMD config and index paths.

Read this literally. Do not improvise command shapes.

- Use the absolute path exactly as written.
- Do not depend on the current working directory.
- Do not add extra flags such as `--limit`, `-n`, `--json`, or `--help`.
- Do not replace these commands with relative-path variants.

## Primary commands

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" stats
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" init
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" sync "<setNameOrUrl>"
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" repair "<setNameOrUrl>"
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" search "<query>"
```

## When to use which command

- **Check status first**: run `stats` when the user asks whether the sticker brain is ready, how many stickers are indexed, or whether Gemini/QMD are available.
- **First-time setup**: run `init` if the user wants to initialize the index before syncing anything.
- **Normal sticker sync**: run `sync` with a set name or `https://t.me/addstickers/...` URL.
- **Fix bad old descriptions**: run `repair` if indexed files only contain fallback text like `emoji：...，贴纸包 ...`, or if semantic search quality is poor for an existing set.
- **Semantic retrieval**: run `search` with a natural-language query such as `开心`, `无语`, `害羞`, `生气`, `摆烂`.

## Standard workflows

### 1) Sync a sticker set

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" sync "https://t.me/addstickers/uma903"
```

Then summarize:

- `processedCount`
- `skippedCount`
- `describedWithFallback`
- whether the command succeeded

If `describedWithFallback` is high for a previously indexed set, suggest `repair`.

### 2) Repair an existing set

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" repair "uma903"
```

Use this when semantic search returns poor results because old entries only contain fallback descriptions.

### 3) Search and send a sticker

Run:

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" search "开心"
```

If it returns `sticker_id` and the current conversation is a Telegram chat, send it with:

```bash
alma msg sticker "$ALMA_CHAT_ID" "<sticker_id>"
```

Only do this send step if the user asked to actually send the sticker.

## Output handling

- The script returns JSON. Read it and summarize the important fields instead of dumping raw JSON unless the user asked for raw output.
- For `search`, the important result is `sticker_id`.
- For `stats`, the important results are `indexedStickers`, `indexedSets`, `geminiKeyAvailable`, and `qmdStatus`.

## Troubleshooting

- If `search` returns no results, check whether the user really wants semantic search; try a better query first.
- If indexed entries only contain fallback text, run `repair` for that set.
- If the script says Gemini key is missing, tell the user Alma needs a working Gemini provider or `GEMINI_API_KEY` in the environment.
- If the script succeeds but `qmd search` is empty, remember this skill uses semantic search via the script's `search` command, not raw keyword `qmd search`.
