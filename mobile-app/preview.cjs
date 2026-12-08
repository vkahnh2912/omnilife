const { once } = require('node:events');
const { createMobileServer } = require('../mobile-backend/server.cjs');

const PASSWORD = 'omnilife-local-preview-only';
const PORT = 8788;
let offset = -32_000;
const clock = () => Date.now() + offset;
const app = createMobileServer({ databaseFile: ':memory:', clock });

let url;
async function api(method, path, token, body) {
    const response = await fetch(url + path, { method, headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json();
    if (!response.ok) throw new Error(path + ' ' + response.status + ' ' + value.error?.code);
    return value;
}
const post = (path, token, body) => api('POST', path, token, body);
function user(name, email, mode = 'driver') {
    return post('/auth/register', null, { name, email: email + '@demo.invalid', mode, password: PASSWORD });
}

async function seed() {
    const admin = await user('Quản lý OmniLife', 'admin');
    const parent = await user('Phụ huynh Minh', 'family', 'family');
    const fleet = await post('/workspaces', admin.token, { kind: 'fleet', name: 'Đội xe Nam Việt' });
    const home = await post('/workspaces', parent.token, { kind: 'family', name: 'Nhà của Minh' });
    const familyPath = '/workspaces/' + home.id;
    const camera = await post(familyPath + '/devices', parent.token, { kind: 'family_camera', label: 'Camera bàn học' });
    const room = await post('/devices/pair', null, { code: camera.code });
    await post('/device/events', room.token, { eventId: 'study-preview-02', type: 'study.phone_detected', seconds: 8 });
    await post('/device/events', room.token, { eventId: 'study-preview-01', type: 'study.permission_phone', minutes: 5 });
    const scope = '/workspaces/' + fleet.id;
    const definitions = [
        { name: 'Nguyễn Văn Minh', email: 'driver', plate: '51C-123.45', lat: 10.7807, lon: 106.6991, speed: 42, direction: 1 },
        { name: 'Trần Quốc Duy', email: 'driver-two', plate: '51D-582.16', lat: 10.7732, lon: 106.7118, speed: 31, direction: -1 },
        { name: 'Lê Hoàng Nam', email: 'driver-three', plate: '50H-214.08', lat: 10.7705, lon: 106.6985, speed: 0, direction: 0 },
    ];
    for (const entry of definitions) {
        entry.driver = await user(entry.name, entry.email);
        const invite = await post(scope + '/invitations', admin.token, { role: 'driver' });
        await post('/invitations/accept', entry.driver.token, { code: invite.code });
        entry.car = await post(scope + '/vehicles', admin.token, { plate: entry.plate, name: 'Xe ' + entry.plate });
        await api('PUT', scope + '/vehicles/' + entry.car.id + '/driver', admin.token, { driverId: entry.driver.user.id });
        const trip = await post(scope + '/trips', entry.driver.token, { vehicleId: entry.car.id });
        entry.path = scope + '/trips/' + trip.id;
    }
    const driverCamera = await post(scope + '/devices', admin.token, {
        kind: 'driver_camera', vehicleId: definitions[0].car.id, label: 'Camera cabin',
    });
    const cabin = await post('/devices/pair', null, { code: driverCamera.code });
    const sendPosition = (entry) => post(entry.path + '/location', entry.driver.token, {
        observedAt: clock(), lat: entry.lat, lon: entry.lon, speedKmh: entry.speed, accuracyM: 5, speedAccuracyKmh: 1,
    });
    for (const entry of definitions) await sendPosition(entry);
    offset += 10_000;
    const initialRest = await post(definitions[2].path + '/stop', admin.token, { minutes: 20 });
    for (const entry of definitions) {
        entry.lon += entry.direction * 0.0008;
        await sendPosition(entry);
    }
    offset += 11_000;
    await sendPosition(definitions[2]);
    await post(definitions[2].path + '/stop/' + initialRest.id + '/confirm', definitions[2].driver.token);
    offset = 0;
    await post('/device/events', cabin.token, { eventId: 'driver-preview-01', type: 'driver.warning', level: 'high' });
    let active = false;
    const timer = setInterval(async () => {
        if (active) return;
        active = true;
        try {
            for (const entry of definitions) {
                const trip = await api('GET', entry.path, entry.driver.token);
                if (trip.stop?.status === 'pending' && clock() - trip.stop.requestedAt > 12_000) {
                    entry.speed = 0;
                    if (entry === definitions[0]) await post('/device/stops/' + trip.stop.id + '/ack', cabin.token);
                }
                if (trip.stop?.status === 'resumed' && entry !== definitions[2]) entry.speed = 33;
                if (entry.speed > 0) {
                    if (entry.lon > 106.715 || entry.lon < 106.694) entry.direction *= -1;
                    entry.lon += entry.direction * 0.00043;
                }
                await sendPosition(entry);
            }
            await post('/device/heartbeat', room.token);
            await post('/device/heartbeat', cabin.token);
        } catch (error) {
            console.error('OmniLife Preview:', error.message);
        } finally {
            active = false;
        }
    }, 6000);
    process.once('SIGINT', async () => { clearInterval(timer); await app.close(); });
    console.log('OmniLife synthetic Android preview ready on http://127.0.0.1:' + PORT + '/v1');
}

async function start() {
    app.server.listen(PORT, '127.0.0.1');
    await once(app.server, 'listening');
    url = 'http://127.0.0.1:' + PORT + '/v1';
    try { await seed(); }
    catch (error) { console.error(error.message); await app.close(); process.exitCode = 1; }
}
void start();

