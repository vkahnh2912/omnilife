const { randomUUID } = require('node:crypto');
const { text, fail } = require('./input.cjs');

function vehicleFields(body) {
    const plate = text(body?.plate, 'plate', 4, 20).toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9.-]{4,20}$/.test(plate)) fail(400, 'invalid_plate', 'Kiểm tra biển số xe.');
    return { plate, name: text(body?.name, 'name', 2, 80) };
}

function insertVehicle({ get, run }, workspaceId, { plate, name }) {
    if (get('SELECT id FROM vehicles WHERE workspace_id=? AND plate=?', workspaceId, plate)) {
        fail(409, 'duplicate_plate', 'Biển số đã có trong đội. Chọn xe đã đăng ký để tiếp tục.');
    }
    const id = randomUUID();
    run('INSERT INTO vehicles (id,workspace_id,plate,name) VALUES (?,?,?,?)', id, workspaceId, plate, name);
    return { id, plate, name, driverId: null };
}

module.exports = { vehicleFields, insertVehicle };
