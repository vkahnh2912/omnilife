const http = require('node:http');
const { resolve, join } = require('node:path');
const { HttpError, fail, readJson, integer } = require('./input.cjs');
const { openStore } = require('./storage.cjs');
const { identity } = require('./identity.cjs');
const { fleet } = require('./fleet.cjs');
const { activity } = require('./activity.cjs');
const { pushWorker } = require('./push.cjs');
const { product } = require('./product.cjs');
const { dashboard } = require('./static.cjs');
const { createProviders, authProviders } = require('./auth-providers.cjs');
const { createAdminHandler } = require('./admin.cjs');

const BASE = '/v1';
const RATES = { auth: 30, pairing: 40, 'auth-send': 8 };

function createMobileServer({ databaseFile = join(__dirname, 'data', 'mobile.sqlite'),
    clock = Date.now, allowedOrigins = [], sendPush = null, providers = {}, localAdmin = false, privacyEmail } = {}) {
    const store = openStore(databaseFile);
    const identityService = identity(store, clock);
    const fleetService = fleet(store, identityService, clock);
    const eventService = activity(store, identityService, fleetService, clock);
    const handlers = [];
    const rate = new Map();
    const streams = new Map();
    const permitted = new Set(allowedOrigins);
    const handleAdmin = localAdmin ? createAdminHandler(store, clock) : null;
    const routes = {
        add(method, path, handler, rateGroup) {
            const keys = [];
            const expression = BASE + path.replace(/:([A-Za-z]+)/g, (_, name) => {
                keys.push(name);
                return '([a-f0-9-]{36})';
            });
            handlers.push({ method, path: new RegExp('^' + expression + '$'), handler, rateGroup, keys });
        },
    };
    routes.add('GET', '/health', () => ({ ok: true, apiVersion: 1 }));
    identityService.register(routes);
    fleetService.register(routes);
    eventService.register(routes);
    const productService = product(store, identityService, clock);
    productService.register(routes);
    const accessProviders = authProviders(store, identityService, clock, providers);
    accessProviders.register(routes);

    function send(res, status, content) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(content));
    }

    function checkLimit(req, group) {
        if (!group) return;
        const key = group + ':' + req.socket.remoteAddress;
        const now = clock();
        let entry = rate.get(key);
        if (!entry || entry.until <= now) {
            if (rate.size >= 10_000) fail(429, 'rate_limited', 'Vui lòng thử lại sau.');
            entry = { until: now + 60_000, hits: 0 };
            rate.set(key, entry);
        }
        if (++entry.hits > RATES[group]) fail(429, 'rate_limited', 'Bạn thử quá nhiều lần. Chờ một phút.');
    }

    function stream(res, snapshot, workspaceId) {
        const total = [...streams.values()].reduce((count, list) => count + list.size, 0);
        const clients = streams.get(workspaceId) ?? new Set();
        if (total >= 100 || clients.size >= 20) fail(429, 'stream_limit', 'Đã đủ kết nối bản đồ trực tiếp.');
        const initial = snapshot();
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'X-Accel-Buffering': 'no', 'Cache-Control': 'no-store, no-transform',
        });
        function write(value) {
            res.write('event: fleet\n' + 'data: ' + JSON.stringify(value) + '\n\n');
        }
        write(initial);
        const timer = setInterval(() => {
            if (res.writableLength > 1024 * 1024) return res.end();
            try {
                const next = snapshot();
                if (next) write(next);
                else res.end();
            } catch {
                res.end();
            }
        }, 3000);
        clients.add(res);
        streams.set(workspaceId, clients);
        res.on('close', () => {
            clearInterval(timer);
            clients.delete(res);
            if (!clients.size) streams.delete(workspaceId);
        });
    }

    const server = http.createServer({ requestTimeout: 25_000, headersTimeout: 10_000 }, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        try {
            const url = new URL(req.url, 'http://localhost');
            if (handleAdmin && (url.pathname === '/admin' || url.pathname.startsWith('/admin/') ||
                url.pathname.startsWith('/v1/system-admin/'))) {
                return await handleAdmin(req, res);
            }
            const origin = req.headers.origin;
            if (origin && origin !== 'http://' + req.headers.host && !permitted.has(origin)) fail(403, 'origin_not_allowed', 'Nguồn web chưa được cho phép.');
            if (origin) {
                res.setHeader('Access-Control-Allow-Origin', origin);
                res.setHeader('Vary', 'Origin');
            }
            if (req.method === 'OPTIONS' && origin) {
                res.writeHead(204, {
                    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
                    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
                    'Access-Control-Max-Age': '600',
                });
                return res.end();
            }
            if (dashboard(req, res, url.pathname, privacyEmail)) return;
            for (const route of handlers) {
                if (req.method !== route.method) continue;
                const matched = route.path.exec(url.pathname);
                if (!matched) continue;
                checkLimit(req, route.rateGroup);
                const params = Object.fromEntries(route.keys.map((key, index) => [key, matched[index + 1]]));
                let status = 200;
                let body;
                const result = await route.handler({ req, url, params, body: () => body ??= readJson(req),
                    created(value) { status = 201; return value; },
                    empty() { res.writeHead(204); res.end(); },
                    stream(snapshot, workspaceId) { stream(res, snapshot, workspaceId); },
                    file(mime, bytes) {
                        res.writeHead(200, { 'Content-Type': mime, 'Content-Length': bytes.length });
                        res.end(bytes);
                    },
                });
                if (!res.headersSent) send(res, status, result);
                return;
            }
            fail(404, 'route_not_found', 'Không có API này.');
        } catch (error) {
            if (res.headersSent) return res.destroy();
            if (res.destroyed) return;
            if (error instanceof HttpError) {
                return send(res, error.status, { error: { code: error.code, message: error.message } });
            }
            console.error('OmniLife request:', error.name, error.code ?? '');
            send(res, 500, { error: { code: 'internal_error', message: 'Backend chưa xử lý được yêu cầu.' } });
        }
    });

    function maintenance() {
        const now = clock();
        for (const [key, entry] of rate) if (entry.until <= now) rate.delete(key);
        store.transaction(() => {
            store.run('DELETE FROM sessions WHERE expires_at<=?', now);
            store.run('DELETE FROM invitations WHERE expires_at<=?', now);
            store.run('DELETE FROM event_photos WHERE expires_at<=?', now);
            productService.maintenance();
            accessProviders.maintenance(now);
        });
    }
    maintenance();
    const cleanup = setInterval(maintenance, 60_000);
    cleanup.unref();
    const worker = pushWorker(store, sendPush, clock);
    return {
        server,
        async close() {
            clearInterval(cleanup);
            await worker.close();
            for (const clients of streams.values()) for (const client of clients) client.end();
            await new Promise((done) => server.close(done));
            store.close();
        },
    };
}

if (require.main === module) {
    const { googlePush } = require('./push.cjs');
    const host = process.env.MOBILE_HOST || '127.0.0.1';
    const app = createMobileServer({
        providers: createProviders(),
        databaseFile: process.env.MOBILE_DB ? resolve(process.env.MOBILE_DB) : undefined,
        allowedOrigins: process.env.MOBILE_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean),
        sendPush: process.env.FCM_PROJECT_ID ? googlePush(process.env.FCM_PROJECT_ID) : null,
        localAdmin: host === '127.0.0.1' && process.env.MOBILE_LOCAL_ADMIN !== '0',
        privacyEmail: process.env.MOBILE_PRIVACY_EMAIL,
    });
    const port = integer(Number(process.env.MOBILE_PORT ?? process.env.PORT ?? 8787), 'MOBILE_PORT', 1, 65535);
    app.server.listen(port, host, () => console.log('OmniLife Mobile API at http://' + host + ':' + port + BASE));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); });
}

module.exports = { createMobileServer };

