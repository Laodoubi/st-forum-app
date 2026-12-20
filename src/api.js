export function isApiConfigured(api) {
    return Boolean(String(api?.apiurl || '').trim() && String(api?.model || '').trim());
}

export function normalizeEndpoint(rawUrl) {
    const u = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (/\/chat\/completions$/i.test(u)) return u;
    return u + '/chat/completions';
}

export function normalizeBaseUrl(rawUrl) {
    return String(rawUrl || '')
        .trim()
        .replace(/\/chat\/completions\/?$/i, '')
        .replace(/\/+$/, '');
}

function extractTextContent(rawContent) {
    if (typeof rawContent === 'string') return rawContent;
    if (Array.isArray(rawContent)) {
        return rawContent.map(p => (typeof p === 'string' ? p : String(p?.text || ''))).join('');
    }
    return '';
}

function parseCompletion(rawText, res) {
    let data = null;
    try { data = JSON.parse(rawText); } catch (e) {}
    if (!res.ok) {
        const errMsg = data?.error?.message || data?.message || String(rawText || '').slice(0, 260) || ('HTTP ' + res.status);
        throw new Error(errMsg);
    }
    if (!data && /^\s*</.test(String(rawText || ''))) {
        throw new Error('论坛 API 返回了网页 HTML 而非 JSON，请检查接口地址是否缺少 /v1');
    }
    const choice = data?.choices?.[0];
    const content = extractTextContent(choice?.message?.content ?? choice?.text ?? '');
    const str = String(content || '').trim();
    if (!str) {
        if (String(choice?.message?.reasoning_content || choice?.message?.reasoning || '').trim()) {
            throw new Error('论坛 API 只返回了思考内容（reasoning），正文为空：请关闭深度思考或调大最大输出 token');
        }
        throw new Error('论坛 API 返回内容为空');
    }
    return str;
}

/**
 * 论坛专用 API 调用：绝不回退到酒馆主聊天模型。
 * mode = relay：走酒馆后端 /api/backends/chat-completions/generate（用自定义 reverse_proxy + key + model）。
 * mode = direct：浏览器直接请求 OpenAI 兼容接口。
 */
export async function callForumApi(host, api, messages, opts = {}) {
    if (!isApiConfigured(api)) throw new Error('未配置论坛专用 API（请填写接口地址与模型）');
    const timeoutMs = Math.max(10000, Math.min(300000, Number(opts.timeoutMs) || 120000));
    const maxTokens = Number(opts.maxTokens) || 1600;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        if (api.mode === 'direct') {
            const url = normalizeEndpoint(api.apiurl);
            const headers = { 'Content-Type': 'application/json' };
            if (String(api.key || '').trim()) headers.Authorization = 'Bearer ' + String(api.key).trim();
            const body = {
                model: String(api.model).trim(),
                messages,
                stream: false,
                temperature: Number.isFinite(Number(api.temperature)) ? Number(api.temperature) : 0.8,
                max_tokens: maxTokens,
            };
            const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller?.signal });
            const raw = await res.text();
            return parseCompletion(raw, res);
        }

        const st = host.getST();
        const reqHeaders = typeof st?.getRequestHeaders === 'function' ? st.getRequestHeaders() : {};
        const base = normalizeBaseUrl(api.apiurl);
        const body = {
            chat_completion_source: 'openai',
            reverse_proxy: base,
            proxy_password: String(api.key || '').trim(),
            model: String(api.model).trim(),
            messages,
            stream: false,
            temperature: Number.isFinite(Number(api.temperature)) ? Number(api.temperature) : 0.8,
            max_tokens: maxTokens,
        };
        const res = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: { ...(reqHeaders || {}), 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller?.signal,
        });
        const raw = await res.text();
        return parseCompletion(raw, res);
    } finally {
        if (timer) clearTimeout(timer);
    }
}
