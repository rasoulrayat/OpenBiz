ALTER TABLE gateway_keys ADD COLUMN device_id TEXT;

CREATE UNIQUE INDEX gateway_keys_device ON gateway_keys (org_id, email, device_id) WHERE device_id IS NOT NULL;
