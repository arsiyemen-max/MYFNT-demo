/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تهيئة التطبيق وتحميل الحزم وبيانات البدء.
 * الدوال الأساسية الموجودة: `load`، `save`، `tableState`، `normalizeManifest`، `manifest`.
 * نقطة التكامل: `MyfntBootstrap`.
 * آلية العمل والأداء: مسار بدء التشغيل؛ تجنب إعادة الشبكة أو التخزين بلا حاجة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.21 — Laravel-ready Initial Device Bootstrap.
 * Bootstrap is a server -> local seed and NEVER creates sync_queue commands.
 * Critical path loads configuration and the full company working dataset, all dates.
 * Historical rows and audit logs are lazy/on-demand and are never required to open the app.
 */
'use strict';
(()=>{
 const STATE_KEY='initial-company-bootstrap-v4-audit';
 // Only the explicit new-session marker may open the initial bootstrap dialog.
 const LOGIN_MARKER='myfnt.bootstrap.new-session.v1';
 let freshLoginAllowed=false;
 function consumeFreshLogin(){
  const w=workspace();if(!w)return false;
  try{const raw=sessionStorage.getItem(LOGIN_MARKER);if(!raw)return false;
   const marker=JSON.parse(raw);if(!marker||marker.workspace!==w||Date.now()-marker.at>120000||marker.at>Date.now()+5000){sessionStorage.removeItem(LOGIN_MARKER);return false;}
   sessionStorage.removeItem(LOGIN_MARKER);freshLoginAllowed=true;return true;
  }catch(_){try{sessionStorage.removeItem(LOGIN_MARKER);}catch(__){}return false;}
 }
 const CONTRACT_VERSION=4;
 const DEFAULT_LIMIT=()=>{if(navigator.connection?.saveData)return 75;const dm=Number(navigator.deviceMemory||0);return dm&&dm<=2?100:dm&&dm<=4?150:200;};
 const CONFIG_TABLES=['companies','company_settings','booking_packages','booking_types','company_cashboxes','alert_rules','calendar_blocks'];
 const WORKING_TABLES=['customers','bookings','payments','booking_audit','payment_audit'];
 const ARCHIVE_TABLES=['customers','bookings','payments']; // Historic booking/payment audit is seeded in working scope.
 const REPLACE_MANAGED_TABLES=[...new Set([...CONFIG_TABLES,...WORKING_TABLES,...ARCHIVE_TABLES])];
 const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const online=()=>navigator.onLine!==false;
 const api=()=>window.OzanApi;
 const local=()=>window.MyfntLocal;
 const syncEnabled=()=>Boolean(window.MyfntSync?.enabled?.());
 const workspace=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.userId?`${s.companyId}:${s.userId}`:'';};
 const yearRange=()=>({from:null,to:null,years:[],allDates:true});
 let current=null,running=null,controller=null,uiBound=false,postLoginRunning=false,catalogBootWaiting=false;
 const catalogStatus=()=>window.MyfntCatalogSync?.status?.()||{phase:'unknown',ready:false};
 const combined=st=>{const catalog=catalogStatus();return {...st,coreComplete:!!st.complete,complete:!!st.complete&&catalog.ready===true,catalog,fullyReady:!!st.workingReady&&catalog.ready===true};};
 async function status(){return combined(await load());}
 // Read-only presentation boundary: never expose another workspace's state.
 function presentation(){
  const w=workspace(),st=w&&current?.workspace===w?current:null;
  const active=Boolean(w&&running&&runScope===sessionScope());
  if(!st)return {known:false,running:active};
  const cat=catalogStatus();
  return {known:true,running:active,status:st.status,phase:st.phase,pausedReason:st.pausedReason,
   configReady:st.configReady===true,workingReady:st.workingReady===true,coreComplete:st.complete===true,
   ready:st.configReady===true&&st.workingReady===true&&st.complete===true&&cat.ready===true,
   projectionKey:st.configReady===true&&st.workingReady===true&&st.bootstrapId&&st.manifestRevision?JSON.stringify([w,st.bootstrapId,st.manifestRevision]):null,
   processed:st.processed,total:st.total,unifiedPages:st.unifiedPages,catalog:cat};
 }
 function notifyPresentation(){document.dispatchEvent(new Event('myfnt:bootstrap-presentation'));}
 function catalogText(c=catalogStatus()){if(c.phase==='disabled')return 'الكتالوج غير مطلوب وفق سياسة الشركة';if(c.ready)return 'تم اعتماد الأصناف والإضافات وتفاصيل الحجوزات';if(c.phase==='downloading')return 'جارٍ تنزيل الكتالوج والتحقق منه'+(c.pageCount?' · '+fmt(c.pages)+' / '+fmt(c.pageCount):'');if(c.phase==='pending')return 'الكتالوج بانتظار الاستكمال الآمن'+(c.code?' · '+c.code:'');return 'بانتظار التحقق من الكتالوج';}
 function catalogCounts(c){return c.counts?'سجلات النقل والتحقق التاريخي (ليست عدد الأصناف النشطة): '+['products','addons','booking_items'].map(t=>labelTable(t)+': '+fmt(c.counts[t])).join(' · '):'';}
 async function seedCatalog(){if(!online()||!window.OzanScope?.read?.()?.serverVerified)return;try{await window.MyfntCatalogSync?.bootstrap?.();}catch(e){console.warn('[MYFNT catalog bootstrap]',String(e?.code||e?.message||e));}}
 const sessionScope=()=>workspace()+'|'+String(window.OzanScope?.read?.()?.sessionId||'');
 let runScope='';
 function checkRunScope(){if(runScope&&runScope!==sessionScope())throw Object.assign(Error('تغيرت جلسة التهيئة'),{code:'BOOTSTRAP_SCOPE_CHANGED'});}
 const fresh=()=>({version:CONTRACT_VERSION,workspace:workspace(),status:'idle',phase:'idle',manifestRevision:null,bootstrapId:null,companyName:'',workingRange:yearRange(),processed:0,total:0,configProcessed:0,configTotal:0,workingProcessed:0,workingTotal:0,archiveProcessed:0,archiveTotal:0,tables:{},configReady:false,workingReady:false,complete:false,replacePending:false,reconciliation:{same:0,'server-newer':0,'local-newer':0,conflict:0,'identity-conflict':0,deleted:0,finalPruned:0},pausedReason:null,lastError:null,startedAt:null,updatedAt:new Date().toISOString(),completedAt:null});
 // The current Laravel manifest explicitly uses all dates in working, archive counts are zero.
 // Only conclude completion from all expected terminal table checkpoints, never from 100% alone.
 function emptyArchiveCompletion(st){
  if(!st||!st.configReady||!st.workingReady||st.workingRange?.allDates!==true||st.replacePending||hasBlockingReconciliation(st)||st.reconciliationIssue||st.lastError||st.pausedReason||!st.bootstrapId||!st.manifestRevision)return null;
  if(!['ready','running'].includes(st.status)||st.phase!=='working-ready')return null;
  const keys=[...CONFIG_TABLES.map(t=>'config:'+t),...WORKING_TABLES.map(t=>'working:'+t)];
  const exact=x=>x&&x.done===true&&Number.isSafeInteger(x.total)&&x.total>=0&&x.processed===x.total&&x.cursor==null;
  if(!keys.every(k=>exact(st.tables?.[k])))return null;
  if(st.archiveTotal!==0||st.archiveProcessed!==0||!ARCHIVE_TABLES.every(t=>{const x=st.tables?.['archive:'+t];return x&&x.total===0&&x.processed===0&&x.cursor==null;}))return null;
  const config=CONFIG_TABLES.reduce((n,t)=>n+st.tables['config:'+t].total,0),working=WORKING_TABLES.reduce((n,t)=>n+st.tables['working:'+t].total,0),sum=config+working;
  if(st.total!==sum||st.processed!==sum||st.configTotal!==config||st.configProcessed!==config||st.workingTotal!==working||st.workingProcessed!==working)return null;
  const tables={...st.tables};for(const t of ARCHIVE_TABLES)tables['archive:'+t]={...tables['archive:'+t],done:true};
  return {tables,complete:true,status:'complete',phase:'complete',completedAt:st.completedAt||st.updatedAt||new Date().toISOString()};
 }
 async function load(){const w=workspace();if(!w)return fresh();if(current&&current.workspace===w)return current;const saved=await local()?.getUiMeta?.(STATE_KEY);if(workspace()!==w)return fresh();if(current&&current.workspace===w)return current;const st=saved&&saved.workspace===w?{...fresh(),...saved,tables:saved.tables||{}}:fresh();
  // Normalize old ready states in memory only: no asynchronous metadata write, no re-download or pruning.
  const fix=emptyArchiveCompletion(st);current=fix?{...st,...fix}:st;return current;}

 const capturedScope=()=>({...window.OzanScope?.read?.()});
 const terminal=st=>st?.workspace===workspace()&&st.unifiedRecovery===1&&st.configReady===true&&st.workingReady===true&&st.complete===true;
 async function persistProgress(st){
  checkRunScope();const s=capturedScope();if(!local()?.writeBootstrapProgress)throw Object.assign(Error('BOOTSTRAP_PROGRESS_GUARD_MISSING'),{code:'BOOTSTRAP_PROGRESS_GUARD_MISSING'});
  const result=await local().writeBootstrapProgress(st,s);checkRunScope();
  if(sessionScope()!==`${s.companyId}:${s.userId}|${String(s.sessionId||'')}`)throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  current=result.protected?result.state:st;
  if(result.protected&&running)throw Object.assign(Error('UNIFIED_RECOVERY_ALREADY_COMMITTED'),{code:'UNIFIED_RECOVERY_ALREADY_COMMITTED'});
  return current;
 }
 async function save(patch={}){checkRunScope();const st=await load();checkRunScope();Object.assign(st,patch,{workspace:workspace(),updatedAt:new Date().toISOString()});const next=await persistProgress(st);paint();document.dispatchEvent(new CustomEvent('myfnt:bootstrap-progress',{detail:{...next}}));return next;}

 function tableState(st,key,total=0){if(!st.tables[key])st.tables[key]={cursor:null,processed:0,total:Number(total||0),done:false};else if(total!=null)st.tables[key].total=Number(total||st.tables[key].total||0);return st.tables[key];}
 function normalizeManifest(r){
  const tables=r?.tables||{},counts=r?.counts||{};
  const count=(table,scope)=>Number(tables?.[table]?.[scope]??tables?.[table]?.[scope+'_count']??counts?.[scope]?.[table]??0)||0;
  const plans=[];
  for(const table of CONFIG_TABLES)plans.push({table,scope:'config',total:count(table,'config')||count(table,'total')});
  for(const table of WORKING_TABLES)plans.push({table,scope:'working',total:count(table,'working')});
  for(const table of ARCHIVE_TABLES)plans.push({table,scope:'archive',total:count(table,'archive')});
  return {bootstrapId:String(r?.bootstrap_id||r?.bootstrapId||r?.revision||'bootstrap'),revision:String(r?.company_revision??r?.revision??''),companyName:String(r?.company?.name||r?.company_name||''),serverCompanyId:String(r?.company?.id||r?.company_id||''),workingRange:yearRange(),plans,replaceLocal:Boolean(r?.replace_local),raw:r};
 }
 const RECOVERY_FENCE='V2_MIXED_RECOVERY_NOT_READY';
 const REVISION_CHANGED='BOOTSTRAP_REVISION_CHANGED';
 function revisionError(){return Object.assign(Error('تغيرت بيانات الشركة أثناء التنزيل؛ استأنف التهيئة للتحقق من المراجعة الجديدة. لم تُحذف البيانات المحلية.'),{code:REVISION_CHANGED,status:409,retryable:false});}
 function verifyBatchRevision(meta,r){if(meta.raw?.revision_guard===1&&String(r?.company_revision??'')!==meta.revision)throw revisionError();}
 function pageError(){return Object.assign(Error('دفعة التهيئة غير مكتملة أو غير متسقة؛ أوقفت الكتابة قبل دمجها.'),{code:'BOOTSTRAP_PAGE_INVALID',status:409,retryable:false});}
 function verifyPage(meta,plan,ts,r){
  if(meta.raw?.page_guard!==1)return;
  const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rows=r.items,total=plan.total,processed=ts.processed??0;
  if(r.table!==plan.table||r.scope!==plan.scope||!Array.isArray(rows)||!Number.isSafeInteger(total)||total<0||r.total!==total||!Number.isSafeInteger(processed)||processed<0||processed>total||typeof r.done!=='boolean'||!Object.hasOwn(r,'next_cursor'))throw pageError();
  if((processed===0)!=(ts.cursor==null)||ts.cursor!=null&&!idPattern.test(ts.cursor)||rows.length>DEFAULT_LIMIT())throw pageError();
  let last=String(ts.cursor??'').toLowerCase();
  for(const row of rows){const id=row?.id,entity=row?.entity_id;if(typeof id!=='string'||!idPattern.test(id)||id!==entity||id.toLowerCase()<=last||row.company_id!==meta.serverCompanyId||!Number.isSafeInteger(row.server_version)||row.server_version<1)throw pageError();last=id.toLowerCase();}
  const count=processed+rows.length;
  if(count>total||r.done!==(count===total)||r.done&&r.next_cursor!==null||!r.done&&(!rows.length||r.next_cursor!==rows.at(-1).id))throw pageError();
 }
 function verifyFinalRevision(meta,next){if(meta.raw?.revision_guard===1&&(next.raw?.revision_guard!==1||next.revision!==meta.revision||next.serverCompanyId!==meta.serverCompanyId||next.bootstrapId!==meta.bootstrapId))throw revisionError();if(meta.raw?.page_guard===1&&(next.raw?.page_guard!==1||JSON.stringify(meta.plans)!==JSON.stringify(next.plans)))throw pageError();}
 function checkRecoveryFence(r){if(r?.code===REVISION_CHANGED||r?.response?.code===REVISION_CHANGED)throw revisionError();if(r?.code===RECOVERY_FENCE||r?.response?.code===RECOVERY_FENCE)throw Object.assign(Error('هذه الشركة تحتاج تهيئة موحدة للحجز والتفاصيل. البيانات المحلية محفوظة.'),{code:RECOVERY_FENCE,status:426,retryable:false});}
 async function manifest(){
  if(!syncEnabled())throw Object.assign(Error('Initial Company Bootstrap يحتاج Laravel/API حقيقي. وضع Mock لا يكتب بيانات خادم وهمية.'),{code:'BOOTSTRAP_TRANSPORT_DISABLED'});
  let r;try{r=await api().request('/bootstrap/manifest',{method:'GET'});}catch(e){checkRecoveryFence(e);throw e;}checkRecoveryFence(r);if(!r?.ok)throw Object.assign(Error(r?.message||'تعذر قراءة Manifest الشركة'),{status:Number(r?.status||0),retryAfterMs:Number(r?.retryAfterMs)||0});return normalizeManifest(r);
 }
 function keyOf(plan){return `${plan.scope}:${plan.table}`;}
 function totalsFromPlans(plans){let total=0,config=0,working=0,archive=0;for(const p of plans){const n=Number(p.total||0);total+=n;if(p.scope==='config')config+=n;else if(p.scope==='working')working+=n;else if(p.scope==='archive')archive+=n;}return {total,config,working,archive};}
 function recomputeProgress(st){let total=0,processed=0,configTotal=0,configProcessed=0,workingTotal=0,workingProcessed=0,archiveTotal=0,archiveProcessed=0;for(const [key,x] of Object.entries(st.tables||{})){const t=Number(x.total||0),p=Math.min(Number(x.processed||0),t||Number(x.processed||0));total+=t;processed+=p;if(key.startsWith('config:')){configTotal+=t;configProcessed+=p;}else if(key.startsWith('working:')){workingTotal+=t;workingProcessed+=p;}else if(key.startsWith('archive:')){archiveTotal+=t;archiveProcessed+=p;}}Object.assign(st,{total,processed,configTotal,configProcessed,workingTotal,workingProcessed,archiveTotal,archiveProcessed});return st;}
 function hasBlockingReconciliation(st){const r=st?.reconciliation||{};return Number(r['local-newer']||0)>0||Number(r.conflict||0)>0||Number(r['identity-conflict']||0)>0;}
 function canFinalizeReplacement(st){if(!st?.replacePending||hasBlockingReconciliation(st))return false;return Object.entries(st.tables||{}).every(([,x])=>x?.done===true);}
 async function requestBatch(meta,plan,ts){
  const q=new URLSearchParams({bootstrap_id:meta.bootstrapId,table:plan.table,scope:plan.scope,limit:String(DEFAULT_LIMIT())});if(ts.cursor)q.set('cursor',String(ts.cursor));if(meta.raw?.revision_guard===1)q.set('expected_revision',meta.revision);
  let last=null;for(let attempt=0;attempt<5;attempt++){
   if(!online())throw Object.assign(Error('انقطع الإنترنت'),{code:'OFFLINE_PAUSE'});
   try{const r=await api().request('/bootstrap/batch?'+q.toString(),{method:'GET'});checkRecoveryFence(r);if(r?.ok){verifyBatchRevision(meta,r);verifyPage(meta,plan,ts,r);return {items:Array.isArray(r.items)?r.items:Array.isArray(r.rows)?r.rows:[],next:r.next_cursor??r.cursor??null,done:Boolean(r.done)||(r.next_cursor==null&&r.cursor==null),total:Number(r.total??plan.total??0)||0};}
    const status=Number(r?.status||0),retry=status===0||status===408||status===429||status>=500;const validation=status===422?JSON.stringify(r?.errors||{}).slice(0,220):'';last=Object.assign(Error((validation?'رفض الخادم معلمات دفعة '+plan.table+': '+validation:(r?.message||`تعذر تنزيل ${plan.table}`))),{status,retryable:retry,retryAfterMs:Number(r?.retryAfterMs)||0});if(!retry)throw last;
   }catch(e){checkRecoveryFence(e);last=e;const status=Number(e?.status||0),retry=e?.retryable!==false&&(status===0||status===408||status===429||status>=500);if(!retry)throw e;}
   // Return to the coordinator instead of shortening a server-imposed cooldown.
   if(Number(last?.status)===429||Number(last?.retryAfterMs||0)>8000)throw last;
   if(attempt===4)break;
   const wait=Math.max(Number(last?.retryAfterMs||0),800*Math.pow(2,attempt));await save({status:'retrying',lastError:`تعذر الاتصال مؤقتًا · إعادة المحاولة ${attempt+1}/5`});await sleep(wait);
  }throw last||Error(`تعذر تنزيل ${plan.table}`);
 }
 async function ingestPlan(meta,plan){
  const st=await load(),key=keyOf(plan),ts=tableState(st,key,plan.total);if(ts.done)return;
  while(!ts.done){
   if(controller?.signal.aborted)throw Object.assign(Error('تم إيقاف التهيئة'),{name:'AbortError'});
   if(!online()){await save({status:'paused',pausedReason:'offline'});throw Object.assign(Error('انقطع الإنترنت؛ حُفظ موضع التنزيل وسيُستأنف تلقائيًا.'),{code:'OFFLINE_PAUSE'});}
   await save({status:'running',phase:plan.scope,currentTable:plan.table,pausedReason:null,lastError:null});
   const b=await requestBatch(meta,plan,ts);checkRunScope();if(b.total>0)ts.total=Number(b.total);
   if(b.items.length){
    const report=await local().ingestReconciledBootstrapBatch(plan.table,b.items,{serverCompanyId:meta.serverCompanyId,source:`bootstrap:${plan.scope}`,bootstrapId:meta.bootstrapId,revision:meta.revision});
    if(report?.blocked)throw Object.assign(Error(`أوقفت بوابة المطابقة دمج ${plan.table}: توجد ${report.issues.length} حالة تحتاج مراجعة قبل الكتابة.`),{code:'BOOTSTRAP_RECONCILIATION_REQUIRED',table:plan.table,reconciliation:report});
    const rec={...(st.reconciliation||{})};for(const k of ['same','server-newer','local-newer','conflict','identity-conflict','deleted'])rec[k]=Number(rec[k]||0)+Number(report?.counts?.[k]||0);st.reconciliation=rec;
   }
   ts.processed+=b.items.length;ts.cursor=b.next;ts.done=b.done||(!b.items.length&&b.next==null);
   recomputeProgress(st);
   await save({tables:st.tables,processed:st.processed,total:st.total,configProcessed:st.configProcessed,configTotal:st.configTotal,workingProcessed:st.workingProcessed,workingTotal:st.workingTotal,archiveProcessed:st.archiveProcessed,archiveTotal:st.archiveTotal,reconciliation:st.reconciliation});
   await new Promise(r=>(window.requestIdleCallback?requestIdleCallback(()=>r(),{timeout:60}):setTimeout(r,0)));
  }
 }
 async function prepareManifest({restart=false,recoveryReadOnly=false}={}){
  const st=await load();
  // RC138: reading and merging a server snapshot is not legacy import.
  // Only an explicitly requested replacement may require historical adoption.
  let m=await manifest();checkRunScope();
  if(m.replaceLocal&&recoveryReadOnly)throw Error('RECOVERY_SERVER_ADOPTION_REQUIRED');
  if(m.replaceLocal){
   const role=window.MyfntPrimaryDevice?.status?.();
   if(role?.serverVerified!==true||role.isPrimary!==true)throw Object.assign(Error('الاستبدال التاريخي يتطلب الجهاز الرئيسي الموثق.'),{code:'LOCAL_ADOPTION_REQUIRED'});
   const guard=await local().localAdoptionGuard();
   if(guard.reasons?.activeQueue||guard.reasons?.localTombstones)throw Object.assign(Error('توجد عمليات محلية غير مؤكدة؛ الاستبدال غير مسموح.'),{code:'LOCAL_ADOPTION_REQUIRED',adoption:guard});
   if(!window.MyfntAdoption?.ensureReady)throw Object.assign(Error('قناة الاعتماد التاريخي غير متاحة.'),{code:'LOCAL_ADOPTION_REQUIRED'});
   await window.MyfntAdoption.ensureReady();checkRunScope();
   const verified=await local().localAdoptionGuard();
   if(!verified.safeToReplace)throw Object.assign(Error('لم يكتمل الاعتماد التاريخي.'),{code:'LOCAL_ADOPTION_REQUIRED',adoption:verified});
   m=await manifest();checkRunScope();
  }
  const tot=totalsFromPlans(m.plans);
  if(restart||st.bootstrapId!==m.bootstrapId||st.manifestRevision!==m.revision||(m.raw?.page_guard===1&&st.pageGuard!==1)){
   current={...fresh(),status:'running',phase:'manifest',bootstrapId:m.bootstrapId,manifestRevision:m.revision,pageGuard:m.raw?.page_guard===1?1:0,companyName:m.companyName,workingRange:m.workingRange,total:tot.total,configTotal:tot.config,workingTotal:tot.working,archiveTotal:tot.archive,startedAt:new Date().toISOString(),tables:{}};
   for(const p of m.plans)tableState(current,keyOf(p),p.total);
   current.replacePending=m.replaceLocal===true;
   await persistProgress(current);
  }else{
   current.total=tot.total;current.configTotal=tot.config;current.workingTotal=tot.working;current.archiveTotal=tot.archive;current.workingRange=m.workingRange;current.replacePending=m.replaceLocal===true;for(const p of m.plans)tableState(current,keyOf(p),p.total);recomputeProgress(current);await save();
  }
  return {meta:m,state:current};
 }
 // RC233 transport only: a verified v1 snapshot is transferred in bounded byte pages.
 // Pages are isolated from the app shell and domain stores. No cursor is advanced here.
 const PAGED_BYTES=262144,PAGED_MAX=16777216;
 const pagedError=(code,status=409)=>Object.assign(Error(code),{code,status});
 const pagedHash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const hashPattern=/^[a-f0-9]{64}$/;
 async function pagedRequest(path,check){check();const r=await api().request(path,{method:'GET',timeoutMs:18000});check();if(!r?.ok)throw Object.assign(pagedError(r?.code||'UNIFIED_PAGED_REQUEST_FAILED',Number(r?.status||0)),{retryAfterMs:Number(r?.retryAfterMs||0)});return r;}
 function validatePagedManifest(m,s,p){
  if(m?.unified_recovery!==2||m.company_id!==s.companyId||m.catalog_epoch!==p.catalog_epoch||m.policy_revision!==p.revision||!(/^[a-f0-9]{32}$/.test(m.snapshot_id||''))||!hashPattern.test(m.sha256||'')||m.page_bytes!==PAGED_BYTES||!Number.isSafeInteger(m.total_bytes)||m.total_bytes<1||m.total_bytes>PAGED_MAX||m.page_count!==Math.ceil(m.total_bytes/PAGED_BYTES)||!Array.isArray(m.page_hashes)||m.page_hashes.length!==m.page_count||!m.page_hashes.every(h=>typeof h==='string'&&hashPattern.test(h))||!Number.isSafeInteger(m.expires_at)||!(/^[1-9][0-9]{0,18}$/.test(m.core_cursor||''))||!(/^[0-9]{1,19}$/.test(m.catalog_cursor||''))||!(/^[0-9]{1,19}$/.test(m.company_revision||'')))throw pagedError('UNIFIED_PAGED_MANIFEST_INVALID');
 }
 async function downloadUnifiedPages(s,p,check,progress=async()=>{}){
  const base='/bootstrap/manifest?unified_recovery=2&catalog_epoch='+encodeURIComponent(p.catalog_epoch);
  let m;try{m=await pagedRequest(base,check);}catch(e){e.pagedManifestRequest=true;throw e;}validatePagedManifest(m,s,p);
  const snapshot=base+'&snapshot_id='+encodeURIComponent(m.snapshot_id);
  const name='myfnt-unified-stage-v2-'+await pagedHash(new TextEncoder().encode(s.companyId+':'+s.userId));check();
  // CacheStorage is staging only. If unavailable/quota exceeded, use run-local memory.
  // Never place a page in a service worker shell cache or an operational IDB store.
  let cache=null;try{cache=await globalThis.caches?.open(name);}catch{}check();
  const memory=new Map(),url=i=>location.origin+'/__myfnt_unified_stage__/'+i;
  const expected=i=>Math.min(PAGED_BYTES,m.total_bytes-i*PAGED_BYTES);
  const valid=async (bytes,i)=>bytes instanceof Uint8Array&&bytes.length===expected(i)&&await pagedHash(bytes)===m.page_hashes[i];
  async function cached(i){
   if(memory.has(i)){const b=memory.get(i);if(await valid(b,i))return b;memory.delete(i);}
   if(!cache)return null;
   try{const r=await cache.match(url(i));if(!r||r.headers.get('x-myfnt-snapshot')!==m.snapshot_id)return null;const b=new Uint8Array(await r.arrayBuffer());return await valid(b,i)?b:null;}catch{return null;}
  }
  async function storePage(i,b){check();if(cache)try{await cache.put(url(i),new Response(b,{headers:{'x-myfnt-snapshot':m.snapshot_id,'Content-Type':'application/octet-stream'}}));check();return;}catch(e){check();}memory.set(i,b);}
  async function fetchPage(i){
   const r=await pagedRequest(snapshot+'&page='+i,check);
   if(r.unified_recovery!==2||r.company_id!==s.companyId||r.snapshot_id!==m.snapshot_id||r.page_index!==i||r.sha256!==m.page_hashes[i]||typeof r.chunk!=='string'||r.chunk.length!==4*Math.ceil(expected(i)/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(r.chunk))throw pagedError('UNIFIED_PAGED_PAGE_INVALID');
   let b;try{const decoded=atob(r.chunk);b=new Uint8Array(decoded.length);for(let j=0;j<decoded.length;j++)b[j]=decoded.charCodeAt(j);}catch{throw pagedError('UNIFIED_PAGED_PAGE_INVALID');}
   if(!await valid(b,i))throw pagedError('UNIFIED_PAGED_PAGE_INVALID');check();await storePage(i,b);return b;
  }
  await progress(0,m.page_count);check();
  for(let i=0;i<m.page_count;i++){if(!await cached(i))await fetchPage(i);check();await progress(i+1,m.page_count);check();}
  // A separate final pass checks bytes read from staging, not merely saved counters.
  const raw=new Uint8Array(m.total_bytes);
  for(let i=0;i<m.page_count;i++){const b=await cached(i)||await fetchPage(i);check();raw.set(b,i*PAGED_BYTES);memory.delete(i);}
  if(await pagedHash(raw)!==m.sha256)throw pagedError('UNIFIED_PAGED_DIGEST_INVALID');check();
  let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{throw pagedError('UNIFIED_PAGED_PAYLOAD_INVALID');}
  if(data?.ok!==true||data.unified_recovery!==1||data.company_id!==s.companyId||data.catalog_epoch!==p.catalog_epoch||data.company_revision!==m.company_revision||data.core_cursor!==m.core_cursor||data.catalog?.next_cursor!==m.catalog_cursor||data.catalog?.policy_revision!==m.policy_revision)throw pagedError('UNIFIED_PAGED_PAYLOAD_INVALID');
  const ack=await pagedRequest(snapshot+'&confirm=1',check);
  if(ack.unified_recovery!==2||ack.company_id!==s.companyId||ack.snapshot_id!==m.snapshot_id||ack.confirmed!==true||ack.sha256!==m.sha256)throw pagedError('UNIFIED_PAGED_CONFIRM_INVALID');
  return {data,cleanup:async()=>{memory.clear();try{await globalThis.caches?.delete(name);}catch{}}};
 }
 async function readUnifiedSnapshot(s,p,check){
  // Old secure-context engines and explicitly older servers retain RC232 compatibility.
  if(!globalThis.crypto?.subtle){const data=await pagedRequest('/bootstrap/manifest?unified_recovery=1&catalog_epoch='+encodeURIComponent(p.catalog_epoch),check);return {data,cleanup:async()=>{}};}
  for(let attempt=0;attempt<2;attempt++)try{return await downloadUnifiedPages(s,p,check,async(pages,total)=>{await save({status:'running',phase:'unified-recovery',unifiedPages:{pages,total}});});}catch(e){
   if(e?.code===RECOVERY_FENCE&&e.pagedManifestRequest===true){const data=await pagedRequest('/bootstrap/manifest?unified_recovery=1&catalog_epoch='+encodeURIComponent(p.catalog_epoch),check);return {data,cleanup:async()=>{}};}
   if(e?.code!=='UNIFIED_PAGED_SNAPSHOT_CHANGED'||attempt!==0)throw e;
   check();
  }
 }
 async function runUnifiedRecovery(){
  const check=()=>{checkRunScope();if(controller?.signal.aborted)throw Object.assign(Error('تم إيقاف التهيئة'),{name:'AbortError'});};
  const s={...window.OzanScope?.read?.()};check();
  if(!s.serverVerified||!local()?.mixedSyncReady?.()||!local()?.ingestUnifiedRecovery)throw Object.assign(Error('UNIFIED_RECOVERY_CLIENT_UNAVAILABLE'),{code:'UNIFIED_RECOVERY_CLIENT_UNAVAILABLE'});
  await save({status:'running',phase:'unified-recovery',lastError:null,pausedReason:null});check();
  const features=window.MyfntBookingDetailsFeatures;
  if(!await features?.refresh?.())throw Object.assign(Error(features?.failure?.()?.code||'CATALOG_POLICY_UNAVAILABLE'),{code:features?.failure?.()?.code||'CATALOG_POLICY_UNAVAILABLE'});
  check();const p=features.snapshot();if(!(p?.enabled||p?.history_recovery===true)||!p.catalog_epoch)throw Object.assign(Error('CATALOG_POLICY_UNAVAILABLE'),{code:'CATALOG_POLICY_UNAVAILABLE'});
  const {data,cleanup}=await readUnifiedSnapshot(s,p,check);check();
  if(!data?.ok||data.unified_recovery!==1||data.company_id!==s.companyId)throw Object.assign(Error(data?.code||'UNIFIED_RECOVERY_CONTRACT_INVALID'),{code:data?.code||'UNIFIED_RECOVERY_CONTRACT_INVALID'});
  const next={...fresh(),unifiedRecovery:1,bootstrapId:'unified-'+s.companyId,manifestRevision:data.core_cursor,companyName:String(data.tables?.companies?.[0]?.name||''),configReady:true,workingReady:true,complete:true,status:'complete',phase:'complete',completedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),tables:{}};
  for(const t of [...CONFIG_TABLES,'sms_templates','sms_approvals','sms_messages',...WORKING_TABLES]){const n=data.counts?.[t];if(!Number.isSafeInteger(n)||n<0)throw Object.assign(Error('UNIFIED_RECOVERY_COUNTS_INVALID'),{code:'UNIFIED_RECOVERY_COUNTS_INVALID'});next.tables[(WORKING_TABLES.includes(t)?'working:':'config:')+t]={cursor:null,processed:n,total:n,done:true};}
  for(const t of ARCHIVE_TABLES)next.tables['archive:'+t]={cursor:null,processed:0,total:0,done:true};recomputeProgress(next);
  await local().ingestUnifiedRecovery(data,next,s,check);checkRunScope();current=next;
  // Cancellation after the transaction committed is not a failed transaction.
  try{await cleanup();}catch(e){console.warn('[MYFNT stage cleanup]',String(e?.code||e?.message||e));}
  return publishCommitted(next);
 }
 async function publishCommitted(next){
  checkRunScope();current=next;let projected=true;
  try{await window.MyfntCatalogSync?.restoreStatus?.();}catch(e){projected=false;console.warn('[MYFNT committed catalog status]',String(e?.code||e?.message||e));}
  checkRunScope();
  try{await window.MyfntHydration?.hydrate?.({reason:'initial-company-bootstrap'});}catch(e){projected=false;console.warn('[MYFNT committed hydration]',String(e?.code||e?.message||e));}
  checkRunScope();show(false);paint();const done=combined(next);
  document.dispatchEvent(new CustomEvent('myfnt:bootstrap-progress',{detail:done}));
  if(projected){document.dispatchEvent(new CustomEvent('myfnt:bootstrap-working-ready',{detail:done}));if(done.complete)document.dispatchEvent(new CustomEvent('myfnt:bootstrap-complete',{detail:done}));}
  return done;
 }
 async function durableCommit(){const s=capturedScope(),st=await local()?.readUnifiedRecoveryCheckpoint?.(s);checkRunScope();return st||null;}

 async function run({restart=false,archive=false,showOverlay=true,recoveryReadOnly=false}={}){
  if(running)return running;controller=new AbortController();runScope=sessionScope();
  running=(async()=>{try{
   if(showOverlay)show(true);const committed=await durableCommit();if(committed)return await publishCommitted(committed);const previous=await load();if(terminal(previous))throw Object.assign(Error('UNIFIED_RECOVERY_CHECKPOINT_REVIEW_REQUIRED'),{code:'UNIFIED_RECOVERY_CHECKPOINT_REVIEW_REQUIRED'});const retryBlocked=previous.phase==='reconciliation-required'||Boolean(previous.reconciliationIssue);let meta;try{({meta}=await prepareManifest({restart,recoveryReadOnly}));}catch(e){if(e?.code===RECOVERY_FENCE&&!recoveryReadOnly&&!previous.workingReady)return await runUnifiedRecovery();throw e;}checkRunScope();
   if(retryBlocked){const st=await load();await save({reconciliation:{...(st.reconciliation||{}),'local-newer':0,conflict:0,'identity-conflict':0},reconciliationIssue:null});}
   const configPlans=meta.plans.filter(p=>p.scope==='config');for(const plan of configPlans)await ingestPlan(meta,plan);
   await save({configReady:true,phase:'working',status:'running'});
   const workingPlans=meta.plans.filter(p=>p.scope==='working');for(const plan of workingPlans)await ingestPlan(meta,plan);
   if(meta.raw?.revision_guard===1){const finalMeta=await manifest();checkRunScope();verifyFinalRevision(meta,finalMeta);}
   catalogBootWaiting=true;await save({workingReady:true,phase:'working-ready',status:archive?'running':'ready'});
   await window.MyfntHydration?.hydrate?.({reason:'initial-company-bootstrap'});
   checkRunScope();
   // Join the single catalog lane; it performs reads only for this seed. Normal sync can join the flight.
   const catalogSeed=recoveryReadOnly?Promise.resolve():seedCatalog();
   document.dispatchEvent(new CustomEvent('myfnt:bootstrap-working-ready',{detail:combined(await load())}));
   // Keep the overlay bounded; remaining pages use the existing coordinator and never block core data.
   let seedTimer;try{await Promise.race([catalogSeed,new Promise(resolve=>{seedTimer=setTimeout(resolve,12000);})]);}finally{clearTimeout(seedTimer);catalogBootWaiting=false;}
   checkRunScope();show(false);
   if(archive){for(const plan of meta.plans.filter(p=>p.scope==='archive')){await ingestPlan(meta,plan);await sleep(25);}}
   if(archive&&meta.raw?.page_guard===1){const finalMeta=await manifest();checkRunScope();verifyFinalRevision(meta,finalMeta);}
   if(archive&&!recoveryReadOnly&&canFinalizeReplacement(await load())){
    const prune=await local().finalizeBootstrapReplacement({tables:REPLACE_MANAGED_TABLES,bootstrapId:meta.bootstrapId});
    const st=await load(),rec={...(st.reconciliation||{}),finalPruned:Number(prune?.deleted||0)};await save({replacePending:false,reconciliation:rec});
   }
   const state=await load();const noArchive=emptyArchiveCompletion(state);
   const done=await save(noArchive?{...noArchive,lastError:null}:{complete:archive,status:archive?'complete':'ready',phase:archive?'complete':'working-ready',completedAt:archive?new Date().toISOString():null,lastError:null});
   if(done.complete)document.dispatchEvent(new CustomEvent('myfnt:bootstrap-complete',{detail:combined(done)}));return combined(done);
  }catch(e){if(e?.code==='BOOTSTRAP_SCOPE_CHANGED')throw e;
   // A peer tab may have committed after this runner's initial read or after an error.
   const committed=await durableCommit();if(committed)return await publishCommitted(committed);
   if(e?.code==='UNIFIED_RECOVERY_ALREADY_COMMITTED'||e?.code==='UNIFIED_RECOVERY_CHECKPOINT_REVIEW_REQUIRED'){show(false);throw e;}
   try{
   if(['UNIFIED_RECOVERY_LOCAL_WORK_PENDING','UNIFIED_RECOVERY_EXISTING_HISTORY','UNIFIED_RECOVERY_IDENTITY_CONFLICT','CATALOG_EPOCH_MISMATCH'].includes(e?.code)){show(false);await save({status:'paused',phase:'reconciliation-required',pausedReason:'reconciliation',lastError:String(e.code),reconciliationIssue:{code:e.code,issues:[]}});document.dispatchEvent(new CustomEvent('myfnt:bootstrap-reconciliation-required',{detail:{code:e.code,issues:[]}}));throw e;}
   if(e?.code===REVISION_CHANGED||e?.code==='BOOTSTRAP_PAGE_INVALID'){await save({status:'paused',phase:'revision-changed',pausedReason:'revision-changed',workingReady:false,complete:false,lastError:e.message});show(false);throw e;}if(e?.name==='AbortError')return save({status:'paused',pausedReason:'user'});if(e?.code==='OFFLINE_PAUSE')return load();if(e?.code==='LOCAL_ADOPTION_REQUIRED'||String(e?.code||'').startsWith('ADOPTION_')){show(false);await save({status:'paused',phase:'adoption-required',pausedReason:'local-adoption',lastError:String(e?.message||e),adoptionGuard:e.adoption||null});document.dispatchEvent(new CustomEvent('myfnt:bootstrap-adoption-required',{detail:e.adoption||{}}));throw e;}if(e?.code==='BOOTSTRAP_RECONCILIATION_REQUIRED'){show(false);await save({status:'paused',phase:'reconciliation-required',pausedReason:'reconciliation',lastError:String(e?.message||e),reconciliationIssue:e.reconciliation||null});document.dispatchEvent(new CustomEvent('myfnt:bootstrap-reconciliation-required',{detail:e.reconciliation||{}}));throw e;}await save({status:'error',lastError:String(e?.message||e),pausedReason:null});show(false);throw e;
   }catch(writeError){if(writeError?.code==='UNIFIED_RECOVERY_ALREADY_COMMITTED'){const committed=await durableCommit();if(committed)return await publishCommitted(committed);}throw writeError;}
  }finally{catalogBootWaiting=false;running=null;controller=null;runScope='';paint();notifyPresentation();}})();notifyPresentation();return running;
 }
 async function resume(){const st=await load();if(st.workingReady){await window.MyfntAutoSync?.resume?.();return combined(st);}if(!syncEnabled())throw Error('لا يمكن الاستئناف قبل ربط Laravel/API حقيقي.');return run({restart:false,archive:false,showOverlay:true});}
 async function loadArchive(){if(!syncEnabled())throw Error('لا يمكن تحميل الأرشيف قبل ربط Laravel/API حقيقي.');return run({restart:false,archive:true,showOverlay:false});}
 async function pause(){const key=sessionScope();if(running){controller?.abort();try{await running;}catch{}if(key!==sessionScope())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});return load();}return save({status:'paused',pausedReason:'user'});}
 async function reset(){const key=sessionScope();if(running){controller?.abort();try{await running;}catch{}}if(key!==sessionScope())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});const st=await persistProgress(fresh());paint();notifyPresentation();return st;}

 function pct(n,d,done=false){if(!d)return done?100:0;return Math.max(0,Math.min(100,Math.round(n/d*100)));}
 function fmt(n){return Number(n||0).toLocaleString('en-US');}
 function labelTable(t){return ({companies:'بيانات الشركة',company_settings:'الإعدادات',booking_packages:'الباقات',booking_types:'أنواع الحجوزات',alert_rules:'قواعد التنبيه',calendar_blocks:'أيام التقويم',customers:'العملاء',bookings:'الحجوزات',payments:'السندات والدفعات',booking_audit:'سجل الحجوزات',payment_audit:'سجل السندات',products:'الأصناف',addons:'الإضافات',booking_items:'تفاصيل الحجوزات'})[t]||t;}
 function statusText(st){if(st.workingReady&&!catalogStatus().ready)return 'البيانات الأساسية جاهزة · الكتالوج قيد التهيئة';if(st.complete)return 'تم تجهيز بيانات الشركة لجميع السنوات';if(st.workingReady)return 'تم تنزيل بيانات الشركة لجميع السنوات';if(st.status==='paused'&&st.pausedReason==='offline')return 'متوقف مؤقتًا بسبب انقطاع الإنترنت · سيكمل من نفس الموضع';if(st.status==='paused'&&st.pausedReason==='local-adoption')return 'محمي: توجد بيانات محلية يجب اعتمادها على الخادم قبل الاستبدال';if(st.status==='paused'&&st.pausedReason==='reconciliation')return 'متوقف للحماية: توجد فروقات محلية/خادمية تحتاج مطابقة قبل الدمج';if(st.status==='paused')return 'تم إيقاف التنزيل مؤقتًا';if(st.status==='error')return st.lastError||'حدث خطأ في التهيئة';if(st.status==='retrying')return st.lastError||'إعادة محاولة الاتصال…';if(st.status==='running'&&st.phase==='unified-recovery'&&st.unifiedPages)return 'جارٍ تنزيل اللقطة الموحدة · '+fmt(st.unifiedPages.pages)+' / '+fmt(st.unifiedPages.total)+' صفحة';if(st.status==='running')return 'جارٍ تجهيز بيانات الشركة…';return syncEnabled()?'جاهز لتهيئة بيانات الشركة':'بانتظار ربط Laravel/API';}
 function ensureUI(){if(uiBound)return;uiBound=true;
  const body=document.querySelector('#syncWindow .window__body');if(body&&!document.getElementById('myfntBootstrapPanel')){const sec=document.createElement('section');sec.id='myfntBootstrapPanel';sec.className='myfnt-bootstrap-panel';sec.innerHTML='<div class="myfnt-bootstrap-head"><div><small>INITIAL COMPANY BOOTSTRAP</small><h3>تهيئة بيانات الشركة على هذا الجهاز</h3></div><i class="fa-solid fa-cloud-arrow-down"></i></div><div id="myfntBootstrapSummary"></div><div class="myfnt-bootstrap-actions"><button type="button" id="myfntBootstrapStart" class="primary-btn"><i class="fa-solid fa-cloud-arrow-down"></i> بدء / استئناف</button><button type="button" id="myfntBootstrapPause" class="secondary-btn"><i class="fa-solid fa-pause"></i> إيقاف مؤقت</button></div>';body.appendChild(sec);sec.querySelector('#myfntBootstrapStart').onclick=()=>resume().catch(e=>window.showToast?.(e.message,'warning'));sec.querySelector('#myfntBootstrapPause').onclick=()=>pause();}
  if(!document.getElementById('myfntBootstrapOverlay')){const d=document.createElement('div');d.id='myfntBootstrapOverlay';d.className='myfnt-bootstrap-overlay';d.hidden=true;d.innerHTML='<div class="myfnt-bootstrap-card" role="dialog" aria-modal="true" aria-labelledby="myfntBootstrapTitle"><div class="myfnt-bootstrap-icon"><i class="fa-solid fa-cloud-arrow-down"></i></div><h2 id="myfntBootstrapTitle">تجهيز بيانات الشركة</h2><p id="myfntBootstrapOverlayStatus">جارٍ التحضير…</p><div class="myfnt-bootstrap-big-progress"><i id="myfntBootstrapBar"></i></div><strong id="myfntBootstrapNumbers">0 / 0</strong><div id="myfntBootstrapStages" class="myfnt-bootstrap-stages"></div><p class="myfnt-bootstrap-note">يمكن المتابعة في الخلفية. تُحفظ دفعات البيانات الأساسية بعد اعتمادها، وتُعتمد لقطة الكتالوج كاملة بعد التحقق منها.</p><div class="myfnt-bootstrap-overlay-actions"><button type="button" id="myfntBootstrapHide" class="secondary-btn">متابعة في الخلفية</button><button type="button" id="myfntBootstrapOverlayPause" class="secondary-btn">إيقاف مؤقت</button></div></div>';document.body.appendChild(d);d.querySelector('#myfntBootstrapHide').onclick=()=>show(false);d.querySelector('#myfntBootstrapOverlayPause').onclick=()=>pause();}
  addEventListener('online',()=>{load().then(st=>{if(st.status==='paused'&&st.pausedReason==='offline'&&syncEnabled()&&freshLoginAllowed)run({restart:false,archive:false,showOverlay:false}).catch(()=>{});});});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')paint();});
 }
 function show(on=true){
  ensureUI();
  const d=document.getElementById('myfntBootstrapOverlay');
  if(!d)return;
  if(!on){d.hidden=true;paint();return;}
  // Restored sessions, refreshes, and server re-verification must never display this dialog.
  if(!freshLoginAllowed){d.hidden=true;return;}
  // Never cover a ready company merely to check its server revision.
  load().then(st=>{if(d.isConnected)d.hidden=Boolean(st.workingReady&&!catalogBootWaiting);paint();}).catch(()=>{d.hidden=true;});
 }
 async function paint(){ensureUI();const st=await load().catch(()=>fresh()),surface=document.getElementById('syncWindow'),advancedVisible=Boolean(surface&&!surface.hidden&&surface.closest('dialog')?.open),sum=advancedVisible?document.getElementById('myfntBootstrapSummary'):null;const cat=catalogStatus(),ct=catalogText(cat),cc=catalogCounts(cat);const cp=pct(st.configProcessed,st.configTotal,st.configReady),wp=pct(st.workingProcessed,st.workingTotal,st.workingReady),ap=pct(st.archiveProcessed,st.archiveTotal,st.complete),all=pct(st.processed,st.total,st.complete);const pageProgress=!st.workingReady&&st.phase==='unified-recovery'&&st.unifiedPages;const overall=pageProgress?pct(pageProgress.pages,pageProgress.total):all;
  if(sum)sum.innerHTML=`<div class="myfnt-bootstrap-state ${st.status}"><b>${esc(statusText(st))}</b><span>${esc(st.companyName||'مساحة الشركة')} · جميع السنوات</span></div><div class="myfnt-bootstrap-mini"><div><span>تهيئة الشركة والإعدادات</span><b>${fmt(st.configProcessed)} / ${fmt(st.configTotal)}</b><i><em style="width:${cp}%"></em></i></div><div><span>بيانات جميع السنوات</span><b>${fmt(st.workingProcessed)} / ${fmt(st.workingTotal)}</b><i><em style="width:${wp}%"></em></i></div><div><span>مرحلة الأرشيف الإضافية</span><b>${fmt(st.archiveProcessed)} / ${fmt(st.archiveTotal)}</b><i><em style="width:${ap}%"></em></i></div><div><span>${esc(ct)}</span><b>${cat.ready?'100%':'—'}</b><i><em style="width:${cat.ready?100:0}%"></em></i>${cc?`<small>${esc(cc)}</small>`:''}</div></div>${st.lastError?`<p class="myfnt-bootstrap-error">${esc(st.lastError)}</p>`:''}`;
  const overlay=document.getElementById('myfntBootstrapOverlay');if(st.workingReady&&!catalogBootWaiting&&overlay&&!overlay.hidden)overlay.hidden=true;
  const start=advancedVisible?document.getElementById('myfntBootstrapStart'):null,pauseBtn=advancedVisible?document.getElementById('myfntBootstrapPause'):null;if(start){start.disabled=!syncEnabled()||(st.workingReady&&cat.ready)||st.status==='running';start.innerHTML=syncEnabled()?(st.workingReady?(cat.ready?'<i class="fa-solid fa-circle-check"></i> الجهاز جاهز':'<i class="fa-solid fa-cloud-arrow-down"></i> استكمال الكتالوج'):'<i class="fa-solid fa-cloud-arrow-down"></i> '+(st.processed?'استئناف':'بدء التهيئة')):'<i class="fa-solid fa-link-slash"></i> API غير مربوط';}if(pauseBtn)pauseBtn.disabled=st.status!=='running'||catalogBootWaiting;const overlayPause=document.getElementById('myfntBootstrapOverlayPause');if(overlayPause)overlayPause.disabled=catalogBootWaiting||st.workingReady;
  const bar=document.getElementById('myfntBootstrapBar'),nums=document.getElementById('myfntBootstrapNumbers'),os=document.getElementById('myfntBootstrapOverlayStatus'),stages=document.getElementById('myfntBootstrapStages');if(bar)bar.style.width=overall+'%';if(nums)nums.textContent=pageProgress?`${fmt(pageProgress.pages)} / ${fmt(pageProgress.total)} · صفحات اللقطة ${overall}%`:`${fmt(st.processed)} / ${fmt(st.total)} · البيانات الأساسية ${overall}%`;if(os)os.textContent=statusText(st);if(stages){const cur=st.currentTable?labelTable(st.currentTable):'التحضير';stages.innerHTML=`<div class="${st.configReady?'done':'active'}"><i class="fa-solid ${st.configReady?'fa-circle-check':'fa-spinner fa-spin'}"></i><span>الإعدادات والتهيئة</span><b>${cp}%</b></div><div class="${st.workingReady?'done':st.configReady?'active':''}"><i class="fa-solid ${st.workingReady?'fa-circle-check':st.configReady?'fa-spinner fa-spin':'fa-circle'}"></i><span>بيانات جميع السنوات</span><b>${wp}%</b></div><div class="${st.complete?'done':st.workingReady?'active':''}"><i class="fa-solid ${st.complete?'fa-circle-check':st.workingReady?'fa-spinner fa-spin':'fa-circle'}"></i><span>مرحلة الأرشيف الإضافية${st.currentTable?' · '+esc(cur):''}</span><b>${ap}%</b></div><div class="${cat.ready?'done':st.workingReady?'active':''}"><i class="fa-solid ${cat.ready?'fa-circle-check':'fa-cloud-arrow-down'}"></i><span>${esc(ct)}${cc?' · '+esc(cc):''}</span><b>${cat.ready?'100%':'—'}</b></div>`;}
 }
 // Ready workspaces are refreshed by MyfntAutoSync's guarded delta cycle.
 // Initial bootstrap must run only when required; a changed server revision is
 // not permission to wipe cursors or replace locally edited bookings/payments.
 async function startAfterLogin({fresh=false}={}){
  if(fresh)freshLoginAllowed=true;
  else consumeFreshLogin();
  if(!freshLoginAllowed){show(false);return false;}
  if(!syncEnabled()||!workspace())return false;
  if(postLoginRunning)return true;
  postLoginRunning=true;
  try{
   const st=await load();
   if(st.workingReady){
    show(false);if(!catalogStatus().ready)void window.MyfntAutoSync?.resume?.();
    // The existing auto-sync coordinator handles fresh records in the background.
    // Do not call /bootstrap/manifest here and never restart the complete download.
    return true;
   }
   // Only an unprepared device may display the initial bootstrap dialog.
   // Network failure remains resumable; the screen must not stay blocked.
   if(!online()){show(false);return false;}
   try{
    await run({restart:false,archive:false,showOverlay:true});
   }catch(e){
    show(false);
    // Reconciliation/adoption guards are handled by run; preserve their states.
    console.warn('[MYFNT bootstrap] Initial load deferred',String(e?.code||e?.message||e));
    if(e?.code===RECOVERY_FENCE)window.showToast?.('التهيئة الموحدة غير جاهزة؛ لم تُحذف البيانات المحلية.','warning');else if(!['BOOTSTRAP_RECONCILIATION_REQUIRED','LOCAL_ADOPTION_REQUIRED'].includes(e?.code))window.showToast?.('تعذر استكمال التهيئة مؤقتًا؛ ستتم إعادة المحاولة','warning');
    return false;
   }
   show(false);
   return true;
  }finally{postLoginRunning=false;}
 }
 function contract(){return {manifest:'GET /api/v1/bootstrap/manifest',batch:'GET /api/v1/bootstrap/batch?bootstrap_id=&table=&scope=&cursor=&limit=',batchLimit:DEFAULT_LIMIT(),criticalScopes:['config','working'],catalogScope:'independent verified snapshot + delta; no core re-download',archiveScope:'legacy compatibility; current server includes all dates in working',resumeStorage:'IndexedDB/local_meta via setUiMeta',workingRange:yearRange(),queuePolicy:'server bootstrap and pull NEVER create sync_queue',reconciliation:['same','server-newer','local-newer','conflict','identity-conflict','deleted'],replacePolicy:'reconcile-first; working booking/payment audits are seeded; all booking dates in working'};}
 // RC98 FIX1: keep RC83+ fresh-login overlay policy, but seed missing audit history quietly
 // for existing ready devices when they receive the v4 contract. Do not reset local rows,
 // create payment records, or bypass adoption/reconciliation guards.
 let auditBackfillStarted=false;
 async function backfillAuditHistoryForReadyDevice(){
  if(auditBackfillStarted||!syncEnabled()||!workspace()||!online())return false;
  const prior=await local()?.getUiMeta?.('initial-company-bootstrap-v3');
  if(!prior||prior.workspace!==workspace()||!prior.workingReady)return false;
  const now=await load();
  if(now.workingReady||running)return false;
  auditBackfillStarted=true;
  try{await run({restart:false,archive:false,showOverlay:false});return true;}
  catch(e){console.warn('[MYFNT bootstrap] Audit backfill deferred',String(e?.code||e?.message||e));return false;}
 }
 window.MyfntBootstrap=Object.freeze({load,status,presentation,summary:()=>current?{catalog:catalogStatus(),fullyReady:!!current.workingReady&&catalogStatus().ready===true,workingReady:!!current.workingReady,configReady:!!current.configReady,phase:current.phase,status:current.status,processed:current.processed,total:current.total,pausedReason:current.pausedReason,table:current.currentTable||null,blockingIssues:(current.reconciliationIssue?.issues||[]).slice(0,10).map(x=>({table:x.table,classification:x.classification,local_version:x.local_version,server_version:x.server_version,active_commands:x.active_commands,fields:x.fields||[],local_revision_status:x.local_revision_status||null,local_origin:x.local_origin||null}))}:null,start:run,resume,loadArchive,pause,reset,show,startAfterLogin,contract,enabled:syncEnabled,testHooks:Object.freeze({recomputeProgress,hasBlockingReconciliation,canFinalizeReplacement,emptyArchiveCompletion})});
 document.addEventListener('myfnt:catalog-bootstrap-progress',()=>{void paint();});
 document.addEventListener('myfnt:health-advanced-opened',()=>{void paint();});
 document.addEventListener('ozan:auth-changed',()=>{if(workspace()&&consumeFreshLogin())startAfterLogin({fresh:true}).catch(()=>{});else {show(false);backfillAuditHistoryForReadyDevice().catch(()=>{});}});
 document.addEventListener('myfnt:server-reverified',()=>{show(false);backfillAuditHistoryForReadyDevice().catch(()=>{});});
 document.addEventListener('DOMContentLoaded',()=>{ensureUI();show(false);if(workspace()&&consumeFreshLogin())startAfterLogin({fresh:true}).catch(()=>{});else {paint();backfillAuditHistoryForReadyDevice().catch(()=>{});}},{once:true});
})();
