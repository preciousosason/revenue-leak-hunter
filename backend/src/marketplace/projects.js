
import {authenticateCustomer} from '../auth/sessions.js';
import {authenticateAdmin} from '../utils/auth.js';
import {assertTrustedHost,authJSON,readAuthJSON,getTrustedOrigin} from '../auth/security.js';

const base=`SELECT p.*,q.request_id,q.currency,r.client_id,c.name,c.email FROM projects p JOIN quotations q ON q.id=p.quotation_id JOIN service_requests r ON r.id=q.request_id JOIN clients c ON c.id=r.client_id`;
const title=v=>typeof v==='string'&&v.trim().length<=200?v.trim():'';
const text=(v,max=2000)=>typeof v==='string'?v.trim().slice(0,max):'';
const id=()=>crypto.randomUUID();
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(v)&&!Number.isNaN(Date.parse(v));

async function log(db,projectId,kind,detail,taskId=null,memberId=null){
 await db.prepare(`INSERT INTO project_activity(id,project_id,task_id,member_id,actor_type,activity_type,detail) VALUES(?,?,?,?,'admin',?,?)`).bind(id(),projectId,taskId,memberId,kind,detail.slice(0,500)).run();
}

export async function handleProjects(request,env){
 const url=new URL(request.url),admin=url.pathname==='/api/admin/projects',customer=url.pathname==='/api/marketplace/projects';
 if(!admin&&!customer)return null;
 const reply=(data,status=200)=>authJSON(data,status,admin?{'Access-Control-Allow-Origin':env.AUTH_PUBLIC_ORIGIN||'null','Vary':'Origin'}:{});
 const fail=(error,status=400)=>reply({success:false,error},status);
 try{
  let account;
  if(admin){if(!await authenticateAdmin(request,env))return fail('Unauthorized',401);}
  else{assertTrustedHost(request,env);account=await authenticateCustomer(request,env);if(!account)return fail('Sign in required',401);}
  const db=env.DB;

  if(request.method==='GET'){
   const page=Number(url.searchParams.get('page')||1);
   if(!Number.isSafeInteger(page)||page<1||page>10000)return fail('Invalid page');
   const stmt=db.prepare(base+(admin?'':' WHERE r.client_id=?')+' ORDER BY p.created_at DESC,p.id LIMIT 51 OFFSET ?');
   const rows=(await (admin?stmt.bind((page-1)*50):stmt.bind(account.client_id,(page-1)*50)).all()).results;
   const hasMore=rows.length>50;
   const projects=rows.slice(0,50);

   for(const p of projects){
    p.milestones=(await db.prepare('SELECT id,title,status FROM project_milestones WHERE project_id=? ORDER BY created_at,id').bind(p.id).all()).results;
    p.progress=p.milestones.length?Math.floor(100*p.milestones.filter(m=>m.status==='completed').length/p.milestones.length):0;

    if(admin){
     p.owner=(await db.prepare('SELECT m.id,m.name,m.email,m.role FROM project_owner_assignments o JOIN project_team_members m ON m.id=o.member_id WHERE o.project_id=? AND m.active=1').bind(p.id).first())||null;

     p.tasks=(await db.prepare(`
      SELECT t.id,t.title,t.description,t.status,t.priority,t.due_at,t.created_at,t.updated_at,
       m.id AS member_id,m.name AS assignee_name,m.email AS assignee_email
      FROM project_tasks t
      LEFT JOIN project_team_members m ON m.id=t.assignee_id
      WHERE t.project_id=?
      ORDER BY
       CASE t.status WHEN 'blocked' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 ELSE 3 END,
       CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
       COALESCE(t.due_at,'9999-12-31'),t.created_at DESC
      LIMIT 200
     `).bind(p.id).all()).results;

     p.activity=(await db.prepare(`
      SELECT a.id,a.activity_type,a.detail,a.created_at,m.name AS member_name
      FROM project_activity a
      LEFT JOIN project_team_members m ON m.id=a.member_id
      WHERE a.project_id=?
      ORDER BY a.created_at DESC,a.id DESC LIMIT 20
     `).bind(p.id).all()).results;
    }else{
     delete p.email;
     delete p.name;
     delete p.client_id;
    }
   }

   let eligible=[];
   if(admin){
    eligible=(await db.prepare(`
     SELECT q.id,q.request_id,q.currency,q.deposit_minor,c.name,c.email
     FROM quotations q
     JOIN service_requests r ON r.id=q.request_id
     JOIN clients c ON c.id=r.client_id
     JOIN customer_accounts a ON a.client_id=r.client_id
     WHERE q.status='accepted'
       AND r.status NOT IN ('closed','cancelled')
       AND a.status='active'
       AND NOT EXISTS(SELECT 1 FROM projects WHERE quotation_id=q.id)
       AND q.deposit_minor<=COALESCE(
        (SELECT SUM(amount_minor) FROM payment_records
         WHERE quotation_id=q.id AND status='verified'),0
       )
     ORDER BY q.created_at DESC LIMIT 100
    `).all()).results;
   }

   const teamMembers=admin
    ? (await db.prepare('SELECT id,name,email,role,active,created_at FROM project_team_members ORDER BY active DESC,name COLLATE NOCASE').all()).results
    : [];

   return reply({success:true,projects,eligible,teamMembers,hasMore});
  }

  if(!admin||request.method!=='POST')return fail('Method not allowed',405);
  if(request.headers.get('Origin')!==getTrustedOrigin(env))return fail('Untrusted origin',403);

  const b=await readAuthJSON(request);
  let result;

  if(b.action==='activate'&&title(b.title)&&typeof b.quotation_id==='string'){
   result=await db.prepare('INSERT INTO projects(id,quotation_id,title) VALUES(?,?,?) RETURNING id').bind(id(),b.quotation_id,title(b.title)).first();
  }
  else if(b.action==='status'&&['active','paused','completed','cancelled'].includes(b.status)){
   result=await db.prepare("UPDATE projects SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status NOT IN ('completed','cancelled') RETURNING id").bind(b.status,b.project_id||'').first();
   if(result)await log(db,b.project_id,'project_status',`Project status changed to ${b.status}`);
  }
  else if(b.action==='add_milestone'&&title(b.title)){
   result=await db.prepare('INSERT INTO project_milestones(id,project_id,title) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM project_milestones WHERE project_id=?)<100 RETURNING id').bind(id(),b.project_id||'',title(b.title),b.project_id||'').first();
   if(result)await log(db,b.project_id,'milestone_added',`Milestone added: ${title(b.title)}`);
  }
  else if(b.action==='milestone_status'&&['pending','in_progress','completed'].includes(b.status)){
   result=await db.prepare('UPDATE project_milestones SET status=? WHERE id=? AND project_id=? RETURNING id').bind(b.status,b.milestone_id||'',b.project_id||'').first();
   if(result)await log(db,b.project_id,'milestone_status',`Milestone status changed to ${b.status}`);
  }
  else if(b.action==='add_member'){
   const name=title(b.name),email=text(b.email,254).toLowerCase(),role=text(b.role,80)||'Team member';
   if(!name)return fail('Team member name is required.');
   if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return fail('Enter a valid email address.');
   result=await db.prepare('INSERT INTO project_team_members(id,name,email,role) VALUES(?,?,?,?) RETURNING id').bind(id(),name,email||null,role).first();
  }
  else if(b.action==='update_member'&&typeof b.member_id==='string'){
   const name=title(b.name),email=text(b.email,254).toLowerCase(),role=text(b.role,80)||'Team member';
   if(!name)return fail('Team member name is required.');
   if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return fail('Enter a valid email address.');
   result=await db.prepare('UPDATE project_team_members SET name=?,email=?,role=?,updated_at=CURRENT_TIMESTAMP WHERE id=? RETURNING id').bind(name,email||null,role,b.member_id).first();
  }
  else if(b.action==='member_status'&&typeof b.member_id==='string'&&[0,1].includes(b.active)){
   result=await db.prepare('UPDATE project_team_members SET active=?,updated_at=CURRENT_TIMESTAMP WHERE id=? RETURNING id').bind(b.active,b.member_id).first();
   if(result&&b.active===0){
    await db.batch([
     db.prepare('DELETE FROM project_owner_assignments WHERE member_id=?').bind(b.member_id),
     db.prepare('UPDATE project_tasks SET assignee_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE assignee_id=?').bind(b.member_id)
    ]);
   }
  }
  else if(b.action==='assign_owner'&&typeof b.project_id==='string'){
   if(b.member_id!==null&&typeof b.member_id!=='string')return fail('Invalid team member.');
   if(b.member_id){
    const member=await db.prepare('SELECT id FROM project_team_members WHERE id=? AND active=1').bind(b.member_id).first();
    if(!member)return fail('Active team member not found.',404);
   }
   const project=await db.prepare("SELECT id FROM projects WHERE id=? AND status NOT IN ('completed','cancelled')").bind(b.project_id).first();
   if(!project)return fail('Project unavailable.',404);

   if(b.member_id){
    await db.prepare(`
     INSERT INTO project_owner_assignments(project_id,member_id,assigned_at)
     VALUES(?,?,CURRENT_TIMESTAMP)
     ON CONFLICT(project_id) DO UPDATE SET
      member_id=excluded.member_id,assigned_at=CURRENT_TIMESTAMP
    `).bind(b.project_id,b.member_id).run();
   }else{
    await db.prepare('DELETE FROM project_owner_assignments WHERE project_id=?').bind(b.project_id).run();
   }

   result={id:b.project_id};
   await log(db,b.project_id,'owner_assigned',b.member_id?'Project owner assigned':'Project owner removed',null,b.member_id);
  }
  else if(b.action==='add_task'&&typeof b.project_id==='string'&&title(b.title)){
   const description=text(b.description,4000),priority=b.priority||'normal',due=b.due_at||null,assignee=b.assignee_id||null;
   if(!['low','normal','high','urgent'].includes(priority))return fail('Invalid task priority.');
   if(due!==null&&!validDate(due))return fail('Invalid task due date.');
   if(assignee){
    const member=await db.prepare('SELECT id FROM project_team_members WHERE id=? AND active=1').bind(assignee).first();
    if(!member)return fail('Active assignee not found.',404);
   }
   const taskId=id();
   result=await db.prepare(`
    INSERT INTO project_tasks(id,project_id,title,description,priority,due_at,assignee_id)
    SELECT ?,?,?,?,?,?,?
    WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND status='active')
      AND (SELECT COUNT(*) FROM project_tasks WHERE project_id=?)<500
    RETURNING id
   `).bind(taskId,b.project_id,title(b.title),description,priority,due,assignee,b.project_id,b.project_id).first();

   if(result)await log(db,b.project_id,'task_created',`Task created: ${title(b.title)}`,taskId,assignee);
  }
  else if(b.action==='update_task'&&typeof b.project_id==='string'&&typeof b.task_id==='string'){
   const task=await db.prepare('SELECT id,title,status FROM project_tasks WHERE id=? AND project_id=?').bind(b.task_id,b.project_id).first();
   if(!task)return fail('Task not found.',404);

   const status=b.status||task.status,priority=b.priority||null;
   if(!['todo','in_progress','blocked','done'].includes(status))return fail('Invalid task status.');
   if(priority&&!['low','normal','high','urgent'].includes(priority))return fail('Invalid task priority.');

   const due=b.due_at===undefined?undefined:(b.due_at||null);
   if(due!==undefined&&due!==null&&!validDate(due))return fail('Invalid task due date.');

   const assignee=b.assignee_id===undefined?undefined:(b.assignee_id||null);
   if(assignee){
    const member=await db.prepare('SELECT id FROM project_team_members WHERE id=? AND active=1').bind(assignee).first();
    if(!member)return fail('Active assignee not found.',404);
   }

   const updates=['status=?','updated_at=CURRENT_TIMESTAMP'],values=[status];
   if(priority){updates.push('priority=?');values.push(priority);}
   if(due!==undefined){updates.push('due_at=?');values.push(due);}
   if(assignee!==undefined){updates.push('assignee_id=?');values.push(assignee);}
   values.push(b.task_id,b.project_id);

   result=await db.prepare(`
    UPDATE project_tasks SET ${updates.join(',')}
    WHERE id=? AND project_id=?
      AND EXISTS(SELECT 1 FROM projects WHERE id=? AND status='active')
    RETURNING id
   `).bind(...values,b.project_id).first();

   if(result)await log(db,b.project_id,'task_updated',`Task updated: ${task.title} · ${status}`,b.task_id,assignee===undefined?null:assignee);
  }
  else if(b.action==='delete_task'&&typeof b.project_id==='string'&&typeof b.task_id==='string'){
   const task=await db.prepare('SELECT title FROM project_tasks WHERE id=? AND project_id=?').bind(b.task_id,b.project_id).first();
   if(!task)return fail('Task not found.',404);

   result=await db.prepare(`
    DELETE FROM project_tasks
    WHERE id=? AND project_id=?
      AND EXISTS(SELECT 1 FROM projects WHERE id=? AND status='active')
    RETURNING id
   `).bind(b.task_id,b.project_id,b.project_id).first();

   if(result)await log(db,b.project_id,'task_deleted',`Task removed: ${task.title}`);
  }
  else return fail('Invalid project action');

  return result?reply({success:true,id:result.id}):fail('Record unavailable, project inactive or limit reached',409);
 }catch(e){
  if(/Project not eligible|Invalid project transition|Project not active|UNIQUE constraint|FOREIGN KEY constraint/i.test(String(e.message)))return fail('Project action conflicts with current records or eligibility',409);
  if(/UNIQUE constraint failed: project_team_members.email/i.test(String(e.message)))return fail('A team member with this email already exists.',409);
  return fail('Project operation failed',e.status||500);
 }
}
