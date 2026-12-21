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

function repairJsonTrunc(s) {
    let out = '';
    let inStr = false, esc = false;
    const stack = [];
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
            if (esc) { out += ch; esc = false; continue; }
            if (ch === '\\') { out += ch; esc = true; continue; }
            if (ch === '"') { out += ch; inStr = false; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') { continue; }
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
            continue;
        }
        if (ch === '"') { inStr = true; out += ch; continue; }
        if (ch === '{' || ch === '[') { stack.push(ch === '{' ? '}' : ']'); out += ch; continue; }
        if (ch === '}' || ch === ']') { out += ch; if (stack.length) stack.pop(); continue; }
        out += ch;
    }
    if (inStr) {
        if (esc) out = out.slice(0, -1); // 去掉悬挂的反斜杠
        out += '"';
    }
    while (stack.length) out += stack.pop();
    return out;
}

function tryParseRaw(t) {
    try {
        const v = JSON.parse(t);
        if (v && typeof v === 'object') return v;
    } catch (e) {}
    return null;
}

export function tryParseJson(s) {
    const raw = String(s == null ? '' : s).trim();
    if (!raw) return null;

    let v = tryParseRaw(raw);
    if (v) return v;
    v = tryParseRaw(raw.replace(/,\s*([}\]])/g, '$1'));
    if (v) return v;

    const start = (() => {
        const a = raw.indexOf('{'); const b = raw.indexOf('[');
        if (a < 0) return b;
        if (b < 0) return a;
        return Math.min(a, b);
    })();
    if (start < 0) return null;
    const sub = raw.slice(start);

    // 补换行、补被截断的引号与括号
    v = tryParseRaw(repairJsonTrunc(sub));
    if (v) return v;
    v = tryParseRaw(repairJsonTrunc(sub).replace(/,\s*([}\]])/g, '$1'));
    if (v) return v;

    // 中文引号兜底
    const cleaned = sub.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    v = tryParseRaw(repairJsonTrunc(cleaned));
    if (v) return v;
    v = tryParseRaw(repairJsonTrunc(cleaned).replace(/,\s*([}\]])/g, '$1'));
    if (v) return v;

    // 括号配平截取第一个完整对象
    let depth = 0, inStr = false, esc = false;
    for (let i = 0; i < sub.length; i++) {
        const ch = sub[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) {
                return tryParseRaw(repairJsonTrunc(sub.slice(0, i + 1)));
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
        const obj = tryParseJson(text);
        if (obj && typeof obj === 'object') out.push(obj);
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
        const obj = tryParseJson(text);
        if (obj && (obj.author || obj.title || obj.body)) out.push(obj);
    }
    return out;
}
