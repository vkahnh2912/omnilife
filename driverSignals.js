const LEFT_EYE = [33, 160, 158, 133, 153, 144];
const RIGHT_EYE = [362, 385, 387, 263, 373, 380];

export const DRIVER_RULES = Object.freeze({
    calibrationMs: 2500,
    droopThreshold: .33,
    droopRelease: .28,
    droopMs: 1000,
    cautionClosureMs: 750,
    closureMs: 1500,
    windowMs: 30000,
    minimumObservedMs: 18000,
    cautionShare: .18,
    closedShare: .25,
    sampleGapMs: 550,
    mouthOpenMs: 1200,
});

function distance(a, b, width, height) {
    return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
}

function measureEye(points, indices, width, height) {
    const [a, b, c, d, e, f] = indices.map((index) => points[index]);
    if (![a, b, c, d, e, f].every(Boolean)) return null;
    const openWidth = distance(a, d, width, height);
    if (openWidth < 9) return null;
    return {
        width: openWidth,
        ratio: (distance(b, f, width, height) + distance(c, e, width, height)) / (2 * openWidth),
    };
}

export function readDriverFace(result, width, height) {
    const points = result?.faceLandmarks?.[0];
    if (!points || width < 1 || height < 1) return null;
    const left = measureEye(points, LEFT_EYE, width, height);
    const right = measureEye(points, RIGHT_EYE, width, height);
    if (!left || !right || Math.min(left.width, right.width) / Math.max(left.width, right.width) < .48) return null;
    if (!Number.isFinite(left.ratio + right.ratio)) return null;
    const hasMouth = [61, 291, 13, 14].every((index) => Boolean(points[index]));
    const mouthWidth = hasMouth ? distance(points[61], points[291], width, height) : 0;
    const categories = result.faceBlendshapes?.[0]?.categories ?? [];
    const score = (name) => categories.find(({ categoryName }) => categoryName === name)?.score;
    return {
        left: left.ratio,
        right: right.ratio,
        blinkLeft: score('eyeBlinkLeft'),
        blinkRight: score('eyeBlinkRight'),
        mouth: mouthWidth >= 9 ? distance(points[13], points[14], width, height) / mouthWidth : null,
        jaw: score('jawOpen'),
    };
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function eyeClosed(value, baseline, blink, alreadyClosed) {
    const relative = value / baseline;
    const edge = alreadyClosed ? .76 : .66;
    return relative <= .43 || (relative <= edge && (blink === undefined || blink >= (alreadyClosed ? .4 : .52)));
}

export class DriverSignals {
    constructor() {
        this.reset();
    }

    reset() {
        this.baseline = null;
        this.calibration = [];
        this.calibrationSince = null;
        this.window = [];
        this.firstObservedAt = null;
        this.interrupt();
    }

    interrupt() {
        this.lastAt = null;
        this.closedSince = null;
        this.droopSince = null;
        this.mouthSince = null;
        if (!this.baseline) {
            this.calibration.length = 0;
            this.calibrationSince = null;
        }
    }

    update(reading, now) {
        if (!reading) {
            this.interrupt();
            return { state: 'unseen' };
        }
        if (this.lastAt !== null && now - this.lastAt > DRIVER_RULES.sampleGapMs) this.interrupt();
        if (!this.baseline) {
            this.lastAt = now;
            this.calibrate(reading, now);
            if (!this.baseline) {
                const progress = this.calibrationSince === null ? 0 : (now - this.calibrationSince) / DRIVER_RULES.calibrationMs;
                return { state: 'calibrating', progress: Math.min(.99, progress) };
            }
        }

        const alreadyClosed = this.closedSince !== null;
        const relativeOpening = Math.max(reading.left / this.baseline.left, reading.right / this.baseline.right);
        const eyeClosure = Math.min(1, Math.max(0, 1 - relativeOpening));
        const droopThreshold = this.droopSince === null ? DRIVER_RULES.droopThreshold : DRIVER_RULES.droopRelease;
        if (eyeClosure >= droopThreshold) this.droopSince ??= now;
        else this.droopSince = null;
        const drooping = this.droopSince !== null && now - this.droopSince >= DRIVER_RULES.droopMs;
        const closed = eyeClosed(reading.left, this.baseline.left, reading.blinkLeft, alreadyClosed)
            && eyeClosed(reading.right, this.baseline.right, reading.blinkRight, alreadyClosed);
        if (closed) this.closedSince ??= now;
        else this.closedSince = null;
        const closedMs = this.closedSince === null ? 0 : now - this.closedSince;

        if (reading.mouth >= .48 && (reading.jaw === undefined || reading.jaw >= .48)) this.mouthSince ??= now;
        else this.mouthSince = null;
        const mouthOpen = reading.mouth === null ? null
            : this.mouthSince !== null && now - this.mouthSince >= DRIVER_RULES.mouthOpenMs;

        this.firstObservedAt ??= now;
        if (this.lastAt !== null && now > this.lastAt) {
            this.window.push({ start: this.lastAt, end: now, closed: alreadyClosed && closed });
        }
        this.lastAt = now;
        const { share, observedMs } = this.measureWindow(now);
        const span = Math.min(DRIVER_RULES.windowMs, now - this.firstObservedAt);
        const enoughData = observedMs >= DRIVER_RULES.minimumObservedMs && observedMs >= span * .75;
        const reason = closedMs >= DRIVER_RULES.closureMs ? 'closure'
            : enoughData && share >= DRIVER_RULES.closedShare ? 'frequent' : '';
        const cautionReason = closedMs >= DRIVER_RULES.cautionClosureMs ? 'closure'
            : drooping ? 'droop' : enoughData && share >= DRIVER_RULES.cautionShare ? 'frequent' : '';
        return {
            state: reason ? 'alert' : closed ? 'checking' : drooping ? 'drooping' : 'observing',
            level: reason ? 'high' : cautionReason ? 'caution' : 'normal',
            reason, cautionReason, closedMs, eyeClosure, share: enoughData ? share : null, mouthOpen,
        };
    }

    calibrate(reading, now) {
        const open = reading.left >= (reading.blinkLeft === undefined ? .12 : .085)
            && reading.right >= (reading.blinkRight === undefined ? .12 : .085)
            && (reading.blinkLeft ?? 0) <= .42 && (reading.blinkRight ?? 0) <= .42;
        if (open) {
            this.calibrationSince ??= now;
            this.calibration.push(reading);
        }
        if (this.calibration.length < 14 || now - this.calibrationSince < DRIVER_RULES.calibrationMs) return;
        this.baseline = {
            left: median(this.calibration.map(({ left }) => left)),
            right: median(this.calibration.map(({ right }) => right)),
        };
        this.calibration.length = 0;
    }

    measureWindow(now) {
        const earliest = now - DRIVER_RULES.windowMs;
        while (this.window.length && this.window[0].end <= earliest) this.window.shift();
        let closedMs = 0;
        let observedMs = 0;
        for (const frame of this.window) {
            const duration = frame.end - Math.max(frame.start, earliest);
            observedMs += duration;
            if (frame.closed) closedMs += duration;
        }
        return { share: observedMs ? closedMs / observedMs : 0, observedMs };
    }
}
