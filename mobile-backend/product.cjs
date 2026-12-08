const { randomUUID, createHash } = require('node:crypto');
const { HOUR, DAY, fail, text, choice, email, password, hashPassword, secret, digest, photo, integer } = require('./input.cjs');
const { vehicleFields, insertVehicle } = require('./vehicle-records.cjs');
const { cameraGuide } = require('./camera-guide.cjs');

const cameraKinds = ['family_camera', 'driver_camera', 'driver_unit'];
const terms = { version: 1, sections: [
    { title: 'Camera và người được theo dõi', body: 'Thông báo cho người trong vùng ghi hình. Chọn phạm vi bàn học hoặc cabin cần theo dõi. Chủ nhóm quyết định ai được truy cập.' },
    { title: 'Ảnh và vị trí', body: 'Ảnh sự kiện chỉ mở trong nhóm được cấp quyền. Vị trí tài xế được gửi khi đã mở chuyến và bật định vị.' },
    { title: 'Cảnh báo và xử lý', body: 'Kiểm tra sự kiện trước khi kết luận. Với yêu cầu dừng, tài xế chọn nơi đỗ an toàn rồi mới xác nhận.' },
] };

function offerToken(poll) {
    return 'omd_' + createHash('sha256').update('OmniLife-camera-v1:' + poll).digest('base64url');
}

