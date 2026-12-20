import { getData, saveData } from './storage.js';

export function extractPosts(text) {
    const out = [];
    const re = /```forum\s*([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
        try { out.push(JSON.parse(m[1].trim())); } catch (e) {}
    }
    return out;
}

export function addPost(data) {
    const d = getData();
    const post = {
        id: Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        author: data.author || '匿名',
        handle: data.handle || '@anon',
        title: data.title || '',
        body: data.body || '',
        media: Array.isArray(data.media) ? data.media : [],
        comments: Array.isArray(data.comments) ? data.comments : [],
        likes: data.likes,
        forwards: data.forwards,
        time: Date.now(),
    };
    d.posts.unshift(post);
    saveData(d);
    return post;
}
