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

async function requestOnce(host, api, messages, maxTokens, extra, signal) {
    const temperature = Number.isFinite(Number(api.temperature)) ? Number(api.temperature) : 0.8;
    if (api.mode === 'direct') {
        const url = normalizeEndpoint(api.apiurl);
        const headers = { 'Content-Type': 'application/json' };
        if (String(api.key || '').trim()) headers.Authorization = 'Bearer ' + String(api.key).trim();
        const body = {
            model: String(api.model).trim(),
            messages,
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
        messages,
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
    let lastErr = null;

    for (const extra of variants) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
            return await requestOnce(host, api, messages, maxTokens, extra, controller?.signal);
        } catch (e) {
            lastErr = e;
            const msg = String(e?.message || e);
            const retryable = /reasoning|thinking|思考|reasoning_content|unsupported|unrecognized|unknown|不支持|未知/i.test(msg);
            if (!retryable) throw e;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
    throw lastErr || new Error('论坛 API 请求失败');
}
