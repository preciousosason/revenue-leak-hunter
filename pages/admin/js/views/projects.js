
import {api} from '../core/api.js';
import {renderAdminProjectFiles} from './project-files.js';

let generation=0;

const el=(parent,tag,text='')=>{
 const n=document.createElement(tag);
 n.textContent=text;
 parent.append(n);
 return n;
};

const make=(tag,cls='')=>{
 const n=document.createElement(tag);
 if(cls)n.className=cls;
 return n;
};

const options=(select,items,value)=>{
 for(const [v,label] of items){
  const o=document.createElement('option');
  o.value=v;
  o.textContent=label;
  select.append(o);
 }
 select.value=value??'';
};

const dateValue=v=>{
 if(!v)return '';
 const d=new Date(v);
 if(Number.isNaN(d.getTime()))return '';
 return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
};

const overdue=v=>v&&Date.parse(v)<Date.now();

export async function loadProjects(page=1){
 const root=document.getElementById('projects-root');
 if(!root)return;

 const ticket=++generation;
 root.replaceChildren();
 el(root,'h2','Project delivery & team operations');

 const notice=el(root,'p','Loading project operations…');
 notice.setAttribute('role','status');

 let busy=false;

 const act=async body=>{
  await api('/api/admin/projects',{
   method:'POST',
   body:JSON.stringify(body)
  });
  if(ticket===generation)await loadProjects(page);
 };

 const button=(parent,label,fn,cls='analytics-btn')=>{
  const b=el(parent,'button',label);
  b.type='button';
  b.className=cls;
  b.onclick=async()=>{
   if(busy)return;
   busy=true;
   b.disabled=true;
   try{await fn();}
   catch(e){notice.textContent=e.message;}
   finally{busy=false;b.disabled=false;}
  };
  return b;
 };

 const field=(parent,label,type='text',value='')=>{
  const wrap=make('label','project-field');
  el(wrap,'span',label);
  const input=document.createElement('input');
  input.type=type;
  input.value=value??'';
  wrap.append(input);
  parent.append(wrap);
  return input;
 };

 const selectField=(parent,label,items,value='')=>{
  const wrap=make('label','project-field');
  el(wrap,'span',label);
  const input=document.createElement('select');
  options(input,items,value);
  wrap.append(input);
  parent.append(wrap);
  return input;
 };

 try{
  const data=await api('/api/admin/projects?page='+page);
  if(ticket!==generation)return;

  notice.textContent='';

  // Team roster
  const team=make('section','project-ops-panel');
  root.append(team);

  const teamHead=make('div','project-ops-heading');
  el(teamHead,'h3','Delivery team');
  el(teamHead,'p',`${data.teamMembers.length} team members · Assign owners and task responsibilities`);
  team.append(teamHead);

  const addTeam=make('div','project-ops-form');
  team.append(addTeam);

  const memberName=field(addTeam,'Name');
  const memberEmail=field(addTeam,'Email','email');
  const memberRole=field(addTeam,'Role');
  memberRole.value='Team member';

  button(addTeam,'Add team member',()=>{
   if(!memberName.value.trim())throw Error('Enter a team member name.');
   return act({
    action:'add_member',
    name:memberName.value,
    email:memberEmail.value,
    role:memberRole.value
   });
  },'project-action-primary');

  if(data.teamMembers.length){
   const roster=make('div','project-team-roster');
   team.append(roster);

   for(const m of data.teamMembers){
    const row=make('div','project-team-row');
    roster.append(row);

    const info=make('div');
    el(info,'strong',m.name);
    el(info,'small',`${m.role}${m.email?' · '+m.email:''}`);
    row.append(info);

    const status=el(row,'span',m.active?'ACTIVE':'INACTIVE');
    status.className=m.active?'project-status-active':'project-status-inactive';

    if(m.active){
     button(row,'Deactivate',()=>{
      if(confirm(`Deactivate ${m.name}? Their project ownership will be cleared and tasks unassigned.`)){
       return act({action:'member_status',member_id:m.id,active:0});
      }
     });
    }else{
     button(row,'Reactivate',()=>act({
      action:'member_status',
      member_id:m.id,
      active:1
     }));
    }
   }
  }

  // Eligible quotations
  el(root,'h3','Eligible quotations');

  if(!data.eligible.length)el(root,'p','No eligible quotations.');

  for(const q of data.eligible){
   const card=make('article','analytics-panel project-ops-panel');
   el(card,'p',`${q.name} · ${q.email} · ${q.id}`);

   const input=field(card,'Project title');
   input.maxLength=200;

   button(card,'Activate project',()=>{
    if(!input.value.trim())throw Error('Enter a project title.');
    if(confirm('Activate this project?')){
     return act({
      action:'activate',
      quotation_id:q.id,
      title:input.value
     });
    }
   },'project-action-primary');

   root.append(card);
  }

  // Projects
  el(root,'h3','Active projects & delivery boards');

  if(!data.projects.length)el(root,'p','No projects have been activated yet.');

  for(const p of data.projects){
   const card=make('article','analytics-panel project-ops-panel');
   root.append(card);

   const head=make('div','project-ops-heading');
   el(head,'h3',p.title);
   el(head,'p',`${p.name} · ${p.status} · ${p.progress}% milestone progress`);
   card.append(head);

   const meta=make('div','project-ops-meta');
   el(meta,'span',`Request: ${p.request_id}`);
   el(meta,'span',`Quotation: ${p.quotation_id}`);
   card.append(meta);

   // Project owner
   const ownerWrap=make('div','project-ops-inline');
   card.append(ownerWrap);

   const owner=selectField(
    ownerWrap,
    'Project owner',
    [
     ['','Unassigned'],
     ...data.teamMembers
      .filter(m=>m.active)
      .map(m=>[m.id,`${m.name} · ${m.role}`])
    ],
    p.owner?.id||''
   );

   owner.addEventListener('change',()=>act({
    action:'assign_owner',
    project_id:p.id,
    member_id:owner.value||null
   }));

   // Internal tasks
   const taskHeading=make('div','project-ops-subheading');
   el(taskHeading,'h4','Internal task board');
   el(taskHeading,'span',`${p.tasks.length} tasks`);
   card.append(taskHeading);

   if(!p.tasks.length){
    el(card,'p','No internal tasks yet. Add the first delivery task below.');
   }

   for(const task of p.tasks){
    const row=make('div','project-task-row');
    card.append(row);

    const detail=make('div','project-task-detail');
    el(detail,'strong',task.title);

    if(task.description)el(detail,'p',task.description);

    const flags=make('div','project-task-flags');

    const priorityBadge=el(flags,'span',task.priority.toUpperCase());
    priorityBadge.className=`project-priority-${task.priority}`;

    if(task.due_at){
     const late=overdue(task.due_at)&&task.status!=='done';
     const dueBadge=el(
      flags,
      'span',
      `${late?'OVERDUE · ':''}Due ${new Date(task.due_at).toLocaleDateString()}`
     );
     if(late)dueBadge.className='project-overdue';
    }

    el(flags,'span',task.assignee_name||'Unassigned');
    detail.append(flags);
    row.append(detail);

    if(p.status==='active'){
     const controls=make('div','project-task-controls');
     row.append(controls);

     const state=selectField(
      controls,
      'Status',
      [['todo','To do'],['in_progress','In progress'],['blocked','Blocked'],['done','Done']],
      task.status
     );

     const priority=selectField(
      controls,
      'Priority',
      [['low','Low'],['normal','Normal'],['high','High'],['urgent','Urgent']],
      task.priority
     );

     const assignee=selectField(
      controls,
      'Assignee',
      [
       ['','Unassigned'],
       ...data.teamMembers.filter(m=>m.active).map(m=>[m.id,m.name])
      ],
      task.member_id||''
     );

     const due=field(
      controls,
      'Due date',
      'datetime-local',
      dateValue(task.due_at)
     );

     const update=()=>act({
      action:'update_task',
      project_id:p.id,
      task_id:task.id,
      status:state.value,
      priority:priority.value,
      assignee_id:assignee.value||null,
      due_at:due.value?new Date(due.value).toISOString():null
     });

     for(const control of [state,priority,assignee]){
      control.addEventListener('change',update);
     }

     due.addEventListener('change',update);

     button(controls,'Remove task',()=>{
      if(confirm(`Remove task “${task.title}”?`)){
       return act({
        action:'delete_task',
        project_id:p.id,
        task_id:task.id
       });
      }
     },'project-action-danger');
    }
   }

   // Add task
   if(p.status==='active'){
    const form=make('div','project-ops-form project-task-form');
    card.append(form);

    const taskTitle=field(form,'New task title');
    taskTitle.maxLength=200;

    const description=field(form,'Description');
    description.maxLength=4000;

    const priority=selectField(
     form,
     'Priority',
     [['low','Low'],['normal','Normal'],['high','High'],['urgent','Urgent']],
     'normal'
    );

    const assignee=selectField(
     form,
     'Assign to',
     [
      ['','Unassigned'],
      ...data.teamMembers.filter(m=>m.active).map(m=>[m.id,m.name])
     ],
     ''
    );

    const due=field(form,'Due date','datetime-local');

    button(form,'Create task',()=>{
     if(!taskTitle.value.trim())throw Error('Enter a task title.');

     return act({
      action:'add_task',
      project_id:p.id,
      title:taskTitle.value,
      description:description.value,
      priority:priority.value,
      assignee_id:assignee.value||null,
      due_at:due.value?new Date(due.value).toISOString():null
     });
    },'project-action-primary');
   }

   // Customer-visible milestones
   const milestones=make('details','project-ops-details');
   el(milestones,'summary','Customer-visible milestones');
   card.append(milestones);

   for(const m of p.milestones){
    const row=make('div','project-milestone-row');
    el(row,'span',m.title);
    el(row,'span',m.status.replace('_',' '));
    milestones.append(row);

    if(p.status==='active'){
     const actions=make('div','project-milestone-actions');
     milestones.append(actions);

     for(const status of ['pending','in_progress','completed'].filter(s=>s!==m.status)){
      button(actions,status,()=>act({
       action:'milestone_status',
       project_id:p.id,
       milestone_id:m.id,
       status
      }));
     }
    }
   }

   if(p.status==='active'){
    const add=make('div','project-ops-inline');
    const input=field(add,'Add customer milestone');
    input.maxLength=200;

    button(add,'Add milestone',()=>{
     if(!input.value.trim())throw Error('Enter a milestone title.');
     return act({
      action:'add_milestone',
      project_id:p.id,
      title:input.value
     });
    });

    milestones.append(add);
   }

   // Existing project file manager
   const filesPanel=make('div');
   filesPanel.hidden=true;
   card.append(filesPanel);

   button(card,'Manage project files',async()=>{
    filesPanel.hidden=!filesPanel.hidden;
    if(!filesPanel.hidden){
     await renderAdminProjectFiles(
      filesPanel,
      p,
      ()=>ticket===generation
     );
    }
   });

   // Internal activity
   const activity=make('details','project-ops-details');
   el(activity,'summary','Internal activity timeline');
   card.append(activity);

   if(!p.activity.length)el(activity,'p','No activity recorded yet.');

   for(const event of p.activity){
    const line=make('p','project-activity-line');
    line.textContent=
     `${new Date(event.created_at).toLocaleString()} · ${event.activity_type.replaceAll('_',' ')} · ${event.detail}`;
    activity.append(line);
   }

   // Project status
   if(!['completed','cancelled'].includes(p.status)){
    const statusButtons=make('div','project-ops-actions');
    card.append(statusButtons);

    for(const status of ['active','paused','completed','cancelled'].filter(s=>s!==p.status)){
     button(statusButtons,'Set '+status,()=>{
      if(confirm(`Change project status to ${status}?`)){
       return act({
        action:'status',
        project_id:p.id,
        status
       });
      }
     });
    }
   }
  }

  if(page>1)button(root,'Previous',()=>loadProjects(page-1));
  if(data.hasMore)button(root,'Next',()=>loadProjects(page+1));
  button(root,'Refresh',()=>loadProjects(page));

 }catch(e){
  if(ticket===generation)notice.textContent=e.message;
 }
}
