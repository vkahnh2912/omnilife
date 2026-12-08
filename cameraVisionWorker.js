let vision;

self.onmessage = async ({ data: { id, action, kind, image, at, options } }) => {
    try {
        if (action === 'open') {
            if (kind === 'hands') {
                const { HandGestureVision } = await import('./handGestureVision.js');
                vision = new HandGestureVision();
            } else if (kind === 'driver') {
                const { DriverVision } = await import('./driverVision.js');
                vision = new DriverVision();
            } else {
                const { StudyVision } = await import('./studyVision.js');
                vision = new StudyVision();
            }
            await vision.open();
            self.postMessage({ id });
        } else if (action === 'prepareHands') {
            await vision.prepareHands();
            self.postMessage({ id });
        } else if (action === 'analyze') {
            const observation = vision.analyze(image, at, options);
            if (observation.image === image) self.postMessage({ id, observation }, [image]);
            else {
                image.close();
                self.postMessage({ id, observation });
            }
        }
    } catch {
        image?.close();
        self.postMessage({ id, failed: true });
    }
};