function product(store, auth, clock) {
    const { get, all, run, transaction } = store;
    const live = new Map();

    function authorisedCamera(ctx) {
        const { group, user } = auth.access(ctx, ['parent', 'manager', 'driver']);
        const d = get('SELECT * FROM devices WHERE id=? AND workspace_id=? AND revoked_at IS NULL',
            ctx.params.deviceId, group.id);
        const allowed = d && cameraKinds.includes(d.kind) && d.secret_hash && (
            group.role !== 'driver' || get('SELECT id FROM vehicles WHERE id=? AND driver_id=?', d.vehicle_id, user.id));
        if (!allowed) fail(404, 'camera_not_found', 'Chưa tìm thấy camera đã ghép.');
        return d;
    }

    function familyMessages(workspaceId) {
        return all('SELECT f.id,f.body,f.at,u.name AS senderName,d.label AS deviceName FROM family_messages f ' +
            'LEFT JOIN users u ON u.id=f.sender_id LEFT JOIN devices d ON d.id=f.device_id ' +
            'WHERE f.workspace_id=? ORDER BY f.at DESC,f.rowid DESC LIMIT 80', workspaceId).reverse();
    }

    function register(routes) {
        const scope = '/workspaces/:workspaceId';

        routes.add('GET', scope + '/camera-guide', (ctx) => {
            const { group } = auth.access(ctx, ['parent', 'manager', 'driver']);
            return cameraGuide(group.role);
        });

        routes.add('GET', '/terms', (ctx) => {
            const { user } = auth.account(ctx.req);
            return { ...terms, accepted: all('SELECT role,accepted_at AS acceptedAt FROM terms_acceptance WHERE user_id=? AND version=?', user.id, terms.version) };
        });

        routes.add('POST', '/terms/accept', async (ctx) => {
            const { role, version } = await ctx.body();
            choice(role, 'role', ['parent', 'manager', 'driver']);
            integer(version, 'version', terms.version, terms.version);
            const { user } = auth.account(ctx.req);
            const workspace = get('SELECT 1 FROM members WHERE user_id=? AND role=?', user.id, role);
            if (!workspace) fail(403, 'forbidden', 'Bạn chưa có quyền trong vai trò này.');
            const now = clock();
            run('INSERT OR IGNORE INTO terms_acceptance VALUES (?,?,?,?)', user.id, role, terms.version, now);
            return { ok: true, version: terms.version };
        });

        routes.add('GET', scope + '/driver-accounts', (ctx) => {
            const { group } = auth.access(ctx, ['manager']);
            return { pending: all('SELECT name,email,vehicle_id AS vehicleId,expires_at AS expiresAt FROM driver_activations ' +
                'WHERE workspace_id=? AND expires_at>? ORDER BY expires_at DESC', group.id, clock()) };
        });

        routes.add('POST', scope + '/driver-accounts/revoke', async (ctx) => {
            const { email: address } = await ctx.body();
            const { group } = auth.access(ctx, ['manager']);
            run('DELETE FROM driver_activations WHERE workspace_id=? AND email=?', group.id, email(address));
            return { ok: true };
        });

        routes.add('POST', scope + '/driver-accounts', async (ctx) => {
            const body = await ctx.body();
            const { group } = auth.access(ctx, ['manager']);
            const address = email(body.email);
            const name = text(body.name, 'name', 2, 80);
            if (body.vehicle != null && body.vehicleId != null) {
                fail(400, 'choose_vehicle', 'Chọn xe đã có hoặc nhập một xe mới.');
            }
            const input = body.vehicle == null ? null : vehicleFields(body.vehicle);
            const selected = body.vehicleId == null ? null : text(body.vehicleId, 'vehicleId', 36, 36);
            const code = secret('omfa_', 24);
            return transaction(() => {
                const now = clock();
                if (get('SELECT id FROM users WHERE email=?', address)) {
                    fail(409, 'account_exists', 'Email đã có tài khoản. Phân xe cho tài xế đã có hoặc dùng Mời vào đội.');
                }
                const previous = get('SELECT vehicle_id FROM driver_activations WHERE workspace_id=? AND email=? AND expires_at>?',
                    group.id, address, now);
                const vehicleId = selected ?? previous?.vehicle_id;
                let vehicle;
                if (input) {
                    vehicle = get('SELECT id,plate,name,driver_id AS driverId FROM vehicles WHERE id=? AND plate=?',
                        previous?.vehicle_id ?? '', input.plate) ?? insertVehicle(store, group.id, input);
                } else if (vehicleId) {
                    vehicle = get('SELECT id,plate,name,driver_id AS driverId FROM vehicles WHERE id=? AND workspace_id=?',
                        vehicleId, group.id);
                    if (!vehicle) fail(404, 'vehicle_not_found', 'Xe chưa có trong đội của bạn.');
                }
                if (vehicle?.driverId) fail(409, 'vehicle_assigned', 'Xe đã được phân cho một tài xế khác.');
                if (vehicle) {
                    run('DELETE FROM driver_activations WHERE vehicle_id=? AND expires_at<=?', vehicle.id, now);
                    if (get('SELECT 1 FROM driver_activations WHERE vehicle_id=? AND email<>?', vehicle.id, address)) {
                        fail(409, 'vehicle_reserved', 'Xe đang chờ tài xế khác kích hoạt.');
                    }
                }
                run('DELETE FROM driver_activations WHERE workspace_id=? AND email=?', group.id, address);
                run('INSERT INTO driver_activations (token_hash,workspace_id,name,email,expires_at,vehicle_id) VALUES (?,?,?,?,?,?)',
                    digest(code), group.id, name, address, now + DAY, vehicle?.id ?? null);
                return ctx.created({ email: address, code, expiresAt: now + DAY, vehicle: vehicle ?? null });
            });
        });

        routes.add('POST', '/auth/activate-driver', async (ctx) => {
            const body = await ctx.body();
            const hash = digest(text(body.code, 'code', 20, 90));
            const address = email(body.email);
            const available = get('SELECT 1 FROM driver_activations WHERE token_hash=? AND email=? AND expires_at>?', hash, address, clock());
            if (!available) fail(404, 'invalid_activation', 'Kiểm tra email và mã kích hoạt tài xế.');
            const encrypted = await hashPassword(password(body.password));
            return transaction(() => {
                const now = clock();
                const invite = get('SELECT * FROM driver_activations WHERE token_hash=? AND email=? AND expires_at>?', hash, address, now);
                if (!invite) fail(404, 'invalid_activation', 'Mã đã hết hạn hoặc đã được dùng.');
                if (get('SELECT id FROM users WHERE email=?', address)) {
                    fail(409, 'account_exists', 'Email đã có tài khoản. Đăng nhập và dùng mã mời đội.');
                }
                const user = { id: randomUUID(), name: invite.name, email: address, mode: 'driver' };
                const vehicle = invite.vehicle_id
                    ? get('SELECT id,plate,driver_id AS driverId FROM vehicles WHERE id=? AND workspace_id=?', invite.vehicle_id, invite.workspace_id)
                    : null;
                if (vehicle?.driverId) fail(409, 'vehicle_assigned', 'Xe đã đổi tài xế. Liên hệ quản lý để cấp lại mã.');
                run('INSERT INTO users VALUES (?,?,?,?,?,?)', user.id, address, user.name, encrypted, 'driver', now);
                run('INSERT INTO members VALUES (?,?,?)', invite.workspace_id, user.id, 'driver');
                run('INSERT INTO account_roles VALUES (?,?)', user.id, 'driver');
                if (vehicle) run('UPDATE vehicles SET driver_id=? WHERE id=?', user.id, vehicle.id);
                run('DELETE FROM driver_activations WHERE token_hash=?', hash);
                return ctx.created({ ...auth.session(user), assignedVehicle: vehicle ? { id: vehicle.id, plate: vehicle.plate } : null });
            });
        }, 'auth');

        routes.add('POST', '/device/offers', () => {
            const code = secret('omq_', 20);
            const poll = secret('omw_', 32);
            const expiresAt = clock() + 10 * 60_000;
            run('INSERT INTO camera_offers (claim_hash,poll_hash,device_hash,expires_at) VALUES (?,?,?,?)',
                digest(code), digest(poll), digest(offerToken(poll)), expiresAt);
            return { code, poll, expiresAt };
        }, 'pairing');

        routes.add('POST', '/device/offers/status', async (ctx) => {
            const { proof } = await ctx.body();
            const hash = digest(text(proof, 'proof', 32, 90));
            const row = get('SELECT o.*,d.kind,d.workspace_id,d.vehicle_id,d.revoked_at FROM camera_offers o ' +
                'LEFT JOIN devices d ON d.id=o.device_id WHERE o.poll_hash=? AND o.expires_at>?', hash, clock());
            if (!row || row.revoked_at) fail(404, 'offer_expired', 'Mã camera đã hết hạn.');
            return { claimed: Boolean(row.device_id), deviceId: row.device_id, kind: row.kind,
                workspaceId: row.workspace_id, vehicleId: row.vehicle_id };
        });

        routes.add('POST', scope + '/devices/claim', async (ctx) => {
            const body = await ctx.body();
            const { group, user } = auth.access(ctx, ['parent', 'manager', 'driver']);
            const kind = choice(body.kind, 'kind', group.kind === 'family' ? ['family_camera']
                : group.role === 'driver' ? ['driver_camera'] : ['driver_camera', 'driver_unit']);
            const vehicleId = group.kind === 'fleet' ? text(body.vehicleId, 'vehicleId') : null;
            const label = text(body.label, 'label', 2, 80);
            if (vehicleId) {
                const car = get('SELECT driver_id FROM vehicles WHERE id=? AND workspace_id=?', vehicleId, group.id);
                if (!car || (group.role === 'driver' && user.id !== car.driver_id)) {
                    fail(404, 'vehicle_not_found', 'Chưa tìm thấy xe được phân quyền.');
                }
            }
            const code = digest(text(body.code, 'code', 20, 90));
            return transaction(() => {
                const offer = get('SELECT * FROM camera_offers WHERE claim_hash=? AND expires_at>? AND device_id IS NULL', code, clock());
                if (!offer) fail(404, 'offer_expired', 'Mã QR hết hạn hoặc đã được ghép.');
                const deviceId = randomUUID();
                run('INSERT INTO devices (id,workspace_id,vehicle_id,label,kind,secret_hash) VALUES (?,?,?,?,?,?)',
                    deviceId, group.id, vehicleId, label, kind, offer.device_hash);
                run('UPDATE camera_offers SET device_id=? WHERE claim_hash=?', deviceId, code);
                return ctx.created({ id: deviceId, label, kind, vehicleId });
            });
        }, 'pairing');

        routes.add('GET', scope + '/devices/:deviceId/live', (ctx) => {
            const d = authorisedCamera(ctx);
            const now = clock();
            prune(now);
            if (!live.has(d.id) && live.size >= 60) fail(429, 'camera_capacity', 'Đang có nhiều camera được xem.');
            const state = live.get(d.id) ?? {};
            state.demandUntil = now + 10_000;
            live.set(d.id, state);
            if (!state.image || now - state.at > 6500) return ctx.empty();
            return ctx.file(state.image.mime, state.image.bytes);
        });

        routes.add('GET', '/device/live-demand', (ctx) => {
            const d = auth.device(ctx.req);
            return { watching: (live.get(d.id)?.demandUntil ?? 0) > clock() };
        });

        routes.add('POST', '/device/live-frame', async (ctx) => {
            const body = await ctx.body();
            const d = auth.device(ctx.req);
            const now = clock();
            const state = live.get(d.id);
            if (!state || state.demandUntil < now) return { watching: false };
            if (state.at && now - state.at < 650) return { watching: true, accepted: false };
            const image = photo(body.photo);
            if (!image) fail(400, 'invalid_input', 'Kiểm tra trường photo.');
            state.image = image;
            state.at = now;
            run('UPDATE devices SET seen_at=? WHERE id=?', now, d.id);
            return { watching: true, accepted: true };
        });

        routes.add('GET', scope + '/chat', (ctx) => {
            const { group } = auth.access(ctx, ['parent']);
            return { messages: familyMessages(group.id) };
        });

        routes.add('POST', scope + '/chat', async (ctx) => {
            const body = await ctx.body();
            const { group, user } = auth.access(ctx, ['parent']);
            const message = { id: randomUUID(), body: text(body.body, 'body', 1, 1000), at: clock() };
            run('INSERT INTO family_messages VALUES (?,?,?,?,?,?)', message.id, group.id, user.id, null, message.body, message.at);
            return ctx.created({ ...message, senderName: user.name });
        });

        routes.add('GET', '/device/chat', (ctx) => {
            const device = auth.device(ctx.req);
            if (device.kind !== 'family_camera') fail(403, 'forbidden', 'Chỉ camera gia đình đọc chat.');
            return { messages: familyMessages(device.workspace_id) };
        });
    }

    function prune(now = clock()) {
        for (const [id, state] of live) if (now > state.demandUntil) live.delete(id);
    }

    function maintenance() {
        const now = clock();
        prune(now);
        run('DELETE FROM camera_offers WHERE expires_at<=?', now);
        run('DELETE FROM driver_activations WHERE expires_at<=?', now);
    }

    return { register, maintenance };
}

module.exports = { product, offerToken };

