export const PLUGIN_NAME = 'NPC 论坛 · Forum App';
export const VERSION = '2.0.0';
export const SETTINGS_SLOT = 'npc_forum';
export const CHAT_META_KEY = 'npc_forum';
export const PROMPT_INJECT_ID = 'NPC_FORUM_RULES';
export const DEFAULT_APP_NAME = '妈妈论坛';

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    autoPost: true,
    autoPostInterval: 1,
    injectRules: false,
    appName: DEFAULT_APP_NAME,
});
