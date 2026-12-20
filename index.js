import { VERSION } from './src/constants.js';
import { createHostAdapter } from './src/host.js';
import { createForumEngine } from './src/engine.js';
import { mountUi } from './src/ui.js';
import { hashStr } from './src/parser.js';

function waitForSillyTavern(timeoutMs = 60000, intervalMs = 250) {
    return new Promise((resolve) => {
        const started = Date.now();
        const tick = () => {
            try {
                const ctx = globalThis.SillyTavern?.getContext?.();
                if (ctx && ctx.eventSource) { resolve(ctx); return; }
            } catch (e) {}
            if (Date.now() - started >= timeoutMs) { resolve(null); return; }
            setTimeout(tick, intervalMs);
        };
        tick();
    });
}

function waitForBody(timeoutMs = 30000) {
    if (typeof document === 'undefined') return Promise.resolve(false);
    if (document.body) return Promise.resolve(true);
    return new Promise((resolve) => {
        const started = Date.now();
        const tick = () => {
            if (document.body) { resolve(true); return; }
            if (Date.now() - started >= timeoutMs) { resolve(false); return; }
            setTimeout(tick, 100);
        };
        tick();
    });
}

async function boot() {
    if (globalThis.__npcForumLoaded) return;
    globalThis.__npcForumLoaded = true;

    try {
        const [st, hasBody] = await Promise.all([waitForSillyTavern(60000, 250), waitForBody(30000)]);
        if (!st || !hasBody) {
            globalThis.__npcForumLoaded = false;
            console.warn('[NPCForum] 未检测到 SillyTavern 上下文或 document.body，等待重试。');
            return;
        }

        const host = createHostAdapter();
        const engine = createForumEngine(host);
        engine.loadSettings();
        engine.loadChatState();

        const ui = mountUi(host, engine);
        engine.scanChat();
        engine.applyPromptInjection();

        globalThis.NpcForum = {
            version: VERSION,
            host,
            engine,
            ui,
            open: () => ui.open(),
        };

        const ev = host.events.types();
        let autoTimer = null;

        const runAutoAfterReply = () => {
            const sid = host.chat.currentChatId();
            if (autoTimer) clearTimeout(autoTimer);
            autoTimer = setTimeout(async () => {
                autoTimer = null;
                const latest = host.chat.getLatestAssistantMessage();
                if (!latest) return;
                const key = `${sid}|${latest.message_id}|${latest.swipe_id}|${hashStr(latest.message)}`;
                try {
                    const res = await engine.handleAssistantMessage(latest, key);
                    if (res && res.ok) {
                        if (res.added && res.added.length) {
                            host.toast.info(`📱 NPC 已发布 ${res.added.length} 条论坛帖子`);
                        } else if (res.source === 'inline') {
                            host.toast.info('📱 已收录剧情中的论坛帖子');
                        }
                    } else if (res && res.reason === 'parse') {
                        host.toast.warn('自动发帖失败：模型输出无法解析为 forum JSON');
                    } else if (res && res.reason === 'error') {
                        host.toast.warn('自动发帖失败：' + (res.error || ''));
                    }
                } catch (e) {
                    console.error('[NPCForum] 自动发帖异常:', e);
                }
            }, 400);
        };

        host.events.on(ev.MESSAGE_RECEIVED, () => runAutoAfterReply());

        host.events.on(ev.CHAT_CHANGED, () => {
            if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
            engine.loadChatState();
            engine.scanChat();
            engine.applyPromptInjection();
            ui.ensureMounted();
            ui.render();
        });
        host.events.on(ev.APP_READY, () => {
            engine.loadChatState();
            engine.scanChat();
            ui.ensureMounted();
            ui.render();
        });
        host.events.on(ev.MESSAGE_DELETED, () => { engine.loadChatState(); ui.render(); });
        host.events.on(ev.MESSAGE_EDITED, () => { engine.scanChat(); ui.render(); });

        console.info(`[NPCForum] 已启动 v${VERSION}`);
    } catch (err) {
        globalThis.__npcForumLoaded = false;
        console.error('[NPCForum] 启动失败:', err);
    }
}

if (typeof window !== 'undefined') {
    boot().catch((err) => console.error('[NPCForum] 启动失败:', err));
}
