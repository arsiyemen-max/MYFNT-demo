/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: محول Push/Pull وطابور المزامنة وإعادة المحاولة.
 * الدوال الأساسية الموجودة: `sendBatch`، `assertIdentity`، `settleResult`، `flush`، `runOne`.
 * نقطة التكامل: `MyfntSync`، `MyfntSyncMockLab`.
 * آلية العمل والأداء: يجب الحفاظ على op_id وbase_version ومنع تكرار العمليات؛ الخادم الفعلي منفصل.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* MYFNT sync adapter v2.14.0
 * Queue state machine is local and durable. Transport is replaceable.
 * Mock transport is intentionally NOT allowed to drain production-intent queue rows.
 */
'use strict';
(()=>{
 // OBS01: opt-in, bounded, memory-only timings; never collect payloads or IDs.
 const obs=(()=>{
  let active=false, generation=0, samples=[], dropped=0, owner='', requests=[];
  const scope=()=>{const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);};
  const reset=()=>{generation++;samples=[];requests=[];dropped=0;};
  const verify=()=>{const now=scope();if(now!==owner){reset();active=false;owner=now;}return active;};
  function begin(label){try{if(!verify())return null;const g=generation,t=performance.now();return outcome=>{try{if(!verify()||g!==generation)return;const ms=Math.max(0,performance.now()-t);if(samples.length===2000){samples.shift();dropped++;}samples.push({stage:label,ms:Math.round(ms*100)/100,outcome});}catch{}};}catch{return null;}}
  function measure(label,work){const end=begin(label);if(!end)return work();try{const v=work();if(v&&typeof v.then==='function')return v.then(x=>{end('resolved');return x;},e=>{end('rejected');throw e;});end('resolved');return v;}catch(e){end('rejected');throw e;}}
  function requestBegin(route,method){if(!verify())return null;const g=generation,t=performance.now();return (res)=>{try{if(!verify()||g!==generation)return;const ms=Math.round((performance.now()-t)*100)/100;const h=res?.headers;const raw=h?.get("Server-Timing")||"";const metric=k=>{const m=raw.match(new RegExp("(?:^|,\\s*)"+k+";dur=([0-9.]+)(?:,|$)"));const n=m?Number(m[1]):NaN;return Number.isFinite(n)?n:null;};const count=raw.match(/(?:^|,\s*)mfqueries;desc="(\d+)"/);const id=h?.get("X-Myfnt-Profile-Id")||"";if(requests.length===500)requests.shift();requests.push({route,method,status:res?.status??0,httpMs:ms,serverMs:metric("mfserver"),sqlMs:metric("mfsql"),lockQueryMs:metric("mflock"),sqlCount:count?Number(count[1]):null,atomicMs:metric("mfatomic"),atomicBodyMs:metric("mfatomicbody"),commitTailMs:metric("mfcommittail"),atomicAttempts:(()=>{const m=raw.match(/(?:^|,\s*)mfatomicattempts;desc="(\d+)"/);return m?Number(m[1]):null;})(),atomicOk:(()=>{const m=raw.match(/(?:^|,\s*)mfatomicok;desc="([01])"/);return m?m[1]==="1":null;})(),profileId:/^[a-f0-9]{16}$/.test(id)?id:null});}catch{}};}
  function report(){verify();const groups={};for(const x of samples)(groups[x.stage]??=[]).push(x);const summary=Object.fromEntries(Object.entries(groups).map(([k,v])=>{const a=v.map(x=>x.ms).sort((a,b)=>a-b);return [k,{count:a.length,totalMs:Math.round(a.reduce((s,x)=>s+x,0)*100)/100,p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1),rejected:v.filter(x=>x.outcome==='rejected').length}];}));return {schema:'myfnt-sync-observability-01',active,dropped,summary,requests:requests.map(x=>({...x})),samples:samples.map(x=>({...x})),note:'Nested timings overlap; resolved does not mean business success. HTTP includes network and server.'};}
  return Object.freeze({measure,requestBegin,start(){reset();owner=scope();active=true;return {active};},stop(){verify();active=false;generation++;return report();},report,download(){const data=report();const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MYFNT-sync-observability.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);return data;}});
 })();
 window.MyfntSyncObs=obs;
 const timed=(label,work)=>obs.measure(label,work);
 const local=()=>window.MyfntLocal;
 const api=()=>window.OzanApi;
 const cfg=()=>api()?.config||{};
 const isMock=()=>String(cfg().mode||'').toLowerCase()==='mock';
 const enabled=()=>Boolean(local()&&api()&&!isMock());
 const trace=[];
 const numberAssignments=[];
 // One request per operation type at a time, shared by manual and background sync.
 // Push retries retain their original durable op_id; do not claim another batch concurrently.
 let pushFlight=null,pullFlight=null,cycleFlight=null;
 let lastDeferredRecoveryAt=0;

 const coalesce=(work,clear)=>{
  const task=Promise.resolve().then(work);
  task.then(()=>clear(task),()=>clear(task));
  return task;
 };
 const traceRequest=(method,path,status,started,error)=>{
  trace.unshift({time:new Date().toISOString(),method,path,status:String(status||'unknown'),duration_ms:Math.max(0,Math.round(performance.now()-started)),error_code:String(error?.code||'').slice(0,48)});
  if(trace.length>80)trace.length=80;
  document.dispatchEvent(new Event('myfnt:sync-diagnostics-updated'));
 };
 const cleanMeta=value=>{
  if(!value||typeof value!=='object')return null;
  const out={};for(const key of ['status','ok','serverTime','requestId','version'])if(Object.hasOwn(value,key))out[key]=value[key];return out;
 };
 async function sendBatch(commands){
  if(!enabled())throw Object.assign(Error(isMock()?'النقل الحالي تجريبي؛ تم منع تفريغ طابور المزامنة بنجاح وهمي.':'موصل المزامنة غير جاهز.'),{code:'TRANSPORT_DISABLED',retryable:false});
  // نتحقق من العقد المحلي قبل الإرسال؛ لا يحق لدفعة تالفة أو لشركة أخرى دخول الشبكة.
  const items=window.MyfntSyncGuard.prepare(commands,{companyId:cfg().companyId||null,strict:true});
  const started=performance.now();let response;
  try{response=await timed('http.push',()=>api().request('/sync/push',{method:'POST',body:{commands:items}}));traceRequest('POST','/sync/push',response?.status||(response?.ok?'ok':'error'),started);}
  catch(err){traceRequest('POST','/sync/push','network_error',started,err);throw err;}
  if(!response?.ok){const status=Number(response?.status||0);throw Object.assign(Error(response?.message||`فشل Batch Sync (${status||'network'})`),{
   code:String(response?.code||'API_ERROR'),status,retryable:status===0||status===401||status===408||status===429||status>=500,retryAfterMs:Number(response?.retryAfterMs)||null,response});}
  const results=Array.isArray(response.results)?response.results:Array.isArray(response.items)?response.items:[];
  window.MyfntSyncGuard.validateAcknowledgements(items,results);
  return {...response,results};
 }
 function assertIdentity(command,result){
  const returnedId=String(result?.entity_id||result?.canonical_id||result?.server_entity_id||'');
  if(!returnedId)throw Object.assign(Error(`الخادم لم يؤكد UUID للكيان ${command.entity_type}.`),{code:'IDENTITY_ACK_MISSING',status:409,conflict:true,retryable:false,response:result});
  if(returnedId.toLowerCase()!==String(command.entity_id||'').toLowerCase())throw Object.assign(Error(`الخادم أعاد UUID مختلفًا للكيان ${command.entity_type}.`),{code:'IDENTITY_MISMATCH',status:409,conflict:true,retryable:false,response:result});
 }
 async function settleResult(command,result,committed=null){
  const status=String(result?.status||'').toLowerCase(); // never default a malformed ACK to success
  const conflict=status==='conflict'||Number(result?.http_status||result?.status_code)===409;
  if(!conflict&&['synced','ok','accepted','created','updated','deleted','success'].includes(status)){
   assertIdentity(command,result);const version=Number(result?.server_version??result?.version);
   if(!Number.isSafeInteger(version)||version<1){
     const err=Object.assign(Error('الخادم لم يؤكد رقم إصدار صالحًا؛ العملية محفوظة لإعادة التحقق.'),{code:'MISSING_SERVER_VERSION',retryable:true});
     await local().failCommand(command.id,err,{attempt:command.attempts,workspace:command.workspace,conflict:false,retryable:true,httpStatus:502});
     return {id:command.id,status:'failed',code:err.code};
   }
   if(command.local_ack&&String(result?.op_id||result?.id||'')!==String(command.op_id||command.id))throw Object.assign(Error('إقرار محلي غير مطابق للعملية'),{code:'ACK_NUMBER_REVIEW_REQUIRED',retryable:false});
   const done=committed||await local().finishCommand(command.id,{entityType:command.entity_type,attempt:command.attempts,workspace:command.workspace,serverVersion:version,response:cleanMeta(result),sideChanges:Array.isArray(result?.side_changes)?result.side_changes:[],businessNumberAdjustment:result?.business_number_adjustment||null,businessNumberAdjustments:Array.isArray(result?.business_number_adjustments)?result.business_number_adjustments:[]});
   if(done?.ignored)return {id:command.id,status:'stale_ack_ignored'};
   if(command.entity_type==='bookings'&&done?.legacy_id){const b=window.MyfntRepositories?.bookings?.get?.(done.legacy_id);if(b){b.syncStatus='synced';if(version!=null)b.serverVersion=Number(version)||0;}}
   if(done?.businessNumberAdjusted){
    for(const a of done.businessNumberAdjustments||[result.business_number_adjustment].filter(Boolean)){
     numberAssignments.unshift({time:new Date().toISOString(),entity_type:command.entity_type,entity_id:command.entity_id,field:String(a.field||''),old_number:String(a.previous||''),assigned_number:String(a.assigned||'')});
     document.dispatchEvent(new CustomEvent('myfnt:business-number-assigned',{detail:{entityType:command.entity_type,entityId:command.entity_id,legacyId:done?.legacy_id||null,field:a.field,number:a.assigned}}));
    }
    if(numberAssignments.length>30)numberAssignments.length=30;
   }
   document.dispatchEvent(new CustomEvent('myfnt:sync-command-synced',{detail:{id:command.id,entityType:command.entity_type,entityId:command.entity_id,legacyId:done?.legacy_id||null}}));
   return {id:command.id,status:'synced',numberAdjusted:done?.businessNumberAdjusted===true};
  }
  // Preserve the server's dependency error. Hiding CUSTOMER_NOT_FOUND inside
  // API_ITEM_ERROR prevents safe automatic retry after its parent is acknowledged.
  const serverCode=String(result?.code||'').slice(0,80);
  const serverMessage=String(result?.message||result?.error||serverCode||'تعذر تطبيق تغيير على الخادم');
  const error=Object.assign(Error(serverMessage),{
   code:serverCode||(conflict?'CONFLICT':'API_ITEM_ERROR'),dependency:result?.dependency||null,status:conflict?409:Number(result?.http_status||result?.status_code||422),conflict,
   retryable:conflict?false:result?.retryable!==false,retryAfterMs:Number(result?.retry_after_ms||0)||null,response:result
  });
  const remote=result?.entity??result?.payload??result?.remote_payload??null;
  const names={event_date:'تاريخ المناسبة',agreed_total_minor:'الإجمالي',amount_minor:'المبلغ',paid_minor:'المدفوع',customer_id:'العميل',package_id:'الباقة',status:'الحالة',currency:'العملة',name:'الاسم',booking_no:'رقم الحجز'};
  const diffFields=Array.isArray(result?.diff_fields)&&result.diff_fields.length?
   result.diff_fields.slice(0,16).map(k=>names[k]||String(k).slice(0,50)):
   conflict&&remote&&typeof remote==='object'?
    Object.keys(names).filter(k=>Object.hasOwn(command.payload||{},k)&&Object.hasOwn(remote,k)&&JSON.stringify(command.payload[k])!==JSON.stringify(remote[k])).map(k=>names[k]):[];
  const remoteVersion=result?.server_version??result?.version??null;
  const failed=await local().failCommand(command.id,error,{attempt:command.attempts,workspace:command.workspace,conflict,retryable:error.retryable,retryAfterMs:error.retryAfterMs,httpStatus:error.status,serverVersion:remoteVersion,remotePayload:remote,diffFields});
  if(failed?.ignored)return {id:command.id,status:'stale_failure_ignored'};
  if(command.entity_type==='bookings'){const legacy=failed?.legacy_id;const b=legacy?window.MyfntRepositories?.bookings?.get?.(legacy):null;if(b){b.syncStatus=conflict?'conflict':'failed';try{saveBookings?.();}catch{}}}
  const reason=window.MyfntSyncFailure?.describe?.({code:error.code,entity_type:command.entity_type,dependency:error.dependency,http_status:error.status,retryable:error.retryable,last_error:error.message,diffFields})||{code:error.code,title:error.message,solution:'راجع السجل'};
  document.dispatchEvent(new CustomEvent(conflict?'myfnt:sync-conflict':'myfnt:sync-command-failed',{detail:{id:command.id,entityType:command.entity_type,entityId:command.entity_id,error:reason.title,reason,code:error.code,dependency:error.dependency||null,count:1}}));
  return {id:command.id,status:conflict?'conflict':'failed',error:reason.title,code:error.code,reason};
 }
 // RC128: check uncertain operations with the server, not a browser-computed PHP hash.
 const receiptProofs=new WeakMap(),catalogReviewProofs=new WeakMap();
 const receiptScope=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.userId&&s?.sessionId&&s?.serverVerified?JSON.stringify([s.companyId,s.userId,s.sessionId]):null;};
 const receiptSignature=c=>JSON.stringify([c.op_id||c.id,c.entity_id,c.entity_type,c.operation,c.base_version,c.payload,c.workspace,c.company_id]);
 function verifiedRecoveryProof(proof,command){const entry=proof&&receiptProofs.get(proof);return Boolean(entry&&entry.scope===receiptScope()&&entry.signature===receiptSignature(command)&&entry.proof===JSON.stringify(proof));}
 const catalogRecoveryCodes=new Set(['CATALOG_REFERENCE_INACTIVE','CATALOG_REFERENCE_NOT_FOUND','CATALOG_REFERENCE_INVALID','CATALOG_SNAPSHOT_CHANGED','CATALOG_RECOVERY_REVIEW_CHANGED']);
 function isCatalogRecoveryGroup(rows){
  if(!Array.isArray(rows)||rows.length<3||rows.length>105||!rows[0].transaction_id||!rows.some(c=>c.entity_type==='bookings'&&c.base_version===0)||!rows.some(c=>c.entity_type==='booking_items'))return false;
  const declared=rows[0].group_types;
  if(!Array.isArray(declared)||declared.length!==rows.length||JSON.stringify([...declared].sort())!==JSON.stringify(rows.map(c=>c.entity_type).sort())||new Set(rows.map(c=>c.id)).size!==rows.length||new Set(rows.map(c=>c.op_id)).size!==rows.length)return false;
  return rows.every(c=>c.transaction_id===rows[0].transaction_id&&c.company_id===rows[0].company_id&&c.workspace===rows[0].workspace&&JSON.stringify(c.group_types)===JSON.stringify(declared)&&c.creation_details_contract===1&&c.detail_edit_contract==null&&c.status==='failed'&&c.retryable===false&&Number(c.attempts)>=1&&catalogRecoveryCodes.has(c.last_error_code)&&!c.local_ack&&!c.lease_until);
 }
 const stableReview=v=>Array.isArray(v)?v.map(stableReview):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stableReview(v[k])])):v;
 const groupReviewSignature=rows=>JSON.stringify(rows.map(c=>JSON.stringify(stableReview(c))).sort());
 const prepareCatalogRecovery=rows=>window.MyfntSyncGuard.prepareCreationDetails(rows,{companyId:rows[0].company_id,pricing:window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite)});
 async function reviewMixedCatalog(tid){
  const owner=receiptScope();if(!owner||navigator.onLine===false)throw Error('يلزم اتصال وجلسة موثقة.');
  const rows=(await local().queue()).filter(c=>c.transaction_id===tid);
  if(!isCatalogRecoveryGroup(rows))throw Error('CATALOG_RECOVERY_GROUP_INVALID');
  const signature=groupReviewSignature(rows),commands=prepareCatalogRecovery(rows);
  const r=await api().request('/sync/v2/transactions/'+encodeURIComponent(tid)+'/review-catalog',{method:'POST',body:{commands}});
  if(owner!==receiptScope())throw Error('SYNC_WORKSPACE_CHANGED');
  if(!r?.ok||r.transaction_id!==tid||r.company_id!==rows[0].company_id||!['reviewable','matched','blocked','abandoned','mismatch'].includes(r.state))throw Error(r?.code||'CATALOG_RECOVERY_REVIEW_FAILED');
  if(r.state==='reviewable'||r.state==='blocked'){
   const items=new Map(commands.filter(c=>c.entity_type==='booking_items').map(c=>[c.op_id,c]));
   if(!Array.isArray(r.references)||r.references.length!==items.size||new Set(r.references.map(x=>x.op_id)).size!==items.size||r.references.some(x=>{const c=items.get(x.op_id),kind=c?.payload?.item_type;return !c||x.item_id!==c.entity_id||x.table!==(kind==='product'?'products':'addons')||x.id!==c.payload[kind+'_id']||!['active','historical_review','blocked'].includes(x.state);})||r.state==='reviewable'&&(!/^[a-f0-9]{64}$/.test(r.approval||'')||r.references.some(x=>x.state==='blocked')))throw Error('CATALOG_RECOVERY_REVIEW_INVALID');
  }
  catalogReviewProofs.set(r,{owner,tid,signature,body:JSON.stringify(r)});return r;
 }
 function verifiedCatalogReview(tid,rows,proof){const p=proof&&catalogReviewProofs.get(proof);return Boolean(p&&p.owner===receiptScope()&&p.tid===tid&&p.signature===groupReviewSignature(rows)&&p.body===JSON.stringify(proof)&&isCatalogRecoveryGroup(rows)&&['matched','reviewable'].includes(proof.state));}
 async function requeueMixedCatalog(tid,proof){if(!proof||!catalogReviewProofs.has(proof))throw Error('CATALOG_RECOVERY_REVIEW_REQUIRED');return local().requeueReviewedMixedCatalog(tid,proof);}
 async function matchReceipts(commands){
  const captured=receiptScope();if(!captured)throw Error('RECEIPT_SCOPE_REQUIRED');
  const signatures=new Map(commands.map(c=>[String(c.op_id||c.id),receiptSignature(c)]));
  const items=window.MyfntSyncGuard.prepare(commands,{companyId:cfg().companyId||null,strict:true});
  const response=await timed('http.receipt_match',()=>api().request('/sync/operations/match-receipts',{method:'POST',body:{commands:items}}));
  if(!response?.ok)throw Object.assign(Error(response?.message||'تعذر التحقق من الإقرارات'),{code:response?.code||'RECEIPT_CHECK_FAILED',status:Number(response?.status||0),retryable:true,retryAfterMs:response?.retryAfterMs});
  if(captured!==receiptScope())throw Error('RECEIPT_SCOPE_CHANGED');
  const rows=response.results;if(!Array.isArray(rows)||rows.length!==items.length)throw Error('نتيجة مطابقة الإقرارات غير مكتملة');
  const map=new Map();for(const x of rows){const cmd=items.find(q=>q.op_id===x.op_id);
   if(!cmd||map.has(x.op_id)||x.entity_id!==cmd.entity_id||!['matched','mismatch','unconfirmed'].includes(x.state))throw Error('نتيجة مطابقة غير صالحة');
   if(x.state==='matched'){if(x.receipt?.status!=='synced')throw Error('الإقرار غير معتمد');window.MyfntSyncGuard.validateAcknowledgements([cmd],[x.receipt]);}map.set(x.op_id,x);
  }for(const [id,proof] of map)if(proof.state==='matched')receiptProofs.set(proof,{scope:captured,signature:signatures.get(id),proof:JSON.stringify(proof)});return map;
 }
 const uncertainReceipt=c=>c.last_status==='failed'&&['REQUEST_TIMEOUT','NETWORK_ERROR','OFFLINE','MISSING_ACK','ACK_LOCAL_COMMIT_FAILED','ACK_NUMBER_OCCUPIED','RECEIPT_CHECK_FAILED'].includes(c.last_error_code)||c.recovered_expired_lease===true;
 async function flush({limit=50,preferConfig=false}={}){
  if(pushFlight)return pushFlight;
  pushFlight=coalesce(()=>timed('push.total',()=>flushOnce({limit,preferConfig})),task=>{if(pushFlight===task)pushFlight=null;});
  return pushFlight;
 }
 async function flushAtomicBooking(){
  const before=receiptScope();if(!before)throw Error('RECEIPT_SCOPE_REQUIRED');
  const members=await timed('local.claim_atomic',()=>local().claimAtomicBooking());if(!members.length)return null;
  const scope=receiptScope;const assertScope=()=>{if(before!==scope())throw Error('SYNC_WORKSPACE_CHANGED');};
  const signature=()=>JSON.stringify(members);const original=signature();
  const assertGroup=()=>{assertScope();if(signature()!==original)throw Error('V2_GROUP_CONTENT_CHANGED');};
  try{
   assertGroup();
   const edit=members.some(c=>c.detail_edit_contract!=null),mixed=members.some(c=>c.creation_details_contract!=null||c.detail_edit_contract!=null||c.entity_type==='booking_items');
   if(mixed&&!local().mixedSyncReady?.())throw Object.assign(Error('V2_MIXED_SYNC_NOT_READY'),{code:'V2_MIXED_SYNC_NOT_READY',retryable:true,retryAfterMs:60000});
   if(edit&&members.some(c=>c.detail_edit_contract!==1||c.creation_details_contract!=null))throw Error('V2_DETAIL_EDIT_NOT_READY');
   const commands=edit?window.MyfntSyncGuard.prepareDetailEdit(members,{companyId:members[0].company_id}):mixed?window.MyfntSyncGuard.prepareCreationDetails(members,{companyId:members[0].company_id,pricing:window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite)}):window.MyfntSyncGuard.prepare(members,{companyId:members[0].company_id,strict:true});
   const tid=members[0].transaction_id;
   let response=null;
   // Recover a committed group before attempting a write again. The server checks
   // the complete immutable command hash, including all financial amounts.
   if(members.some(c=>Number(c.attempts)>1)){
    const check=await timed('http.atomic_receipt_match',()=>api().request('/sync/v2/transactions/'+encodeURIComponent(tid)+'/match-receipt',{method:'POST',body:{commands}}));
    assertGroup();
    if(check?.ok&&check.state==='abandoned')throw Object.assign(Error('أُغلقت المعاملة القديمة؛ راجع قرار المعالجة المحلي.'),{code:members.some(c=>c.entity_type==='bookings')?'PACKAGE_DATE_OCCUPIED':'INVALID_BOOKING_BALANCE',status:409,retryable:false});
    if(!check?.ok||!['matched','unconfirmed','mismatch'].includes(check.state))throw Object.assign(Error('تعذر التحقق من إقرار المعاملة؛ البيانات محفوظة.'),{code:check?.code||'V2_RECEIPT_CHECK_FAILED',status:Number(check?.status||0),retryable:true,retryAfterMs:Number(check?.retryAfterMs)||0});
    if(check.state==='mismatch')throw Object.assign(Error('المعاملة المعتمدة تختلف عن الطلب المحلي؛ يلزم مراجعة.'),{code:'V2_TRANSACTION_REUSED',retryable:false});
    if(check.state==='matched')response={ok:true,result:check.result};
   }
   if(!response&&mixed&&!(edit?local().detailEditReady?.():local().creationDetailsReady?.()))throw Object.assign(Error('صلاحية التسعير غير متاحة؛ المعاملة المحلية محفوظة.'),{code:edit?'V2_DETAIL_EDIT_NOT_READY':'V2_CREATION_DETAILS_NOT_READY',retryable:true,retryAfterMs:60000});
   const approval=members[0].catalog_recovery_approval??null;
   if(members.some(c=>(c.catalog_recovery_approval??null)!==approval)||approval!==null&&(!mixed||edit||!/^[a-f0-9]{64}$/.test(approval)))throw Object.assign(Error('CATALOG_RECOVERY_APPROVAL_INVALID'),{code:'CATALOG_RECOVERY_APPROVAL_INVALID',retryable:false});
   if(!response)response=await timed('http.atomic_push',()=>api().request('/sync/v2/bookings',{method:'POST',body:{transaction_id:tid,commands,...(approval?{catalog_recovery_approval:approval}:{})}}));
   assertGroup();
   if(!response?.ok){const status=Number(response?.status||0);throw Object.assign(Error(response?.failure?.message||response?.code||'تعذر اعتماد المعاملة؛ جميع البيانات المحلية محفوظة.'),{code:response?.code==='V2_TRANSACTION_ABANDONED'?(members.some(c=>c.entity_type==='bookings')?'PACKAGE_DATE_OCCUPIED':'INVALID_BOOKING_BALANCE'):response?.failure?.code||response?.code||'V2_REQUEST_FAILED',status,failingOpId:response?.failure?.op_id||null,catalogReference:response?.failure?.catalog_reference||null,retryable:status===0||status===401||status===408||status===429||status>=500||['V2_DETAIL_EDIT_NOT_READY','V2_CREATION_DETAILS_NOT_READY','CATALOG_FEATURE_DISABLED'].includes(response?.failure?.code||response?.code),retryAfterMs:Math.max(Number(response?.retryAfterMs)||0,['V2_DETAIL_EDIT_NOT_READY','V2_CREATION_DETAILS_NOT_READY','CATALOG_FEATURE_DISABLED'].includes(response?.failure?.code||response?.code)?60000:0)});}
   const count=await timed('local.ack_atomic',()=>local().finishAtomicBooking(members,response.result,assertGroup));
   const results=members.map(c=>({id:c.id,status:'synced'}));document.dispatchEvent(new CustomEvent('myfnt:sync-batch-settled',{detail:{synced:count,failed:0,conflict:0,processed:count}}));return {processed:count,results};
  }catch(e){if(before===scope()&&signature()===original)await local().failAtomicBooking(members,e);return {processed:members.length,terminalRejection:e.retryable===false,transportBlocked:e.retryable!==false&&!['V2_DETAIL_EDIT_NOT_READY','V2_CREATION_DETAILS_NOT_READY','V2_MIXED_SYNC_NOT_READY','CATALOG_FEATURE_DISABLED','CATALOG_MEDIA_NOT_READY'].includes(e.code),httpStatus:Number(e.status||0)||null,retryAfterMs:Number(e.retryAfterMs||0),results:members.map(c=>({id:c.id,status:'failed',code:e.code||'V2_GROUP_RETRY',retryable:e.retryable!==false,http_status:Number(e.status||0)||null}))};}
 }
 async function flushOnce({limit=50,preferConfig=false}={}){
  if(!enabled())return {processed:0,disabled:true,reason:isMock()?'mock_transport':'transport_unavailable'};
  const wait=Number(api()?.syncRetryAfterMs?.()||0);
  if(wait>0)throw Object.assign(Error('المزامنة تنتظر انتهاء مهلة الخادم.'),{status:429,code:'SYNC_RATE_LIMITED',retryAfterMs:wait,retryable:true});
  if(navigator.onLine===false)throw Object.assign(Error('لا يوجد اتصال؛ العمليات محفوظة محليًا.'),{status:0,code:'OFFLINE',retryable:true});
  const batchScope=receiptScope();
  let commands=preferConfig?await timed('local.claim_config',()=>(local().claimBatch?.({limit:Math.min(5,limit),configOnly:true})||Promise.resolve([]))):[];
  if(!commands?.length){const group=await flushAtomicBooking();if(group)return group;commands=await timed('local.claim_batch',()=>(local().claimBatch?.({limit})||Promise.resolve([])));}
  if(!commands?.length)return {processed:0,empty:true};
  // Replay locally persisted, validated ACKs without sending another payment.
  let wire=commands.filter(c=>!c.local_ack);const preflight=new Map(),checkErrors=new Map();
  const uncertain=wire.filter(uncertainReceipt);
  if(uncertain.length){try{const found=await matchReceipts(uncertain);for(const c of uncertain){const id=String(c.op_id||c.id),x=found.get(id);if(x.state==='matched')preflight.set(id,x.receipt);else if(x.state==='mismatch')preflight.set(id,{op_id:id,entity_id:c.entity_id,status:'conflict',code:'OP_ID_REUSED',http_status:409,retryable:false});}}
   catch(error){for(const c of uncertain)checkErrors.set(String(c.op_id||c.id),error);}
   wire=wire.filter(c=>!preflight.has(String(c.op_id||c.id))&&!checkErrors.has(String(c.op_id||c.id)));
  }
  let response={results:[]},networkError=null;
  if(wire.length){try{response=await sendBatch(wire);}catch(error){networkError=error;}}
  const byId=new Map((response.results||[]).map(r=>[String(r?.op_id||r?.id||''),r]));for(const [id,ack] of preflight)byId.set(id,ack);const results=[];
  const deferred=[];
  const successAck=r=>r&&['synced','ok','accepted','created','updated','deleted','success'].includes(String(r.status||'').toLowerCase())&&Number(r.http_status||r.status_code)!==409&&Number.isSafeInteger(Number(r.server_version??r.version))&&Number(r.server_version??r.version)>0;
  const saveFailure=async(command,error,ack)=>{
   const confirmed=successAck(ack)&&String(ack.op_id||ack.id||'')===String(command.op_id||command.id)&&String(ack.entity_id||ack.canonical_id||ack.server_entity_id||'').toLowerCase()===String(command.entity_id).toLowerCase();
   const code=typeof error?.code==='string'&&error.code?error.code:error?.name==='ConstraintError'?'ACK_NUMBER_OCCUPIED':'ACK_LOCAL_COMMIT_FAILED';
   const safe=Object.assign(Error(error?.message||'تعذر تثبيت الإقرار'),{code});
   try{await local().failCommand(command.id,safe,{attempt:command.attempts,workspace:command.workspace,retryable:confirmed?code!=='ACK_NUMBER_REVIEW_REQUIRED':error?.retryable!==false,conflict:!confirmed&&error?.conflict===true,httpStatus:confirmed?null:error?.status,retryAfterMs:confirmed?5000:error?.retryAfterMs,localAck:confirmed?ack:null});}
   catch(storageError){console.warn('[MYFNT ACK recovery lease retained]',storageError?.name||'ERROR');}
   results.push({id:command.id,status:'failed',code});
  };
  const settle=async(command,result)=>{try{results.push(await timed('local.ack_one',()=>settleResult(command,result)));}catch(error){if(error?.code==='ACK_NUMBER_OCCUPIED'){deferred.push({command,result,error});return;}await saveFailure(command,error,result);}};
  // Batch only adjacent eligible successful ACKs. Fall back to the original
  // per-command path if the transaction aborts; never retry network writes here.
  const batchCandidate=(command,result)=>Boolean(batchScope&&batchScope===receiptScope()&&command.workspace===JSON.parse(batchScope).slice(0,2).join(':')&&command.company_id===JSON.parse(batchScope)[0]&&local().finishCommandBatch&&['customers','bookings','payments','booking_audit','payment_audit'].includes(command.entity_type)&&!command.transaction_id&&!command.local_ack&&successAck(result)&&String(result.op_id||result.id||'')===String(command.op_id||command.id)&&String(result.entity_id||result.canonical_id||result.server_entity_id||'').toLowerCase()===String(command.entity_id).toLowerCase()&&!result.business_number_adjustment&&!result.business_number_adjustments?.length&&!result.side_changes?.length);
  const resultFor=c=>c.local_ack||byId.get(String(c.op_id||c.id));
  for(let i=0;i<commands.length;){
   const run=[],keys=new Set();let j=i;
   while(j<commands.length&&run.length<50){const c=commands[j],r=resultFor(c);if(!batchCandidate(c,r)||keys.has(c.entity_key))break;keys.add(c.entity_key);run.push({command:c,result:r,options:{entityType:c.entity_type,attempt:c.attempts,workspace:c.workspace,serverVersion:Number(r.server_version??r.version),response:cleanMeta(r)}});j++;}
   if(run.length>=2){let committed=null;try{committed=await timed('local.ack_batch',()=>local().finishCommandBatch(run,()=>batchScope===receiptScope()));}catch(error){if(batchScope!==receiptScope()||error?.code==='ACK_BATCH_CHANGED')throw Object.assign(Error('SYNC_WORKSPACE_CHANGED'),{code:'SYNC_WORKSPACE_CHANGED'});}
    if(committed){if(batchScope!==receiptScope())throw Object.assign(Error('SYNC_WORKSPACE_CHANGED'),{code:'SYNC_WORKSPACE_CHANGED'});for(let k=0;k<run.length;k++){const x=run[k];results.push(await settleResult(x.command,x.result,committed[k]));}i=j;continue;}
   }
   const command=commands[i++],key=String(command.op_id||command.id),result=resultFor(command);
   if(!result&&checkErrors.has(key)){const e=checkErrors.get(key);await saveFailure(command,Object.assign(Error(e.message),{code:'RECEIPT_CHECK_FAILED',status:e.status,retryable:true,retryAfterMs:e.retryAfterMs}),null);continue;}
   if(!result&&networkError){await saveFailure(command,networkError,null);continue;}
   await settle(command,result||{code:'MISSING_ACK',status:'failed',message:'الخادم لم يُرجع نتيجة لهذه العملية.',retryable:true,http_status:502,entity_id:command.entity_id});
  }
  // A chain A->B->C can be resolved from its free end in the same batch.
  // If nothing changes, retain all blocked ACKs durably for subsequent cycles.
  let waiting=deferred.splice(0);
  while(waiting.length){for(const item of waiting)await settle(item.command,item.result);const next=deferred.splice(0);if(next.length>=waiting.length){for(const item of next)await saveFailure(item.command,item.error,item.result);break;}waiting=next;}
  if(results.some(r=>r.numberAdjusted))document.dispatchEvent(new CustomEvent('myfnt:remote-applied',{detail:{source:'number-ack'}}));
  const grouped={synced:0,failed:0,conflict:0};for(const result of results){if(Object.hasOwn(grouped,result.status))grouped[result.status]++;}
  document.dispatchEvent(new CustomEvent('myfnt:sync-batch-settled',{detail:{...grouped,processed:commands.length,requestId:response.request_id||null}}));
  if(networkError)throw networkError;
  return {processed:commands.length,results,requestId:response.request_id||null};
 }
 async function runOne(){const batch=await flush({limit:1});return {processed:Number(batch.processed||0)>0,...batch,last:batch.results?.[0]||null};}

 // A tiny existence probe. No remote payload is transferred when nothing changed.
 let headFlight=null;
 async function head(){
  if(headFlight)return headFlight;
  headFlight=coalesce(async()=>{
   if(!enabled())return {hasChanges:false,disabled:true};
   const owner=()=>{const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);};
   const before=owner(),cursor=await local().pullCursor();
   if(owner()!==before)return {hasChanges:false,scopeChanged:true};
   // A missing cursor must initiate a full delta pull to establish the baseline.
   if(cursor===null||cursor===undefined||cursor==='')return {hasChanges:true,initial:true};
   const params=new URLSearchParams({cursor:String(cursor),adaptive:'1'});
   let catalog=null;try{catalog=await window.MyfntCatalogSync?.probeParams?.();}catch{}
   if(owner()!==before)return {hasChanges:false,scopeChanged:true};
   if(catalog){params.set('catalog_cursor',catalog.catalog_cursor);params.set('catalog_epoch',catalog.catalog_epoch);}
   const started=performance.now();let response;
   try{response=await timed('http.head',()=>api().request('/sync/head?'+params.toString(),{method:'GET'}));
    traceRequest('GET','/sync/head',response?.status||(response?.ok?'ok':'error'),started);}
   catch(err){traceRequest('GET','/sync/head','network_error',started,err);throw err;}
   if(!response?.ok){const status=Number(response?.status||0);throw Object.assign(Error('تعذر فحص التغييرات'),{code:response?.code||(status?'HTTP_'+status:'NETWORK_ERROR'),status,retryAfterMs:Number(response?.retryAfterMs)||0});}
   if(owner()!==before)return {hasChanges:false,scopeChanged:true};
   window.MyfntAdaptivePolicy?.apply?.(response.adaptive_policy);
   const coreChanged=response.has_changes===true,catalogChanged=!!catalog&&response.catalog_has_changes===true;
   return {hasChanges:coreChanged||catalogChanged,coreChanged,catalogChanged};
  },task=>{if(headFlight===task)headFlight=null;});
  return headFlight;
 }
 async function pull({limit=100}={}){
  if(pullFlight)return pullFlight;
  pullFlight=coalesce(()=>timed('pull.total',()=>pullOnce({limit})),task=>{if(pullFlight===task)pullFlight=null;});
  return pullFlight;
 }
 // RC235: presentation only. Group a proven atomic creation and its first receipt.
 function combineCreationActivity(events){
  const groups=new Map(), merged=new Map(), skipped=new Set();
  for(const e of events){if(!e.transactionId)continue;const g=groups.get(e.transactionId)||[];g.push(e);groups.set(e.transactionId,g);}
  const recipients=e=>Array.isArray(e.recipientUserIds)?JSON.stringify([...new Set(e.recipientUserIds.map(String))].sort()):null;
  for(const g of groups.values()){
   const bs=g.filter(e=>e.entityType==='bookings'),ps=g.filter(e=>e.entityType==='payments');if(bs.length!==1||ps.length!==1)continue;
   const b=bs[0],p=ps[0];
   if(!['create','insert'].includes(b.operation)||!['create','insert'].includes(p.operation)||b.cancelled||p.cancelled||!b.canonicalBookingId||b.canonicalBookingId!==p.canonicalBookingId||!b.actorSessionId||b.actorSessionId!==p.actorSessionId||b.actorId!==p.actorId||b.companyId!==p.companyId||b.sessionId!==p.sessionId||recipients(b)!==recipients(p)||p.direction!=='in'||p.paymentTag!=='booking_payment'||!Number.isSafeInteger(p.amountMinor)||p.amountMinor<=0||!p.currency||b.currency!==p.currency)continue;
   const last=BigInt(b.sequence)>BigInt(p.sequence)?b:p,first=last===b?p:b;
   skipped.add(first);merged.set(last,{...b,eventId:last.eventId,sequence:last.sequence,type:'booking.creation-with-payment',initialPayment:{amountMinor:p.amountMinor,currency:p.currency},customerName:b.customerName||p.customerName});
  }
  return events.filter(e=>!skipped.has(e)).map(e=>merged.get(e)||e);
 }
 // Compatible with RC111–117 server snapshots; never fall back to the account name.
 function legacySessionName(name,sessionId){const parts=String(name||'').split(' · ');return sessionId&&parts.length===2&&parts[1].trim()?parts[1].trim():'جلسة غير معروفة';}
 async function pullOnce({limit=100}={}){
  if(!enabled())return {pulled:0,disabled:true,reason:isMock()?'mock_transport':'transport_unavailable'};
  const cursor=await local().pullCursor();const params=new URLSearchParams();
  const company=String(window.OzanScope?.read?.()?.companyId||'');
  const session=String(window.OzanScope?.read?.()?.sessionId||'');
  const activityKey=`myfnt.remote-activity.initialized.v1.${encodeURIComponent(company)}.${encodeURIComponent(session)}`;
  let initialized=false;try{initialized=localStorage.getItem(activityKey)==='yes';}catch{}if(cursor)params.set('cursor',cursor);params.set('limit',String(Math.max(1,Math.min(200,Number(limit)||100))));if(local().mixedSyncReady?.())params.set('creation_details','1');
  const started=performance.now(),wallStart=Date.now(),triggerSource=window.MyfntAutoSync?.activeReason?.()||'other';let response;
  try{response=await timed('http.pull',()=>api().request('/sync/v2/pull?'+params.toString(),{method:'GET'}));traceRequest('GET','/sync/v2/pull',response?.status||(response?.ok?'ok':'error'),started);}
  catch(err){traceRequest('GET','/sync/v2/pull','network_error',started,err);throw err;}
  const wallEnd=Date.now(),serverStamp=Number(response?.server_now_ms),rtt=wallEnd-wallStart,clock=Number.isSafeInteger(serverStamp)&&serverStamp>0&&rtt>=0&&rtt<=10000?{offset:serverStamp-(wallStart+wallEnd)/2,uncertainty:rtt/2}:null;
  if(!response?.ok){const status=Number(response?.status||0);throw Object.assign(Error(response?.message||`فشل سحب التغييرات (${status||'network'})`),{code:response?.code||(status?'HTTP_'+status:'NETWORK_ERROR'),status,retryable:status===0||status===408||status===429||status>=500,retryAfterMs:Number(response?.retryAfterMs)||0,response});}
  if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))throw Error('SYNC_WORKSPACE_CHANGED');
  if(!Array.isArray(response.groups)||response.company_id!==company)throw Error('V2_INVALID_PULL_GROUPS');
  // Validate the entire page before any cursor or record is committed.
  let last=BigInt(cursor||0);const seen=new Set();
  for(const group of response.groups){
   if(!Array.isArray(group.changes)||!group.changes.length||group.transaction_id&&seen.has(group.transaction_id))throw Error('V2_INVALID_PULL_GROUP');
   if(group.transaction_id)seen.add(group.transaction_id);
   if(group.changes.some(c=>c.entity_type==='booking_items')){if(!local().mixedSyncReady?.()||group.mixed_creation!==true)throw Error('V2_MIXED_SYNC_NOT_READY');window.MyfntCatalogTransportFactory.validateMixedGroup(group.changes,company,window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite));}
   for(const c of group.changes){if(c.company_id!==company||(c.transaction_id??null)!==(group.transaction_id??null)||!/^\d+$/.test(String(c.sequence))||BigInt(c.sequence)<=last)throw Error('V2_INVALID_PULL_SEQUENCE');last=BigInt(c.sequence);}
  }
  if(!/^\d+$/.test(String(response.next_cursor))||BigInt(response.next_cursor)!==last)throw Error('V2_INVALID_PULL_CURSOR');
  const applied=await timed('local.apply_pull',()=>local().applyV2PullGroups(response.groups,{expectedCompany:company,expectedSession:session}));const changes=applied.changes;
  delete applied.changes;const nextCursor=applied.cursor??cursor;
  // Continue after isolated collisions and retry older deferred events when their
  // number/dependency is resolved; no page reload or manual Sync button needed.
  // RC90 FAST: deferred collision rechecks query all conflicts and queue rows.
  // Do not repeat that expensive historical audit after every empty Pull page.
  const recoveryDue=Date.now()-lastDeferredRecoveryAt>60000;
  const needRecovery=recoveryDue||Number(applied?.conflicts||0)>0;
  const recovery=needRecovery?(await local().recoverDeferredPull?.({limit:12})||{recovered:0,waiting:0}):{recovered:0,waiting:0,skipped:true};
  if(needRecovery)lastDeferredRecoveryAt=Date.now();
  // No replay of historical events on first activation; the persisted Pull cursor is
  // the boundary. Local writes/conflicts do not produce remote activity.
  const accepted=new Set((applied.appliedChanges||[]).map(c=>String(c.sequence)));
  const shouldNotify=initialized && cursor!==null;
  // Future Laravel contract: domain changes carry actor_id/actor_name. The client derives
  // recipient inbox activity locally; generated notifications themselves are not pushed back.
  const detailGroups=new Set(changes.filter(c=>c.entity_type==='booking_items'&&accepted.has(String(c.sequence))&&c.transaction_id).map(c=>c.transaction_id));
  const activityEvents=[];
  for(const change of changes){try{if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))break;if(!shouldNotify||!accepted.has(String(change.sequence)))continue;const type=String(change?.entity_type||change?.table||''),op=String(change?.operation||'update'),payload=change?.payload||change?.entity||{},actorId=String(change?.actor_id||payload.actor_id||payload.created_by_id||payload.updated_by_id||''),actorSessionId=String(change?.actor_session_id||payload.actor_session_id||''),actorName=String(change?.actor_name||''),actorSessionName=String(change?.actor_session_name||'').trim()||legacySessionName(actorName,actorSessionId);if(!['bookings','payments'].includes(type)||!actorId||op==='derived_financial')continue;
  if(actorSessionId&&session&&actorSessionId===session)continue;const entityId=String(change?.entity_id||change?.id||payload.id||''),bookingId=type==='bookings'?String(payload.legacy_id||payload.id||entityId):String(payload.booking_legacy_id||payload.bookingId||payload.booking_id||'');const created=['create','insert'].includes(op),cancelled=change.deleted||['delete','archive','reverse'].includes(op)||['cancelled','archived','voided','reversed'].includes(String(payload.status||''));const title=type==='bookings'?(created?`أنشأ ${actorSessionName} حجزًا جديدًا`:cancelled?`ألغى أو أرشف ${actorSessionName} حجزًا`:`عدّل ${actorSessionName} حجزًا`):(created?`سجّل ${actorSessionName} حركة مالية`:cancelled?`ألغى ${actorSessionName} حركة مالية`:`عدّل ${actorSessionName} حركة مالية`);activityEvents.push({sequence:String(change.sequence),timing:type==='bookings'&&Number.isSafeInteger(response.journal_times_ms?.[String(change.sequence)])&&clock?{journalAtMs:response.journal_times_ms[String(change.sequence)],offsetMs:clock.offset,uncertaintyMs:clock.uncertainty,source:triggerSource,appliedAtMs:Date.now()}:null,transactionId:change.transaction_id||null,canonicalBookingId:type==='bookings'?entityId:String(payload.booking_id||''),paymentTag:payload.tag_code,eventId:change?.event_id||change?.sequence||change?.seq||`${type}:${entityId}:${change?.server_version||change?.version||''}`,type:type==='bookings'?'booking.activity':'payment.activity',entityType:type,entityId,bookingId,bookingNo:String(payload.booking_no||payload.booking_no_snapshot||payload.booking_number||""),actorId,actorSessionId,actorName,actorSessionName,operation:op,title,text:String(change?.activity_text||payload.activity_text||''),customerName:String(payload.customer_name_snapshot||''),eventDate:String(payload.event_date||''),amountMinor:payload.amount_minor,currency:payload.currency,direction:payload.direction,cancelled,detailsChanged:type==='bookings'&&detailGroups.has(change.transaction_id),companyId:company,sessionId:session,target:type==='bookings'?{kind:'booking',id:bookingId||entityId,bookingId:bookingId||entityId}:{kind:'payment',id:String(payload.legacy_id||entityId),bookingId},version:change?.server_version||change?.version||'',recipientUserIds:Array.isArray(change?.recipient_user_ids)?change.recipient_user_ids:null});}catch(err){console.warn('[remote activity hook]',err);}}
  for(const detail of combineCreationActivity(activityEvents)){if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))break;document.dispatchEvent(new CustomEvent('myfnt:remote-activity',{detail}));}
  try{if(!initialized)localStorage.setItem(activityKey,'yes');}catch{}
  // Expose raw events and actual writes separately. Zero-change polls are not
  // user-visible "received N changes" and must not repaint the calendar.
  if(changes.length||Number(recovery.recovered||0))
   document.dispatchEvent(new CustomEvent('myfnt:sync-pulled',{detail:{received:changes.length,appliedCount:Number(applied?.applied||0),ignoredCount:Number(applied?.ignored||0),conflictCount:Number(applied?.conflicts||0),...applied}}));
  return {pulled:changes.length,appliedCount:Number(applied?.applied||0),ignoredCount:Number(applied?.ignored||0),conflictCount:Number(applied?.conflicts||0),hasMore:response?.has_more===true||response?.hasMore===true,...applied,recovery};
 }
 async function syncCycle({pushLimit=50,pullLimit=250}={}){
  if(cycleFlight)return cycleFlight;
  cycleFlight=coalesce(()=>timed('cycle.total',()=>syncCycleOnce({pushLimit,pullLimit})),task=>{if(cycleFlight===task)cycleFlight=null;});
  return cycleFlight;
 }
 // CORE03-C: after a terminal rejection, allow one fresh selector pass.
 // Never bypass durable dependency checks, retry backoff, or scope boundaries.
 async function flushWithIndependentProgress(limit){
  const captured=receiptScope(), started=Date.now();
  let aggregate=await flush({limit,preferConfig:true}), last=aggregate;
  const isolated=r=>r?.terminalRejection||r?.results?.some(x=>x.status==='failed'&&x.retryable===true);
  if(!captured||!(isolated(last)||last?.results?.some(x=>x.status==='synced')))return aggregate;
  // Bounded drain: each pass reclaims from durable selectors; never bypass a parent, lease or guard.
  for(let pass=1;pass<5;pass++){
   if(last?.transportBlocked||!last?.processed||captured!==receiptScope()||Date.now()-started>15000)break;
   // Continue after a local rejection, or genuine subsequent progress. A zero-progress pass terminates.
   if(!isolated(last)&&!last?.results?.some(x=>x.status==='synced'))break;
   last=await flush({limit});
   aggregate={...aggregate,...last,empty:!aggregate.processed&&!last?.processed,terminalRejection:Boolean(aggregate.terminalRejection||last?.terminalRejection),processed:Number(aggregate.processed||0)+Number(last?.processed||0),results:[...(aggregate.results||[]),...(last?.results||[])]};
  }
  return aggregate;
 }
 async function syncCycleOnce({pushLimit=50,pullLimit=250}={}){
  if(!enabled())return {disabled:true,reason:isMock()?'mock_transport':'transport_unavailable'};
  const owner=receiptScope();
  const weak=['weak','unverified'].includes(window.MyfntConnectivity?.status?.()?.state);
  const push=await flushWithIndependentProgress(weak?Math.min(5,pushLimit):pushLimit);
  if(!owner||owner!==receiptScope())throw Object.assign(Error('SYNC_WORKSPACE_CHANGED'),{code:'SYNC_WORKSPACE_CHANGED'});
  if(push.transportBlocked)throw Object.assign(Error('تعذر إكمال إرسال المعاملة؛ محفوظة محليًا.'),{code:push.results?.[0]?.code||'V2_GROUP_RETRY',status:push.httpStatus||0,retryAfterMs:push.retryAfterMs||0});
  // Pull after push so server versions acknowledged by successful local commands are current.
  // If push stopped on a conflict, pull is still safe: applyRemoteChanges will stage collisions, not overwrite them.
  let pages=0,total=0,hasMore=false,last=null;
  do{last=await pull({limit:weak?Math.min(30,pullLimit):pullLimit});pages++;total+=Number(last?.pulled||0);
    hasMore=Boolean(last?.hasMore);if(last?.disabled||!last?.pulled)break;
  }while(hasMore&&pages<2&&document.visibilityState==='visible');
  if(owner!==receiptScope())throw Object.assign(Error('SYNC_WORKSPACE_CHANGED'),{code:'SYNC_WORKSPACE_CHANGED'});
  const catalog=await timed('catalog.cycle',()=>window.MyfntCatalogSync?.cycle?.());
  return {push,pull:{...last,pulled:total,pages,hasMore},...(catalog?{catalog}:{})};
 }
 const safeLogs=()=>trace.map(x=>({...x}));
 const diagnostics=async()=>{
  const items=await local()?.queue?.({includeTerminal:false})||[];
  const counts={pending:0,sending:0,failed:0,conflict:0,review_held:0,other:0};
  let catalog=null;try{if(local()?.catalogAudit){const {counts,cursor,reviewPresent,epochPresent,issues}=await local().catalogAudit({metadataOnly:true});catalog={counts,cursor,reviewPresent,epochPresent,issues,bootstrap:window.MyfntCatalogSync?.status?.()||null,media:window.MyfntMedia?.catalogMediaStatus?.()||null,scope:'current_company_local',metadataOnly:true};}}catch(e){catalog={error:String(e?.code||e?.name||'CATALOG_METADATA_UNAVAILABLE')};}
  const byTable=window.MyfntSyncFailure?.summary?.(items)||{};
  for(const item of items){const key=String(item.status||'other');counts[Object.hasOwn(counts,key)?key:'other']++;}
  return {captured_at:new Date().toISOString(),transport:{enabled:enabled(),mode:String(cfg().mode||'unconfigured')},queue_counts:counts,by_table:byTable,catalog,
   queue:items.slice(0,150).map(item=>({op_id:String(item.op_id||item.id||''),entity_type:String(item.entity_type||''),status:String(item.status||''),attempts:Number(item.attempts||0),created_at:item.created_at||null,next_attempt_at:item.next_attempt_at||null,last_status:item.last_status||null,server_version:item.server_version??null,reason:window.MyfntSyncFailure?.describe?.(item)||null})),
   cursor:await local()?.pullCursor?.()||null,requests:safeLogs(),number_assignments:numberAssignments.map(x=>({...x}))};
 };
 window.MyfntSync=Object.freeze({enabled,isMock,diagnostics,matchReceipts,verifiedRecoveryProof,isCatalogRecoveryGroup,reviewMixedCatalog,verifiedCatalogReview,requeueMixedCatalog,requestRecovery:()=>{lastDeferredRecoveryAt=0;},runOne,flush,head,pull,syncCycle,refresh:syncCycle,contract:()=>({push:'POST /api/v1/sync/v2/bookings',legacyPush:'POST /api/v1/sync/push',pull:'GET /api/v1/sync/v2/pull?cursor=&limit=',groupMax:5,pullBatchMax:200,idempotency:'transaction_id + op_id',optimisticLock:'base_version',identity:'client UUID is canonical'}),status:()=>({enabled:enabled(),mode:cfg().mode||'unknown',baseUrl:cfg().baseUrl||null})});
})();

