const assert = require('node:assert/strict');
const { mkdtempSync, unlinkSync, rmdirSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { createMobileServer } = require('./server.cjs');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP0kAAAAASUVORK5CYII=';
const PASSWORD = 'test-only-passphrase';

async function harness(testContext, options = {}) {
    let now = 1_798_000_000_000;
    let app;
    let base;
    async function restart() {
        if (app) await app.close();
        app = createMobileServer({ databaseFile: ':memory:', ...options, clock: () => now });
        app.server.listen(0, '127.0.0.1');
        await once(app.server, 'listening');
        base = 'http://127.0.0.1:' + app.server.address().port + '/v1';
    }
    await restart();
    testContext.after(() => app.close());
    async function request(method, path, token, body, status = 200) {
        const response = await fetch(base + path, {
            method,
            headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!response.headers.get('content-type')?.includes('application/json')) {
            assert.equal(response.status, status);
            return Buffer.from(await response.arrayBuffer());
        }
        const value = await response.json();
        assert.equal(response.status, status, method + ' ' + path + ' → ' + JSON.stringify(value));
        return value;
    }
    function createUser(name, mode = 'driver') {
        return request('POST', '/auth/register', '', { name, mode, email: name + '@example.test', password: PASSWORD }, 201);
    }
    async function createGroup(owner, kind) {
        const group = await request('POST', '/workspaces', owner.token, { name: 'Team ' + kind, kind }, 201);
        return '/workspaces/' + group.id;
    }
    async function invite(group, owner, user, role) {
        const { code } = await request('POST', group + '/invitations', owner.token, { role }, 201);
        await request('POST', '/invitations/accept', user.token, { code });
        await request('POST', '/invitations/accept', user.token, { code }, 404);
    }
    async function pair(group, owner, kind, vehicleId) {
        const d = await request('POST', group + '/devices', owner.token, { label: 'Camera ' + kind, kind, vehicleId }, 201);
        const device = await request('POST', '/devices/pair', '', { code: d.code });
        await request('POST', '/devices/pair', '', { code: d.code }, 404);
        return device;
    }
    return { request, createUser, createGroup, invite, pair, restart,
        tick(ms) { now += ms; return now; }, now: () => now, url: (path) => base + path };
}

test('Google identity preserves the account role and requires explicit linking', async (t) => {
    const googleProfiles = new Map([
        ['google-new-parent-token', { sub: 'parent-sub', email: 'new@example.test', email_verified: true, name: 'New Parent' }],
        ['google-existing-token', { sub: 'existing-sub', email: 'existing@example.test', email_verified: true }],
        ['google-new-driver-token', { sub: 'driver-sub', email: 'new-driver@example.test', email_verified: true }],
        ['google-unverified-token', { sub: 'unknown-sub', email: 'unknown@example.test', email_verified: false }],
    ]);
    const google = { clientId: 'test.apps.googleusercontent.com', verify: async (token) => googleProfiles.get(token) };
    const { request } = await harness(t, { providers: { google } });
    const post = (idToken, role, status, token, register = false) =>
        request('POST', '/auth/google', token, { idToken, role, link: Boolean(token), register }, status);
    assert.deepEqual(await request('GET', '/auth/config'), {
        googleClientId: google.clientId, phone: false, emailReset: false,
    });
    await post('google-unverified-token', 'manager', 401);
    await post('google-new-driver-token', 'driver', 403);
    await post('google-new-parent-token', 'parent', 404);
    const parent = await post('google-new-parent-token', 'parent', 201, '', true);
    const returning = await post('google-new-parent-token', 'manager', 200);
    assert.equal(returning.user.id, parent.user.id);
    assert.equal(returning.user.role, 'parent');
    assert.equal(returning.user.googleLinked, true);
    await request('POST', '/workspaces', returning.token, { name: 'Unauthorized fleet', kind: 'fleet' }, 403);
    const existing = await request('POST', '/auth/register', '', {
        name: 'Existing', email: 'existing@example.test', mode: 'driver', role: 'manager', password: PASSWORD,
    }, 201);
    await post('google-existing-token', 'parent', 409);
    await post('google-existing-token', 'parent', 409, parent.token);
    assert.deepEqual(await post('google-existing-token', 'parent', 200, existing.token), { linked: true });
    const linked = await post('google-existing-token', 'parent', 200);
    assert.equal(linked.user.id, existing.user.id);
    assert.equal(linked.user.role, 'manager');
});

test('SMS verifies a normalized number, blocks reuse and scopes linking to the account', async (t) => {
    const issued = [];
    const approved = new Set();
    const sms = {
        async start(phone) { issued.push(phone); return String(issued.length); },
        async check(upstream, code) {
            if (code !== '934621' || approved.has(upstream)) return false;
            approved.add(upstream);
            return true;
        },
    };
    const { request, tick, createUser } = await harness(t, { providers: { sms } });
    const start = (phone, token, status) =>
        request('POST', '/auth/phone/start', token, { phone, link: Boolean(token) }, status);
    const verify = (challengeId, code, role, status, token, register = false) =>
        request('POST', '/auth/phone/verify', token, {
            challengeId, code, role, link: Boolean(token), register, name: 'SMS Test',
        }, status);
    const { challengeId } = await start('0912 345 678');
    assert.deepEqual(issued, ['+84912345678']);
    await start('+84912345678', '', 429);
    await verify(challengeId, '000000', 'parent', 401);
    const parent = await verify(challengeId, '934621', 'parent', 200, '', true);
    assert.equal(parent.user.email, null);
    assert.equal(parent.user.phone, '+84912345678');
    await verify(challengeId, '934621', 'parent', 401);
    tick(61_000);
    const returning = await start('+84912345678');
    const same = await verify(returning.challengeId, '934621', 'manager', 200);
    assert.equal(same.user.id, parent.user.id);
    assert.equal(same.user.role, 'parent');
    const driver = await start('0901234567');
    await verify(driver.challengeId, '934621', 'driver', 403);
    const unregistered = await start('0901234568');
    await verify(unregistered.challengeId, '934621', 'parent', 404);
    const other = await createUser('sms-other');
    const link = await start('0931234567', parent.token);
    await verify(link.challengeId, '934621', 'parent', 401);
    await verify(link.challengeId, '934621', 'parent', 401, other.token);
    await verify(link.challengeId, '934621', 'parent', 409, parent.token);
    tick(61_000);
    const linkToOther = await start('0931234567', other.token);
    assert.deepEqual(await verify(linkToOther.challengeId, '934621', 'manager', 200, other.token), { linked: true });
    assert.equal((await request('GET', '/me', other.token)).user.phone, '+84931234567');
});

test('email reset uses a single expiring code and revokes previous sessions', async (t) => {
    const delivered = new Map();
    const mail = async (recipient, code) => delivered.set(recipient, code);
    const { request, createUser, tick } = await harness(t, { providers: { mail } });
    const address = 'recover@example.test';
    const owner = await createUser('recover', 'family');
    const login = (password, status) => request('POST', '/auth/login', '', { email: address, password }, status);
    const start = (email) => request('POST', '/auth/password/start', '', { email });
    const reset = (code, status) => request('POST', '/auth/password/reset', '', {
        email: address, code, password: 'replacement-passphrase',
    }, status);
    const another = await login(PASSWORD);
    assert.deepEqual(await start('unknown@example.test'), await start(address));
    assert.equal(delivered.has('unknown@example.test'), false);
    const old = delivered.get(address);
    assert.match(old, /^\d{8}$/);
    tick(12 * 60_000 + 1);
    await reset(old, 401);
    await start(address);
    const code = delivered.get(address);
    await reset(code === '00000000' ? '11111111' : '00000000', 401);
    assert.deepEqual(await reset(code, 200), { ok: true });
    await reset(code, 401);
    await request('GET', '/me', owner.token, undefined, 401);
    await request('GET', '/me', another.token, undefined, 401);
    await login(PASSWORD, 401);
    assert.equal((await login('replacement-passphrase')).user.id, owner.user.id);
});

test('family: private photo, permission decision, notifications and restart', async (t) => {
    const temp = mkdtempSync(join(tmpdir(), 'omnilife-api-test-'));
    const file = join(temp, 'test.sqlite');
    const api = await harness(t, { databaseFile: file });
    t.after(() => {
        for (const suffix of ['', '-wal', '-shm']) if (existsSync(file + suffix)) unlinkSync(file + suffix);
        rmdirSync(temp);
    });
    const { request, createUser, createGroup, pair, restart } = api;
    const parent = await createUser('parent', 'family');
    const outsider = await createUser('outsider', 'family');
    const family = await createGroup(parent, 'family');
    await request('GET', family + '/events', outsider.token, undefined, 403);
    const camera = await pair(family, parent, 'family_camera');
    const devices = family + '/devices';
    const frame = devices + '/' + camera.deviceId + '/frame';
    assert.equal((await request('GET', devices, parent.token)).devices[0].online, false);
    await request('GET', frame, parent.token, undefined, 404);
    await request('POST', '/device/camera-check', camera.token, { photo: PNG }, 201);
    assert.equal((await request('GET', devices, parent.token)).devices[0].online, true);
    assert.deepEqual(await request('GET', frame, parent.token), Buffer.from(PNG, 'base64'));
    await request('GET', frame, outsider.token, undefined, 403);
    assert.equal((await request('GET', '/notifications', parent.token)).notifications.length, 0);
    const input = { eventId: 'request-0001', type: 'study.permission_phone', minutes: 5, photo: PNG };
    const sent = await request('POST', '/device/events', camera.token, input, 201);
    assert.deepEqual(await request('POST', '/device/events', camera.token, input), { id: sent.id, duplicate: true });
    const events = await request('GET', family + '/events', parent.token);
    assert.equal(events.events.length, 2);
    assert.equal(events.events[0].permission.status, 'pending');
    const photo = family + '/events/' + sent.id + '/photo';
    assert.equal(events.events[0].photoPath, '/v1' + photo);
    await request('GET', photo, outsider.token, undefined, 403);
    assert.deepEqual(await request('GET', photo, parent.token), Buffer.from(PNG, 'base64'));
    const parentNotification = (await request('GET', '/notifications', parent.token)).notifications[0];
    assert.equal(parentNotification.eventId, sent.id);
    await request('POST', '/notifications/' + parentNotification.id + '/read', outsider.token, undefined, 404);
    await request('POST', '/notifications/' + parentNotification.id + '/read', parent.token);
    await request('POST', family + '/events/' + sent.id + '/decision', parent.token, { approved: true });
    await request('POST', family + '/events/' + sent.id + '/decision', parent.token, { approved: false }, 409);
    const feedback = await request('GET', '/device/events/' + sent.id + '/decision', camera.token);
    assert.equal(feedback.status, 'approved');
    assert.equal(feedback.minutes, 5);
    await restart();
    const session = await request('POST', '/auth/login', '', { email: parent.user.email, password: PASSWORD });
    assert.equal(session.workspaces[0].role, 'parent');
    assert.equal((await request('GET', family + '/events/' + sent.id, session.token)).permission.status, 'approved');
    assert.ok((await request('GET', '/notifications', session.token)).notifications.find((n) => n.readAt));
    api.tick(8 * 86_400_000);
    await request('GET', photo, session.token, undefined, 404);
    await request('DELETE', family + '/devices/' + camera.deviceId, session.token);
    await request('POST', '/device/heartbeat', camera.token, undefined, 401);
    await request('POST', '/auth/logout', session.token);
    await request('GET', '/me', session.token, undefined, 401);
});

test('fleet: two vehicles, role isolation, live map, stop, GPS distance and early movement', async (t) => {
    const api = await harness(t);
    const { request, createUser, createGroup, invite, pair, tick } = api;
    const owner = await createUser('manager');
    const driver = await createUser('driverone');
    const driverTwo = await createUser('drivertwo');
    const otherOwner = await createUser('othermanager');
    const group = await createGroup(owner, 'fleet');
    await createGroup(otherOwner, 'fleet');
    await invite(group, owner, driver, 'driver');
    await invite(group, owner, driverTwo, 'driver');
    async function assign(plate, person) {
        const v = await request('POST', group + '/vehicles', owner.token, { plate, name: 'Xe ' + plate }, 201);
        await request('PUT', group + '/vehicles/' + v.id + '/driver', owner.token, { driverId: person.user.id });
        const trip = await request('POST', group + '/trips', person.token, { vehicleId: v.id }, 201);
        return { v, path: group + '/trips/' + trip.id, trip };
    }
    const a = await assign('51C-123.45', driver);
    const b = await assign('29B-521.09', driverTwo);
    await request('POST', group + '/devices', driver.token, { kind: 'driver_camera', vehicleId: b.v.id, label: 'Cam khác' }, 404);
    await request('POST', group + '/devices', driver.token, { kind: 'driver_gps', vehicleId: a.v.id, label: 'GPS xe' }, 400);
    const cabin = await pair(group, driver, 'driver_camera', a.v.id);
    await request('POST', '/device/camera-check', cabin.token, { photo: PNG }, 201);
    const frame = group + '/devices/' + cabin.deviceId + '/frame';
    assert.deepEqual(await request('GET', frame, driver.token), Buffer.from(PNG, 'base64'));
    await request('GET', frame, driverTwo.token, undefined, 404);
    assert.equal((await request('GET', group + '/devices', driverTwo.token)).devices.length, 0);
    const unit = await pair(group, owner, 'driver_unit', a.v.id);
    const gps = await pair(group, owner, 'driver_gps', b.v.id);
    await request('GET', group + '/map', driver.token, undefined, 403);
    await request('GET', group + '/map', otherOwner.token, undefined, 403);
    await request('GET', b.path + '/route', driver.token, undefined, 404);
    assert.equal((await request('GET', group + '/vehicles', driver.token)).vehicles.length, 1);

    const live = await fetch(api.url(group + '/map/live'), { headers: { Authorization: 'Bearer ' + owner.token } });
    assert.equal(live.status, 200);
    const reader = live.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /event: fleet/);
    assert.match(first, /51C-123.45/);
    assert.match(first, /29B-521.09/);
    await reader.cancel();

    const early = await request('POST', '/device/events', unit.token, { eventId: 'driver-early-001',
        type: 'driver.warning', level: 'early' }, 201);
    assert.ok(early.id);
    const findA = async () => (await request('GET', group + '/map', owner.token)).vehicles.find((v) => v.id === a.v.id);
    assert.equal((await findA()).alert, null);
    const warning = await request('POST', '/device/events', unit.token, { eventId: 'driver-warn-001',
        type: 'driver.warning', level: 'high' }, 201);
    assert.equal((await findA()).alert.eventId, warning.id);
    await request('POST', '/device/events', gps.token, { eventId: 'invalid-001', type: 'driver.warning' }, 403);

    function point(lat, speedKmh, accuracyM = 5, advance = 10_000) {
        return { observedAt: tick(advance), lat, lon: 106.7, speedKmh, speedAccuracyKmh: 1, accuracyM };
    }
    const place = (data) => request('POST', '/device/location', unit.token, data);
    await place(point(10.0, 35));
    assert.equal((await place(point(10.0007, 35))).trip.movement, 'moving');
    await request('POST', a.path + '/location', driver.token, point(10.001, 35, 5, 100), 409);
    const otherPoint = point(10.2, 0, 5, 100);
    await request('POST', '/device/location', gps.token, otherPoint);
    await request('POST', a.path + '/stop', driver.token, { minutes: 20 }, 403);
    const stop = await request('POST', a.path + '/stop', owner.token, { minutes: 20 }, 201);
    assert.equal((await request('POST', a.path + '/stop', owner.token, { minutes: 20 })).id, stop.id);
    await request('POST', '/device/stops/' + stop.id + '/ack', gps.token, undefined, 403);
    assert.ok((await request('POST', '/device/stops/' + stop.id + '/ack', unit.token)).deviceAcknowledgedAt);
    const confirm = a.path + '/stop/' + stop.id + '/confirm';
    assert.equal((await request('POST', confirm, driver.token, undefined, 409)).error.code, 'stationary_gps_required');
    await place(point(10.0017, 35, 5, 15_000));
    const p = point(10.0027, 35, 5, 17_000);
    const continued = await place(p);
    assert.ok(continued.trip.stop.distanceSinceRequestKm > 0.15);
    assert.ok(continued.trip.stop.continuedAt);
    assert.equal((await place(p)).accepted, false);
    await place(point(10.0027, 0));
    assert.equal((await place(point(10.0027, 0))).trip.movement, 'stationary');
    assert.equal((await request('POST', confirm, driver.token)).status, 'resting');
    assert.equal((await request('GET', '/device/status', unit.token)).trip.stop.status, 'resting');
    const frozen = (await findA()).trip.stop.distanceSinceRequestKm;
    await place(point(10.0033, 30));
    assert.equal((await place(point(10.0039, 30))).trip.stop.status, 'interrupted');
    assert.equal((await findA()).trip.stop.distanceSinceRequestKm, frozen);
    const history = await request('GET', a.path + '/route', owner.token);
    assert.equal(history.positions.length, 8);
    const ownerInbox = (await request('GET', '/notifications', owner.token)).notifications;
    assert.equal(ownerInbox.filter((n) => n.type === 'driver.continued_after_request').length, 1);
    assert.ok(ownerInbox.some((n) => n.type === 'driver.rest_interrupted'));
    tick(31_000);
    assert.equal((await findA()).trip.movement, 'unknown');
    assert.equal((await findA()).trip.positionFresh, false);
    const two = await request('GET', group + '/map', owner.token);
    assert.equal(two.vehicles.length, 2);
    assert.equal(two.vehicles.find((v) => v.id === b.v.id).trip.position.lat, 10.2);
    const second = await request('POST', a.path + '/stop', owner.token, { minutes: 1 }, 201);
    await place(point(10.0039, 0));
    await place(point(10.0039, 0));
    await request('POST', a.path + '/stop/' + second.id + '/confirm', driver.token);
    const elapsed = (await findA()).trip.stop.restUntil - api.now() + 100;
    await place(point(10.0045, 30, 5, elapsed));
    assert.equal((await place(point(10.0051, 30))).trip.stop.status, 'resumed_unconfirmed');
    const third = await request('POST', a.path + '/stop', owner.token, { minutes: 20 }, 201);
    assert.notEqual(third.id, second.id);
});

test('push outbox: queues by recipient and sends through injected transport', async (t) => {
    const pushed = [];
    const { request, createUser, createGroup, pair } = await harness(t, {
        async sendPush(item) { pushed.push(item); return 'sent'; },
    });
    const parent = await createUser('pushparent', 'family');
    const other = await createUser('pushother', 'family');
    const group = await createGroup(parent, 'family');
    const camera = await pair(group, parent, 'family_camera');
    const token = 'example-push-token-parent-0123456789';
    await request('PUT', '/push-token', parent.token, { token });
    await request('PUT', '/push-token', other.token, { token: 'example-push-token-other-0123456789' });
    const item = await request('POST', '/device/events', camera.token, {
        eventId: 'mock-push-001', type: 'study.phone_detected', seconds: 8,
    }, 201);
    for (let i = 0; i < 40 && !pushed.length; i++) await delay(100);
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].eventId, item.id);
    assert.equal(pushed[0].token, token);
    assert.equal((await request('GET', '/notifications', other.token)).notifications.length, 0);
});

