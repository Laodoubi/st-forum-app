export const PLUGIN_NAME = 'NPC 论坛 · Forum App';
export const VERSION = '2.2.0';
export const SETTINGS_SLOT = 'npc_forum';
export const FORUMS_SLOT = 'npc_forum_forums';
export const PROMPT_INJECT_ID = 'NPC_FORUM_RULES';
export const PROMPT_MEMORY_ID = 'NPC_FORUM_MEMORY';
export const DEFAULT_APP_NAME = '妈妈论坛';

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    autoPost: true,
    autoPostInterval: 1,
    autoInit: true,
    injectRules: false,
    appName: DEFAULT_APP_NAME,
    userAccount: {
        nickname: '',
        handle: '',
    },
    api: {
        mode: 'direct', // 'direct' = 浏览器直连（同 NPC Life 默认）；'relay' = 酒馆后端转发
        apiurl: '',
        key: '',
        model: '',
        temperature: 0.5,
        thinking: 'off', // off | default | low | medium | high | max
        maxTokens: 4096,
        timeoutSec: 180,
    },
});
