import { authenticateAdmin } from "../utils/auth.js";
import { json } from "../utils/response.js";
import { createId } from "../utils/ids.js";
const reply = (data, status=200) => { const r=json(data,status); r.headers.set("Cache-Control","no-store"); return r; };
export async function handleCustomerProfile(request, env) {
const match = new URL(request.url).pathname.match(/^\/api\/admin\/customer-profile\/([a-zA-Z0-9_-]{1,128})(?:\/(status|revoke|conversation|notes|activity|requests|crm|tags))?$/);
 if (!match) return null;
 if (!await authenticateAdmin(request,env)) return reply({success:false,error:"Admin authentication required."},401);
 const [,id,action]=match;
const db=env.DB;
const now=new Date().toISOString();
 const customer=await db.prepare(`SELECT c.id,c.name,c.email,c.business,c.website,c.created_at,a.status,a.registered_at,a.last_login_at,a.email_verified_at FROM clients c LEFT JOIN customer_accounts a ON a.client_id=c.id WHERE c.id=?`).bind(id).first();
 if (!customer) return reply({success:false,error:"Customer not found."},404);
 if (!action && request.method==="GET") {
  const conversations=await db.prepare("SELECT id,subject,status,updated_at FROM conversations WHERE client_id=? ORDER BY updated_at DESC LIMIT 100").bind(id).all();
  const sessions=await db.prepare("SELECT COUNT(*) AS count FROM customer_sessions WHERE client_id=? AND revoked_at IS NULL AND expires_at>?").bind(id,new Date().toISOString()).first();
  return reply({success:true,customer,conversations:conversations.results||[],activeSessions:sessions.count});
 }
 if (action === "requests" && request.method === "GET") {
    const rows = await db.prepare(`
        SELECT
            id,
            order_reference,
            conversation_id,
            requirements,
            status,
            created_at,
            updated_at
        FROM service_requests
        WHERE client_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 100
    `).bind(id).all();

    const requests = rows.results || [];

    for (const item of requests) {
        const result = await db.prepare(`
            SELECT
                offer_id,
                service_title,
                offer_name,
                model,
                price_minor,
                currency,
                quantity
            FROM service_request_items
            WHERE request_id = ?
            ORDER BY service_title
        `).bind(item.id).all();

        item.items = result.results || [];
    }

    return reply({ success: true, requests });
}

 if(action==="crm" && request.method==="GET") {
  const profile=await db.prepare(
   "SELECT lifecycle_stage,owner,follow_up_at,follow_up_status,updated_at FROM customer_crm_profiles WHERE client_id=?"
  ).bind(id).first();

  const assigned=await db.prepare(
   "SELECT t.id,t.name,t.color FROM customer_tags t JOIN customer_tag_assignments a ON a.tag_id=t.id WHERE a.client_id=? ORDER BY t.name COLLATE NOCASE"
  ).bind(id).all();

  const available=await db.prepare(
   "SELECT id,name,color FROM customer_tags ORDER BY name COLLATE NOCASE"
  ).all();

  return reply({
   success:true,
   crm:profile||{
    lifecycle_stage:customer.status?"registered":"prospect",
    owner:null,
    follow_up_at:null,
    follow_up_status:"not_scheduled"
   },
   tags:assigned.results||[],
   availableTags:available.results||[]
  });
 }

 if(action==="crm" && request.method==="POST") {
  const body=await request.json().catch(()=>null);
  const stage=body?.lifecycle_stage;
  const follow=body?.follow_up_status;
  const owner=typeof body?.owner==="string"?body.owner.trim():"";
  const date=body?.follow_up_at===null||body?.follow_up_at===""?null:body?.follow_up_at;

  if(!["prospect","registered","client"].includes(stage))
   return reply({success:false,error:"Invalid lifecycle stage."},400);

  if(!["not_scheduled","scheduled","completed","no_follow_up"].includes(follow))
   return reply({success:false,error:"Invalid follow-up status."},400);

  if(owner.length>120)
   return reply({success:false,error:"Owner must be 120 characters or fewer."},400);

  if(date!==null && (
   typeof date!=="string" ||
   !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(date) ||
   Number.isNaN(Date.parse(date))
  )) return reply({success:false,error:"Invalid follow-up date."},400);

  if(follow==="scheduled"&&!date)
   return reply({success:false,error:"A follow-up date is required when scheduled."},400);

  await db.prepare(`
   INSERT INTO customer_crm_profiles
   (client_id,lifecycle_stage,owner,follow_up_at,follow_up_status,updated_at)
   VALUES(?,?,?,?,?,?)
   ON CONFLICT(client_id) DO UPDATE SET
    lifecycle_stage=excluded.lifecycle_stage,
    owner=excluded.owner,
    follow_up_at=excluded.follow_up_at,
    follow_up_status=excluded.follow_up_status,
    updated_at=excluded.updated_at
  `).bind(id,stage,owner||null,date,follow,now).run();

  return reply({success:true});
 }

 if(action==="tags" && request.method==="GET") {
  const rows=await db.prepare(
   "SELECT t.id,t.name,t.color FROM customer_tags t JOIN customer_tag_assignments a ON a.tag_id=t.id WHERE a.client_id=? ORDER BY t.name COLLATE NOCASE"
  ).bind(id).all();

  return reply({success:true,tags:rows.results||[]});
 }

 if(action==="tags" && request.method==="POST") {
  const body=await request.json().catch(()=>null);
  const name=typeof body?.name==="string"?body.name.trim():"";

  if(!name||name.length>40)
   return reply({success:false,error:"Tag name must contain 1–40 characters."},400);

  let tag=await db.prepare(
   "SELECT id,name,color FROM customer_tags WHERE name=? COLLATE NOCASE"
  ).bind(name).first();

  if(!tag) {
   tag={id:createId(),name,color:"#ff3b30"};

   await db.prepare(
    "INSERT INTO customer_tags(id,name,color) VALUES(?,?,?)"
   ).bind(tag.id,tag.name,tag.color).run();
  }

  await db.prepare(
   "INSERT OR IGNORE INTO customer_tag_assignments(client_id,tag_id) VALUES(?,?)"
  ).bind(id,tag.id).run();

  return reply({success:true,tag},201);
 }

 if(action==="tags" && request.method==="DELETE") {
  const body=await request.json().catch(()=>null);

  if(typeof body?.tag_id!=="string"||!body.tag_id)
   return reply({success:false,error:"Tag ID is required."},400);

  await db.prepare(
   "DELETE FROM customer_tag_assignments WHERE client_id=? AND tag_id=?"
  ).bind(id,body.tag_id).run();

  return reply({success:true});
 }

 if(action==="notes" && request.method==="GET") {
  const rows=await db.prepare("SELECT id,note,created_at FROM customer_internal_notes WHERE client_id=? ORDER BY created_at DESC,id DESC LIMIT 100").bind(id).all();
  return reply({success:true,notes:rows.results||[]});
 }
 if(action==="activity" && request.method==="GET") {
  const rows=await db.prepare(`SELECT kind, detail, created_at FROM (
 SELECT 'registration' AS kind, 'Verified account registered' AS detail, registered_at AS created_at FROM customer_accounts WHERE client_id=?
 UNION ALL SELECT 'authentication', event_type || CASE WHEN provider IS NULL THEN '' ELSE ' (' || provider || ')' END, created_at FROM auth_events WHERE client_id=?
 UNION ALL SELECT 'conversation', subject, created_at FROM conversations WHERE client_id=?
 UNION ALL SELECT 'note', 'Internal note added', created_at FROM customer_internal_notes WHERE client_id=?
) ORDER BY julianday(created_at) DESC, kind, detail LIMIT 100`).bind(id,id,id,id).all();
  return reply({success:true,activity:rows.results||[]});
 }
 if(request.method!=="POST") return reply({success:false,error:"Method not allowed."},405);
 if(action==="notes") {
  const body=await request.json().catch(()=>null);
  const note=typeof body?.note==="string"?body.note.trim():"";
  if(!note || note.length>4000) return reply({success:false,error:"Note must contain 1–4000 characters."},400);
  await db.prepare("INSERT INTO customer_internal_notes(id,client_id,note,created_at) VALUES(?,?,?,?)").bind(createId(),id,note,now).run();
  return reply({success:true},201);
 }
 if(action==="status" || action==="revoke") {
  if(!customer.status) return reply({success:false,error:"No registered account."},409);
  let status=customer.status;
  if(action==="status") {
   const body=await request.json().catch(()=>null);
   status=body?.status;
   if(!["active","suspended","disabled"].includes(status)) return reply({success:false,error:"Invalid status."},400);
  }
  const statements=[];
  if(action==="status") statements.push(db.prepare("UPDATE customer_accounts SET status=?,updated_at=? WHERE client_id=?").bind(status,now,id));
  if(action==="revoke" || status!=="active") {
   statements.push(db.prepare("UPDATE customer_sessions SET revoked_at=? WHERE client_id=? AND revoked_at IS NULL").bind(now,id));
   statements.push(db.prepare("DELETE FROM sessions WHERE client_id=?").bind(id));
  }
  statements.push(db.prepare("INSERT INTO auth_events(id,client_id,event_type,created_at) VALUES(?,?,?,?)").bind(createId(),id,action==="revoke"?"admin_sessions_revoked":"admin_status_"+status,now));
  await db.batch(statements);
  return reply({success:true});
 }
 if(action==="conversation") {
  await db.prepare("INSERT INTO conversations(id,client_id,subject,status,created_at,updated_at) SELECT ?,?,'Customer conversation','open',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE client_id=?)").bind(createId(),id,id).run();
  const conversation=await db.prepare("SELECT id FROM conversations WHERE client_id=? ORDER BY updated_at DESC,id DESC LIMIT 1").bind(id).first();
  return reply({success:true,conversationId:conversation.id});
 }
 return reply({success:false,error:"Unknown action."},404);
}
