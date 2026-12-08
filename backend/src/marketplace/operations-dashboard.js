import { authenticateAdmin } from "../utils/auth.js";
import { json } from "../utils/response.js";

export async function handleOperationsDashboard(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/admin/operations-dashboard") return null;
  if (request.method !== "GET") return json({ success: false, error: "Method not allowed" }, 405);

  try {
    if (!(await authenticateAdmin(request, env))) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }

    const db = env.DB;
    const queries = [
      db.prepare(`SELECT
        (SELECT COUNT(*) FROM clients) AS customers_total,
        (SELECT COUNT(*) FROM clients WHERE created_at >= datetime('now','-7 days')) AS customers_7d,
        (SELECT COUNT(*) FROM service_requests WHERE status IN ('submitted','consultation')) AS requests_open,
        (SELECT COUNT(*) FROM service_requests WHERE status='submitted') AS requests_new,
        (SELECT COUNT(*) FROM quotations WHERE status='sent') AS quotations_waiting,
        (SELECT COUNT(*) FROM quotations WHERE status='revision_requested') AS quotations_revision,
        (SELECT COUNT(*) FROM payment_records WHERE status='pending') AS payments_pending,
        (SELECT COUNT(*) FROM projects WHERE status='active') AS projects_active,
        (SELECT COUNT(*) FROM projects WHERE status='paused') AS projects_paused,
        (SELECT COUNT(*) FROM projects WHERE status='completed') AS projects_completed,
        (SELECT COUNT(*) FROM conversations) AS conversations_total,
        (SELECT COUNT(*) FROM messages m WHERE m.sender_type='client' AND NOT EXISTS (SELECT 1 FROM messages newer WHERE newer.conversation_id=m.conversation_id AND (newer.created_at>m.created_at OR (newer.created_at=m.created_at AND newer.id>m.id)))) AS conversations_waiting_reply
      `),
      db.prepare(`SELECT r.id,r.order_reference,r.status,r.created_at,c.name,c.email,
        (SELECT COUNT(*) FROM service_request_items i WHERE i.request_id=r.id) AS item_count
        FROM service_requests r JOIN clients c ON c.id=r.client_id
        WHERE r.status IN ('submitted','consultation')
        ORDER BY CASE r.status WHEN 'submitted' THEN 0 ELSE 1 END,r.created_at ASC LIMIT 8`),
      db.prepare(`SELECT q.id,q.request_id,q.revision,q.currency,q.subtotal_minor,q.discount_minor,q.status,q.expires_at,q.created_at,c.name,c.email,r.order_reference
        FROM quotations q JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
        WHERE q.status IN ('sent','revision_requested')
        ORDER BY q.created_at ASC LIMIT 8`),
      db.prepare(`SELECT p.id,p.quotation_id,p.amount_minor,p.reference,p.created_at,q.currency,c.name,c.email,r.order_reference
        FROM payment_records p JOIN quotations q ON q.id=p.quotation_id JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
        WHERE p.status='pending' ORDER BY p.created_at ASC LIMIT 8`),
      db.prepare(`SELECT c.id,c.name,c.email,c.business,c.created_at FROM clients c ORDER BY c.created_at DESC LIMIT 6`),
      db.prepare(`SELECT v.id,v.subject,v.updated_at,c.name,c.email,m.sender_type,m.created_at AS last_message_at
        FROM conversations v JOIN clients c ON c.id=v.client_id
        LEFT JOIN messages m ON m.id=(SELECT m2.id FROM messages m2 WHERE m2.conversation_id=v.id ORDER BY m2.created_at DESC,m2.id DESC LIMIT 1)
        WHERE m.sender_type='client' ORDER BY m.created_at ASC LIMIT 8`),
      db.prepare(`SELECT * FROM (
        SELECT 'request' AS kind,r.id AS record_id,COALESCE(r.order_reference,r.id) AS reference,c.name AS customer,'Service request submitted' AS title,r.created_at AS happened_at FROM service_requests r JOIN clients c ON c.id=r.client_id
        UNION ALL
        SELECT 'quotation',q.id,('Quote · Rev '||q.revision),c.name,'Quotation '||q.status,q.created_at FROM quotations q JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
        UNION ALL
        SELECT 'payment',p.id,p.reference,c.name,'Payment submitted for verification',p.created_at FROM payment_records p JOIN quotations q ON q.id=p.quotation_id JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
        UNION ALL
        SELECT 'project',p.id,p.title,c.name,'Project '||p.status,p.updated_at FROM projects p JOIN quotations q ON q.id=p.quotation_id JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id
        UNION ALL
        SELECT 'customer',c.id,c.email,c.name,'Customer registered',c.created_at FROM clients c
      ) ORDER BY happened_at DESC LIMIT 12`)
    ];

    const [summary, requests, quotations, payments, customers, replies, activity] = await Promise.all(queries.map(q => q.all()));
    return json({
      success: true,
      generated_at: new Date().toISOString(),
      summary: summary.results?.[0] || {},
      attention: {
        requests: requests.results || [],
        quotations: quotations.results || [],
        payments: payments.results || [],
        replies: replies.results || []
      },
      recent_customers: customers.results || [],
      activity: activity.results || []
    });
  } catch (error) {
    console.error("Operations dashboard error:", error);
    return json({ success: false, error: "Unable to load operational dashboard" }, 500);
  }
}
