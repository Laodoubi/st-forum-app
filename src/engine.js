import { DEFAULT_APP_NAME, DEFAULT_SETTINGS } from './constants.js';
import { extractForumPosts, hashStr, makeId, postSig } from './parser.js';
import { callForumApi, isApiConfigured } from './api.js';

const NICK_POOL = [
    '夜半私语', '月下听风', '深闺闲话', '旧时月色', '匿名姐妹', '灯下夜话',
    '西窗小雨', '闲云野鹤', '小巷故事', '无名阿姨', '家有少年', '娘心似水',
];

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
    const id = s.identity && typeof s.identity === 'object' ? s.identity : {};
    return {
        posts: Array.isArray(s.posts) ? s.posts : [],
        lastAutoKey: String(s.lastAutoKey || ''),
        autoCounter: Number(s.autoCounter) || 0,
        identity: { nickname: String(id.nickname || ''), handle: String(id.handle || '') },
    };
}

function fallbackIdentity(cardKey) {
    const h = hashStr(String(cardKey || 'default'));
    return { nickname: NICK_POOL[h % NICK_POOL.length], handle: '@anon' + String(h % 100000).padStart(5, '0') };
}

function buildSystemPrompt(identity, appName, description) {
    const desc = description ? `\n【角色设定（仅供你把握语气与性格，绝不可把里面的真名/身份/地名写进帖子）】\n${String(description).slice(0, 1200)}` : '';
    return [
        `你是匿名论坛「${appName}」的发帖代笔。现在要替一位匿名贴主写一条帖子。`,
        `贴主是一个真实人物，但帖子是匿名的：绝对不能在帖子里暴露贴主或对方的真实姓名、称号、官职、门派、具体地名、年号等任何可识别信息。`,
        `用关系代词称呼：贴主自称“我/姐姐/阿姨/妈妈/娘亲”等，提到对方时用“儿子/孩子/乖宝/那孩子/小家伙/他”等模糊说法。`,
        `贴主的论坛网名固定为「${identity.nickname}」（handle：${identity.handle}）。`,
        `帖子必须用贴合贴主性格的第一人称口吻，围绕刚刚用户与贴主之间发生的事件来写。`,
        `只输出一个 \`\`\`forum 代码块，里面是严格合法的 JSON，不要输出代码块以外的任何文字。JSON 结构示例：`,
        '```forum',
        `{"author":"${identity.nickname}","handle":"${identity.handle}","title":"帖子标题","body":"正文，2-4段，段间用\\n分隔","media":[],"comments":[{"author":"匿名网友A","content":"评论内容","replies":[{"author":"${identity.nickname}","content":"回复内容"}]}]}`,
        '```',
        `要求：`,
        `- author 必须原样写「${identity.nickname}」，handle 必须原样写「${identity.handle}」；`,
        `- title 简短有力，绝不包含真名/称号/地名；`,
        `- body 具体、口语化、有细节，绝不出现任何真名、称号、师生/母子真实关系以外的身份信息、地址；`,
        `- comments 至少 4 条：至少 1 条“苦主”视角（被蒙在鼓里的儿子/丈夫一类匿名网友，语气复杂、发酸或隐隐察觉），至少 1 条“同好”视角（热衷此道的匿名网友，求细节、拱火、评价、出主意），其余为普通匿名路人；`,
        `- 评论者全部使用匿名网名，不得暴露任何真实身份；可留 1 条开放式提问/起哄评论，方便别人继续接话；`,
        `- 不要输出代码块以外的任何文字。${desc}`,
    ].join('\n');
}

function buildInlineRuleText(appName) {
    return [
        `【匿名论坛「${appName}」】`,
        '当剧情中角色想匿名发帖/分享近况时，可在回复末尾附加一个 ```forum 代码块，内含合法 JSON：',
        '{"author":"匿名网名","handle":"@匿名ID","title":"标题","body":"正文","media":[],"comments":[{"author":"网友","content":"评论","replies":[]}]}',
        '帖子中绝不能出现角色真名、称号、身份、地名或用户的名字，用“我/儿子/乖宝/那孩子”等模糊称呼；评论者用匿名网名。仅当角色确实发帖时才输出代码块；正文中不要提及这个代码块。',
    ].join('\n');
}

