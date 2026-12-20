import { SETTINGS_SLOT, PROMPT_INJECT_ID } from './constants.js';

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
            const st = getST();
            return Boolean(st?.groupId);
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
        getCharacterName() {
            const st = getST();
            if (!st) return '';
            try {
                if (st.groupId) {
                    const latest = chat.getLatestAssistantMessage();
                    return String(latest?.name || st.name2 || '').trim();
                }
                if (st.characterId == null) return '';
                const ch = st.characters ? st.characters[st.characterId] : null;
                return String(ch?.name || st.name2 || '').trim();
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
        readChatMeta(key) {
            const st = getST();
            try { if (st?.chatMetadata && st.chatMetadata[key] !== undefined) return st.chatMetadata[key]; } catch (e) {}
            const cid = chat.currentChatId();
            if (cid) {
                try { const raw = localStorage.getItem(`npc_forum_${key}_${cid}`); if (raw) return JSON.parse(raw); } catch (e) {}
            }
            return null;
        },
        writeChatMeta(key, value) {
            const st = getST();
            try {
                if (st?.chatMetadata) {
                    st.chatMetadata[key] = value;
                    try { st.saveMetadata?.(); } catch (e) {}
                    return true;
                }
            } catch (e) {}
            const cid = chat.currentChatId();
            if (cid) {
                try { localStorage.setItem(`npc_forum_${key}_${cid}`, JSON.stringify(value)); return true; } catch (e) {}
            }
            return false;
        },
    };

    const prompt = {
        setInjection(content, depth = 2) {
            const st = getST();
            if (!st || typeof st.setExtensionPrompt !== 'function') return false;
            try {
                const types = st.extension_prompt_types || { IN_CHAT: 1 };
                const roles = st.extension_prompt_roles || { SYSTEM: 0 };
                st.setExtensionPrompt(PROMPT_INJECT_ID, String(content || ''), types.IN_CHAT ?? 1, depth, false, roles.SYSTEM ?? 0);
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
