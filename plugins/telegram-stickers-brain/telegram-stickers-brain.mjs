#!/usr/bin/env node

import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { access, unlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pluginDir = __dirname;
const almaRoot = dirname(dirname(pluginDir));

const ALMA_API_URL = process.env.ALMA_API_URL || 'http://localhost:23001';
const DATA_ROOT = process.env.TSB_DATA_ROOT || join(almaRoot, 'telegram-stickers-brain');
const METADATA_DIR = join(DATA_ROOT, 'metadata');
const FILES_DIR = join(DATA_ROOT, 'files');
const QMD_CONFIG_DIR = DATA_ROOT;
const QMD_INDEX_NAME = 'alma-telegram-stickers-brain';
const QMD_INDEX_PATH = join(DATA_ROOT, `${QMD_INDEX_NAME}.sqlite`);
const COLLECTION_NAME = process.env.TSB_COLLECTION_NAME || 'stickers';
const DEFAULT_NOTIFY_CHAT_ID = process.env.TSB_NOTIFY_CHAT_ID || '5302056006';
const DEFAULT_GEMINI_MODEL = process.env.TSB_GEMINI_MODEL || 'gemini-3.1-flash-lite-preview';
const TELEGRAM_API_BASE = 'https://api.telegram.org';

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printErrorAndExit(message, extra = {}) {
  printJson({
    success: false,
    error: message,
    ...extra,
  });
  process.exit(1);
}

function ensureDirs() {
  for (const dir of [DATA_ROOT, METADATA_DIR, FILES_DIR]) {
    mkdirSync(dir, { recursive: true });
  }
}

function normalizeSetName(input) {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/t\.me\/addstickers\/([^/?#]+)/i);
  return urlMatch ? urlMatch[1].trim() : trimmed;
}

function safeFilename(input) {
  return input.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

function extractFileIdFromFrontmatter(documentText) {
  const match = documentText.match(/^file_id:\s*\"(.+?)\"$/m);
  return match ? match[1] : null;
}

function extractFrontmatterField(documentText, fieldName) {
  const pattern = new RegExp(`^${fieldName}:\\s*\"(.+?)\"$`, 'm');
  const match = documentText.match(pattern);
  return match ? match[1] : null;
}

function parseJsonFromMixedOutput(output) {
  const trimmed = output.trim();
  const arrayStart = trimmed.indexOf('[');
  const objectStart = trimmed.indexOf('{');
  const start = [arrayStart, objectStart].filter((index) => index >= 0).sort((left, right) => left - right)[0];
  if (start === undefined) {
    throw new Error('No JSON payload found in command output.');
  }
  return JSON.parse(trimmed.slice(start));
}

function guessMimeType(url) {
  const lower = url.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

async function getTelegramBotToken() {
  const settings = await readJson(`${ALMA_API_URL}/api/settings`);
  const token = settings?.telegram?.botToken?.trim();
  if (!token) {
    throw new Error('Telegram bot token is not configured in Alma settings.');
  }
  return token;
}

async function getGeminiApiKey() {
  const envKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (envKey?.trim()) {
    return { key: envKey.trim(), source: 'env' };
  }

  const providers = await readJson(`${ALMA_API_URL}/api/providers`);
  const match = Array.isArray(providers)
    ? providers.find((provider) => {
        const name = (provider?.name || '').toLowerCase();
        return provider?.enabled !== false
          && ((provider?.type || '').toLowerCase() === 'google' || name.includes('gemini'))
          && typeof provider?.apiKey === 'string'
          && provider.apiKey.trim().length > 0;
      })
    : null;

  if (match?.apiKey?.trim()) {
    return { key: match.apiKey.trim(), source: 'provider' };
  }

  throw new Error('No Gemini API key found. Configure an Alma Gemini provider or set GEMINI_API_KEY.');
}

async function telegramRequest(token, method, payload) {
  const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const body = await response.json();
  if (!response.ok || !body?.ok || body?.result === undefined) {
    throw new Error(body?.description || `Telegram API ${method} failed with HTTP ${response.status}`);
  }

  return body.result;
}

async function notifyAdmin(text) {
  const chatId = DEFAULT_NOTIFY_CHAT_ID.trim();
  if (!chatId) return;

  try {
    const token = await getTelegramBotToken();
    await telegramRequest(token, 'sendMessage', {
      chat_id: chatId,
      text,
    });
  } catch {
    // Ignore notification errors in CLI mode.
  }
}

async function resolveQmdCommand() {
  const localQmd = join(pluginDir, 'node_modules', '.bin', process.platform === 'win32' ? 'qmd.cmd' : 'qmd');
  if (existsSync(localQmd)) {
    return localQmd;
  }
  return 'qmd';
}

async function runQmd(args) {
  const qmd = await resolveQmdCommand();
  const env = {
    ...process.env,
    INDEX_PATH: QMD_INDEX_PATH,
    QMD_CONFIG_DIR,
  };

  try {
    return await execFileAsync(qmd, ['--index', QMD_INDEX_NAME, ...args], {
      cwd: METADATA_DIR,
      env,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (error) {
    const err = error;
    const detail = [err.message, err.stderr, err.stdout].filter(Boolean).join('\n').trim();
    throw new Error(detail || 'qmd command failed');
  }
}

async function ensureQmdCollection() {
  try {
    await runQmd(['collection', 'add', METADATA_DIR, '--name', COLLECTION_NAME, '--mask', '**/*.qmd']);
  } catch (error) {
    if (!/already exists|exists/i.test(String(error))) {
      throw error;
    }
  }
}

async function rebuildIndex() {
  await ensureQmdCollection();
  await runQmd(['update']);
  await runQmd(['embed']);
}

async function getFileDownloadUrl(token, fileId) {
  const file = await telegramRequest(token, 'getFile', { file_id: fileId });
  if (!file?.file_path) {
    throw new Error(`Telegram file path missing for ${fileId}`);
  }
  return `${TELEGRAM_API_BASE}/file/bot${token}/${file.file_path}`;
}

async function downloadBinary(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download file: HTTP ${response.status}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const headerMime = response.headers.get('content-type')?.split(';')[0]?.trim();
  const guessedMime = guessMimeType(url);
  const mimeType = !headerMime || headerMime === 'application/octet-stream'
    ? guessedMime
    : headerMime;
  return {
    buffer,
    mimeType,
  };
}

async function describeStickerWithGemini(apiKey, model, image, sticker, setName) {
  const prompt = [
    '请用简洁中文描述这个 Telegram 贴纸的情绪、动作、人物/角色特征和适用场景。',
    '输出一到两句即可，避免废话。',
    sticker?.emoji ? `贴纸 emoji：${sticker.emoji}` : '',
    `贴纸包：${setName}`,
  ].filter(Boolean).join('\n');

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: image.mimeType,
                data: image.buffer.toString('base64'),
              },
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gemini request failed: HTTP ${response.status} ${text}`);
  }

  const body = await response.json();
  const text = body?.candidates?.flatMap((candidate) => candidate?.content?.parts || []).map((part) => part?.text || '').join('\n').trim();
  if (!text) {
    throw new Error('Gemini returned an empty description.');
  }
  return text;
}

function buildQmdDocument(sticker, setName, caption) {
  const emoji = sticker.emoji || '';
  return [
    '---',
    `file_id: "${sticker.file_id}"`,
    `file_unique_id: "${sticker.file_unique_id}"`,
    `emoji: "${emoji.replace(/"/g, '\\"')}"`,
    `set_name: "${setName.replace(/"/g, '\\"')}"`,
    `is_animated: ${Boolean(sticker.is_animated)}`,
    `is_video: ${Boolean(sticker.is_video)}`,
    '---',
    '# Sticker Description',
    caption.trim(),
    '',
  ].join('\n');
}

async function syncSet(setNameOrUrl) {
  ensureDirs();

  const setName = normalizeSetName(setNameOrUrl);
  if (!setName) {
    throw new Error('Sticker set name or URL is required.');
  }

  const token = await getTelegramBotToken();
  const { key: geminiApiKey, source: geminiKeySource } = await getGeminiApiKey();

  await notifyAdmin(`📥 [Stickers] 开始同步贴纸包 ${setName}`);

  const stickerSet = await telegramRequest(token, 'getStickerSet', { name: setName });
  let processedCount = 0;
  let skippedCount = 0;
  let describedWithFallback = 0;

  for (const sticker of stickerSet.stickers || []) {
    const metadataPath = join(METADATA_DIR, `${safeFilename(sticker.file_unique_id)}.qmd`);
    if (await fileExists(metadataPath)) {
      skippedCount += 1;
      continue;
    }

    let caption = '';
    const mediaTarget = sticker?.thumbnail?.file_id || sticker.file_id;

    try {
      const downloadUrl = await getFileDownloadUrl(token, mediaTarget);
      const binary = await downloadBinary(downloadUrl);
      const extension = extname(new URL(downloadUrl).pathname) || '.bin';
      const assetPath = join(FILES_DIR, `${safeFilename(sticker.file_unique_id)}${extension}`);
      await writeFile(assetPath, binary.buffer);

      caption = await describeStickerWithGemini(geminiApiKey, DEFAULT_GEMINI_MODEL, binary, sticker, stickerSet.name);
    } catch (error) {
      describedWithFallback += 1;
      const fallbackParts = [
        sticker?.emoji ? `emoji：${sticker.emoji}` : '',
        sticker?.is_animated ? '动态贴纸' : '',
        sticker?.is_video ? '视频贴纸' : '',
        `贴纸包 ${stickerSet.name}`,
      ].filter(Boolean);
      caption = fallbackParts.length > 0 ? fallbackParts.join('，') : `来自贴纸包 ${stickerSet.name} 的贴纸。`;
    }

    const document = buildQmdDocument(sticker, stickerSet.name, caption);
    await writeFile(metadataPath, document, 'utf8');
    processedCount += 1;
  }

  await rebuildIndex();
  await notifyAdmin(`✅ [Stickers] 贴纸包 ${setName} 同步完成：新增 ${processedCount}，跳过 ${skippedCount}`);

  return {
    success: true,
    command: 'sync',
    setName,
    stickerCount: stickerSet.stickers?.length || 0,
    processedCount,
    skippedCount,
    describedWithFallback,
    geminiKeySource,
    metadataDir: METADATA_DIR,
    qmdIndexPath: QMD_INDEX_PATH,
  };
}

async function repairSet(setNameOrUrl) {
  ensureDirs();

  const setName = normalizeSetName(setNameOrUrl);
  if (!setName) {
    throw new Error('Sticker set name or URL is required.');
  }

  const metadataFiles = existsSync(METADATA_DIR)
    ? readdirSync(METADATA_DIR).filter((entry) => entry.endsWith('.qmd'))
    : [];

  const matchingEntries = metadataFiles.map((entry) => {
    const metadataPath = join(METADATA_DIR, entry);
    const content = readFileSync(metadataPath, 'utf8');
    return {
      entry,
      metadataPath,
      setName: extractFrontmatterField(content, 'set_name'),
      fileUniqueId: extractFrontmatterField(content, 'file_unique_id'),
    };
  }).filter((entry) => entry.setName === setName);

  if (matchingEntries.length === 0) {
    throw new Error(`No indexed metadata found for sticker set ${setName}.`);
  }

  let removedMetadataCount = 0;
  let removedAssetCount = 0;
  const fileNames = existsSync(FILES_DIR) ? readdirSync(FILES_DIR) : [];

  for (const entry of matchingEntries) {
    await unlink(entry.metadataPath);
    removedMetadataCount += 1;

    if (!entry.fileUniqueId) {
      continue;
    }

    const baseName = safeFilename(entry.fileUniqueId);
    const matchingAssets = fileNames.filter((fileName) => fileName === baseName || fileName.startsWith(`${baseName}.`));
    for (const assetName of matchingAssets) {
      await unlink(join(FILES_DIR, assetName));
      removedAssetCount += 1;
    }
  }

  const syncResult = await syncSet(setName);
  return {
    success: true,
    command: 'repair',
    setName,
    removedMetadataCount,
    removedAssetCount,
    ...syncResult,
  };
}

async function getStats() {
  ensureDirs();

  const files = existsSync(METADATA_DIR) ? readdirSync(METADATA_DIR).filter((entry) => entry.endsWith('.qmd')) : [];
  const setNames = new Set();

  for (const file of files) {
    try {
      const content = readFileSync(join(METADATA_DIR, file), 'utf8');
      const setNameMatch = content.match(/^set_name:\s*\"(.+?)\"$/m);
      if (setNameMatch?.[1]) {
        setNames.add(setNameMatch[1]);
      }
    } catch {
      // Ignore malformed files in stats.
    }
  }

  let qmdStatus = 'unknown';
  try {
    await runQmd(['status']);
    qmdStatus = 'ready';
  } catch (error) {
    qmdStatus = `error: ${String(error).split('\n')[0]}`;
  }

  let gemini = null;
  try {
    gemini = await getGeminiApiKey();
  } catch {
    gemini = null;
  }

  return {
    success: true,
    command: 'stats',
    indexedStickers: files.length,
    indexedSets: setNames.size,
    geminiKeyAvailable: Boolean(gemini),
    geminiKeySource: gemini?.source || null,
    qmdStatus,
    metadataDir: METADATA_DIR,
    qmdIndexPath: QMD_INDEX_PATH,
  };
}

async function search(query) {
  ensureDirs();
  await ensureQmdCollection();

  const { stdout } = await runQmd(['vsearch', query, '--json', '-n', '10', '-c', COLLECTION_NAME]);
  const results = parseJsonFromMixedOutput(stdout);
  const top = Array.isArray(results) ? results[0] : null;
  if (!top?.docid) {
    throw new Error('No matching sticker found.');
  }

  const { stdout: documentText } = await runQmd(['get', top.docid, '--full']);
  const fileId = extractFileIdFromFrontmatter(documentText || '');
  if (!fileId) {
    throw new Error(`Indexed sticker metadata for ${top.docid} does not contain file_id.`);
  }

  return {
    success: true,
    command: 'search',
    query,
    sticker_id: fileId,
    score: top.score,
    file: top.file,
    json: JSON.stringify({ sticker_id: fileId }),
  };
}

async function initOnly() {
  ensureDirs();
  await rebuildIndex();
  return {
    success: true,
    command: 'init',
    metadataDir: METADATA_DIR,
    qmdIndexPath: QMD_INDEX_PATH,
  };
}

function printHelp() {
  console.log(`Usage:
  node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs init
  node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs stats
  node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs sync "<setNameOrUrl>"
  node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs repair "<setNameOrUrl>"
  node plugins/telegram-stickers-brain/telegram-stickers-brain.mjs search "<query>"

Environment:
  ALMA_API_URL
  GEMINI_API_KEY / GOOGLE_API_KEY
  TSB_NOTIFY_CHAT_ID
  TSB_GEMINI_MODEL
  TSB_COLLECTION_NAME
  TSB_DATA_ROOT`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'init') {
    printJson(await initOnly());
    return;
  }

  if (command === 'stats') {
    printJson(await getStats());
    return;
  }

  if (command === 'sync') {
    const input = rest.join(' ').trim();
    if (!input) {
      throw new Error('sync requires a sticker set name or addstickers URL.');
    }
    printJson(await syncSet(input));
    return;
  }

  if (command === 'repair') {
    const input = rest.join(' ').trim();
    if (!input) {
      throw new Error('repair requires a sticker set name or addstickers URL.');
    }
    printJson(await repairSet(input));
    return;
  }

  if (command === 'search') {
    const query = rest.join(' ').trim();
    if (!query) {
      throw new Error('search requires a query.');
    }
    printJson(await search(query));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  printErrorAndExit(error instanceof Error ? error.message : String(error));
});
