import { getContext } from 'sillytavern/script';
import { getData, saveData, hashStr, seededRand, escapeHtml, formatTime, getAppName } from './storage.js';
import { extractPosts, addPost } from './parser.js';

const $ = window.jQuery;
const toastr = window.toastr;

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

export function showFeed() {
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

export function showPost(id) {
    const p = getData().posts.find(x => x.id === id);
    if (!p) return showFeed();
    view = 'post'; currentPostId = id;
    $('#st-forum-back').show();
    $('#st-forum-content').html(renderDetail(p));
    $('#st-forum-content').scrollTop(0);
}

export function showPanel() { $('#st-forum-root').addClass('open'); }
export function hidePanel() { $('#st-forum-root').removeClass('open'); }

export function refresh() {
    if (view === 'post' && currentPostId) {
        const p = getData().posts.find(x => x.id === currentPostId);
        if (p) { $('#st-forum-content').html(renderDetail(p)); return; }
    }
    showFeed();
}

export function buildFloatBtn() {
    if ($('#st-forum-fab').length) return;
    $('body').append('<button id="st-forum-fab" title="论坛">🧵</button>');
    $('#st-forum-fab').on('click', () => { buildUI(); showFeed(); showPanel(); });
}

export function buildUI() {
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
    const ctx = getContext();
    const char = ctx.name2 || (ctx.characters && ctx.characterId != null ? ctx.characters[ctx.characterId]?.name : '角色') || '角色';
    const appName = getAppName();
    const inst = `【让 ${char} 发布论坛帖子】请完全以「${char}」的身份和口吻，在「${appName}」发布一条新帖子。\n` +
        `只输出一个 Markdown 代码块，语言标签为 forum，内部是合法 JSON，字段：\n` +
        `author（贴主昵称）、handle（带@的ID）、title（标题，简洁）、body（正文2-4段，用\\n\\n分隔，具体细致，隐藏真实身份信息）、` +
        `media（媒体描述数组，可空数组）、comments（评论数组，至少3条，每条含 author、content、replies数组）。\n` +
        `不要输出代码块以外的任何解释。`;

    const gqp = window.generateQuietPrompt;
    if (typeof gqp === 'function') {
        toastr?.info?.('📱 正在生成帖子…');
        try {
            const reply = await gqp(inst, true, true, '', false);
            const posts = extractPosts(reply || '');
            if (posts.length) {
                posts.forEach(addPost);
                showFeed();
                toastr?.success?.('📱 新帖子已发布到论坛');
            } else {
                toastr?.warning?.('没能解析出帖子，请让角色手动输出 ```forum 代码块。');
            }
        } catch (e) {
            toastr?.error?.('生成失败：' + e.message);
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
