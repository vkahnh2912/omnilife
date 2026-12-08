import { DRIVER_RULES, DriverSignals } from './driverSignals.js';
import { connectTelegramBot, readTelegramToken } from './telegramPairing.js';
import { CameraFrames, captureCameraJpeg } from './cameraFrames.js';
import { openCameraVision } from './cameraVisionClient.js';

const SAMPLE_INTERVAL = 90;
const ALERT_INTERVAL = 4500;
const WARNING_VOICE_DELAY = 1050;
const CAUTION_COOLDOWN = 2500;
const DROOP_REPEAT_INTERVAL = 6000;
const CAMERA_LOSS_DELAY = 5000;
const CAMERA_RECOVERY_DELAY = 900;
const DEMO_SIGNAL_START = DRIVER_RULES.calibrationMs + DRIVER_RULES.windowMs;
const DEMO_REST_MS = 12000;
const VOLUME_KEY = 'omnilife_driver_alarm_volume';
const TELEGRAM_KEY = 'omnilife_driver_telegram_alerts';
const TELEGRAM_PHOTO_KEY = 'omnilife_driver_telegram_photo';
const TELEGRAM_LOG_KEY = 'omnilife_driver_telegram_log';
const TELEGRAM_LOG_LIMIT = 30;
const REST_DURATION_KEY = 'omnilife_driver_rest_duration';
const TELEGRAM_PHOTO_EVENTS = new Set(['started', 'warning', 'camera_restored', 'rest_started', 'resumed', 'test']);
const TELEGRAM_EVENTS = {
    started: 'Bắt đầu theo dõi',
    warning: 'Cảnh báo mức cao',
    camera_lost: 'Gián đoạn camera',
    camera_restored: 'Đã theo dõi lại sau gián đoạn',
    rest_started: 'Xác nhận dừng nghỉ',
    rest_extended: 'Nghỉ thêm',
    rest_finished: 'Hết giờ nghỉ',
    resumed: 'Theo dõi lại',
    test: 'Tin thử',
};
const TELEGRAM_LOG_STATES = {
    pending: 'Đang gửi',
    photo: 'Đã gửi kèm ảnh',
    text: 'Đã gửi tin chữ',
    unknown: 'Chưa xác nhận gửi được',
    failed: 'Gửi lỗi',
    cooldown: 'Chờ giữa hai tin',
    canceled: 'Đã bỏ qua',
};
const noticeClock = new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Ho_Chi_Minh',
});
const OPEN_EYES = { left: .3, right: .31, blinkLeft: .03, blinkRight: .03, mouth: .12, jaw: .05 };
const DROOPING_EYES = { ...OPEN_EYES, left: .192, right: .1984, blinkLeft: .24, blinkRight: .25 };
const CLOSED_EYES = { ...OPEN_EYES, left: .09, right: .10, blinkLeft: .91, blinkRight: .89 };
const STATES = {
    idle: 'Chưa theo dõi',
    calibrating: 'Đang hiệu chỉnh mắt',
    unseen: 'Không quan sát rõ hai mắt',
    observing: 'Đang theo dõi',
    drooping: 'Hai mắt khép kéo dài',
    checking: 'Đang đo thời gian nhắm mắt',
    alert: 'Cần dừng xe nghỉ',
};
const LEVELS = {
    normal: 'Theo dõi bình thường',
    caution: 'Cần chú ý',
    high: 'Cảnh báo cao',
};

function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
}

function signalLevel(value, caution, high) {
    return value >= high ? 'high' : value >= caution ? 'caution' : 'normal';
}

function renderMeter(meter, output, value, level) {
    const available = Number.isFinite(value);
    const percent = available ? Math.round(value * 100) : 0;
    if (meter.value !== percent) meter.value = percent;
    if (meter.dataset.level !== level) meter.dataset.level = level;
    meter.hidden = !available;
    setText(output, available ? percent + '%' : '—');
}

