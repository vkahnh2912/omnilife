export const STUDY_RULES = Object.freeze({ phoneMs: 8000, awayMs: 30000, repeatMs: 120000 });
export const DEFAULT_DESK = Object.freeze({ x: .08, y: .12, w: .84, h: .81 });
const MAX_SAMPLE_GAP = 2200;
const DROPOUT_MS = 1300;
const PHONE_MIN_SCORE = .62;
const MIN_PHONE_SAMPLES = 5;
const MIN_PHONE_COVERAGE = .7;
const PHONE_DISTRACTORS = new Set(['bottle', 'cup', 'wine glass', 'laptop', 'keyboard', 'mouse', 'remote', 'book', 'tv']);
export const STUDY_DETECTOR_OPTIONS = Object.freeze({
    scoreThreshold: .28,
    maxResults: 24,
    categoryAllowlist: Object.freeze(['person', 'cell phone', ...PHONE_DISTRACTORS]),
});

export const EVENT_LABELS = Object.freeze({
    phone: 'Thấy điện thoại trong vùng học',
    away: 'Chưa thấy người trong vùng học',
    permission_phone: 'Đã cho phép tra bài bằng điện thoại',
    permission_away: 'Đã cho phép ra ngoài',
    permission_left: 'Đã ghi nhận rời vùng học',
    permission_return: 'Đã ghi nhận quay lại vùng học',
});

function overlap(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return Math.max(0, w) * Math.max(0, h);
}

