import { StudyVision } from './studyVision.js';
import { DriverVision } from './driverVision.js';
import { HandGestureVision } from './handGestureVision.js';

class CameraVisionWorkerClient {
    constructor() {
        this.worker = new Worker(new URL('./cameraVisionWorker.js', import.meta.url));
        this.requests = new Map();
        this.nextId = 0;
        this.worker.onmessage = ({ data: { id, failed, observation } }) => {
            const request = this.requests.get(id);
            if (!request) {
                observation?.image?.close();
                return;
            }
            this.requests.delete(id);
            if (failed) request.reject(new Error('Bộ nhận diện camera gặp lỗi.'));
            else request.resolve(observation);
        };
        this.worker.onerror = () => this.close();
    }

    request(action, details = {}, transfer = []) {
        if (!this.worker) return Promise.reject(new Error('Bộ nhận diện đã ngắt.'));
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            this.requests.set(id, { resolve, reject });
            try {
                this.worker.postMessage({ id, action, ...details }, transfer);
            } catch (error) {
                this.requests.delete(id);
                reject(error);
            }
        });
    }

    prepareHands() {
        return this.request('prepareHands');
    }

    async analyze(source, at, options) {
        const image = await createImageBitmap(source);
        try {
            return await this.request('analyze', { image, at, options }, [image]);
        } catch (error) {
            image.close();
            throw error;
        }
    }

    close() {
        this.worker?.terminate();
        this.worker = null;
        for (const request of this.requests.values()) request.reject(new Error('Bộ nhận diện đã ngắt.'));
        this.requests.clear();
    }
}

export async function openCameraVision(kind, signal) {
    signal.throwIfAborted();
    if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function') {
        let worker;
        let timeout;
        const onAbort = () => worker?.close();
        signal.addEventListener('abort', onAbort, { once: true });
        try {
            worker = new CameraVisionWorkerClient();
            timeout = setTimeout(onAbort, 15000);
            await worker.request('open', { kind });
            signal.throwIfAborted();
            return worker;
        } catch {
            worker?.close();
            signal.throwIfAborted();
        } finally {
            clearTimeout(timeout);
            signal.removeEventListener('abort', onAbort);
        }
    }
    const vision = kind === 'hands' ? new HandGestureVision() : kind === 'driver' ? new DriverVision() : new StudyVision();
    await vision.open(signal);
    return vision;
}
