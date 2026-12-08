-- Batch 9: customer relationship management metadata.
-- Additive only. Existing clients, accounts, conversations and requests remain intact.
CREATE TABLE IF NOT EXISTS customer_crm_profiles (
    client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
    lifecycle_stage TEXT NOT NULL DEFAULT 'prospect'
        CHECK (lifecycle_stage IN ('prospect','registered','client')),
    owner TEXT,
    follow_up_at TEXT,
    follow_up_status TEXT NOT NULL DEFAULT 'not_scheduled'
        CHECK (follow_up_status IN ('not_scheduled','scheduled','completed','no_follow_up')),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS customer_tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    color TEXT NOT NULL DEFAULT '#ff3b30',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS customer_tag_assignments (
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES customer_tags(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (client_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_crm_follow_up
ON customer_crm_profiles(follow_up_status, follow_up_at);
CREATE INDEX IF NOT EXISTS idx_customer_crm_stage
ON customer_crm_profiles(lifecycle_stage, updated_at);
CREATE INDEX IF NOT EXISTS idx_customer_tag_assignments_tag
ON customer_tag_assignments(tag_id, client_id);

-- Backfill lifecycle without changing authentication/account state.
INSERT OR IGNORE INTO customer_crm_profiles(client_id, lifecycle_stage)
SELECT c.id,
       CASE
         WHEN EXISTS (SELECT 1 FROM service_requests r WHERE r.client_id = c.id)
           OR EXISTS (SELECT 1 FROM payment_records p JOIN quotations q2 ON q2.id = p.quotation_id JOIN service_requests r2 ON r2.id = q2.request_id WHERE r2.client_id = c.id AND p.status = 'verified')
           OR EXISTS (SELECT 1 FROM projects p2 JOIN quotations q ON q.id = p2.quotation_id JOIN service_requests r3 ON r3.id = q.request_id WHERE r3.client_id = c.id)
           THEN 'client'
         WHEN EXISTS (SELECT 1 FROM customer_accounts a WHERE a.client_id = c.id)
           THEN 'registered'
         ELSE 'prospect'
       END
FROM clients c;
