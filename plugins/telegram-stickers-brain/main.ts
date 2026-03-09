import type { PluginActivation, PluginContext } from 'alma-plugin-api';

import { mkdirSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { access, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const LOCAL_API_URL = process.env.ALMA_API_URL || 'http://localhost:23001';
const QMD_INDEX_NAME = 'alma-telegram-stickers-brain';
const TELEGRAM_API_BASE = 'https://api.telegram.org';
const GEMINI_MODEL_DEFAULT = 'gemini-3.1-flash-lite-preview';
const NOTIFY_CHAT_ID_DEFAULT = '5302056006';
const COLLECTION_NAME_DEFAULT = 'stickers';
const QUEUE_STORAGE_KEY = 'syncQueue';
const LAST_SYNC_STORAGE_KEY = 'lastSyncAt';
const LAST_ERROR_STORAGE_KEY = 'lastError';
const COLLECTION_READY_STORAGE_KEY = 'collectionReady';
const SECRET_KEY_NAME = 'telegramStickersBrain.vlmApiKey';

const syncParamsSchema = {
    type: 'object',
    properties: {
        setNameOrUrl: {
            type: 'string',
            description: 'Telegram sticker set name or https://t.me/addstickers/<name> URL.',
        },
    },
    required: ['setNameOrUrl'],
} as const;

const searchParamsSchema = {
    type: 'object',
    properties: {
        query: {
            type: 'string',
            description: 'Semantic sticker query, for example: 开心 摆烂 无语.',
        },
    },
    required: ['query'],
} as const;

const emptyParamsSchema = {
    type: 'object',
    properties: {},
} as const;

type AppSettingsResponse = {
    telegram?: {
        botToken?: string;
    };
};

type ProviderResponse = {
    id?: string;
    name?: string;
    type?: string;
    enabled?: boolean;
    apiKey?: string;
};

type TelegramApiResponse<T> = {
    ok: boolean;
    result?: T;
    description?: string;
};

type TelegramFile = {
    file_id: string;
    file_unique_id: string;
    file_size?: number;
    file_path?: string;
};

type TelegramSticker = {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    emoji?: string;
    set_name?: string;
    is_animated?: boolean;
    is_video?: boolean;
    thumbnail?: TelegramFile;
};

type TelegramStickerSet = {
    name: string;
    title: string;
    stickers: TelegramSticker[];
};

type PluginPaths = {
    root: string;
    stickerRoot: string;
    metadataDir: string;
    filesDir: string;
};

type QueueItem = {
    setName: string;
    addedAt: string;
};

type QmdSearchResult = {
    docid: string;
    score: number;
    file: string;
    title?: string;
    snippet?: string;
};

type PluginState = {
    queue: QueueItem[];
    isProcessing: boolean;
    timer?: NodeJS.Timeout;
};

function normalizeSetName(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) {
        return '';
    }

    const urlMatch = trimmed.match(/t\.me\/addstickers\/([^/?#]+)/i);
    return urlMatch ? urlMatch[1].trim() : trimmed;
}

function safeFilename(input: string): string {
    return input.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

function getPluginPaths(context: PluginContext): PluginPaths {
    const root = context.globalStoragePath;
    const stickerRoot = join(root, 'stickers');
    const metadataDir = join(stickerRoot, 'metadata');
    const filesDir = join(stickerRoot, 'files');

    return { root, stickerRoot, metadataDir, filesDir };
}

async function ensurePluginPaths(context: PluginContext): Promise<PluginPaths> {
    const paths = getPluginPaths(context);
    for (const dirPath of [paths.root, paths.stickerRoot, paths.metadataDir, paths.filesDir]) {
        mkdirSync(dirPath, { recursive: true });
    }
    return paths;
}

function getCollectionName(context: PluginContext): string {
    return context.settings.get<string>('telegramStickersBrain.collectionName', COLLECTION_NAME_DEFAULT);
}

function getNotifyChatId(context: PluginContext): string {
    return context.settings.get<string>('telegramStickersBrain.notifyChatId', NOTIFY_CHAT_ID_DEFAULT);
}

function getGeminiModel(context: PluginContext): string {
    return context.settings.get<string>('telegramStickersBrain.vlmModel', GEMINI_MODEL_DEFAULT);
}

async function readQueue(context: PluginContext): Promise<QueueItem[]> {
    return context.storage.local.get<QueueItem[]>(QUEUE_STORAGE_KEY, []);
}

async function writeQueue(context: PluginContext, queue: QueueItem[]): Promise<void> {
    await context.storage.local.set(QUEUE_STORAGE_KEY, queue);
}

async function readAppSettings(): Promise<AppSettingsResponse> {
    const response = await fetch(`${LOCAL_API_URL}/api/settings`);
    if (!response.ok) {
        throw new Error(`Failed to load Alma settings: HTTP ${response.status}`);
    }

    return response.json() as Promise<AppSettingsResponse>;
}

async function readProviders(): Promise<ProviderResponse[]> {
    const response = await fetch(`${LOCAL_API_URL}/api/providers`);
    if (!response.ok) {
        throw new Error(`Failed to load Alma providers: HTTP ${response.status}`);
    }

    return response.json() as Promise<ProviderResponse[]>;
}

async function getTelegramBotToken(): Promise<string> {
    const settings = await readAppSettings();
    const token = settings.telegram?.botToken?.trim();
    if (!token) {
        throw new Error('Telegram bot token is not configured in Alma settings.');
    }
    return token;
}

async function getGeminiApiKey(context: PluginContext): Promise<{ key: string; source: 'secret' | 'provider' }> {
    const secret = await context.storage.secrets.get(SECRET_KEY_NAME);
    if (secret?.trim()) {
        return { key: secret.trim(), source: 'secret' };
    }

    const providers = await readProviders();
    const match = providers.find((provider) => {
        const name = (provider.name || '').toLowerCase();
        return provider.enabled !== false
            && ((provider.type || '').toLowerCase() === 'google' || name.includes('gemini'))
            && typeof provider.apiKey === 'string'
            && provider.apiKey.trim().length > 0;
    });

    if (match?.apiKey?.trim()) {
        return { key: match.apiKey.trim(), source: 'provider' };
    }

    throw new Error('No Gemini API key found. Use the “Set Gemini API Key” command or configure an Alma Gemini provider.');
}

async function telegramRequest<T>(token: string, method: string, payload: Record<string, unknown>): Promise<T> {
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
    });

    const body = await response.json() as TelegramApiResponse<T>;
    if (!response.ok || !body.ok || body.result === undefined) {
        throw new Error(body.description || `Telegram API ${method} failed: HTTP ${response.status}`);
    }

    return body.result;
}

async function notifyAdmin(context: PluginContext, text: string): Promise<void> {
    const chatId = getNotifyChatId(context).trim();
    if (!chatId) {
        return;
    }

    try {
        const token = await getTelegramBotToken();
        await telegramRequest(token, 'sendMessage', {
            chat_id: chatId,
            text,
        });
    }
    catch (error) {
        context.logger.warn(`Failed to send Telegram notification: ${String(error)}`);
    }
}

async function fileExists(filePath: string): Promise<boolean> {
    try {
        await access(filePath);
        return true;
    }
    catch {
        return false;
    }
}

async function resolveQmdCommand(context: PluginContext): Promise<string> {
    const localQmd = join(context.extensionPath, 'node_modules', '.bin', process.platform === 'win32' ? 'qmd.cmd' : 'qmd');
    if (existsSync(localQmd)) {
        return localQmd;
    }

    return 'qmd';
}

async function runQmd(context: PluginContext, args: string[]): Promise<{ stdout: string; stderr: string }> {
    const qmd = await resolveQmdCommand(context);
    const paths = await ensurePluginPaths(context);
    const env = {
        ...process.env,
        INDEX_PATH: join(paths.stickerRoot, `${QMD_INDEX_NAME}.sqlite`),
        QMD_CONFIG_DIR: paths.stickerRoot,
    };

    try {
        return await execFileAsync(qmd, ['--index', QMD_INDEX_NAME, ...args], {
            cwd: paths.metadataDir,
            env,
            maxBuffer: 32 * 1024 * 1024,
        });
    }
    catch (error) {
        const err = error as Error & { stdout?: string; stderr?: string; code?: number | string };
        const detail = [err.message, err.stderr, err.stdout].filter(Boolean).join('\n').trim();
        throw new Error(detail || `qmd command failed (${String(err.code ?? 'unknown')})`);
    }
}

async function ensureQmdCollection(context: PluginContext): Promise<void> {
    const ready = await context.storage.local.get<boolean>(COLLECTION_READY_STORAGE_KEY, false);
    if (ready) {
        return;
    }

    const paths = await ensurePluginPaths(context);
    const collectionName = getCollectionName(context);

    try {
        await runQmd(context, ['collection', 'add', paths.metadataDir, '--name', collectionName, '--mask', '**/*.qmd']);
    }
    catch (error) {
        const message = String(error);
        if (!/already exists|exists/i.test(message)) {
            throw error;
        }
    }

    await context.storage.local.set(COLLECTION_READY_STORAGE_KEY, true);
}

async function rebuildQmdIndex(context: PluginContext): Promise<void> {
    await ensureQmdCollection(context);
    await runQmd(context, ['update']);
    await runQmd(context, ['embed']);
}

async function getFileDownloadUrl(token: string, fileId: string): Promise<string> {
    const file = await telegramRequest<TelegramFile>(token, 'getFile', { file_id: fileId });
    if (!file.file_path) {
        throw new Error(`Telegram file path missing for ${fileId}`);
    }

    return `${TELEGRAM_API_BASE}/file/bot${token}/${file.file_path}`;
}

function guessMimeType(url: string): string {
    const lower = url.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    return 'application/octet-stream';
}

async function downloadBinary(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to download file: HTTP ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const headerMime = response.headers.get('content-type')?.split(';')[0]?.trim();
    return {
        buffer,
        mimeType: headerMime || guessMimeType(url),
    };
}

async function describeStickerWithGemini(apiKey: string, model: string, image: { buffer: Buffer; mimeType: string }, sticker: TelegramSticker, setName: string): Promise<string> {
    const prompt = [
        '请用简洁中文描述这个 Telegram 贴纸的情绪、动作、人物/角色特征和适用场景。',
        '输出一到两句即可，避免废话。',
        sticker.emoji ? `贴纸 emoji：${sticker.emoji}` : '',
        `贴纸包：${setName}`,
    ].filter(Boolean).join('\n');

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
        },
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

    const body = await response.json() as {
        candidates?: Array<{
            content?: {
                parts?: Array<{ text?: string }>;
            };
        }>;
    };

    const text = body.candidates?.flatMap((candidate) => candidate.content?.parts || []).map((part) => part.text || '').join('\n').trim();
    if (!text) {
        throw new Error('Gemini returned an empty description.');
    }

    return text;
}

function buildQmdDocument(sticker: TelegramSticker, setName: string, caption: string): string {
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

function extractFileIdFromFrontmatter(documentText: string): string | null {
    const match = documentText.match(/^file_id:\s*"(.+?)"$/m);
    return match ? match[1] : null;
}

async function enqueueStickerSet(context: PluginContext, input: string): Promise<{ setName: string; alreadyQueued: boolean }> {
    const setName = normalizeSetName(input);
    if (!setName) {
        throw new Error('Could not determine sticker set name from the input.');
    }

    const queue = await readQueue(context);
    const alreadyQueued = queue.some((item) => item.setName === setName);
    if (!alreadyQueued) {
        queue.push({ setName, addedAt: new Date().toISOString() });
        await writeQueue(context, queue);
    }

    return { setName, alreadyQueued };
}

async function processOneStickerSet(context: PluginContext, state: PluginState, setName: string): Promise<void> {
    const token = await getTelegramBotToken();
    const { key: geminiApiKey } = await getGeminiApiKey(context);
    const geminiModel = getGeminiModel(context);
    const paths = await ensurePluginPaths(context);

    await notifyAdmin(context, `📥 [Stickers] 开始同步贴纸包 ${setName}`);

    const stickerSet = await telegramRequest<TelegramStickerSet>(token, 'getStickerSet', { name: setName });
    let processedCount = 0;
    let skippedCount = 0;

    for (const sticker of stickerSet.stickers) {
        const metadataPath = join(paths.metadataDir, `${safeFilename(sticker.file_unique_id)}.qmd`);
        if (await fileExists(metadataPath)) {
            skippedCount += 1;
            continue;
        }

        const mediaTarget = sticker.thumbnail?.file_id || sticker.file_id;
        const downloadUrl = await getFileDownloadUrl(token, mediaTarget);
        const binary = await downloadBinary(downloadUrl);

        const extension = extname(new URL(downloadUrl).pathname) || '.bin';
        const assetPath = join(paths.filesDir, `${safeFilename(sticker.file_unique_id)}${extension}`);
        await writeFile(assetPath, binary.buffer);

        let caption: string;
        try {
            caption = await describeStickerWithGemini(geminiApiKey, geminiModel, binary, sticker, stickerSet.name);
        }
        catch (error) {
            context.logger.warn(`Gemini description failed for ${sticker.file_unique_id}: ${String(error)}`);
            const parts = [
                sticker.emoji ? `emoji：${sticker.emoji}` : '',
                sticker.is_animated ? '动态贴纸' : '',
                sticker.is_video ? '视频贴纸' : '',
                `贴纸包 ${stickerSet.name}`,
            ].filter(Boolean);
            caption = parts.length > 0 ? parts.join('，') : `来自贴纸包 ${stickerSet.name} 的贴纸。`;
        }

        const document = buildQmdDocument(sticker, stickerSet.name, caption);
        await writeFile(metadataPath, document, 'utf8');
        processedCount += 1;
    }

    await rebuildQmdIndex(context);
    await context.storage.local.set(LAST_SYNC_STORAGE_KEY, new Date().toISOString());
    await context.storage.local.delete(LAST_ERROR_STORAGE_KEY);
    state.isProcessing = false;

    await notifyAdmin(context, `✅ [Stickers] 贴纸包 ${setName} 同步完成：新增 ${processedCount}，跳过 ${skippedCount}`);
}

async function pumpQueue(context: PluginContext, state: PluginState): Promise<void> {
    if (state.isProcessing) {
        return;
    }

    const queue = await readQueue(context);
    if (queue.length === 0) {
        state.queue = [];
        return;
    }

    const next = queue[0];
    if (!next) {
        return;
    }

    state.isProcessing = true;
    state.queue = queue;

    try {
        await processOneStickerSet(context, state, next.setName);
        const updatedQueue = (await readQueue(context)).filter((item) => item.setName !== next.setName);
        await writeQueue(context, updatedQueue);
        state.queue = updatedQueue;
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        context.logger.error(`[telegram-stickers-brain] Failed syncing ${next.setName}: ${message}`);
        await context.storage.local.set(LAST_ERROR_STORAGE_KEY, `${new Date().toISOString()} ${message}`);
        await notifyAdmin(context, `❌ [Stickers] 同步贴纸包 ${next.setName} 失败：${message}`);
        const updatedQueue = (await readQueue(context)).filter((item) => item.setName !== next.setName);
        await writeQueue(context, updatedQueue);
        state.queue = updatedQueue;
        state.isProcessing = false;
    }
}

async function searchSticker(context: PluginContext, query: string): Promise<{ stickerId: string; score?: number; file?: string }> {
    await ensureQmdCollection(context);
    const collectionName = getCollectionName(context);
    const { stdout } = await runQmd(context, ['vsearch', query, '--json', '-n', '10', '-c', collectionName]);
    const results = JSON.parse(stdout) as QmdSearchResult[];
    const top = results[0];
    if (!top) {
        throw new Error('No matching sticker found.');
    }

    const { stdout: docJson } = await runQmd(context, ['get', top.docid, '--json', '--full']);
    const document = JSON.parse(docJson) as { body?: string };
    const fileId = extractFileIdFromFrontmatter(document.body || '');
    if (!fileId) {
        throw new Error(`Indexed sticker metadata for ${top.docid} does not contain file_id.`);
    }

    return {
        stickerId: fileId,
        score: top.score,
        file: top.file,
    };
}

async function getStats(context: PluginContext): Promise<{ total: number; sets: number; queued: number; lastSyncAt?: string; lastError?: string }> {
    const paths = await ensurePluginPaths(context);
    const files = existsSync(paths.metadataDir)
        ? readdirSync(paths.metadataDir).filter((entry) => entry.endsWith('.qmd'))
        : [];
    const setNames = new Set<string>();

    for (const file of files) {
        try {
            const content = readFileSync(join(paths.metadataDir, file), 'utf8');
            const setNameMatch = content.match(/^set_name:\s*"(.+?)"$/m);
            if (setNameMatch?.[1]) {
                setNames.add(setNameMatch[1]);
            }
        }
        catch {
            // Ignore malformed files in stats.
        }
    }

    const queue = await readQueue(context);
    const lastSyncAt = await context.storage.local.get<string | undefined>(LAST_SYNC_STORAGE_KEY);
    const lastError = await context.storage.local.get<string | undefined>(LAST_ERROR_STORAGE_KEY);

    return {
        total: files.length,
        sets: setNames.size,
        queued: queue.length,
        lastSyncAt,
        lastError,
    };
}

export async function activate(context: PluginContext): Promise<PluginActivation> {
    const { logger, tools, commands, ui } = context;
    const state: PluginState = {
        queue: await readQueue(context),
        isProcessing: false,
    };

    await ensurePluginPaths(context);

    logger.info('Telegram Stickers Brain plugin activated');

    state.timer = setInterval(() => {
        void pumpQueue(context, state);
    }, 5_000);

    const syncToolDisposable = tools.register('sync_sticker_set_by_name', {
        description: 'Queue a Telegram sticker set for background sync by sticker set name or addstickers URL.',
        parameters: syncParamsSchema as any,
        execute: async (params) => {
            const { setName, alreadyQueued } = await enqueueStickerSet(context, (params as { setNameOrUrl: string }).setNameOrUrl);
            void pumpQueue(context, state);
            return {
                success: true,
                queued: !alreadyQueued,
                setName,
                message: alreadyQueued
                    ? `Sticker set ${setName} is already queued.`
                    : `Sticker set ${setName} has been queued for sync.`,
            };
        },
    });

    const searchToolDisposable = tools.register('search_sticker_by_semantics', {
        description: 'Search indexed Telegram stickers by semantic description and return a Telegram sticker file_id.',
        parameters: searchParamsSchema as any,
        execute: async (params) => {
            const result = await searchSticker(context, (params as { query: string }).query);
            return {
                success: true,
                sticker_id: result.stickerId,
                score: result.score,
                file: result.file,
                json: JSON.stringify({ sticker_id: result.stickerId }),
            };
        },
    });

    const statsToolDisposable = tools.register('get_sticker_stats', {
        description: 'Return indexed sticker counts, queue size, and latest sync status.',
        parameters: emptyParamsSchema as any,
        execute: async () => {
            const stats = await getStats(context);
            return {
                success: true,
                ...stats,
            };
        },
    });

    const setApiKeyCommandDisposable = commands.register('setApiKey', async () => {
        const value = await ui.showInputBox({
            title: 'Set Gemini API Key',
            prompt: 'Enter the Gemini API key used for sticker captioning',
            password: true,
        });

        if (!value?.trim()) {
            return;
        }

        await context.storage.secrets.set(SECRET_KEY_NAME, value.trim());
        ui.showNotification('Gemini API key saved for Telegram Stickers Brain.', { type: 'success' });
    });

    const syncSetCommandDisposable = commands.register('syncSet', async () => {
        const value = await ui.showInputBox({
            title: 'Sync Sticker Set',
            prompt: 'Enter a sticker set name or addstickers URL',
            placeholder: 'https://t.me/addstickers/AnimalPack',
        });

        if (!value?.trim()) {
            return;
        }

        const { setName, alreadyQueued } = await enqueueStickerSet(context, value);
        void pumpQueue(context, state);
        ui.showNotification(
            alreadyQueued ? `Sticker set ${setName} is already queued.` : `Queued sticker set ${setName} for sync.`,
            { type: 'info' }
        );
    });

    const rebuildIndexCommandDisposable = commands.register('rebuildIndex', async () => {
        await ui.withProgress({ title: 'Rebuilding sticker index', cancellable: false }, async (progress) => {
            progress.report({ message: 'Refreshing QMD collection' });
            await rebuildQmdIndex(context);
            progress.report({ message: 'Done' });
        });

        ui.showNotification('Sticker index rebuilt.', { type: 'success' });
    });

    const statusCommandDisposable = commands.register('status', async () => {
        try {
            const qmd = await resolveQmdCommand(context);
            const stats = await getStats(context);
            const gemini = await getGeminiApiKey(context).catch(() => null);
            const statusLines = [
                `QMD: ${qmd}`,
                `Indexed stickers: ${stats.total}`,
                `Indexed sets: ${stats.sets}`,
                `Queued: ${stats.queued}`,
                `Gemini key: ${gemini ? `yes (${gemini.source})` : 'missing'}`,
                `Last sync: ${stats.lastSyncAt || 'never'}`,
                stats.lastError ? `Last error: ${stats.lastError}` : '',
            ].filter(Boolean);

            ui.showNotification(statusLines.join(' | '), { type: 'info', duration: 10_000 });
        }
        catch (error) {
            ui.showError(error instanceof Error ? error.message : String(error));
        }
    });

    const clearQueueCommandDisposable = commands.register('clearQueue', async () => {
        await writeQueue(context, []);
        state.queue = [];
        ui.showNotification('Sticker sync queue cleared.', { type: 'success' });
    });

    return {
        dispose: () => {
            syncToolDisposable.dispose();
            searchToolDisposable.dispose();
            statsToolDisposable.dispose();
            setApiKeyCommandDisposable.dispose();
            syncSetCommandDisposable.dispose();
            rebuildIndexCommandDisposable.dispose();
            statusCommandDisposable.dispose();
            clearQueueCommandDisposable.dispose();

            if (state.timer) {
                clearInterval(state.timer);
            }

            logger.info('Telegram Stickers Brain plugin deactivated');
        },
    };
}
