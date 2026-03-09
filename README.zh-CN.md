# alma-telegram-stickers

Telegram 贴纸语义搜索与 Alma 集成工具包。

英文主文档见：[`README.md`](README.md)

这个仓库包含：

- `plugins/telegram-stickers-brain`：Alma 插件骨架
- 一个独立的 Node CLI：用于贴纸同步、修复、语义搜索
- 一个强化过的 `telegram` skill：优先走语义贴纸检索，再回退 emoji 检索
- 一个维护型 skill：用于同步、修复和排查贴纸索引

这是一个 **Alma 适配 / 移植项目**，不是上游原仓库的官方版本。

## 仓库结构

```text
alma-telegram-stickers/
├── plugins/
│   └── telegram-stickers-brain/
├── skills/
│   ├── telegram/
│   └── telegram-stickers-brain/
├── install.sh
├── README.md
└── README.zh-CN.md
```

## 安装

先 clone 仓库，然后执行：

```bash
cd alma-telegram-stickers
./install.sh
```

默认会安装到：

```bash
~/.config/alma
```

如果你要改安装位置，可以这样：

```bash
ALMA_HOME=/custom/alma/path ./install.sh
```

安装脚本会自动：

1. 复制插件到 `~/.config/alma/plugins/telegram-stickers-brain`
2. 复制两个 skill 到 `~/.config/alma/skills/...`
3. 在插件目录里执行 `npm install`

安装完成后请重启 Alma。

## 使用

### 查看状态

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" stats
```

### 初始化索引

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" init
```

### 同步一个贴纸包

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" sync "https://t.me/addstickers/uma903"
```

### 修复旧的 fallback 描述

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" repair "uma903"
```

### 语义搜索贴纸

```bash
node "$HOME/.config/alma/plugins/telegram-stickers-brain/telegram-stickers-brain.mjs" search "开心"
```

如果 `search` 返回了 `sticker_id`，可以继续用 Alma 发送：

```bash
alma msg sticker "$ALMA_CHAT_ID" "<sticker_id>"
```

## 工作原理

- Telegram 贴纸元数据保存在 Alma 数据目录里
- 使用 Gemini Vision 为贴纸生成中文描述
- 使用 QMD 做本地索引和语义检索
- `telegram` skill 里写了“语义优先、emoji 兜底”的规则

## 已知限制

- Alma 在某些聊天里仍然可能不完全遵守 skill 指令
- 普通聊天自动发贴纸，目前仍主要依赖 prompt / skill，而不是更强的插件级 hook
- 第一次跑 embedding 时，QMD 可能会下载本地模型，所以会比较慢

## 致谢

本项目参考 / 致谢：

- [roitium/telegram-stickers-brain](https://github.com/roitium/telegram-stickers-brain)
  - 原始贴纸语义描述、同步和索引思路来源
- [yetone/alma-plugins](https://github.com/yetone/alma-plugins)
  - Alma 插件结构与生态参考
- [tobi/qmd](https://github.com/tobi/qmd)
  - 本地索引与语义检索引擎

特别感谢上游作者提供的思路和实现模式，才让这个 Alma 适配版本变得可行。
