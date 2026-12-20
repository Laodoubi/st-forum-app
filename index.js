// NPC 论坛 · Forum App —— 纯原生 DOM 版本（不依赖 jQuery / toastr）
const PREFIX = 'st_forum_';

function dbg(msg) {
    try {
        if (!document.body) { setTim// NPC 论坛 · Forum App —— 纯原生 DOM 版本（不依赖 jQuery / toastr）
const PREFIX = 'st_forum_';

function getCtx() {
    try { return globalThis.SillyTavern?.getContext?.() || null; } catch (e) { return null; }
}
function getAppName() {
    return localStorage.getItem(PREFIX + 'appname') || '妈妈论坛';
}
function getChatId() {
    const ctx = getCtx();
    return (ctx && ctx.chatId) || 'default';
}
function getData() {
    try { return JSON.parse(localStorage.getItem(PREFIX + getChatId())) || { posts: [] }; }
    catch (e) { return { posts: [] }; }
}
function saveData(d) {
    try { localStorage.setItem(PREFIX + getChatId(), JSON.stringify(d)); } catch (e) {}
}
function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
function seededRand(seed) {
    let t = seed + 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatTime(ts) {
    const diff = Date.now() - ts, m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d < 30) return d + ' 天前';
    return new Date(ts).toLocaleDateString();
}
function toast(msg, type) {
    const t = window.toastr;
    if (t && typeof t[type || 'info'] === 'function') t[type || 'info'](msg);
}

function tryParseJson(s) {
    try { return JSON.parse(s); } catch (e) {}
    const t = String(s)
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(t); } catch (e) {}
    const start = t.indexOf('{');
    if (start >= 0) {
        let depth = 0, inStr = false, esc = false;
        for (let i = start; i < t.length; i++) {
            const ch = t[i];
            if (inStr) {
                if (esc) esc = false;
                else if (ch === '\\') esc = true;
                else if (ch === '"') inStr = false;
            } else if (ch === '"') inStr = true;
            else if (ch === '{') depth++;
            else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    try { return JSON.parse(t.slice(start, i + 1)); } catch (e) {}
                    break;
                }
            }
        }
    }
    return null;
}

function extractPosts(text) {
    const out = [];
    if (!text) return out;
    const fenceRe = /```[^\n]*\n?([\s\S]*?)```/g;
    let m;
    while ((m = fenceRe.exec(text)) !== null) {
        const body = m[1];
        if (!body.includes('"author"')) continue;
        const obj = tryParseJson(body.trim());
        if (obj && (obj.title || obj.body)) out.push(obj);
    }
    if (!out.length) {
        const raw = text.match(/\{[\s\S]*\}/);
        if (raw && raw[0].includes('"author"')) {
            const obj = tryParseJson(raw[0]);
            if (obj && (obj.title || obj.body)) out.push(obj);
        }
    }
    return out;
}
function postSig(p) {
    return hashStr([p.author || '', p.title || '', p.body || ''].join('|'));
}
function addPost(data) {
    const d = getData();
    const sig = postSig(data);
    if (d.posts.some(p => (p.sig || postSig(p)) === sig)) return null;
    const post = {
        id: Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        author: data.author || '匿名',
        handle: data.handle || '@anon',
        title: data.title || '',
        body: data.body || '',
        media: Array.isArray(data.media) ? data.media : [],
        comments: Array.isArray(data.comments) ? data.comments : [],
        likes: data.likes,
        forwards: data.forwards,
        time: Date.now(),
        sig,
    };
    d.posts.unshift(post);
    saveData(d);
    return post;
}

let els = null;
let view = 'feed';
let currentPostId = null;

function statLikes(p) { return p.likes != null ? p.likes : Math.floor(seededRand(hashStr(p.id + 'like')) * 500 + 20); }
function statForwards(p) { return p.forwards != null ? p.forwards : Math.floor(seededRand(hashStr(p.id + 'fwd')) * 30); }

