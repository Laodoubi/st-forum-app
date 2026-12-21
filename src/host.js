import { FORUMS_SLOT, PROMPT_INJECT_ID, PROMPT_MEMORY_ID, SETTINGS_SLOT } from './constants.js';

export function createHostAdapter() {
    const getST = () => {
        try { return globalThis.SillyTavern?.getContext?.() || null; } catch (e) { return null; }
    };

    const toast = {
        info(msg) { try { globalThis.toastr?.info?.(msg); } catch (e) {} },
        success(msg) { try { globalThis.toastr?.success?.(msg); } catch (e) {} },
        warn(msg) { try { globalThis.toastr?.warning?.(msg); } catch (e) {} },
        error(msg) { try { globalThis.toastr?.error?.(msg); } catch (e) {} },
    };

    // 世界书条目是否“开着灯”（启用）：ST 用 disable，角色卡 v2 用 enabled
    const entryEnabled = (e) => {
        if (!e || typeof e !== 'object') return false;
        if (e.disable === true || e.disabled === true) return false;
        if (e.enabled === false || e.isEnabled === false) return false;
        return true;
    };

    const chat = {
        currentChatId() {
            const st = getST();
            if (st && typeof st.getCurrentChatId === 'function') {
                try { const id = st.getCurrentChatId(); if (id) return String(id); } catch (e) {}
            }
            if (st?.chatId) return String(st.chatId);
            return '';
        },
        isGroupChat() {
            return Boolean(getST()?.groupId);
        },
        currentCardKey() {
            const st = getST();
            if (!st) return 'default';
            try {
                if (st.groupId) return 'group:' + st.groupId;
                if (st.characterId != null && Array.isArray(st.characters)) {
                    const ch = st.characters[st.characterId];
                    return 'card:' + (ch?.avatar || ch?.name || st.name2 || String(st.characterId));
                }
            } catch (e) {}
            return 'default';
        },
        getCharacterInfo() {
            const st = getST();
            if (!st) return { name: '', description: '' };
            try {
                if (st.groupId) {
                    const latest = chat.getLatestAssistantMessage();
                    return { name: String(latest?.name || st.name2 || '').trim(), description: '' };
                }
                if (st.characterId == null || !Array.isArray(st.characters)) return { name: '', description: '' };
                const ch = st.characters[st.characterId];
                const data = ch?.data && typeof ch.data === 'object' ? ch.data : ch;
                return {
                    name: String(ch?.name || data?.name || st.name2 || '').trim(),
                    description: String(data?.description || '').trim(),
                };
            } catch (e) { return { name: '', description: '' }; }
        },
        getCharacterName() {
            return chat.getCharacterInfo().name;
        },
        getUserName() {
            const st = getST();
            try { return String(st?.name1 || '').trim(); } catch (e) { return ''; }
        },
        getUserPersona() {
            const st = getST();
            if (!st) return { name: '', description: '' };
            const name = String(st.name1 || '').trim();
            try {
                const pu = st.powerUserSettings || {};
                const personas = pu.personas || {};
                const descs = pu.persona_descriptions || {};
                let avatarId = null;
                try { if (st.chatMetadata && st.chatMetadata.persona) avatarId = st.chatMetadata.persona; } catch (e) {}
                if (!avatarId) {
                    for (const [id, nm] of Object.entries(personas)) {
                        if (String(nm || '').trim() === name) { avatarId = id; break; }
                    }
                }
                if (!avatarId && pu.default_persona) avatarId = pu.default_persona;
                let description = '';
                if (avatarId && descs && descs[avatarId]) {
                    const d = descs[avatarId];
                    description = typeof d === 'string' ? d : String(d?.description || '');
                }
                if (!description && pu.persona_description) description = String(pu.persona_description || '');
                return { name, description: String(description || '').trim() };
            } catch (e) {
                return { name, description: '' };
            }
        },
        getRawChat() {
            const st = getST();
            return Array.isArray(st?.chat) ? st.chat : [];
        },
        getMessages() {
            const list = chat.getRawChat();
            return list.map((m, i) => ({
                message_id: i,
                name: String(m?.name || ''),
                message: String(m?.mes ?? ''),
                is_user: Boolean(m?.is_user),
                swipe_id: Number(m?.swipe_id ?? 0),
            }));
        },
        getLatestAssistantMessage() {
            const list = chat.getRawChat();
            for (let i = list.length - 1; i >= 0; i--) {
                const m = list[i];
                if (m && !m.is_user && String(m.mes ?? '').trim()) {
                    return { message_id: i, name: String(m.name || ''), message: String(m.mes ?? ''), swipe_id: Number(m.swipe_id ?? 0) };
                }
            }
            return null;
        },
        getLatestExchange() {
            const list = chat.getRawChat();
            let aiIdx = -1;
            for (let i = list.length - 1; i >= 0; i--) {
                const m = list[i];
                if (m && !m.is_user && String(m.mes ?? '').trim()) { aiIdx = i; break; }
            }
            if (aiIdx < 0) return null;
            let userIdx = -1;
            for (let i = aiIdx - 1; i >= 0; i--) {
                const m = list[i];
                if (m && m.is_user && String(m.mes ?? '').trim()) { userIdx = i; break; }
            }
            return {
                assistant: { index: aiIdx, name: String(list[aiIdx].name || ''), message: String(list[aiIdx].mes ?? '') },
                user: userIdx >= 0
                    ? { index: userIdx, name: String(list[userIdx].name || ''), message: String(list[userIdx].mes ?? '') }
                    : null,
            };
        },
        getLatestEventText() {
            const ex = chat.getLatestExchange();
            if (!ex || !ex.assistant) return '';
            const u = ex.user ? `【用户】${String(ex.user.message).slice(-1500)}\n` : '';
            return `${u}【${ex.assistant.name || '角色'}】${String(ex.assistant.message).slice(-2000)}`;
        },
        getCardDetails() {
            const st = getST();
            if (!st) return { name: '', text: '' };
            try {
                if (st.groupId) return { name: '', text: '' };
                if (st.characterId == null || !Array.isArray(st.characters)) return { name: '', text: '' };
                const ch = st.characters[st.characterId];
                const data = ch?.data && typeof ch.data === 'object' ? ch.data : (ch || {});
                const parts = [];
                const add = (label, v) => { const s = String(v || '').trim(); if (s) parts.push(`【${label}】\n${s}`); };
                add('角色名', ch?.name || data?.name || st.name2);
                add('简介', data?.description ?? ch?.description);
                add('性格', data?.personality ?? ch?.personality);
                add('场景', data?.scenario ?? ch?.scenario);
                add('开场白', data?.first_mes ?? ch?.first_mes);
                add('示例对话', data?.mes_example ?? ch?.mes_example);
                const book = data?.character_book;
                const entries = book && Array.isArray(book.entries) ? book.entries.filter(e => entryEnabled(e)) : null;
                if (entries && entries.length) {
                    const text = entries.map(e => String(e?.content || '')).filter(Boolean).join('\n');
                    if (text) parts.push(`【角色卡世界书】\n${text.slice(0, 6000)}`);
                }
                return { name: String(ch?.name || data?.name || st?.name2 || '').trim(), text: parts.join('\n\n').slice(0, 12000) };
            } catch (e) { return { name: '', text: '' }; }
        },
        async getWorldbookText(maxLen = 6000) {
            try {
                const th = globalThis.TavernHelper || globalThis.window?.TavernHelper;
                if (!th || typeof th.getWorldbook !== 'function') return '';
                const names = typeof th.getCharWorldbookNames === 'function' ? (th.getCharWorldbookNames('current') || {}) : {};
                const list = [];
                if (names.primary) list.push(names.primary);
                if (Array.isArray(names.additional)) list.push(...names.additional);
                if (!list.length) return '';
                const chunks = [];
                for (const n of list) {
                    try {
                        const entries = await th.getWorldbook(n);
                        if (Array.isArray(entries)) {
                            for (const e of entries) {
                                if (!entryEnabled(e)) continue;
                                const c = String(e?.content || '').trim();
                                if (c) chunks.push(c);
                            }
                        }
                    } catch (e) {}
                }
                return chunks.join('\n').slice(0, maxLen);
            } catch (e) { return ''; }
        },
    };

    const storage = {
        readSettingsRaw() {
            const st = getST();
            try { if (st?.extensionSettings?.[SETTINGS_SLOT]) return st.extensionSettings[SETTINGS_SLOT]; } catch (e) {}
            try { const raw = localStorage.getItem('npc_forum_settings'); if (raw) return JSON.parse(raw); } catch (e) {}
            return null;
        },
        writeSettingsRaw(obj) {
            const st = getST();
            try {
                if (st?.extensionSettings) {
                    st.extensionSettings[SETTINGS_SLOT] = obj;
                    st.saveSettingsDebounced?.();
                }
            } catch (e) {}
            try { localStorage.setItem('npc_forum_settings', JSON.stringify(obj)); } catch (e) {}
        },
        readForumsRaw() {
            const st = getST();
            try { if (st?.extensionSettings?.[FORUMS_SLOT]) return st.extensionSettings[FORUMS_SLOT]; } catch (e) {}
            try { const raw = localStorage.getItem('npc_forum_forums'); if (raw) return JSON.parse(raw); } catch (e) {}
            return null;
        },
        writeForumsRaw(obj) {
            const st = getST();
            try {
                if (st?.extensionSettings) {
                    st.extensionSettings[FORUMS_SLOT] = obj;
                    st.saveSettingsDebounced?.();
                }
            } catch (e) {}
            try { localStorage.setItem('npc_forum_forums', JSON.stringify(obj)); } catch (e) {}
        },
        readNpcLifeApi() {
            const st = getST();
            try {
                let s = null;
                try { s = st?.extensionSettings?.['npc_life_v4']?.['npclife_v4_settings']; } catch (e) {}
                if (!s) {
                    try { const raw = localStorage.getItem('npclife_v4_settings'); if (raw) s = JSON.parse(raw); } catch (e) {}
                }
                if (!s || typeof s !== 'object') return null;
                let api = s.api;
                if (s.activeApiProfileId && Array.isArray(s.apiProfiles)) {
                    const p = s.apiProfiles.find(x => x.id === s.activeApiProfileId);
                    if (p) api = p;
                }
                if (!api || typeof api !== 'object') return null;
                return {
                    apiurl: String(api.apiurl || ''),
                    key: String(api.key || ''),
                    model: String(api.model || ''),
                    direct: api.direct !== false,
                    temperature: Number(api.temperature),
                    reasoningEffort: String(api.reasoningEffort || 'default'),
                    maxTokens: Number(api.maxTokens),
                    timeoutSec: Number(api.timeoutSec),
                };
            } catch (e) { return null; }
        },
    };

    const prompt = {
        setInjection(content, depth = 2, id = PROMPT_INJECT_ID) {
            const st = getST();
            if (!st || typeof st.setExtensionPrompt !== 'function') return false;
            try {
                const types = st.extension_prompt_types || { IN_CHAT: 1 };
                const roles = st.extension_prompt_roles || { SYSTEM: 0 };
                st.setExtensionPrompt(id || PROMPT_INJECT_ID, String(content || ''), types.IN_CHAT ?? 1, depth, false, roles.SYSTEM ?? 0);
                return true;
            } catch (e) { return false; }
        },
    };

    const events = {
        on(name, handler) {
            const st = getST();
            if (st?.eventSource?.on && name) {
                st.eventSource.on(name, handler);
                return () => { try { st.eventSource.removeListener?.(name, handler); } catch (e) {} };
            }
            return () => {};
        },
        types() {
            const st = getST();
            return st?.event_types || st?.eventTypes || {
                APP_READY: 'app_ready',
                MESSAGE_RECEIVED: 'message_received',
                CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
                CHAT_CHANGED: 'chat_id_changed',
                GENERATION_STARTED: 'generation_started',
                GENERATION_ENDED: 'generation_ended',
                MESSAGE_DELETED: 'message_deleted',
                MESSAGE_EDITED: 'message_edited',
            };
        },
    };

    return { getST, toast, chat, storage, prompt, events };
}
