import { DEFAULT_APP_NAME, DEFAULT_SETTINGS, PROMPT_MEMORY_ID } from './constants.js';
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
            forumType: String(pf.forumType || ''),
            forumStyle: String(pf.forumStyle || ''),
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

// 判断是否为泛称角色（宗门长老、魔道使者之类），这类不是有名字有设定的具体 NPC
function isGenericRoleName(name) {
    const n = String(name || '').trim().replace(/\s+/g, '');
    if (!n) return true;
    return /^(?:宗门|本宗|宗内|门派|门内|魔道|正道|其他|其余|一群|众|某些|几个|诸位)?(?:长老|弟子|使者|宗主|掌门|护法|执事|首领|夫人|小姐|公子|少爷|管家|嬷嬷|丫鬟|侍女|侍卫|护卫|掌柜|伙计|村民|族人|众人|路人|网友|门人|下属|属下|师父|师尊|魔修|仙长|同门|师姐|师兄|师妹|师弟|师兄弟)们?$/.test(n);
}

// 找出贴主现实中“苦主/丈夫”类 NPC（他们在论坛里必须认不出贴主与 user）
function cuckoldNames(profile) {
    const out = [];
    const people = (profile && Array.isArray(profile.people)) ? profile.people : [];
    for (const p of people) {
        if (!p || !p.name) continue;
        const text = `${p.relation || ''} ${p.identity || ''} ${p.data || ''}`;
        if (/丈夫|老公|未婚夫|夫婿|苦主/.test(text)) out.push(p.name);
    }
    return out;
}

