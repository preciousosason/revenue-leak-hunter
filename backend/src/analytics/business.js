import { authenticateAdmin } from "../utils/auth.js";
import { reply } from "./common.js";

const DAY = 86400000;

function dateRange(url, now = Date.now()) {
    const offset = url.searchParams.get("timezone") === "UTC" ? 0 : 60;
    const localToday = new Date(now + offset * 60000).toISOString().slice(0, 10);
    const parse = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) throw new Error("Dates must use YYYY-MM-DD.");
        const ms = Date.parse(value + "T00:00:00Z");
        if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) throw new Error("Invalid date.");
        return ms - offset * 60000;
    };
    const startText = url.searchParams.get("start") || new Date(parse(localToday) - 29 * DAY + offset * 60000).toISOString().slice(0, 10);
    const endText = url.searchParams.get("end") || localToday;
    const start = parse(startText);
    const end = Math.min(parse(endText) + DAY, now + 1);
    if (start >= end || end - start > 366 * DAY) throw new Error("Choose a date range of up to 366 days.");
    return {
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        startDate: startText,
        endDate: endText,
        timezone: offset ? "Africa/Lagos" : "UTC"
    };
}

async function first(db, sql, ...args) {
    return (await db.prepare(sql).bind(...args).first()) || {};
}

async function all(db, sql, ...args) {
    return (await db.prepare(sql).bind(...args).all()).results || [];
}

