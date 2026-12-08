export class CameraFrames {
    constructor(video, interval, onSample) {
        this.video = video;
        this.interval = interval;
        this.onSample = onSample;
        this.image = document.createElement('canvas');
        this.context = this.image.getContext('2d');
    }

    start(track) {
        this.stop();
        const run = { lastSample: -Infinity, videoTime: -1, reader: null };
        this.run = run;
        try {
            if (typeof MediaStreamTrackProcessor === 'function') {
                run.reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
                void this.readTrack(run);
            }
        } catch {
            // Browsers without a usable track reader sample the video element instead.
        }
        run.timer = setInterval(() => {
            const now = performance.now();
            if (this.run !== run) return;
            if (!run.reader && this.video.readyState >= 2 && this.video.currentTime !== run.videoTime) {
                run.videoTime = this.video.currentTime;
                this.sample(run, this.video, this.video.videoWidth, this.video.videoHeight, now);
            } else if (now - run.lastSample >= Math.max(this.interval * 2, 350)) {
                this.hasImage = false;
                this.onSample(now, null);
            }
        }, this.interval);
    }

    async readTrack(run) {
        const reader = run.reader;
        try {
            while (this.run === run) {
                const { done, value: frame } = await reader.read();
                if (done) break;
                try {
                    if (this.run === run) this.sample(run, frame, frame.displayWidth, frame.displayHeight, performance.now());
                } finally {
                    frame.close();
                }
            }
        } catch {
            // A stopped or failed reader falls back to the existing video preview.
        } finally {
            reader.releaseLock();
            run.reader = null;
        }
    }

    sample(run, source, width, height, now) {
        if (!width || !height || now - run.lastSample < this.interval) return;
        if (this.image.width !== width) this.image.width = width;
        if (this.image.height !== height) this.image.height = height;
        this.context.drawImage(source, 0, 0, width, height);
        run.lastSample = now;
        this.hasImage = true;
        this.onSample(now, this.image);
    }

    stop() {
        const run = this.run;
        this.run = null;
        this.hasImage = false;
        if (!run) return;
        clearInterval(run.timer);
        run.reader?.cancel().catch(() => {});
    }

    get latestImage() {
        return this.hasImage ? this.image : null;
    }
}

export function captureCameraJpeg(image, { x = 0, y = 0, width = image?.width, height = image?.height } = {}) {
    if (!image || !(width >= 1 && height >= 1)) return '';
    const scale = Math.min(1, 960 / Math.max(width, height));
    try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
        const prefix = 'data:image/jpeg;base64,';
        const maxLength = 400000 + prefix.length;
        let jpeg = canvas.toDataURL('image/jpeg', .76);
        if (jpeg.length > maxLength) jpeg = canvas.toDataURL('image/jpeg', .56);
        if (!jpeg.startsWith(prefix) || jpeg.length > maxLength) return '';
        return jpeg.slice(prefix.length);
    } catch {
        return '';
    }
}
