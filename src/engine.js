import { DEFAULT_APP_NAME, DEFAULT_SETTINGS } from './constants.js';
import { extractForumPosts, makeId, postSig } from './parser.js';
import { callForumApi, isApiConfigured } from './api.js';

function normalizePost(data) {
    const c = data && typeof data === 'object' ? data : {};
    return {
        id: makeId(),
        author: String(c.author || '匿名'),
        handle: String(c.handle || '@anon'),
        title: String(c.title || ''),
        body: String(c.body || ''),
        media: Array.isArray(c.media) ? c.media.map(String) : [],
        comments: Array.isArray(c.comments) ? c.comments.map(x => ({
            author: String(x?.author || '网友'),
            content: String(x?.content || ''),
            replies: Array.isArray(x?.replies) ? x.replies.map(r => ({ author: String(r?.author || '网友'), content: String(r?.content || '') })) : [],
        })) : [],
        likes: c.likes,
        forwards: c.forwards,
        time: Date.now(),
    };
}

function normalizeState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return {
        posts: Array.isArray(s.posts) ? s.posts : [],
        lastAutoKey: String(s.lastAutoKey || ''),
        autoCounter: Number(s.autoCounter) || 0,
    };
}

function buildSystemPrompt(char, appName, description) {
    const desc = description ? `\n【角色设定（节选）】\n${String(description).slice(0, 1200)}` : '';
    return [
        `你是匿名论坛「${appName}」的发帖代笔。现在要替角色「${char}」写一条匿名论坛帖子。`,
        `帖子必须用「${char}」的第一人称口吻，围绕刚刚用户与「${char}」之间发生的事件来写，符合角色性格和语气。`,
        `只输出一个 \`\`\`forum 代码块，里面是严格合法的 JSON，不要输出代码块以外的任何文字。JSON 结构示例：`,
        '```forum',
        `{"author":"${char}","handle":"@自定义昵称","title":"帖子标题","body":"正文，2-4段，段间用\\n分隔","media":[],"comments":[{"author":"匿名网友A","content":"评论内容","replies":[{"author":"${char}","content":"回复内容"}]}]}`,
        '```',
        `要求：author 必须原样写「${char}」；title 简短有力；body 具体、口语化、有细节；comments 至少 3 条，评论者用匿名昵称，可带 0-2 条楼中楼回复；不要输出代码块以外的任何文字。${desc}`,
    ].join('\n');
}

function buildInlineRuleText(appName) {
    return [
        `【匿名论坛「${appName}」】`,
        '当剧情中角色想发帖/分享近况时，可在回复末尾附加一个 ```forum 代码块，内含合法 JSON：',
        '{"author":"角色名","handle":"@昵称","title":"标题","body":"正文","media":[],"comments":[{"author":"网友","content":"评论","replies":[]}]}',
        'author 填角色名；仅当角色确实发帖时才输出代码块；正文中不要提及这个代码块。',
    ].join('\n');
}

