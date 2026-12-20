import { eventSource, event_types, getContext } from 'sillytavern/script';
import { extractPosts, addPost } from './src/parser.js';
import { getAppName } from './src/storage.js';
import { buildFloatBtn, refresh } from './src/ui.js';

const $ = window.jQuery;
const toastr = window.toastr;

function handleMessage() {
    const ctx = getContext();
    const chat = ctx.chat;
    if (!chat || !chat.length) return;
    const last = chat[chat.length - 1];
    if (!last || last.is_user) return;
    const posts = extractPosts(last.mes || '');
    if (!posts.length) return;

    posts.forEach(addPost);

    const $last = $('#chat .mes').last();
    $last.find('pre').each(function () {
        const t = ($(this).find('code').text() || $(this).text() || '');
        if (t.includes('"author"') && t.includes('"body"')) {
            $(this).replaceWith('<div class="st-forum-sync">📱 已同步发布到「' + getAppName() + '」论坛</div>');
        }
    });

    refresh();
    toastr?.info?.('📱 新帖子已发布到论坛');
}

eventSource.on(event_types.MESSAGE_RECEIVED, handleMessage);
$(function () { buildFloatBtn(); });
