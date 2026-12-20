import { DEFAULT_APP_NAME, DEFAULT_SETTINGS } from './constants.js';
import { extractForumPosts, extractJsonBlocks, hashStr, makeId, postSig, tryParseJson } from './parser.js';
import { callForumApi, fetchModelList, isApiConfigured } from './api.js';

const NICK_POOL = [
    '夜半私语', '月下听风', '深闺闲话', '旧时月色', '匿名姐妹', '灯下夜话',
    '西窗小雨', '闲云野鹤', '小巷故事', '无名阿姨', '家有少年', '娘心似水',
];

function pick(obj, keys) {
    if (!obj || typeof obj !== 'object') return '';
    for (const k of keys) {
        const v = obj[k];
        if (v != null && String(v).trim()) return v;
    }
    return '';
}

function normalizeComment(x) {
    if (typeof x === 'string') return { author: '网友', content: x, replies: [] };
    if (!x || typeof x !== 'object') return { author: '网友', content: '', replies: [] };
    const author = String(pick(x, ['author', 'name', 'nickname', 'user', 'from']) || '网友');
    const content = String(pick(x, ['content', 'text', 'comment', 'message', 'body', 'reply']) || '');
    const repsRaw = Array.isArray(x.replies) ? x.replies : Array.isArray(x.reply) ? x.reply : [];
    const replies = repsRaw.map(r => {
        if (typeof r === 'string') return { author: '网友', content: r };
        return {
            author: String(pick(r, ['author', 'name', 'nickname', 'user', 'from']) || '网友'),
            content: String(pick(r, ['content', 'text', 'comment', 'message', 'body']) || ''),
        };
    }).filter(r => r.content);
    return { author, content, replies };
}

function normalizePost(data) {
    const c = data && typeof data === 'object' ? data : {};
    const mediaRaw = Array.isArray(c.media) ? c.media : Array.isArray(c.images) ? c.images : [];
    const commentsRaw = Array.isArray(c.comments) ? c.comments : Array.isArray(c.replies) ? c.replies : [];
    return {
        id: makeId(),
        author: String(pick(c, ['author', 'name', 'nickname', 'user']) || '匿名'),
        handle: String(pick(c, ['handle', 'id', 'userid', 'userId']) || '@anon'),
        title: String(pick(c, ['title', 'subject', 'topic', 'headline']) || ''),
        body: String(pick(c, ['body', 'content', 'text', 'message']) || ''),
        media: mediaRaw.map(String),
        comments: commentsRaw.map(normalizeComment).filter(x => x.content),
        likes: c.likes,
        forwards: c.forwards,
        time: Date.now(),
    };
}

function normalizeState(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const id = s.identity && typeof s.identity === 'object' ? s.identity : {};
    const pf = s.profile && typeof s.profile === 'object' ? s.profile : {};
    return {
        posts: Array.isArray(s.posts) ? s.posts : [],
        lastAutoKey: String(s.lastAutoKey || ''),
        autoCounter: Number(s.autoCounter) || 0,
        identity: { nickname: String(id.nickname || ''), handle: String(id.handle || '') },
        profile: {
            forumName: String(pf.forumName || ''),
            summary: String(pf.summary || ''),
            people: Array.isArray(pf.people) ? pf.people : [],
            initialized: Boolean(pf.initialized),
        },
    };
}

function fallbackIdentity(cardKey) {
    const h = hashStr(String(cardKey || 'default'));
    return { nickname: NICK_POOL[h % NICK_POOL.length], handle: '@anon' + String(h % 100000).padStart(5, '0') };
}

function cleanInputText(s) {
    let t = String(s == null ? '' : s);
    try {
        t = t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
    } catch (e) {}
    t = t.replace(/<%[\s\S]*?%>/g, '');
    t = t.replace(/\\/g, '＼');
    return t;
}

function leaksName(text, name) {
    const s = String(text || ''), n = String(name || '');
    if (!s || !n) return false;
    if (s.includes(n)) return true;
    if (n.length >= 3) {
        for (let i = 0; i <= n.length - 2; i++) {
            if (s.includes(n.slice(i, i + 2))) return true;
        }
    }
    return false;
}