export function createForumEngine(host) {
    let settings = { ...DEFAULT_SETTINGS, api: { ...DEFAULT_SETTINGS.api } };
    let state = { posts: [], lastAutoKey: '', autoCounter: 0 };
    let cardKey = 'default';
    let listeners = new Set();
    let busy = false;

    const notify = () => { listeners.forEach(fn => { try { fn(); } catch (e) {} }); };

    function getSettings() { return settings; }
    function loadSettings() {
        const raw = host.storage.readSettingsRaw();
        settings = {
            ...DEFAULT_SETTINGS,
            ...(raw && typeof raw === 'object' ? raw : {}),
            api: { ...DEFAULT_SETTINGS.api, ...(raw && typeof raw.api === 'object' && raw.api ? raw.api : {}) },
        };
        return settings;
    }
    function updateSettings(patch) {
        const next = { ...settings, ...(patch || {}) };
        if (patch && patch.api && typeof patch.api === 'object') next.api = { ...(settings.api || {}), ...patch.api };
        settings = next;
        host.storage.writeSettingsRaw(settings);
        applyPromptInjection();
        notify();
        return settings;
    }

    function loadCardState() {
        cardKey = host.chat.currentCardKey() || 'default';
        const all = host.storage.readForumsRaw();
        const byCard = all && typeof all === 'object' && all.byCard && typeof all.byCard === 'object' ? all.byCard : {};
        state = normalizeState(byCard[cardKey]);
        return state;
    }
    function saveCardState() {
        const all = host.storage.readForumsRaw();
        const out = all && typeof all === 'object' ? all : {};
        if (!out.byCard || typeof out.byCard !== 'object') out.byCard = {};
        out.byCard[cardKey] = state;
        host.storage.writeForumsRaw(out);
    }
    function getPosts() { return state.posts; }
    function getCardKey() { return cardKey; }
    function clearCard() {
        state = { posts: [], lastAutoKey: '', autoCounter: 0 };
        saveCardState();
        notify();
    }
    function deletePost(id) {
        state.posts = state.posts.filter(p => p.id !== id);
        saveCardState();
        notify();
    }

    function addPost(data) {
        const post = normalizePost(data);
        const sig = postSig(post);
        if (state.posts.some(p => (p.sig || postSig(p)) === sig)) return null;
        post.sig = sig;
        state.posts.unshift(post);
        saveCardState();
        notify();
        return post;
    }

    function importFromMessage(item) {
        const posts = extractForumPosts(item?.message || '');
        const added = [];
        for (const p of posts) {
            if (item?.name) p.author = item.name;
            const q = addPost(p);
            if (q) added.push(q);
        }
        return added;
    }

    function scanChat() {
        loadCardState();
        let added = 0;
        for (const m of host.chat.getMessages()) {
            if (m.is_user) continue;
            added += importFromMessage(m).length;
        }
        return added;
    }

    async function generatePost({ characterName, description, eventText } = {}) {
        if (busy) return { ok: false, reason: 'busy' };
        const info = host.chat.getCharacterInfo();
        const char = String(characterName || info.name || '').trim();
        if (!char) return { ok: false, reason: 'no-character' };
        const api = settings.api || {};
        if (!isApiConfigured(api)) return { ok: false, reason: 'no-api' };
        busy = true; notify();
        try {
            const appName = settings.appName || DEFAULT_APP_NAME;
            const sys = buildSystemPrompt(char, appName, description || info.description || '');
            const user = [
                '【最近发生的事件】',
                eventText || '（刚有一段互动，但事件内容暂缺）',
                '',
                `请以「${char}」的身份写一条论坛帖子，按要求只输出 \`\`\`forum 代码块。`,
            ].join('\n');
            const messages = [
                { role: 'system', content: sys },
                { role: 'user', content: user },
            ];
            const maxTokens = Math.max(256, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;
            const reply = await callForumApi(host, api, messages, { maxTokens, timeoutMs });
            const posts = extractForumPosts(reply || '');
            const added = [];
            for (const p of posts) {
                p.author = char;
                const q = addPost(p);
                if (q) added.push(q);
            }
            if (!added.length) {
                if (posts.length) return { ok: true, added: [], duplicate: true };
                return { ok: false, reason: 'parse', raw: String(reply || '').slice(0, 300) };
            }
            return { ok: true, added };
        } catch (e) {
            return { ok: false, reason: 'error', error: e?.message || String(e) };
        } finally {
            busy = false;
            notify();
        }
    }

    async function handleAssistantMessage(latest, key, eventText) {
        loadCardState();
        if (!settings.enabled) {
            state.lastAutoKey = key;
            saveCardState();
            return { ok: true, skipped: true };
        }
        const inline = importFromMessage(latest);
        if (inline.length) {
            state.lastAutoKey = key;
            state.autoCounter = 0;
            saveCardState();
            return { ok: true, source: 'inline', added: inline };
        }
        if (!settings.autoPost) {
            state.lastAutoKey = key;
            saveCardState();
            return { ok: true, skipped: true };
        }
        if (!eventText) {
            state.lastAutoKey = key;
            saveCardState();
            return { ok: true, skipped: true };
        }
        if (!isApiConfigured(settings.api)) {
            state.lastAutoKey = key;
            saveCardState();
            return { ok: true, skipped: true, reason: 'no-api' };
        }
        if (key === state.lastAutoKey) return { ok: true, skipped: true };
        const interval = Math.max(1, Number(settings.autoPostInterval) || 1);
        state.autoCounter = (Number(state.autoCounter) || 0) + 1;
        state.lastAutoKey = key;
        if (state.autoCounter < interval) {
            saveCardState();
            return { ok: true, skipped: true, waiting: true };
        }
        state.autoCounter = 0;
        saveCardState();
        return await generatePost({ characterName: latest?.name || host.chat.getCharacterName(), eventText });
    }

    async function testApi() {
        const api = settings.api || {};
        if (!isApiConfigured(api)) return { ok: false, error: '请先填写接口地址和模型名' };
        try {
            const text = await callForumApi(host, api, [{ role: 'user', content: '请只回复两个字：可用' }], { maxTokens: 32, timeoutMs: 30000 });
            return { ok: true, text: String(text || '').slice(0, 60) };
        } catch (e) {
            return { ok: false, error: e?.message || String(e) };
        }
    }

    function applyPromptInjection() {
        if (!settings.enabled || !settings.injectRules) {
            host.prompt.setInjection('', 2);
            return;
        }
        host.prompt.setInjection(buildInlineRuleText(settings.appName || DEFAULT_APP_NAME), 2);
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
    }
    function isBusy() { return busy; }

    return {
        loadSettings, getSettings, updateSettings,
        loadCardState, getPosts, getCardKey, clearCard, deletePost,
        addPost, importFromMessage, scanChat, generatePost, handleAssistantMessage,
        applyPromptInjection, subscribe, isBusy, testApi,
    };
}
