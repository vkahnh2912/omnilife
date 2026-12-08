const TITLES = {
    'driver.warning': 'OmniLife · Cảnh báo tài xế',
    'driver.stop_requested': 'OmniLife · Yêu cầu dừng an toàn',
    'driver.continued_after_request': 'OmniLife · Xe vẫn di chuyển',
    'driver.rest_interrupted': 'OmniLife · Xe di chuyển trước khi hết giờ nghỉ',
    'driver.moved_after_rest': 'OmniLife · Xe di chuyển sau giờ nghỉ',
    'driver.rest_started': 'OmniLife · Tài xế xác nhận đã dừng',
    'driver.rest_resumed': 'OmniLife · Bắt đầu theo dõi lại',
};

function googlePush(projectId) {
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(projectId)) throw new Error('FCM_PROJECT_ID chưa hợp lệ.');
    const { GoogleAuth } = require('google-auth-library');
    const google = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
    const endpoint = 'https://fcm.googleapis.com/v1/projects/' + projectId + '/messages:send';
    return async ({ token, type, notificationId, eventId, workspaceId }) => {
        const client = await google.getClient();
        try {
            await client.request({ url: endpoint, method: 'POST', timeout: 8000, retry: false, data: {
                message: {
                    token,
                    notification: { title: TITLES[type] ?? 'OmniLife · Có thông báo mới', body: 'Mở OmniLife để xem chi tiết.' },
                    data: { notificationId, eventId, workspaceId, type },
                    android: { priority: type === 'driver.warning' || type === 'driver.stop_requested' ? 'HIGH' : 'NORMAL' },
                },
            } });
            return 'sent';
        } catch (error) {
            if (error.response?.data?.error?.details?.some((detail) => detail.errorCode === 'UNREGISTERED')) {
                return 'unregistered';
            }
            throw error;
        }
    };
}

function pushWorker(store, send, clock) {
    if (!send) return { close: async () => {} };
    let running;
    const { all, run } = store;
    async function flush() {
        const now = clock();
        const rows = all('SELECT o.token,o.notification_id AS notificationId,o.attempts,n.event_id AS eventId, ' +
            'e.workspace_id AS workspaceId,e.type FROM push_outbox o JOIN notifications n ON n.id=o.notification_id ' +
            'JOIN events e ON e.id=n.event_id JOIN push_tokens p ON p.token=o.token AND p.user_id=n.user_id ' +
            'JOIN members m ON m.workspace_id=e.workspace_id AND m.user_id=n.user_id WHERE o.due_at<=? ' +
            'ORDER BY o.due_at LIMIT 12', now);
        for (const item of rows) {
            try {
                const current = store.get('SELECT o.token FROM push_outbox o JOIN notifications n ON n.id=o.notification_id ' +
                    'JOIN push_tokens p ON p.token=o.token AND p.user_id=n.user_id WHERE o.notification_id=? AND o.token=?',
                    item.notificationId, item.token);
                if (!current) continue;
                const result = await send(item);
                if (result === 'unregistered') run('DELETE FROM push_tokens WHERE token=? AND user_id=' +
                    '(SELECT user_id FROM notifications WHERE id=?)', item.token, item.notificationId);
                else run('DELETE FROM push_outbox WHERE notification_id=? AND token=?', item.notificationId, item.token);
            } catch {
                const attempts = item.attempts + 1;
                if (attempts >= 5) {
                    console.error('OmniLife FCM: notification retry limit reached.');
                    run('DELETE FROM push_outbox WHERE notification_id=? AND token=?', item.notificationId, item.token);
                } else {
                    run('UPDATE push_outbox SET attempts=?,due_at=? WHERE notification_id=? AND token=?',
                        attempts, now + 15_000 * (2 ** attempts), item.notificationId, item.token);
                }
            }
        }
    }
    const timer = setInterval(() => {
        if (running) return;
        running = flush().catch((error) => console.error('OmniLife push:', error.name)).finally(() => { running = null; });
    }, 1500);
    timer.unref();
    return { async close() { clearInterval(timer); await running; } };
}

module.exports = { googlePush, pushWorker };

