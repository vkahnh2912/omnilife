const { DAY, fail } = require('./input.cjs');

const offset = 7 * 60 * 60_000;
const counts = `COUNT(CASE WHEN type='study.phone_detected' THEN 1 END) AS phones,
    COUNT(CASE WHEN type='study.left' THEN 1 END) AS away,
    COUNT(CASE WHEN type='study.returned' THEN 1 END) AS returned,
    COUNT(CASE WHEN type IN ('study.permission_phone','study.permission_away') THEN 1 END) AS requests,
    COUNT(CASE WHEN type='study.permission_decided' AND json_extract(detail,'$.approved')=1 THEN 1 END) AS approved,
    COUNT(CASE WHEN type='study.permission_decided' AND json_extract(detail,'$.approved')=0 THEN 1 END) AS declined,
    COUNT(CASE WHEN type='driver.warning' AND json_extract(detail,'$.level')='early' THEN 1 END) AS early,
    COUNT(CASE WHEN type='driver.warning' AND json_extract(detail,'$.level')='high' THEN 1 END) AS high,
    COUNT(CASE WHEN type='driver.rest_started' THEN 1 END) AS rests,
    COUNT(CASE WHEN type='driver.rest_interrupted' THEN 1 END) AS interrupted,
    COUNT(CASE WHEN type='driver.continued_after_request' THEN 1 END) AS continued`;

function analytics({ get, all }, now, days) {
    if (![7, 14, 30].includes(days)) fail(400, 'invalid_days', 'Chọn khoảng 7, 14 hoặc 30 ngày.');
    const start = Math.floor((now + offset) / DAY) * DAY - offset - (days - 1) * DAY;
    const range = ' FROM events WHERE observed_at>=? AND observed_at<?';
    const current = get('SELECT ' + counts + range, start, now + 1);
    const previous = get('SELECT ' + counts + range, start - days * DAY, now + 1 - days * DAY);
    const rows = all(`SELECT CAST((observed_at-?)/${DAY} AS INTEGER) AS dayIndex, ${counts}${range} GROUP BY dayIndex`,
        start, start, now + 1);
    const indexed = new Map(rows.map(({ dayIndex, ...data }) => [dayIndex, data]));
    const zeros = Object.fromEntries(Object.keys(current).map((key) => [key, 0]));
    const daily = Array.from({ length: days }, (_, day) => ({
        date: new Date(start + day * DAY + offset).toISOString().slice(0, 10),
        ...(indexed.get(day) ?? zeros),
    }));
    return { days, current, previous, daily };
}

module.exports = { analytics };
