-- =========================================================
-- 0016: PERMANENT SERVICE REQUEST REFERENCES
-- Additive migration. Existing request IDs remain unchanged.
-- =========================================================

ALTER TABLE service_requests
ADD COLUMN order_reference TEXT;

-- Assign references to existing requests.
UPDATE service_requests
SET order_reference =
    'LEK-' ||
    strftime('%Y%m%d', created_at) ||
    '-' ||
    upper(substr(hex(randomblob(4)), 1, 6))
WHERE order_reference IS NULL;

CREATE UNIQUE INDEX service_requests_order_reference_unique
ON service_requests(order_reference);

CREATE INDEX service_requests_status_created
ON service_requests(status, created_at DESC);