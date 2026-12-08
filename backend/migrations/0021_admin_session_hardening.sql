-- ============================================================
-- 0021: ADMIN SESSION HARDENING
-- Store only hashes of high-entropy admin session credentials.
-- Existing bearer sessions are intentionally invalidated.
-- ============================================================

ALTER TABLE admin_sessions ADD COLUMN token_hash TEXT;
ALTER TABLE admin_sessions ADD COLUMN revoked_at TEXT;
ALTER TABLE admin_sessions ADD COLUMN last_seen_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_sessions_token_hash
ON admin_sessions(token_hash)
WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry
ON admin_sessions(expires_at);

-- Legacy rows contain bearer session IDs and are no longer accepted.
DELETE FROM admin_sessions WHERE token_hash IS NULL;