// 判断一个名字是否属于“用户本人”（user / 论坛账号昵称 / @ID / 常见占位称呼）
function isUserLike(name, userName, acc) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return false;
    if (['你', '用户', '玩家', '主角', 'user', '{{user}}'].includes(n)) return true;
    if (userName && n === String(userName).trim().toLowerCase()) return true;
    if (acc) {
        const nick = String(acc.nickname || '').trim().toLowerCase();
        const handle = String(acc.handle || '').trim().toLowerCase();
        if (nick && n === nick) return true;
        if (handle && (n === handle || n === handle.replace(/^@/, ''))) return true;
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

function buildSystemPrompt(identity, appName, description, profile, isNewcomer, usedNamesText, userNick) {
    const desc = description ? `\n【角色设定（仅供你把握语气与性格，绝不可把里面的真名/身份/地名写进帖子）】\n${cleanInputText(description).slice(0, 1200)}` : '';
    const hasId = Boolean(identity && identity.nickname);
    const nick = hasId ? identity.nickname : '（请自拟匿名网名）';
    const hd = hasId && identity.handle ? identity.handle : '@（自拟ID）';
    const ftype = profile && profile.forumType ? profile.forumType : '匿名分享';
    const fstyle = profile && profile.forumStyle ? cleanInputText(profile.forumStyle).slice(0, 300) : '';
    const cuckolds = cuckoldNames(profile);
    const styleLine = fstyle ? `\n【论坛类型与风格】${cleanInputText(ftype)}：${fstyle}` : `\n【论坛类型】${cleanInputText(ftype)}`;
    const newcomerLine = isNewcomer
        ? `\n这是你第一次在本论坛发帖：请以新人/初次发帖的口吻来写（例如“潜水很久，第一次鼓起勇气发帖”“刚来这个论坛不久”之类），可以带点紧张、试探或求指教；除非角色设定明确说她/他以前在这里发过帖。`
        : '';
    const mentionNames = [];
    if (userNick) mentionNames.push('@' + String(userNick).trim());
    if (profile && Array.isArray(profile.people)) {
        for (const p of profile.people) if (p && p.penName) mentionNames.push('@' + p.penName);
    }
    const mentionLine = `可以用 @网名 提到的人：${mentionNames.join('、') || '（暂无；也可 @ 其他网友的论坛网名）'}。在正文或评论里可用 @ 点他们，方便互相呼应；只能 @ 论坛网名/账号昵称，不得 @ 真名。`;
    return [
        `你是匿名论坛「${appName}」的发帖代笔。这个论坛主要分享色情、母子乱伦、NTL/绿帽等成人向内容，发帖人都用匿名网名，绝不能在帖子里暴露任何真实姓名、称号、官职、门派、具体地名、年号等可识别信息。${styleLine}`,
        `贴主是一个真实人物，帖子必须用贴合其性格的第一人称口吻，围绕刚刚用户与贴主之间发生的事件来写。`,
        `用关系代词称呼：贴主自称“我/姐姐/阿姨/妈妈/娘亲”等，提到对方时用“儿子/孩子/乖宝/那孩子/小家伙/他”等模糊说法。`,
        hasId
            ? `贴主的论坛网名固定为「${nick}」（handle：${hd}），本次发帖 author 必须原样写「${nick}」，handle 必须原样写「${hd}」。`
            : `这是该角色第一次在本论坛发帖：请根据贴主的性格设定，替他/她取一个匿名但有个性的网名（3-8 字，不得包含真名、称号、地名、官职）和一个 @handle，写进 author / handle 字段；之后会固定使用。`,
        newcomerLine,
        mentionLine,
        `只输出一个 \`\`\`forum 代码块，里面是严格合法的 JSON，不要输出代码块以外的任何文字。JSON 结构示例：`,
        '```forum',
        `{"author":"${nick}","handle":"${hd}","title":"帖子标题","body":"第一段……\\n第二段……\\n第三段……\\n第四段……","media":[],"comments":[{"author":"论坛网友网名","content":"评论内容","replies":[{"author":"${nick}","content":"回复内容"}]}]}`,
        '```',
        `【标题与正文要求】`,
        `- 标题要简洁明了、突出帖子主题；可以是对事件的高度概括但不透露任何私人信息、可以匿名指代别人（例如“今天乖宝的大肉棒又把骚母猪肏坏了”），也可以是一句表达个人情绪的感慨（例如“儿子的需求，就是我的愿望”）；`,
        `- 正文要特别具体细致，篇幅为四个段落（段与段之间换行），内容要与贴主最近一次经历的事件紧密相关，不得出现真名、称号、身份、地址；`,
        `- 没有发图/发视频功能：需要表现图片或视频时，在正文里另起一行写【图片：画面内容的描述】或【视频：片段内容的描述】（0-2 处，描述要具体）；`,
        `【评论要求】`,
        `- comments 安排 4-6 条匿名网友评论，网名要有辨识度、风格要贴合论坛类型（${cleanInputText(ftype)}），每次新造不重名，禁止“匿名网友A”“网友1”这类占位名，也不要使用固定示例名；评论区里女性网友要明显多于男性网友（约 2:1），网名与语气符合各自性别；以下网名已经在本论坛出现过，请另造新网名、不要重复：${usedNamesText || '（暂无）'}；`,
        `- 评论语气要多样：可以有求细节的、看热闹的、阴阳怪气的、像知情人一样发酸或试探的；所有评论都不得暴露任何真实身份；`,
        `- 论坛是匿名的：评论区不能出现贴主现实中的丈夫/苦主等 NPC 认出贴主或 user 的内容（他们不知道贴主在论坛发帖，也认不出 user）；${cuckolds.length ? '特别是：' + cuckolds.join('、') + '。' : ''}`,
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
        '这是一个以成人内容为主的匿名论坛（分享色情、母子乱伦、NTL/绿帽、熟女话题等）。请根据卡面判断这张卡应该对应什么样的论坛。',
        '只输出一个合法 JSON 对象（可放在 ```json 代码块里），不要输出其他解释性文字。字段名必须与下面完全一致：',
        '{"forumName":"论坛名称","forumType":"论坛类型","forumStyle":"论坛风格","mainPenName":"主角色在论坛的匿名网名","mainHandle":"@主角色ID","summary":"人物关系与当前局势（可用真实姓名）","people":[{"name":"角色真实姓名","alias":"匿名称呼","identity":"身份","relation":"与其他角色的关系","data":"关键设定/数据/外貌性格要点","penName":"该角色在论坛的匿名网名","handle":"@该角色ID","isMain":true,"usedForum":false}]}',
        '要求：',
        '- forumName：2-6 个字，匿名论坛的名字，氛围贴合卡面，不得包含角色真名、称号、地名、官职；',
        '- forumType：2-12 字，说明这是一个什么类型的论坛，例如“母子乱伦分享”“NTL/绿帽交流”“仙侠熟女树洞”“熟妇深夜投稿”等；要与卡面人物关系相符；',
        '- forumStyle：1-2 句话，描述这个论坛的网友人群、整体语气、常聊话题、起网名的风格（例如：多用古风或现代网名、语气露骨/文艺/毒舌等），供以后生成网友评论时保持一致；',
        '- mainPenName：3-8 字，主角色的匿名网名，不得含真名/称号；mainHandle 以 @ 开头；',
        '- summary：至少 80 字，概括卡里主要人物关系与当前局势（可用真实人名，这份档案是给玩家看的上帝视角资料）；可在 summary 中提及用户（玩家）与角色的关系；',
        '- 资料中的【用户/玩家设定】是玩家扮演的人物，不要把他/她列入 people（不要输出 name 或 alias 为“你/用户/玩家/主角/{{user}}”或用户真名的条目）；',
        '- people：只列出角色卡/世界书资料中真实存在、且有较详细说明的 NPC（有姓名、身份或外貌性格等描写）；不要凭空编造卡里没有的人物，也不要列入只有一句提及、没有具体描写的小角色；必须包含角色卡的主角色（isMain 为 true），其他主要 NPC 也可设为 true；最多 8 个；每项包含：name（真实姓名/称呼）、alias（匿名化称呼）、identity（身份）、relation（关系）、data（30-120 字关键数据：外貌性格/身份地位/关系要点等）、penName（该角色在论坛的匿名网名，3-8 字，不得含真名/称号，各人网名不能重复）、handle（以 @ 开头的ID）、isMain（是否主要角色）、usedForum（根据人设判断该角色以前是否在本论坛发过帖/是老用户；人设没写就填 false）；',
        '- 所有 penName 必须各不相同，也不得等于角色真名或包含真名；',
        '- 必须输出合法 JSON（双引号、无注释、无尾逗号）。',
    ].join('\n');
}

function buildSeedSystemPrompt(forumName, profile, mainPenName) {
    const forumType = cleanInputText(profile.forumType || '匿名分享');
    const forumStyle = cleanInputText(profile.forumStyle || '');
    const regulars = (profile.people || []).filter(p => p && p.penName && p.usedForum);
    const regularList = regulars.length
        ? regulars.map(p => `- ${p.name || p.alias || '?'}（论坛网名「${p.penName}」，${p.handle || ''}）`).join('\n')
        : '';
    const mainRule = regulars.length
        ? `- 4 条帖子中：1-2 条由以下老用户角色发布（author 必须原样写对应网名），其余 2-3 条由论坛里的其他匿名网友发布；`
        : `- 4 条帖子全部由论坛里的匿名网友发布（网名与语气贴合论坛类型「${forumType}」，彼此不同）；不要使用主要角色的网名（他们还没在这里发过帖）；`;
    return [
        `你是匿名论坛「${forumName}」的内容生成器。这是一处以成人内容为主的匿名论坛（分享色情、母子乱伦、NTL/绿帽、熟女话题等），论坛类型：${forumType}${forumStyle ? '；论坛风格：' + forumStyle : ''}。`,
        `请根据人物档案与论坛类型，生成 4 条“论坛以往的帖子”（时间设定在最近剧情发生之前），供以后与剧情新帖做对比。`,
        profileBlock(profile),
        regularList ? `【本论坛的老用户角色（以前发过帖）】\n${regularList}` : '【主要角色在本论坛都是新人，以前没发过帖】',
        `要求：`,
        mainRule,
        `- 每条帖子必须包含：author（网名）、handle（@ID）、title（标题，简洁突出主题）、body（正文，四个段落，段间换行，具体细致）、media（数组，可为空）、comments（数组，3-4 条）；`,
        `- 网友性别要平衡：4 条旧帖中至少 3 条由女性网友发布（熟女、人妻、母亲等女性视角，贴合本论坛主题），男性网友帖子最多 1-2 条；网名与语气要符合各自性别；`,
        `- 没有发图/发视频功能：用【图片：对图片内容的描述】或【视频：对视频内容的描述】的形式在正文里代替（每条帖子 0-2 处，另起一行），也可以放在 media 数组里；`,
        `- 每条评论必须是对象：{"author":"评论者网名","content":"评论内容","replies":[{"author":"回复者网名","content":"回复内容"}]}，content 不能为空；评论区里女性网友要明显多于男性网友；`,
        `- 正文和评论里可以用 @论坛网名 点名其他网友（只能 @ 论坛网名，不得 @ 真名），网友之间可以互相 @ 接话；`,
        `- 网友网名要贴合论坛类型「${forumType}」的氛围（古风/现代/仙侠/都市等），有辨识度，彼此不重复，禁止“匿名网友A”“网友1”这类占位名；`,
        `- 帖子的正文与评论里严禁出现任何真实姓名、称号、官职、门派、具体地名；用“我/孩子/那孩子/家里那位”等模糊称呼；`,
        `- 论坛是匿名的：评论区不能出现贴主现实中的丈夫/苦主等 NPC 认出贴主或 user 的内容（他们不知道贴主在论坛发帖，也认不出 user）；`,
        `- 评论中不要出现“苦主”“同好”“路人”等身份标签字样；`,
        `- 只输出一个 \`\`\`forum 代码块，内容为 JSON：{"posts":[ {...}, {...}, {...}, {...} ]}。`,
    ].join('\n');
}

function findScanObject(reply) {
    const blocks = extractJsonBlocks(reply || '');
    const found = blocks.find(o => o && !Array.isArray(o) && (
        o.forumName || o.forum_name || o.forumType || o.forum_type || o.summary ||
        o.mainPenName || o.main_pen_name || o.people || o.characters
    ));
    if (found) return found;
    const whole = tryParseJson(String(reply || ''));
    if (whole && typeof whole === 'object' && !Array.isArray(whole)) return whole;
    return null;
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
        try { applyPromptInjection(); } catch (e) {}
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

    function addReply(postId, commentIndex, { author, content, replyTo } = {}) {
        const p = state.posts.find(x => x.id === postId);
        const idx = Number(commentIndex);
        const c = p && Array.isArray(p.comments) && Number.isInteger(idx) ? p.comments[idx] : null;
        const text = String(content || '').trim();
        if (!c || !text) return false;
        c.replies = Array.isArray(c.replies) ? c.replies : [];
        const item = {
            author: String(author || '网友').trim() || '网友',
            content: text,
        };
        const rt = String(replyTo || '').trim();
        if (rt) item.replyTo = rt;
        c.replies.push(item);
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
            let userPersona = { name: '', description: '' };
            try { if (host.chat.getUserPersona) userPersona = host.chat.getUserPersona() || userPersona; } catch (e) {}
            const userName = host.chat.getUserName ? host.chat.getUserName() : '';
            const userPersonaText = [userPersona.name ? '名字：' + userPersona.name : '', userPersona.description || ''].filter(Boolean).join('\n');
            let rawCard = [
                details.text || '',
                wb ? '【世界书设定】\n' + wb : '',
                userPersonaText ? '【用户/玩家设定】\n' + userPersonaText : '',
            ].join('\n\n');
            try {
                rawCard = rawCard
                    .replace(/\{\{\s*user\s*\}\}/gi, userName || '用户')
                    .replace(/\{\{\s*char\s*\}\}/gi, info.name || '角色')
                    .replace(/\{user\}/gi, userName || '用户');
            } catch (e) {}
            const cardText = cleanInputText(rawCard).slice(0, 10000);
            const fillMacros = (s) => String(s || '')
                .replace(/\{\{\s*user\s*\}\}/gi, userName || '用户')
                .replace(/\{user\}/gi, userName || '用户')
                .replace(/\{\{\s*char\s*\}\}/gi, info.name || '角色');
            const maxTokens = Math.max(2048, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;

            const scanHasPeople = (o) => {
                if (!o) return false;
                const p = Array.isArray(o.people) ? o.people : Array.isArray(o.characters) ? o.characters : Array.isArray(o.members) ? o.members : [];
                return p.length > 0;
            };
            let scanObj = findScanObject(await callForumApi(host, api, [
                { role: 'system', content: buildScanSystemPrompt() },
                { role: 'user', content: `【角色卡资料】\n${cardText || '（无详细描述）'}\n\n请输出 JSON。` },
            ], { maxTokens, timeoutMs }));
            if (!scanHasPeople(scanObj)) {
                // 解析失败/缺少人物关系时再试一次，强调只要完整 JSON
                scanObj = findScanObject(await callForumApi(host, api, [
                    { role: 'system', content: buildScanSystemPrompt() },
                    { role: 'user', content: `【角色卡资料】\n${cardText || '（无详细描述）'}\n\n注意：上一次输出不是合法 JSON 或缺少人物关系字段。请只输出一个完整、合法的 JSON 对象（可放在代码块里），字段名与要求完全一致，必须包含 people 数组（至少 3 个 NPC），不要任何解释文字。` },
                ], { maxTokens, timeoutMs }));
            }
            if (!scanObj || !scanHasPeople(scanObj)) return { ok: false, reason: 'scan-parse' };

            const forumNameRaw = String(pick(scanObj, ['forumName', 'forum_name', 'forum', 'name']) || '').trim();
            const forumType = fillMacros(String(pick(scanObj, ['forumType', 'forum_type', 'type', '类型']) || '').trim()).slice(0, 40) || '匿名分享';
            const forumStyle = fillMacros(String(pick(scanObj, ['forumStyle', 'forum_style', 'style', '风格']) || '').trim()).slice(0, 400);
            const penRaw = String(pick(scanObj, ['mainPenName', 'main_pen_name', 'penName', 'pen_name', 'mainNickname', 'nickname']) || '').trim();
            const handleRaw = String(pick(scanObj, ['mainHandle', 'main_handle', 'handle']) || '').trim();
            const summary = fillMacros(String(pick(scanObj, ['summary', 'description', 'relations', 'relationship', 'situation']) || '').trim()).slice(0, 600);
            const peopleRaw = Array.isArray(scanObj.people) ? scanObj.people
                : Array.isArray(scanObj.characters) ? scanObj.characters
                : Array.isArray(scanObj.members) ? scanObj.members : [];
            let people = peopleRaw.filter(x => x && typeof x === 'object').map(x => ({
                name: fillMacros(String(pick(x, ['name', 'realName', 'fullName', '姓名', '名字']) || '').trim()),
                alias: fillMacros(String(pick(x, ['alias', '称呼', 'nickname']) || '').trim()),
                identity: fillMacros(String(pick(x, ['identity', 'role', '身份']) || '').trim()),
                relation: fillMacros(String(pick(x, ['relation', 'relationship', '关系', 'desc', 'description']) || '').trim()),
                data: fillMacros(String(pick(x, ['data', 'notes', 'info', 'details', '设定', 'description']) || '').trim()).slice(0, 300),
                penName: String(pick(x, ['penName', 'pen_name', '网名', 'forumName']) || '').trim(),
                handle: String(pick(x, ['handle', 'id', 'userId']) || '').trim(),
                isMain: Boolean(x.isMain || x.is_main || x.main),
                usedForum: Boolean(x.usedForum || x.used_forum || x.used_before || x.isRegular),
            })).filter(x => x.name || x.alias || x.penName).slice(0, 8);

            const normStr = (s) => String(s || '').trim().toLowerCase();
            // 用户本人（玩家）不列入人物关系；需要的话档案页会以论坛账号身份单独展示
            const userAcc0 = settings.userAccount || {};
            people = people.filter(p => {
                if (isUserLike(p.name, userName, userAcc0) || isUserLike(p.alias, userName, userAcc0) || isUserLike(p.penName, userName, userAcc0)) return false;
                return true;
            });
            // 只保留卡面/世界书里确实出现过、且有名有设定的具体 NPC；过滤模型编造的人物与泛称角色
            const cardHay = String(cardText || '').toLowerCase();
            people = people.filter(p => {
                const nm = String(p.name || '').trim();
                if (!nm || nm.length < 2) return false;
                if (isGenericRoleName(nm)) return false;
                if (!cardHay.includes(nm.toLowerCase())) return false;
                if (!p.data && !p.identity && !p.relation) return false;
                return true;
            });

            if (!people.length) return { ok: false, reason: 'scan-parse' };

            // 给每个角色补齐唯一的匿名网名与 @ID
            const usedPen = new Set();
            const usedHandle = new Set();
            people.forEach((p, i) => {
                const realNames = [p.name, p.alias].filter(Boolean);
                let pen = p.penName;
                if (!pen || pen.length > 16 || realNames.some(n => leaksName(pen, n)) || leaksName(pen, info.name) || leaksName(pen, userName) || usedPen.has(pen)) {
                    const h = hashStr((p.name || p.alias || '') + '|' + i);
                    let cand = NICK_POOL[h % NICK_POOL.length];
                    let k = 0;
                    while (usedPen.has(cand) && k < NICK_POOL.length) { cand = NICK_POOL[(h + k + 1) % NICK_POOL.length]; k++; }
                    pen = cand;
                }
                usedPen.add(pen);
                p.penName = pen;
                if (!p.handle || usedHandle.has(p.handle)) {
                    const h2 = hashStr(pen + '|' + (p.name || p.alias || i));
                    let hd = '@anon' + String(h2 % 100000).padStart(5, '0');
                    let k = 0;
                    while (usedHandle.has(hd)) { hd = '@anon' + String((h2 + k + 1) % 100000).padStart(5, '0'); k++; }
                    p.handle = hd;
                }
                usedHandle.add(p.handle);
            });

            let forumName = forumNameRaw;
            if (!forumName || forumName.length > 16 || leaksName(forumName, info.name) || leaksName(forumName, userName)) {
                forumName = settings.appName || DEFAULT_APP_NAME;
            }

            let primary = people.find(p => normStr(p.name) === normStr(info.name));
            if (!primary) primary = people.find(p => p.isMain);
            if (!primary && people.length) primary = people[0];
            if (primary && !people.some(p => p.isMain)) primary.isMain = true;

            let mainPenName = primary ? primary.penName : penRaw;
            let mainHandle = primary ? primary.handle : handleRaw;
            if (!mainPenName || mainPenName.length > 16 || leaksName(mainPenName, info.name) || leaksName(mainPenName, userName)) {
                mainPenName = (state.identity && state.identity.nickname) || fallbackIdentity(cardKey).nickname;
            }
            if (!mainHandle) mainHandle = '@anon' + String(hashStr(mainPenName) % 100000).padStart(5, '0');

            const profile = { forumName, forumType, forumStyle, summary, people, initialized: true };
            state.identity = { nickname: mainPenName, handle: mainHandle };

            const hadProfile = Boolean(state.profile && ((Array.isArray(state.profile.people) && state.profile.people.length) || state.profile.summary));
            let seedPosts = [];
            const shouldSeed = !force || !state.posts.length || !hadProfile;
            if (shouldSeed) {
                const seedReply = await callForumApi(host, api, [
                    { role: 'system', content: buildSeedSystemPrompt(forumName, profile, state.identity.nickname) },
                    { role: 'user', content: '请生成 4 条以往帖子，只输出 ```forum 代码块 JSON。' },
                ], { maxTokens: Math.max(2048, maxTokens), timeoutMs });
                seedPosts = extractSeedPosts(seedReply || '');
            }

            state.profile = profile;
            let added = 0;
            const norm = (s) => String(s || '').trim().toLowerCase();
            for (const p of seedPosts) {
                if (!p || typeof p !== 'object') continue;
                const pa = String(pick(p, ['author', 'name', 'nickname', 'user']) || '').trim();
                if (isUserLike(pa, userName, userAcc0)) continue; // 用户本人不能以发帖人身份出现
                const person = people.find(x => norm(x.penName) === norm(pa) || norm(x.name) === norm(pa) || norm(x.alias) === norm(pa));
                if (person) {
                    p.author = person.penName;
                    if (person.handle) p.handle = person.handle;
                }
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
            const userAcc = settings.userAccount || {};
            const norm = (s) => String(s || '').trim().toLowerCase();
            const allPeople = (state.profile && Array.isArray(state.profile.people)) ? state.profile.people : [];
            // 用户本人绝不能成为发帖人
            const people = allPeople.filter(p => p && !isUserLike(p.name, userName, userAcc) && !isUserLike(p.alias, userName, userAcc) && !isUserLike(p.penName, userName, userAcc));
            const cn = norm(char);
            let person = people.find(p => norm(p.name) === cn || norm(p.alias) === cn || norm(p.penName) === cn) || null;
            if (!person) person = people.find(p => norm(p.name) === norm(info.name)) || people.find(p => p.isMain) || null;
            let ident = person && person.penName
                ? { nickname: person.penName, handle: person.handle || (state.identity && state.identity.handle) || '@anon' }
                : (state.identity && state.identity.nickname ? state.identity : null);
            if (ident && isUserLike(ident.nickname, userName, userAcc)) {
                const primary = people.find(p => p.penName) || null;
                ident = primary ? { nickname: primary.penName, handle: primary.handle || '@anon' } : null;
            }
            const hasIdent = Boolean(ident);
            const authorLower = ident && ident.nickname ? String(ident.nickname).trim().toLowerCase() : '';
            const postedAlready = Boolean(authorLower) && state.posts.some(p => String(p.author || '').trim().toLowerCase() === authorLower);
            const isNewcomer = Boolean(ident) && !postedAlready && !(person && person.usedForum);
            const usedNameSet = new Set();
            for (const post of state.posts) {
                for (const c of (post.comments || [])) {
                    if (c.author) usedNameSet.add(c.author);
                    for (const r of (c.replies || [])) if (r.author) usedNameSet.add(r.author);
                }
            }
            const usedNamesText = Array.from(usedNameSet).slice(0, 20).join('、');
            const userNick = String((settings.userAccount || {}).nickname || '').trim();
            const sys = buildSystemPrompt(hasIdent ? ident : null, appName, description || info.description || '', state.profile, isNewcomer, usedNamesText, userNick);
            const myHistory = (ident && ident.nickname)
                ? state.posts.filter(x => String(x.author || '').trim().toLowerCase() === String(ident.nickname).trim().toLowerCase()).slice(0, 3)
                : [];
            const historyText = myHistory.map(x => `- 《${x.title}》：${String(x.body || '').replace(/\s+/g, ' ').slice(0, 80)}`).join('\n');
            const user = [
                '【最近发生的事件（仅供理解，绝不可写出其中的真名/身份）】',
                eventText ? cleanInputText(eventText) : '（刚有一段互动，但事件内容暂缺）',
                historyText ? `\n【你以前在本论坛发过的帖子（记住这些，避免内容重复，可自然呼应）】\n${historyText}` : '',
                '',
                `请以匿名贴主${hasIdent ? `「${ident.nickname}」` : ''}的身份写一条论坛帖子，按要求只输出 \`\`\`forum 代码块。`,
            ].join('\n');
            const messages = [
                { role: 'system', content: sys },
                { role: 'user', content: user },
            ];
            const maxTokens = Math.max(256, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;
            const reply = await callForumApi(host, api, messages, { maxTokens, timeoutMs });
            const posts = extractForumPosts(reply || '');
            if (!hasIdent) {
                const cand = posts[0] || {};
                const nick = String(cand.author || '').trim();
                let handle = String(cand.handle || '').trim();
                if (!nick || nick.length > 16 || leaksName(nick, char) || leaksName(nick, userName) || isUserLike(nick, userName, userAcc)) {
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

    function buildReplySystemPrompt(postAuthor, appName, description, acc, profile, usedNamesText, historyText) {
        const desc = description ? `\n【贴主设定（仅供把握语气，不可写进回复）】\n${cleanInputText(description).slice(0, 800)}` : '';
        const forumType = cleanInputText((profile && profile.forumType) || '匿名分享');
        const forumStyle = cleanInputText((profile && profile.forumStyle) || '');
        const userName = cleanInputText(acc?.nickname || '');
        const userHandle = cleanInputText(acc?.handle || '');
        const mentionNames = [];
        if (userName) mentionNames.push('@' + userName);
        for (const p of (profile && Array.isArray(profile.people) ? profile.people : [])) {
            if (p && p.penName) mentionNames.push('@' + p.penName);
        }
        const npcList = (profile && Array.isArray(profile.people) ? profile.people : [])
            .filter(p => p && p.penName)
            .slice(0, 8)
            .map(p => `- ${p.name || p.alias || '?'}（论坛网名「${p.penName}」${p.handle ? '，' + p.handle : ''}；关系：${p.relation || '—'}）`)
            .join('\n');
        const cuckolds = cuckoldNames(profile);
        return [
            `你是匿名论坛「${appName}」的评论区模拟器。论坛类型：${forumType}${forumStyle ? '；论坛风格：' + forumStyle : ''}。这是一个成人向匿名论坛。`,
            `帖子作者「${postAuthor}」是一位匿名贴主，其人设如下（不得暴露真名/称号/地名）：${desc}`,
            `帖子作者在论坛的网名固定为「${postAuthor}」。`,
            `本卡的 NPC 名单（真实身份—论坛网名—关系）：\n${npcList || '（无）'}`,
            `现在有一位论坛用户「${userName || '用户'}」${userHandle ? '（' + userHandle + '）' : ''}在帖子下发了新评论——这位就是玩家本人（user）。`,
            `请生成 1-3 条后续回复（会挂在用户评论/回复的下面，作为同一条评论的回复，不要单开新评论），只输出一个 \`\`\`forum-reply 代码块，JSON 结构：`,
            '```forum-reply',
            `{"replies":[{"author":"${postAuthor}","content":"回复用户的内容"},{"author":"另一位网友网名","content":"..."}]}`,
            '```',
            `要求：`,
            `- 所有生成的回复都会被系统放到用户那条评论下面，请不要再输出顶层新评论；`,
            `- 贴主「${postAuthor}」必须回复用户（至少 1 条），语气符合其人设；`,
            `- 贴主认得出这个评论者就是自己现实中认识的那个人（user）：回复时可以用现实里的称呼、语气或暗示来回应（例如“孩子/乖宝/小崽子/你……怎么也来这儿了”），但不得直接写出真名；`,
            `- 可以让 0-1 位与用户关系密切的 NPC（例如 user 的后宫、正在调教的其他对象、知情熟人等，可从上面 NPC 名单里选）以各自的论坛网名加入评论，同样认出用户并给出暗示性回应；`,
            `- 其他匿名网友（包括与 user 不熟的 NPC、苦主、路人等）不能认出用户真身，只把他当普通网友，按各自语气评论；`,
            `- 论坛是匿名的：${cuckolds.length ? cuckolds.join('、') + ' 等贴主现实中的丈夫/苦主 NPC 不知道贴主在这里发帖，也认不出 user；绝不能让他们认出贴主或 user，不能让他们说“我老婆/我家那位/你老公”之类暴露身份的话；' : ''}所有现实中的丈夫/苦主类 NPC 即使出现在评论区，也只能当毫不知情的普通网友；`,
            `- 可让 1-2 位其他匿名网友加入讨论：可能是不明真相的知情人（发酸、质疑、试探）、看热闹出主意的，或普通路人；`,
            `- 每位评论者要有辨识度的匿名网名（风格贴合论坛类型「${forumType}」）和各自语气，禁止“匿名网友A”“网友1”这类占位名；以下网名已经在本论坛出现过，请另造新网名、不要重复：${usedNamesText || '（暂无）'}；`,
            `- 回复者里女性网友要明显多于男性网友（约 2:1），网名与语气符合各自性别；`,
            `- 没有发图/发视频功能：如需表现图片或视频，可用【图片：画面描述】或【视频：片段描述】写在回复内容里，不要输出真实链接；`,
            `- 可以用 @网名 点名：${mentionNames.join('、') || '（可 @ 贴主或其他网友的论坛网名）'}；贴主/网友回复时可用 @${userName || '用户'} 或 @其他网名 互相呼应，但不得 @ 真名；`,
            historyText ? `- 贴主以前在本论坛发过的帖子（可自然呼应，避免重复）：\n${historyText}` : '',
            `- 不得出现任何真名、称号、身份、地址；不要在评论里写“苦主”“同好”“路人”等身份标签；`,
            `- 只输出代码块，不要输出其他文字。${profileBlock(profile)}`,
        ].join('\n');
    }

    async function generateReplies(postId, opts = {}) {
        if (busy) return { ok: false, reason: 'busy' };
        const p = state.posts.find(x => x.id === postId);
        if (!p) return { ok: false, reason: 'no-post' };
        const api = settings.api || {};
        if (!isApiConfigured(api)) return { ok: false, reason: 'no-api' };
        const acc = settings.userAccount || {};
        const info = host.chat.getCharacterInfo();
        const userName = host.chat.getUserName ? host.chat.getUserName() : '';
        const comments = Array.isArray(p.comments) ? p.comments : [];
        const ci = Number.isInteger(opts.commentIndex) ? opts.commentIndex : comments.length - 1;
        if (ci < 0 || !comments[ci]) return { ok: false, reason: 'no-comment' };
        const target = comments[ci];
        busy = true; notify();
        try {
            const appName = getForumName();
            const usedNames = new Set();
            for (const post of state.posts) {
                for (const c of (post.comments || [])) {
                    if (c.author) usedNames.add(c.author);
                    for (const r of (c.replies || [])) if (r.author) usedNames.add(r.author);
                }
            }
            const usedNamesText = Array.from(usedNames).slice(0, 20).join('、');
            const authorLower = String(p.author || '').trim().toLowerCase();
            const history = state.posts.filter(x => x.id !== p.id && String(x.author || '').trim().toLowerCase() === authorLower).slice(0, 3);
            const historyText = history.map(x => `- 《${x.title}》：${String(x.body || '').replace(/\s+/g, ' ').slice(0, 80)}`).join('\n');
            const sys = buildReplySystemPrompt(p.author, appName, info.description || '', acc, state.profile, usedNamesText, historyText);
            const lines = [];
            lines.push(`【帖子】${p.title}`);
            lines.push(p.body);
            lines.push('');
            lines.push('【评论区】');
            comments.forEach((c, i) => {
                lines.push(`${i + 1}. ${c.author}：${c.content}`);
                (c.replies || []).forEach(r => lines.push(`   ↳ ${r.author}${r.replyTo ? '（回复 ' + r.replyTo + '）' : ''}：${r.content}`));
            });
            lines.push('');
            lines.push(`【本次要接的楼】第 ${ci + 1} 条评论（${target.author}）${(target.replies || []).length ? ' 的回复区' : ''}：其中最后一条「${userName || '用户'}」的发言就是用户刚发的，请针对它回复。`);
            lines.push('所有生成的回复都会放在这条评论的回复区里，只输出 ```forum-reply 代码块，格式：{"replies":[{"author":"网名","content":"回复内容"}]}。');
            const messages = [{ role: 'system', content: sys }, { role: 'user', content: cleanInputText(lines.join('\n')) }];
            const maxTokens = Math.max(256, Number(api.maxTokens) || 4096);
            const timeoutMs = Math.max(15, Number(api.timeoutSec) || 180) * 1000;
            const reply = await callForumApi(host, api, messages, { maxTokens, timeoutMs });
            const objs = extractJsonBlocks(reply || '');
            const list = [];
            const collect = (arr) => {
                for (const r of (Array.isArray(arr) ? arr : [])) {
                    if (!r || typeof r !== 'object') continue;
                    if (r.content) list.push(r);
                    if (Array.isArray(r.replies)) collect(r.replies);
                }
            };
            for (const o of objs) {
                if (Array.isArray(o.replies)) collect(o.replies);
                else if (Array.isArray(o.comments)) for (const c of o.comments) { if (c && c.content) list.push(c); }
                else if (o.author && o.content) list.push(o);
            }
            target.replies = Array.isArray(target.replies) ? target.replies : [];
            const existing = new Set(target.replies.map(r => String(r.content || '').trim()));
            let added = 0;
            for (const r of list) {
                const content = String(r?.content || '').trim();
                const author = String(r?.author || '网友').trim() || '网友';
                if (!content || existing.has(content)) continue;
                if (isUserLike(author, userName, acc)) continue;
                existing.add(content);
                const item = { author, content };
                const rt = String(r?.replyTo || '').trim();
                if (rt) item.replyTo = rt;
                target.replies.push(item);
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
        const speakerName = String(latest?.name || '').trim();
        if (speakerName && isUserLike(speakerName, host.chat.getUserName ? host.chat.getUserName() : '', settings.userAccount || {})) {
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

    function buildMemoryText() {
        if (!settings.enabled) return '';
        const info = host.chat.getCharacterInfo ? host.chat.getCharacterInfo() : { name: '' };
        const prof = state.profile || {};
        const people = Array.isArray(prof.people) ? prof.people.filter(p => p && p.penName) : [];
        const norm = (s) => String(s || '').trim().toLowerCase();
        const allPosts = Array.isArray(state.posts) ? state.posts : [];
        const postsOf = (pen) => allPosts.filter(x => norm(x.author) === norm(pen));
        const mainName = norm(info.name);
        let mains = people.filter(p => norm(p.name) === mainName || p.isMain);
        if (!mains.length && people.length) mains = [people[0]];
        const lines = [];
        lines.push(`【匿名论坛「${getForumName()}」的记忆（你在论坛里的匿名身份；当用户问起论坛或你发的帖子时，可以知道这些内容。不要主动向不熟的人暴露论坛或网名，也不要写真实姓名）】`);
        const shown = new Set();
        for (const p of mains) {
            if (!p || !p.penName) continue;
            shown.add(norm(p.penName));
            const list = postsOf(p.penName);
            lines.push(`你的论坛网名：${p.penName}${p.handle ? '（' + p.handle + '）' : ''}；已发 ${list.length} 帖`);
            list.slice(0, 5).forEach((x, i) => {
                const excerpt = String(x.body || '').replace(/\s+/g, ' ').slice(0, 70);
                lines.push(`  ${i + 1}. 《${x.title}》：${excerpt}（评论 ${(x.comments || []).length} 条）`);
            });
            if (list.length > 5) lines.push(`  ……还有 ${list.length - 5} 条更早的帖子`);
        }
        const otherLines = [];
        for (const p of people) {
            if (shown.has(norm(p.penName))) continue;
            const list = postsOf(p.penName);
            if (!list.length) continue;
            otherLines.push(`  - ${p.name || p.alias || '?'}（网名「${p.penName}」）：${list.slice(0, 2).map(x => '《' + x.title + '》').join('、')}`);
        }
        if (otherLines.length) {
            lines.push('【本卡其他 NPC 的论坛网名与帖子（仅供你了解）】');
            lines.push(otherLines.slice(0, 6).join('\n'));
        }
        const acc = settings.userAccount || {};
        if (acc.nickname) lines.push(`用户在论坛的账号：${acc.nickname}${acc.handle ? '（' + acc.handle + '）' : ''}`);
        return cleanInputText(lines.join('\n')).slice(0, 1800);
    }

    function applyPromptInjection() {
        if (!host.prompt || typeof host.prompt.setInjection !== 'function') return;
        if (!settings.enabled) {
            host.prompt.setInjection('', 2);
            host.prompt.setInjection('', 2, PROMPT_MEMORY_ID);
            return;
        }
        if (settings.injectRules) host.prompt.setInjection(buildInlineRuleText(getForumName()), 2);
        else host.prompt.setInjection('', 2);
        try {
            host.prompt.setInjection(buildMemoryText(), 2, PROMPT_MEMORY_ID);
        } catch (e) {}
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
        getCardKey, isInitialized, resetForNewChat, clearCard, deletePost, addComment, addReply,
        addPost, importFromMessage, scanChat, initializeCard, generatePost, generateReplies, handleAssistantMessage,
        applyPromptInjection, subscribe, isBusy, testApi, fetchModels,
    };
}
