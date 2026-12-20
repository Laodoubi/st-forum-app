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
export function makeId() {
    return Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}
export function postSig(p) {
    return hashStr([p.author || '', p.title || '', p.body || ''].join('|'));
}

export function tryParseJson(s) {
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

export function extractJsonBlocks(text) {
    const out = [];
    if (!text) return out;
    const fenceRe = /```[^\n]*\n?([\s\S]*?)```/g;
    let m;
    while ((m = fenceRe.exec(text)) !== null) {
        const body = m[1];
        const obj = tryParseJson(body.trim());
        if (obj && typeof obj === 'object') out.push(obj);
    }
    if (!out.length) {
        const raw = text.match(/\{[\s\S]*\}/);
        if (raw) {
            const obj = tryParseJson(raw[0]);
            if (obj && typeof obj === 'object') out.push(obj);
        }
    }
    return out;
}

export function extractForumPosts(text) {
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
