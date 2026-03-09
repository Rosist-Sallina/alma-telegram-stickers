# alma-telegram-stickers

Telegram sticker semantic search and Alma integration kit.

中文说明见：[`README.zh-CN.md`](README.zh-CN.md)

This repository bundles:

- An Alma plugin scaffold at `plugins/telegram-stickers-brain`
- A standalone Node CLI for sticker sync / repair / semantic search
- A hardened `telegram` skill that prefers semantic sticker lookup before emoji fallback
- A maintenance skill for syncing and repairing the sticker index

This is an Alma adaptation project, not the original upstream project.

## What's included

```text
alma-telegram-stickers/
├── plugins/
│   └── telegram-stickers-brain/
├── skills/
│   ├── telegram/
│   └── telegram-stickers-brain/
├── install.sh
└── README.md
```

## Install

Clone this repository anywhere, then run:

```bash
cd alma-telegram-stickers
./install.sh
```

By default, this installs into `~/.config/alma`.

You can override the destination with:

```bash
ALMA_HOME=/custom/alma/path ./install.sh
```

The installer will:

1. Copy the plugin to `~/.config/alma/plugins/telegram-stickers-brain`
2. Copy the two skill files into `~/.config/alma/skills/...`
3. Run `npm install` inside the plugin directory

After install, restart Alma.

## Use

### Check status

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" stats
```

### Initialize index

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" init
```

### Sync a sticker set

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" sync "https://t.me/addstickers/uma903"
```

### Repair a set with bad fallback descriptions

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" repair "uma903"
```

### Semantic search

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" search "开心"
```

The `search` command returns a `sticker_id`, which can then be sent with Alma:

```bash
alma msg sticker "$ALMA_CHAT_ID" "<sticker_id>"
```

## How it works

- Telegram sticker metadata is stored under Alma's data dir
- Gemini vision is used to describe sticker images
- QMD provides indexing and semantic retrieval
- The `telegram` skill is written to prioritize semantic search first, then emoji fallback

## Known limitations

- Alma may still ignore skill instructions in some chats; this repo improves the behavior but does not fully guarantee it
- Automatic sticker sending during normal chat is still prompt/skill-driven unless you add a stronger plugin-level hook
- The first embedding run may download local QMD models and take a while

## Credits

Inspired by and adapted from:

- [roitium/telegram-stickers-brain](https://github.com/roitium/telegram-stickers-brain) — original sticker brain concept and workflow
- [yetone/alma-plugins](https://github.com/yetone/alma-plugins) — Alma plugin structure and ecosystem reference
- [tobi/qmd](https://github.com/tobi/qmd) — local indexing and semantic search engine

Special thanks to the upstream authors for the original ideas and implementation patterns that made this Alma adaptation possible.

