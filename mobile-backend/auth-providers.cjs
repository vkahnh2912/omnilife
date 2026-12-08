const { randomUUID, randomInt, randomBytes, createHmac, timingSafeEqual } = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { DAY, email, text, choice, password, hashPassword, secret, fail, invalid } = require('./input.cjs');

function normalPhone(value) {
    const trimmed = text(value, 'phone', 5, 40).replace(/[\s().-]/g, '');
    const phone = /^0\d{9}$/.test(trimmed) ? '+84' + trimmed.slice(1) : trimmed;
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) invalid('phone');
    return phone;
}

function createProviders(env = process.env) {
    const id = env.OMNILIFE_GOOGLE_CLIENT_ID?.trim();
    let google;
    if (id && /^[a-z0-9.-]+\.apps\.googleusercontent\.com$/i.test(id)) {
        const oauth = new OAuth2Client(id);
        google = { clientId: id, async verify(idToken) {
            const ticket = await oauth.verifyIdToken({ idToken, audience: id });
            return ticket.getPayload();
        } };
    }

    const { OMNILIFE_SMS_ACCOUNT: account, OMNILIFE_SMS_TOKEN: smsToken, OMNILIFE_SMS_SERVICE: service } = env;
    let sms;
    if (/^AC[a-f0-9]{32}$/i.test(account || '') && /^VA[a-f0-9]{32}$/i.test(service || '') && smsToken) {
        const base = 'https://verify.twilio.com/v2/Services/' + service;
        const authorization = 'Basic ' + Buffer.from(account + ':' + smsToken).toString('base64');
        async function send(path, values) {
            const response = await fetch(base + path, {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
                headers: { Authorization: authorization },
                body: new URLSearchParams(values),
            });
            return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
        }
        sms = {
            async start(phone) {
                const result = await send('/Verifications', { To: phone, Channel: 'sms' });
                const sid = result.body.sid;
                if (!result.ok || !/^VE[a-f0-9]{32}$/i.test(sid || '')) throw Error('SMS provider rejected verification');
                return sid;
            },
            async check(upstream, code) {
                const result = await send('/VerificationCheck', { VerificationSid: upstream, Code: code });
                if (!result.ok && ![400, 404].includes(result.status)) throw Error('SMS verification provider unavailable');
                return result.ok && result.body.status === 'approved';
            },
        };
    }

    let mail;
    if (env.OMNILIFE_SMTP_HOST && env.OMNILIFE_SMTP_FROM) {
        const port = Number(env.OMNILIFE_SMTP_PORT || 587);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('OMNILIFE_SMTP_PORT chưa hợp lệ.');
        const transport = require('nodemailer').createTransport({
            host: env.OMNILIFE_SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465,
            connectionTimeout: 7500, greetingTimeout: 7500, socketTimeout: 10000,
            auth: env.OMNILIFE_SMTP_USER && env.OMNILIFE_SMTP_PASSWORD
                ? { user: env.OMNILIFE_SMTP_USER, pass: env.OMNILIFE_SMTP_PASSWORD } : undefined,
        });
        mail = async (recipient, code) => transport.sendMail({
            from: env.OMNILIFE_SMTP_FROM, to: recipient, subject: 'Mã đặt lại mật khẩu OmniLife',
            text: 'Mã đặt lại mật khẩu OmniLife của bạn: ' + code +
                '\nMã dùng một lần trong 12 phút. Hãy giữ mã riêng tư.',
        });
    }
    return { google, sms, mail, pepper: env.OMNILIFE_RESET_KEY };
}

