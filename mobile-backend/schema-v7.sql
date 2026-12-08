ALTER TABLE driver_activations ADD COLUMN vehicle_id TEXT REFERENCES vehicles(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX activation_by_vehicle ON driver_activations(vehicle_id) WHERE vehicle_id IS NOT NULL;
