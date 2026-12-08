-- Leakendia Batch 8: durable notification preferences, delivery queue and admin event inbox.
-- Additive migration only. Existing notification records are preserved.

CREATE TABLE IF NOT EXISTS notification_preferences (
    client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
    email_enabled INTEGER NOT NULL DEFAULT 1 CHECK (email_enabled IN (0,1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notification_email_outbox (
    id TEXT PRIMARY KEY NOT NULL,
    client_id TEXT REFERENCES clients(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    recipient_name TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    notification_kind TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed','dead')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_until TEXT,
    provider_message_id TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT
);
CREATE INDEX IF NOT EXISTS notification_email_due_idx ON notification_email_outbox(status,next_attempt_at,created_at);
CREATE INDEX IF NOT EXISTS notification_email_client_idx ON notification_email_outbox(client_id,created_at DESC);

CREATE TABLE IF NOT EXISTS admin_event_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    related_type TEXT,
    related_id TEXT,
    client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TEXT
);
CREATE INDEX IF NOT EXISTS admin_event_notifications_unread_idx ON admin_event_notifications(read_at,created_at DESC);

-- Customer-facing business events enter the email outbox once, respecting preferences.
CREATE TRIGGER IF NOT EXISTS notification_email_business_insert
AFTER INSERT ON customer_business_notifications
BEGIN
    INSERT OR IGNORE INTO notification_email_outbox
      (id,client_id,recipient_email,recipient_name,subject,message,notification_kind,dedupe_key)
    SELECT
      'mail-business-'||NEW.id, c.id, c.email, c.name, NEW.title,
      CASE WHEN NEW.detail='' THEN NEW.title ELSE NEW.detail END,
      NEW.kind, 'business:'||NEW.id
    FROM clients c
    LEFT JOIN notification_preferences p ON p.client_id=c.id
    WHERE c.id=NEW.client_id AND COALESCE(p.email_enabled,1)=1;
END;

CREATE TRIGGER IF NOT EXISTS notification_email_payment_insert
AFTER INSERT ON customer_payment_notifications
BEGIN
    INSERT OR IGNORE INTO notification_email_outbox
      (id,client_id,recipient_email,recipient_name,subject,message,notification_kind,dedupe_key)
    SELECT
      'mail-payment-'||NEW.payment_id, c.id, c.email, c.name,
      CASE NEW.status WHEN 'verified' THEN 'Payment verified' ELSE 'Payment needs attention' END,
      CASE NEW.status WHEN 'verified' THEN 'Your payment has been verified.' ELSE 'Your payment evidence was reviewed. Sign in to view the review note and next steps.' END,
      'payment', 'payment:'||NEW.payment_id
    FROM clients c
    LEFT JOIN notification_preferences p ON p.client_id=c.id
    WHERE c.id=NEW.client_id AND COALESCE(p.email_enabled,1)=1;
END;

-- A customer-facing message is also added to the unified customer notification stream.
CREATE TRIGGER IF NOT EXISTS notification_customer_message
AFTER INSERT ON messages
WHEN NEW.sender_type='admin'
BEGIN
    INSERT INTO customer_business_notifications(client_id,kind,subject_id,title,detail)
    SELECT conv.client_id,'message',conv.id,'New message from Leakendia','You have received a new message in your conversation.'
    FROM conversations conv WHERE conv.id=NEW.conversation_id;
END;

-- Customer reply events are visible to the admin team.
CREATE TRIGGER IF NOT EXISTS admin_event_new_request
AFTER INSERT ON service_requests
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'request:'||NEW.id,'new_request','New service request',COALESCE(c.name,'A customer')||' submitted a service request', 'request',NEW.id,NEW.client_id
    FROM clients c WHERE c.id=NEW.client_id;
END;

CREATE TRIGGER IF NOT EXISTS admin_event_quote_response
AFTER UPDATE OF status ON quotations
WHEN OLD.status='sent' AND NEW.status IN ('accepted','declined','revision_requested')
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'quotation:'||NEW.id||':'||NEW.status,'quotation_response',
      CASE NEW.status WHEN 'accepted' THEN 'Quotation accepted' WHEN 'declined' THEN 'Quotation declined' ELSE 'Quotation revision requested' END,
      COALESCE(c.name,'A customer')||' responded to quotation revision '||NEW.revision,
      'quotation',NEW.id,r.client_id
    FROM service_requests r JOIN clients c ON c.id=r.client_id WHERE r.id=NEW.request_id;
END;

CREATE TRIGGER IF NOT EXISTS admin_event_payment_submitted
AFTER INSERT ON payment_records
WHEN NEW.status='pending'
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'payment:'||NEW.id,'payment_submitted','Payment evidence submitted',COALESCE(c.name,'A customer')||' submitted payment evidence',
      'payment',NEW.id,r.client_id
    FROM quotations q JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
    WHERE q.id=NEW.quotation_id;
END;

CREATE TRIGGER IF NOT EXISTS admin_event_customer_message
AFTER INSERT ON messages
WHEN NEW.sender_type IN ('client','customer')
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'message:'||NEW.id,'customer_message','New customer message',COALESCE(c.name,'A customer')||' sent a message',
      'conversation',conv.id,conv.client_id
    FROM conversations conv JOIN clients c ON c.id=conv.client_id
    WHERE conv.id=NEW.conversation_id;
END;

CREATE TRIGGER IF NOT EXISTS admin_event_project_status
AFTER UPDATE OF status ON projects
WHEN OLD.status<>NEW.status
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'project:'||NEW.id||':'||NEW.status,'project_status','Project status changed',NEW.title||' is now '||NEW.status,
      'project',NEW.id,r.client_id
    FROM quotations q JOIN service_requests r ON r.id=q.request_id WHERE q.id=NEW.quotation_id;
END;

CREATE TRIGGER IF NOT EXISTS admin_event_customer_registered
AFTER INSERT ON customer_accounts
BEGIN
    INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
    SELECT 'customer:'||NEW.client_id,'customer_registered','New customer registered',c.name||' created a verified account',
      'customer',NEW.client_id,NEW.client_id
    FROM clients c WHERE c.id=NEW.client_id;
END;

CREATE TRIGGER IF NOT EXISTS customer_notify_quote_response
AFTER UPDATE OF status ON quotations
WHEN OLD.status='sent' AND NEW.status IN ('accepted','declined','revision_requested')
BEGIN
    INSERT INTO customer_business_notifications(client_id,kind,subject_id,title,detail)
    SELECT r.client_id,'quotation',NEW.id,
      CASE NEW.status WHEN 'accepted' THEN 'Quotation accepted' WHEN 'declined' THEN 'Quotation declined' ELSE 'Quotation revision requested' END,
      CASE NEW.status WHEN 'accepted' THEN 'Your quotation response has been recorded.' WHEN 'declined' THEN 'Your quotation was declined. Contact Leakendia if you need assistance.' ELSE 'Your request for a quotation revision has been received.' END
    FROM service_requests r WHERE r.id=NEW.request_id;
END;

CREATE TRIGGER IF NOT EXISTS customer_notify_project_completed
AFTER UPDATE OF status ON projects
WHEN OLD.status<>'completed' AND NEW.status='completed'
BEGIN
    INSERT INTO customer_business_notifications(client_id,kind,subject_id,title,detail)
    SELECT r.client_id,'project',NEW.id,'Project completed','Your project has been marked complete. Please leave a review in your workspace.'
    FROM quotations q JOIN service_requests r ON r.id=q.request_id WHERE q.id=NEW.quotation_id;
END;