function renderCard(p) {
    const preview = escapeHtml(p.body).replace(/\n/g, '<br>');
    return `
    <div class="st-forum-card" data-id="${p.id}">
      <div class="st-forum-card-head">
        <span class="st-forum-avatar">${escapeHtml(p.author.slice(0, 1))}</span>
        <div class="st-forum-card-who">
          <div class="st-forum-card-name">${escapeHtml(p.author)} <span class="st-forum-card-handle">${escapeHtml(p.handle)}</span></div>
          <div class="st-forum-card-time">${formatTime(p.time)}</div>
        </div>
      </div>
      <div class="st-forum-card-title">${escapeHtml(p.title)}</div>
      <div class="st-forum-card-body">${preview}</div>
      ${p.media && p.media.length ? `<div class="st-forum-card-media">🖼 ${p.media.length} 张媒体</div>` : ''}
      <div class="st-forum-card-stats">💬 ${p.comments.length}　↻ ${statForwards(p)}　❤ ${statLikes(p)}</div>
    </div>`;
}
function renderComment(c) {
    const replies = (c.replies || []).map(r =>
        `<div class="st-forum-reply"><span class="st-forum-reply-name">${escapeHtml(r.author)}</span>：${escapeHtml(r.content)}</div>`
    ).join('');
    return `<div class="st-forum-comment"><span class="st-forum-comment-name">${escapeHtml(c.author)}</span>：${escapeHtml(c.content)}${replies}</div>`;
}
function renderDetail(p) {
    const media = (p.media || []).map(m => `<div class="st-forum-media">╒═════\n${escapeHtml(m)}\n╘═════</div>`).join('');
    const comments = (p.comments || []).map(renderComment).join('');
    return `
    <div class="st-forum-post">
      <div class="st-forum-card-head">
        <span class="st-forum-avatar">${escapeHtml(p.author.slice(0, 1))}</span>
        <div class="st-forum-card-who">
          <div class="st-forum-card-name">${escapeHtml(p.author)} <span class="st-forum-card-handle">${escapeHtml(p.handle)}</span></div>
          <div class="st-forum-card-time">${formatTime(p.time)}</div>
        </div>
      </div>
      <div class="st-forum-post-title">${escapeHtml(p.title)}</div>
      <div class="st-forum-post-body">${escapeHtml(p.body).replace(/\n/g, '<br>')}</div>
      ${media}
      <div class="st-forum-card-stats">💬 ${p.comments.length} 评论　↻ ${statForwards(p)} 转发　❤ ${statLikes(p)} 点赞</div>
      <div class="st-forum-comments-title">评论（${p.comments.length}）</div>
      ${comments || '<div class="st-forum-empty">暂无评论</div>'}
    </div>`;
}

function ensureUI() {
    if (els) return els;
    const root = document.createElement('div');
    root.id = 'st-forum-root';
    root.innerHTML = `
  <div class="st-forum-app">
    <header class="st-forum-header">
      <button id="st-forum-back" style="display:none">‹</button>
      <div class="st-forum-title">${escapeHtml(getAppName())}</div>
      <button id="st-forum-close">×</button>
    </header>
    <div id="st-forum-content"></div>
    <footer class="st-forum-footer">
      <button id="st-forum-post-btn">＋ 让 NPC 发帖</button>
      <button id="st-forum-clear-btn">清空</button>
    </footer>
  </div>`;
    document.body.appendChild(root);
    els = {
        root,
        content: root.querySelector('#st-forum-content'),
        back: root.querySelector('#st-forum-back'),
    };
    root.querySelector('#st-forum-close').addEventListener('click', () => root.classList.remove('open'));
    els.back.addEventListener('click', showFeed);
    root.querySelector('#st-forum-clear-btn').addEventListener('click', () => {
        if (confirm('清空本聊天下的所有帖子？')) { saveData({ posts: [] }); showFeed(); }
    });
    root.querySelector('#st-forum-post-btn').addEventListener('click', requestPost);
    els.content.addEventListener('click', (e) => {
        const card = e.target.closest('.st-forum-card');
        if (card) showPost(card.getAttribute('data-id'));
    });
    return els;
}

