export class HandGestureVision {
    async open(signal) {
        const { HandLandmarker, FilesetResolver } = await import('./libs/mediapipe/vision_bundle.mjs');
        const files = await FilesetResolver.forVisionTasks('/libs/mediapipe/wasm');
        signal?.throwIfAborted();
        this.detector = await HandLandmarker.createFromOptions(files, {
            baseOptions: { modelAssetPath: '/libs/mediapipe/hand_landmarker.task', delegate: 'CPU' },
            numHands: 2,
            runningMode: 'VIDEO',
        });
        if (signal?.aborted) {
            this.close();
            signal.throwIfAborted();
        }
    }

    analyze(image, at) {
        return { landmarks: this.detector.detectForVideo(image, at).landmarks };
    }

    close() {
        this.detector?.close();
        this.detector = null;
    }
}
