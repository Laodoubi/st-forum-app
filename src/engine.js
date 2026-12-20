import { CHAT_META_KEY, DEFAULT_APP_NAME, DEFAULT_SETTINGS } from './constants.js';
import { extractForumPosts, makeId, postSig } from './parser.js';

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

function buildPostInstruction(char, appName) {
    return [
        `【论坛发帖任务】你现在暂时跳出剧情，以「${char}」的身份在匿名论坛「${appName}」发布一条新帖子，不要输出任何剧情正文。`,
        `内容要自然承接最近的聊天剧情（刚发生的事、此刻的心情、对对方的看法等），语气和口吻必须符合「${char}」的性格。`,
        `只输出一个 \`\`\`forum 代码块，里面是严格合法的 JSON，结构如下：`,
        '```forum',
        '{',
        `  "author": "${char}",`,
        '  "handle": "@自定义昵称",',
        '  "title": "帖子标题",',
        '  "body": "正文，2-4段，段与段之间用\\n分隔",',
        '  "media": [],',
        '  "comments": [',
        `    {"author": "匿名网友A", "content": "评论内容", "replies": [{"author": "${char}", "content": "回复内容"}]}`,
        '  ]',
        '}',
        '```',
        `要求：author 必须原样写「${char}」；title 简短；body 具体口语化；comments 至少 3 条，评论者用匿名昵称；不要输出代码块以外的任何文字。`,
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
    let settings = { ...DEFAULT_SETTINGS };
    let state = { posts: [], lastAutoKey: '', autoCounter: 0 };
    let listeners = new Set();
    let busy = false;

    const notify = () => { listeners.forEach(fn => { try { fn(); } catch (e) {} }); };

    function getSettings() { return settings; }
    function loadSettings() {
        const raw = host.storage.readSettingsRaw();
        settings = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
        return settings;
    }
    function updateSettings(patch) {
        settings = { ...settings, ...patch };
        host.storage.writeSettingsRaw(settings);
        applyPromptInjection();
        notify();
        return settings;
    }

    function loadChatState() {
        state = normalizeState(host.storage.readChatMeta(CHAT_META_KEY));
        return state;
    }
    function saveChatState() {
        host.storage.writeChatMeta(CHAT_META_KEY, state);
    }
    function getPosts() { return state.posts; }
    function clearChat() {
        state.posts = [];
        state.lastAutoKey = '';
        state.autoCounter = 0;
        saveChatState();
        notify();
    }
    function deletePost(id) {
        state.posts = state.posts.filter(p => p.id !== id);
        saveChatState();
        notify();
    }

    function addPost(data) {
        const post = normalizePost(data);
        const sig = postSig(post);
        if (state.posts.some(p => (p.sig || postSig(p)) === sig)) return null;
        post.sig = sig;
        state.posts.unshift(post);
        saveChatState();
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
        loadChatState();
        let added = 0;
        for (const m of host.chat.getMessages()) {
            if (m.is_user) continue;
            added += importFromMessage(m).length;
        }
        return added;
    }

    async function generatePost({ characterName } = {}) {
        if (busy) return { ok: false, reason: 'busy' };
        const st = host.getST();
        const gqp = st?.generateQuietPrompt;
        if (typeof gqp !== 'function') return { ok: false, reason: 'no-api' };
        const char = characterName || host.chat.getCharacterName();
        if (!char) return { ok: false, reason: 'no-character' };
        busy = true; notify();
        try {
            const reply = await gqp({ quietPrompt: buildPostInstruction(char, settings.appName || DEFAULT_APP_NAME) });
            const posts = extractForumPosts(reply || '');
            const added = [];
            for (const p of posts) {
                p.author = char;
                const q = addPost(p);
                if (q) added.push(q);
            }
            if (!added.length) return { ok: false, reason: 'parse', raw: String(reply || '').slice(0, 300) };
            return { ok: true, added };
        } catch (e) {
            return { ok: false, reason: 'error', error: e?.message || String(e) };
        } finally {
            busy = false;
            notify();
        }
    }

    async function handleAssistantMessage(latest, key) {
        loadChatState();
        if (!settings.enabled) {
            state.lastAutoKey = key;
            saveChatState();
            return { ok: true, skipped: true };
        }
        const inline = importFromMessage(latest);
        if (inline.length) {
            state.lastAutoKey = key;
            state.autoCounter = 0;
            saveChatState();
            return { ok: true, source: 'inline', added: inline };
        }
        if (!settings.autoPost) {
            state.lastAutoKey = key;
            saveChatState();
            return { ok: true, skipped: true };
        }
        if (key === state.lastAutoKey) return { ok: true, skipped: true };
        const interval = Math.max(1, Number(settings.autoPostInterval) || 1);
        state.autoCounter = (Number(state.autoCounter) || 0) + 1;
        state.lastAutoKey = key;
        if (state.autoCounter < interval) {
            saveChatState();
            return { ok: true, skipped: true, waiting: true };
        }
        state.autoCounter = 0;
        saveChatState();
        return await generatePost({ characterName: latest.name || host.chat.getCharacterName() });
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
        loadChatState, saveChatState, getPosts, clearChat, deletePost,
        addPost, importFromMessage, scanChat, generatePost, handleAssistantMessage,
        applyPromptInjection, subscribe, isBusy,
    };
}
