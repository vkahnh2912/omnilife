export function readTelegramToken(text) {
    const clean = text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
    const format = /(?:^|[^A-Za-z0-9_:-])(\d{5,16}:[A-Za-z0-9_-]{20,128})(?![A-Za-z0-9_:-])/g;
    const tokens = new Set(Array.from(clean.matchAll(format), ([, token]) => token));
    return tokens.size === 1 ? tokens.values().next().value : '';
}

export async function connectTelegramBot(workspace, token, code, signal, onBot) {
    async function request(endpoint, body) {
        const response = await fetch('/api/' + workspace + '/telegram-' + endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        });
        if (response.status === 405) return { reason: 'old_server' };
        const result = await response.json();
        signal.throwIfAborted();
        return result;
    }

    const bot = await request('bot', { token });
    if (!bot.username) return bot;
    onBot(bot.username);
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
        signal.throwIfAborted();
        const result = await request('pair', { token, code });
        if (result.paired || !['code_not_found', 'cooldown'].includes(result.reason)) return result;
        await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return { reason: 'expired' };
}
