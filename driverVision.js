import { readDriverFace } from './driverSignals.js';

export class DriverVision {
    async open(signal) {
        const { FaceLandmarker, FilesetResolver } = await import('./libs/mediapipe/vision_bundle.mjs');
        const files = await FilesetResolver.forVisionTasks('/libs/mediapipe/wasm');
        signal?.throwIfAborted();
        try {
            this.detector = await FaceLandmarker.createFromOptions(files, {
                baseOptions: { modelAssetPath: '/libs/mediapipe/face_landmarker.task', delegate: 'CPU' },
                runningMode: 'VIDEO',
                numFaces: 1,
                outputFaceBlendshapes: true,
                minFaceDetectionConfidence: .6,
                minFacePresenceConfidence: .6,
                minTrackingConfidence: .6,
            });
            signal?.throwIfAborted();
        } catch (error) {
            this.close();
            throw error;
        }
    }

    analyze(image, at, { overlay }) {
        const result = this.detector.detectForVideo(image, at);
        const reading = readDriverFace(result, image.width, image.height);
        const points = reading && overlay
            ? [33, 133, 159, 145, 362, 263, 386, 374].map((index) => result.faceLandmarks[0][index])
            : null;
        return { reading, points, image };
    }

    close() {
        this.detector?.close();
        this.detector = null;
    }
}
