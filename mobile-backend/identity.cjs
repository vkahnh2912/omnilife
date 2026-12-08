const { randomUUID } = require('node:crypto');
const {
    HOUR, DAY, fail, invalid, text, choice, email, password, secret, digest, bearer, hashPassword, verifyPassword,
} = require('./input.cjs');

function identity(store, clock) {
    const { get, all, run, transaction } = store;
    const roleOf = (id) => get('SELECT role FROM account_roles WHERE user_id=?', id)?.role ?? null;
    const publicUser = ({ id, name, email, mode }) => ({
        id,name, email: email.endsWith('@login.invalid') ? null : email, mode, role: roleOf(id),
        phone: get("SELECT subject FROM auth_identities WHERE user_id=? AND provider='phone'", id)?.subject ?? null,
        googleLinked: Boolean(get("SELECT 1 FROM auth_identities WHERE user_id=? AND provider='google'", id)),
    });
    function allowRole(id, role) {
        const locked = roleOf(id);
        if (locked && locked !== role) fail(403, 'role_mismatch', 'Vai trò tài khoản khác với quyền được chọn.');
    }

    function workspaces(userId) {
        return all('SELECT w.id, w.name, w.kind, m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id ' +
            'WHERE m.user_id=? ORDER BY w.created_at,w.id', userId);
    }

    function session(user) {
        const token = secret('omu_');
        const expiresAt = clock() + 30 * DAY;
        run('INSERT INTO sessions VALUES (?,?,?)', digest(token), user.id, expiresAt);
        return { token, expiresAt, user: publicUser(user), workspaces: workspaces(user.id) };
    }

    function account(req) {
        const hash = bearer(req, 'omu_');
        const user = get('SELECT u.id,u.email,u.name,u.mode FROM sessions s JOIN users u ON u.id=s.user_id ' +
            'WHERE s.token_hash=? AND s.expires_at>?', hash, clock());
        if (!user) fail(401, 'unauthorized', 'Phiên đăng nhập đã hết hạn hoặc chưa hợp lệ.');
        return { user, hash };
    }

    function member(userId, workspaceId) {
        return get('SELECT w.id,w.name,w.kind,w.owner_id,m.role FROM members m ' +
            'JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? AND m.workspace_id=?', userId, workspaceId);
    }

    function access(ctx, roles) {
        const auth = account(ctx.req);
        const group = member(auth.user.id, ctx.params.workspaceId);
        if (!group || (roles && !roles.includes(group.role))) fail(403, 'forbidden', 'Tài khoản chưa có quyền ở nhóm này.');
        return { user: auth.user, group };
    }

    function device(req) {
        const current = get('SELECT * FROM devices WHERE secret_hash=? AND revoked_at IS NULL', bearer(req, 'omd_'));
        if (!current) fail(401, 'invalid_device', 'Thiết bị chưa ghép hoặc đã bị thu hồi.');
        return current;
    }

    function recipients(workspaceId, role) {
        return all('SELECT user_id FROM members WHERE workspace_id=? AND role=?', workspaceId, role)
            .map(({ user_id }) => user_id);
    }

    function visibleDevice({ id, vehicle_id, label, kind, pairing_until, secret_hash, seen_at }) {
        return {
            id, vehicleId: vehicle_id, label, kind, paired: Boolean(secret_hash),
            pairingExpiresAt: pairing_until, lastSeenAt: seen_at,
            online: seen_at !== null && clock() - seen_at <= 45_000,
        };
    }

    function register(routes) {
        routes.add('POST', '/auth/register', async (ctx) => {
            const body = await ctx.body();
            const address = email(body.email);
            const name = text(body.name, 'name', 2, 80);
            const mode = choice(body.mode, 'mode', ['family', 'driver']);
            const role = body.role == null ? null : choice(body.role, 'role', mode === 'family' ? ['parent'] : ['manager']);
            const hashed = await hashPassword(password(body.password));
            return transaction(() => {
                if (get('SELECT id FROM users WHERE email=?', address)) {
                    fail(409, 'account_exists', 'Email này đã được đăng ký.');
                }
                if (get('SELECT 1 FROM driver_activations WHERE email=? AND expires_at>?', address, clock())) {
                    fail(409, 'activation_required', 'Tài khoản tài xế này cần mã kích hoạt do quản lý cấp.');
                }
                const user = { id: randomUUID(), email: address, name, mode };
                run('INSERT INTO users VALUES (?,?,?,?,?,?)', user.id, address, name, hashed, mode, clock());
                if (role) run('INSERT INTO account_roles VALUES (?,?)', user.id, role);
                return ctx.created(session(user));
            });
        }, 'auth');

        routes.add('POST', '/auth/login', async (ctx) => {
            const body = await ctx.body();
            const address = email(body.email);
            const user = get('SELECT * FROM users WHERE email=?', address);
            if (!await verifyPassword(password(body.password), user?.password) ||
                get('SELECT password FROM users WHERE id=?', user.id)?.password !== user.password) {
                fail(401, 'invalid_credentials', 'Email hoặc mật khẩu chưa đúng.');
            }
            return session(user);
        }, 'auth');

        routes.add('POST', '/auth/logout', (ctx) => {
            const { hash } = account(ctx.req);
            run('DELETE FROM sessions WHERE token_hash=?', hash);
            return { ok: true };
        });

        routes.add('GET', '/me', (ctx) => {
            const { user } = account(ctx.req);
            return { user: publicUser(user), workspaces: workspaces(user.id) };
        });

        routes.add('POST', '/workspaces', async (ctx) => {
            const { user } = account(ctx.req);
            const body = await ctx.body();
            const kind = choice(body.kind, 'kind', ['family', 'fleet']);
            const name = text(body.name, 'name', 2, 80);
            const role = kind === 'family' ? 'parent' : 'manager';
            allowRole(user.id, role);
            const id = randomUUID();
            return transaction(() => {
                run('INSERT INTO workspaces VALUES (?,?,?,?,?)', id, user.id, kind, name, clock());
                run('INSERT INTO members VALUES (?,?,?)', id, user.id, role);
                return ctx.created({ id, kind, name, role });
            });
        });

        routes.add('GET', '/workspaces/:workspaceId/members', (ctx) => {
            const { group } = access(ctx, ['parent', 'manager']);
            return { members: all('SELECT u.id,u.name,m.role FROM members m JOIN users u ON u.id=m.user_id ' +
                'WHERE m.workspace_id=? ORDER BY u.name', group.id) };
        });

        routes.add('POST', '/workspaces/:workspaceId/invitations', async (ctx) => {
            const { group } = access(ctx, ['parent', 'manager']);
            const body = await ctx.body();
            const role = choice(body.role, 'role', group.kind === 'family' ? ['parent'] : ['driver', 'manager']);
            const code = secret('omi_', 20);
            const expiresAt = clock() + DAY;
            run('INSERT INTO invitations VALUES (?,?,?,?)', digest(code), group.id, role, expiresAt);
            return ctx.created({ code, role, expiresAt });
        });

        routes.add('POST', '/invitations/accept', async (ctx) => {
            const { user } = account(ctx.req);
            const body = await ctx.body();
            const hash = digest(text(body.code, 'code', 20, 80));
            return transaction(() => {
                const invite = get('SELECT * FROM invitations WHERE token_hash=? AND expires_at>?', hash, clock());
                if (!invite) fail(404, 'invalid_invitation', 'Mã mời đã hết hạn hoặc đã được dùng.');
                allowRole(user.id, invite.role);
                if (member(user.id, invite.workspace_id)) fail(409, 'already_member', 'Tài khoản đã có trong nhóm.');
                run('INSERT INTO members VALUES (?,?,?)', invite.workspace_id, user.id, invite.role);
                run('DELETE FROM invitations WHERE token_hash=?', hash);
                const joined = member(user.id, invite.workspace_id);
                return { id: joined.id, name: joined.name, kind: joined.kind, role: joined.role };
            });
        }, 'pairing');

        routes.add('DELETE', '/workspaces/:workspaceId/members/:userId', (ctx) => {
            const { group } = access(ctx, ['parent', 'manager']);
            const target = member(ctx.params.userId, group.id);
            if (!target) fail(404, 'member_not_found', 'Chưa tìm thấy thành viên.');
            if (ctx.params.userId === group.owner_id || target.role !== 'driver') {
                fail(409, 'protected_member', 'Chỉ có thể gỡ tài xế qua thao tác này.');
            }
            return transaction(() => {
                if (get('SELECT id FROM trips WHERE workspace_id=? AND driver_id=? AND ended_at IS NULL',
                    group.id, ctx.params.userId)) fail(409, 'active_trip', 'Kết thúc chuyến trước khi gỡ tài xế.');
                run('UPDATE vehicles SET driver_id=NULL WHERE workspace_id=? AND driver_id=?', group.id, ctx.params.userId);
                run('DELETE FROM members WHERE workspace_id=? AND user_id=?', group.id, ctx.params.userId);
                run('DELETE FROM push_outbox WHERE notification_id IN (SELECT n.id FROM notifications n ' +
                    'JOIN events e ON e.id=n.event_id WHERE n.user_id=? AND e.workspace_id=?)', ctx.params.userId, group.id);
                return { ok: true };
            });
        });

        function assignedCamera(group, user, d) {
            return group.role !== 'driver' || (['driver_camera', 'driver_unit'].includes(d.kind) && Boolean(
                get('SELECT id FROM vehicles WHERE id=? AND workspace_id=? AND driver_id=?',
                    d.vehicle_id, group.id, user.id)));
        }

        function cameraFrame(deviceId, driverId, includeBytes = false) {
            const columns = includeBytes ? 'p.bytes,p.mime,e.observed_at' : 'e.observed_at';
            const filter = driverId ? ' AND e.driver_id=?' : '';
            const values = driverId ? [driverId] : [];
            return get('SELECT ' + columns + ' FROM event_photos p JOIN events e ON e.id=p.event_id ' +
                'WHERE e.device_id=? AND e.type=? AND p.expires_at>?' + filter +
                ' ORDER BY e.created_at DESC,e.rowid DESC LIMIT 1',
                deviceId, 'device.camera_check', clock(), ...values);
        }

        routes.add('GET', '/workspaces/:workspaceId/devices', (ctx) => {
            const { group, user } = access(ctx, ['parent', 'manager', 'driver']);
            return { devices: all('SELECT * FROM devices WHERE workspace_id=? AND revoked_at IS NULL ORDER BY label',
                group.id).filter((d) => assignedCamera(group, user, d)).map((d) => {
                    const lastFrame = cameraFrame(d.id, group.role === 'driver' ? user.id : null);
                    return { ...visibleDevice(d), lastFrameAt: lastFrame?.observed_at ?? null };
                }) };
        });

        routes.add('GET', '/workspaces/:workspaceId/devices/:deviceId/frame', (ctx) => {
            const { group, user } = access(ctx, ['parent', 'manager', 'driver']);
            const d = get('SELECT * FROM devices WHERE id=? AND workspace_id=? AND revoked_at IS NULL',
                ctx.params.deviceId, group.id);
            if (!d || !assignedCamera(group, user, d)) fail(404, 'device_not_found', 'Chưa tìm thấy thiết bị.');
            const frame = cameraFrame(d.id, group.role === 'driver' ? user.id : null, true);
            if (!frame) fail(404, 'frame_not_found', 'Thiết bị chưa gửi ảnh kiểm tra.');
            return ctx.file(frame.mime, frame.bytes);
        });

        routes.add('POST', '/workspaces/:workspaceId/devices', async (ctx) => {
            const body = await ctx.body();
            const { group, user } = access(ctx, ['parent', 'manager', 'driver']);
            const label = text(body.label, 'label', 2, 80);
            let vehicleId = null;
            let kind;
            if (group.kind === 'fleet') {
                const allowed = group.role === 'driver' ? ['driver_camera'] : ['driver_camera', 'driver_gps', 'driver_unit'];
                kind = choice(body.kind, 'kind', allowed);
                vehicleId = text(body.vehicleId, 'vehicleId');
                const car = get('SELECT driver_id FROM vehicles WHERE id=? AND workspace_id=?', vehicleId, group.id);
                if (!car || (group.role === 'driver' && car.driver_id !== user.id)) {
                    fail(404, 'vehicle_not_found', 'Chưa tìm thấy xe được cấp quyền.');
                }
            } else {
                kind = choice(body.kind, 'kind', ['family_camera']);
                if (body.vehicleId !== undefined) invalid('vehicleId');
            }
            const code = secret('omp_', 20);
            const expiresAt = clock() + HOUR / 6;
            return transaction(() => {
                const pending = get('SELECT id FROM devices WHERE workspace_id=? AND vehicle_id IS ? AND kind=? AND label=? ' +
                    'AND revoked_at IS NULL AND secret_hash IS NULL ORDER BY rowid DESC LIMIT 1',
                    group.id, vehicleId, kind, label);
                const id = pending?.id ?? randomUUID();
                if (pending) {
                    run('UPDATE devices SET pairing_hash=?,pairing_until=? WHERE id=?', digest(code), expiresAt, id);
                } else {
                    run('INSERT INTO devices (id,workspace_id,vehicle_id,label,kind,pairing_hash,pairing_until) VALUES (?,?,?,?,?,?,?)',
                        id, group.id, vehicleId, label, kind, digest(code), expiresAt);
                }
                return ctx.created({ id, vehicleId, label, kind, code, expiresAt });
            });
        });

        routes.add('POST', '/devices/pair', async (ctx) => {
            const body = await ctx.body();
            const hash = digest(text(body.code, 'code', 20, 80));
            const token = secret('omd_');
            const now = clock();
            return transaction(() => {
                const d = get('SELECT * FROM devices WHERE pairing_hash=? AND pairing_until>? AND revoked_at IS NULL',
                    hash, now);
                if (!d) fail(404, 'invalid_pairing', 'Mã ghép đã hết hạn hoặc đã dùng.');
                run('UPDATE devices SET pairing_hash=NULL,pairing_until=NULL,secret_hash=? WHERE id=?', digest(token), d.id);
                return { deviceId: d.id, workspaceId: d.workspace_id, vehicleId: d.vehicle_id, kind: d.kind, token };
            });
        }, 'pairing');

        routes.add('DELETE', '/workspaces/:workspaceId/devices/:deviceId', (ctx) => {
            const { group } = access(ctx, ['parent', 'manager']);
            const d = get('SELECT * FROM devices WHERE id=? AND workspace_id=? AND revoked_at IS NULL',
                ctx.params.deviceId, group.id);
            if (!d) fail(404, 'device_not_found', 'Chưa tìm thấy thiết bị.');
            return transaction(() => {
                run('UPDATE devices SET revoked_at=?,secret_hash=NULL,pairing_hash=NULL,pairing_until=NULL WHERE id=?',
                    clock(), d.id);
                // Cho phép chuyển nguồn GPS giữa chuyến khi thiết bị cũ bị thu hồi.
                run('UPDATE trips SET gps_source=NULL,motion_hint=?,motion_since=NULL,anchor_at=NULL ' +
                    'WHERE ended_at IS NULL AND gps_source=?', 'unknown', 'device:' + d.id);
                return { ok: true };
            });
        });
    }
    return { register, account, member, access, device, recipients, session };
}

module.exports = { identity };