export async function handleAdminBusinessAnalytics(request, env) {
    if (!(await authenticateAdmin(request, env))) {
        return reply({ success: false, error: "Admin authentication required." }, 401);
    }

    let range;
    try {
        range = dateRange(new URL(request.url));
    } catch (error) {
        return reply({ success: false, error: error.message }, 400);
    }

    const db = env.DB;
    const start = range.start;
    const end = range.end;

    try {
        const [summary, currencyTotals, trend, demand, sources, delivery, customers] = await Promise.all([
            first(db, `
                SELECT
                  (SELECT COUNT(*) FROM service_requests r WHERE datetime(r.created_at)>=datetime(?) AND datetime(r.created_at)<datetime(?)) requests_created,
                  (SELECT COUNT(*) FROM customer_accounts a WHERE datetime(a.registered_at)>=datetime(?) AND datetime(a.registered_at)<datetime(?)) new_customers,
                  (SELECT COUNT(*) FROM quotations q WHERE datetime(q.created_at)>=datetime(?) AND datetime(q.created_at)<datetime(?)) quotations_issued,
                  (SELECT COUNT(*) FROM quotations q WHERE q.status='accepted' AND datetime(COALESCE(q.responded_at,q.created_at))>=datetime(?) AND datetime(COALESCE(q.responded_at,q.created_at))<datetime(?)) quotations_accepted,
                  (SELECT COUNT(*) FROM quotations q WHERE q.status='sent' AND datetime(q.created_at)>=datetime(?) AND datetime(q.created_at)<datetime(?)) open_quotations,
                  (SELECT COUNT(*) FROM payment_records p WHERE p.status='pending' AND datetime(p.created_at)>=datetime(?) AND datetime(p.created_at)<datetime(?)) pending_payment_reviews
            `, start,end, start,end, start,end, start,end, start,end),
            all(db, `
                SELECT currencies.currency,
                  (SELECT COALESCE(SUM(q.subtotal_minor-q.discount_minor),0) FROM quotations q WHERE q.currency=currencies.currency AND q.status='accepted' AND datetime(COALESCE(q.responded_at,q.created_at))>=datetime(?) AND datetime(COALESCE(q.responded_at,q.created_at))<datetime(?)) accepted_contract_minor,
                  (SELECT COALESCE(SUM(q.subtotal_minor-q.discount_minor),0) FROM quotations q WHERE q.currency=currencies.currency AND q.status='sent' AND datetime(q.created_at)>=datetime(?) AND datetime(q.created_at)<datetime(?)) open_pipeline_minor,
                  (SELECT COALESCE(SUM(p.amount_minor),0) FROM payment_records p JOIN quotations q ON q.id=p.quotation_id WHERE q.currency=currencies.currency AND p.status='verified' AND datetime(COALESCE(p.reviewed_at,p.created_at))>=datetime(?) AND datetime(COALESCE(p.reviewed_at,p.created_at))<datetime(?)) cash_received_minor,
                  (SELECT COALESCE(SUM(p.amount_minor),0) FROM payment_records p JOIN quotations q ON q.id=p.quotation_id WHERE q.currency=currencies.currency AND p.status='pending' AND datetime(p.created_at)>=datetime(?) AND datetime(p.created_at)<datetime(?)) pending_payment_minor
                FROM (SELECT currency FROM quotations UNION SELECT q.currency FROM payment_records p JOIN quotations q ON q.id=p.quotation_id) currencies
                ORDER BY currencies.currency
            `, start,end,start,end,start,end,start,end),
            all(db, `
                WITH days AS (
                  SELECT date(?, '+${range.timezone === 'UTC' ? 0 : 60} minutes') day
                  UNION ALL SELECT date(day,'+1 day') FROM days WHERE date(day,'+1 day')<date(?, '+${range.timezone === 'UTC' ? 0 : 60} minutes')
                ), cash AS (
                  SELECT date(COALESCE(p.reviewed_at,p.created_at), '+${range.timezone === 'UTC' ? 0 : 60} minutes') day, q.currency, SUM(p.amount_minor) amount_minor, COUNT(*) payments
                  FROM payment_records p JOIN quotations q ON q.id=p.quotation_id WHERE p.status='verified' AND datetime(COALESCE(p.reviewed_at,p.created_at))>=datetime(?) AND datetime(COALESCE(p.reviewed_at,p.created_at))<datetime(?) GROUP BY date(COALESCE(p.reviewed_at,p.created_at), '+${range.timezone === 'UTC' ? 0 : 60} minutes'), q.currency
                ), requests AS (
                  SELECT date(created_at, '+${range.timezone === 'UTC' ? 0 : 60} minutes') day, COUNT(*) requests FROM service_requests WHERE datetime(created_at)>=datetime(?) AND datetime(created_at)<datetime(?) GROUP BY date(created_at, '+${range.timezone === 'UTC' ? 0 : 60} minutes')
                )
                SELECT days.day, cash.currency, COALESCE(cash.amount_minor,0) cash_received_minor, COALESCE(cash.payments,0) verified_payments, COALESCE(requests.requests,0) requests
                FROM days LEFT JOIN cash ON cash.day=days.day LEFT JOIN requests ON requests.day=days.day ORDER BY days.day, cash.currency
            `, start,end,start,end,start,end),
            all(db, `
                SELECT i.service_title, COUNT(DISTINCT r.id) request_count, SUM(i.quantity) units_requested
                FROM service_request_items i JOIN service_requests r ON r.id=i.request_id
                WHERE datetime(r.created_at)>=datetime(?) AND datetime(r.created_at)<datetime(?)
                GROUP BY i.service_title ORDER BY request_count DESC, units_requested DESC, i.service_title COLLATE NOCASE LIMIT 15
            `, start,end),
            all(db, `
                SELECT s.source, s.medium, COUNT(*) enquiries
                FROM analytics_v2_leads l LEFT JOIN analytics_v2_sessions s ON s.session_id=l.session_id AND s.visitor_id=l.visitor_id
                WHERE datetime(l.created_at)>=datetime(?) AND datetime(l.created_at)<datetime(?)
                GROUP BY s.source,s.medium ORDER BY enquiries DESC LIMIT 10
            `, start,end),
            first(db, `
                SELECT
                  (SELECT COUNT(*) FROM projects WHERE status='active') active_projects,
                  (SELECT COUNT(*) FROM projects WHERE status='paused') paused_projects,
                  (SELECT COUNT(*) FROM projects WHERE status='completed' AND datetime(updated_at)>=datetime(?) AND datetime(updated_at)<datetime(?)) completed_projects,
                  (SELECT COUNT(*) FROM project_tasks t JOIN projects p ON p.id=t.project_id WHERE p.status IN ('active','paused') AND t.status='blocked') blocked_tasks,
                  (SELECT COUNT(*) FROM project_tasks t JOIN projects p ON p.id=t.project_id WHERE p.status IN ('active','paused') AND t.status!='done' AND t.due_at IS NOT NULL AND datetime(t.due_at)<datetime('now')) overdue_tasks,
                  (SELECT COUNT(*) FROM project_tasks WHERE status='done' AND datetime(updated_at)>=datetime(?) AND datetime(updated_at)<datetime(?)) tasks_completed
            `, start,end,start,end),
            all(db, `
                SELECT c.id client_id,c.name,c.business,q.currency,COUNT(DISTINCT r.id) requests,
                  COALESCE(SUM(CASE WHEN p.status='verified' THEN p.amount_minor ELSE 0 END),0) verified_cash_minor
                FROM clients c
                LEFT JOIN service_requests r ON r.client_id=c.id AND datetime(r.created_at)>=datetime(?) AND datetime(r.created_at)<datetime(?)
                LEFT JOIN quotations q ON q.request_id=r.id
                LEFT JOIN payment_records p ON p.quotation_id=q.id AND p.status='verified' AND datetime(COALESCE(p.reviewed_at,p.created_at))>=datetime(?) AND datetime(COALESCE(p.reviewed_at,p.created_at))<datetime(?)
                GROUP BY c.id,c.name,c.business,q.currency
                HAVING requests>0 OR verified_cash_minor>0
                ORDER BY verified_cash_minor DESC,requests DESC LIMIT 10
            `, start,end,start,end)
        ]);

        const acceptedDecisions = await first(db, `SELECT COUNT(*) decisions, SUM(status='accepted') accepted FROM quotations WHERE status IN ('accepted','declined') AND datetime(COALESCE(responded_at,created_at))>=datetime(?) AND datetime(COALESCE(responded_at,created_at))<datetime(?)`, start,end);
        const result = {
            success: true,
            range,
            generatedAt: new Date().toISOString(),
            summary: {
                requestsCreated: Number(summary.requests_created || 0),
                newCustomers: Number(summary.new_customers || 0),
                quotationsIssued: Number(summary.quotations_issued || 0),
                quotationsAccepted: Number(summary.quotations_accepted || 0),
                openQuotations: Number(summary.open_quotations || 0),
                pendingPaymentReviews: Number(summary.pending_payment_reviews || 0),
                quoteDecisionRate: Number(acceptedDecisions.decisions || 0) ? Number(acceptedDecisions.accepted || 0) / Number(acceptedDecisions.decisions) * 100 : 0
            },
            currencyTotals: currencyTotals.map(row => ({
                currency: row.currency,
                acceptedContractMinor: Number(row.accepted_contract_minor || 0),
                openPipelineMinor: Number(row.open_pipeline_minor || 0),
                cashReceivedMinor: Number(row.cash_received_minor || 0),
                pendingPaymentMinor: Number(row.pending_payment_minor || 0)
            })),
            trend,
            serviceDemand: demand,
            acquisition: sources,
            delivery: Object.fromEntries(Object.entries(delivery).map(([key,value]) => [key,Number(value || 0)])),
            topCustomers: customers
        };
        return reply(result);
    } catch (error) {
        console.error("BUSINESS ANALYTICS ERROR", error?.stack || error);
        return reply({ success: false, error: "Business reporting is temporarily unavailable." }, 500);
    }
}
