const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { openStore } = require('./storage.cjs');
const { DAY, HOUR } = require('./input.cjs');
const { createAdminServer, setAdministrator } = require('./admin.cjs');
const { createMobileServer } = require('./server.cjs');

test('system owner can review accounts with a separate local-only session', async (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'omnilife-admin-'));
    const databaseFile = join(directory, 'test.sqlite');
    const clock = () => 1_798_000_000_000;
    const store = openStore(databaseFile);
    await setAdministrator(store, 'owner', 'example-owner-password');
    store.close();
    const mobile = createMobileServer({ databaseFile, clock });
    const localMobile = createMobileServer({ databaseFile, clock, localAdmin: true });
    const admin = createAdminServer({ databaseFile, clock });
    t.after(async () => {
        await Promise.all([mobile.close(), localMobile.close(), admin.close()]);
        rmSync(directory, { recursive: true, force: true });
    });
    const [mobileOrigin, origin, localOrigin] = await Promise.all([mobile.server, admin.server, localMobile.server].map(async (server) => {
        const ready = once(server, 'listening');
        server.listen(0, '127.0.0.1');
        await ready;
        return 'http://127.0.0.1:' + server.address().port;
    }));
    const create = async (name, role, mode) => {
        const response = await fetch(mobileOrigin + '/v1/auth/register', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, role, mode, email: role + '@example.test', password: 'example-user-password' }),
        });
        assert.equal(response.status, 201);
        return response.json();
    };
    const parent = await create('Parents', undefined, 'family');
    await create('Manager', 'manager', 'driver');
    const group = await fetch(mobileOrigin + '/v1/workspaces', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + parent.token },
        body: JSON.stringify({ kind: 'family', name: 'Our Family' }),
    });
    assert.equal(group.status, 201);
    const family = await group.json();
    const today = Math.floor((clock() + 7 * HOUR) / DAY) * DAY - 7 * HOUR;
    const observed = today - DAY + 12 * HOUR;
    const eventStore = openStore(databaseFile);
    try {
        for (const input of [
            { type: 'study.phone_detected', at: observed },
            { type: 'study.phone_detected', at: observed + HOUR },
            { type: 'study.permission_decided', at: observed, detail: { approved: true } },
            { type: 'study.phone_detected', at: observed - 7 * DAY },
            { type: 'driver.warning', at: observed, detail: { level: 'high' } },
            { type: 'driver.warning', at: observed, detail: { level: 'early' } },
            { type: 'driver.rest_started', at: observed },
            { type: 'driver.warning', at: clock() + HOUR, detail: { level: 'high' } },
        ]) eventStore.event({ workspaceId: family.id, ...input });
    } finally {
        eventStore.close();
    }
    const api = (path, options) => fetch(origin + '/admin/api' + path, options);
    assert.equal((await api('/accounts')).status, 401);
    assert.equal((await api('/accounts', { headers: { Authorization: 'Bearer ' + parent.token } })).status, 401);
    assert.equal((await api('/accounts', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(mobileOrigin + '/admin/api/accounts')).status, 404);
    const loginPage = await fetch(localOrigin + '/admin', { redirect: 'manual' });
    assert.equal(loginPage.status, 200);
    assert.match(await loginPage.text(), /Đăng nhập quản trị/);
    assert.equal((await fetch(localOrigin + '/admin/admin.js')).status, 200);
    assert.equal((await fetch(localOrigin + '/admin/api/accounts')).status, 401);
    assert.equal((await fetch(localOrigin + '/admin', { headers: { 'X-Forwarded-For': '192.0.2.10' } })).status, 403);
    const login = (header, password) => api('/login', {
        method: 'POST', headers: { Origin: header, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password }),
    });
    assert.equal((await login('https://outside.example', 'example-owner-password')).status, 403);
    assert.equal((await login(origin, 'bad password')).status, 401);
    const signed = await login(origin, 'example-owner-password');
    assert.equal(signed.status, 200);
    const cookie = signed.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    const headers = { Cookie: cookie.split(';')[0] };
    const result = await (await api('/accounts?role=parent&q=parents&group=ready&page=20', { headers })).json();
    assert.equal(result.page, 1);
    assert.equal(result.total, 1);
    assert.equal(result.summary.total, 2);
    assert.equal(result.summary.inGroup, 1);
    assert.equal(result.summary.recent, 2);
    assert.equal(result.accounts[0].id, parent.user.id);
    assert.equal(result.accounts[0].role, 'parent');
    assert.equal(Object.hasOwn(result.accounts[0], 'password'), false);
    const detail = await (await api('/accounts/' + parent.user.id, { headers })).json();
    assert.deepEqual(detail.groups.map((entry) => entry.name), ['Our Family']);
    assert.equal((await api('/logout', { method: 'POST', headers: { ...headers, Origin: origin } })).status, 200);
    assert.equal((await api('/accounts', { headers })).status, 401);
    const localLogin = await fetch(localOrigin + '/admin/api/login', {
        method: 'POST', headers: { Origin: localOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: 'example-owner-password' }),
    });
    assert.equal(localLogin.status, 200);
    const localCookie = localLogin.headers.get('set-cookie').split(';')[0];
    const localAccounts = await fetch(localOrigin + '/admin/api/accounts', { headers: { Cookie: localCookie } });
    assert.equal(localAccounts.status, 200);
    assert.equal((await localAccounts.json()).summary.total, 2);
    const webAnalytics = localOrigin + '/admin/api/analytics?days=14';
    assert.equal((await fetch(webAnalytics)).status, 401);
    const webData = await (await fetch(webAnalytics, { headers: { Cookie: localCookie } })).json();
    assert.equal(webData.daily.length, 14);
    assert.equal(webData.current.phones, 3);
    const workspaceURL = localOrigin + '/admin/api/workspaces';
    assert.equal((await fetch(workspaceURL)).status, 401);
    const workspaceData = await fetch(workspaceURL + '?kind=family&q=Our', {
        headers: { Cookie: localCookie },
    }).then((res) => res.json());
    assert.equal(workspaceData.total, 1);
    assert.equal(workspaceData.groups[0].id, family.id);
    const groupDetails = await fetch(workspaceURL + '/' + family.id, {
        headers: { Cookie: localCookie },
    }).then((res) => res.json());
    assert.deepEqual(groupDetails.members, [{ name: 'Parents', role: 'parent' }]);
    assert.equal(Object.hasOwn(groupDetails, 'photos'), false);
    for (const rolePath of ['bo-me', 'tai-xe', 'chu-doi-xe']) {
        const route = await fetch(localOrigin + '/dashboard/' + rolePath);
        assert.equal(route.status, 200);
        assert.match(await route.text(), /id="role-summary"/);
    }
    const endpoint = localOrigin + '/v1/system-admin/';
    assert.equal((await fetch(endpoint + 'analytics', {
        headers: { Authorization: 'Bearer ' + parent.token },
    })).status, 401);
    assert.equal((await fetch(endpoint + 'accounts', { headers: { Cookie: localCookie } })).status, 401);
    const nativeLogin = await fetch(endpoint + 'login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', password: 'example-owner-password' }),
    });
    assert.equal(nativeLogin.status, 200);
    const { token } = await nativeLogin.json();
    assert.match(token, /^omn_/);
    const nativeHeaders = { Authorization: 'Bearer ' + token };
    const analytics = await fetch(endpoint + 'analytics?days=7', { headers: nativeHeaders });
    assert.equal(analytics.status, 200);
    const results = await analytics.json();
    assert.equal(results.daily.length, 7);
    assert.equal(results.daily[5].phones, 2);
    assert.equal(results.daily[5].date, new Date(observed + 7 * HOUR).toISOString().slice(0, 10));
    assert.equal(results.current.phones, 2);
    assert.equal(results.previous.phones, 1);
    assert.equal(results.current.approved, 1);
    assert.equal(results.current.early, 1);
    assert.equal(results.current.high, 1);
    assert.equal(results.current.rests, 1);
    assert.equal((await fetch(endpoint + 'analytics?days=14', { headers: nativeHeaders }).then((r) => r.json())).current.phones, 3);
    assert.equal((await fetch(endpoint + 'analytics?days=500', { headers: nativeHeaders })).status, 400);
    const removed = await fetch(endpoint + 'accounts/' + parent.user.id + '/revoke-sessions', {
        method: 'POST', headers: nativeHeaders,
    });
    assert.deepEqual(await removed.json(), { revoked: 1 });
    assert.equal((await fetch(mobileOrigin + '/v1/me', {
        headers: { Authorization: 'Bearer ' + parent.token },
    })).status, 401);
    assert.equal((await fetch(endpoint + 'logout', { method: 'POST', headers: nativeHeaders })).status, 200);
    assert.equal((await fetch(endpoint + 'accounts', { headers: nativeHeaders })).status, 401);
});
