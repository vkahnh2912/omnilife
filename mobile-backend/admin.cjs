const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { openStore } = require('./storage.cjs');
const { DAY, HOUR, HttpError, fail, readJson, integer, secret, digest, bearer, hashPassword, verifyPassword } = require('./input.cjs');
const { analytics } = require('./admin-analytics.cjs');
const { workspaceList, workspaceDetail } = require('./admin-workspaces.cjs');

const localHost = '127.0.0.1';
const cookieName = 'omnilife_system_admin';
const cookieScope = 'Path=/admin/; HttpOnly; SameSite=Strict';
const nativePrefix = '/v1/system-admin/';
const sessionSeconds = 8 * HOUR / 1000;
const pageSize = 20;
const roles = ['parent', 'manager', 'driver', 'legacy'];
const defaultDatabase = join(__dirname, 'data', 'mobile.sqlite');
const assets = {
    '/admin/': ['index.html', 'text/html; charset=utf-8'],
    '/admin/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
    '/admin/admin.css': ['admin.css', 'text/css; charset=utf-8'],
};
const accountRows = `SELECT u.id, u.name, CASE WHEN u.email LIKE '%@login.invalid' THEN NULL ELSE u.email END AS email,
    COALESCE(r.role, (SELECT CASE WHEN COUNT(DISTINCT m.role)=1 THEN MIN(m.role) END
        FROM members m WHERE m.user_id=u.id), 'legacy') AS role, u.created_at AS createdAt,
    p.subject AS phone, g.user_id IS NOT NULL AS google,
    (SELECT COUNT(*) FROM members m WHERE m.user_id=u.id) AS groups
    FROM users u LEFT JOIN account_roles r ON r.user_id=u.id
    LEFT JOIN auth_identities p ON p.user_id=u.id AND p.provider='phone'
    LEFT JOIN auth_identities g ON g.user_id=u.id AND g.provider='google'`;

async function setAdministrator(store, username, password) {
    if (!/^[a-z0-9_.-]{3,40}$/.test(username || '') || typeof password !== 'string' ||
        password.length < 6 || password.length > 128 || /[\u0000-\u001f]/.test(password)) {
        throw new Error('Tên đăng nhập từ 3 đến 40 ký tự và mật khẩu từ 6 đến 128 ký tự.');
    }
    const hash = await hashPassword(password);
    store.transaction(() => {
        store.run('INSERT INTO system_admins VALUES (?,?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash',
            username, hash);
        store.run('DELETE FROM system_admin_sessions WHERE username=?', username);
    });
}

