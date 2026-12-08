const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const HOUR = 60 * 60 * 1000;
const DAY = HOUR * 24;

class HttpError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function fail(status, code, message) {
    throw new HttpError(status, code, message);
}

function invalid(key) {
    fail(400, 'invalid_input', 'Kiểm tra trường ' + key + '.');
}

function text(value, key, min = 1, max = 100) {
    if (typeof value !== 'string') invalid(key);
    const clean = value.trim();
    if (clean.length < min || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) invalid(key);
    return clean;
}

function integer(value, key, min, max) {
    if (!Number.isSafeInteger(value) || value < min || value > max) invalid(key);
    return value;
}

function number(value, key, min, max) {
    if (!Number.isFinite(value) || value < min || value > max) invalid(key);
    return value;
}

function choice(value, key, options) {
    if (!options.includes(value)) invalid(key);
    return value;
}

function email(value) {
    const address = text(value, 'email', 3, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) invalid('email');
    if (address.endsWith('@login.invalid')) invalid('email');
    return address;
}

function password(value) {
    if (typeof value !== 'string' || value.length < 10 || value.length > 128) invalid('password');
    return value;
}

function secret(prefix, size = 32) {
    return prefix + randomBytes(size).toString('base64url');
}

function digest(value) {
    return createHash('sha256').update(value).digest('hex');
}

function bearer(req, prefix) {
    const value = req.headers.authorization;
    const match = typeof value === 'string' && /^Bearer ([A-Za-z0-9_-]{24,100})$/.exec(value);
    if (!match || !match[1].startsWith(prefix)) fail(401, 'unauthorized', 'Phiên đăng nhập hoặc mã thiết bị chưa hợp lệ.');
    return digest(match[1]);
}

async function hashPassword(value) {
    const salt = randomBytes(16).toString('hex');
    const key = await derive(value, salt, 64);
    return salt + ':' + key.toString('hex');
}

async function verifyPassword(value, stored) {
    const [salt, hex] = (stored || '00000000000000000000000000000000:' + '0'.repeat(128)).split(':');
    const calculated = await derive(value, salt, 64);
    return Boolean(stored) && timingSafeEqual(calculated, Buffer.from(hex, 'hex'));
}

async function readJson(req) {
    const max = 480_000;
    if (req.headers['content-length'] && Number(req.headers['content-length']) > max) {
        req.resume();
        fail(413, 'body_too_large', 'Nội dung yêu cầu quá lớn.');
    }
    if (req.headers['content-type'] && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'])) {
        req.resume();
        fail(415, 'unsupported_media_type', 'Dùng Content-Type application/json.');
    }
    let received = 0;
    const chunks = [];
    for await (const chunk of req) {
        received += chunk.length;
        if (received <= max) chunks.push(chunk);
    }
    if (received > max) fail(413, 'body_too_large', 'Nội dung yêu cầu quá lớn.');
    let data;
    try {
        data = received ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    } catch {
        invalid('JSON');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) invalid('JSON');
    return data;
}

function photo(value) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || value.length > 400_000 || value.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid('photo');
    const bytes = Buffer.from(value, 'base64');
    if (bytes.toString('base64') !== value) invalid('photo');
    const jpeg = bytes.length >= 5 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
        bytes.at(-2) === 255 && bytes.at(-1) === 217;
    const png = bytes.length >= 33 && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) &&
        bytes.subarray(-8).equals(Buffer.from('49454e44ae426082','hex'));
    if (!jpeg && !png) invalid('photo');
    return { mime: jpeg ? 'image/jpeg' : 'image/png', bytes };
}

module.exports = { HOUR, DAY, HttpError, fail, invalid, text, integer, number, choice, email, password,
    secret, digest, bearer, hashPassword, verifyPassword, readJson, photo };

