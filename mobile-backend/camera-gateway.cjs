const { execFile } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs, promisify } = require('node:util');
const { offerToken } = require('./product.cjs');

const run = promisify(execFile);
const intervalMs = 12_000;

async function readCameraFrame({ ffmpeg, rtsp, pattern }) {
    const input = pattern
        ? ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=5']
        : ['-rtsp_transport', 'tcp', '-timeout', '6000000', '-i', rtsp];
    try {
        const { stdout } = await run(ffmpeg, [
            '-nostdin', '-hide_banner', '-loglevel', 'error', ...input,
            '-map', '0:v:0', '-an', '-frames:v', '1', '-vf', 'scale=800:800:force_original_aspect_ratio=decrease',
            '-q:v', '6', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
        ], { encoding: 'buffer', windowsHide: true, timeout: 10_000, maxBuffer: 310_000 });
        if (stdout.length < 5 || stdout.length > 300_000 || stdout[0] !== 255 || stdout[1] !== 216 ||
            stdout.at(-2) !== 255 || stdout.at(-1) !== 217) throw new Error();
        return stdout;
    } catch (error) {
        if (error.code === 'ENOENT') throw new Error('Chưa tìm thấy FFmpeg. Đặt OMNI_CAMERA_FFMPEG tới ffmpeg.exe.');
        throw new Error('Chưa đọc được ảnh camera. Kiểm tra luồng, mạng nội bộ và thông tin RTSP.');
    }
}

async function request(base, path, token, data) {
    const response = await fetch(base + path, {
        method: data === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(6500),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) {
        const error = new Error(result.error?.message ?? 'Backend chưa xử lý được yêu cầu camera.');
        error.status = response.status;
        throw error;
    }
    return result;
}

async function main() {
    const { values } = parseArgs({ options: {
        pair: { type: 'string' }, state: { type: 'string' }, once: { type: 'boolean' },
        'test-pattern': { type: 'boolean' }, offer: { type: 'boolean' },
    } });
    const pattern = values['test-pattern'] === true;
    const base = new URL(process.env.OMNI_CAMERA_API || 'http://127.0.0.1:8787/v1');
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
        throw new Error('OMNI_CAMERA_API phải là địa chỉ HTTP(S) của OmniLife.');
    }
    const api = base.href.replace(/\/+$/, '');
    const ffmpeg = process.env.OMNI_CAMERA_FFMPEG || 'ffmpeg';
    const rtsp = process.env.OMNI_CAMERA_RTSP;
    if (!pattern && !/^rtsps?:\/\/[^\s]+$/i.test(rtsp ?? '')) {
        throw new Error('Đặt OMNI_CAMERA_RTSP thành địa chỉ rtsp:// hoặc rtsps:// của camera.');
    }
    const state = resolve(values.state ?? join(__dirname, 'data', pattern ? 'camera-test.json' : 'camera-gateway.json'));
    if (values.pair && values.offer) throw new Error('Chọn --pair hoặc --offer.');
    const newPairing = values.pair || values.offer;
    if (newPairing && existsSync(state)) throw new Error('Thiết bị đã có tệp ghép. Dùng --state với đường dẫn khác khi ghép camera mới.');
    if (!newPairing && !existsSync(state)) throw new Error('Dùng --offer để mở mã QR hoặc --pair MÃ_GHÉP để nhập mã trên app.');

    // Kiểm tra nguồn trước khi dùng mã ghép một lần.
    const frame = await readCameraFrame({ ffmpeg, rtsp, pattern });
    let pairing;
    if (newPairing) {
        mkdirSync(dirname(state), { recursive: true, mode: 0o700 });
        if (values.offer) {
            const offer = await request(api, '/device/offers', null, {});
            const qr = 'omnilife://camera/' + offer.code;
            require('qrcode-terminal').generate(qr, { small: true });
            console.log('Quét QR trong mục Camera OmniLife hoặc nhập mã: ' + offer.code);
            while (!pairing) {
                const status = await request(api, '/device/offers/status', null, { proof: offer.poll });
                if (status.claimed) pairing = { deviceId: status.deviceId, token: offerToken(offer.poll) };
                else await delay(1800);
            }
        } else {
            pairing = await request(api, '/devices/pair', null, { code: values.pair });
        }
        writeFileSync(state, JSON.stringify({ deviceId: pairing.deviceId, token: pairing.token, api, pattern }),
            { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    } else {
        pairing = JSON.parse(readFileSync(state, 'utf8'));
        if (!/^omd_[A-Za-z0-9_-]{40,50}$/.test(pairing.token ?? '') || pairing.api !== api || pairing.pattern !== pattern) {
            throw new Error('Tệp ghép thuộc máy chủ hoặc nguồn camera khác.');
        }
    }

    try {
        await request(api, '/device/camera-check', pairing.token, { photo: frame.toString('base64') });
    } catch (error) {
        if (error.status !== 429) throw error;
    }
    console.log(pattern ? 'Đã gửi ảnh mô phỏng tới OmniLife.' : 'Đã kết nối camera và gửi ảnh kiểm tra tới OmniLife.');
    if (values.once) return;
    let lastSeen = Date.now();
    while (true) {
        await delay(1000);
        try {
            const { watching } = await request(api, '/device/live-demand', pairing.token);
            if (!watching && Date.now() - lastSeen < intervalMs) continue;
            const next = await readCameraFrame({ ffmpeg, rtsp, pattern });
            if (watching) {
                await request(api, '/device/live-frame', pairing.token, { photo: next.toString('base64') });
            } else {
                await request(api, '/device/heartbeat', pairing.token, {});
            }
            lastSeen = Date.now();
        } catch (error) {
            if (error.status === 401) throw new Error('Mã thiết bị đã bị thu hồi. Ghép lại camera.');
            console.error('Tín hiệu camera hoặc backend đang gián đoạn. Đang thử lại.');
        }
    }
}

if (require.main === module) {
    main().catch((error) => {
        console.error('OmniLife Camera:', error.message);
        process.exitCode = 1;
    });
}
module.exports = { readCameraFrame };