function showFeed() {
    ensureUI();
    view = 'feed'; currentPostId = null;
    els.back.style.display = 'none';
    const d = getData();
    if (!d.posts.length) {
        els.content.innerHTML = '<div class="st-forum-empty">还没有帖子。<br>点下方「让 NPC 发帖」，或让角色输出 ```forum … ``` 代码块即可。</div>';
        return;
    }
    els.content.innerHTML = d.posts.map(renderCard).join('');
}

function showPost(id) {
    ensureUI();
    const p = getData().posts.find(x => x.id === id);
    if (!p) return showFeed();
    view = 'post'; currentPostId = id;
    els.back.style.display = '';
    els.content.innerHTML = renderDetail(p);
    els.content.scrollTop = 0;
}

function refresh() {
    if (!els) return;
    if (view === 'post' && currentPostId) {
        const p = getData().posts.find(x => x.id === currentPostId);
        if (p) { els.content.innerHTML = renderDetail(p); return; }
    }
    showFeed();
}

function buildFloatBtn() {
    if (document.getElementById('st-forum-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'st-forum-fab';
    btn.title = '论坛';
    btn.textContent = '🧵';
    btn.style.cssText = 'position:fixed;right:16px;top:150px;z-index:2147483647;width:52px;height:52px;border-radius:50%;border:none;padding:0;display:flex;align-items:center;justify-content:center;line-height:1;background:linear-gradient(135deg,#ff5f8f,#7b3ff2);color:#fff;font-size:24px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35);';
    btn.addEventListener('click', () => { ensureUI(); showFeed(); els.root.classList.add('open'); });
    document.body.appendChild(btn);
}

async function requestPost() {
    const ctx = getCtx();
    const char = (ctx && (ctx.name2 || (ctx.characters && ctx.characterId != null ? ctx.characters[ctx.characterId]?.name : null))) || '角色';
    const appName = getAppName();
    const inst = `【让 ${char} 发布论坛帖子】请完全以「${char}」的身份和口吻，在「${appName}」发布一条新帖子。\n` +
        `只输出一个 Markdown 代码块，语言标签为 forum，内部是合法 JSON，字段：\n` +
        `author（贴主昵称，**必须严格填写为「${char}」**）、handle（带@的ID）、title（标题，简洁）、body（正文2-4段，用\\n\\n分隔，具体细致，隐藏真实身份信息）、` +
        `media（媒体描述数组，可空数组）、comments（评论数组，至少3条，每条含 author、content、replies数组）。\n` +
        `不要输出代码块以外的任何解释。`;

    const gqp = ctx && ctx.generateQuietPrompt;
    if (typeof gqp === 'function') {
        toast('📱 正在生成帖子…', 'info');
        try {
            const reply = await gqp({ quietPrompt: inst });
            const posts = extractPosts(reply || '');
            if (posts.length) {
                posts.forEach(p => {
                    if (p.author !== char) p.author = char;
                    addPost(p);
                });
                if (els) showFeed();
                toast('📱 新帖子已发布到论坛', 'success');
            } else {
                toast('没能解析出帖子，请让角色手动输出 ```forum 代码块。', 'warning');
            }
        } catch (e) {
            console.error('[ForumApp] 生成失败', e);
            toast('生成失败：' + (e?.message || e), 'error');
        }
        return;
    }
    const ta = document.getElementById('send_textarea');
    if (ta) {
        ta.value = inst;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(() => document.getElementById('send_but')?.click(), 50);
    } else {
        toast('未找到输入框。', 'error');
    }
}

const processedSignatures = new WeakMap();
function addPostsFromMessage(msg, idx) {
    const sig = `${idx}|${msg.swipe_id ?? 0}|${hashStr(String(msg.mes || ''))}`;
    if (processedSignatures.get(msg) === sig) return;
    const posts = extractPosts(msg.mes || '');
    if (!posts.length) return;
    processedSignatures.set(msg, sig);
    let added = 0;
    posts.forEach(p => {
        if (msg.name) p.author = msg.name;
        if (addPost(p)) added++;
    });
    if (added && els) refresh();
    toast('📱 新帖子已发布到论坛', 'info');
}

function scanChat() {
    const ctx = getCtx();
    if (!ctx || !Array.isArray(ctx.chat)) return 0;
    let added = 0;
    ctx.chat.forEach((msg) => {
        if (!msg || msg.is_user) return;
        const posts = extractPosts(msg.mes || '');
        if (!posts.length) return;
        posts.forEach(p => {
            if (msg.name) p.author = msg.name;
            if (addPost(p)) added++;
        });
    });
    if (added && els) refresh();
    return added;
}
function cleanupRendered(idx) {
    let msg = document.querySelector(`#chat .mes[mesid="${idx}"]`);
    if (!msg) {
        const all = document.querySelectorAll('#chat .mes');
        msg = all[all.length - 1];
    }
    if (!msg) return;
    msg.querySelectorAll('pre').forEach((pre) => {
        const t = (pre.querySelector('code')?.textContent || pre.textContent || '');
        if (t.includes('"author"') && t.includes('"body"')) {
            const d = document.createElement('div');
            d.className = 'st-forum-sync';
            d.textContent = '📱 已同步发布到「' + getAppName() + '」论坛';
            pre.replaceWith(d);
        }
    });
}
function resolveIdx(messageId, ctx) {
    const chat = ctx && ctx.chat;
    if (!chat || !chat.length) return -1;
    if (typeof messageId === 'number' && chat[messageId]) return messageId;
    return chat.length - 1;
}
function onMessageReceived(messageId) {
    const ctx = getCtx(); if (!ctx) return;
    const idx = resolveIdx(messageId, ctx); if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
}
function onCharacterRendered(messageId) {
    const ctx = getCtx(); if (!ctx) return;
    const idx = resolveIdx(messageId, ctx); if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
    cleanupRendered(idx);
}

let started = false;
function init() {
    if (started) return;
    const ctx = getCtx();
    if (!ctx || !ctx.eventSource) { setTimeout(init, 400); return; }
    started = true;
    try {
        buildFloatBtn();
    } catch (e) {
        console.error('[ForumApp] build button failed', e);
        return;
    }
    const types = ctx.event_types || ctx.eventTypes || {};
    const evRecv = types.MESSAGE_RECEIVED || 'message_received';
    const evRend = types.CHARACTER_MESSAGE_RENDERED || 'character_message_rendered';
    ctx.eventSource.on(evRecv, onMessageReceived);
    ctx.eventSource.on(evRend, onCharacterRendered);
    const evChat = types.CHAT_CHANGED || 'chat_id_changed';
    ctx.eventSource.on(evChat, () => { scanChat(); if (els) refresh(); });
    scanChat();
    console.log('[ForumApp] ready');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
eout(() => dbg(msg), 200); return; }
        let el = document.getElementById('st-forum-debug');
        if (!el) {
            el = document.createElement('div');
            el.id = 'st-forum-debug';
            el.style.cssText = 'position:fixed;left:8px;top:70px;z-index:2147483647;background:#0a7a3a;color:#fff;padding:6px 10px;font:12px/1.4 monospace;border-radius:6px;max-width:80vw;white-space:pre-wrap;';
            document.body.appendChild(el);
        }
        el.textContent = '[ForumApp] ' + msg;
    } catch (e) {}
}