function authProviders(store, auth, clock, { google, sms, mail, pepper } = {}) {
    const { get, run, transaction } = store;
    const resetKey = pepper || randomBytes(32);
    let sendingMail = 0;

    function enabled(value, channel) {
        if (!value) fail(503, 'provider_unavailable', channel + ' chưa được cấu hình trên OmniLife.');
    }

    function limit(channel, subject, waitMs, maximum, windowMs = DAY) {
        const now = clock();
        const entry = get('SELECT * FROM auth_send_limits WHERE channel=? AND subject=?', channel, subject);
        if (entry && entry.since + windowMs > now) {
            if (now - entry.last_sent < waitMs || entry.total >= maximum) {
                fail(429, 'send_limited', 'Vui lòng chờ trước khi yêu cầu mã mới.');
            }
            run('UPDATE auth_send_limits SET total=total+1,last_sent=? WHERE channel=? AND subject=?',
                now, channel, subject);
        } else {
            run('INSERT INTO auth_send_limits VALUES (?,?,?,?,1) ON CONFLICT(channel,subject) DO UPDATE ' +
                'SET since=excluded.since,last_sent=excluded.last_sent,total=1', channel, subject, now, now);
        }
    }

    function localIdentity(provider, subject) {
        return get('SELECT u.id,u.name,u.email,u.mode FROM auth_identities a JOIN users u ON u.id=a.user_id ' +
            'WHERE a.provider=? AND a.subject=?', provider, subject);
    }

    function roleForNew(value, registration) {
        if (value === 'driver') fail(403, 'driver_invitation_required', 'Tài xế kích hoạt bằng mã do quản lý cấp trước.');
        if (registration !== true) fail(404, 'account_not_found', 'Phương thức này chưa có tài khoản. Mở Đăng ký để tạo tài khoản.');
        return choice(value, 'role', ['parent', 'manager']);
    }

    function linkIdentity(provider, subject, user, address) {
        const owner = localIdentity(provider, subject);
        if (owner) {
            if (owner.id !== user.id) fail(409, 'identity_in_use', 'Phương thức này đã liên kết với tài khoản khác.');
            return { linked: true };
        }
        if (get('SELECT 1 FROM auth_identities WHERE user_id=? AND provider=?', user.id, provider)) {
            fail(409, 'provider_already_linked', 'Tài khoản đã liên kết phương thức này.');
        }
        if (address && user.email !== address) {
            if (!user.email.endsWith('@login.invalid')) {
                fail(409, 'google_email_mismatch', 'Email Google cần trùng với email tài khoản OmniLife.');
            }
            if (get('SELECT id FROM users WHERE email=?', address) ||
                get('SELECT 1 FROM driver_activations WHERE email=? AND expires_at>?', address, clock())) {
                fail(409, 'email_in_use', 'Email này đang thuộc một tài khoản khác.');
            }
            run('UPDATE users SET email=? WHERE id=?', address, user.id);
        }
        run('INSERT INTO auth_identities VALUES (?,?,?)', provider, subject, user.id);
        return { linked: true };
    }

    function createUser({ id, address, displayName, role, unusablePassword, provider, subject }) {
        const user = { id, email: address, name: displayName, mode: role === 'parent' ? 'family' : 'driver' };
        run('INSERT INTO users VALUES (?,?,?,?,?,?)', id, address, displayName, unusablePassword, user.mode, clock());
        run('INSERT INTO account_roles VALUES (?,?)', id, role);
        run('INSERT INTO auth_identities VALUES (?,?,?)', provider, subject, id);
        return auth.session(user);
    }

    function resetHash(owner, code) {
        return createHmac('sha256', resetKey).update(owner + ':' + code).digest('hex');
    }

    function register(routes) {
        routes.add('GET', '/auth/config', () => ({ googleClientId: google?.clientId ?? null, phone: Boolean(sms), emailReset: Boolean(mail) }));

        routes.add('POST', '/auth/google', async (ctx) => {
            enabled(google, 'Đăng nhập Google');
            const body = await ctx.body();
            const idToken = text(body.idToken, 'idToken', 20, 5000);
            const actor = body.link === true ? auth.account(ctx.req).user : null;
            let claims;
            try { claims = await google.verify(idToken); }
            catch { fail(401, 'invalid_google_token', 'Phiên xác thực Google chưa hợp lệ.'); }
            if (claims?.email_verified !== true || typeof claims.sub !== 'string' || !/^[A-Za-z0-9_-]{5,150}$/.test(claims.sub)) {
                fail(401, 'invalid_google_token', 'Google chưa xác nhận danh tính và email.');
            }
            const address = email(claims.email);
            const subject = claims.sub;
            if (actor) return transaction(() => linkIdentity('google', subject, auth.account(ctx.req).user, address));
            const existing = localIdentity('google', subject);
            if (existing) return auth.session(existing);
            if (get('SELECT id FROM users WHERE email=?', address) ||
                get('SELECT 1 FROM driver_activations WHERE email=? AND expires_at>?', address, clock())) {
                fail(409, 'link_required', 'Đăng nhập tài khoản OmniLife hiện có rồi liên kết Google trong mục Tài khoản.');
            }
            const role = roleForNew(body.role, body.register);
            const rawName = typeof claims.name === 'string' ? claims.name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
            const displayName = rawName.slice(0, 80) || 'Người dùng OmniLife';
            const unusablePassword = await hashPassword(secret('', 32));
            return transaction(() => {
                const linked = localIdentity('google', subject);
                if (linked) return auth.session(linked);
                if (get('SELECT id FROM users WHERE email=?', address) ||
                    get('SELECT 1 FROM driver_activations WHERE email=? AND expires_at>?', address, clock())) {
                    fail(409, 'link_required', 'Email đã có tài khoản OmniLife.');
                }
                return ctx.created(createUser({ id: randomUUID(), address, displayName, role, unusablePassword, provider: 'google', subject }));
            });
        }, 'auth');

        routes.add('POST', '/auth/phone/start', async (ctx) => {
            enabled(sms, 'SMS OTP');
            const body = await ctx.body();
            const phone = normalPhone(body.phone);
            const actor = body.link === true ? auth.account(ctx.req).user : null;
            const id = randomUUID();
            transaction(() => {
                limit('sms', phone, 60_000, 5);
                limit('sms-global', 'all', 0, 60, 60 * 60_000);
                run('INSERT INTO phone_challenges (id,phone,user_id,expires_at) VALUES (?,?,?,?)',
                    id, phone, actor?.id ?? null, clock() + 10 * 60_000);
            });
            try {
                const upstream = await sms.start(phone);
                run('UPDATE phone_challenges SET upstream_id=? WHERE id=?', upstream, id);
            } catch {
                run('DELETE FROM phone_challenges WHERE id=?', id);
                fail(503, 'sms_send_failed', 'Chưa gửi được SMS. Vui lòng thử lại sau.');
            }
            return { challengeId: id, expiresInSeconds: 600 };
        }, 'auth-send');

        routes.add('POST', '/auth/phone/verify', async (ctx) => {
            enabled(sms, 'SMS OTP');
            const body = await ctx.body();
            const id = text(body.challengeId, 'challengeId', 36, 36);
            const code = text(body.code, 'code', 4, 10);
            if (!/^\d+$/.test(code)) invalid('code');
            const actor = body.link === true ? auth.account(ctx.req).user : null;
            const ticket = transaction(() => {
                const row = get('SELECT * FROM phone_challenges WHERE id=? AND expires_at>? AND attempts<5', id, clock());
                if (!row?.upstream_id || row.user_id !== (actor?.id ?? null)) {
                    fail(401, 'invalid_otp', 'Mã OTP sai hoặc đã hết hạn.');
                }
                if (row.checking_until > clock()) fail(409, 'otp_in_progress', 'Đang xác thực mã OTP.');
                run('UPDATE phone_challenges SET attempts=attempts+1,checking_until=? WHERE id=?', clock() + 20_000, id);
                return row;
            });
            try {
                let verified;
                try { verified = await sms.check(ticket.upstream_id, code); }
                catch { fail(503, 'sms_check_failed', 'Dịch vụ SMS đang gián đoạn.'); }
                if (!verified) fail(401, 'invalid_otp', 'Mã OTP sai hoặc đã hết hạn.');
                const previous = localIdentity('phone', ticket.phone);
                const isNew = !actor && !previous;
                const role = isNew ? roleForNew(body.role, body.register) : null;
                const displayName = isNew ? text(body.name || 'Người dùng OmniLife', 'name', 2, 80) : null;
                const unusablePassword = isNew ? await hashPassword(secret('', 32)) : null;
                const signed = transaction(() => {
                    if (!get('SELECT id FROM phone_challenges WHERE id=? AND expires_at>?', id, clock())) {
                        fail(401, 'invalid_otp', 'Mã OTP đã hết hạn.');
                    }
                    if (actor) {
                        const current = auth.account(ctx.req).user;
                        const outcome = linkIdentity('phone', ticket.phone, current);
                        run('DELETE FROM phone_challenges WHERE id=?', id);
                        return outcome;
                    }
                    const linked = localIdentity('phone', ticket.phone);
                    const userId = randomUUID();
                    const outcome = linked ? auth.session(linked)
                        : createUser({ id: userId, address: userId + '@login.invalid', displayName, role,
                            unusablePassword, provider: 'phone', subject: ticket.phone });
                    run('DELETE FROM phone_challenges WHERE id=?', id);
                    return outcome;
                });
                return signed;
            } finally {
                run('UPDATE phone_challenges SET checking_until=0 WHERE id=?', id);
            }
        }, 'auth');

        routes.add('POST', '/auth/password/start', async (ctx) => {
            enabled(mail, 'Email đặt lại mật khẩu');
            const { email: entered } = await ctx.body();
            const address = email(entered);
            const queued = transaction(() => {
                limit('reset', address, 80_000, 5);
                const user = get('SELECT id,email FROM users WHERE email=?', address);
                if (!user || sendingMail >= 30) return null;
                const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
                run('INSERT INTO password_resets VALUES (?,?,?,0) ON CONFLICT(user_id) DO UPDATE ' +
                    'SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0',
                    user.id, resetHash(user.id, code), clock() + 12 * 60_000);
                return { user, code };
            });
            if (queued) {
                sendingMail++;
                Promise.resolve().then(() => mail(queued.user.email, queued.code))
                    .catch(() => console.warn('OmniLife: không gửi được email đặt lại mật khẩu.'))
                    .finally(() => { sendingMail--; });
            }
            return { ok: true };
        }, 'auth-send');

        routes.add('POST', '/auth/password/reset', async (ctx) => {
            enabled(mail, 'Email đặt lại mật khẩu');
            const body = await ctx.body();
            const address = email(body.email);
            const code = text(body.code, 'code', 8, 8);
            const value = password(body.password);
            if (!/^\d{8}$/.test(code)) invalid('code');
            const valid = transaction(() => {
                const user = get('SELECT id FROM users WHERE email=?', address);
                if (!user) return null;
                const row = get('SELECT * FROM password_resets WHERE user_id=? AND expires_at>? AND attempts<5', user.id, clock());
                if (!row) return null;
                run('UPDATE password_resets SET attempts=attempts+1 WHERE user_id=?', user.id);
                const expected = Buffer.from(row.code_hash, 'hex');
                const presented = Buffer.from(resetHash(user.id, code), 'hex');
                return timingSafeEqual(expected, presented) ? row : null;
            });
            if (!valid) fail(401, 'invalid_reset_code', 'Mã đặt lại mật khẩu sai hoặc đã hết hạn.');
            const encrypted = await hashPassword(value);
            return transaction(() => {
                const removed = run('DELETE FROM password_resets WHERE user_id=? AND code_hash=? AND expires_at>?',
                    valid.user_id, valid.code_hash, clock());
                if (!removed.changes) fail(401, 'invalid_reset_code', 'Mã đã hết hạn hoặc đã được dùng.');
                run('UPDATE users SET password=? WHERE id=?', encrypted, valid.user_id);
                run('DELETE FROM sessions WHERE user_id=?', valid.user_id);
                run('DELETE FROM push_tokens WHERE user_id=?', valid.user_id);
                return { ok: true };
            });
        }, 'auth');
    }

    function maintenance(now) {
        run('DELETE FROM phone_challenges WHERE expires_at<=?', now);
        run('DELETE FROM password_resets WHERE expires_at<=?', now);
        run('DELETE FROM auth_send_limits WHERE since<=?', now - DAY);
    }

    return { register, maintenance };
}

module.exports = { createProviders, authProviders };