function profileBlock(profile) {
    if (!profile) return '';
    const lines = [];
    if (profile.summary) lines.push(cleanInputText(profile.summary));
    if (Array.isArray(profile.people) && profile.people.length) {
        lines.push(profile.people.slice(0, 8).map(p => cleanInputText(`- ${p.alias || ''}｜${p.identity || ''}｜${p.relation || ''}`)).join('\n'));
    }
    if (!lines.length) return '';
    return `\n【论坛档案（内部参考，供理解人物关系；绝不可照抄其中真名/称号/身份/地名）】\n${lines.join('\n').slice(0, 900)}`;
}

function buildSystemPrompt(identity, appName, description, profile) {
    const desc = description ? `\n【角色设定（仅供你把握语气与性格，绝不可把里面的真名/身份/地名写进帖子）】\n${cleanInputText(description).slice(0, 1200)}` : '';
    const hasId = Boolean(identity && identity.nickname);
    const nick = hasId ? identity.nickname : '（请自拟匿名网名）';
    const hd = hasId && identity.handle ? identity.handle : '@（自拟ID）';
    return [
        `你是匿名论坛「${appName}」的发帖代笔。现在要替一位匿名贴主写一条帖子。`,
        `贴主是一个真实人物，但帖子是匿名的：绝对不能在帖子里暴露贴主或对方的真实姓名、称号、官职、门派、具体地名、年号等任何可识别信息。`,
        `用关系代词称呼：贴主自称“我/姐姐/阿姨/妈妈/娘亲”等，提到对方时用“儿子/孩子/乖宝/那孩子/小家伙/他”等模糊说法。`,
        hasId
            ? `贴主的论坛网名固定为「${nick}」（handle：${hd}），本次发帖 author 必须原样写「${nick}」，handle 必须原样写「${hd}」。`
            : `这是该角色第一次在本论坛发帖：请根据贴主的性格设定，替他/她取一个匿名但有个性的网名（3-8 字，不得包含真名、称号、地名、官职；例如“夜半听雨”“深巷闲人”）和一个 @handle，写进 author / handle 字段；之后会固定使用。`,
        `帖子必须用贴合贴主性格的第一人称口吻，围绕刚刚用户与贴主之间发生的事件来写。`,
        `只输出一个 \`\`\`forum 代码块，里面是严格合法的 JSON，不要输出代码块以外的任何文字。JSON 结构示例：`,
        '```forum',
        `{"author":"${nick}","handle":"${hd}","title":"帖子标题","body":"正文，2-4段，段间用\\n分隔","media":[],"comments":[{"author":"夜半吃瓜","handle":"@qiaogua","content":"评论内容","replies":[{"author":"${nick}","content":"回复内容"}]}]}`,
        '```',
        `要求：`,
        `- author 按上文规则填写；title 简短有力，绝不包含真名/称号/地名；`,
        `- body 具体、口语化、有细节，绝不出现任何真名、称号、身份、地址；`,
        `- comments 安排 4-6 条匿名网友评论，各有鲜明网名与口吻：可以有看热闹的、求细节的、阴阳怪气的、像知情人一样发酸或试探的；所有评论者都用有辨识度的网名（如“夜半吃瓜”“巷口刘婶”），禁止“匿名网友A”“网友1”这类占位名，不得重名；`,
        `- 评论里不要写“苦主”“同好”“路人”之类的身份标签；`,
        `- 可留 1 条开放式提问/起哄评论，方便别人继续接话；`,
        `- 不要输出代码块以外的任何文字。${desc}${profileBlock(profile)}`,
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

function buildScanSystemPrompt() {
    return [
        '你是匿名论坛的策划。阅读下面这位角色的卡面资料，提炼用于匿名论坛的设定。',
        '只输出一个合法 JSON 对象（可放在 ```json 代码块里），不要输出其他解释性文字。字段名必须与下面完全一致：',
        '{"forumName":"论坛名称","mainPenName":"主角色在论坛的匿名网名","mainHandle":"@主角色ID","summary":"人物关系与当前局势简述","people":[{"alias":"匿名化称呼","identity":"身份","relation":"与核心角色的关系"}]}',
        '要求：',
        '- forumName：2-6 个字，像一个匿名论坛的名字，氛围贴合卡面，不得包含角色真名、称号、地名、官职；',
        '- mainPenName：3-8 字，匿名但有个性的网名，同样不得含真名/称号；mainHandle 以 @ 开头；',
        '- summary：至少 80 字，概括卡里最主要的人物关系（例如：谁是母亲/儿子/丈夫/姐妹/丫鬟/仇敌），以及当前局势，供之后写论坛帖时参考（内部参考）；',
        '- people：必须列出至少 3 个关键人物（最多 8 个），每项都必须有 alias、identity、relation 三个字段；alias 用匿名化称呼（如“长子”“小丫鬟”“对家夫人”），identity 写身份，relation 写关系；',
        '- 必须输出合法 JSON（双引号、无注释、无尾逗号）。',
    ].join('\n');
}

function buildSeedSystemPrompt(forumName, profile, mainPenName) {
    return [
        `你是匿名论坛「${forumName}」的内容生成器。请根据人物档案，生成 5 条“论坛以往的帖子”（时间设定在最近剧情发生之前），供以后与剧情新帖做对比。`,
        profileBlock(profile),
        `要求：`,
        `- 5 条帖子中：至少 2 条由主要角色发布，author 字段必须原样写「${mainPenName}」；其余 2-3 条由其他匿名网友发布（可以像知情人、同好或纯路人），风格各异；`,
        `- 每条帖子必须包含：author（网名）、handle（@ID）、title（标题）、body（正文，2-4段，段间用\\n）、media（数组，可为空）、comments（数组，3-5 条）；`,
        `- 每条评论必须是对象：{"author":"评论者网名","content":"评论内容","replies":[{"author":"回复者网名","content":"回复内容"}]}，content 不能为空；`,
        `- 所有网名要有辨识度，不同人不同网名，不得重名；`,
        `- 严禁出现任何真实姓名、称号、官职、门派、具体地名；用“我/孩子/那孩子/家里那位”等模糊称呼；`,
        `- 评论中不要出现“苦主”“同好”“路人”等身份标签字样；`,
        `- 只输出一个 \`\`\`forum 代码块，内容为 JSON：{"posts":[ {...}, {...}, {...}, {...}, {...} ]}。`,
    ].join('\n');
}

function collectSeedPosts(node, out) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const it of node) collectSeedPosts(it, out);
        return;
    }
    if (node.title || node.body || node.content || node.subject) { out.push(node); return; }
    for (const k of ['posts', 'post', 'data', 'items', 'list', 'entries', '帖子']) {
        if (node[k]) { collectSeedPosts(node[k], out); return; }
    }
    const vals = Object.values(node);
    if (vals.some(v => v && typeof v === 'object' && (v.title || v.body || v.content))) {
        vals.forEach(v => collectSeedPosts(v, out));
    }
}