export function createForumEngine(host) {
    let settings = { ...DEFAULT_SETTINGS, api: { ...DEFAULT_SETTINGS.api } };
    let state = normalizeState(null);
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
        let changed = false;
        if (!state.identity.nickname) {
            state.identity = fallbackIdentity(cardKey);
            changed = true;
        }
        const charName = host.chat.getCharacterName() || '';
        const userName = host.chat.getUserName ? host.chat.getUserName() : '';
        const ident = state.identity;
        for (const p of state.posts) {
            const before = JSON.stringify(p);
            if (charName && p.author === charName) {
                p.author = ident.nickname;
                p.handle = ident.handle;
            }
            sanitizeStrings(p, charName, userName);
            if (JSON.stringify(p) !== before) changed = true;
        }
        if (changed) saveCardState();
        return state;
    }
    function saveCardState() {
        const all = host.storage.readForumsRaw();
        const out = all && typeof all === 'object' ? all : {};
        if (!out.byCard || typeof out.byCard !== 'object') out.byCard = {};
        out.byCard[cardKey] = state;
        host.storage.writeForumsRaw(out);
    }
    function ensureIdentity() {
        if (!state.identity || !state.identity.nickname) {
            state.identity = fallbackIdentity(cardKey);
            saveCardState();
        }
        return state.identity;
    }
    function updateIdentity(patch) {
        const cur = ensureIdentity();
        state.identity = {
            nickname: String(patch && patch.nickname != null ? patch.nickname : cur.nickname).trim() || cur.nickname,
            handle: String(patch && patch.handle != null ? patch.handle : cur.handle).trim() || cur.handle,
        };
        saveCardState();
        notify();
        return state.identity;
    }

    function sanitizeStrings(p, charName, userName) {
        const reps = [];
        if (charName && String(charName).length >= 2) reps.push([String(charName), '我']);
        if (userName && String(userName).length >= 2) reps.push([String(userName), '那孩子']);
        if (!reps.length) return p;
        const fix = (s) => {
            let t = String(s ?? '');
            for (const [a, b] of reps) t = t.split(a).join(b);
            return t;
        };
        p.title = fix(p.title);
        p.body = fix(p.body);
        p.comments = (p.comments || []).map(c => ({
            ...c,
            content: fix(c.content),
            replies: (c.replies || []).map(r => ({ ...r, content: fix(r.content) })),
        }));
        return p;
    }

    function getPosts() { return state.posts; }
    function getIdentity() { return state.identity; }
    function getCardKey() { return cardKey; }
    function clearCard() {
        state = normalizeState(null);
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

    function addComment(postId, { author, content } = {}) {
        const p = state.posts.find(x => x.id === postId);
        const text = String(content || '').trim();
        if (!p || !text) return false;
        p.comments = p.comments || [];
        p.comments.push({
            author: String(author || '匿名网友').trim() || '匿名网友',
            content: text,
            replies: [],
        });
        saveCardState();
        notify();
        return true;
    }

    function importFromMessage(item) {
        const posts = extractForumPosts(item?.message || '');
        if (!posts.length) return [];
        const ident = ensureIdentity();
        const charName = item?.name || host.chat.getCharacterName();
        const userName = host.chat.getUserName ? host.chat.getUserName() : '';
        const added = [];
        for (const p of posts) {
            p.author = ident.nickname;
            p.handle = ident.handle;
            sanitizeStrings(p, charName, userName);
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
            const ident = ensureIdentity();
            const appName = settings.appName || DEFAULT_APP_NAME;
            const userName = host.chat.getUserName ? host.chat.getUserName() : '';
            const sys = buildSystemPrompt(ident, appName, description || info.description || '');
            const user = [
                '【最近发生的事件（仅供理解，绝不可写出其中的真名/身份）】',
                eventText || '（刚有一段互动，但事件内容暂缺）',
                '',
                `请以匿名贴主「${ident.nickname}」的身份写一条论坛帖子，按要求只输出 \`\`\`forum 代码块。`,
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
                p.author = ident.nickname;
                p.handle = ident.handle;
                sanitizeStrings(p, char, userName);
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
        loadCardState, getPosts, getIdentity, updateIdentity, getCardKey, clearCard, deletePost, addComment,
        addPost, importFromMessage, scanChat, generatePost, handleAssistantMessage,
        applyPromptInjection, subscribe, isBusy, testApi,
    };
}