function getCtx() {
    try { return globalThis.SillyTavern?.getContext?.() || null; } catch (e) { return null; }
}
function getAppName() {
    return localStorage.getItem(PREFIX + 'appname') || '妈妈论坛';
}
function getChatId() {
    const ctx = getCtx();
    return (ctx && ctx.chatId) || 'default';
}
function getData() {
    try { return JSON.parse(localStorage.getItem(PREFIX + getChatId())) || { posts: [] }; }
    catch (e) { return { posts: [] }; }
}
function saveData(d) {
    try { localStorage.setItem(PREFIX + getChatId(), JSON.stringify(d)); } catch (e) {}
}
function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
function seededRand(seed) {
    let t = seed + 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatTime(ts) {
    const diff = Date.now() - ts, m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d < 30) return d + ' 天前';
    return new Date(ts).toLocaleDateString();
}
function toast(msg, type) {
    const t = window.toastr;
    if (t && typeof t[type || 'info'] === 'function') t[type || 'info'](msg);
}

function extractPosts(text) {
    const out = [];
    const re = /```forum\s*([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
        try { out.push(JSON.parse(m[1].trim())); } catch (e) {}
    }
    return out;
}
function addPost(data) {
    const d = getData();
    const post = {
        id: Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        author: data.author || '匿名',
        handle: data.handle || '@anon',
        title: data.title || '',
        body: data.body || '',
        media: Array.isArray(data.media) ? data.media : [],
        comments: Array.isArray(data.comments) ? data.comments : [],
        likes: data.likes,
        forwards: data.forwards,
        time: Date.now(),
    };
    d.posts.unshift(post);
    saveData(d);
    return post;
}

let els = null;
let view = 'feed';
let currentPostId = null;

function statLikes(p) { return p.likes != null ? p.likes : Math.floor(seededRand(hashStr(p.id + 'like')) * 500 + 20); }
function statForwards(p) { return p.forwards != null ? p.forwards : Math.floor(seededRand(hashStr(p.id + 'fwd')) * 30); }

function renderCard(p) {
    const preview = escapeHtml(p.body).replace(/\n/g, '<br>');
    return `
    <div class="st-forum-card" data-id="${p.id}">
      <div class="st-forum-card-head">
        <span class="st-forum-avatar">${escapeHtml(p.author.slice(0, 1))}</span>
        <div class="st-forum-card-who">
          <div class="st-forum-card-name">${escapeHtml(p.author)} <span class="st-forum-card-handle">${escapeHtml(p.handle)}</span></div>
          <div class="st-forum-card-time">${formatTime(p.time)}</div>
        </div>
      </div>
      <div class="st-forum-card-title">${escapeHtml(p.title)}</div>
      <div class="st-forum-card-body">${preview}</div>
      ${p.media && p.media.length ? `<div class="st-forum-card-media">🖼 ${p.media.length} 张媒体</div>` : ''}
      <div class="st-forum-card-stats">💬 ${p.comments.length}　↻ ${statForwards(p)}　❤ ${statLikes(p)}</div>
    </div>`;
}
function renderComment(c) {
    const replies = (c.replies || []).map(r =>
        `<div class="st-forum-reply"><span class="st-forum-reply-name">${escapeHtml(r.author)}</span>：${escapeHtml(r.content)}</div>`
    ).join('');
    return `<div class="st-forum-comment"><span class="st-forum-comment-name">${escapeHtml(c.author)}</span>：${escapeHtml(c.content)}${replies}</div>`;
}
function renderDetail(p) {
    const media = (p.media || []).map(m => `<div class="st-forum-media">╒═════\n${escapeHtml(m)}\n╘═════</div>`).join('');
    const comments = (p.comments || []).map(renderComment).join('');
    return `
    <div class="st-forum-post">
      <div class="st-forum-card-head">
        <span class="st-forum-avatar">${escapeHtml(p.author.slice(0, 1))}</span>
        <div class="st-forum-card-who">
          <div class="st-forum-card-name">${escapeHtml(p.author)} <span class="st-forum-card-handle">${escapeHtml(p.handle)}</span></div>
          <div class="st-forum-card-time">${formatTime(p.time)}</div>
        </div>
      </div>
      <div class="st-forum-post-title">${escapeHtml(p.title)}</div>
      <div class="st-forum-post-body">${escapeHtml(p.body).replace(/\n/g, '<br>')}</div>
      ${media}
      <div class="st-forum-card-stats">💬 ${p.comments.length} 评论　↻ ${statForwards(p)} 转发　❤ ${statLikes(p)} 点赞</div>
      <div class="st-forum-comments-title">评论（${p.comments.length}）</div>
      ${comments || '<div class="st-forum-empty">暂无评论</div>'}
    </div>`;
}

function ensureUI() {
    if (els) return els;
    const root = document.createElement('div');
    root.id = 'st-forum-root';
    root.innerHTML = `
  <div class="st-forum-app">
    <header class="st-forum-header">
      <button id="st-forum-back" style="display:none">‹</button>
      <div class="st-forum-title">${escapeHtml(getAppName())}</div>
      <button id="st-forum-close">×</button>
    </header>
    <div id="st-forum-content"></div>
    <footer class="st-forum-footer">
      <button id="st-forum-post-btn">＋ 让 NPC 发帖</button>
      <button id="st-forum-clear-btn">清空</button>
    </footer>
  </div>`;
    document.body.appendChild(root);
    els = {
        root,
        content: root.querySelector('#st-forum-content'),
        back: root.querySelector('#st-forum-back'),
    };
    root.querySelector('#st-forum-close').addEventListener('click', () => root.classList.remove('open'));
    els.back.addEventListener('click', showFeed);
    root.querySelector('#st-forum-clear-btn').addEventListener('click', () => {
        if (confirm('清空本聊天下的所有帖子？')) { saveData({ posts: [] }); showFeed(); }
    });
    root.querySelector('#st-forum-post-btn').addEventListener('click', requestPost);
    els.content.addEventListener('click', (e) => {
        const card = e.target.closest('.st-forum-card');
        if (card) showPost(card.getAttribute('data-id'));
    });
    return els;
}

function showFeed() {
    ensureUI();
    view = 'feed'; currentPostId = null;
    els.back.style.display = 'none';
    const d = getData();
    if (!d.posts.length) {
        els.content.innerHTML = '<div class="st-forum-empty">还没有帖子。<br>点下方「让 NPC 发帖」，或让角色输出 ```forum … ``` 代码块即可。</div>';
        return;
    }
    els.content.innerHTML = d.posts.map(renderCard).join('');
}

function showPost(id) {
    ensureUI();
    const p = getData().posts.find(x => x.id === id);
    if (!p) return showFeed();
    view = 'post'; currentPostId = id;
    els.back.style.display = '';
    els.content.innerHTML = renderDetail(p);
    els.content.scrollTop = 0;
}

function refresh() {
    if (!els) return;
    if (view === 'post' && currentPostId) {
        const p = getData().posts.find(x => x.id === currentPostId);
        if (p) { els.content.innerHTML = renderDetail(p); return; }
    }
    showFeed();
}

function buildFloatBtn() {
    if (document.getElementById('st-forum-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'st-forum-fab';
    btn.title = '论坛';
    btn.textContent = '🧵';
    btn.style.cssText = 'position:fixed;right:16px;top:150px;z-index:2147483647;width:52px;height:52px;border-radius:50%;border:none;padding:0;display:flex;align-items:center;justify-content:center;line-height:1;background:linear-gradient(135deg,#ff5f8f,#7b3ff2);color:#fff;font-size:24px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35);';
    btn.addEventListener('click', () => { ensureUI(); showFeed(); els.root.classList.add('open'); });
    document.body.appendChild(btn);
    dbg('按钮已创建 ' + (document.getElementById('st-forum-fab') ? 'ok' : 'missing'));
}

async function requestPost() {
    const ctx = getCtx();
    const char = (ctx && (ctx.name2 || (ctx.characters && ctx.characterId != null ? ctx.characters[ctx.characterId]?.name : null))) || '角色';
    const appName = getAppName();
    const inst = `【让 ${char} 发布论坛帖子】请完全以「${char}」的身份和口吻，在「${appName}」发布一条新帖子。\n` +
        `只输出一个 Markdown 代码块，语言标签为 forum，内部是合法 JSON，字段：\n` +
        `author（贴主昵称）、handle（带@的ID）、title（标题，简洁）、body（正文2-4段，用\\n\\n分隔，具体细致，隐藏真实身份信息）、` +
        `media（媒体描述数组，可空数组）、comments（评论数组，至少3条，每条含 author、content、replies数组）。\n` +
        `不要输出代码块以外的任何解释。`;

    const gqp = ctx && ctx.generateQuietPrompt;
    if (typeof gqp === 'function') {
        toast('📱 正在生成帖子…', 'info');
        try {
            const reply = await gqp({ quietPrompt: inst });
            const posts = extractPosts(reply || '');
            if (posts.length) {
                posts.forEach(addPost);
                if (els) showFeed();
                toast('📱 新帖子已发布到论坛', 'success');
            } else {
                toast('没能解析出帖子，请让角色手动输出 ```forum 代码块。', 'warning');
            }
        } catch (e) {
            console.error('[ForumApp] 生成失败', e);
            toast('生成失败：' + (e?.message || e), 'error');
        }
        return;
    }
    const ta = document.getElementById('send_textarea');
    if (ta) {
        ta.value = inst;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(() => document.getElementById('send_but')?.click(), 50);
    } else {
        toast('未找到输入框。', 'error');
    }
}