function center(box) {
    return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function plausiblePhone(box, width, height) {
    const horizontal = box.w * width;
    const vertical = box.h * height;
    const shortEdge = Math.min(horizontal, vertical);
    const longEdge = Math.max(horizontal, vertical);
    return box.score >= PHONE_MIN_SCORE && shortEdge >= 12 && longEdge >= 24
        && longEdge <= shortEdge * 3.1 && box.w * box.h <= .34;
}

export function classifyFrame(detections, desk, width, height) {
    if (!(width > 0 && height > 0)) return [];
    const candidates = [];
    for (const { boundingBox, categories } of detections) {
        if (!boundingBox) continue;
        const w = boundingBox.width / width;
        const h = boundingBox.height / height;
        if (!(w > 0 && h > 0)) continue;
        const x = 1 - boundingBox.originX / width - w;
        const y = boundingBox.originY / height;
        for (const { categoryName: label, score } of categories ?? []) {
            if (score >= STUDY_DETECTOR_OPTIONS.scoreThreshold) candidates.push({ label, score, x, y, w, h });
        }
    }
    const distractors = candidates.filter(({ label }) => PHONE_DISTRACTORS.has(label));
    return candidates.filter((box) => {
        const area = box.w * box.h;
        if (box.label === 'person') {
            return box.score >= .5 && overlap(box, desk) >= Math.min(area, desk.w * desk.h) * .3;
        }
        if (box.label !== 'cell phone' || !plausiblePhone(box, width, height)) return false;
        const { x, y } = center(box);
        if (x < desk.x || x > desk.x + desk.w || y < desk.y || y > desk.y + desk.h) return false;
        return !distractors.some((other) => {
            const shared = overlap(box, other);
            const otherArea = other.w * other.h;
            const smaller = Math.min(area, otherArea);
            const larger = Math.max(area, otherArea);
            // A real phone in front of a much larger laptop should still count.
            return other.score >= Math.min(.55, box.score - .14)
                && smaller >= .4 * larger && shared >= .65 * smaller;
        });
    }).sort((a, b) => b.score - a.score);
}

function samePhone(previous, next) {
    if (!previous || !next) return true;
    const a = center(previous);
    const b = center(next);
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    return distance <= Math.max(.08, .85 * Math.max(previous.w, previous.h, next.w, next.h));
}

export function allowsPhoneAlert(categories) {
    const phoneLabel = /cellular telephone|cellphone|cell phone|mobile phone|smartphone|ipod|hand-held computer/i;
    const distractorLabel = /bottle|jug|mug|cup\b|goblet|laptop|notebook|keyboard|remote control|pencil box|book jacket|binder|\bmouse\b|desktop computer|monitor/i;
    const phoneScore = categories.find(({ categoryName }) => phoneLabel.test(categoryName))?.score ?? 0;
    const competingItem = categories.some(({ categoryName, score }) => (
        distractorLabel.test(categoryName) && score >= .26 && score >= phoneScore + .10
    ) || (
        !phoneLabel.test(categoryName) && score >= .50 && phoneScore < .12
    ));
    return phoneScore >= .08 && !competingItem;
}

export function hasPhoneGrip(hands, box) {
    const near = (point, paddingX, paddingY) => point && 1 - point.x >= box.x - paddingX
        && 1 - point.x <= box.x + box.w + paddingX
        && point.y >= box.y - paddingY && point.y <= box.y + box.h + paddingY;
    const marginX = Math.max(.012, box.w * .30);
    const marginY = Math.max(.012, box.h * .22);
    return hands.some((hand) => {
        const pads = [8, 12, 16, 20].map((index) => hand[index]);
        const fingers = pads.filter((point) => near(point, marginX, marginY));
        const thumb = hand[4];
        const hasContact = [thumb, ...fingers].some((point) => near(point, box.w * .08, box.h * .08));
        return hasContact && ((near(thumb, marginX, marginY) && fingers.length >= 1) || fingers.length >= 3);
    });
}

export class StudySignals {
    constructor(phoneMs = STUDY_RULES.phoneMs) {
        this.lastAlert = { phone: -Infinity, away: -Infinity };
        this.phoneMs = phoneMs;
        this.clear();
    }

    clear() {
        this.lastFrame = null;
        this.clearPhone();
        this.awaySince = null;
        this.seenPerson = false;
        this.awayReported = false;
    }

    clearPhone() {
        this.lastPhone = null;
        this.phoneSince = null;
        this.phoneBox = null;
        this.phoneSamples = 0;
        this.phoneFrames = 0;
        this.phoneReported = false;
    }

    setPhoneDelay(phoneMs) {
        if (this.phoneMs === phoneMs) return;
        this.phoneMs = phoneMs;
        this.clearPhone();
    }

    get phoneConfirmed() {
        return this.phoneSamples >= MIN_PHONE_SAMPLES && this.phoneSamples >= this.phoneFrames * MIN_PHONE_COVERAGE;
    }

    update({ person, phone, phoneBox, phoneAllowed = false, awayAllowed = false }, now, verifyPhone) {
        if (this.lastFrame !== null && now - this.lastFrame > MAX_SAMPLE_GAP) this.clear();
        const previousFrame = this.lastFrame;
        this.lastFrame = now;

        if (person) this.seenPerson = true;
        if (person || awayAllowed) {
            this.awaySince = null;
            this.awayReported = false;
        } else if (this.seenPerson) {
            this.awaySince ??= now;
        }

        if (phoneAllowed) {
            this.clearPhone();
        } else if (person && phone) {
            if (this.lastPhone !== null && ((previousFrame !== this.lastPhone && now - this.lastPhone > DROPOUT_MS)
                || !samePhone(this.phoneBox, phoneBox))) {
                this.clearPhone();
            }
            this.phoneSince ??= now;
            this.lastPhone = now;
            this.phoneBox = phoneBox ?? null;
            this.phoneSamples++;
        } else if (!person || this.lastPhone === null || now - this.lastPhone > DROPOUT_MS) {
            this.clearPhone();
        }
        if (this.phoneSince !== null) this.phoneFrames++;

        const events = [];
        if (!phoneAllowed && person && phone && !this.phoneReported && this.phoneConfirmed && now - this.phoneSince >= this.phoneMs
            && now - this.lastAlert.phone >= STUDY_RULES.repeatMs) {
            if (verifyPhone && !verifyPhone()) {
                this.clearPhone();
            } else {
                this.phoneReported = true;
                this.lastAlert.phone = now;
                events.push('phone');
            }
        }
        if (this.awaySince !== null && !this.awayReported && now - this.awaySince >= STUDY_RULES.awayMs
            && now - this.lastAlert.away >= STUDY_RULES.repeatMs) {
            this.awayReported = true;
            this.lastAlert.away = now;
            events.push('away');
        }
        return events;
    }
}

