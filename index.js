// NPC 论坛 · Forum App
// 自包含入口：只依赖 SillyTavern.getContext()、jQuery、toastr（兼容 ST 1.12+ / 1.13.x）

const $ = window.jQuery;
const toastr = window.toastr;
const PREFIX = 'st_forum_';

// —— 调试横幅：脚本没正常启动时能在屏幕上看到原因 ——
function dbg(msg, err) {
    try {
        if (!document.body) { setTimeout(() => dbg(msg, err), 200); return; }
        let el = document.getElementById('st-forum-debug');
        if (!el) {
            el = document.createElement('div');
            el.id = 'st-forum-debug';
            el.style.cssText = 'position:fixed;left:8px;top:70px;z-index:2147483647;background:#b00020;color:#fff;padding:6px 10px;font:12px/1.4 monospace;border-radius:6px;max-width:80vw;white-space:pre-wrap;word-break:break-all;';
            document.body.appendChild(el);
        }
        el.textContent = '[ForumApp] ' + msg + (err ? (' | ' + (err.stack || err.message || err)) : '');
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

function showFeed() {
    view = 'feed'; currentPostId = null;
    $('#st-forum-back').hide();
    const d = getData(), c = $('#st-forum-content');
    if (!d.posts.length) {
        c.html('<div class="st-forum-empty">还没有帖子。<br>点下方「让 NPC 发帖」，或让角色输出 ```forum … ``` 代码块即可。</div>');
        return;
    }
    c.html(d.posts.map(renderCard).join(''));
    c.find('.st-forum-card').on('click', function () { showPost($(this).data('id')); });
}

function showPost(id) {
    const p = getData().posts.find(x => x.id === id);
    if (!p) return showFeed();
    view = 'post'; currentPostId = id;
    $('#st-forum-back').show();
    $('#st-forum-content').html(renderDetail(p));
    $('#st-forum-content').scrollTop(0);
}

function showPanel() { $('#st-forum-root').addClass('open'); }
function hidePanel() { $('#st-forum-root').removeClass('open'); }

function refresh() {
    if (view === 'post' && currentPostId) {
        const p = getData().posts.find(x => x.id === currentPostId);
        if (p) { $('#st-forum-content').html(renderDetail(p)); return; }
    }
    if ($('#st-forum-root').length) showFeed();
}

function buildFloatBtn() {
    if ($('#st-forum-fab').length) return;
    $('body').append('<button id="st-forum-fab" title="论坛">🧵</button>');
    $('#st-forum-fab').on('click', () => { buildUI(); showFeed(); showPanel(); });
}

function buildUI() {
    if ($('#st-forum-root').length) return;
    const appName = getAppName();
    $('body').append(`
<div id="st-forum-root">
  <div class="st-forum-app">
    <header class="st-forum-header">
      <button id="st-forum-back" style="display:none">‹</button>
      <div class="st-forum-title">${escapeHtml(appName)}</div>
      <button id="st-forum-close">×</button>
    </header>
    <div id="st-forum-content"></div>
    <footer class="st-forum-footer">
      <button id="st-forum-post-btn">＋ 让 NPC 发帖</button>
      <button id="st-forum-clear-btn">清空</button>
    </footer>
  </div>
</div>`);

    $('#st-forum-close').on('click', hidePanel);
    $('#st-forum-back').on('click', showFeed);
    $('#st-forum-clear-btn').on('click', () => {
        if (confirm('清空本聊天下的所有帖子？')) { saveData({ posts: [] }); showFeed(); }
    });
    $('#st-forum-post-btn').on('click', requestPost);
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
        toastr?.info?.('📱 正在生成帖子…');
        try {
            const reply = await gqp({ quietPrompt: inst });
            const posts = extractPosts(reply || '');
            if (posts.length) {
                posts.forEach(addPost);
                if ($('#st-forum-root').length) showFeed();
                toastr?.success?.('📱 新帖子已发布到论坛');
            } else {
                toastr?.warning?.('没能解析出帖子，请让角色手动输出 ```forum 代码块。');
            }
        } catch (e) {
            toastr?.error?.('生成失败：' + (e?.message || e));
        }
        return;
    }

    const ta = $('#send_textarea');
    if (ta.length) {
        ta.val(inst).trigger('input');
        setTimeout(() => $('#send_but').trigger('click'), 50);
    } else {
        toastr?.error?.('未找到输入框。');
    }
}

// ---- 抓取消息里的 ```forum 块 ----
const processedSignatures = new WeakMap();

function addPostsFromMessage(msg, idx) {
    const sig = `${idx}|${msg.swipe_id ?? 0}|${hashStr(String(msg.mes || ''))}`;
    if (processedSignatures.get(msg) === sig) return false;
    const posts = extractPosts(msg.mes || '');
    if (!posts.length) return false;
    processedSignatures.set(msg, sig);
    posts.forEach(addPost);
    if ($('#st-forum-root').length) refresh();
    toastr?.info?.('📱 新帖子已发布到论坛');
    return true;
}

function cleanupRendered(idx) {
    const $msg = $(`#chat .mes[mesid="${idx}"]`);
    const $root = $msg.length ? $msg : $('#chat .mes').last();
    $root.find('pre').each(function () {
        const t = ($(this).find('code').text() || $(this).text() || '');
        if (t.includes('"author"') && t.includes('"body"')) {
            $(this).replaceWith('<div class="st-forum-sync">📱 已同步发布到「' + escapeHtml(getAppName()) + '」论坛</div>');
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
    const idx = resolveIdx(messageId, ctx);
    if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
}

function onCharacterRendered(messageId) {
    const ctx = getCtx(); if (!ctx) return;
    const idx = resolveIdx(messageId, ctx);
    if (idx < 0) return;
    const msg = ctx.chat[idx];
    if (!msg || msg.is_user) return;
    addPostsFromMessage(msg, idx);
    cleanupRendered(idx);
}

let started = false;
let stModule = null;

async function getEventSource(ctx) {
    if (ctx && ctx.eventSource) return ctx.eventSource;
    for (const p of ['../../../../script.js', '../../../script.js', '../../script.js']) {
        try {
            const m = await import(p);
            if (m && m.eventSource) { stModule = m; return m.eventSource; }
        } catch (e) {}
    }
    return null;
}

async function init() {
    if (started) return;
    const ctx = getCtx();
    const ev = await getEventSource(ctx);
    if (!ev) {
        dbg('等待 SillyTavern… ctx=' + !!ctx + ' eventSource=' + !!ev);
        setTimeout(init, 400);
        return;
    }
    started = true;
    try { buildFloatBtn(); dbg('按钮已创建'); } catch (e) { dbg('buildFloatBtn 失败', e); console.error('[ForumApp] build button failed', e); }
    const types = (stModule && stModule.event_types) || (ctx && ctx.event_types) || {};
    const EV_RECV = types.MESSAGE_RECEIVED || 'message_received';
    const EV_REND = types.CHARACTER_MESSAGE_RENDERED || 'character_message_rendered';
    ev.on(EV_RECV, onMessageReceived);
    ev.on(EV_REND, onCharacterRendered);
    dbg('ready (eventSource=' + (ctx && ctx.eventSource ? 'ctx' : 'import') + ')');
    setTimeout(() => { const el = document.getElementById('st-forum-debug'); if (el) el.remove(); }, 8000);
    console.log('[ForumApp] ready');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
