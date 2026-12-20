import { DEFAULT_APP_NAME, PLUGIN_NAME } from './constants.js';
import { escapeHtml, formatTime, hashStr, seededRand } from './parser.js';

const POS_KEY = 'npc_forum_orb_pos';

export function mountUi(host, engine) {
    let root = null, orb = null, overlay = null, bodyEl = null, footerEl = null, titleEl = null, backBtn = null;
    let view = 'feed';
    let currentPostId = null;
    let isOpen = false;

    function statLikes(p) { return p.likes != null ? p.likes : Math.floor(seededRand(hashStr(String(p.id) + 'like')) * 500 + 20); }
    function statForwards(p) { return p.forwards != null ? p.forwards : Math.floor(seededRand(hashStr(String(p.id) + 'fwd')) * 30); }

    function renderCard(p) {
        const preview = escapeHtml(p.body).replace(/\n/g, '<br>');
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

    function renderComment(c) {
        const replies = (c.replies || []).map(r =>
            `<div class="nf-reply"><span class="nf-reply-name">${escapeHtml(r.author)}</span>：${escapeHtml(r.content)}</div>`
        ).join('');
        return `<div class="nf-comment"><span class="nf-comment-name">${escapeHtml(c.author)}</span>：${escapeHtml(c.content)}${replies}</div>`;
    }

    function renderPostDetail(p) {
        const media = (p.media || []).map(m => `<div class="nf-media">${escapeHtml(m)}</div>`).join('');
        const comments = (p.comments || []).map(renderComment).join('');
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
          <div class="nf-post-body">${escapeHtml(p.body).replace(/\n/g, '<br>')}</div>
          ${media}
          <div class="nf-stats">💬 ${(p.comments || []).length} 评论　↻ ${statForwards(p)} 转发　❤ ${statLikes(p)} 点赞</div>
          <div class="nf-comments-title">评论（${(p.comments || []).length}）</div>
          ${comments || '<div class="nf-empty">暂无评论</div>'}
        </div>`;
    }

    function renderFeed() {
        const posts = engine.getPosts();
        if (!posts.length) {
            bodyEl.innerHTML = '<div class="nf-empty">论坛里还没有帖子。<br>发一条消息聊聊天，NPC 会自动发帖；<br>也可以点下方「＋ 让 NPC 发帖」。</div>';
            return;
        }
        bodyEl.innerHTML = posts.map(renderCard).join('');
        bodyEl.scrollTop = 0;
    }

    function renderPost() {
        const p = engine.getPosts().find(x => x.id === currentPostId);
        if (!p) { view = 'feed'; return renderFeed(); }
        bodyEl.innerHTML = renderPostDetail(p);
        bodyEl.scrollTop = 0;
    }

    function renderSettings() {
        const s = engine.getSettings();
        bodyEl.innerHTML = `<div class="nf-settings">
          <label class="nf-set-row"><span>启用论坛</span><input type="checkbox" data-set="enabled" ${s.enabled ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>自动发帖（每条角色回复后后台生成帖子）</span><input type="checkbox" data-set="autoPost" ${s.autoPost ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>自动发帖间隔（每 N 条角色回复发一帖）</span><input type="number" min="1" max="10" data-set="autoPostInterval" value="${Number(s.autoPostInterval) || 1}"></label>
          <label class="nf-set-row"><span>允许在剧情回复中发帖（向提示词注入规则）</span><input type="checkbox" data-set="injectRules" ${s.injectRules ? 'checked' : ''}></label>
          <label class="nf-set-row"><span>论坛名称</span><input type="text" data-set="appName" value="${escapeHtml(s.appName || DEFAULT_APP_NAME)}"></label>
          <div class="nf-set-actions">
            <button type="button" class="nf-btn" data-action="scan">重新扫描当前聊天里的帖子</button>
            <button type="button" class="nf-btn nf-btn-danger" data-action="clear">清空本聊天论坛数据</button>
          </div>
          <div class="nf-set-tip">数据随酒馆聊天自动保存；换聊天会显示该聊天自己的论坛。</div>
        </div>`;
    }

    function render() {
        if (!root) return;
        const s = engine.getSettings();
        if (titleEl) titleEl.textContent = s.appName || DEFAULT_APP_NAME;
        if (backBtn) backBtn.classList.toggle('nf-hidden', view === 'feed');
        if (footerEl) footerEl.style.display = view === 'settings' ? 'none' : 'flex';
        if (view === 'post') renderPost();
        else if (view === 'settings') renderSettings();
        else renderFeed();
    }

    function open() {
        ensureMounted();
        view = 'feed';
        currentPostId = null;
        isOpen = true;
        overlay.classList.remove('nf-hidden');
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
              <div class="nf-app">
                <header class="nf-header">
                  <button id="nf-back" class="nf-icon nf-hidden" title="返回">‹</button>
                  <div class="nf-title" id="nf-title">${escapeHtml(DEFAULT_APP_NAME)}</div>
                  <button id="nf-settings-btn" class="nf-icon" title="设置">⚙</button>
                  <button id="nf-close" class="nf-icon" title="关闭">×</button>
                </header>
                <main id="nf-body"></main>
                <footer id="nf-footer">
                  <button id="nf-post-btn" type="button">＋ 让 NPC 发帖</button>
                  <button id="nf-scan-btn" type="button" title="重新扫描当前聊天里的帖子">🔍</button>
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
        backBtn.addEventListener('click', () => { view = 'feed'; render(); });
        root.querySelector('#nf-settings-btn').addEventListener('click', () => { view = view === 'settings' ? 'feed' : 'settings'; render(); });
        root.querySelector('#nf-post-btn').addEventListener('click', onPostClick);
        root.querySelector('#nf-scan-btn').addEventListener('click', () => { const n = engine.scanChat(); host.toast.info(`扫描完成，新增 ${n} 条帖子`); view = 'feed'; render(); });
        bodyEl.addEventListener('click', (e) => {
            const del = e.target.closest('.nf-del');
            if (del) { e.stopPropagation(); const id = del.getAttribute('data-del-id'); if (confirm('删除这条帖子？')) { engine.deletePost(id); view = 'feed'; render(); } return; }
            const act = e.target.closest('[data-action]');
            if (act) {
                const a = act.getAttribute('data-action');
                if (a === 'scan') { const n = engine.scanChat(); host.toast.info(`扫描完成，新增 ${n} 条帖子`); render(); }
                else if (a === 'clear' && confirm('清空本聊天的所有论坛帖子？')) { engine.clearChat(); view = 'feed'; render(); }
                return;
            }
            const card = e.target.closest('.nf-card');
            if (card) { view = 'post'; currentPostId = card.getAttribute('data-post-id'); render(); }
        });
        bodyEl.addEventListener('change', (e) => {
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
        const apply = () => {
            if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) {
                orb.style.left = pos.left + 'px'; orb.style.top = pos.top + 'px'; orb.style.right = 'auto';
            } else { orb.style.right = '6px'; orb.style.top = '40%'; orb.style.left = 'auto'; }
        };
        apply();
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
        const btn = document.getElementById('nf-post-btn');
        if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
        try {
            const res = await engine.generatePost({ characterName: char });
            if (res.ok) { host.toast.success('📱 新帖子已发布到论坛'); view = 'feed'; render(); }
            else if (res.reason === 'parse') host.toast.warn('模型输出无法解析成帖子（未返回合法 forum JSON）');
            else if (res.reason === 'no-api') host.toast.warn('当前环境无法后台生成（generateQuietPrompt 不可用）');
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
    window.addEventListener('pageshow', () => ensureMounted());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') ensureMounted(); });

    return {
        open, close, render, ensureMounted,
        get isOpen() { return isOpen; },
    };
}
