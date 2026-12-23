// @ts-nocheck - not yet type-annotated; mostly better-sqlite3 rows typed as
// `unknown` until query result shapes are declared. Revisit in a future milestone.
const {db,id,now}=require('./db');const {authenticate,permit,can,mayManageRole,mayOpenFile,isFileRole,openFilesOnly,withoutSecrets,hideLinks,audit}=require('./auth');
// A cell starting with = + - @ runs as a formula in Excel; public forms feed these tables.
// Numbers and phone-like text (+972..., -500) stay as they are.
const csvCell=v=>{let s=String(v??'');if(typeof v!=='number'&&/^[=+\-@\t\r]/.test(s)&&!/^[+-][\d\s().-]*$/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
const modules={
 customers:{permission:'crm',search:['company_name','contact_name','email','phone'],fields:['company_name','contact_name','email','phone','address','status','owner_id','tags','notes','custom_fields'],columns:['id','company_name','contact_name','email','phone','address','status','owner_id','tags','notes','custom_fields','created_at','updated_at']},
 leads:{permission:'crm',search:['full_name','company','email','phone'],fields:['full_name','company','email','phone','source','score','stage','service_type','owner_id','follow_up_at','message']},
 deals:{permission:'crm',search:['title','stage'],fields:['title','customer_id','lead_id','value','stage','probability','expected_close','owner_id','notes']},
 communications:{permission:'crm',search:['subject','content'],fields:['customer_id','lead_id','type','subject','content','occurred_at','user_id']},
 tasks:{permission:'tasks',search:['title','description'],fields:['title','description','project_id','customer_id','assigned_to','priority','status','due_date','progress']},
 departments:{permission:'hr',search:['name'],fields:['name','manager_id']},
 employees:{permission:'employees',search:['employee_number','full_name','email','phone','position'],fields:['employee_number','full_name','email','phone','department_id','position','salary','status','hire_date','vacation_days','sick_days','performance_notes']},
 attendance:{permission:'hr',search:['date','status'],fields:['employee_id','date','check_in','check_out','status','notes']},
 payroll:{permission:'payroll',search:['month','status'],fields:['employee_id','month','base_salary','bonuses','deductions','tax','net_salary','status','paid_at']},
 projects:{permission:'projects',search:['name','status','description'],fields:['name','customer_id','manager_id','status','start_date','deadline','progress','budget','spent','description']},
 milestones:{permission:'projects',search:['title'],fields:['project_id','title','due_date','completed']},
 transactions:{permission:'finance',search:['category','description'],fields:['type','category','amount','date','description','customer_id','project_id','bank_account_id','recurring','vat_rate']},
 bank_accounts:{permission:'finance',search:['name','bank','account_number'],fields:['name','bank','account_number','balance','currency']},
 invoices:{permission:'invoices',search:['number','status','notes'],fields:['number','customer_id','issue_date','due_date','subtotal','vat_rate','vat_amount','total','status','paid_at','notes']},
 notifications:{permission:'dashboard',search:['title','message'],fields:['user_id','type','title','message','link','read_at']},
 documents:{permission:'crm',search:['name','entity_type'],fields:['name','entity_type','entity_id','access_role']},
 job_listings:{permission:'hr',search:['title','location','category'],fields:['title','location','category','employment_type','salary_range','description','requirements','status']},
 job_applications:{permission:'hr',search:['full_name','job_title','email','phone'],fields:['job_id','job_title','full_name','email','phone','experience','status']},
 users:{permission:'settings',search:['name','email'],fields:['name','email','verified'],columns:['id','name','email','role_id','verified','two_factor_enabled','created_at','updated_at']},
 audit_logs:{permission:'settings',search:['action','entity_type','entity_id'],fields:[]}
 ,calendar_events:{permission:'tasks',search:['title','location','description'],fields:['title','event_type','start_at','end_at','all_day','location','description','customer_id','project_id','assigned_to','reminder_minutes','status']}
 ,activities:{permission:'crm',search:['title','description','entity_type'],fields:['entity_type','entity_id','activity_type','title','description','user_id','metadata','occurred_at']}
 ,automation_rules:{permission:'settings',search:['name','entity_type','trigger_event'],fields:['name','entity_type','trigger_event','conditions','actions','active']}
 ,leave_requests:{permission:'hr',search:['leave_type','reason','status'],fields:['employee_id','leave_type','start_date','end_date','days','reason','status','approved_by','decided_at']}
 ,approval_requests:{permission:'settings',search:['entity_type','action','status','reason'],fields:['entity_type','entity_id','action','requested_by','assigned_role','status','amount','reason','decision_notes','decided_by','decided_at']}
 ,provider_integrations:{permission:'settings',search:['provider','category','status'],fields:['provider','category','mode','status','settings','last_sync_at','last_error']}
 ,monitoring_events:{permission:'settings',search:['source','event_type','message','level'],fields:['level','source','event_type','message','metadata','resolved_at']}
 ,assets:{permission:'crm',search:['name','asset_tag','serial_number','location'],fields:['customer_id','asset_tag','name','category','manufacturer','model','serial_number','location','status','installed_at','warranty_until','next_service_at','notes']}
 ,time_entries:{permission:'hr',search:['entry_type','notes'],fields:['employee_id','work_order_id','project_id','started_at','ended_at','minutes','entry_type','approved_by','approved_at','notes']}
 ,service_requests:{permission:'crm',search:['number','title','description'],fields:['number','customer_id','contact_name','contact_email','title','description','category','priority','status','assigned_to','source','sla_due_at','resolved_at']}
 ,work_orders:{permission:'projects',search:['number','title','description'],fields:['number','customer_id','project_id','service_request_id','asset_id','title','description','priority','status','assigned_employee_id','scheduled_start','scheduled_end','check_in_at','check_in_lat','check_in_lng','check_out_at','check_out_lat','check_out_lng','resolution','customer_signature','completed_at']}
 };
// They hold sign-in addresses and personal decisions, so everyone reads only their own.
// Notices without a user are for all, except leave requests from before they were sent to the right people.
const OWN_NOTIFICATIONS="(user_id=? OR (user_id IS NULL AND type<>'leave'))";
// Forms send an empty string for a field left blank. As a date it counts as long overdue, as a link it points nowhere.
function cleaned(body,fields){return Object.fromEntries(fields.filter(k=>body[k]!==undefined).map(k=>[k,body[k]===''||body[k]===null?null:typeof body[k]==='object'?JSON.stringify(body[k]):body[k]]))}
// A new record takes the database default for a field left blank.
const filled=data=>Object.fromEntries(Object.entries(data).filter(([,v])=>v!==null));
// Audit rows written before `columns` existed may still hold secrets.
const redact=json=>{try{return hideLinks(JSON.stringify(withoutSecrets(JSON.parse(json))))}catch{return json}};
const safeRow=r=>r&&'before_data' in r?{...r,before_data:r.before_data&&redact(r.before_data),after_data:r.after_data&&redact(r.after_data)}:r&&'metadata' in r?{...r,metadata:hideLinks(r.metadata)}:r;
// VAT follows from the amount and the rate, and the total from both, give or take the agora that rounding can cost.
// An old record with odd amounts keeps them until someone changes one of them.
const AMOUNTS=['subtotal','vat_rate','vat_amount','total'],WRONG_AMOUNTS='The amounts do not add up: the total has to be the amount before VAT plus VAT at the given rate.';
function wrongAmounts(data,before){
 if(before&&AMOUNTS.every(k=>data[k]===undefined||Number(data[k])===Number(before[k])))return false;
 const all={subtotal:0,vat_rate:18,vat_amount:0,total:0,...before,...data},[subtotal,rate,vat,total]=AMOUNTS.map(k=>Number(all[k])),near=(a,b)=>Math.abs(a-b)<0.0101;
 if(!near(vat,subtotal*rate/100)||!near(total,subtotal+vat))return true;
 // Written together, so two changes at the same moment cannot mix.
 if(before)for(const k of AMOUNTS)data[k]=all[k];
 return false;
}
function apiRoutes(app){
 for(const [table,cfg] of Object.entries(modules)){
  const columns=cfg.columns?.join(',')||'*',locked=(req,row)=>table==='users'?!mayManageRole(req.user,row.role_id):table==='documents'&&!mayOpenFile(req.user,row.access_role);
  app.get('/api/v1/'+table,authenticate,permit(cfg.permission+'.read'),(req,res)=>{const page=Math.max(1,Number(req.query.page)||1),limit=Math.min(100,Math.max(1,Number(req.query.limit)||20)),params=[];let where='1=1';if(table==='notifications'){where=OWN_NOTIFICATIONS;params.push(req.user.sub)}if(table==='documents')where=openFilesOnly(req.user);if(req.query.search&&cfg.search.length){where+=' AND ('+cfg.search.map(k=>`${k} LIKE ?`).join(' OR ')+')';cfg.search.forEach(()=>params.push('%'+req.query.search+'%'))}for(const [k,v] of Object.entries(req.query)){if((k==='id'||cfg.fields.includes(k))&&v!==''){where+=` AND ${k}=?`;params.push(v)}}const sort=cfg.fields.includes(req.query.sort)?req.query.sort:'created_at',dir=req.query.dir==='asc'?'ASC':'DESC';const total=db.prepare(`SELECT count(*) n FROM ${table} WHERE ${where}`).get(...params).n;const data=db.prepare(`SELECT ${columns} FROM ${table} WHERE ${where} ORDER BY ${sort} ${dir} LIMIT ? OFFSET ?`).all(...params,limit,(page-1)*limit).map(safeRow);res.json({data,pagination:{page,limit,total,pages:Math.ceil(total/limit)}})});
  if(cfg.fields.length){app.post('/api/v1/'+table,authenticate,permit(cfg.permission+'.create'),(req,res)=>{const data=filled(cleaned(req.body,cfg.fields));if(!Object.keys(data).length)return res.status(400).json({error:{message:'No valid fields supplied'}});if(table==='invoices'&&wrongAmounts(data))return res.status(400).json({error:{message:WRONG_AMOUNTS}});const row={id:id(),...data,created_at:now(),updated_at:now()},keys=Object.keys(row);db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>row[k]));audit(req,table+'.create',table,row.id,null,row);res.status(201).json(db.prepare(`SELECT ${columns} FROM ${table} WHERE id=?`).get(row.id))});
  app.patch('/api/v1/'+table+'/:id',authenticate,permit(cfg.permission+'.update'),(req,res)=>{const before=db.prepare(`SELECT ${columns} FROM ${table} WHERE id=?`).get(req.params.id);if(!before)return res.sendStatus(404);if(locked(req,before))return res.sendStatus(403);const data={...cleaned(req.body,cfg.fields),updated_at:now()};if(table==='invoices'&&wrongAmounts(data,before))return res.status(400).json({error:{message:WRONG_AMOUNTS}});const keys=Object.keys(data);if(data.access_role!==undefined&&!isFileRole(data.access_role))return res.status(400).json({error:{message:'Unknown access role'}});if(table==='users'&&data.email){data.email=String(data.email).trim().toLowerCase();if(db.prepare('SELECT 1 FROM users WHERE lower(email)=? AND id<>?').get(data.email,before.id))return res.status(409).json({error:{message:'A user with this email already exists'}})}db.prepare(`UPDATE ${table} SET ${keys.map(k=>`${k}=?`).join(',')} WHERE id=?`).run(...keys.map(k=>data[k]),req.params.id);const after=db.prepare(`SELECT ${columns} FROM ${table} WHERE id=?`).get(req.params.id);if(table==='users'&&!after.verified)db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now(),after.id);audit(req,table+'.update',table,req.params.id,before,after);res.json(after)});
  app.delete('/api/v1/'+table+'/:id',authenticate,permit(cfg.permission+'.delete'),(req,res)=>{const before=db.prepare(`SELECT ${columns} FROM ${table} WHERE id=?`).get(req.params.id);if(!before)return res.sendStatus(404);if(locked(req,before))return res.sendStatus(403);db.prepare(`DELETE FROM ${table} WHERE id=?`).run(req.params.id);audit(req,table+'.delete',table,req.params.id,before,null);res.sendStatus(204)})}}
 app.patch('/api/v1/users/:id/role',authenticate,permit('settings.update'),(req,res)=>{
  const user=db.prepare('SELECT id,role_id FROM users WHERE id=?').get(req.params.id),roleId=Number(req.body.role_id);
  if(!user)return res.sendStatus(404);
  if(!db.prepare('SELECT 1 FROM roles WHERE id=?').get(roleId))return res.status(400).json({error:{message:'Unknown role'}});
  if(user.id===req.user.sub||!mayManageRole(req.user,user.role_id)||!mayManageRole(req.user,roleId))return res.status(403).json({error:{code:'FORBIDDEN',message:'You cannot make this role change'}});
  db.prepare('UPDATE users SET role_id=?,updated_at=? WHERE id=?').run(roleId,now(),user.id);
  // An invite or reset link sent before the account got full access may sit in someone else's mailbox.
  if(!mayManageRole({permissions:[]},roleId))db.prepare('UPDATE auth_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL').run(now(),user.id);
  // Open sessions carry the old permissions.
  db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now(),user.id);
  audit(req,'users.role','users',user.id,{role_id:user.role_id},{role_id:roleId});res.json({ok:true})});
 // Company money is for the people who work with it: finance, and those who manage customers and deals.
 app.get('/api/v1/dashboard',authenticate,permit('dashboard.read'),(req,res)=>{const scalar=(q,...p)=>db.prepare(q).pluck().get(...p)||0;const income=scalar("SELECT sum(amount) FROM transactions WHERE type='income'"),expenses=scalar("SELECT sum(amount) FROM transactions WHERE type='expense'"),money=can(req.user,'finance.read')||can(req.user,'crm.read');res.json({kpis:{...(money&&{revenue:income,expenses,profit:income-expenses,outstanding:scalar("SELECT sum(total) FROM invoices WHERE status NOT IN ('paid','cancelled')")}),customers:scalar("SELECT count(*) FROM customers WHERE status='active'"),projects:scalar("SELECT count(*) FROM projects WHERE status='active'"),employees:scalar("SELECT count(*) FROM employees WHERE status='active'"),tasksToday:scalar("SELECT count(*) FROM tasks WHERE due_date=date('now') AND status!='done'")},pipeline:money?db.prepare('SELECT stage,count(*) count,sum(value) value FROM deals GROUP BY stage').all():[],cashflow:!money?[]:db.prepare("SELECT substr(date,1,7) month,sum(CASE WHEN type='income' THEN amount ELSE 0 END) income,sum(CASE WHEN type='expense' THEN amount ELSE 0 END) expenses FROM transactions GROUP BY month ORDER BY month DESC LIMIT 12").all().reverse(),tasks:can(req.user,'tasks.read')?db.prepare("SELECT * FROM tasks WHERE status!='done' ORDER BY due_date LIMIT 6").all():[],notifications:db.prepare(`SELECT * FROM notifications WHERE ${OWN_NOTIFICATIONS} ORDER BY created_at DESC LIMIT 8`).all(req.user.sub)});});
 // Id and name only, for the choice lists in forms: open to whoever fills a form that links to the record.
 const OPTIONS={customers:['company_name',['crm.read','invoices.update','projects.update']],employees:['full_name',['employees.read','hr.update','payroll.update','projects.update']],assets:['name',['crm.read','projects.update']],service_requests:['title',['crm.read','projects.update']],work_orders:['title',['projects.read','hr.update']],users:['name',['settings.read','crm.update']],roles:['name',['settings.read']]};
 app.get('/api/v1/options/:entity',authenticate,(req,res)=>{
  const [label,permissions]=Object.hasOwn(OPTIONS,req.params.entity)?OPTIONS[req.params.entity]:[];
  if(!label)return res.sendStatus(404);
  if(!permissions.some(p=>can(req.user,p)))return res.status(403).json({error:{code:'FORBIDDEN',message:'Insufficient permission'}});
  res.json(db.prepare(`SELECT id,COALESCE(${label},CAST(id AS TEXT)) label FROM ${req.params.entity} ORDER BY 2`).all())
 });
 app.get('/api/v1/search',authenticate,(req,res)=>{const q='%'+String(req.query.q||'').slice(0,80)+'%';if(q==='%%')return res.json([]);const specs=[['customers','company_name','crm.read'],['leads','full_name','crm.read'],['employees','full_name','employees.read'],['projects','name','projects.read'],['invoices','number','invoices.read'],['quotes','title','invoices.read'],['tasks','title','tasks.read'],['documents','name','crm.read'],['assets','name','crm.read'],['service_requests','title','crm.read'],['work_orders','title','projects.read']];res.json(specs.filter(([, ,permission])=>can(req.user,permission)).flatMap(([table,col])=>db.prepare(`SELECT id,? type,${col} title FROM ${table} WHERE ${col} LIKE ? AND ${table==='documents'?openFilesOnly(req.user):'1=1'} LIMIT 5`).all(table,q)))});
 app.get('/api/v1/reports/finance',authenticate,permit('reports.finance'),(req,res)=>{const monthly=db.prepare("SELECT substr(date,1,7) month,sum(CASE WHEN type='income' THEN amount ELSE 0 END) income,sum(CASE WHEN type='expense' THEN amount ELSE 0 END) expenses FROM transactions GROUP BY month ORDER BY month").all();res.json({monthly,totals:monthly.reduce((a,x)=>({income:a.income+x.income,expenses:a.expenses+x.expenses}),{income:0,expenses:0})})});
 const EXTRA_EXPORT_TABLES=['quotes'];
 app.get('/api/v1/export/:table.csv',authenticate,(req,res,next)=>{const cfg=modules[req.params.table];if(!cfg)return EXTRA_EXPORT_TABLES.includes(req.params.table)?next():res.sendStatus(404);return permit(cfg.permission+'.read')(req,res,()=>{const own=req.params.table==='notifications',rows=db.prepare(`SELECT ${cfg.columns?.join(',')||'*'} FROM ${req.params.table} WHERE ${own?OWN_NOTIFICATIONS:req.params.table==='documents'?openFilesOnly(req.user):'1=1'} ORDER BY created_at DESC LIMIT 10000`).all(...(own?[req.user.sub]:[])).map(safeRow),keys=Object.keys(rows[0]||{}),esc=csvCell;res.type('text/csv').attachment(req.params.table+'.csv').send('\ufeff'+[keys.join(','),...rows.map(r=>keys.map(k=>esc(r[k])).join(','))].join('\n'));});});
 app.patch('/api/v1/notifications/:id/read',authenticate,(req,res)=>{db.prepare('UPDATE notifications SET read_at=?,updated_at=? WHERE id=? AND (user_id=? OR user_id IS NULL)').run(now(),now(),req.params.id,req.user.sub);res.sendStatus(204)});
}
module.exports={apiRoutes,wrongAmounts,WRONG_AMOUNTS,csvCell,cleaned,filled,OWN_NOTIFICATIONS};
