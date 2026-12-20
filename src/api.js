export function isApiConfigured(api) {
    return Boolean(String(api?.apiurl || '').trim() && String(api?.model || '').trim());
}

export function normalizeEndpoint(rawUrl) {
    const u = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (/\/chat\/completions$/i.test(u)) return u;
    if (/\/v1$/i.test(u)) return u + '/chat/completions';
    return u + '/chat/completions';
}

export function normalizeBaseUrl(rawUrl) {
    return String(rawUrl || '')
        .trim()
        .replace(/\/chat\/completions\/?$/i, '')
        .replace(/\/+$/, '');
}

function sanitizeContent(s) {
    let t = String(s == null ? '' : s);
    try {
        t = t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
    } catch (e) {}
    t = t.replace(/<%[\s\S]*?%>/g, '');
    t = t.replace(/\\/g, '＼');
    return t;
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
            throw new Error('论坛 API 只返回了思考内容（reasoning），正文为空（尝试关闭思考模式或降低思考等级）');
        }
        throw new Error('论坛 API 返回内容为空');
    }
    return str;
}

function buildReasoningVariants(api) {
    const level = String(api?.thinking || 'off').trim().toLowerCase();
    const hint = (String(api?.model || '') + ' ' + String(api?.apiurl || '')).toLowerCase();
    const isDeepSeekOrArk = /deepseek|volces|ark\.|doubao/i.test(hint);
    const isQwenOrSilicon = /qwen|dashscope|aliyuncs|siliconflow/i.test(hint);
    const variants = [];
    const push = (o) => {
        if (o && !variants.some(v => JSON.stringify(v) === JSON.stringify(o))) variants.push(o);
    };
    if (level === 'default') { push({}); return variants; }
    if (level === 'off') {
        if (isDeepSeekOrArk) {
            push({ thinking: { type: 'disabled' } });
            push({ enable_thinking: false });
            push({ reasoning_effort: 'none' });
            push({});
        } else if (isQwenOrSilicon) {
            push({ enable_thinking: false });
            push({ reasoning_effort: 'none' });
            push({});
        } else {
            push({ reasoning_effort: 'none' });
            push({ enable_thinking: false });
            push({ thinking: { type: 'disabled' } });
            push({});
        }
        return variants;
    }
    push({ reasoning_effort: level });
    push({});
    return variants;
}

async function requestOnce(host, api, messages, maxTokens, extra, signal, modeOverride) {
    const temperature = Number.isFinite(Number(api.temperature)) ? Number(api.temperature) : 0.8;
    const mode = modeOverride || api.mode;
    const cleanMessages = (Array.isArray(messages) ? messages : []).map(m => ({
        role: m.role || 'user',
        content: sanitizeContent(m.content),
    }));
    if (mode === 'direct') {
        const url = normalizeEndpoint(api.apiurl);
        const headers = { 'Content-Type': 'application/json' };
        if (String(api.key || '').trim()) headers.Authorization = 'Bearer ' + String(api.key).trim();
        const body = {
            model: String(api.model).trim(),
            messages: cleanMessages,
            stream: false,
            temperature,
            max_tokens: maxTokens,
            ...extra,
        };
        const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
        return parseCompletion(await res.text(), res);
    }

    const st = host.getST();
    const reqHeaders = typeof st?.getRequestHeaders === 'function' ? st.getRequestHeaders() : {};
    const body = {
        chat_completion_source: 'openai',
        reverse_proxy: normalizeBaseUrl(api.apiurl),
        proxy_password: String(api.key || '').trim(),
        model: String(api.model).trim(),
        messages: cleanMessages,
        stream: false,
        temperature,
        max_tokens: maxTokens,
        ...extra,
    };
    const res = await fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        headers: { ...(reqHeaders || {}), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
    });
    return parseCompletion(await res.text(), res);
}

/**
 * 论坛专用 API 调用：绝不回退到酒馆主聊天模型。
 * 自动处理思考类参数：若报参数不支持或只返回 reasoning，会换一种写法重试。
 */
export async function callForumApi(host, api, messages, opts = {}) {
    if (!isApiConfigured(api)) throw new Error('未配置论坛专用 API（请填写接口地址与模型）');
    const timeoutMs = Math.max(10000, Math.min(300000, Number(opts.timeoutMs) || 180000));
    const maxTokens = Number(opts.maxTokens) || 4096;
    const variants = buildReasoningVariants(api);
    const modes = api.mode === 'direct' ? ['direct'] : ['relay', 'direct'];
    let lastErr = null;

    for (let mi = 0; mi < modes.length; mi++) {
        const mode = modes[mi];
        const modeVariants = mode === 'relay' ? [{}] : variants;
        for (const extra of modeVariants) {
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
            try {
                return await requestOnce(host, api, messages, maxTokens, extra, controller?.signal, mode);
            } catch (e) {
                lastErr = e;
                const msg = String(e?.message || e);
                const isAbort = e?.name === 'AbortError' || /aborted|timeout|超时/i.test(msg);
                if (isAbort) throw e;
                const retryable = /reasoning|thinking|思考|reasoning_content|unsupported|unrecognized|unknown|不支持|未知|cors|failed to fetch|networkerror|load failed|http 5|http 4/i.test(msg);
                if (!retryable) {
                    if (mi === 0 && modes.length > 1) break; // 转发失败 → 试一次直连
                    throw e;
                }
            } finally {
                if (timer) clearTimeout(timer);
            }
        }
    }
    throw lastErr || new Error('论坛 API 请求失败');
}

export async function fetchModelList(host, api) {
    const raw = String(api?.apiurl || '').trim();
    if (!raw) return { ok: false, error: '请先填写接口地址' };
    const base = normalizeBaseUrl(raw);
    const url = base + '/models';

    if (api.mode === 'relay') {
        try {
            const th = globalThis.TavernHelper || globalThis.window?.TavernHelper;
            if (th && typeof th.getModelList === 'function') {
                const list = await th.getModelList({ apiurl: raw, key: String(api.key || '').trim() });
                if (Array.isArray(list) && list.length) {
                    const ids = list.map(x => typeof x === 'string' ? x : String(x?.id || x?.name || '')).filter(Boolean);
                    return { ok: true, models: Array.from(new Set(ids)).sort() };
                }
            }
        } catch (e) {}
    }

    try {
        const headers = {};
        if (String(api.key || '').trim()) headers.Authorization = 'Bearer ' + String(api.key).trim();
        const res = await fetch(url, { method: 'GET', headers });
        const text = await res.text();
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}: ${String(text || '').slice(0, 160)}` };
        const data = JSON.parse(text);
        const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : Array.isArray(data) ? data : [];
        const ids = rawList.map(m => typeof m === 'string' ? m : String(m?.id || m?.name || '').replace(/^models\//, '')).filter(Boolean);
        const unique = Array.from(new Set(ids)).sort();
        if (!unique.length) return { ok: false, error: '接口返回的模型列表为空' };
        return { ok: true, models: unique };
    } catch (e) {
        return { ok: false, error: '获取模型失败：' + (e?.message || String(e)) };
    }
}