const processedSignatures = new WeakMap();
function addPostsFromMessage(msg, idx) {
    const sig = `${idx}|${msg.swipe_id ?? 0}|${hashStr(String(msg.mes || ''))}`;
    if (processedSignatures.get(msg) === sig) return;
    const posts = extractPosts(msg.mes || '');
    if (!posts.length) return;
    processedSignatures.set(msg, sig);
    posts.forEach(addPost);
    if (els) refresh();
    toast('📱 新帖子已发布到论坛', 'info');
}
function cleanupRendered(idx) {
    let msg = document.querySelector(`#chat .mes[mesid="${idx}"]`);
    if (!msg) {
        const all = document.querySelectorAll('#chat .mes');
        msg = all[all.length - 1];
    }
    if (!msg) return;
    msg.querySelectorAll('pre').forEach((pre) => {
        const t = (pre.querySelector('code')?.textContent || pre.textContent || '');
        if (t.includes('"author"') && t.includes('"body"')) {
            const d = document.createElement('div');
            d.className = 'st-forum-sync';
            d.textContent = '📱 已同步发布到「' + getAppName() + '」论坛';
            pre.replaceWith(d);
        }
    });
}
function resolveIdx(messageId, ctx) {
    const chat = ctx && ctx.chat;
    if (!chat || !chat.length) return -1;
    if (typeof messageId === 'number' && chat[messageId]) return messageId;
    return chat.length - 1;
}
function onMessageReceived(messageId) {
    const ctx = getCtx(); if (!ctx) return;
    const idx = resolveIdx(messageId, ctx); if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
}
function onCharacterRendered(messageId) {
    const ctx = getCtx(); if (!ctx) return;
    const idx = resolveIdx(messageId, ctx); if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
    cleanupRendered(idx);
}

let started = false;
function init() {
    if (started) return;
    const ctx = getCtx();
    dbg('init ctx=' + !!ctx + ' eventSource=' + !!(ctx && ctx.eventSource));
    if (!ctx || !ctx.eventSource) { setTimeout(init, 400); return; }
    started = true;
    try {
        buildFloatBtn();
    } catch (e) {
        dbg('buildFloatBtn 失败: ' + (e && e.message || e));
        console.error('[ForumApp] build button failed', e);
        return;
    }
    const types = ctx.event_types || ctx.eventTypes || {};
    const evRecv = types.MESSAGE_RECEIVED || 'message_received';
    const evRend = types.CHARACTER_MESSAGE_RENDERED || 'character_message_rendered';
    ctx.eventSource.on(evRecv, onMessageReceived);
    ctx.eventSource.on(evRend, onCharacterRendered);
    dbg('ready 按钮=' + (document.getElementById('st-forum-fab') ? '在' : '不在'));
    console.log('[ForumApp] ready');
}

dbg('script loaded');
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