function createAdminHandler(store, clock) {
    const { get, run, all } = store;
    let attemptWindow = { until: 0, used: 0 };

    function tokenHash(req) {
        const cookies = req.headers.cookie || '';
        const match = new RegExp('(?:^|;\\s*)' + cookieName + '=(oma_[A-Za-z0-9_-]{43})(?:;|$)').exec(cookies);
        return match ? digest(match[1]) : '';
    }

    function requireAdmin(hash) {
        const row = get('SELECT username FROM system_admin_sessions WHERE token_hash=? AND expires_at>?',
            hash, clock());
        if (!row) fail(401, 'admin_required', 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập.');
        return row.username;
    }

    function accounts(params) {
        const query = (params.get('q') || '').trim().slice(0, 100);
        const role = params.get('role') || '';
        const status = params.get('group') || '';
        const requestedPage = integer(Number(params.get('page') ?? 1), 'page', 1, 1000000);
        if (role && !roles.includes(role)) fail(400, 'invalid_role', 'Vai trò chưa hợp lệ.');
        if (status && !['ready', 'pending'].includes(status)) fail(400, 'invalid_status', 'Trạng thái chưa hợp lệ.');
        const filters = [];
        const args = [];
        if (query) {
            filters.push('(' + ['name', 'email', 'phone'].map((field) => `instr(lower(${field}),lower(?))>0`).join(' OR ') + ')');
            args.push(query, query, query.startsWith('0') ? '+84' + query.slice(1) : query);
        }
        if (role) { filters.push('role=?'); args.push(role); }
        if (status) filters.push(status === 'ready' ? 'groups>0' : 'groups=0');
        const where = filters.length ? ' WHERE ' + filters.join(' AND ') : '';
        const accountsQuery = '(' + accountRows + ')';
        return store.transaction(() => {
            const total = get('SELECT COUNT(*) AS total FROM ' + accountsQuery + where, ...args).total;
            const pages = Math.max(1, Math.ceil(total / pageSize));
            const page = Math.min(pages, requestedPage);
            const result = all('SELECT * FROM ' + accountsQuery + where + ' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?',
                ...args, pageSize, (page - 1) * pageSize);
            const summary = get(`SELECT COUNT(*) AS total,
                COUNT(CASE WHEN groups>0 THEN 1 END) AS inGroup,
                COUNT(CASE WHEN createdAt>=? THEN 1 END) AS recent FROM ` + accountsQuery, clock() - 7 * DAY);
            const waiting = get('SELECT COUNT(*) AS total FROM driver_activations WHERE expires_at>?', clock()).total;
            return { accounts: result, total, page, pages, pageSize, summary: { ...summary, waiting } };
        });
    }

    function reply(res, status, value) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(value));
    }

    async function signIn(req, mobile) {
        const now = clock();
        if (now >= attemptWindow.until) attemptWindow = { until: now + 15 * 60_000, used: 0 };
        if (attemptWindow.used >= 8) fail(429, 'rate_limited', 'Bạn thử đăng nhập quá nhiều lần. Vui lòng đợi 15 phút.');
        const currentWindow = attemptWindow;
        currentWindow.used++;
        const { username, password } = await readJson(req);
        const row = typeof username === 'string'
            ? get('SELECT * FROM system_admins WHERE username=?', username.toLowerCase().trim()) : null;
        if (typeof password !== 'string' || password.length > 128 ||
            !await verifyPassword(password, row?.password_hash) ||
            row.password_hash !== get('SELECT password_hash FROM system_admins WHERE username=?', row.username)?.password_hash) {
            fail(401, 'invalid_admin', 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
        }
        currentWindow.used = 0;
        const token = secret(mobile ? 'omn_' : 'oma_');
        const expiresAt = clock() + sessionSeconds * 1000;
        store.transaction(() => {
            run('DELETE FROM system_admin_sessions WHERE expires_at<=? OR token_hash=?', clock(), mobile ? '' : tokenHash(req));
            run('INSERT INTO system_admin_sessions VALUES (?,?,?)', digest(token), row.username, expiresAt);
        });
        return { token, expiresAt, username: row.username };
    }

    return async function handleAdmin(req, res) {
        const origin = 'http://' + localHost + ':' + req.socket.localPort;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
        try {
            const url = new URL(req.url, origin);
            const mobile = url.pathname.startsWith(nativePrefix);
            const mobileHost = '10.0.2.2:' + req.socket.localPort;
            const expectedHost = req.headers.host === origin.slice(7);
            const accessAllowed = mobile
                ? (expectedHost || req.headers.host === mobileHost) && !req.headers.origin && !req.headers['sec-fetch-site']
                : expectedHost && (!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) &&
                    (req.method !== 'POST' || req.headers.origin === origin);
            if (req.socket.localAddress !== localHost || req.socket.remoteAddress !== localHost ||
                req.headers.forwarded || req.headers['x-forwarded-for'] || !accessAllowed) {
                fail(403, 'local_only', 'Trang quản trị chỉ mở trên máy chạy OmniLife.');
            }
            const path = mobile ? '/admin/api/' + url.pathname.slice(nativePrefix.length)
                : url.pathname === '/admin' ? '/admin/' : url.pathname;
            const method = req.method;
            if (method === 'GET' && path === '/') {
                res.writeHead(302, { Location: '/admin/' });
                return res.end();
            }
            if (['GET', 'HEAD'].includes(method) && Object.hasOwn(assets, path)) {
                const [file, mime] = assets[path];
                res.writeHead(200, { 'Content-Type': mime });
                return res.end(method === 'HEAD' ? undefined : readFileSync(join(__dirname, 'admin', file)));
            }
            if (method === 'POST' && path === '/admin/api/login') {
                const signed = await signIn(req, mobile);
                if (mobile) return reply(res, 200, signed);
                res.setHeader('Set-Cookie', `${cookieName}=${signed.token}; ${cookieScope}; Max-Age=${sessionSeconds}`);
                return reply(res, 200, { username: signed.username });
            }
            if (!path.startsWith('/admin/api/')) fail(404, 'not_found', 'Không tìm thấy trang.');
            const hash = mobile ? bearer(req, 'omn_') : tokenHash(req);
            const username = requireAdmin(hash);
            if (method === 'POST' && path === '/admin/api/logout') {
                run('DELETE FROM system_admin_sessions WHERE token_hash=?', hash);
                if (!mobile) res.setHeader('Set-Cookie', `${cookieName}=; ${cookieScope}; Max-Age=0`);
                return reply(res, 200, { ok: true });
            }
            if (method === 'GET' && path === '/admin/api/session') return reply(res, 200, { username });
            if (method === 'GET' && path === '/admin/api/accounts') return reply(res, 200, accounts(url.searchParams));
            if (method === 'GET' && path === '/admin/api/analytics') {
                return reply(res, 200, analytics(store, clock(), Number(url.searchParams.get('days') ?? 7)));
            }
            if (method === 'GET' && path === '/admin/api/workspaces') {
                return reply(res, 200, workspaceList(store, url.searchParams, clock()));
            }
            const workspace = /^\/admin\/api\/workspaces\/([a-f0-9-]{36})$/.exec(path)?.[1];
            if (method === 'GET' && workspace) return reply(res, 200, workspaceDetail(store, workspace, clock()));
            const revoke = /^\/admin\/api\/accounts\/([a-f0-9-]{36})\/revoke-sessions$/.exec(path)?.[1];
            if (method === 'POST' && revoke) {
                const removed = store.transaction(() => {
                    if (!get('SELECT id FROM users WHERE id=?', revoke)) fail(404, 'account_not_found', 'Không tìm thấy tài khoản.');
                    run('DELETE FROM push_tokens WHERE user_id=?', revoke);
                    return run('DELETE FROM sessions WHERE user_id=?', revoke).changes;
                });
                return reply(res, 200, { revoked: removed });
            }
            const id = /^\/admin\/api\/accounts\/([a-f0-9-]{36})$/.exec(path)?.[1];
            if (method === 'GET' && id) {
                const user = get('SELECT * FROM (' + accountRows + ') WHERE id=?', id);
                if (!user) fail(404, 'account_not_found', 'Không tìm thấy tài khoản.');
                const groups = all('SELECT w.name,w.kind,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id ' +
                    'WHERE m.user_id=? ORDER BY w.name', id);
                return reply(res, 200, { user, groups });
            }
            fail(404, 'not_found', 'Không tìm thấy trang.');
        } catch (error) {
            if (res.headersSent) return res.destroy();
            if (res.destroyed) return;
            if (error instanceof HttpError) return reply(res, error.status, { message: error.message });
            console.error('OmniLife admin:', error.name, error.code ?? '');
            reply(res, 500, { message: 'Chưa tải được dữ liệu. Vui lòng thử lại.' });
        }
    };
}

function createAdminServer({ databaseFile = defaultDatabase, clock = Date.now } = {}) {
    const store = openStore(databaseFile);
    const server = createServer({ requestTimeout: 15_000 }, createAdminHandler(store, clock));
    return { server, close: () => new Promise((done) => server.close(() => { store.close(); done(); })) };
}

async function main() {
    const databaseFile = process.env.MOBILE_DB ? resolve(process.env.MOBILE_DB) : defaultDatabase;
    if (process.argv[2] === '--set-account') {
        const store = openStore(databaseFile);
        const password = process.env.OMNILIFE_ADMIN_SETUP_PASSWORD;
        delete process.env.OMNILIFE_ADMIN_SETUP_PASSWORD;
        try { await setAdministrator(store, process.argv[3], password); }
        finally { store.close(); }
        console.log('Đã lưu tài khoản quản trị cục bộ.');
        return;
    }
    const port = integer(Number(process.env.OMNILIFE_ADMIN_PORT ?? 8789), 'port', 1, 65535);
    const app = createAdminServer({ databaseFile });
    app.server.listen(port, localHost, () => console.log('OmniLife Admin: http://' + localHost + ':' + port + '/admin/'));
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { createAdminHandler, createAdminServer, setAdministrator };