function extractSeedPosts(reply) {
    const out = [];
    const blocks = extractJsonBlocks(reply || '');
    for (const b of blocks) collectSeedPosts(b, out);
    if (!out.length) {
        const whole = tryParseJson(String(reply || '').trim());
        if (whole) collectSeedPosts(whole, out);
    }
    return out;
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
            userAccount: { ...DEFAULT_SETTINGS.userAccount, ...(raw && typeof raw.userAccount === 'object' && raw.userAccount ? raw.userAccount : {}) },
            api: { ...DEFAULT_SETTINGS.api, ...(raw && typeof raw.api === 'object' && raw.api ? raw.api : {}) },
        };
        return settings;
    }
    function updateSettings(patch) {
        const next = { ...settings, ...(patch || {}) };
        if (patch && patch.api && typeof patch.api === 'object') next.api = { ...(settings.api || {}), ...patch.api };
        if (patch && patch.userAccount && typeof patch.userAccount === 'object') next.userAccount = { ...(settings.userAccount || {}), ...patch.userAccount };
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
        if (!state.identity.nickname && state.posts.length > 0) {
            state.identity = fallbackIdentity(cardKey);
            changed = true;
        }
        const charName = host.chat.getCharacterName() || '';
        const userName = host.chat.getUserName ? host.chat.getUserName() : '';
        const ident = state.identity;
        for (const p of state.posts) {
            const before = JSON.stringify(p);
            if (ident.nickname && charName && p.author === charName) {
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
    function resetIdentity() {
        state.identity = { nickname: '', handle: '' };
        saveCardState();
        notify();
    }

    function getForumName() {
        return String((state.profile && state.profile.forumName) || settings.appName || DEFAULT_APP_NAME);
    }
    function updateForumName(name) {
        const v = String(name || '').trim();
        state.profile = state.profile || {};
        state.profile.forumName = v.slice(0, 16);
        saveCardState();
        notify();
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
    function getProfile() { return state.profile; }
    function getCardKey() { return cardKey; }
    function isInitialized() { return Boolean(state.profile && state.profile.initialized); }
    function resetForNewChat() {
        state.posts = [];
        state.lastAutoKey = '';
        state.autoCounter = 0;
        state.profile = { ...state.profile, initialized: false };
        saveCardState();
        notify();
    }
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
            author: String(author || '网友').trim() || '网友',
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

    async function initializeCard({ force = false } = {}) {
        if (busy) return { ok: false, reason: 'busy' };
        if (isInitialized() && !force) return { ok: true, skipped: true, reason: 'already' };
        const api = settings.api || {};
        if (!isApiConfigured(api)) return { ok: false, reason: 'no-api' };
        const info = host.chat.getCharacterInfo();
        if (!info.name) return { ok: false, reason: 'no-character' };
        busy = true; notify();
        try {
            const details = host.chat.getCardDetails ? host.chat.getCardDetails() : { name: info.name, text: info.description || '' };
            let wb = '';
            if (host.chat.getWorldbookText) {
                try { wb = await host.chat.getWorldbookText(6000); } catch (e) {}
            }
            const cardText = cleanInputText([details.text || '', wb ? '【世界书设定】\n' + wb : ''].join('\n\n')).slice(0, 9000);
            const userName = host.chat.getUserName ? host.chat.getUserName() : '';
            const maxTokens = Math.max(2048, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;

            const scanReply = await callForumApi(host, api, [
                { role: 'system', content: buildScanSystemPrompt() },
                { role: 'user', content: `【角色卡资料】\n${cardText || '（无详细描述）'}\n\n请输出 JSON。` },
            ], { maxTokens: 1200, timeoutMs });
            const blocks = extractJsonBlocks(scanReply || '');
            const scanObj = blocks.find(o => o && !Array.isArray(o) && (o.forumName || o.forum_name || o.summary || o.mainPenName || o.main_pen_name || o.people)) || null;
            if (!scanObj) return { ok: false, reason: 'scan-parse' };

            const forumNameRaw = String(pick(scanObj, ['forumName', 'forum_name', 'forum', 'name']) || '').trim();
            const penRaw = String(pick(scanObj, ['mainPenName', 'main_pen_name', 'penName', 'pen_name', 'mainNickname', 'nickname']) || '').trim();
            const handleRaw = String(pick(scanObj, ['mainHandle', 'main_handle', 'handle']) || '').trim();
            const summary = String(pick(scanObj, ['summary', 'description', 'relations', 'relationship', 'situation']) || '').trim().slice(0, 600);
            const peopleRaw = Array.isArray(scanObj.people) ? scanObj.people
                : Array.isArray(scanObj.characters) ? scanObj.characters
                : Array.isArray(scanObj.members) ? scanObj.members : [];
            let people = peopleRaw.filter(x => x && typeof x === 'object').map(x => ({
                alias: String(pick(x, ['alias', 'name', '称呼']) || '').trim(),
                identity: String(pick(x, ['identity', 'role', '身份']) || '').trim(),
                relation: String(pick(x, ['relation', 'relationship', '关系', 'desc', 'description']) || '').trim(),
            })).filter(x => x.alias || x.identity || x.relation).slice(0, 8);

            if (!summary && !people.length && !forumNameRaw) return { ok: false, reason: 'scan-parse' };

            let forumName = forumNameRaw;
            if (!forumName || forumName.length > 16 || leaksName(forumName, info.name) || leaksName(forumName, userName)) {
                forumName = settings.appName || DEFAULT_APP_NAME;
            }
            let mainPenName = penRaw;
            if (!mainPenName || mainPenName.length > 16 || leaksName(mainPenName, info.name) || leaksName(mainPenName, userName)) {
                mainPenName = (state.identity && state.identity.nickname) || fallbackIdentity(cardKey).nickname;
            }
            let mainHandle = handleRaw;
            if (!mainHandle) mainHandle = '@anon' + String(hashStr(mainPenName) % 100000).padStart(5, '0');

            const profile = { forumName, summary, people, initialized: true };
            if (!state.identity.nickname) {
                state.identity = { nickname: mainPenName, handle: mainHandle };
            }

            const hadProfile = Boolean(state.profile && ((Array.isArray(state.profile.people) && state.profile.people.length) || state.profile.summary));
            let seedPosts = [];
            const shouldSeed = !force || !state.posts.length || !hadProfile;
            if (shouldSeed) {
                const seedReply = await callForumApi(host, api, [
                    { role: 'system', content: buildSeedSystemPrompt(forumName, profile, state.identity.nickname) },
                    { role: 'user', content: '请生成 5 条以往帖子（其中至少 2 条由主要角色发布），只输出 ```forum 代码块 JSON。' },
                ], { maxTokens: Math.max(2048, maxTokens), timeoutMs });
                seedPosts = extractSeedPosts(seedReply || '');
            }

            state.profile = profile;
            let added = 0;
            const ident = state.identity;
            const norm = (s) => String(s || '').trim().toLowerCase();
            for (const p of seedPosts) {
                if (!p || typeof p !== 'object') continue;
                const pa = norm(pick(p, ['author', 'name', 'nickname', 'user']));
                const isMain = Boolean(pa && (pa === norm(mainPenName) || pa === norm(ident.nickname)));
                if (isMain) { p.author = ident.nickname; p.handle = ident.handle; }
                sanitizeStrings(p, info.name, userName);
                if (addPost(p)) added++;
            }
            saveCardState();
            return { ok: true, added, forumName, summary };
        } catch (e) {
            return { ok: false, reason: 'error', error: e?.message || String(e) };
        } finally {
            busy = false;
            notify();
        }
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
            const appName = getForumName();
            const userName = host.chat.getUserName ? host.chat.getUserName() : '';
            const hasIdent = Boolean(state.identity && state.identity.nickname);
            const sys = buildSystemPrompt(hasIdent ? state.identity : null, appName, description || info.description || '', state.profile);
            const user = [
                '【最近发生的事件（仅供理解，绝不可写出其中的真名/身份）】',
                eventText ? cleanInputText(eventText) : '（刚有一段互动，但事件内容暂缺）',
                '',
                `请以匿名贴主的身份写一条论坛帖子${hasIdent ? `（网名「${state.identity.nickname}」）` : ''}，按要求只输出 \`\`\`forum 代码块。`,
            ].join('\n');
            const messages = [
                { role: 'system', content: sys },
                { role: 'user', content: user },
            ];
            const maxTokens = Math.max(256, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;
            const reply = await callForumApi(host, api, messages, { maxTokens, timeoutMs });
            const posts = extractForumPosts(reply || '');
            let ident = state.identity;
            if (!hasIdent) {
                const cand = posts[0] || {};
                const nick = String(cand.author || '').trim();
                let handle = String(cand.handle || '').trim();
                if (!nick || nick.length > 16 || leaksName(nick, char) || leaksName(nick, userName)) {
                    ident = fallbackIdentity(cardKey);
                } else {
                    if (!handle) handle = '@anon' + String(hashStr(nick) % 100000).padStart(5, '0');
                    ident = { nickname: nick, handle };
                }
                state.identity = ident;
                saveCardState();
            }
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

    function buildReplySystemPrompt(postAuthor, appName, description, acc, profile) {
        const desc = description ? `\n【贴主设定（仅供把握语气，不可写进回复）】\n${cleanInputText(description).slice(0, 800)}` : '';
        return [
            `你是匿名论坛「${appName}」的评论区模拟器。`,
            `帖子作者「${postAuthor}」是一位匿名贴主，其人设如下（不得暴露真名/称号/地名）：${desc}`,
            `现在有一位论坛用户「${acc.nickname || '用户'}」在帖子下发了新评论。`,
            `请生成 1-3 条后续评论，只输出一个 \`\`\`forum-reply 代码块，JSON 结构：`,
            '```forum-reply',
            `{"comments":[{"author":"${postAuthor}","content":"回复用户的内容","replies":[]},{"author":"另一位网友网名","content":"...","replies":[]}]}`,
            '```',
            `要求：`,
            `- 贴主「${postAuthor}」必须回复用户（至少 1 条），语气符合其人设；`,
            `- 可让 1-2 位其他匿名网友加入讨论：可能是不明真相的知情人（发酸、质疑、试探）、看热闹出主意的，或普通路人；`,
            `- 每位评论者要有辨识度的匿名网名和各自语气（如“夜半吃瓜”“巷口刘婶”），禁止“匿名网友A”“网友1”这类占位名，不得重名；`,
            `- 不得出现任何真名、称号、身份、地址；不要在评论里写“苦主”“同好”“路人”等身份标签；`,
            `- 只输出代码块，不要输出其他文字。${profileBlock(profile)}`,
        ].join('\n');
    }

    async function generateReplies(postId) {
        if (busy) return { ok: false, reason: 'busy' };
        const p = state.posts.find(x => x.id === postId);
        if (!p) return { ok: false, reason: 'no-post' };
        const api = settings.api || {};
        if (!isApiConfigured(api)) return { ok: false, reason: 'no-api' };
        const acc = settings.userAccount || {};
        const info = host.chat.getCharacterInfo();
        busy = true; notify();
        try {
            const appName = getForumName();
            const sys = buildReplySystemPrompt(p.author, appName, info.description || '', acc, state.profile);
            const lines = [];
            lines.push(`【帖子】${p.title}`);
            lines.push(p.body);
            lines.push('');
            lines.push('【评论区（最后一条是用户刚发的）】');
            (p.comments || []).forEach((c, i) => {
                lines.push(`${i + 1}. ${c.author}：${c.content}`);
                (c.replies || []).forEach(r => lines.push(`   ↳ ${r.author}：${r.content}`));
            });
            lines.push('');
            lines.push('请写出后续回复，只输出 ```forum-reply 代码块 JSON。');
            const messages = [{ role: 'system', content: sys }, { role: 'user', content: cleanInputText(lines.join('\n')) }];
            const maxTokens = Math.max(256, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;
            const reply = await callForumApi(host, api, messages, { maxTokens, timeoutMs });
            const objs = extractJsonBlocks(reply || '');
            let newComments = [];
            for (const o of objs) {
                if (Array.isArray(o.comments)) newComments = newComments.concat(o.comments);
                else if (o.author && o.content) newComments.push(o);
            }
            const existing = new Set((p.comments || []).map(c => String(c.content || '').trim()));
            let added = 0;
            for (const c of newComments) {
                const content = String(c?.content || '').trim();
                if (!content || existing.has(content)) continue;
                existing.add(content);
                p.comments.push({
                    author: String(c?.author || '网友').trim() || '网友',
                    content,
                    replies: Array.isArray(c?.replies) ? c.replies.map(r => ({ author: String(r?.author || '网友'), content: String(r?.content || '') })) : [],
                });
                added++;
            }
            if (added) saveCardState();
            return added ? { ok: true, added } : { ok: false, reason: 'parse' };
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

    async function fetchModels() {
        const api = settings.api || {};
        if (!String(api.apiurl || '').trim()) return { ok: false, error: '请先填写接口地址' };
        return await fetchModelList(host, api);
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
        host.prompt.setInjection(buildInlineRuleText(getForumName()), 2);
    }

    function subscribe(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
    }
    function isBusy() { return busy; }

    return {
        loadSettings, getSettings, updateSettings,
        loadCardState, getPosts, getIdentity, getProfile, updateIdentity, resetIdentity, getForumName, updateForumName,
        getCardKey, isInitialized, resetForNewChat, clearCard, deletePost, addComment,
        addPost, importFromMessage, scanChat, initializeCard, generatePost, generateReplies, handleAssistantMessage,
        applyPromptInjection, subscribe, isBusy, testApi, fetchModels,
    };
}
