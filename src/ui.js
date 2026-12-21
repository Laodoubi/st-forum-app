import { DEFAULT_APP_NAME, PLUGIN_NAME } from './constants.js';
import { escapeHtml, formatTime, hashStr, seededRand } from './parser.js';

const POS_KEY = 'npc_forum_orb_pos';

export function mountUi(host, engine) {
    let root = null, orb = null, overlay = null, bodyEl = null, footerEl = null, titleEl = null, backBtn = null;
    let view = 'feed';
    let currentPostId = null;
    let replyTarget = null;
    let showAllComments = false;
    const expandedReplies = new Set();
    let lastViewKey = '';
    let isOpen = false;
    let apiModels = [];

    function statLikes(p) { return p.likes != null ? p.likes : Math.floor(seededRand(hashStr(String(p.id) + 'like')) * 500 + 20); }
    function statForwards(p) { return p.forwards != null ? p.forwards : Math.floor(seededRand(hashStr(String(p.id) + 'fwd')) * 30); }

    function renderBody(text) {
        let html = escapeHtml(String(text || ''));
        const mediaHolders = [];
        html = html.replace(/【(图片|视频|语音)：([^】\n]{0,300})】/g, (m, kind, desc) => {
            mediaHolders.push(`<span class="nf-media-inline">${kind === '图片' ? '🖼' : kind === '视频' ? '🎬' : '🎧'} ${kind}：${desc}</span>`);
            return `\u0001M${mediaHolders.length - 1}\u0001`;
        });
        html = html.replace(/@([A-Za-z0-9_\-\u4e00-\u9fa5·]{1,24})/g, '<span class="nf-mention">@$1</span>');
        html = html.replace(/\n/g, '<br>');
        html = html.replace(/\u0001M(\d+)\u0001/g, (m, i) => mediaHolders[Number(i)] || '');
        return html;
    }

    function renderCard(p) {
        const preview = renderBody(p.body);
        return `<div class="nf-card" data-post-id="${escapeHtml(p.id)}">
          <div class="nf-head">
            <span class="nf-avatar">${escapeHtml(String(p.author || '?').slice(0, 1))}</span>
            <div class="nf-who">
              <div class="nf-name">${escapeHtml(p.author)} <span class="nf-handle">${escapeHtml(p.handle || '')}</span></div>
              <div class="nf-time">${formatTime(p.time || Date.now())}</div>
            </div>
          </div>
          <div class="nf-card-title">${escapeHtml(p.title)}</div>
          <div class="nf-card-body">${preview}</div>
          ${p.media && p.media.length ? `<div class="nf-card-media">🖼 ${p.media.length} 张媒体</div>` : ''}
          <div class="nf-stats">💬 ${(p.comments || []).length}　↻ ${statForwards(p)}　❤ ${statLikes(p)}</div>
        </div>`;
    }

    function renderComment(c, ci) {
        const allReplies = Array.isArray(c.replies) ? c.replies : [];
        const expanded = expandedReplies.has(ci);
        const visibleReplies = (!expanded && allReplies.length > 2) ? allReplies.slice(0, 2) : allReplies;
        const replies = visibleReplies.map((r, ri) => {
            const to = r.replyTo ? `回复 @${escapeHtml(r.replyTo)}：` : '';
            return `<div class="nf-reply" data-ci="${ci}" data-ri="${ri}"><span class="nf-reply-name">${escapeHtml(r.author)}</span>：${to}${renderBody(r.content)}<button type="button" class="nf-reply-btn" data-ci="${ci}" data-ri="${ri}" data-author="${escapeHtml(r.author)}">回复</button></div>`;
        }).join('');
        const foldReplies = allReplies.length > 2
            ? (expanded
                ? `<button type="button" class="nf-fold-btn" data-fold-reply="${ci}">收起回复</button>`
                : `<button type="button" class="nf-fold-btn" data-fold-reply="${ci}">展开其余 ${allReplies.length - 2} 条回复</button>`)
            : '';
        return `<div class="nf-comment" data-ci="${ci}"><div class="nf-comment-line"><span class="nf-comment-name">${escapeHtml(c.author)}</span>：${renderBody(c.content)}<button type="button" class="nf-reply-btn" data-ci="${ci}" data-author="${escapeHtml(c.author)}">回复</button></div>${replies}${foldReplies}</div>`;
    }

    function renderPostDetail(p) {
        const acc = engine.getSettings().userAccount || {};
        const accName = acc.nickname && acc.nickname.trim() ? acc.nickname.trim() : '未设置昵称（请先点顶栏「账号」）';
        const media = (p.media || []).map(m => `<div class="nf-media">${escapeHtml(m)}</div>`).join('');
        const allComments = Array.isArray(p.comments) ? p.comments : [];
        const totalComments = allComments.length;
        const visibleComments = (!showAllComments && totalComments > 4) ? allComments.slice(0, 4) : allComments;
        const comments = visibleComments.map((c, i) => renderComment(c, i)).join('');
        const foldComments = totalComments > 4
            ? (showAllComments
                ? '<button type="button" class="nf-fold-btn" data-fold="comments">收起评论</button>'
                : `<button type="button" class="nf-fold-btn" data-fold="comments">展开其余 ${totalComments - 4} 条评论</button>`)
            : '';
        const replyHint = replyTarget && replyTarget.author
            ? `<div id="nf-reply-hint" class="nf-reply-hint">正在回复 @${escapeHtml(replyTarget.author)} <button type="button" id="nf-reply-cancel">取消</button></div>`
            : '<div id="nf-reply-hint" class="nf-reply-hint nf-hidden"></div>';
        return `<div class="nf-post">
          <div class="nf-head">
            <span class="nf-avatar">${escapeHtml(String(p.author || '?').slice(0, 1))}</span>
            <div class="nf-who">
              <div class="nf-name">${escapeHtml(p.author)} <span class="nf-handle">${escapeHtml(p.handle || '')}</span></div>
              <div class="nf-time">${formatTime(p.time || Date.now())}</div>
            </div>
            <button class="nf-del" data-del-id="${escapeHtml(p.id)}" title="删除本帖">🗑</button>
          </div>
          <div class="nf-post-title">${escapeHtml(p.title)}</div>
          <div class="nf-post-body">${renderBody(p.body)}</div>
          ${media}
          <div class="nf-stats">💬 ${totalComments} 评论　↻ ${statForwards(p)} 转发　❤ ${statLikes(p)} 点赞</div>
          <div class="nf-comments-title">评论（${totalComments}）</div>
          ${comments || '<div class="nf-empty">暂无评论</div>'}
          ${foldComments}
          <div class="nf-comment-form">
            <div class="nf-comment-as">以「${escapeHtml(accName)}」身份留言</div>
            ${replyHint}
            <div class="nf-comment-tools"><button type="button" id="nf-mention-btn">＠ 提到</button></div>
            <div id="nf-mention-pick" class="nf-mention-pick nf-hidden"></div>
            <textarea id="nf-comment-text" rows="2" placeholder="写评论…（发出后贴主/网友会回复）"></textarea>
            <button type="button" id="nf-comment-submit">发表评论</button>
          </div>
        </div>`;
    }

    function showReplyResult(res) {
        if (res && res.ok) host.toast.info(`有 ${res.added} 条新回复`);
        else if (res && res.reason === 'busy') host.toast.warn('正在生成中，稍等再试');
        else if (res && res.reason === 'no-api') host.toast.warn('未配置论坛专用 API');
        else if (res && res.reason === 'parse') host.toast.warn('回复生成失败（无法解析返回）');
        else if (res && res.reason === 'error') host.toast.warn('回复生成失败：' + (res.error || ''));
    }

    function renderFeed() {
        const posts = engine.getPosts();
        if (!posts.length) {
            bodyEl.innerHTML = '<div class="nf-empty">论坛里还没有帖子。<br>发一条消息聊聊天，NPC 会自动发帖；<br>也可以点下方「＋ 让 NPC 发帖」。</div>';
            return;
        }
        bodyEl.innerHTML = posts.map(renderCard).join('');
    }

    function renderPost() {
        const p = engine.getPosts().find(x => x.id === currentPostId);
        if (!p) { view = 'feed'; return renderFeed(); }
        bodyEl.innerHTML = renderPostDetail(p);
    }

    function renderSettings() {
        const s = engine.getSettings();
        bodyEl.innerHTML = `<div class="nf-settings">
          <label class="nf-set-row"><span>启用论坛</span><input type="checkbox" data-set="enabled" ${s.enabled ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>自动发帖（NPC 与用户发生事件后，用专用 API 后台生成帖子）</span><input type="checkbox" data-set="autoPost" ${s.autoPost ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>自动发帖间隔（每 N 条角色回复发一帖）</span><input type="number" min="1" max="10" data-set="autoPostInterval" value="${Number(s.autoPostInterval) || 1}"></label>
          <label class="nf-set-row"><span>首次聊天后自动扫描角色卡（生成论坛名、人物关系、以往帖子）</span><input type="checkbox" data-set="autoInit" ${s.autoInit ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>允许在剧情回复中发帖（向正文提示词注入规则）</span><input type="checkbox" data-set="injectRules" ${s.injectRules ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>默认论坛名（未扫描时使用）</span><input type="text" data-set="appName" value="${escapeHtml(s.appName || DEFAULT_APP_NAME)}"></label>
          <label class="nf-set-row"><span>本卡论坛名（扫描角色卡后自动生成）</span><input type="text" data-forumname="1" value="${escapeHtml(engine.getForumName ? engine.getForumName() : (s.appName || DEFAULT_APP_NAME))}"></label>
          <div class="nf-set-actions">
            <button type="button" class="nf-btn" data-action="scan">重新扫描当前聊天里的帖子</button>
            <button type="button" class="nf-btn nf-btn-danger" data-action="clear">清空本卡论坛数据</button>
          </div>
          <div class="nf-set-tip">一张角色卡一个论坛；首次聊天会自动扫描角色卡（人物关系、论坛名、以往帖子）；接口设置在顶栏「接口」，人物档案在顶栏「档案」。</div>
        </div>`;
    }

    function renderPersonPosts(p) {
        const all = engine.getPosts ? engine.getPosts() : [];
        const my = all.filter(x => p && p.penName && String(x.author || '').trim() === String(p.penName).trim());
        if (!my.length) return '<div class="nf-person-id">在本论坛还没有发过帖</div>';
        const items = my.slice(0, 3).map(x => `<div class="nf-person-rel nf-person-post">《${escapeHtml(x.title)}》${x.body ? '：' + escapeHtml(String(x.body).replace(/\s+/g, ' ').slice(0, 40)) : ''}</div>`).join('');
        return `<div class="nf-person-id">已发帖 ${my.length} 篇：</div>${items}${my.length > 3 ? '<div class="nf-person-id">……</div>' : ''}`;
    }

    function renderProfile() {
        const info = (host.chat.getCharacterInfo && host.chat.getCharacterInfo()) || { name: '' };
        const prof = (engine.getProfile && engine.getProfile()) || {};
        const people = Array.isArray(prof.people) ? prof.people : [];
        const ident = engine.getIdentity ? engine.getIdentity() : {};
        const scanned = Boolean(prof.initialized);
        const acc = engine.getSettings().userAccount || {};
        const up = (host.chat.getUserPersona && host.chat.getUserPersona()) || { name: '' };
        bodyEl.innerHTML = `<div class="nf-profile">
          <div class="nf-profile-head">
            <div class="nf-profile-info">
              <div class="nf-profile-title">${escapeHtml(prof.forumName || engine.getForumName())}</div>
              <div class="nf-profile-sub">角色卡：${escapeHtml(info.name || '未选择')}${ident.nickname ? ' · 本卡网名：' + escapeHtml(ident.nickname) : ''}</div>
              ${prof.forumType ? `<div class="nf-profile-sub">论坛类型：${escapeHtml(prof.forumType)}</div>` : ''}
              ${prof.forumStyle ? `<div class="nf-profile-sub">论坛风格：${escapeHtml(prof.forumStyle)}</div>` : ''}
            </div>
            <button type="button" class="nf-btn" data-action="init-card">${scanned ? '重新扫描' : '扫描角色卡'}</button>
          </div>
          <div class="nf-profile-section">
            <div class="nf-profile-label">人物关系</div>
            ${prof.summary ? `<div class="nf-profile-summary">${escapeHtml(prof.summary)}</div>` : ''}
            <div class="nf-person nf-person-self">
              <div class="nf-person-alias">你</div>
              <div class="nf-person-body">
                <div class="nf-person-id">玩家${up.name ? '（' + escapeHtml(up.name) + '）' : ''}</div>
                <div class="nf-person-id">论坛账号：${acc.nickname ? escapeHtml(acc.nickname) + ' ' + escapeHtml(acc.handle || '') : '未设置（点顶栏「账号」）'}</div>
              </div>
            </div>
            ${people.length ? people.map(p => `<div class="nf-person">
                <div class="nf-person-alias">${escapeHtml(p.name || p.alias || '—')}</div>
                <div class="nf-person-body">
                  <div class="nf-person-id">${escapeHtml(p.identity || '')}${p.isMain ? ' · 主要角色' : ''}</div>
                  ${p.alias && p.name ? `<div class="nf-person-id">匿名称呼：${escapeHtml(p.alias)}</div>` : ''}
                  <div class="nf-person-rel">${escapeHtml(p.relation || '')}</div>
                  ${p.data ? `<div class="nf-person-rel nf-person-data">${escapeHtml(p.data)}</div>` : ''}
                  ${p.penName ? `<div class="nf-person-id">论坛网名：${escapeHtml(p.penName)} ${escapeHtml(p.handle || '')}</div>` : ''}
                  ${renderPersonPosts(p)}
                </div>
              </div>`).join('') : '<div class="nf-empty">还没有扫描角色卡。<br>点上方「扫描角色卡」，会根据卡面生成论坛名、人物关系和以往帖子。</div>'}
            <div class="nf-set-tip">扫描会读取角色卡（以及酒馆助手绑定的世界书）并调用论坛专用 API；点「重新扫描」可更新档案。</div>
          </div>
        </div>`;
    }

    function renderApi() {
        const api = engine.getSettings().api || {};
        const cur = api.model || '';
        const list = apiModels.slice();
        if (cur && !list.includes(cur)) list.unshift(cur);
        const opts = list.length
            ? list.map(m => `<option value="${escapeHtml(m)}" ${m === cur ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')
            : '<option value="">— 点「获取模型」 —</option>';
        bodyEl.innerHTML = `<div class="nf-settings">
          <div class="nf-set-section">论坛专用 API（独立于前台聊天模型）</div>
          <label class="nf-set-row"><span>接口模式</span>
            <select data-api="mode">
              <option value="direct" ${api.mode !== 'relay' ? 'selected' : ''}>浏览器直连（推荐）</option>
              <option value="relay" ${api.mode === 'relay' ? 'selected' : ''}>酒馆转发（免 CORS）</option>
            </select>
          </label>
          <label class="nf-set-row"><span>接口地址</span><input type="text" data-api="apiurl" value="${escapeHtml(api.apiurl || '')}" placeholder="https://api.deepseek.com"></label>
          <label class="nf-set-row"><span>API Key</span><input type="password" data-api="key" value="${escapeHtml(api.key || '')}" placeholder="sk-..."></label>
          <div class="nf-set-row nf-model-row"><span>模型</span>
            <div class="nf-model-ctrl">
              <select data-api="model" id="nf-model-select">${opts}</select>
              <button type="button" class="nf-btn" data-action="fetch-models">获取模型</button>
            </div>
          </div>
          <label class="nf-set-row"><span>温度</span><input type="number" min="0" max="2" step="0.1" data-api="temperature" value="${Number.isFinite(Number(api.temperature)) ? Number(api.temperature) : 0.5}"></label>
          <label class="nf-set-row"><span>思考模式</span>
            <select data-api="thinking">
              <option value="off" ${(api.thinking || 'off') === 'off' ? 'selected' : ''}>关闭思考（推荐）</option>
              <option value="default" ${api.thinking === 'default' ? 'selected' : ''}>模型默认</option>
              <option value="low" ${api.thinking === 'low' ? 'selected' : ''}>低</option>
              <option value="medium" ${api.thinking === 'medium' ? 'selected' : ''}>中</option>
              <option value="high" ${api.thinking === 'high' ? 'selected' : ''}>高</option>
            </select>
          </label>
          <label class="nf-set-row"><span>最大输出 Token</span><input type="number" min="256" max="32768" data-api="maxTokens" value="${Number(api.maxTokens) || 4096}"></label>
          <label class="nf-set-row"><span>请求超时（秒）</span><input type="number" min="15" max="300" data-api="timeoutSec" value="${Number(api.timeoutSec) || 180}"></label>
          <div class="nf-set-actions">
            <button type="button" class="nf-btn" data-action="test-api">测试连接</button>
            <button type="button" class="nf-btn" data-action="import-npclife">从 NPC Life 导入接口配置</button>
          </div>
          <div class="nf-set-tip">扫描角色卡、自动发帖、评论回复都用这个 API，不占用前台聊天模型；模型从列表选择，不用手填。</div>
        </div>`;
    }

    function renderAccount() {
        const acc = engine.getSettings().userAccount || {};
        bodyEl.innerHTML = `<div class="nf-settings">
          <div class="nf-set-section">我的论坛账号（所有角色卡通用）</div>
          <label class="nf-set-row"><span>论坛昵称</span><input type="text" data-account="nickname" value="${escapeHtml(acc.nickname || '')}" placeholder="例如：夜半吃瓜"></label>
          <label class="nf-set-row"><span>@ID</span><input type="text" data-account="handle" value="${escapeHtml(acc.handle || '')}" placeholder="@..."></label>
          <div class="nf-set-actions">
            <button type="button" class="nf-btn" data-action="save-account">保存账号</button>
          </div>
          <div class="nf-set-tip">你在帖子下留言时会用这个昵称；贴主和其他网友会根据你的留言内容回复你。</div>
        </div>`;
    }

    function render() {
        if (!root) return;
        const s = engine.getSettings();
        if (titleEl) titleEl.textContent = (engine.getForumName && engine.getForumName()) || s.appName || DEFAULT_APP_NAME;
        if (backBtn) backBtn.classList.toggle('nf-hidden', view === 'feed');
        if (footerEl) footerEl.style.display = (view === 'settings' || view === 'account' || view === 'profile' || view === 'api') ? 'none' : 'flex';
        const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
        if (view === 'post') renderPost();
        else if (view === 'settings') renderSettings();
        else if (view === 'account') renderAccount();
        else if (view === 'profile') renderProfile();
        else if (view === 'api') renderApi();
        else renderFeed();
        const key = view === 'post' ? 'post:' + currentPostId : view;
        if (bodyEl) bodyEl.scrollTop = (key === lastViewKey) ? prevScroll : 0;
        lastViewKey = key;
    }

    function layout() {
        if (!overlay) return;
        const vv = window.visualViewport;
        const vw = Math.max(280, Math.round((vv && vv.width) || window.innerWidth || document.documentElement.clientWidth || 390));
        const vh = Math.max(320, Math.round((vv && vv.height) || window.innerHeight || document.documentElement.clientHeight || 700));
        overlay.style.position = 'fixed';
        overlay.style.left = ((vv && vv.offsetLeft) || 0) + 'px';
        overlay.style.top = ((vv && vv.offsetTop) || 0) + 'px';
        overlay.style.width = vw + 'px';
        overlay.style.height = vh + 'px';
        overlay.style.right = 'auto';
        overlay.style.bottom = 'auto';
        const app = overlay.querySelector('.nf-app');
        if (app) {
            if (vw >= 600) {
                app.style.width = Math.min(560, vw - 24) + 'px';
                app.style.height = Math.min(720, vh - 40) + 'px';
                app.style.borderRadius = '18px';
            } else {
                app.style.width = vw + 'px';
                app.style.height = vh + 'px';
                app.style.borderRadius = '0';
            }
        }
    }

    function open() {
        ensureMounted();
        view = 'feed';
        currentPostId = null;
        replyTarget = null;
        showAllComments = false;
        expandedReplies.clear();
        lastViewKey = '';
        isOpen = true;
        overlay.classList.remove('nf-hidden');
        layout();
        render();
    }
    function close() {
        isOpen = false;
        overlay.classList.add('nf-hidden');
    }
    function ensureMounted() {
        if (!document.body) return;
        if (!document.getElementById('nf-root')) {
            root = document.createElement('div');
            root.id = 'nf-root';
            root.innerHTML = `<button id="nf-orb" title="打开 NPC 论坛">💬</button>
            <div id="nf-overlay" class="nf-hidden">
              <button id="nf-close-x" type="button" title="关闭">✕</button>
              <div class="nf-app">
                <header class="nf-header">
                  <button id="nf-back" class="nf-text-btn nf-hidden">返回</button>
                  <div class="nf-title" id="nf-title">${escapeHtml(DEFAULT_APP_NAME)}</div>
                  <button id="nf-profile-btn" class="nf-text-btn">档案</button>
                  <button id="nf-api-btn" class="nf-text-btn">接口</button>
                  <button id="nf-account-btn" class="nf-text-btn">账号</button>
                  <button id="nf-settings-btn" class="nf-text-btn">设置</button>
                  <button id="nf-close" class="nf-text-btn">关闭</button>
                </header>
                <main id="nf-body"></main>
                <footer id="nf-footer">
                  <button id="nf-post-btn" type="button">＋ 让 NPC 发帖</button>
                  <button id="nf-scan-btn" type="button">扫描</button>
                  <button id="nf-close2" type="button">关闭</button>
                </footer>
              </div>
            </div>`;
            document.body.appendChild(root);
            initRefs();
            bindEvents();
        } else {
            initRefs();
        }
        mountStEntryPoints();
    }
    function initRefs() {
        root = document.getElementById('nf-root');
        orb = root.querySelector('#nf-orb');
        overlay = root.querySelector('#nf-overlay');
        bodyEl = root.querySelector('#nf-body');
        footerEl = root.querySelector('#nf-footer');
        titleEl = root.querySelector('#nf-title');
        backBtn = root.querySelector('#nf-back');
    }
    function bindEvents() {
        root.querySelector('#nf-close').addEventListener('click', close);
        root.querySelector('#nf-close-x')?.addEventListener('click', close);
        root.querySelector('#nf-close2')?.addEventListener('click', close);
        backBtn.addEventListener('click', () => { view = 'feed'; render(); });
        root.querySelector('#nf-settings-btn').addEventListener('click', () => { view = view === 'settings' ? 'feed' : 'settings'; render(); });
        root.querySelector('#nf-account-btn').addEventListener('click', () => { view = view === 'account' ? 'feed' : 'account'; render(); });
        root.querySelector('#nf-profile-btn').addEventListener('click', () => { view = view === 'profile' ? 'feed' : 'profile'; render(); });
        root.querySelector('#nf-api-btn').addEventListener('click', () => { view = view === 'api' ? 'feed' : 'api'; render(); });
        root.querySelector('#nf-post-btn').addEventListener('click', onPostClick);
        root.querySelector('#nf-scan-btn').addEventListener('click', () => { const n = engine.scanChat(); host.toast.info(`扫描完成，新增 ${n} 条帖子`); view = 'feed'; render(); });
        bodyEl.addEventListener('click', (e) => {
            const fold = e.target.closest('[data-fold]');
            if (fold) { showAllComments = !showAllComments; render(); return; }
            const foldReply = e.target.closest('[data-fold-reply]');
            if (foldReply) {
                const ci = Number(foldReply.getAttribute('data-fold-reply'));
                if (expandedReplies.has(ci)) expandedReplies.delete(ci); else expandedReplies.add(ci);
                render();
                return;
            }
            if (e.target.closest('#nf-reply-cancel')) {
                replyTarget = null;
                const hint = bodyEl.querySelector('#nf-reply-hint');
                if (hint) { hint.classList.add('nf-hidden'); hint.innerHTML = ''; }
                return;
            }
            const replyBtn = e.target.closest('.nf-reply-btn');
            if (replyBtn) {
                e.stopPropagation();
                const ci = Number(replyBtn.getAttribute('data-ci'));
                const riRaw = replyBtn.getAttribute('data-ri');
                const author = replyBtn.getAttribute('data-author') || '网友';
                replyTarget = { ci, ri: riRaw == null || riRaw === '' ? null : Number(riRaw), author };
                const hint = bodyEl.querySelector('#nf-reply-hint');
                if (hint) {
                    hint.classList.remove('nf-hidden');
                    hint.innerHTML = `正在回复 @${escapeHtml(author)} <button type="button" id="nf-reply-cancel">取消</button>`;
                }
                const ta = bodyEl.querySelector('#nf-comment-text');
                if (ta) ta.focus();
                return;
            }
            const mentionBtn = e.target.closest('#nf-mention-btn');
            if (mentionBtn) {
                const pick = bodyEl.querySelector('#nf-mention-pick');
                if (!pick) return;
                if (pick.classList.contains('nf-hidden')) {
                    const names = new Set();
                    const prof = (engine.getProfile && engine.getProfile()) || {};
                    for (const p of (prof.people || [])) if (p && p.penName) names.add(p.penName);
                    const post = engine.getPosts().find(x => x.id === currentPostId);
                    for (const c of ((post && post.comments) || [])) {
                        if (c.author) names.add(c.author);
                        for (const r of (c.replies || [])) if (r.author) names.add(r.author);
                    }
                    const acc0 = engine.getSettings().userAccount || {};
                    if (acc0.nickname) names.delete(String(acc0.nickname).trim());
                    pick.innerHTML = names.size
                        ? Array.from(names).slice(0, 30).map(n => `<button type="button" class="nf-mention-item" data-mention="@${escapeHtml(n)}">@${escapeHtml(n)}</button>`).join('')
                        : '<span class="nf-mention-empty">暂无可以@的人</span>';
                    pick.classList.remove('nf-hidden');
                } else {
                    pick.classList.add('nf-hidden');
                }
                return;
            }
            const mentionItem = e.target.closest('.nf-mention-item');
            if (mentionItem) {
                const ta = bodyEl.querySelector('#nf-comment-text');
                const handle = mentionItem.getAttribute('data-mention') || '';
                if (ta && handle) {
                    const start = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
                    const end = ta.selectionEnd == null ? ta.value.length : ta.selectionEnd;
                    const insert = handle + ' ';
                    ta.value = ta.value.slice(0, start) + insert + ta.value.slice(end);
                    const pos = start + insert.length;
                    ta.focus();
                    try { ta.setSelectionRange(pos, pos); } catch (err) {}
                }
                const pick2 = bodyEl.querySelector('#nf-mention-pick');
                if (pick2) pick2.classList.add('nf-hidden');
                return;
            }
            const submit = e.target.closest('#nf-comment-submit');
            if (submit) {
                const acc = engine.getSettings().userAccount || {};
                if (!acc.nickname || !acc.nickname.trim()) { host.toast.warn('请先点顶栏「账号」设置你的论坛账号昵称'); return; }
                const textEl = bodyEl.querySelector('#nf-comment-text');
                const content = textEl ? textEl.value.trim() : '';
                if (!content) { host.toast.warn('评论内容不能为空'); return; }
                const pid = currentPostId;
                const target = replyTarget;
                replyTarget = null;
                showAllComments = true;
                if (target && Number.isInteger(target.ci)) {
                    if (engine.addReply(pid, target.ci, { author: acc.nickname.trim(), content, replyTo: target.ri != null ? target.author : '' })) {
                        host.toast.success('回复已发表，等待对方回复…');
                        engine.generateReplies(pid, { commentIndex: target.ci }).then(showReplyResult);
                    } else {
                        host.toast.warn('回复失败：找不到对应评论');
                    }
                } else if (engine.addComment(pid, { author: acc.nickname.trim(), content })) {
                    host.toast.success('评论已发表，等待回复…');
                    const post = engine.getPosts().find(x => x.id === pid);
                    const ci = post && Array.isArray(post.comments) ? post.comments.length - 1 : -1;
                    engine.generateReplies(pid, { commentIndex: ci }).then(showReplyResult);
                }
                return;
            }
            const del = e.target.closest('.nf-del');
            if (del) { e.stopPropagation(); const id = del.getAttribute('data-del-id'); if (confirm('删除这条帖子？')) { engine.deletePost(id); view = 'feed'; render(); } return; }
            const act = e.target.closest('[data-action]');
            if (act) {
                const a = act.getAttribute('data-action');
                if (a === 'save-account') { host.toast.success('论坛账号已保存'); view = 'feed'; render(); }
                else if (a === 'init-card') {
                    const force = Boolean(engine.isInitialized && engine.isInitialized());
                    host.toast.info(force ? '正在重新扫描角色卡…' : '正在扫描角色卡…');
                    engine.initializeCard({ force }).then(res => {
                        if (res && res.ok && res.added) host.toast.success(`已生成论坛「${res.forumName || ''}」，新增 ${res.added} 条以往帖子`);
                        else if (res && res.ok && res.skipped) host.toast.info('这张卡已经扫描过了');
                        else if (res && res.ok) host.toast.info('扫描完成，但没生成出新帖子');
                        else if (res && res.reason === 'busy') host.toast.warn('正在生成中，稍等再试');
                        else if (res && res.reason === 'scan-parse') host.toast.warn('扫描结果解析失败（模型没按要求返回人物关系 JSON），请重试');
                        else if (res && res.reason === 'no-api') host.toast.warn('未配置论坛专用 API');
                        else if (res && res.reason === 'no-character') host.toast.warn('请先选择一个角色卡并打开聊天');
                        else host.toast.warn('扫描失败：' + ((res && (res.error || res.reason)) || ''));
                    });
                }
                else if (a === 'reset-identity') { engine.resetIdentity(); host.toast.info('已重置，下次发帖会重新自拟网名'); render(); }
                else if (a === 'scan') { const n = engine.scanChat(); host.toast.info(`扫描完成，新增 ${n} 条帖子`); render(); }
                else if (a === 'clear' && confirm('清空这张角色卡的论坛数据？')) { engine.clearCard(); view = 'feed'; render(); }
                else if (a === 'fetch-models') {
                    host.toast.info('正在获取模型列表…');
                    engine.fetchModels().then(r => {
                        if (r && r.ok) {
                            apiModels = Array.isArray(r.models) ? r.models : [];
                            host.toast.success(`获取到 ${apiModels.length} 个模型`);
                            render();
                        } else {
                            host.toast.error('获取模型失败：' + ((r && r.error) || ''));
                        }
                    });
                }
                else if (a === 'test-api') {
                    host.toast.info('正在测试论坛专用 API…');
                    engine.testApi().then(r => {
                        if (r.ok) host.toast.success('接口可用：' + (r.text || ''));
                        else host.toast.error('接口不可用：' + (r.error || ''));
                    });
                }
                else if (a === 'import-npclife') {
                    const na = host.storage.readNpcLifeApi();
                    if (!na) { host.toast.warn('没有找到 NPC Life 的接口配置'); return; }
                    const re = String(na.reasoningEffort || '').toLowerCase();
                    const thinking = ['off', 'low', 'medium', 'high', 'max', 'default'].includes(re) ? re : 'off';
                    engine.updateSettings({ api: {
                        mode: na.direct ? 'direct' : 'relay',
                        apiurl: na.apiurl || '',
                        key: na.key || '',
                        model: na.model || '',
                        temperature: Number.isFinite(Number(na.temperature)) ? Number(na.temperature) : 0.5,
                        thinking,
                        maxTokens: Number.isFinite(Number(na.maxTokens)) ? Number(na.maxTokens) : 4096,
                        timeoutSec: Number.isFinite(Number(na.timeoutSec)) ? Number(na.timeoutSec) : 180,
                    } });
                    host.toast.success('已导入 NPC Life 的接口配置');
                    engine.fetchModels().then(r => {
                        if (r && r.ok && Array.isArray(r.models)) { apiModels = r.models; render(); }
                        else render();
                    });
                }
                return;
            }
            const card = e.target.closest('.nf-card');
            if (card) { view = 'post'; currentPostId = card.getAttribute('data-post-id'); replyTarget = null; showAllComments = false; expandedReplies.clear(); render(); }
        });
        bodyEl.addEventListener('change', (e) => {
            const fnEl = e.target.closest('[data-forumname]');
            if (fnEl) {
                engine.updateForumName(fnEl.value);
                return;
            }
            const accEl = e.target.closest('[data-account]');
            if (accEl) {
                const k = accEl.getAttribute('data-account');
                engine.updateSettings({ userAccount: { [k]: accEl.value } });
                return;
            }
            const idEl = e.target.closest('[data-identity]');
            if (idEl) {
                const k = idEl.getAttribute('data-identity');
                const v = idEl.value.trim();
                if (v) engine.updateIdentity({ [k]: v });
                return;
            }
            const apiEl = e.target.closest('[data-api]');
            if (apiEl) {
                const k = apiEl.getAttribute('data-api');
                const val = apiEl.type === 'number' ? Number(apiEl.value) : apiEl.value;
                engine.updateSettings({ api: { [k]: val } });
                return;
            }
            const el = e.target.closest('[data-set]');
            if (!el) return;
            const key = el.getAttribute('data-set');
            let val;
            if (el.type === 'checkbox') val = el.checked;
            else if (el.type === 'number') val = Math.max(1, Math.min(10, Number(el.value) || 1));
            else val = el.value;
            engine.updateSettings({ [key]: val });
        });
        setupOrbDrag();
        engine.subscribe(() => { if (isOpen && (view === 'feed' || view === 'post')) render(); });
    }
    function setupOrbDrag() {
        let pos = null;
        try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (e) {}
        const clampPos = (p) => {
            const vw = window.innerWidth, vh = window.innerHeight;
            if (!p || !Number.isFinite(p.left) || !Number.isFinite(p.top)) return null;
            return { left: Math.max(0, Math.min(vw - 48, p.left)), top: Math.max(0, Math.min(vh - 48, p.top)) };
        };
        const apply = () => {
            pos = clampPos(pos);
            if (pos) {
                orb.style.left = pos.left + 'px'; orb.style.top = pos.top + 'px'; orb.style.right = 'auto';
            } else { orb.style.right = '6px'; orb.style.top = '30%'; orb.style.left = 'auto'; }
        };
        apply();
        window.addEventListener('resize', apply);
        window.addEventListener('orientationchange', () => setTimeout(apply, 200));
        let drag = null;
        orb.addEventListener('pointerdown', (ev) => {
            const r = orb.getBoundingClientRect();
            drag = { sx: ev.clientX, sy: ev.clientY, ox: r.left, oy: r.top, moved: false };
            try { orb.setPointerCapture(ev.pointerId); } catch (e) {}
        });
        orb.addEventListener('pointermove', (ev) => {
            if (!drag) return;
            const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
            if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
            if (!drag.moved) return;
            const vw = window.innerWidth, vh = window.innerHeight;
            const left = Math.max(0, Math.min(vw - 48, drag.ox + dx));
            const top = Math.max(0, Math.min(vh - 48, drag.oy + dy));
            orb.style.left = left + 'px'; orb.style.top = top + 'px'; orb.style.right = 'auto';
            pos = { left: Math.round(left), top: Math.round(top) };
        });
        const end = () => {
            if (!drag) return;
            const moved = drag.moved; drag = null;
            if (moved) { try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch (e) {} }
            else open();
        };
        orb.addEventListener('pointerup', end);
        orb.addEventListener('pointercancel', () => { drag = null; });
    }

    async function onPostClick() {
        if (engine.isBusy()) { host.toast.info('正在生成帖子，请稍候…'); return; }
        const char = host.chat.getCharacterName();
        if (!char) { host.toast.warn('请先在酒馆里选择一个角色卡并打开聊天'); return; }
        const eventText = host.chat.getLatestEventText();
        if (!eventText) { host.toast.warn('还没有可用的 NPC 与用户互动，先聊几句再发帖'); return; }
        const btn = document.getElementById('nf-post-btn');
        if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
        try {
            const res = await engine.generatePost({ characterName: char, eventText });
            if (res.ok) { host.toast.success('📱 新帖子已发布到论坛'); view = 'feed'; render(); }
            else if (res.reason === 'parse') host.toast.warn('模型输出无法解析成帖子（未返回合法 forum JSON）');
            else if (res.reason === 'no-api') host.toast.warn('未配置论坛专用 API：点右上角 ⚙ 填写接口地址与模型');
            else if (res.reason === 'error') host.toast.error('生成失败：' + (res.error || ''));
            else host.toast.warn('生成未完成：' + res.reason);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '＋ 让 NPC 发帖'; }
        }
    }

    function mountStEntryPoints() {
        const menu = document.getElementById('extensionsMenu');
        if (menu && !document.getElementById('nf-ext-menu-item')) {
            const item = document.createElement('div');
            item.id = 'nf-ext-menu-item';
            item.className = 'list-group-item flex-container flexGap5 interactable';
            item.innerHTML = '<i class="fa-solid fa-comments"></i><span>NPC 论坛</span>';
            item.addEventListener('click', open);
            menu.appendChild(item);
        }
        const drawer = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
        if (drawer && !document.getElementById('nf-st-drawer')) {
            const box = document.createElement('div');
            box.id = 'nf-st-drawer';
            box.innerHTML = `<div class="inline-drawer">
              <div class="inline-drawer-toggle inline-drawer-header">
                <b>NPC 论坛</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
              </div>
              <div class="inline-drawer-content">
                <div style="font-size:12px;opacity:.8;margin:4px 0">打开手机/平板论坛 App，NPC 会自动发帖。</div>
                <button type="button" class="menu_button" id="nf-open-from-drawer" style="display:inline-flex;align-items:center;justify-content:center;width:auto;min-width:fit-content;max-width:100%;height:auto;aspect-ratio:auto;padding:6px 14px;white-space:nowrap;">打开论坛</button>
              </div>
            </div>`;
            const b = box.querySelector('#nf-open-from-drawer');
            if (b) b.addEventListener('click', open);
            drawer.appendChild(box);
        }
    }

    ensureMounted();
    for (const ms of [1500, 4000, 8000]) setTimeout(() => ensureMounted(), ms);
    window.addEventListener('pageshow', () => { ensureMounted(); if (isOpen) layout(); });
    window.addEventListener('resize', () => { if (isOpen) layout(); });
    window.addEventListener('orientationchange', () => setTimeout(() => { if (isOpen) layout(); }, 200));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (isOpen) layout(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') ensureMounted(); });

    return {
        open, close, render, ensureMounted,
        get isOpen() { return isOpen; },
    };
}
