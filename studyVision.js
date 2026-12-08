import { allowsPhoneAlert, classifyFrame, hasPhoneGrip, STUDY_DETECTOR_OPTIONS } from './studySignals.js';

function createCanvas(width, height) {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

export class StudyVision {
    async open(signal) {
        const api = await import('./libs/mediapipe/vision_bundle.mjs');
        const files = await api.FilesetResolver.forVisionTasks('/libs/mediapipe/wasm');
        signal?.throwIfAborted();
        this.api = api;
        this.files = files;
        try {
            this.detector = await api.ObjectDetector.createFromOptions(files, {
                baseOptions: { modelAssetPath: '/libs/mediapipe/study_object_detector.tflite', delegate: 'CPU' },
                runningMode: 'VIDEO',
                ...STUDY_DETECTOR_OPTIONS,
            });
            signal?.throwIfAborted();
            try {
                this.itemClassifier = await api.ImageClassifier?.createFromOptions(files, {
                    baseOptions: { modelAssetPath: '/libs/mediapipe/study_item_classifier.tflite', delegate: 'CPU' },
                    runningMode: 'IMAGE',
                    maxResults: 5,
                });
            } catch {
                // The camera can still track presence if phone verification is unavailable.
            }
            signal?.throwIfAborted();
        } catch (error) {
            this.close();
            throw error;
        }
    }

    async prepareHands() {
        if (this.handDetector) return;
        const detector = await this.api.HandLandmarker.createFromOptions(this.files, {
            baseOptions: { modelAssetPath: '/libs/mediapipe/hand_landmarker.task', delegate: 'CPU' },
            runningMode: 'VIDEO',
            numHands: 2,
        });
        if (this.closed) detector.close();
        else this.handDetector = detector;
    }

    analyze(image, at, { desk, phoneAllowed, phoneInHand }) {
        const { width, height } = image;
        const { detections } = this.detector.detectForVideo(image, at);
        let candidates = classifyFrame(detections, desk, width, height);
        const personBox = candidates.find((box) => box.label === 'person');
        const person = Boolean(personBox);
        const phoneCheckAvailable = Boolean(this.itemClassifier);
        if (phoneCheckAvailable && person && !phoneAllowed && !candidates.some((box) => box.label === 'cell phone')) {
            const nearby = this.detectPhoneNearPerson(personBox, image, at);
            if (nearby.length) candidates = classifyFrame([...detections, ...nearby], desk, width, height);
        }
        const phoneBox = candidates.find((box) => box.label === 'cell phone' && this.verifyPhoneCrop(image, box));
        const boxes = candidates.filter((box) => box.label === 'person' || box === phoneBox);
        let held = false;
        let handError = false;
        if (person && phoneBox && !phoneAllowed && phoneInHand && this.handDetector) {
            try {
                const { landmarks } = this.handDetector.detectForVideo(image, at);
                held = hasPhoneGrip(landmarks ?? [], phoneBox);
            } catch {
                handError = true;
            }
        }
        return { boxes, person, phoneBox, held, handError, phoneCheckAvailable, image };
    }

    detectPhoneNearPerson(person, image, at) {
        const { width, height } = image;
        const personLeft = (1 - person.x - person.w) * width;
        const personWidth = person.w * width;
        const personHeight = person.h * height;
        const padding = Math.max(personWidth * .4, personHeight * .12);
        const x = Math.max(0, Math.floor(personLeft - padding));
        const y = Math.max(0, Math.floor(person.y * height - personHeight * .02));
        const right = Math.min(width, Math.ceil(personLeft + personWidth + padding));
        const bottom = Math.min(height, Math.ceil(person.y * height + personHeight * .79));
        const w = right - x;
        const h = bottom - y;
        if (w < 64 || h < 64 || (w >= width * .85 && h >= height * .85)) return [];
        this.phoneFocus ??= createCanvas(w, h);
        if (this.phoneFocus.width !== w) this.phoneFocus.width = w;
        if (this.phoneFocus.height !== h) this.phoneFocus.height = h;
        this.phoneFocus.getContext('2d').drawImage(image, x, y, w, h, 0, 0, w, h);
        const { detections } = this.detector.detectForVideo(this.phoneFocus, at + 1);
        return detections.filter(({ boundingBox }) => boundingBox).map(({ boundingBox, categories }) => ({
            boundingBox: { ...boundingBox, originX: boundingBox.originX + x, originY: boundingBox.originY + y },
            categories: (categories ?? []).filter(({ categoryName }) => categoryName !== 'person'),
        }));
    }

    verifyPhoneCrop(image, box) {
        if (!this.itemClassifier) return false;
        const { width, height } = image;
        const margin = .08;
        const x = Math.max(0, (1 - box.x - box.w * (1 + margin)) * width);
        const y = Math.max(0, (box.y - box.h * margin) * height);
        const w = Math.min(width - x, box.w * (1 + 2 * margin) * width);
        const h = Math.min(height - y, box.h * (1 + 2 * margin) * height);
        try {
            this.itemCrop ??= createCanvas(224, 224);
            const scale = 224 / Math.max(w, h);
            const context = this.itemCrop.getContext('2d');
            context.fillStyle = '#777';
            context.fillRect(0, 0, 224, 224);
            context.drawImage(image, x, y, w, h, (224 - w * scale) / 2, (224 - h * scale) / 2, w * scale, h * scale);
            const { classifications } = this.itemClassifier.classify(this.itemCrop);
            return allowsPhoneAlert(classifications[0]?.categories ?? []);
        } catch {
            return false;
        }
    }

    close() {
        this.closed = true;
        this.detector?.close();
        this.detector = null;
        this.itemClassifier?.close();
        this.itemClassifier = null;
        this.handDetector?.close();
        this.handDetector = null;
    }
}
