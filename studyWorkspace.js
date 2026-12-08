import { DEFAULT_DESK, EVENT_LABELS, STUDY_RULES, StudySignals } from './studySignals.js';
import { MAX_PERMISSION_MINUTES, parseStudyRequest, STUDY_PERMISSIONS, StudyReturn } from './studyVoice.js';
import { connectTelegramBot, readTelegramToken } from './telegramPairing.js';
import { CameraFrames, captureCameraJpeg } from './cameraFrames.js';
import { openCameraVision } from './cameraVisionClient.js';

const EVENT_KEY = 'omnilife_study_events_v1';
const TELEGRAM_ALERT_KEY = 'omnilife_study_telegram_alerts';
const TELEGRAM_PHOTO_KEY = 'omnilife_study_telegram_photo';
const STUDY_TIMING_KEY = 'omnilife_study_timing';
const STUDY_HANDS_FREE_KEY = 'omnilife_study_hands_free';
const STUDY_PHONE_IN_HAND_KEY = 'omnilife_study_phone_in_hand';
const STUDY_PERMISSION_RULES_KEY = 'omnilife_study_permission_rules';
const MINUTE_MS = 60000;
const EXTRA_MINUTES = 5;
const DETECTION_INTERVAL = 290;
const NOTICE_CHANNELS = { telegram: 'Telegram', zalo: 'Zalo' };
const formatter = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function timeLabel(seconds) {
    return [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
}

function timingValue(input, raw, fallback) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) return fallback;
    return Math.max(Number(input.min), Math.min(Number(input.max), Math.round(value)));
}