/* Fix52: Isolated contract simulator. NEVER accesses MyfntLocal, production API or sync_queue.
 * In-memory only. No mock acknowledgement can settle durable production operations.
 */
;(()=>{
 'use strict';
 const copy=x=>JSON.parse(JSON.stringify(x));
 const hash=x=>JSON.stringify(x);
 const makeError=(status,code)=>({ok:false,status,code});
 function create({companyId='mock-company',latencyMs=0}={}){
  const entities=new Map(),receipts=new Map(),changes=[];
  let sequence=0,offline=false,dropNext=false,forcedStatus=0;
  const wait=()=>latencyMs>0?new Promise(r=>setTimeout(r,Math.min(2000,latencyMs))):Promise.resolve();
  const key=(type,id)=>type+':'+id;
  const ack=(c,status,version)=>({op_id:c.op_id,entity_id:c.entity_id,status,server_version:version});
  async function push(commands,{tenant=companyId}={}){
   await wait();if(offline)throw Object.assign(Error('mock offline'),{status:0});
   if(forcedStatus){const status=forcedStatus;forcedStatus=0;return makeError(status,'INJECTED_FAILURE');}
   if(tenant!==companyId)return makeError(403,'TENANT_FORBIDDEN');
   if(!Array.isArray(commands)||!commands.length||commands.length>100)return makeError(422,'INVALID_BATCH');
   const results=[];
   for(const raw of commands){
    const c=copy(raw),op=String(c.op_id||''),id=String(c.entity_id||''),type=String(c.entity_type||'');
    if(!op||!id||!type||!c.payload||typeof c.payload!=='object'||Array.isArray(c.payload)){
     results.push({op_id:op,status:'failed',http_status:422,code:'INVALID_COMMAND'});continue;
    }
    const signature=hash({type,id,operation:c.operation,base_version:c.base_version,payload:c.payload});
    if(receipts.has(op)){
     const old=receipts.get(op);
     results.push(old.signature===signature?copy(old.result):{...ack(c,'conflict',0),http_status:409,code:'OP_REUSE_MISMATCH'});continue;
    }
    if(c.payload.company_id&&c.payload.company_id!==companyId){results.push({...ack(c,'failed',0),http_status:403,code:'TENANT_FORBIDDEN'});continue;}
    if(type==='payments'&&c.operation==='delete'){results.push({...ack(c,'failed',0),http_status:422,code:'FINANCIAL_DELETE_DENIED'});continue;}
    const previous=entities.get(key(type,id)),current=previous?.version||0,base=Number(c.base_version);
    if(!Number.isSafeInteger(base)||base<0){results.push({...ack(c,'failed',current),http_status:422,code:'INVALID_VERSION'});continue;}
    if(base!==current){results.push({...ack(c,'conflict',current),http_status:409,code:'VERSION_CONFLICT'});continue;}
    const version=current+1,deleted=['delete','archive','reverse'].includes(c.operation);
    const row={version,payload:copy(c.payload),deleted};entities.set(key(type,id),row);
    const result=ack(c,'synced',version);receipts.set(op,{signature,result:copy(result)});
    changes.push({sequence:++sequence,entity_type:type,entity_id:id,operation:deleted?'delete':current?'update':'create',server_version:version,payload:deleted?null:copy(c.payload),deleted});
    results.push(result);
   }
   if(dropNext){dropNext=false;throw Object.assign(Error('mock response lost after commit'),{status:0,code:'RESPONSE_LOST'});}
   return {ok:true,status:200,results,request_id:'mock-'+sequence};
  }
  async function pull({cursor=0,limit=100,tenant=companyId}={}){
   await wait();if(offline)throw Object.assign(Error('mock offline'),{status:0});
   if(tenant!==companyId)return makeError(403,'TENANT_FORBIDDEN');
   const n=Number(cursor),size=Number(limit);
   if(!Number.isSafeInteger(n)||n<0||n>sequence||!Number.isSafeInteger(size)||size<1||size>500)return makeError(422,'INVALID_CURSOR');
   const page=changes.filter(c=>c.sequence>n).slice(0,size);
   return {ok:true,status:200,changes:copy(page),next_cursor:String(page.length?page[page.length-1].sequence:n),has_more:changes.some(c=>c.sequence>(page.length?page[page.length-1].sequence:n))};
  }
  return Object.freeze({push,pull,setOffline:v=>{offline=!!v;},dropResponseAfterCommit:()=>{dropNext=true;},failNext:status=>{forcedStatus=Number(status)||500;},state:()=>({entityCount:entities.size,acceptedOperations:receipts.size,changeCount:sequence,companyId})});
 }
 async function selfTest(){
  const lab=create({companyId:'TEST_ONLY'}),checks=[];
  const assert=(ok,name)=>{checks.push({name,passed:!!ok});};
  let i=0;const cmd=(entity,version)=>({op_id:'sim-'+(++i),entity_type:'customers',entity_id:entity,operation:'upsert',base_version:version,payload:{id:entity,company_id:'TEST_ONLY',name:'TEST'}});
  const a=cmd('c1',0),first=await lab.push([a]);assert(first.results?.[0]?.server_version===1,'إنشاء تجريبي');
  const again=await lab.push([a]);assert(again.results?.[0]?.server_version===1&&lab.state().changeCount===1,'منع تكرار op_id');
  assert((await lab.push([cmd('c1',0)])).results?.[0]?.http_status===409,'كشف تعارض الإصدار');
  assert((await lab.pull({cursor:0,limit:1})).changes?.length===1,'Pull تفاضلي');
  assert((await lab.pull({cursor:1})).changes?.length===0,'عدم نقل تغييرات غير موجودة');
  assert((await lab.pull({tenant:'OTHER'})).status===403,'عزل الشركات');
  lab.dropResponseAfterCommit();const b=cmd('c2',0);try{await lab.push([b]);}catch(e){assert(e.code==='RESPONSE_LOST','محاكاة ضياع الاستجابة');}
  assert((await lab.push([b])).results?.[0]?.server_version===1&&lab.state().changeCount===2,'إعادة المحاولة بلا تكرار');
  lab.setOffline(true);try{await lab.pull();}catch(e){assert(e.status===0,'انقطاع الاتصال');}
  lab.setOffline(false);lab.failNext(429);assert((await lab.push([cmd('c3',0)])).status===429,'محاكاة 429');
  assert((await lab.pull({cursor:999})).status===422,'مؤشر Pull غير صالح');
  return {passed:checks.filter(x=>x.passed).length,total:checks.length,checks,scope:'IN_MEMORY_ONLY',production_queue_touched:false};
 }
 window.MyfntSyncMockLab=Object.freeze({create,selfTest});
})();