test('onboarding, driver activation, QR camera, private stream and chat', async (t) => {
    const api = await harness(t);
    const { request, createUser, createGroup, tick, now } = api;
    const manager = await createUser('prodmanager');
    const parent = await createUser('prodparent', 'family');
    const outsider = await createUser('prodother', 'family');
    const fleet = await createGroup(manager, 'fleet');
    const home = await createGroup(parent, 'family');
    const { version } = await request('GET', '/terms', parent.token);
    await request('POST', '/terms/accept', parent.token, { version, role: 'driver' }, 403);
    await request('POST', '/terms/accept', parent.token, { version, role: 'parent' });
    assert.equal((await request('GET', '/terms', parent.token)).accepted[0].role, 'parent');

    const person = { email: 'proddriver@example.test', name: 'Tài xế kiểm thử',
        vehicle: { plate: '51c-123.45', name: 'Xe giao tài xế' } };
    await request('POST', fleet + '/driver-accounts', parent.token, person, 403);
    const initial = await request('POST', fleet + '/driver-accounts', manager.token, person, 201);
    assert.equal(initial.vehicle.plate, '51C-123.45');
    assert.match(initial.code, /^omfa_/);
    await request('POST', fleet + '/driver-accounts', manager.token,
        { name: 'Another driver', email: 'another@example.test', vehicleId: initial.vehicle.id }, 409);
    const reserved = await request('GET', fleet + '/driver-accounts', manager.token);
    assert.equal(reserved.pending[0].vehicleId, initial.vehicle.id);
    assert.equal(Object.hasOwn(reserved.pending[0], 'code'), false);
    await request('POST', fleet + '/driver-accounts/revoke', parent.token, person, 403);
    await request('POST', fleet + '/driver-accounts/revoke', manager.token, person);
    await request('POST', '/auth/activate-driver', '', { ...person, code: initial.code, password: PASSWORD }, 404);
    const assigned = await request('POST', fleet + '/driver-accounts', manager.token, {
        name: person.name, email: person.email, vehicleId: initial.vehicle.id,
    }, 201);
    const issued = await request('POST', fleet + '/driver-accounts', manager.token, person, 201);
    assert.equal(issued.vehicle.id, initial.vehicle.id);
    assert.notEqual(issued.code, assigned.code);
    await request('POST', '/auth/activate-driver', '', { ...person, code: assigned.code, password: PASSWORD }, 404);
    await request('POST', '/auth/register', '', { ...person, mode: 'driver', password: PASSWORD }, 409);
    await request('POST', '/auth/activate-driver', '', { ...person, email:'other@example.test', code: issued.code, password: PASSWORD }, 404);
    const activated = await request('POST', '/auth/activate-driver', '', { ...person, code: issued.code, password: PASSWORD }, 201);
    assert.equal(activated.workspaces[0].role,'driver');
    await request('POST', '/auth/activate-driver', '', { ...person, code: issued.code, password: PASSWORD }, 404);
    assert.equal(activated.assignedVehicle.id, issued.vehicle.id);
    const own = await request('GET', fleet + '/vehicles', activated.token);
    assert.deepEqual(own.vehicles.map((v) => [v.id, v.driverId]), [[issued.vehicle.id, activated.user.id]]);
    assert.equal((await request('GET', fleet + '/driver-accounts', manager.token)).pending.length, 0);
    await request('GET', fleet + '/driver-accounts', activated.token, undefined, 403);
    const cabinOffer = await request('POST', '/device/offers', '', {});
    const cabin = await request('POST', fleet + '/devices/claim', activated.token, {
        kind: 'driver_camera', label: 'Camera cabin', vehicleId: issued.vehicle.id, code: cabinOffer.code,
    }, 201);
    const pairedCabin = await request('POST', '/device/offers/status', '', { proof: cabinOffer.poll });
    assert.equal(pairedCabin.deviceId, cabin.id);
    assert.equal(pairedCabin.vehicleId, issued.vehicle.id);
    const driverGuide = await request('GET', fleet + '/camera-guide', activated.token);
    assert.equal(driverGuide.title, 'Lắp camera cabin');
    assert.match(driverGuide.steps.map((step) => step.command).join(' '), /camera-gateway\.cjs --offer/);
    const homeGuide = await request('GET', home + '/camera-guide', parent.token);
    assert.equal(homeGuide.title, 'Lắp camera bàn học');
    await request('GET', home + '/camera-guide', activated.token, undefined, 403);

    const offer = await request('POST', '/device/offers', '', {});
    const proof = { proof: offer.poll };
    assert.equal((await request('POST', '/device/offers/status', '', proof)).claimed,false);
    const input = { kind: 'family_camera', label: 'Cam góc học', code: offer.code };
    await request('POST', home + '/devices/claim', outsider.token, input, 403);
    const camera = await request('POST', home + '/devices/claim', parent.token, input, 201);
    assert.equal((await request('POST', '/device/offers/status', '', proof)).deviceId,camera.id);
    await request('POST', home + '/devices/claim', parent.token, input, 404);
    const cameraToken = require('./product.cjs').offerToken(offer.poll);
    const stream = home + '/devices/' + camera.id + '/live';
    await request('GET', stream, outsider.token, undefined, 403);
    assert.equal((await request('GET', '/device/live-demand', cameraToken)).watching,false);
    await request('GET', stream, parent.token, undefined, 204);
    await request('POST', '/device/live-frame', cameraToken, { photo: PNG });
    const view = await request('GET', stream, parent.token);
    assert.deepEqual(view,Buffer.from(PNG,'base64'));
    tick(14_000);
    assert.equal((await request('GET', '/device/live-demand', cameraToken)).watching,false);
    await request('GET', stream, parent.token, undefined, 204);
    await request('POST', home + '/chat', parent.token, { body: 'Năm phút nữa con nghỉ nhé.' },201);
    assert.equal((await request('GET', '/device/chat', cameraToken)).messages[0].at,now());
    await request('GET', home + '/chat', outsider.token, undefined, 403);
    assert.equal((await request('GET', home + '/chat', parent.token)).messages.length,1);
});