function fitFrame(video, width, height) {
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * scale;
    const h = video.videoHeight * scale;
    return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

function localEvents() {
    try {
        const events = JSON.parse(localStorage.getItem(EVENT_KEY) || '[]');
        if (Array.isArray(events)) {
            return events.filter((event) => event && Object.hasOwn(EVENT_LABELS, event.type)
                && typeof event.id === 'string' && Number.isFinite(event.at)).slice(0, 40).map((event) => ({ ...event, delivery: event.delivery === "pending" ? "unknown" : event.delivery }));
        }
    } catch {}
    return [];
}

export class StudyWorkspace {
    constructor() {
        this.mobileSync = false;
        fetch('/api/mobile-sync/study/status', { signal: AbortSignal.timeout(3000) })
            .then(response => response.ok ? response.json() : {})
            .then(result => { this.mobileSync = result.configured === true; }).catch(() => {});
        const get = (id) => document.getElementById(id);
        this.stage = get('study-stage');
        this.video = get('study-video');
        this.cameraLive = get('study-camera-live');
        this.cameraFrames = new CameraFrames(this.video, DETECTION_INTERVAL, (now, image) => this.renderFrame(now, image));
        this.visionEpoch = 0;
        this.canvas = get('study-overlay');
        this.context = this.canvas.getContext('2d');
        this.cameraButton = get('btn-study-camera');
        this.sessionButton = get('study-session-toggle');
        this.endButton = get('study-session-end');
        this.addTimeButton = get('study-add-time');
        this.voiceButton = get('study-voice-request');
        this.voiceHint = get('study-voice-hint');
        this.voiceFeedback = get('study-voice-feedback');
        this.handsFree = get('study-hands-free');
        this.micState = get('study-mic-state');
        this.permissionPhone = get('study-permission-phone');
        this.permissionAway = get('study-permission-away');
        this.permissionEnd = get('study-permission-end');
        this.permissionClock = get('study-permission-clock');
        this.permissionBudget = get('study-permission-budget');
        this.permissionRuleGroups = [...document.querySelectorAll('[data-study-policy]')];
        this.SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        this.handsFree.checked = Boolean(this.SpeechRecognition);
        if (!this.SpeechRecognition) {
            this.handsFree.disabled = true;
            this.voiceHint.textContent = 'Bạn có thể dùng các nút xin phép bên dưới.';
        }
        this.editButton = get('study-edit-zone');
        this.resetButton = get('study-reset-zone');
        this.zoneHint = get('study-zone-hint');
        this.duration = get('study-duration');
        this.phoneDelay = get('study-phone-delay');
        this.phoneInHand = get('study-phone-in-hand');
        this.handStatus = get('study-hand-status');
        try { this.phoneInHand.checked = localStorage.getItem(STUDY_PHONE_IN_HAND_KEY) === 'on'; } catch {}
        this.clock = get('study-time');
        this.cameraStateLabel = get('study-camera-state');
        this.sessionStateLabel = get('study-stage-state');
        this.feedback = get('study-feedback');
        this.observation = get('study-observation');
        this.autoZalo = get('study-auto-zalo');
        this.zaloStatus = get('study-zalo-status');
        this.autoTelegram = get('study-auto-telegram');
        this.telegramPhoto = get('study-telegram-photo');
        this.telegramPhotoHint = get('study-telegram-photo-hint');
        this.telegramStatus = get('study-telegram-status');
        this.telegramTest = get('study-telegram-test');
        this.telegramFeedback = get('study-telegram-feedback');
        this.telegramPairFeedback = get('study-telegram-pair-feedback');
        this.telegramForm = get('study-telegram-pair');
        this.telegramToken = get('study-telegram-token');
        this.telegramConnect = get('study-telegram-connect');
        this.telegramOpen = get('study-telegram-open');
        this.telegramCancel = get('study-telegram-cancel');
        this.telegramManual = get('study-telegram-manual');
        this.telegramCommand = get('study-telegram-command');
        this.newTelegramPairCode();
        this.copyButton = get('study-copy-log');
        this.clearButton = get('study-clear-log');
        this.emptyLog = get('study-empty-log');
        this.log = get('study-log');
        this.events = localEvents();
        this.cameraState = 'off';
        this.sessionState = 'idle';
        this.desk = { ...DEFAULT_DESK };
        this.boxes = [];
        let savedTiming;
        try { savedTiming = JSON.parse(localStorage.getItem(STUDY_TIMING_KEY) || '{}'); } catch {}
        this.sessionMinutes = timingValue(this.duration, savedTiming?.minutes, Number(this.duration.value));
        this.phoneSeconds = timingValue(this.phoneDelay, savedTiming?.phoneSeconds, STUDY_RULES.phoneMs / 1000);
        this.duration.value = this.sessionMinutes;
        this.phoneDelay.value = this.phoneSeconds;
        this.signals = new StudySignals(this.phoneSeconds * 1000);
        this.remaining = this.sessionMinutes * MINUTE_MS;
        let savedPermissionRules;
        try { savedPermissionRules = JSON.parse(localStorage.getItem(STUDY_PERMISSION_RULES_KEY) || '{}'); } catch {}
        this.permissionRules = this.readPermissionRules(savedPermissionRules || {});
        this.resetPermissionUsage();
        this.configured = { telegram: false, zalo: false };
        this.telegramAlerts = false;
        this.telegramPhotoEnabled = true;
        try {
            this.telegramAlerts = localStorage.getItem(TELEGRAM_ALERT_KEY) !== 'off';
            this.telegramPhotoEnabled = localStorage.getItem(TELEGRAM_PHOTO_KEY) !== 'off';
            this.handsFree.checked = Boolean(this.SpeechRecognition)
                && localStorage.getItem(STUDY_HANDS_FREE_KEY) !== 'manual';
        } catch {}
        this.bind();
        this.renderUi();
        this.renderLog();
    }

    bind() {
        this.cameraButton.addEventListener('click', () => {
            if (this.cameraState === 'off' || this.cameraState === 'error') this.startCamera();
            else this.stopCamera('Camera đã tắt.');
        });
        const sessionActions = this.sessionButton.parentElement;
        const mobileActions = document.getElementById('study-mobile-session-actions');
        const compactLayout = window.matchMedia('(max-width: 1050px)');
        const placeSessionActions = () => {
            const focused = document.activeElement;
            if (compactLayout.matches) mobileActions.append(sessionActions);
            else this.observation.after(sessionActions);
            if (sessionActions.contains(focused)) focused.focus({ preventScroll: true });
        };
        compactLayout.addEventListener('change', placeSessionActions);
        placeSessionActions();
        this.sessionButton.addEventListener('click', () => this.toggleSession());
        this.endButton.addEventListener('click', () => this.finishSession('Đã kết thúc phiên học.'));
        this.addTimeButton.addEventListener('click', () => this.extendSession());
        this.voiceButton.addEventListener('click', () => {
            this.handsFreeUnavailable = false;
            this.handsFreeFailures = 0;
            this.listenForStudyRequest(this.handsFree.checked);
        });
        this.handsFree.addEventListener('change', () => {
            this.saveHandsFree();
            this.handsFreeFailures = 0;
            this.handsFreeUnavailable = false;
            this.voiceFeedback.textContent = '';
            this.stopStudyListening();
            if (this.canListenHandsFree()) this.listenForStudyRequest(true);
            this.renderPermissionControls();
        });
        this.permissionPhone.addEventListener('click', () => this.applyStudyRequest({ type: 'phone', minutes: this.defaultRequestMinutes('phone') }));
        this.permissionAway.addEventListener('click', () => this.applyStudyRequest({ type: 'away', minutes: this.defaultRequestMinutes('away') }));
        this.permissionEnd.addEventListener('click', () => this.finishStudyRequest());
        for (const group of this.permissionRuleGroups) {
            group.addEventListener('change', () => {
                if (this.sessionState === 'running' || this.sessionState === 'paused') return;
                this.permissionRules = this.readPermissionRules();
                try { localStorage.setItem(STUDY_PERMISSION_RULES_KEY, JSON.stringify(this.permissionRules)); } catch {}
                this.renderPermissionControls();
            });
        }
        this.duration.addEventListener('change', () => {
            if (this.sessionState === 'finished') this.sessionState = 'idle';
            this.sessionMinutes = timingValue(this.duration, this.duration.value, this.sessionMinutes);
            this.duration.value = this.sessionMinutes;
            this.remaining = this.sessionMinutes * MINUTE_MS;
            this.saveTiming();
            this.renderUi();
        });
        this.phoneDelay.addEventListener('change', () => {
            this.phoneSeconds = timingValue(this.phoneDelay, this.phoneDelay.value, this.phoneSeconds);
            this.phoneDelay.value = this.phoneSeconds;
            this.signals.setPhoneDelay(this.phoneSeconds * 1000);
            this.saveTiming();
        });
        this.phoneInHand.addEventListener('change', () => {
            try { localStorage.setItem(STUDY_PHONE_IN_HAND_KEY, this.phoneInHand.checked ? 'on' : 'off'); } catch {}
            this.signals.clearPhone();
            this.visionEpoch++;
            if (this.phoneInHand.checked) void this.loadPhoneHandDetector();
            else this.handStatus.textContent = '';
        });
        this.editButton.addEventListener('click', () => this.setEdit(!this.editing));
        this.resetButton.addEventListener('click', () => {
            this.desk = { ...DEFAULT_DESK };
            this.signals.clear();
            this.setEdit(false);
            this.feedback.textContent = 'Đã đặt lại vùng học.';
        });
        this.copyButton.addEventListener('click', async () => {
            const text = this.events.map((event) => formatter.format(event.at) + ' · ' + this.eventLabel(event)).join('\n');
            try {
                await navigator.clipboard.writeText('Nhật ký Góc học\n' + text);
                this.feedback.textContent = 'Đã sao chép nhật ký. Bạn có thể dán vào cuộc trò chuyện Telegram hoặc Zalo.';
            } catch {
                this.feedback.textContent = 'Chưa sao chép được. Bạn có thể chọn nội dung trong nhật ký để sao chép.';
            }
        });
        this.clearButton.addEventListener('click', () => {
            this.events = [];
            this.saveLog();
            this.renderLog();
            this.feedback.textContent = 'Đã xóa nhật ký trên thiết bị.';
        });
        this.autoTelegram.addEventListener('change', () => this.selectNoticeChannel('telegram'));
        this.telegramPhoto.addEventListener('change', () => {
            this.setTelegramPhoto(this.telegramPhoto.checked);
            this.renderNoticeStatus('telegram');
        });
        this.autoZalo.addEventListener('change', () => this.selectNoticeChannel('zalo'));
        this.telegramTest.addEventListener('click', () => this.testTelegram());
        this.telegramToken.addEventListener('input', () => {
            this.telegramToken.removeAttribute('aria-invalid');
            this.telegramPairFeedback.textContent = '';
        });
        this.telegramToken.addEventListener('paste', (event) => {
            const clipboard = event.clipboardData?.getData('text/plain') || '';
            const token = readTelegramToken(clipboard);
            if (!token) return;
            event.preventDefault();
            this.telegramToken.value = token;
            this.telegramToken.removeAttribute('aria-invalid');
            this.telegramPairFeedback.dataset.error = 'false';
            this.telegramPairFeedback.textContent = 'Đã dán token. Bấm Kết nối Telegram để kiểm tra.';
        });
        this.telegramCancel.addEventListener('click', () => {
            this.telegramPairOperation?.abort();
            this.telegramPairingUi(false);
            this.newTelegramPairCode();
            this.telegramPairFeedback.dataset.error = 'false';
            this.telegramPairFeedback.textContent = 'Đã hủy kết nối.';
            this.telegramConnect.focus();
        });
        this.telegramForm.addEventListener('submit', (event) => {
            event.preventDefault();
            this.pairTelegram();
        });
        this.stage.addEventListener('pointerdown', (event) => this.beginZone(event));
        this.stage.addEventListener('pointermove', (event) => this.moveZone(event));
        this.stage.addEventListener('pointerup', (event) => this.endZone(event));
        this.stage.addEventListener('pointercancel', () => this.setEdit(false));
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) this.stopStudyListening();
            else if (this.canListenHandsFree()) this.queueHandsFree();
        });
        window.addEventListener('pagehide', () => this.stopCamera(''));
    }

    setVisible(visible) {
        if (this.visible === visible) return;
        this.visible = visible;
        if (visible) {
            this.loadNoticeStatus('telegram');
            this.loadNoticeStatus('zalo');
            if (this.canListenHandsFree()) this.queueHandsFree();
        } else this.stopStudyListening();
    }

    async loadNoticeStatus(channel) {
        const result = await fetch('/api/study/' + channel + '-status', { signal: AbortSignal.timeout(4500) })
            .then((response) => response.ok ? response.json() : null)
            .catch(() => null);
        // A status request started before pairing must not overwrite a successful pairing.
        if (channel === 'telegram' && this.telegramPaired) return;
        this.configured[channel] = result?.configured === true;
        this.renderNoticeStatus(channel);
    }

    selectNoticeChannel(channel) {
        if (channel === 'telegram') {
            this.setTelegramAlerts(this.autoTelegram.checked);
            if (this.telegramAlerts) this.autoZalo.checked = false;
        } else if (this.autoZalo.checked) {
            this.setTelegramAlerts(false);
        }
        this.renderNoticeStatus('telegram');
        this.renderNoticeStatus('zalo');
    }

    setTelegramAlerts(enabled) {
        this.telegramAlerts = enabled;
        try { localStorage.setItem(TELEGRAM_ALERT_KEY, enabled ? 'on' : 'off'); } catch {}
    }

    setTelegramPhoto(enabled) {
        this.telegramPhotoEnabled = enabled;
        try { localStorage.setItem(TELEGRAM_PHOTO_KEY, enabled ? 'on' : 'off'); } catch {}
    }

    noticeChannel() {
        if (this.configured.telegram && this.autoTelegram.checked) return 'telegram';
        if (this.configured.zalo && this.autoZalo.checked) return 'zalo';
        return '';
    }

    renderNoticeStatus(channel) {
        const telegram = channel === 'telegram';
        const checkbox = telegram ? this.autoTelegram : this.autoZalo;
        const status = telegram ? this.telegramStatus : this.zaloStatus;
        const name = NOTICE_CHANNELS[channel];
        const configured = this.configured[channel];
        checkbox.disabled = !configured || (telegram && Boolean(this.telegramPairOperation));
        if (telegram) {
            checkbox.checked = !checkbox.disabled && this.telegramAlerts;
            this.telegramPhoto.disabled = !checkbox.checked || Boolean(this.testingTelegram);
            this.telegramPhoto.checked = configured && this.telegramPhotoEnabled;
            this.telegramTest.disabled = checkbox.disabled || this.testingTelegram;
            const sendsPhoto = checkbox.checked && this.telegramPhoto.checked;
            this.telegramTest.textContent = sendsPhoto ? 'Gửi ảnh thử Telegram' : 'Gửi tin thử Telegram';
            this.telegramPhotoHint.textContent = sendsPhoto
                ? 'Đang gửi kèm ảnh camera, cắt theo vùng học đã chọn.'
                : checkbox.checked ? 'Bật Kèm ảnh vùng học để đưa ảnh vào cảnh báo.'
                    : 'Bật gửi qua Telegram để gửi ảnh chụp từ vùng học.';
        } else if (!configured) checkbox.checked = false;
        status.textContent = !configured
            ? (telegram ? 'Telegram chưa kết nối.' : 'Chưa cấu hình Zalo tự động. Có thể sao chép nhật ký để gửi.')
            : checkbox.checked ? 'Đã bật gửi sự kiện qua ' + name + '.' : name + ' đã cấu hình. Gửi tự động đang tắt.';
    }

    newTelegramPairCode() {
        this.telegramPairCode = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
        this.telegramCommand.textContent = '/start ' + this.telegramPairCode;
    }

    async pairTelegram() {
        if (this.telegramPairOperation || this.testingTelegram) return;
        const token = readTelegramToken(this.telegramToken.value);
        if (!token) {
            this.telegramToken.setAttribute('aria-invalid', 'true');
            this.telegramPairFeedback.dataset.error = 'true';
            this.telegramPairFeedback.textContent = 'Dán trọn một token từ BotFather, gồm dãy số, dấu : và chuỗi ký tự phía sau.';
            this.telegramToken.focus();
            return;
        }
        const operation = new AbortController();
        this.telegramPairOperation = operation;
        const { signal } = operation;
        this.autoTelegram.checked = false;
        this.telegramPairingUi(true);
        this.telegramToken.value = token;
        this.telegramToken.removeAttribute('aria-invalid');
        this.telegramPairFeedback.dataset.error = 'false';
        this.telegramPairFeedback.textContent = 'Đang tìm bot của bạn…';

        try {
            const result = await connectTelegramBot('study', token, this.telegramPairCode, signal, (username) => {
                this.telegramOpen.href = 'https://t.me/' + username + '?start=' + this.telegramPairCode;
                this.telegramOpen.textContent = 'Mở @' + username;
                this.telegramOpen.hidden = this.telegramManual.hidden = false;
                this.telegramPairFeedback.textContent = 'Mở bot bằng nút trên rồi bấm Start trong Telegram. Góc học sẽ tự kết nối.';
            });
            if (!result.paired) {
                this.showTelegramPairError(result.reason);
                return;
            }
            this.telegramPaired = true;
            this.configured.telegram = true;
            this.setTelegramAlerts(false);
            this.telegramToken.value = '';
            this.newTelegramPairCode();
            this.telegramPairFeedback.textContent = 'Đã kết nối. Bấm Gửi tin thử Telegram để kiểm tra người nhận rồi bật gửi tự động.';
            this.telegramFeedback.textContent = '';
        } catch {
            if (!signal.aborted) this.showTelegramPairError('unavailable');
        } finally {
            if (this.telegramPairOperation === operation) this.telegramPairingUi(false);
        }
    }

    telegramPairingUi(active) {
        if (!active) {
            this.telegramPairOperation = null;
            this.telegramOpen.hidden = this.telegramManual.hidden = true;
            this.telegramOpen.removeAttribute('href');
            this.telegramManual.open = false;
        }
        this.telegramCancel.hidden = !active;
        this.telegramConnect.disabled = this.telegramToken.disabled = active;
        this.renderNoticeStatus('telegram');
    }

    showTelegramPairError(reason) {
        const messages = {
            invalid: 'Yêu cầu kết nối không hợp lệ. Tải lại Góc học rồi thử lại.',
            invalid_token_format: 'Dán trọn một token từ BotFather, gồm cả dấu : ở giữa.',
            invalid_pair_code: 'Mã ghép không hợp lệ. Tải lại Góc học để lấy mã mới.',
            invalid_token: 'Telegram từ chối token này. Hãy lấy token của đúng bot từ BotFather.',
            old_server: 'Bạn đang mở máy chủ Góc học cũ. Hãy mở lại bằng địa chỉ của máy chủ vừa khởi động.',
            bot_in_use: 'Bot đang dùng một kết nối khác. Hãy dùng bot mới cho Góc học.',
            shared_bot: 'Bot này đang dùng cho Góc tài xế. Hãy chọn bot riêng cho Góc học.',
            cooldown: 'Chờ vài giây rồi thử lại.',
            save_failed: 'Chưa lưu được cấu hình Telegram trên máy.',
            expired: 'Chưa thấy bạn bấm Start. Bấm Kết nối Telegram để mở lại bot.',
        };
        if (reason === 'invalid_token' || reason === 'invalid_token_format') this.telegramToken.setAttribute('aria-invalid', 'true');
        this.telegramPairFeedback.dataset.error = 'true';
        this.telegramPairFeedback.textContent = messages[reason] || 'Chưa kết nối được Telegram. Hãy thử lại.';
    }

    async testTelegram() {
        if (!this.configured.telegram || this.testingTelegram || this.telegramPairOperation) return;
        const wantsPhoto = this.autoTelegram.checked && this.telegramPhoto.checked;
        const photo = wantsPhoto ? this.captureStudyPhoto() : '';
        if (wantsPhoto && !photo) {
            this.telegramFeedback.dataset.error = 'true';
            this.telegramFeedback.textContent = 'Bật camera và chờ thấy hình trước khi gửi ảnh thử.';
            return;
        }
        this.testingTelegram = true;
        this.telegramFeedback.dataset.error = 'false';
        this.telegramFeedback.textContent = 'Đang gửi tin thử…';
        this.renderNoticeStatus('telegram');
        try {
            const result = await this.sendNotice('telegram', this.makeEvent('test'), photo);
            const messages = {
                cooldown: 'Chờ ít nhất 10 giây giữa hai lần gửi thử.',
                invalid_token: 'Bot Token không hợp lệ. Hãy kết nối lại Telegram.',
                chat_unavailable: 'Bot chưa gửi được vào cuộc trò chuyện. Mở bot trong Telegram và kiểm tra lại kết nối.',
                photo_rejected: 'Telegram từ chối ảnh thử. Bật lại camera rồi thử chụp lại.',
                unknown: 'Chưa rõ kết quả. Kiểm tra Telegram trước khi gửi lại.',
            };
            this.telegramFeedback.dataset.error = String(!result.accepted);
            if (result.accepted && (!photo || result.photo)) {
                this.telegramFeedback.textContent = result.photo
                    ? 'Telegram đã tiếp nhận ảnh thử. Mở cuộc trò chuyện với bot để xem.'
                    : 'Telegram đã tiếp nhận tin thử. Mở cuộc trò chuyện với bot để xem.';
            } else {
                this.telegramFeedback.dataset.error = 'true';
                this.telegramFeedback.textContent = messages[result.reason] || 'Chưa gửi được tin thử. Hãy kiểm tra kết nối rồi thử lại.';
            }
        } finally {
            this.testingTelegram = false;
            this.renderNoticeStatus('telegram');
        }
    }

    async startCamera() {
        if (!this.visible) return;
        const operation = new AbortController();
        this.operation = operation;
        this.cameraState = 'opening';
        this.feedback.dataset.error = 'false';
        this.feedback.textContent = 'Chọn Cho phép nếu trình duyệt hỏi quyền camera.';
        this.renderUi();
        let stream;
        let vision;
        try {
            if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt chưa cho phép dùng camera.');
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 24 } },
                audio: false,
            });
            if (operation.signal.aborted) return;
            this.video.srcObject = stream;
            await this.video.play();
            if (operation.signal.aborted) return;
            this.stream = stream;
            this.cameraState = 'loading';
            this.feedback.textContent = 'Đang khởi tạo bộ nhận diện tại máy…';
            this.renderUi();
            this.cameraFrames.start(stream.getVideoTracks()[0]);
            for (const track of stream.getVideoTracks()) {
                track.addEventListener('ended', () => {
                    if (this.stream === stream) this.stopCamera('Camera đã ngắt.');
                }, { once: true });
            }

            vision = await openCameraVision('study', operation.signal);
            if (operation.signal.aborted) return;
            this.vision = vision;
            this.cameraState = 'ready';
            if (this.phoneInHand.checked) void this.loadPhoneHandDetector();
            this.feedback.textContent = 'Camera đã sẵn sàng. Phiên chỉ ghi nhận sau khi bạn bấm Bắt đầu.';
            this.renderUi();
        } catch (error) {
            if (operation.signal.aborted) return;
            const cameraOpened = this.cameraState === 'loading';
            this.stopCamera('');
            this.cameraState = 'error';
            this.feedback.dataset.error = 'true';
            this.feedback.textContent = cameraOpened ? 'Chưa khởi tạo được nhận diện. Thử bật lại camera.'
                : error.name === 'NotAllowedError' ? 'Camera chưa được cấp quyền. Hãy bật quyền trong trình duyệt.'
                    : 'Chưa mở được camera. Kiểm tra thiết bị rồi thử lại.';
            this.renderUi();
        } finally {
            if (operation.signal.aborted) {
                stream?.getTracks().forEach((track) => track.stop());
                if (this.video.srcObject === stream) this.video.srcObject = null;
                if (vision && this.vision !== vision) vision.close();
            }
            if (this.operation === operation) this.operation = null;
        }
    }

    stopCamera(message) {
        this.pauseSession(performance.now());
        this.operation?.abort();
        this.operation = null;
        this.cameraFrames.stop();
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
        this.video.srcObject = null;
        this.vision?.close();
        this.vision = null;
        this.visionPending = null;
        this.phoneHandsReady = false;
        this.phoneHandLoad = null;
        this.handStatus.textContent = '';
        this.cameraState = 'off';
        this.boxes = [];
        this.setEdit(false);
        this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.feedback.dataset.error = 'false';
        if (message) this.feedback.textContent = message;
        this.renderUi();
    }

    toggleSession() {
        if (this.sessionState === 'running') {
            this.pauseSession(performance.now());
            this.feedback.textContent = 'Đã tạm dừng ghi nhận sự kiện.';
            return;
        }
        if (this.cameraState !== 'ready') return;
        if (this.sessionState !== 'paused') {
            this.remaining = this.sessionMinutes * MINUTE_MS;
            this.signals = new StudySignals(this.phoneSeconds * 1000);
            this.resetPermissionUsage();
        }
        this.setEdit(false);
        this.signals.clear();
        this.boxes = [];
        this.lastDetection = -Infinity;
        this.deadline = performance.now() + this.remaining;
        this.sessionState = 'running';
        const channel = this.noticeChannel();
        this.feedback.textContent = channel ? 'Đang ghi nhận sự kiện và gửi qua ' + NOTICE_CHANNELS[channel] + '.' : 'Đang ghi nhận sự kiện trên thiết bị.';
        this.renderUi();
        this.handsFreeFailures = 0;
        this.handsFreeUnavailable = false;
        if (this.canListenHandsFree()) this.listenForStudyRequest(true);
    }

    saveTiming() {
        try {
            localStorage.setItem(STUDY_TIMING_KEY, JSON.stringify({ minutes: this.sessionMinutes, phoneSeconds: this.phoneSeconds }));
        } catch {}
    }

    extendSession() {
        const running = this.sessionState === 'running';
        if (!running && this.sessionState !== 'paused') return;
        const now = performance.now();
        const remaining = running ? this.deadline - now : this.remaining;
        if (remaining <= 0) return;
        const extended = Math.min(Number(this.duration.max) * MINUTE_MS, remaining + EXTRA_MINUTES * MINUTE_MS);
        if (extended <= remaining) {
            this.feedback.textContent = 'Đồng hồ đã ở mức tối đa ' + this.duration.max + ' phút.';
            return;
        }
        if (running) this.deadline = now + extended;
        else this.remaining = extended;
        this.feedback.textContent = 'Đã gia hạn phiên học. Còn ' + timeLabel(Math.ceil(extended / 1000)) + '.';
        this.renderClock(now);
    }

    sayStudyReply(message, spoken) {
        this.voiceFeedback.textContent = message;
        if (!spoken || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
        const resumeListening = this.canListenHandsFree();
        if (resumeListening) this.stopStudyListening();
        else if (this.studyRecognition) return;
        const utterance = new SpeechSynthesisUtterance(message);
        utterance.lang = 'vi-VN';
        const voice = window.speechSynthesis.getVoices().find((option) => option.lang.toLowerCase().startsWith('vi'));
        if (voice) utterance.voice = voice;
        if (resumeListening) {
            this.studyVoiceReply = utterance;
            const done = () => {
                if (this.studyVoiceReply !== utterance) return;
                this.studyVoiceReply = null;
                clearTimeout(this.studyVoiceReplyTimer);
                this.queueHandsFree();
                this.renderPermissionControls();
            };
            utterance.onend = done;
            utterance.onerror = done;
            this.studyVoiceReplyTimer = setTimeout(done, 12000);
        }
        this.renderPermissionControls();
        try { window.speechSynthesis.speak(utterance); } catch { utterance.onerror?.(); }
    }

    saveHandsFree() {
        try { localStorage.setItem(STUDY_HANDS_FREE_KEY, this.handsFree.checked ? 'on' : 'manual'); } catch {}
    }

    canListenHandsFree() {
        return Boolean(this.SpeechRecognition && this.handsFree.checked && !this.handsFreeUnavailable && this.visible
            && !document.hidden && this.sessionState === 'running');
    }

    queueHandsFree(delay = 350) {
        clearTimeout(this.studyVoiceRetry);
        this.studyVoiceRetry = null;
        if (!this.canListenHandsFree() || this.studyVoiceReply) return;
        this.studyVoiceRetry = setTimeout(() => {
            this.studyVoiceRetry = null;
            this.listenForStudyRequest(true);
        }, delay);
        this.renderPermissionControls();
    }

    listenForStudyRequest(handsFree = false) {
        if (!this.SpeechRecognition || this.sessionState !== 'running' || this.studyRecognition
            || (handsFree && (!this.canListenHandsFree() || this.studyVoiceReply))) return;
        const recognition = new this.SpeechRecognition();
        this.studyRecognition = recognition;
        this.studyMicOpen = false;
        const requestedAt = performance.now();
        recognition.lang = 'vi-VN';
        recognition.continuous = handsFree;
        recognition.interimResults = false;
        if (!handsFree) this.voiceFeedback.textContent = 'Đang nghe yêu cầu…';
        this.renderPermissionControls();
        recognition.onstart = () => {
            if (this.studyRecognition !== recognition) return;
            this.studyMicOpen = true;
            this.renderPermissionControls();
        };
        recognition.onresult = (event) => {
            if (this.studyRecognition !== recognition) return;
            for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
                const result = event.results[i];
                if (result.isFinal === false) continue;
                const request = parseStudyRequest(result[0]?.transcript ?? '', {
                    handsFree,
                    defaultMinutes: { phone: this.defaultRequestMinutes('phone'), away: this.defaultRequestMinutes('away') },
                });
                if (handsFree && !request) continue;
                this.handsFreeFailures = 0;
                if (!handsFree) this.stopStudyListening();
                this.applyStudyRequest(request, true);
                return;
            }
        };
        recognition.onerror = (event) => {
            if (this.studyRecognition !== recognition) return;
            this.stopStudyListening();
            if (handsFree && (event.error === 'no-speech' || event.error === 'network')) {
                this.recoverHandsFree(event.error === 'no-speech');
                return;
            }
            if (handsFree) {
                this.handsFreeUnavailable = true;
                this.renderPermissionControls();
            }
            const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed';
            this.voiceFeedback.textContent = handsFree
                ? (denied ? 'Hãy cấp quyền micro rồi bấm Thử lại micro.'
                    : 'Kiểm tra thiết bị micro rồi bấm Thử lại micro hoặc dùng nút xin phép.')
                : (denied ? 'Hãy cấp quyền micro hoặc dùng nút xin phép.'
                    : 'Chưa nhận được giọng nói. Thử nói lại hoặc dùng nút xin phép.');
        };
        recognition.onend = () => {
            if (this.studyRecognition !== recognition) return;
            this.stopStudyListening(false);
            if (handsFree) this.recoverHandsFree(performance.now() - requestedAt >= 750);
            else this.voiceFeedback.textContent = 'Chưa nghe rõ yêu cầu. Hãy thử lại.';
        };
        try {
            if (!handsFree) window.speechSynthesis?.cancel();
            recognition.start();
            if (!handsFree) this.studyListenTimer = setTimeout(() => {
                if (this.studyRecognition !== recognition) return;
                this.stopStudyListening();
                this.voiceFeedback.textContent = 'Đã hết thời gian nghe. Bấm Nói yêu cầu để thử lại.';
            }, 10000);
        } catch {
            this.stopStudyListening();
            if (handsFree) this.recoverHandsFree(false);
            else this.voiceFeedback.textContent = 'Chưa mở được micro. Bạn có thể dùng nút xin phép.';
        }
    }

    recoverHandsFree(normalStop) {
        if (!this.canListenHandsFree()) return;
        this.handsFreeFailures = normalStop ? 0 : (this.handsFreeFailures || 0) + 1;
        if (this.handsFreeFailures < 4) {
            this.queueHandsFree(normalStop ? 350 : 700 * this.handsFreeFailures);
        } else {
            this.handsFreeUnavailable = true;
            this.voiceFeedback.textContent = 'Micro chưa duy trì được kết nối. Bấm Thử lại micro hoặc dùng nút xin phép.';
            this.renderPermissionControls();
        }
    }

    stopStudyListening(abort = true) {
        const recognition = this.studyRecognition;
        this.studyRecognition = null;
        this.studyMicOpen = false;
        clearTimeout(this.studyListenTimer);
        clearTimeout(this.studyVoiceRetry);
        this.studyVoiceRetry = null;
        if (recognition && abort) {
            try { recognition.abort(); } catch {}
        }
        this.renderPermissionControls();
    }

    readPermissionRules(saved) {
        return Object.fromEntries(this.permissionRuleGroups.map((group) => {
            const type = group.dataset.studyPolicy;
            const settings = {};
            for (const input of group.querySelectorAll('[data-limit]')) {
                const key = input.dataset.limit;
                const raw = saved === undefined ? input.value : saved[type]?.[key];
                const fallback = this.permissionRules?.[type]?.[key] ?? Number(input.defaultValue);
                settings[key] = timingValue(input, raw, fallback);
                input.value = settings[key];
            }
            return [type, settings];
        }));
    }

    resetPermissionUsage() {
        this.permissionUsage = {
            phone: { turns: 0, ms: 0 },
            away: { turns: 0, ms: 0 },
        };
    }

    defaultRequestMinutes(type) {
        return Math.min(STUDY_PERMISSIONS[type].minutes, this.permissionRules[type].turnMinutes);
    }

    remainingPermission(type, now) {
        const rule = this.permissionRules[type];
        const usage = this.permissionUsage[type];
        const active = this.permission?.type === type ? this.permission : null;
        const elapsed = active ? Math.max(0, Math.min(now, active.deadline) - active.startedAt) : 0;
        return {
            turns: Math.max(0, rule.maxTurns - usage.turns),
            ms: Math.max(0, rule.sessionMinutes * MINUTE_MS - usage.ms - elapsed),
        };
    }

    applyStudyRequest(request, spoken = false) {
        if (this.sessionState !== 'running') return;
        const now = performance.now();
        if (now >= this.deadline) return;
        if (request?.type === 'end') {
            this.finishStudyRequest(spoken);
            return;
        }
        const rule = STUDY_PERMISSIONS[request?.type];
        if (!rule) {
            this.sayStudyReply('Hãy nói “Cho con tra bài 5 phút” hoặc “Cho con ra ngoài 3 phút”.', spoken);
            return;
        }
        if (this.permission) {
            this.sayStudyReply('Hãy kết thúc lượt xin phép đang chạy trước.', spoken);
            return;
        }
        const limits = this.permissionRules[request.type];
        const available = this.remainingPermission(request.type, now);
        if (available.turns === 0 || available.ms < 1000) {
            this.sayStudyReply('Đã hết lượt hoặc thời gian cho yêu cầu này trong phiên học.', spoken);
            return;
        }
        const maxMinutes = Math.min(MAX_PERMISSION_MINUTES, limits.turnMinutes);
        if (!Number.isInteger(request.minutes) || request.minutes < 1 || request.minutes > maxMinutes) {
            this.sayStudyReply('Mỗi lượt xin phép từ 1 đến ' + maxMinutes + ' phút.', spoken);
            return;
        }
        const deadline = Math.min(now + request.minutes * MINUTE_MS, now + available.ms, this.deadline);
        const seconds = Math.ceil((deadline - now) / 1000);
        this.permission = { type: request.type, startedAt: now, deadline, spoken };
        this.permissionUsage[request.type].turns++;
        if (request.type === 'phone') this.signals.clearPhone();
        else {
            this.signals.awaySince = null;
            this.studyReturn ??= new StudyReturn();
        }
        this.recordEvent('permission_' + request.type, { seconds });
        this.renderPermissionControls();
        this.renderPermissionClock(now);
        const duration = seconds % 60 === 0 ? seconds / 60 + ' phút' : timeLabel(seconds);
        this.sayStudyReply('Được. ' + rule.label + ' trong ' + duration + '.', spoken);
    }

    endPermission(message, spoken = this.permission?.spoken) {
        if (!this.permission) return;
        const { type, startedAt, deadline } = this.permission;
        this.permissionUsage[type].ms += Math.max(0, Math.min(performance.now(), deadline) - startedAt);
        this.permission = null;
        this.renderPermissionControls();
        if (message) this.sayStudyReply(message, spoken);
    }

    finishStudyRequest(spoken = false) {
        if (this.sessionState !== 'running') return;
        if (this.studyReturn) this.reportStudyReturn('request', spoken);
        else if (this.permission) this.endPermission('Đã quay lại theo dõi như bình thường.', spoken);
        else this.sayStudyReply('Hiện chưa có lượt xin phép đang chạy.', spoken);
    }

    reportStudyReturn(via, spoken = false) {
        if (!this.studyReturn) return;
        this.studyReturn = null;
        if (this.permission?.type === 'away') this.endPermission('', false);
        this.recordEvent('permission_return', { via });
        this.renderPermissionControls();
        this.sayStudyReply('Đã ghi nhận quay lại vùng học.', spoken);
    }

    renderPermissionControls() {
        const running = this.sessionState === 'running';
        const inSession = running || this.sessionState === 'paused';
        const automatic = this.handsFree.checked;
        this.voiceButton.hidden = automatic && !(running && this.handsFreeUnavailable);
        this.voiceButton.disabled = !running || !this.SpeechRecognition || Boolean(this.studyRecognition);
        this.voiceButton.textContent = this.studyRecognition ? 'Đang nghe…'
            : automatic ? 'Thử lại micro' : 'Nói yêu cầu';
        this.micState.hidden = !automatic;
        this.micState.textContent = !running ? 'Micro sẽ mở khi bắt đầu hoặc tiếp tục phiên học.'
            : this.studyVoiceReply ? 'Đang trả lời…'
            : this.studyMicOpen ? 'Micro đang nghe yêu cầu.'
            : this.studyRecognition || this.studyVoiceRetry ? 'Đang kết nối micro…' : 'Micro đang tạm dừng.';
        const busy = !running || Boolean(this.permission || (!automatic && this.studyRecognition));
        const now = performance.now();
        const phone = this.remainingPermission('phone', now);
        const away = this.remainingPermission('away', now);
        this.permissionPhone.disabled = busy || phone.turns === 0 || phone.ms < 1000;
        this.permissionAway.disabled = busy || away.turns === 0 || away.ms < 1000;
        this.permissionPhone.textContent = 'Tra bài ' + this.defaultRequestMinutes('phone') + ' phút';
        this.permissionAway.textContent = 'Ra ngoài ' + this.defaultRequestMinutes('away') + ' phút';
        for (const group of this.permissionRuleGroups) group.disabled = inSession;
        this.permissionBudget.hidden = !inSession;
        this.renderPermissionBudget(now);
        this.permissionEnd.hidden = !this.permission && !this.studyReturn;
        this.permissionEnd.textContent = this.studyReturn ? 'Đã quay lại' : 'Xong tra bài';
        this.permissionClock.hidden = !this.permission;
    }

    renderPermissionBudget(now) {
        if (this.permissionBudget.hidden) return;
        const lines = [];
        for (const [type, label] of [['phone', 'Tra bài'], ['away', 'Ra ngoài']]) {
            const { turns, ms } = this.remainingPermission(type, now);
            lines.push(label + ' · còn ' + turns + ' lượt · ' + timeLabel(Math.ceil(ms / 1000)));
        }
        const value = lines.join('\n');
        if (this.permissionBudget.textContent !== value) this.permissionBudget.textContent = value;
    }

    renderPermissionClock(now) {
        if (!this.permission) return;
        if (now >= this.permission.deadline) {
            if (this.permission.type === 'away' && !this.studyReturn?.expectedPresence) this.studyReturn = null;
            this.endPermission('Hết thời gian xin phép. Đã quay lại theo dõi như bình thường.');
            return;
        }
        const remaining = timeLabel(Math.ceil((this.permission.deadline - now) / 1000));
        const value = STUDY_PERMISSIONS[this.permission.type].label + ' · Còn ' + remaining;
        if (this.permissionClock.textContent !== value) this.permissionClock.textContent = value;
    }

    pauseSession(now) {
        if (this.sessionState !== 'running') return;
        this.visionEpoch++;
        this.remaining = Math.max(0, this.deadline - now);
        this.deadline = null;
        this.sessionState = 'paused';
        this.studyReturn = null;
        this.stopStudyListening();
        this.endPermission('Lượt xin phép đã kết thúc khi tạm dừng phiên.', false);
        this.signals.clear();
        this.boxes = [];
        this.renderUi();
    }

    finishSession(message) {
        if (this.sessionState === 'running') this.remaining = Math.max(0, this.deadline - performance.now());
        this.deadline = null;
        this.sessionState = 'finished';
        this.studyReturn = null;
        this.stopStudyListening();
        this.endPermission('Lượt xin phép đã kết thúc cùng phiên học.', false);
        this.autoZalo.checked = false;
        this.renderNoticeStatus('zalo');
        this.stopCamera(message);
    }

    renderFrame(now, image) {
        if (this.sessionState === 'running' && now >= this.deadline) {
            this.remaining = 0;
            this.finishSession('Đã hết thời gian phiên học. Camera đã tắt.');
            return;
        }
        this.renderClock(now);
        this.renderPermissionClock(now);
        this.renderPermissionBudget(now);
        if (image && this.sessionState === 'running' && this.vision && !this.visionPending) {
            void this.processVisionFrame(now, image);
        } else if (!image && this.sessionState === 'running' && now - this.lastDetection > 1600) {
            const message = 'Đang chờ khung hình mới từ camera.';
            if (this.observation.textContent !== message) this.observation.textContent = message;
        }
        if (this.visible && !document.hidden) this.draw();
    }

    async processVisionFrame(now, image) {
        const vision = this.vision;
        const permission = this.permission;
        const request = { epoch: this.visionEpoch };
        this.visionPending = request;
        this.lastDetection = now;
        let observation;
        try {
            observation = await vision.analyze(image, now, {
                desk: this.desk, phoneAllowed: permission?.type === 'phone', phoneInHand: this.phoneInHand.checked,
            });
            if (this.visionPending !== request || request.epoch !== this.visionEpoch || this.permission !== permission
                || this.sessionState !== 'running' || performance.now() - now > 2000) return;
            this.eventFrame = observation.image;
            this.observeVision(observation, now);
            if (this.visible && !document.hidden) this.draw();
        } catch {
            if (vision !== this.vision || this.sessionState !== 'running') return;
            this.pauseSession(performance.now());
            this.feedback.dataset.error = 'true';
            this.feedback.textContent = 'Bộ nhận diện đã tạm dừng. Hãy tắt rồi bật lại camera.';
            this.cameraState = 'degraded';
            this.renderUi();
        } finally {
            this.eventFrame = null;
            observation?.image?.close?.();
            if (this.visionPending === request) this.visionPending = null;
        }
    }

    observeVision({ boxes, person, phoneBox, held, handError, phoneCheckAvailable }, now) {
        this.boxes = boxes;
        const movement = this.studyReturn?.update(person, now);
        if (movement === 'left') this.recordEvent('permission_left');
        if (movement === 'returned') this.reportStudyReturn('camera');
        const phone = Boolean(phoneBox);
        const phoneAllowed = this.permission?.type === 'phone';
        if (handError && this.phoneInHand.checked) this.showPhoneHandError();
        const alertPhone = phone && (!this.phoneInHand.checked || held);
        const awayAllowed = this.permission?.type === 'away';
        const events = this.signals.update({ person, phone: alertPhone, phoneBox, phoneAllowed, awayAllowed }, now);
        let caption = 'Đang tìm người trong vùng học.';
        if (phoneAllowed && person && phone) {
            caption = 'Đang trong thời gian được phép tra bài bằng điện thoại.';
        } else if (awayAllowed && !person) {
            caption = 'Đang trong thời gian được phép ra ngoài.';
        } else if (person && phone && !alertPhone) {
            caption = 'Thấy điện thoại. Đang chờ nhận diện tay cầm.';
        } else if (person && alertPhone) {
            const seconds = Math.max(0, Math.ceil((this.signals.phoneMs - (now - this.signals.phoneSince)) / 1000));
            if (this.signals.phoneReported) caption = 'Đã ghi nhận điện thoại trong vùng học.';
            else if (seconds > 0) caption = 'Thấy điện thoại. Ghi nhận sau ' + seconds + ' giây nếu vẫn còn trong vùng học.';
            else if (!this.signals.phoneConfirmed) caption = 'Đang xác minh điện thoại qua thêm khung hình.';
            else caption = 'Thấy điện thoại. Đang chờ khoảng cách giữa hai cảnh báo.';
        } else if (person) {
            caption = phoneCheckAvailable ? 'Thấy người trong vùng học. Đang chờ thấy điện thoại.'
                : 'Đang theo dõi chỗ ngồi. Thử bật lại camera để khởi tạo nhận diện điện thoại.';
        } else if (phone) {
            caption = 'Thấy điện thoại. Camera đang tìm người trong vùng học.';
        }
        if (this.observation.textContent !== caption) this.observation.textContent = caption;
        for (const type of events) {
            this.recordEvent(type, type === 'phone' && held ? { held: true } : {});
        }
    }

    async loadPhoneHandDetector() {
        if (!this.vision || this.phoneHandLoad || this.phoneHandsReady) return;
        const vision = this.vision;
        this.handStatus.textContent = 'Đang khởi tạo nhận diện tay…';
        const load = vision.prepareHands();
        this.phoneHandLoad = load;
        try {
            await load;
            if (this.vision === vision) {
                this.phoneHandsReady = true;
                this.handStatus.textContent = '';
            }
        } catch {
            if (this.vision === vision && this.phoneInHand.checked) this.showPhoneHandError();
        } finally {
            if (this.phoneHandLoad === load) this.phoneHandLoad = null;
        }
    }

    showPhoneHandError() {
        const text = 'Chưa nhận diện được tay. Hãy bật lại camera hoặc bỏ tùy chọn này.';
        if (this.handStatus.textContent !== text) this.handStatus.textContent = text;
    }

    makeEvent(type) {
        return { id: crypto.randomUUID().replaceAll('-', ''), at: Date.now(), type };
    }

    captureStudyPhoto() {
        const image = this.eventFrame ?? this.cameraFrames.latestImage;
        if (!this.stream || !image) return '';
        const { width: videoWidth, height: videoHeight } = image;
        const { x, y, w, h } = this.desk;
        const sourceWidth = w * videoWidth;
        const sourceHeight = h * videoHeight;
        return captureCameraJpeg(image, {
            x: Math.max(0, (1 - x - w) * videoWidth), y: y * videoHeight, width: sourceWidth, height: sourceHeight,
        });
    }

    recordEvent(type, details = {}) {
        const selectedChannel = this.noticeChannel();
        const permissionEvent = type.startsWith('permission_');
        const channel = permissionEvent && selectedChannel !== 'telegram' ? '' : selectedChannel;
        const event = { ...this.makeEvent(type), ...details, channel, delivery: channel ? 'pending' : '' };
        const wantsPhoto = channel === 'telegram' && (permissionEvent || this.telegramPhoto.checked);
        this.addLogEvent(event);
        if (this.mobileSync) {
            const photo = this.captureStudyPhoto();
            void fetch("/api/mobile-sync/study", { method: "POST", signal: AbortSignal.timeout(9000),
                headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...event, photo }),
            }).catch(() => {});
        }
        if (type === 'phone') {
            this.feedback.textContent = channel ? 'Đã ghi nhận điện thoại. Xem trạng thái gửi qua ' + NOTICE_CHANNELS[channel] + ' trong Nhật ký.'
                : 'Đã ghi nhận điện thoại trong Nhật ký. Gửi tự động đang tắt.';
        }
        if (channel) this.deliver(event, wantsPhoto);
    }

    addLogEvent(event) {
        this.events = [event, ...this.events].slice(0, 40);
        this.saveLog();
        this.renderLog();
    }

    eventLabel(event) {
        if (event.type === 'phone' && event.held) return 'Thấy tay cầm điện thoại trong vùng học';
        const label = EVENT_LABELS[event.type];
        if (!event.type.startsWith('permission_') || !Number.isInteger(event.seconds) || event.seconds < 1) return label;
        return label + ' · ' + (event.seconds % 60 === 0 ? event.seconds / 60 + ' phút' : timeLabel(event.seconds));
    }

    async sendNotice(channel, { id, type, at, seconds, via, held }, photo = '') {
        const payload = { id, type, at };
        if (seconds !== undefined) payload.seconds = seconds;
        if (via !== undefined) payload.via = via;
        if (type === 'phone' && held === true) payload.held = true;
        if (photo) payload.photo = photo;
        try {
            const response = await fetch('/api/study/' + channel + '-event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(photo ? 20000 : 12000),
            });
            const result = await response.json();
            return { accepted: response.ok && result.accepted === true, reason: result.reason, photo: result.photo === true };
        } catch {
            return { accepted: false, reason: 'unknown' };
        }
    }

    async deliver(event, wantsPhoto) {
        const photo = wantsPhoto ? this.captureStudyPhoto() : '';
        if (wantsPhoto && !photo && event.type !== 'phone') {
            event.delivery = 'capture_failed';
            this.saveLog();
            this.renderLog();
            return;
        }
        const result = await this.sendNotice(event.channel, event, photo);
        event.delivery = result.accepted ? 'accepted'
            : result.reason === 'cooldown' ? 'limited' : result.reason === 'unknown' ? 'unknown' : 'failed';
        if (wantsPhoto && result.accepted) event.photoDelivery = result.photo ? 'sent' : 'unavailable';
        if (result.reason === 'photo_rejected') event.delivery = 'photo_rejected';
        this.saveLog();
        this.renderLog();
    }

    saveLog() {
        try { localStorage.setItem(EVENT_KEY, JSON.stringify(this.events)); } catch {
            this.feedback.textContent = 'Nhật ký chỉ giữ trong phiên hiện tại vì trình duyệt không lưu được.';
        }
    }

    renderLog() {
        const rows = this.events.map((event) => {
            const provider = event.channel === 'telegram' ? 'Telegram' : 'Zalo';
            const status = {
                pending: 'Đang gửi ' + provider,
                accepted: provider + ' đã tiếp nhận',
                limited: 'Trong thời gian chờ giữa hai tin',
                failed: provider + ' từ chối hoặc gửi lỗi',
                unknown: 'Chưa rõ kết quả gửi',
                capture_failed: 'Chưa chụp được ảnh camera',
                photo_rejected: 'Telegram từ chối ảnh',
            };
            const row = document.createElement('li');
            const label = document.createElement('strong');
            const detail = document.createElement('span');
            label.textContent = this.eventLabel(event);
            detail.textContent = formatter.format(event.at) + ' · ' + (status[event.delivery] || 'Chỉ lưu nhật ký trên máy');
            if (event.photoDelivery === 'sent') detail.textContent += ' · Có ảnh';
            if (event.photoDelivery === 'unavailable') detail.textContent += ' · Chưa gửi được ảnh';
            row.append(label, detail);
            return row;
        });
        this.log.replaceChildren(...rows);
        this.emptyLog.hidden = rows.length > 0;
        this.copyButton.disabled = !rows.length;
        this.clearButton.disabled = !rows.length;
    }

    renderClock(now) {
        const ms = this.sessionState === 'running' ? this.deadline - now : this.remaining;
        const text = timeLabel(Math.max(0, Math.ceil(ms / 1000)));
        if (this.clock.textContent !== text) this.clock.textContent = text;
    }

    renderUi() {
        const live = Boolean(this.stream);
        const running = this.sessionState === 'running';
        const paused = this.sessionState === 'paused';
        const ready = this.cameraState === 'ready';
        this.cameraLive.hidden = !live;
        this.stage.dataset.live = String(live);
        this.stage.dataset.session = this.sessionState;
        this.cameraButton.textContent = live ? 'Tắt camera' : this.cameraState === 'opening' ? 'Hủy mở camera' : 'Bật camera';
        this.cameraButton.setAttribute('aria-pressed', String(live));
        this.cameraStateLabel.textContent = live ? 'Camera đang bật' : this.cameraState === 'opening' ? 'Đang mở camera' : 'Camera tắt';
        this.sessionStateLabel.textContent = running ? 'Đang theo dõi phiên học'
            : paused ? 'Phiên học tạm dừng' : this.sessionState === 'finished' ? 'Phiên học đã kết thúc' : 'Chưa bắt đầu phiên';
        this.duration.disabled = running || paused;
        this.sessionButton.disabled = !ready;
        this.sessionButton.textContent = running ? 'Tạm dừng' : paused ? 'Tiếp tục' : 'Bắt đầu phiên học';
        this.addTimeButton.hidden = !(running || paused);
        this.endButton.hidden = !(running || paused);
        this.editButton.disabled = !live || running;
        this.resetButton.disabled = !live || running;
        if (!running) this.observation.textContent = !live ? 'Bật camera để thiết lập vùng học.'
            : !ready ? (this.cameraState === 'degraded' ? 'Bộ nhận diện cần khởi động lại.' : 'Đang chờ bộ nhận diện.')
            : paused ? 'Đang tạm dừng ghi nhận sự kiện.' : 'Sẵn sàng bắt đầu phiên học.';
        this.renderClock(performance.now());
        this.renderPermissionControls();
    }

    setEdit(editing) {
        this.editing = editing;
        this.draft = this.drag = null;
        this.stage.dataset.editing = String(editing);
        this.editButton.setAttribute('aria-pressed', String(editing));
        this.editButton.textContent = editing ? 'Hủy chọn vùng' : 'Chọn vùng học';
        this.zoneHint.classList.toggle('hidden', !editing);
        if (this.visible && !document.hidden && this.stream) this.draw();
    }

    zonePoint(event) {
        if (!this.video.videoWidth) return null;
        const rect = this.stage.getBoundingClientRect();
        const frame = fitFrame(this.video, this.stage.clientWidth, this.stage.clientHeight);
        return {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left - this.stage.clientLeft - frame.x) / frame.w)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top - this.stage.clientTop - frame.y) / frame.h)),
        };
    }

    beginZone(event) {
        if (!this.editing) return;
        const point = this.zonePoint(event);
        if (!point) return;
        this.stage.setPointerCapture(event.pointerId);
        this.drag = point;
    }

    moveZone(event) {
        if (!this.drag) return;
        const point = this.zonePoint(event);
        if (!point) return;
        this.draft = {
            x: Math.min(this.drag.x, point.x),
            y: Math.min(this.drag.y, point.y),
            w: Math.abs(this.drag.x - point.x),
            h: Math.abs(this.drag.y - point.y),
        };
        this.draw();
    }

    endZone(event) {
        if (!this.drag) return;
        this.moveZone(event);
        if (this.draft?.w >= .15 && this.draft.h >= .15) {
            this.desk = this.draft;
            this.signals.clear();
            this.feedback.textContent = 'Đã chọn vùng học.';
            this.setEdit(false);
        } else this.drag = this.draft = null;
    }

    draw() {
        const width = this.stage.clientWidth;
        const height = this.stage.clientHeight;
        if (!width || !height) return;
        if (this.canvas.width !== width || this.canvas.height !== height) {
            this.canvas.width = width;
            this.canvas.height = height;
        }
        const context = this.context;
        const frame = fitFrame(this.video, width, height);
        context.clearRect(0, 0, width, height);
        context.save();
        context.translate(frame.x, frame.y);
        const zone = this.draft || this.desk;
        const zx = zone.x * frame.w;
        const zy = zone.y * frame.h;
        const zw = zone.w * frame.w;
        const zh = zone.h * frame.h;
        context.fillStyle = '#12282236';
        context.beginPath();
        context.rect(0, 0, frame.w, frame.h);
        context.rect(zx, zy, zw, zh);
        context.fill('evenodd');
        context.strokeStyle = this.editing ? '#f9d48d' : '#beedc0';
        context.lineWidth = 2;
        context.setLineDash(this.editing ? [] : [7,5]);
        context.strokeRect(zx, zy, zw, zh);
        context.setLineDash([]);
        context.font = '600 12px system-ui';
        context.textBaseline = 'top';
        const mark = (x, y, text, color) => {
            context.fillStyle = '#172b25ee';
            context.fillRect(x, y, Math.ceil(context.measureText(text).width) + 10, 20);
            context.fillStyle = color;
            context.fillText(text, x + 5, y + 3);
        };
        if (zw >= 75) mark(zx + 4, zy + 4, 'Vùng học', '#e1f3db');
        for (const box of this.boxes) {
            const color = box.label === 'cell phone' ? '#ffcf83' : '#b9edc3';
            const x = Math.max(0, box.x) * frame.w;
            const y = Math.max(0, box.y) * frame.h;
            context.strokeStyle = color;
            context.strokeRect(x, y, Math.min(box.w * frame.w, frame.w - x), Math.min(box.h * frame.h, frame.h - y));
            mark(x, y > 22 ? y - 20 : y + 2, box.label === 'cell phone' ? 'Điện thoại' : 'Người', color);
        }
        context.restore();
    }
}

