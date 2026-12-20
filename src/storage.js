import { getContext } from 'sillytavern/script';

const PREFIX = 'st_forum_';

export function getAppName() {
    return localStorage.getItem(PREFIX + 'appname') || '妈妈论坛';
}
export function setAppName(n) { localStorage.setItem(PREFIX + 'appname', n); }

export function getData() {
    const cid = getContext().chatId || 'default';
    try { return JSON.parse(localStorage.getItem(PREFIX + cid)) || { posts: [] }; }
    catch (e) { return { posts: [] }; }
}
export function saveData(d) {
    const cid = getContext().chatId || 'default';
    localStorage.setItem(PREFIX + cid, JSON.stringify(d));
}

export function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}
export function seededRand(seed) {
    let t = seed + 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function formatTime(ts) {
    const diff = Date.now() - ts, m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    const d = Math.floor(h / 24);
    if (d < 30) return d + ' 天前';
    return new Date(ts).toLocaleDateString();
}