export class DriverWorkspace {
    constructor() {
        this.mobileSync = false;
        fetch('/api/mobile-sync/driver/status', { signal: AbortSignal.timeout(3000) })
            .then(response => response.ok ? response.json() : {})
            .then(result => { this.mobileSync = result.configured === true; }).catch(() => {});
        const get = (id) => document.getElementById(id);
        this.stage = get('driver-stage');
        this.video = get('driver-video');
        this.cameraLive = get('driver-camera-live');
        this.cameraFrames = new CameraFrames(this.video, SAMPLE_INTERVAL, (now, image) => this.processCameraFrame(now, image));
        this.canvas = get('driver-overlay');
        this.cameraButton = get('driver-camera');
        this.demoButton = get('driver-demo');
        this.soundButton = get('driver-sound');
        this.calibrateButton = get('driver-calibrate');
        this.stageStatus = get('driver-stage-status');
        this.status = get('driver-analysis-state');
        this.hint = get('driver-analysis-hint');
        this.level = get('driver-level');
        this.levelLabel = get('driver-level-label');
        this.eyeMeter = get('driver-eye-meter');
        this.eyePercent = get('driver-eye-percent');
        this.shareMeter = get('driver-share-meter');
        this.shareHint = get('driver-share-hint');
        this.closed = get('driver-closed');
        this.share = get('driver-share');
        this.mouth = get('driver-mouth');
        this.volume = get('driver-volume');
        this.volumeValue = get('driver-volume-value');
        try {
            const saved = localStorage.getItem(VOLUME_KEY);
            if (saved !== null && Number.isFinite(Number(saved))) this.volume.value = saved;
        } catch {}
        const renderVolume = () => { this.volumeValue.value = this.volume.value + '%'; };
        renderVolume();
        this.volume.addEventListener('input', () => {
            renderVolume();
            try { localStorage.setItem(VOLUME_KEY, this.volume.value); } catch {}
        });
        this.alert = get('driver-alert');
        this.alertText = get('driver-alert-text');
        this.confirmStop = get('driver-confirm-stop');
        this.confirmHint = get('driver-confirm-hint');
        this.restPanel = get('driver-rest');
        this.restClock = get('driver-rest-time');
        this.restNote = get('driver-rest-note');
        this.restStorage = get('driver-rest-storage');
        this.restStart = get('driver-rest-start');
        this.restMore = get('driver-rest-more');
        this.restEnd = get('driver-rest-end');
        this.restDuration = get('driver-rest-duration');
        this.restStorageQueue = Promise.resolve();
        this.restLoaded = false;
        const minRestMinutes = Number(this.restDuration.min);
        const maxRestMinutes = Number(this.restDuration.max);
        this.restMinutes = Number(this.restDuration.defaultValue);
        try {
            const saved = Number(localStorage.getItem(REST_DURATION_KEY));
            if (Number.isInteger(saved) && saved >= minRestMinutes && saved <= maxRestMinutes) {
                this.restMinutes = saved;
            }
        } catch {}
        this.restDuration.value = this.restMinutes;
        this.restDuration.addEventListener('change', () => {
            const minutes = this.restDuration.valueAsNumber;
            if (Number.isFinite(minutes)) {
                this.restMinutes = Math.min(maxRestMinutes, Math.max(minRestMinutes, Math.round(minutes)));
            }
            this.restDuration.value = this.restMinutes;
            try { localStorage.setItem(REST_DURATION_KEY, String(this.restMinutes)); } catch {}
        });
        this.idleTitle = get('driver-idle-title');
        this.idleNote = get('driver-idle-note');
        this.feedback = get('driver-feedback');
        this.telegramStatus = get('driver-telegram-status');
        this.autoTelegram = get('driver-auto-telegram');
        this.telegramPhoto = get('driver-telegram-photo');
        this.telegramTest = get('driver-telegram-test');
        this.telegramFeedback = get('driver-telegram-feedback');
        this.telegramLog = get('driver-telegram-log');
        this.telegramLogEmpty = get('driver-telegram-log-empty');
        this.telegramLogEntries = [];
        this.telegramSetup = get('driver-telegram-setup');
        this.telegramForm = get('driver-telegram-pair');
        this.telegramToken = get('driver-telegram-token');
        this.telegramConnect = get('driver-telegram-connect');
        this.telegramOpen = get('driver-telegram-open');
        this.telegramCancel = get('driver-telegram-cancel');
        this.telegramPairFeedback = get('driver-telegram-pair-feedback');
        this.telegramQueue = Promise.resolve();
        this.telegramRecipientVersion = 0;
        try {
            this.autoTelegram.checked = localStorage.getItem(TELEGRAM_KEY) !== 'off';
            this.telegramPhoto.checked = localStorage.getItem(TELEGRAM_PHOTO_KEY) !== 'off';
            const entries = JSON.parse(localStorage.getItem(TELEGRAM_LOG_KEY) || '[]');
            if (Array.isArray(entries)) {
                this.telegramLogEntries = entries.filter((entry) => entry && typeof entry.id === 'string'
                    && Number.isSafeInteger(entry.at) && Math.abs(entry.at) <= 8640000000000000
                    && Object.hasOwn(TELEGRAM_EVENTS, entry.type) && Object.hasOwn(TELEGRAM_LOG_STATES, entry.state))
                    .slice(0, TELEGRAM_LOG_LIMIT).map((entry) => ({ ...entry, state: entry.state === 'pending' ? 'unknown' : entry.state }));
            }
        } catch {}
        this.renderTelegramLog();
        this.autoTelegram.addEventListener('change', () => {
            try { localStorage.setItem(TELEGRAM_KEY, this.autoTelegram.checked ? 'on' : 'off'); } catch {}
            this.renderTelegramStatus();
        });
        this.telegramPhoto.addEventListener('change', () => {
            try { localStorage.setItem(TELEGRAM_PHOTO_KEY, this.telegramPhoto.checked ? 'on' : 'off'); } catch {}
        });
        this.telegramTest.addEventListener('click', () => this.sendTelegram('test'));
        this.telegramToken.addEventListener('paste', (event) => {
            const token = readTelegramToken(event.clipboardData?.getData('text/plain') || '');
            if (!token) return;
            event.preventDefault();
            this.telegramToken.value = token;
        });
        this.telegramForm.addEventListener('submit', (event) => {
            event.preventDefault();
            void this.pairTelegram();
        });
        this.telegramCancel.addEventListener('click', () => this.telegramPairOperation?.abort());
        this.signals = new DriverSignals();
        this.mode = 'off';
        this.frameId = 0;
        this.lastCautionAt = -Infinity;
        this.cameraButton.addEventListener('click', () => {
            if (this.warning) this.stopWarningCamera();
            else if (this.mode === 'off') this.startCamera();
            else if (this.rest) this.cancelCameraStart();
            else this.stop();
        });
        this.demoButton.addEventListener('click', () => {
            if (this.isDemo()) this.stop('Đã dừng mô phỏng.');
            else this.startDemo();
        });
        this.confirmStop.addEventListener('click', () => this.startRest());
        this.restStart.addEventListener('click', () => {
            if (!this.rest || this.mode !== 'rest') return;
            if (this.rest.demo) {
                this.stop();
                this.startDemo();
                this.demoButton.focus({ preventScroll: true });
            } else {
                this.startCamera();
            }
        });
        this.restMore.addEventListener('click', () => {
            if (this.rest && Date.now() >= this.rest.until) {
                const previousId = this.rest.id;
                const minutes = this.rest.minutes;
                const completion = this.reportRestFinished();
                this.resetRestClock();
                if (!this.rest.demo) {
                    this.saveStoredRest(previousId);
                    void Promise.resolve(completion).then(() => this.sendTelegram('rest_extended', { minutes }));
                }
            }
        });
        this.restEnd.addEventListener('click', () => {
            this.clearStoredRest(this.rest);
            this.stop('Đã kết thúc phiên theo dõi.');
        });
        this.soundButton.addEventListener('click', async () => {
            if (!this.volume.valueAsNumber) {
                this.feedback.textContent = 'Âm lượng đang ở 0%. Hãy tăng để thử âm báo.';
                return;
            }
            const ready = await this.enableSound();
            if (!this.visible) return;
            if (ready) this.playTone();
            this.feedback.textContent = ready ? 'Đã phát âm thử.' : 'Trình duyệt chưa bật được âm thanh.';
        });
        this.calibrateButton.addEventListener('click', () => {
            this.signals.reset();
            this.render({ state: 'calibrating', progress: 0 });
        });
        window.addEventListener('pagehide', () => this.stop());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && this.isDemo()) this.stop('Đã dừng mô phỏng khi rời tab.');
            else if (this.rest) this.renderRest();
        });
        this.render();
    }

    setVisible(visible) {
        if (this.visible === visible) return;
        this.visible = visible;
        if (visible) {
            const telegramStatus = this.loadTelegramStatus();
            if (!this.restLoaded) void this.restoreStoredRest(telegramStatus);
        } else if (this.isDemo()) this.stop('Đã dừng mô phỏng khi rời Góc tài xế.');
    }

    async restoreStoredRest(telegramStatus) {
        if (this.restLoading) return;
        this.restLoading = true;
        const [result] = await Promise.all([
            fetch('/api/driver/rest', { signal: AbortSignal.timeout(4500) })
                .then((response) => response.ok ? response.json() : null).catch(() => null),
            telegramStatus,
        ]);
        this.restLoaded = true;
        this.restLoading = false;
        if (result?.rest && this.mode === 'off') {
            this.rest = { ...result.rest, demo: false };
            this.mode = 'rest';
            this.startRestClock();
        } else if (!result) {
            setText(this.feedback, 'Chưa kiểm tra được mốc giờ nghỉ đã lưu.');
        }
        this.render();
    }

    restAction(body) {
        this.restStorageQueue = this.restStorageQueue.then(() => fetch('/api/driver/rest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            keepalive: true,
            signal: AbortSignal.timeout(4500),
        }).then((response) => response.json()).catch(() => null));
        return this.restStorageQueue;
    }

    saveStoredRest(previousId = null) {
        const { id, minutes, until } = this.rest;
        setText(this.restStorage, '');
        void this.restAction({ action: 'save', id, minutes, until, previousId }).then((result) => {
            if (!result?.ok && this.rest?.id === id) {
                setText(this.restStorage, 'Bộ đếm đang chạy trên trang. Chưa lưu được mốc giờ nghỉ vào máy chủ.');
            }
        });
    }

    clearStoredRest(rest) {
        if (rest?.id) void this.restAction({ action: 'clear', id: rest.id }).then((result) => {
            if (!result?.ok) setText(this.feedback, 'Chưa xác nhận được việc kết thúc bộ đếm đã lưu trên máy chủ.');
        });
    }

    updateTelegramLog(event, state) {
        const entry = { id: event.id, at: event.at, type: event.type, state };
        this.telegramLogEntries = [entry, ...this.telegramLogEntries.filter((item) => item.id !== event.id)]
            .sort((first, second) => second.at - first.at).slice(0, TELEGRAM_LOG_LIMIT);
        try { localStorage.setItem(TELEGRAM_LOG_KEY, JSON.stringify(this.telegramLogEntries)); } catch {}
        this.renderTelegramLog();
    }

    renderTelegramLog() {
        this.telegramLogEmpty.hidden = this.telegramLogEntries.length > 0;
        this.telegramLog.replaceChildren(...this.telegramLogEntries.map((entry) => {
            const row = document.createElement('li');
            const label = document.createElement('strong');
            const status = document.createElement('span');
            label.textContent = TELEGRAM_EVENTS[entry.type];
            status.textContent = noticeClock.format(entry.at) + ' · ' + TELEGRAM_LOG_STATES[entry.state];
            row.append(label, status);
            return row;
        }));
    }

    async loadTelegramStatus() {
        const request = fetch('/api/driver/telegram-status', { signal: AbortSignal.timeout(4500) })
            .then((response) => response.ok ? response.json() : null)
            .catch(() => null);
        this.telegramStatusRequest = request;
        const result = await request;
        if (this.telegramStatusRequest !== request) return;
        this.telegramConfigured = result?.configured === true;
        if (!this.telegramConfigured) this.telegramSetup.open = true;
        this.renderTelegramStatus();
    }

    renderTelegramStatus() {
        const pairing = Boolean(this.telegramPairOperation);
        this.autoTelegram.disabled = !this.telegramConfigured || pairing;
        this.telegramTest.disabled = this.autoTelegram.disabled || Boolean(this.testingTelegram);
        this.telegramPhoto.disabled = this.autoTelegram.disabled;
        this.telegramConnect.disabled = this.telegramToken.disabled = pairing;
        this.telegramCancel.hidden = !pairing;
        setText(this.telegramStatus, !this.telegramConfigured ? 'Chưa kết nối bot riêng cho tài xế.'
            : this.autoTelegram.checked ? 'Bot sẽ báo cảnh báo cao, xác nhận dừng, hết giờ nghỉ và theo dõi lại.'
                : 'Bot tài xế đã kết nối. Gửi tự động đang tắt.');
    }

    async pairTelegram() {
        if (this.telegramPairOperation || this.testingTelegram) return;
        const token = readTelegramToken(this.telegramToken.value);
        if (!token) {
            setText(this.telegramPairFeedback, 'Dán trọn token từ BotFather, gồm cả dấu : ở giữa.');
            this.telegramToken.focus();
            return;
        }
        const operation = new AbortController();
        const code = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
        this.telegramPairOperation = operation;
        this.renderTelegramStatus();
        setText(this.telegramPairFeedback, 'Đang kiểm tra bot tài xế…');
        const errors = {
            shared_bot: 'Bot này đang dùng cho Góc học. Hãy tạo bot khác cho Góc tài xế.',
            invalid_token: 'Telegram từ chối token. Hãy lấy token của đúng bot từ BotFather.',
            bot_in_use: 'Bot đang dùng trong một kết nối Telegram khác. Hãy dùng bot riêng mới.',
            expired: 'Chưa thấy người giám sát bấm Start. Bấm Kết nối Telegram để thử lại.',
            save_failed: 'Chưa lưu được cấu hình bot tài xế trên máy.',
        };
        try {
            const result = await connectTelegramBot('driver', token, code, operation.signal, (username) => {
                this.telegramOpen.href = 'https://t.me/' + username + '?start=' + code;
                setText(this.telegramOpen, 'Mở @' + username);
                this.telegramOpen.hidden = false;
                setText(this.telegramPairFeedback, 'Người giám sát mở bot rồi bấm Start để kết nối.');
            });
            if (!result.paired) {
                setText(this.telegramPairFeedback, errors[result.reason] || 'Chưa kết nối được bot tài xế. Hãy thử lại.');
                return;
            }
            this.telegramStatusRequest = null;
            this.telegramConfigured = true;
            this.telegramRecipientVersion++;
            this.telegramToken.value = '';
            this.autoTelegram.checked = false;
            try { localStorage.setItem(TELEGRAM_KEY, 'off'); } catch {}
            setText(this.telegramPairFeedback, 'Đã kết nối bot tài xế. Gửi tin thử để kiểm tra người nhận rồi bật gửi tự động.');
        } catch {
            setText(this.telegramPairFeedback, operation.signal.aborted ? 'Đã hủy kết nối.' : 'Chưa kết nối được bot tài xế. Hãy thử lại.');
        } finally {
            this.telegramPairOperation = null;
            this.telegramOpen.hidden = true;
            this.telegramOpen.removeAttribute('href');
            this.renderTelegramStatus();
        }
    }

    sendTelegram(type, details = {}, image = this.eventFrame ?? this.cameraFrames.latestImage) {
        if (this.mobileSync && ["warning", "camera_lost", "camera_restored"].includes(type)) {
            const payload = { id: crypto.randomUUID().replaceAll("-", ""), at: Date.now(), type, photo: captureCameraJpeg(image) };
            void fetch("/api/mobile-sync/driver", { method: "POST", signal: AbortSignal.timeout(9000),
                headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
            }).catch(() => {});
        }
        const isTest = type === 'test';
        if (!this.telegramConfigured || (isTest ? this.testingTelegram : !this.autoTelegram.checked)) return;
        const event = { id: crypto.randomUUID().replaceAll('-', ''), at: Date.now(), type, ...details };
        const wantsPhoto = this.telegramPhoto.checked && TELEGRAM_PHOTO_EVENTS.has(type);
        const photo = wantsPhoto ? captureCameraJpeg(image) : '';
        const recipientVersion = this.telegramRecipientVersion;
        this.updateTelegramLog(event, 'pending');
        if (isTest) {
            this.testingTelegram = true;
            this.renderTelegramStatus();
        }
        this.telegramQueue = this.telegramQueue.then(async () => {
            if (!isTest && (!this.autoTelegram.checked || recipientVersion !== this.telegramRecipientVersion)) {
                this.updateTelegramLog(event, 'canceled');
                return;
            }
            const attachPhoto = wantsPhoto && this.telegramPhoto.checked;
            const payload = attachPhoto && photo ? { ...event, photo } : event;
            const label = TELEGRAM_EVENTS[type];
            setText(this.telegramFeedback, 'Đang gửi Telegram. ' + label + '.');
            const result = await fetch('/api/driver/telegram-event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(payload.photo ? 20000 : 12000),
            }).then(async (response) => {
                const data = await response.json();
                return { accepted: response.ok && data.accepted === true, reason: data.reason, photo: data.photo === true };
            }).catch(() => ({ accepted: false, reason: 'unknown' }));
            const state = result.accepted ? (result.photo ? 'photo' : 'text')
                : result.reason === 'unknown' ? 'unknown' : result.reason === 'cooldown' ? 'cooldown' : 'failed';
            this.updateTelegramLog(event, state);
            const photoStatus = result.photo ? ' Có ảnh camera.'
                : attachPhoto ? (photo ? ' Ảnh chưa gửi được.' : ' Chưa có ảnh từ camera.') : '';
            setText(this.telegramFeedback, result.accepted ? 'Đã gửi Telegram. ' + label + '.' + photoStatus
                : result.reason === 'cooldown' ? 'Telegram đang giới hạn gửi. Hãy thử lại sau.'
                    : 'Chưa xác nhận gửi được Telegram. ' + label + '.');
            if (isTest) {
                this.testingTelegram = false;
                this.renderTelegramStatus();
            }
        });
    }

    isDemo() {
        return this.mode === 'demo' || Boolean(this.warning?.demo || this.rest?.demo);
    }

    async enableSound() {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return false;
        try {
            this.audio ??= new Audio();
            if (this.audio.state === 'suspended') await this.audio.resume();
            return this.audio.state === 'running';
        } catch {
            return false;
        }
    }

    playTone(caution = false) {
        const volume = this.volume.valueAsNumber / 100;
        if (!volume || this.audio?.state !== 'running') return;
        const peak = (caution ? .26 : .84) * volume;
        const duration = caution ? .18 : .28;
        this.stopSound();
        this.tones = (caution ? [0, .23] : [0, .34, .68]).map((delay, index) => {
            const note = this.audio.createOscillator();
            const gain = this.audio.createGain();
            const at = this.audio.currentTime + delay;
            note.type = caution ? 'triangle' : 'square';
            note.frequency.value = caution ? 680 : index === 1 ? 1160 : 830;
            gain.gain.setValueAtTime(.001, at);
            gain.gain.exponentialRampToValueAtTime(peak, at + (caution ? .025 : .014));
            if (!caution) gain.gain.setValueAtTime(peak, at + duration - .04);
            gain.gain.exponentialRampToValueAtTime(.001, at + duration - .01);
            note.connect(gain).connect(this.audio.destination);
            note.start(at);
            note.stop(at + duration);
            return note;
        });
    }

    stopSound() {
        for (const tone of this.tones ?? []) {
            try { tone.stop(); } catch {}
        }
        this.tones = [];
    }

    async startCamera() {
        if (!this.visible || !this.restLoaded || !['off', 'rest'].includes(this.mode) || this.rest?.demo) return;
        const operation = new AbortController();
        this.operation = operation;
        this.mode = 'opening';
        this.feedback.textContent = 'Chọn Cho phép nếu trình duyệt hỏi quyền camera.';
        this.render();
        void this.enableSound();
        let stream;
        let vision;
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera chưa khả dụng.');
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
                audio: false,
            });
            operation.signal.throwIfAborted();
            this.stream = stream;
            this.video.srcObject = stream;
            await this.video.play();
            operation.signal.throwIfAborted();
            this.mode = 'loading';
            this.feedback.textContent = 'Đang tải bộ nhận diện khuôn mặt trên máy.';
            this.render();
            for (const track of stream.getVideoTracks()) {
                track.addEventListener('ended', () => {
                    if (this.stream !== stream) return;
                    if (this.warning) this.stopWarningCamera();
                    else {
                        if (this.mode === 'camera') this.reportCameraLoss();
                        this.stop('Camera đã ngắt. Hãy bật lại khi xe đang đỗ.');
                    }
                }, { once: true });
            }
            vision = await openCameraVision('driver', operation.signal);
            operation.signal.throwIfAborted();
            const resuming = Boolean(this.rest);
            const seconds = resuming ? Math.min(this.rest.minutes * 60, Math.max(0, Math.ceil((this.rest.until - Date.now()) / 1000))) : 0;
            if (resuming) {
                this.reportRestFinished();
                this.clearStoredRest(this.rest);
                this.clearRest();
                this.lastCautionAt = -Infinity;
                this.signalLevel = null;
            }
            this.vision = vision;
            this.mode = 'camera';
            this.signals.reset();
            this.cameraMissingSince = null;
            this.cameraRecoveredSince = null;
            this.lastSample = performance.now();
            this.feedback.textContent = '';
            this.render({ state: 'calibrating', progress: 0 });
            this.monitoringNotice = resuming ? { type: 'resumed', seconds } : { type: 'started' };
            if (resuming) {
                this.cameraButton.focus({ preventScroll: true });
            }
            this.cameraFrames.start(stream.getVideoTracks()[0]);
        } catch (error) {
            if (!operation.signal.aborted) {
                const message = this.mode === 'loading' ? 'Chưa tải được bộ nhận diện. Hãy bật lại camera.'
                    : error.name === 'NotAllowedError' ? 'Camera chưa được cấp quyền. Kiểm tra quyền trong trình duyệt.'
                        : 'Chưa mở được camera. Kiểm tra thiết bị và thử lại.';
                this.cancelCameraStart(message);
            }
        } finally {
            if (operation.signal.aborted) {
                stream?.getTracks().forEach((track) => track.stop());
                if (this.video.srcObject === stream) this.video.srcObject = null;
                if (vision && this.vision !== vision) vision.close();
            }
            if (this.operation === operation) this.operation = null;
        }
    }

    cancelCameraStart(message = '') {
        if (!this.rest) {
            this.stop(message);
            return;
        }
        this.releaseCamera();
        this.mode = 'rest';
        this.feedback.textContent = message;
        this.render();
        this.restStart.focus({ preventScroll: true });
    }

    startDemo() {
        if (!this.visible || !this.restLoaded || this.mode !== 'off') return;
        void this.enableSound();
        this.mode = 'demo';
        this.signals.reset();
        for (let t = 0; t < DEMO_SIGNAL_START; t += 100) this.signals.update(OPEN_EYES, t);
        this.demoStarted = performance.now();
        this.lastSample = -Infinity;
        this.feedback.textContent = 'Đang mô phỏng mắt khép lâu, sau đó nhắm kéo dài.';
        this.render({ state: 'observing', closedMs: 0 });
        this.scheduleDemo();
    }

    releaseCamera() {
        this.operation?.abort();
        this.operation = null;
        this.cameraFrames.stop();
        cancelAnimationFrame(this.frameId);
        this.frameId = 0;
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
        this.video.srcObject = null;
        this.vision?.close();
        this.vision = null;
        this.visionPending = null;
        this.draw();
    }

    stopWarningCamera() {
        if (!this.warning) return;
        this.releaseCamera();
        this.feedback.textContent = 'Camera đã tắt. Cảnh báo vẫn đang bật.';
        this.render(this.warning.observation);
    }

    stopAlarm() {
        clearInterval(this.alarmTimer);
        clearTimeout(this.alarmVoiceTimer);
        this.stopSound();
        if (this.alarmUtterance) window.speechSynthesis?.cancel();
        this.alarmUtterance = null;
        this.warning = null;
    }

    stop(message = '') {
        this.releaseCamera();
        this.stopAlarm();
        this.clearRest();
        this.monitoringNotice = null;
        this.signals.reset();
        this.mode = 'off';
        this.lastCautionAt = -Infinity;
        this.signalLevel = null;
        this.feedback.textContent = message;
        this.render();
    }

    beginWarning(observation) {
        this.warning = { demo: this.mode === 'demo', observation, count: 0 };
        this.mode = 'warning';
        if (this.volume.valueAsNumber && this.audio?.state !== 'running') {
            this.feedback.textContent = 'Âm báo chưa phát được. Hãy kiểm tra âm lượng khi xe đã dừng.';
        }
        this.warn();
        this.alarmTimer = setInterval(() => this.warn(), ALERT_INTERVAL);
        if (!this.warning.demo) this.sendTelegram('warning');
    }

    warn() {
        if (!this.warning) return;
        this.playTone();
        const cycle = this.warning.count++;
        if (!this.warning.demo && cycle % 3 === 0) {
            clearTimeout(this.alarmVoiceTimer);
            this.alarmVoiceTimer = setTimeout(() => this.speakWarning(), WARNING_VOICE_DELAY);
        }
    }

    speakWarning() {
        if (!this.warning || !this.volume.valueAsNumber || this.alarmUtterance || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
        const voice = window.speechSynthesis.getVoices()
            .find((option) => option.localService && option.lang.toLowerCase().startsWith('vi'));
        if (!voice) return;
        const utterance = new SpeechSynthesisUtterance('Cảnh báo buồn ngủ. Hãy tấp vào nơi an toàn và dừng xe để nghỉ.');
        utterance.lang = 'vi-VN';
        utterance.voice = voice;
        utterance.volume = this.volume.valueAsNumber / 100;
        this.alarmUtterance = utterance;
        const ended = () => {
            if (this.alarmUtterance === utterance) this.alarmUtterance = null;
        };
        utterance.onend = ended;
        utterance.onerror = ended;
        try { window.speechSynthesis.speak(utterance); } catch { ended(); }
    }

    startRest() {
        if (!this.warning) return;
        const demo = this.warning.demo;
        const image = this.cameraFrames.latestImage;
        this.releaseCamera();
        this.stopAlarm();
        this.rest = { demo, until: 0, minutes: this.restMinutes };
        this.mode = 'rest';
        this.feedback.textContent = '';
        this.resetRestClock();
        this.render();
        if (!demo) {
            this.saveStoredRest();
            this.sendTelegram('rest_started', { minutes: this.rest.minutes }, image);
        }
    }

    clearRest() {
        clearInterval(this.restTimer);
        this.rest = null;
    }

    resetRestClock() {
        if (!this.rest.demo) this.rest.id = crypto.randomUUID().replaceAll('-', '');
        this.rest.until = Date.now() + (this.rest.demo ? DEMO_REST_MS : this.rest.minutes * 60 * 1000);
        this.rest.finished = false;
        this.rest.finishRequest = null;
        this.startRestClock();
    }

    startRestClock() {
        clearInterval(this.restTimer);
        this.restTimer = setInterval(() => this.renderRest(), 250);
        this.renderRest();
    }

    reportRestFinished() {
        const rest = this.rest;
        if (!rest || rest.demo || Date.now() < rest.until) return;
        if (rest.finished) return rest.finishRequest;
        const id = rest.id;
        rest.finished = true;
        rest.finishRequest = this.restAction({ action: 'finish', id }).then((result) => {
            if (result?.claimed) this.sendTelegram('rest_finished');
            else if (!result?.ok && this.rest?.id === id) {
                setText(this.restStorage, 'Đã hết giờ nghỉ. Chưa đồng bộ được mốc này với máy chủ.');
            }
        });
        return rest.finishRequest;
    }

    renderRest() {
        this.restPanel.hidden = !this.rest;
        if (!this.rest) return;
        const starting = this.mode !== 'rest';
        const seconds = Math.max(0, Math.ceil((this.rest.until - Date.now()) / 1000));
        const time = [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
        setText(this.restClock, time);
        setText(this.restNote, starting ? 'Đang mở lại camera. Bộ đếm giờ nghỉ vẫn tiếp tục.'
            : this.rest.demo ? (seconds ? 'Đang chạy thử thời gian nghỉ trong 12 giây.' : 'Đã hoàn tất mô phỏng dừng xe và nghỉ.')
                : seconds ? 'Bạn có thể bật lại camera khi xe đã đỗ. Bộ đếm dừng khi phiên mới bắt đầu.'
                    : 'Đã hết giờ nghỉ. Nếu vẫn buồn ngủ, hãy nghỉ thêm hoặc đổi tài xế.');
        setText(this.restStart, this.rest.demo ? 'Bắt đầu lại mô phỏng' : 'Bắt đầu theo dõi lại');
        setText(this.restMore, 'Nghỉ thêm ' + this.rest.minutes + ' phút');
        this.restStart.disabled = starting;
        this.restMore.disabled = starting;
        this.restEnd.disabled = starting;
        this.restMore.hidden = this.rest.demo || seconds > 0;
        this.restEnd.hidden = seconds > 0;
        if (!seconds) {
            clearInterval(this.restTimer);
            this.reportRestFinished();
        }
    }

    scheduleDemo() {
        if (this.frameId || !this.visible || document.hidden || this.mode !== 'demo') return;
        this.frameId = requestAnimationFrame((now) => {
            this.frameId = 0;
            this.tickDemo(now);
            this.scheduleDemo();
        });
    }

    tickDemo(now) {
        if (now - this.lastSample < SAMPLE_INTERVAL) return;
        const elapsed = now - this.demoStarted;
        if (elapsed >= 4500) {
            this.stop('Đã hoàn tất mô phỏng cảnh báo.');
            return;
        }
        this.lastSample = now;
        const reading = elapsed < 500 ? OPEN_EYES : elapsed < 2200 ? DROOPING_EYES : CLOSED_EYES;
        this.observe(this.signals.update(reading, DEMO_SIGNAL_START + elapsed), now);
    }

    async processCameraFrame(now, image) {
        if (this.mode !== 'camera') return;
        if (!image || this.visionPending) {
            if (now - this.lastSample > DRIVER_RULES.sampleGapMs) {
                this.observe(this.signals.update(null, now), now);
                if (this.visible && !document.hidden) this.draw();
            }
            return;
        }
        this.lastSample = now;
        const vision = this.vision;
        const request = {};
        this.visionPending = request;
        let result;
        try {
            result = await vision.analyze(image, now, { overlay: this.visible && !document.hidden });
            if (this.visionPending !== request || this.mode !== 'camera') return;
            const receivedAt = performance.now();
            if (receivedAt - now > DRIVER_RULES.sampleGapMs) {
                this.observe(this.signals.update(null, receivedAt), receivedAt);
                if (this.visible && !document.hidden) this.draw();
                return;
            }
            this.eventFrame = result.image;
            const observation = this.signals.update(result.reading, now);
            this.observe(observation, now);
            if (this.visible && !document.hidden) this.draw(this.mode === 'camera' ? result.points : null);
        } catch {
            if (vision !== this.vision || this.mode !== 'camera') return;
            this.reportCameraLoss();
            this.stop('Bộ nhận diện đã dừng. Hãy bật lại khi xe đang đỗ.');
        } finally {
            this.eventFrame = null;
            result?.image?.close?.();
            if (this.visionPending === request) this.visionPending = null;
        }
    }

    reportCameraLoss() {
        if (this.cameraLossActive) return;
        this.cameraLossActive = true;
        this.playTone(true);
        setText(this.feedback, 'Gián đoạn theo dõi. Kiểm tra camera khi xe đã đỗ.');
        this.sendTelegram('camera_lost');
    }

    updateCameraHealth(observation, now) {
        if (observation.state === 'unseen') {
            this.cameraMissingSince ??= now;
            this.cameraRecoveredSince = null;
            if (now - this.cameraMissingSince >= CAMERA_LOSS_DELAY) this.reportCameraLoss();
            return;
        }
        this.cameraMissingSince = null;
        if (!this.cameraLossActive || !Number.isFinite(observation.eyeClosure)) return;
        this.cameraRecoveredSince ??= now;
        if (now - this.cameraRecoveredSince >= CAMERA_RECOVERY_DELAY) {
            this.cameraLossActive = false;
            this.cameraRecoveredSince = null;
            setText(this.feedback, 'Camera đã quan sát rõ hai mắt.');
            this.sendTelegram('camera_restored');
        }
    }

    observe(observation, now) {
        if (this.mode === 'camera') this.updateCameraHealth(observation, now);
        if (this.monitoringNotice && Number.isFinite(observation.eyeClosure)) {
            const { type, ...details } = this.monitoringNotice;
            this.sendTelegram(type, details);
            this.monitoringNotice = null;
        }
        if (observation.state === 'alert' && !this.warning) this.beginWarning(observation);
        const sinceCaution = now - this.lastCautionAt;
        const newCaution = this.signalLevel !== 'caution' && sinceCaution >= CAUTION_COOLDOWN;
        const persistentDroop = observation.cautionReason === 'droop' && sinceCaution >= DROOP_REPEAT_INTERVAL;
        if (observation.level === 'caution' && (newCaution || persistentDroop)) {
            this.lastCautionAt = now;
            this.playTone(true);
        }
        this.signalLevel = observation.level;
        this.render(observation);
    }

    draw(points) {
        const width = this.stage.clientWidth;
        const height = this.stage.clientHeight;
        if (!width || !height) return;
        if (this.canvas.width !== width || this.canvas.height !== height) {
            this.canvas.width = width;
            this.canvas.height = height;
        }
        const context = this.canvas.getContext('2d');
        context.clearRect(0, 0, width, height);
        if (!points) return;
        const scale = Math.min(width / this.video.videoWidth, height / this.video.videoHeight);
        const w = this.video.videoWidth * scale;
        const h = this.video.videoHeight * scale;
        context.fillStyle = '#d4f2aa';
        for (const point of points) {
            context.beginPath();
            context.arc((width - w) / 2 + (1 - point.x) * w, (height - h) / 2 + point.y * h, 2.6, 0, Math.PI * 2);
            context.fill();
        }
    }

    render(observation = { state: 'idle' }) {
        const hasCamera = Boolean(this.stream);
        const loading = this.mode === 'loading' || this.mode === 'opening';
        const demo = this.isDemo();
        const resting = Boolean(this.rest);
        const alert = Boolean(this.warning);
        this.cameraLive.hidden = !hasCamera;
        this.stage.dataset.live = String(hasCamera);
        this.stage.dataset.demo = String(demo && !resting);
        this.stage.dataset.state = observation.state;
        setText(this.idleTitle, resting ? 'Camera đã tắt để nghỉ' : alert ? 'Cảnh báo đang bật' : 'Đặt camera ngang tầm mắt');
        setText(this.idleNote, resting ? 'Bộ đếm giờ nghỉ vẫn tiếp tục.'
            : alert ? 'Chỉ xác nhận khi xe đã dừng an toàn.' : 'Thử góc nhìn và âm lượng khi xe đang đỗ.');
        setText(this.cameraButton, loading ? 'Hủy mở camera'
            : hasCamera ? (alert ? 'Tắt camera' : 'Dừng theo dõi') : alert || resting ? 'Camera đã tắt' : 'Bắt đầu theo dõi');
        this.cameraButton.disabled = !this.restLoaded || demo || (resting && !loading) || (alert && !hasCamera);
        this.cameraButton.setAttribute('aria-pressed', String(hasCamera || this.mode === 'opening'));
        this.demoButton.disabled = !this.restLoaded || (this.mode !== 'off' && !demo);
        this.demoButton.textContent = demo ? 'Dừng mô phỏng' : 'Mô phỏng nhắm mắt';
        this.soundButton.disabled = alert || resting;
        this.volume.disabled = alert || resting;
        this.restDuration.disabled = resting;
        this.calibrateButton.disabled = this.mode !== 'camera';
        setText(this.stageStatus, demo ? 'Mô phỏng'
            : alert ? 'Cảnh báo buồn ngủ'
            : observation.state === 'unseen' ? 'Chưa thấy rõ mắt'
            : hasCamera ? 'Camera đang bật' : 'Camera tắt');
        setText(this.status, loading ? 'Đang chuẩn bị camera'
            : resting ? 'Đã dừng theo dõi để nghỉ' : demo && alert ? 'Mô phỏng cảnh báo' : STATES[observation.state]);
        const hints = {
            idle: 'Hướng camera về mặt và kiểm tra âm thanh khi xe đang đỗ.',
            calibrating: 'Nhìn thẳng, mở mắt tự nhiên trong vài giây. ' + Math.round((observation.progress ?? 0) * 100) + '%',
            unseen: 'Kiểm tra ánh sáng, góc camera và vật che mắt khi xe đã đỗ.',
            observing: observation.level === 'caution' ? 'Tỉ lệ thời gian nhắm mắt đã vào mức cần chú ý.' : 'Hai mắt nằm trong vùng quan sát.',
            drooping: 'Hai mắt khép hơn mức lúc hiệu chỉnh trong khoảng một giây. Đã bật nhắc sớm.',
            checking: 'Nếu mắt nhắm kéo dài, web sẽ phát cảnh báo.',
            alert: observation.reason === 'closure' ? 'Phát hiện hai mắt nhắm kéo dài.' : 'Mắt nhắm nhiều trong khoảng thời gian gần đây.',
        };
        setText(this.hint, resting && !loading
            ? (demo ? 'Bạn có thể chạy lại mô phỏng.' : 'Dùng nút Bắt đầu theo dõi lại khi muốn mở lại camera.')
            : hints[observation.state]);
        const level = alert ? 'high' : observation.level;
        this.level.hidden = !level;
        if (level) {
            this.level.dataset.level = level;
            setText(this.levelLabel, LEVELS[level]);
        }
        renderMeter(this.eyeMeter, this.eyePercent, observation.eyeClosure,
            observation.cautionReason === 'droop' && observation.level === 'caution' ? 'caution'
                : signalLevel(observation.closedMs, DRIVER_RULES.cautionClosureMs, DRIVER_RULES.closureMs));
        renderMeter(this.shareMeter, this.share, observation.share,
            signalLevel(observation.share, DRIVER_RULES.cautionShare, DRIVER_RULES.closedShare));
        this.shareHint.hidden = Number.isFinite(observation.share) || !Number.isFinite(observation.eyeClosure);
        setText(this.closed, observation.closedMs === undefined ? '—' : (observation.closedMs / 1000).toFixed(1) + ' giây');
        setText(this.mouth, observation.mouthOpen == null ? '—' : observation.mouthOpen ? 'Mở kéo dài' : 'Bình thường');
        this.alert.hidden = !alert;
        const alarmNote = this.volume.valueAsNumber ? 'Âm báo lặp đến khi bạn xác nhận dừng xe.' : 'Âm lượng web đang ở 0%.';
        setText(this.alertText, demo ? alarmNote
            : 'Hãy tấp vào nơi an toàn để nghỉ hoặc đổi tài xế. ' + alarmNote);
        setText(this.confirmStop, demo ? 'Mô phỏng đã dừng xe' : 'Tôi đã dừng xe an toàn');
        setText(this.confirmHint, demo ? 'Đây là thao tác mô phỏng.' : 'Chỉ xác nhận khi xe đã dừng hẳn ở nơi an toàn.');
        this.renderRest();
    }
}
