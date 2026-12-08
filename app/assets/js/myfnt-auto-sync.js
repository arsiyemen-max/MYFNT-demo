// RC209: verified reachability; navigator.onLine is only a hint.
(function(root){
 const delays=[3000,5000,10000,20000,30000,60000,120000];
 function create(deps){
  let serverHoldUntil=0;
  let current={state:'unknown',checkedAt:0,latencyMs:null,httpStatus:0,retryAt:0},flight=null,failures=0,epoch=0;
  const now=()=>deps.now(),publish=next=>{const previous=current.state;current={...current,...next};deps.publish?.({...current},previous);return {...current};};
  function offline(){epoch++;failures=0;return publish({state:'offline',checkedAt:now(),retryAt:0,latencyMs:null,httpStatus:0});}
  function probe({force=false}={}){
   if(!deps.online())return Promise.resolve(offline());
   if(flight)return flight;
   if(serverHoldUntil>now())return Promise.resolve({...current,retryAt:serverHoldUntil});
   if(current.retryAt>now()||(!force&&current.checkedAt&&now()-current.checkedAt<5000))return Promise.resolve({...current});
   const generation=epoch,start=now(),nonce=deps.nonce();
   flight=(async()=>{
    let status=0,wait=0;
    try{
     const r=await deps.request(nonce);status=r.status;const retry=r.headers?.get?.('Retry-After');if(retry){const seconds=Number(retry);wait=Number.isFinite(seconds)?seconds*1000:Math.max(0,Date.parse(retry)-now());}
     const body=await r.json().catch(()=>null);
     if(generation!==epoch||!deps.online())return {...current};
     if(r.ok&&body?.service==='myfnt-api'&&body?.probe===nonce&&body?.ok===true&&body?.database==='connected'){
      failures=0;return publish({state:body.writes_enabled===false?'writes-disabled':now()-start>2500?'weak':'ready',checkedAt:now(),latencyMs:now()-start,httpStatus:status,retryAt:0});
     }
     throw Error('unverified');
    }catch(e){
     if(generation!==epoch||!deps.online())return {...current};
     failures=Math.min(failures+1,delays.length);
     const delay=Math.max(delays[failures-1],Number.isFinite(wait)?wait:0,status===429?60000:0);
     if(status===429||wait>0)serverHoldUntil=Math.max(serverHoldUntil,now()+delay);
     return publish({state:status===429?'rate-limited':status>=500?'server-unavailable':'unverified',checkedAt:now(),latencyMs:null,httpStatus:status,retryAt:now()+Math.min(2147483647,delay)});
    }
   })().finally(()=>{flight=null;});return flight;
  }
  async function wake(){if(flight)await flight;if(current.state==='offline'||current.state==='unverified'){current={...current,retryAt:serverHoldUntil,checkedAt:0};}return probe({force:true});}
  return {probe,wake,offline,status:()=>({...current})};
 }
 if(typeof module==='object'&&module.exports){module.exports={create};return;}
 let timer=null;
 const engine=create({now:()=>Date.now(),online:()=>navigator.onLine!==false,nonce:()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-'),request:async nonce=>{
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),['unverified','weak'].includes(engine.status().state)?20000:12000);
  try{const r=await fetch('/api/v1/health?probe='+encodeURIComponent(nonce),{cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal,headers:{Accept:'application/json'}});const body=await r.json().catch(()=>null);return {ok:r.ok,status:r.status,headers:r.headers,json:async()=>body};}finally{clearTimeout(timeout);}
 },publish:(state,previous)=>{
  document.dispatchEvent(new CustomEvent('myfnt:connectivity-state',{detail:state}));
  if(['ready','weak','writes-disabled'].includes(state.state)&&!['ready','weak','writes-disabled'].includes(previous))document.dispatchEvent(new CustomEvent('myfnt:connectivity-restored',{detail:state}));
 }});
 function schedule(){clearTimeout(timer);if(document.visibilityState!=='visible'||navigator.onLine===false)return;const state=engine.status();timer=setTimeout(run,Math.max(1000,state.retryAt?state.retryAt-Date.now():60000));}
 async function run(wake=false){if(document.visibilityState!=='visible')return;try{await (wake?engine.wake():engine.probe());}finally{schedule();}}
 root.MyfntConnectivity=Object.freeze({probe:async options=>{try{return await engine.probe(options);}finally{schedule();}},status:engine.status});
 addEventListener('online',()=>void run(true));addEventListener('offline',()=>{clearTimeout(timer);engine.offline();});addEventListener('pageshow',()=>void run());addEventListener('focus',()=>void run());
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void run();else clearTimeout(timer);});
 document.addEventListener('DOMContentLoaded',()=>void run(),{once:true});
})(typeof window==='undefined'?{}:window);

if(typeof module!=='object'||!module.exports){
/** Myfnt 2.17.3-rc - automatic server reconciliation coordinator.
 * Order: acknowledge queued writes -> adopt historical local-only rows ->
 * bootstrap safely -> delta sync. Never clears IndexedDB or skips auth/tenant checks.
 */
/* RC91 OPERATIONS CONTRACT (documentation only):
 * Keep a SINGLE coordinator (no fastPush, no parallel coordinator).
 * Send local writes only after durable IndexedDB commit; retain op_id, base_version,
 * dependency ordering and per-company authorization. Never clear queue on logout/update.
 * A connected Wi-Fi icon is not proof of API reachability; respect confirmed HTTP errors,
 * server Retry-After on 429 and per-command next_attempt_at. On 500 from /auth/me,
 * inspect Laravel logs and booking_packages columns rather than purging browser storage.
 * Avoid empty full Pull scans; the 7s head check is an existence probe (visible tabs).
 * Foreground browsers can be throttled by Safari/iOS; 10s remote visibility is a target,
 * not a guaranteed SLA. Measure two-device production behavior before claiming success.
 */
'use strict';
// RC245: server policy is scoped to the current verified session. Default is Laravel.
(()=>{
 const defaults={mode:'laravel',active_seconds:15,warm_seconds:30,idle_seconds:60,full_seconds:300};
 const owner=()=>{const s=window.OzanScope?.read?.();return s?.serverVerified&&s.companyId&&s.sessionId?JSON.stringify([s.companyId,s.sessionId]):'';};
 let saved=null,key='',at=0;
 const get=()=>key&&key===owner()&&Date.now()-at<240000?saved:defaults;
 const apply=(v)=>{const o=owner();if(!o||!v||!['laravel','hybrid'].includes(v.mode))return false;
  const bounds={active_seconds:[10,60],warm_seconds:[15,120],idle_seconds:[30,180],full_seconds:[120,900]};
  for(const [k,[a,b]] of Object.entries(bounds))if(!Number.isInteger(v[k])||v[k]<a||v[k]>b)return false;
  if(v.active_seconds>v.warm_seconds||v.warm_seconds>v.idle_seconds||v.idle_seconds>v.full_seconds)return false;
  const old=get().mode;key=o;saved={...v};at=Date.now();if(old!==v.mode)document.dispatchEvent(new Event('myfnt:adaptive-policy'));return true;};
 window.MyfntAdaptivePolicy=Object.freeze({get,apply,pusherEnabled:()=>get().mode==='hybrid'});
})();
(()=>{
 let busy=false,lastAt=0,inflight=null,lastError=null,lastCleanupAt=0;
 // Single serialized coordinator. Never lose new work while another cycle runs.
 let pendingReason=null,pumpTimer=null,fullReadyCompany='',probeFlight=null;
 // RC246: short wake burst fence. Actual writes/change hints are never dropped.
 const wakeHints=new Set(['visible','pageshow','realtime-reconnect','online','server-reverified']);
 let wakeOwner='',wakeAt=0,wakeSuppressed=0,backoffDeferred=0;
 const resetWake=()=>{wakeOwner='';wakeAt=0;};
 const admitWake=(reason,owner,now)=>{
  if(!wakeHints.has(reason)||!owner)return true;
  if(wakeOwner===owner&&now-wakeAt<1000){wakeSuppressed++;return false;}
  wakeOwner=owner;wakeAt=now;return true;
 };
 let statsOwner='',cycleStats=Object.create(null),cycleSamples=[],triggerCounts=Object.create(null),headProbes=0,headChanges=0;
 const metricOwner=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.sessionId?JSON.stringify([s.companyId,s.sessionId]):'';};
 const metricScope=()=>{const o=metricOwner();if(o!==statsOwner){statsOwner=o;cycleStats=Object.create(null);cycleSamples=[];triggerCounts=Object.create(null);headProbes=headChanges=wakeSuppressed=backoffDeferred=0;resetWake();}return o;};
 const metricReason=r=>typeof r==='string'&&/^[a-z-]{1,40}$/.test(r)?r:'other';
 const metricTrigger=r=>{if(metricScope()){r=metricReason(r);triggerCounts[r]=(triggerCounts[r]||0)+1;}};
 const metricCycle=(owner,reason,began,result)=>{if(!owner||owner!==metricScope())return;reason=metricReason(reason);const outcome=result?.skipped?'skipped':result?.pending?'pending':result?.ok?'completed':'error';const a=cycleStats[reason]||{completed:0,pending:0,skipped:0,error:0};a[outcome]++;cycleStats[reason]=a;cycleSamples.push({source:reason,outcome,durationMs:Math.round(performance.now()-began),at:new Date().toISOString()});if(cycleSamples.length>40)cycleSamples.shift();};
 const sourceMetrics=()=>{metricScope();return {scope:'current_browser_session_since_load',triggers:{...triggerCounts},cycles:JSON.parse(JSON.stringify(cycleStats)),headProbes,headChanges,wakeSuppressed,backoffDeferred,recent:cycleSamples.slice()};};
 let lastProbeAt=0,probeErrors=0,probeRetryAt=0,lastHistoricalAuditAt=0;
 const FULL_INTERVAL_MS=300000,HEAD_INTERVAL_MS=15000,IDLE_HEAD_MS=60000;
 const VERIFIED_HEAD_MS=60000,VERIFIED_FULL_MS=120000;
 let nextProbeAt=0,lastFullTick=0,lastCyclePending=false,probeJitter=0,activeCycleReason=null;
 const policy=()=>window.MyfntAdaptivePolicy?.get?.()||{mode:'laravel',active_seconds:15,warm_seconds:30,idle_seconds:60,full_seconds:300};
 const verifiedRealtime=()=>policy().mode==='hybrid'&&window.MyfntRealtime?.deliveryVerified?.()===true;
 const fullInterval=()=>lastCyclePending?30000:policy().full_seconds*1000;
 let emptyProbes=0;
 const headInterval=()=>{const p=policy();return verifiedRealtime()&&!lastCyclePending?Math.max(VERIFIED_HEAD_MS,p.idle_seconds*1000):emptyProbes>=6?p.idle_seconds*1000:emptyProbes>=3?p.warm_seconds*1000:p.active_seconds*1000;};
 const resetProbeCadence=()=>{emptyProbes=0;nextProbeAt=0;};
 // CORE04-B: durable write wakeups outrank remote catch-up and periodic work.
 const priority=reason=>['local-write','queued-work','due-queue','auth-restored'].includes(reason)?3:['online','remote-change','realtime-signal','realtime-reconnect','delta-catchup','bootstrap-ready','network-retry'].includes(reason)?2:1;
 const enqueueReason=reason=>{
  if(!pendingReason||priority(reason)>priority(pendingReason))pendingReason=reason;
 };

 // Backoff is shared by automatic and manual entry points; server 429 is never spammed.
 let networkFailures=0,networkRetryAt=0,networkLastStatus=0;
  const markNetworkFailure=error=>{
  const status=Number(error?.status||error?.httpStatus||0);
  const network=(!status||status===408||status===429||status>=500||error?.name==='AbortError');
  if(!network||['SESSION_CHANGED','SYNC_WORKSPACE_CHANGED','LOGIN_REQUIRED','TRANSPORT_DISABLED'].includes(error?.code))return;
  networkFailures=Math.min(networkFailures+1,8);networkLastStatus=status;
  const specified=Number(error?.retryAfterMs||error?.retry_after_ms||0);
  const delay=status===429?Math.max(60000,Number.isFinite(specified)?specified:0):Math.max(Number.isFinite(specified)?specified:0,Math.min(5*60*1000,[3000,5000,10000,20000,30000,60000,120000,120000][networkFailures-1]+Math.floor(Math.random()*500)));
  networkRetryAt=Math.max(networkRetryAt,Date.now()+Math.min(2147483647,delay));
  if(status!==429&&document.visibilityState==='visible')void window.MyfntConnectivity?.probe?.({force:true}).catch(()=>{});
 };
 const markNetworkHealthy=()=>{networkFailures=0;networkRetryAt=0;networkLastStatus=0;};
 const connectivityHold=()=>{const c=window.MyfntConnectivity?.status?.();return c?.retryAt>Date.now()&&!['ready','weak','writes-disabled'].includes(c.state)?Number(c.retryAt):0;};
 const holdUntil=()=>Math.max(networkRetryAt,connectivityHold());
 const pumpDelay=(minimum=80)=>Math.max(minimum,Math.min(2147483647,holdUntil()-Date.now()));
 const local=()=>window.MyfntLocal, sync=()=>window.MyfntSync;
 const timed=(label,work)=>window.MyfntSyncObs?.measure?window.MyfntSyncObs.measure(label,work):work();
 const online=()=>navigator.onLine!==false;
 async function scheduleMoreWrites(result,knownRows=null){
  if(!result?.push?.terminalRejection&&!result?.catalog?.pushed&&!(result?.push?.results||[]).some(r=>r.status==='synced'))return;
  const rows=knownRows??(await timed('coordinator.queue_read',()=>local()?.queue?.({includeTerminal:false,ordered:false}))||[]);
  if(rows.some(r=>r.status==='pending'||(r.status==='failed'&&r.retryable!==false&&(!r.next_attempt_at||Date.parse(r.next_attempt_at)<=Date.now()))))enqueueReason('queued-work');
 }

 const authenticated=async()=>{
  if(!online()||window.MyfntServerSession?.isOfflineVerified?.()||!sync()?.enabled?.()||!window.OzanScope?.read?.()?.serverVerified)return false;
  return Boolean(await window.MyfntServerSession?.token?.());
 };
 const companySyncOff=async()=>{
  // Only an explicit OFF suppresses automatic syncing. Missing or legacy 'manual'
  // values do not prevent recovery of an already authenticated workspace.
  try{
   const company=window.OzanScope?.read?.()?.companyId;
   if(!company)return false;
   const id=await local()?.uuidFor?.('companies',company);
   const db=await local()?.open?.();if(!db||!id||!db.objectStoreNames.contains('company_settings'))return false;
   const row=await new Promise((resolve,reject)=>{const tx=db.transaction('company_settings','readonly'),r=tx.objectStore('company_settings').get(id);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
   return ['off','disabled','false','0'].includes(String(row?.sync_mode??row?.profile_snapshot?.preferences?.syncMode??'').toLowerCase());
  }catch{return false;}
 };
 const report=(phase,error)=>{
  const next={phase,code:String(typeof error?.code==='string'&&error.code?error.code:error?.name==='ConstraintError'?'DB_CONSTRAINT':error?.name==='InvalidStateError'?'LOCAL_STORAGE_UNAVAILABLE':error?.name==='AbortError'?'REQUEST_TIMEOUT':error?.name==='TypeError'?'NETWORK_ERROR':'SYNC_PENDING'),message:String(error?.message||error||'').slice(0,250),at:new Date().toISOString()};
  const repeated=lastError?.phase===next.phase&&lastError?.code===next.code&&Date.now()-Date.parse(lastError?.at||'')<300000;
  if(!repeated){console.warn('[MYFNT automatic sync]',phase,next.code,next.message);document.dispatchEvent(new CustomEvent('myfnt:auto-sync-pending',{detail:next}));}
  lastError=next;
 };
 async function reconcile(reason){
  if(inflight){if(!['interval','manual-resume','manual-refresh'].includes(reason))enqueueReason(reason);return inflight;}
  const metricStart=performance.now(),metricWorkspace=metricScope();
  inflight=(async()=>{
   if(!online())return {skipped:true,reason:'offline'};
   if(!await authenticated())return {skipped:true,reason:'session-unverified'};
   if(await companySyncOff())return {skipped:true,reason:'sync-disabled'};
   const connectivity=window.MyfntConnectivity?.status?.();
   if(connectivity?.retryAt>Date.now()&&!['ready','weak','writes-disabled'].includes(connectivity.state)){
    // Retain work through the health probe's own backoff, even if no new browser event fires.
    if(reason!=='interval'){enqueueReason(reason);backoffDeferred++;}
    return {skipped:true,reason:'connectivity-backoff',retryAt:connectivity.retryAt};
   }
   // No background polling while hidden, or inside an unexpired server backoff.
   if(['interval','network-retry','due-queue','pageshow'].includes(reason)&&document.visibilityState!=='visible')return {skipped:true,reason:'hidden'};
   // Wait for the in-flight read-only probe before starting a write cycle.
   if(probeFlight)await timed('coordinator.wait_probe',()=>probeFlight.catch(()=>{}));
   if(networkRetryAt>Date.now()){if(reason!=='interval'){enqueueReason(reason);backoffDeferred++;}return {skipped:true,reason:'network-backoff',retryAt:new Date(networkRetryAt).toISOString()};}
   if(reason==='interval'&&lastAt&&Date.now()-lastAt<fullInterval())return {skipped:true,reason:'recently-synced'};
   busy=true;activeCycleReason=reason;
   try{
    await timed('coordinator.recover_leases',()=>local()?.recoverStaleSending?.());
    // Pre-provision numbering quietly; a failure must not stop existing synchronization.
    try{await timed('coordinator.number_series',()=>local()?.prepareNumberSeries?.());}catch(e){console.warn('[MYFNT number series]',e?.message||'unavailable');}
    // Same coordinator, same engine, same durable queue and delta cursor.
    // Full sync remains separate from historical import.
    const company=String(window.OzanScope?.read?.()?.companyId||'');
    const session=String(window.OzanScope?.read?.()?.sessionId||'');
    // Periodically run the full coordinator to recheck profile and queue health.
    if(reason==='interval' && Date.now()-lastHistoricalAuditAt>300000)fullReadyCompany='';
    if(fullReadyCompany&&company+'|'+session===fullReadyCompany &&
       ['local-write','remote-change','realtime-signal','realtime-reconnect','interval','online','visible','delta-catchup','queued-work','manual-resume','manual-refresh','network-retry','pageshow','due-queue'].includes(reason)){
      const ready=await timed('coordinator.bootstrap_status',()=>window.MyfntBootstrap?.status?.());
      if(ready?.workingReady){
       const result=await sync().syncCycle({pushLimit:50,pullLimit:200});
       if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))return {skipped:true,reason:'scope-changed'};
       lastAt=Date.now();markNetworkHealthy();
       if(result?.pull?.hasMore===true||result?.catalog?.hasMore||result?.catalog?.pushed)enqueueReason('delta-catchup');
       const remaining=await timed('coordinator.queue_read',()=>local()?.queue?.({includeTerminal:false,ordered:false}))||[];
       if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))return {skipped:true,reason:'scope-changed'};
       await scheduleMoreWrites(result,remaining);
       if((result?.push?.results||[]).some(x=>x?.status==='conflict'||x?.status==='failed')||Number(result?.pull?.conflictCount||0)>0){report('pending-queue',Object.assign(Error('توجد معاملات لم يكتمل اعتمادها'),{code:'SYNC_PENDING'}));return {pending:true,result};}
       if(remaining.length||result?.catalog?.pending||result?.catalog?.blocked){report('pending-queue',Object.assign(Error('توجد أوامر محلية لم تُعتمد بعد'),{code:'SYNC_PENDING'}));return {pending:true,result};}
       lastError=null;
       document.dispatchEvent(new CustomEvent('myfnt:auto-sync-complete',{detail:{reason,at:lastAt,result}}));
       return {ok:true,result};
      }
      fullReadyCompany='';
    }

    if(await window.OzanProductionTools?.syncPendingSessionName?.()===false)
      report('session-name',Object.assign(Error('اسم الجلسة لم يؤكد بعد؛ مزامنة البيانات لا تتوقف.'),{code:'SESSION_NAME_PENDING'}));
    await local()?.reactivateDependencyFailures?.();
    const profile=await timed('coordinator.profile',()=>window.MyfntCompanyProfileSync?.flush?.());
    if(profile?.pending){
     // A profile edit must not strand independent customer/booking/payment writes.
     report('company-profile',Object.assign(Error(profile.code||'PROFILE_PENDING'),{code:profile.code||'PROFILE_PENDING'}));
    }
    // RC138: daily sync never launches the pre-Laravel historical import.
    // Bootstrap is a read/merge operation, with its own per-row protections.
    const boot=await timed('coordinator.bootstrap_status',()=>window.MyfntBootstrap?.status?.());
    if(!boot?.workingReady){
     try{await window.MyfntBootstrap?.start?.({restart:false,archive:false,showOverlay:false});}
     catch(e){if(!['BOOTSTRAP_RECONCILIATION_REQUIRED','LOCAL_ADOPTION_REQUIRED'].includes(e?.code))markNetworkFailure(e);report('bootstrap',e);return {pending:true,reason:'bootstrap-error',code:lastError?.code,httpStatus:Number(e?.status||e?.httpStatus||0)};}
    }
    if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))return {skipped:true,reason:'scope-changed'};
    if(!(await timed('coordinator.bootstrap_status',()=>window.MyfntBootstrap?.status?.()))?.workingReady)return {pending:true,reason:'bootstrap-incomplete'};
    // RC239: workingReady is enrollment readiness, not an empty queue.
    // Do not re-enter the 12-pass startup drain for every rejected command.
    fullReadyCompany=company+'|'+session;lastHistoricalAuditAt=Date.now();
    const result=await sync().syncCycle({pushLimit:50,pullLimit:200});
    if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))return {skipped:true,reason:'scope-changed'};
    lastAt=Date.now();markNetworkHealthy();
    const conflicts=(result?.push?.results||[]).filter(x=>x?.status==='conflict'||x?.status==='failed');
    if(conflicts.length||Number(result?.pull?.conflictCount||0)>0){if(result?.pull?.hasMore===true||result?.catalog?.hasMore||result?.catalog?.pushed)enqueueReason('delta-catchup');await scheduleMoreWrites(result);report('pending-queue',Object.assign(Error('توجد معاملات لم يكتمل اعتمادها'),{code:'SYNC_PENDING'}));return {pending:true,result};}
    const remaining=await timed('coordinator.queue_read',()=>local()?.queue?.({includeTerminal:false,ordered:false}))||[];
    if(company!==String(window.OzanScope?.read?.()?.companyId||'')||session!==String(window.OzanScope?.read?.()?.sessionId||''))return {skipped:true,reason:'scope-changed'};
    if(remaining.length||result?.catalog?.pending||result?.catalog?.blocked){if(result?.catalog?.hasMore||result?.catalog?.pushed)enqueueReason('delta-catchup');await scheduleMoreWrites(result,remaining);report('pending-queue',Object.assign(Error('توجد أوامر محلية لم تُعتمد بعد'),{code:'SYNC_PENDING'}));return {pending:true,result};}
    lastAt=Date.now();lastError=null;markNetworkHealthy();
    fullReadyCompany=company+'|'+session;lastHistoricalAuditAt=lastAt;
    // Continue a big delta backlog in small bursts; do not reload full bookings.
    if((result?.pull?.hasMore===true||result?.catalog?.hasMore||result?.catalog?.pushed)&&document.visibilityState==='visible')
      enqueueReason('delta-catchup');
    await scheduleMoreWrites(result,remaining);
    if(lastAt-lastCleanupAt>86400000){lastCleanupAt=lastAt;local()?.compactLocal?.({terminalDays:1,terminalKeep:0}).catch(()=>{});}
    document.dispatchEvent(new CustomEvent('myfnt:auto-sync-complete',{detail:{reason,at:lastAt,result}}));
    return {ok:true,result};
   }catch(e){markNetworkFailure(e);report('network-or-sync',e);if(networkRetryAt>Date.now())enqueueReason('network-retry');return {pending:true,code:lastError?.code,httpStatus:Number(e?.status||e?.httpStatus||0),retryAt:networkRetryAt?new Date(networkRetryAt).toISOString():null};}
   finally{busy=false;activeCycleReason=null;}
  })();
  try{const result=await inflight;metricCycle(metricWorkspace,reason,metricStart,result);if(!result?.skipped)lastCyclePending=!!result?.pending;return result;}catch(e){metricCycle(metricWorkspace,reason,metricStart,null);throw e;}finally{
   inflight=null;
   void scheduleDue();
   if(online()&&pendingReason&&pumpTimer===null){
    armPump(pumpDelay());
   }
  }
 }
 let timer=null,probeTimer=null,localWriteDebounce=null,dueTimer=null,dueGeneration=0;
 async function scheduleDue(){
  const generation=++dueGeneration;clearTimeout(dueTimer);dueTimer=null;
  if(!online()||document.visibilityState!=='visible'||!window.OzanScope?.read?.()?.serverVerified)return;
  try{const rows=await timed('coordinator.queue_read',()=>local()?.queue?.({includeTerminal:false,ordered:false}))||[];if(generation!==dueGeneration)return;
   const now=Date.now(),dates=rows.filter(r=>r.retryable!==false&&['failed','pending','sending'].includes(r.status)).map(r=>Date.parse(r.status==='sending'?r.lease_until:r.next_attempt_at)).filter(t=>Number.isFinite(t)&&t>now);
   const catDue=Number(window.MyfntCatalogSync?.retryDeadline?.()||0);if(catDue>now)dates.push(catDue);
   if(dates.length){const due=Math.max(now+1000,networkRetryAt,Math.min(...dates));dueTimer=setTimeout(()=>{dueTimer=null;trigger('due-queue');},Math.min(2147483647,due-now));}
  }catch{}
 }

 // A single dispatcher drains all missed triggers; events received during a
 // cycle remain queued. No parallel fast-push or second transport path.
 const trigger=reason=>{
  metricTrigger(reason);
  if(!admitWake(reason,metricOwner(),Date.now())){if(pendingReason)armPump(pumpDelay());return;}
  // A just-completed wake already reconciled visibility/reconnect; never coalesce real writes or change hints.
  if(['visible','pageshow','realtime-reconnect','online'].includes(reason)&&!lastCyclePending&&!lastError&&fullReadyCompany&&fullReadyCompany===String(window.OzanScope?.read?.()?.companyId||'')+'|'+String(window.OzanScope?.read?.()?.sessionId||'')&&Date.now()-lastAt<1500&&!inflight){if(pendingReason)armPump(pumpDelay());return;}
  if(['local-write','online','visible','pageshow','auth-restored','remote-change','realtime-signal','realtime-reconnect','bootstrap-ready'].includes(reason))resetProbeCadence();
  enqueueReason(reason);
  armPump(pumpDelay(0));
 };
 // Scheduled retries drain already-admitted work; they do not pass through the wake fence.
 function armPump(delay){
  if(!online()||inflight||busy||pumpTimer!==null||document.visibilityState!=='visible')return;
  pumpTimer=setTimeout(async()=>{
   pumpTimer=null;
   if(!online()||document.visibilityState!=='visible')return;
   const next=pendingReason;pendingReason=null;
   if(!next)return;
   try{await reconcile(next);}catch(e){report(next,e);}
   // If the network is in backoff, schedule at the actual due time; never spin.
   if(online()&&pendingReason){
    armPump(pumpDelay());
   }
  },delay);
 }
 // Cheap change probe; only the company cursor is queried, never full month data.
 async function probeRemote(){
  if(probeFlight||busy||inflight||pendingReason||pumpTimer!==null||!online()||document.visibilityState!=='visible')return;
  if(window.MyfntConnectivity?.status?.()?.retryAt>Date.now())return;
  if(Date.now()<networkRetryAt||Date.now()<probeRetryAt||Date.now()<Math.min(nextProbeAt||0,lastProbeAt+headInterval()+probeJitter)||Date.now()-lastProbeAt<headInterval()-250)return;
  probeFlight=(async()=>{
   if(!await authenticated()||await companySyncOff())return;
   const boot=await timed('coordinator.bootstrap_status',()=>window.MyfntBootstrap?.status?.());
   if(!boot?.workingReady||busy||inflight||pendingReason||pumpTimer!==null||!online()||document.visibilityState!=='visible'||Date.now()<networkRetryAt)return;
   lastProbeAt=Date.now();probeJitter=Math.floor(Math.random()*Math.min(5000,headInterval()*0.15));nextProbeAt=lastProbeAt+headInterval()+probeJitter;
   const probeOwner=metricScope();if(probeOwner)headProbes++;
   try{const result=await sync()?.head?.();probeErrors=0;probeRetryAt=0;if(result?.scopeChanged||result?.disabled||probeOwner!==metricScope())return;
    if(result?.hasChanges){if(probeOwner&&probeOwner===metricScope())headChanges++;resetProbeCadence();trigger('remote-change');}
    else if(result?.hasChanges===false){emptyProbes=Math.min(6,emptyProbes+1);nextProbeAt=lastProbeAt+headInterval()+probeJitter;}
   }catch(e){resetProbeCadence();probeErrors=Math.min(6,probeErrors+1);
    // A failed cursor check is not an excuse to hammer Laravel every 7s.
    const status=Number(e?.status||0);
    probeRetryAt=Date.now()+(status===429?Math.max(60000,Number(e?.retryAfterMs||0)):Math.min(120000,5000*2**probeErrors));
    markNetworkFailure(e);report('change-probe',e);if(networkRetryAt>Date.now())trigger('network-retry');
   }
  })();
  try{await probeFlight;}finally{probeFlight=null;}
 }
 window.MyfntAutoSync=Object.freeze({
  sourceMetrics,activeReason:()=>activeCycleReason,cycle:reconcile,resume:()=>reconcile('manual-resume'),
  status:()=>({busy,lastAt,lastError,networkFailures,networkLastStatus,
   retryAt:networkRetryAt?new Date(networkRetryAt).toISOString():null,
   pendingReason,fullReadyCompany,lastProbeAt,probeRetryAt,emptyProbes,headIntervalMs:headInterval(),fullIntervalMs:fullInterval(),mode:policy().mode,deliveryVerified:verifiedRealtime()})
 });
 document.addEventListener('DOMContentLoaded',()=>{
  document.addEventListener('myfnt:startup-ready',()=>trigger('startup'),{once:true});
  // Local ticks are cheap; only issue network requests when cadence is due.
  // Never lengthen fallback solely on WebSocket subscription or provider acceptance.
  timer=setInterval(()=>{
   const now=Date.now();if(document.visibilityState==='visible'&&!inflight&&!pendingReason&&now-Math.max(lastAt,lastFullTick)>=fullInterval()){lastFullTick=now;trigger('interval');}
  },5000+Math.floor(Math.random()*1000));
  probeTimer=setInterval(()=>probeRemote().catch(e=>report('change-probe',e)),1000+Math.floor(Math.random()*300));
  addEventListener('offline',()=>{resetWake();++dueGeneration;clearTimeout(dueTimer);dueTimer=null;if(pumpTimer!==null){clearTimeout(pumpTimer);pumpTimer=null;}});
  addEventListener('online',()=>{
   // Connectivity is only a hint; preserve durable next_attempt_at and existing leases.
   trigger('online');
  });
  document.addEventListener('myfnt:connectivity-restored',()=>{if(networkLastStatus===0){networkRetryAt=0;networkFailures=0;probeRetryAt=0;probeErrors=0;if(pumpTimer!==null){clearTimeout(pumpTimer);pumpTimer=null;}}trigger('online');void scheduleDue();});
  addEventListener('pageshow',()=>{if(document.visibilityState==='visible'){trigger('pageshow');void scheduleDue();}});
  document.addEventListener('visibilitychange',()=>{
   if(document.visibilityState==='visible'){trigger('visible');if(pendingReason)armPump(pumpDelay());if(!window.MyfntRealtime?.isSubscribed?.())probeRemote().catch(()=>{});}
   else{resetWake();if(pumpTimer!==null){clearTimeout(pumpTimer);pumpTimer=null;}}
  });
  document.addEventListener('myfnt:bootstrap-working-ready',()=>trigger('bootstrap-ready'));
  // A batch ACK does not request a duplicate reconciliation cycle.
  document.addEventListener('myfnt:sync-command-synced',()=>{});
  document.addEventListener('myfnt:sync-command-failed',()=>{});
  document.addEventListener('myfnt:local-sync-queued',()=>{
   if(localWriteDebounce!==null)clearTimeout(localWriteDebounce);
   localWriteDebounce=setTimeout(()=>{localWriteDebounce=null;trigger('local-write');},180);
  });
  document.addEventListener('ozan:auth-changed',()=>{fullReadyCompany='';setTimeout(()=>trigger('auth-restored'),250);});
  document.addEventListener('myfnt:hydrated',event=>{if((busy||inflight)&&['remote-pull','coalesced-remote'].includes(event.detail?.reason))return;trigger('hydration-ready');});
  document.addEventListener('myfnt:server-reverified',()=>trigger('server-reverified'));
  document.addEventListener('myfnt:adoption-complete',()=>trigger('adoption-complete'));
  document.addEventListener('myfnt:sync-pulled',()=>{});
  document.addEventListener('myfnt:realtime-wake',()=>trigger('realtime-signal'));
  document.addEventListener('myfnt:realtime-catchup',()=>trigger('realtime-reconnect'));
  // Some shells have finished bootstrapping before this module attaches.
  setTimeout(()=>trigger('startup'),1000);
 });
})();

}

/* RC234: advisory realtime; existing polling remains the authority. */
(()=>{
 if(window.MyfntRealtime)return;
 let ws=null,epoch=0,retry=0,watch=0,failures=0,busy=false,lastSignal=0,signals=0,state='idle',active='',lastFrame=0,connectedAt=0,timeout=30000,awaitingPong=false;
 const scope=()=>{const s=window.OzanScope?.read?.();return s?.serverVerified&&s.companyId&&s.sessionId?String(s.companyId)+':'+String(s.sessionId):'';};
 let metricWorkspace='',serverMetrics=null,clockSample=null,receivedIds=new Set(),duplicates=0,legacySignals=0,receivedSamples=[],metricFlight=null;
 let historicalReceiptOk=0;
 let channel='',lastLease=0,leaseFlight=null,pendingReceipts=new Set(),deactivateFlight=null,lastHeartbeatOk=0,heartbeatFailures=0,lastReceiptOk=0,budgetOk=false,connectionLog=[],probeFlightLive=null,connectionReceived=new Set(),confirmedIds=new Set(),heartbeatRetryAt=0;
 const note=(kind,code='')=>{connectionLog.push({kind,code:String(code).slice(0,60),at:new Date().toISOString()});if(connectionLog.length>40)connectionLog.shift();};
 const deliveryVerified=()=>active===scope()&&!!active&&ready()&&state==='subscribed'&&!!lastHeartbeatOk&&Date.now()-lastHeartbeatOk<65000&&!!lastReceiptOk&&Date.now()-lastReceiptOk<300000&&budgetOk;
 const receiptKey=owner=>'myfnt:rt:receipts:243:'+owner;
 const persist=()=>{try{if(metricWorkspace)sessionStorage.setItem(receiptKey(metricWorkspace),JSON.stringify([...pendingReceipts]));}catch{}};
 const restore=owner=>{try{return new Set(JSON.parse(sessionStorage.getItem(receiptKey(owner))||'[]').filter(x=>/^[a-f0-9]{32}$/.test(x)).slice(0,250));}catch{return new Set();}};
 const ensureMetricScope=()=>{const owner=scope();if(owner!==metricWorkspace){metricWorkspace=owner;serverMetrics=null;clockSample=null;receivedIds=new Set();duplicates=legacySignals=signals=0;lastSignal=0;receivedSamples=[];metricFlight=null;pendingReceipts=restore(owner);lastHeartbeatOk=heartbeatFailures=lastReceiptOk=historicalReceiptOk=0;budgetOk=false;connectionLog=[];connectionReceived=new Set();confirmedIds=new Set();heartbeatRetryAt=0;}return owner;};
 const readServerMetrics=(config,owner,begin,end)=>{if(!owner||owner!==ensureMetricScope())return;serverMetrics=config?.metrics?{...config.metrics,fetchedAt:new Date(end).toISOString()}:null;const stamp=Number(config?.serverNowMs);if(Number.isSafeInteger(stamp)&&stamp>0&&end>=begin&&end-begin<=10000)clockSample={offsetMs:stamp-(begin+end)/2,uncertaintyMs:(end-begin)/2,at:end};else clockSample=null;};
 async function refreshMetrics(){const owner=ensureMetricScope();if(!owner||!ready()||state!=='subscribed')return status();if(metricFlight)return metricFlight;const start=Date.now();const job=(async()=>{try{const c=await window.OzanApi.request('/realtime/channel',{method:'GET',timeoutMs:8000});if(owner===scope()){readServerMetrics(c,owner,start,Date.now());if(c?.enabled===false){stop();update('disabled');later(60000);}}}catch{if(owner===scope()&&serverMetrics)serverMetrics={...serverMetrics,stale:true};}return status();})();metricFlight=job;try{return await job;}finally{if(metricFlight===job)metricFlight=null;}}
 function status(){ensureMetricScope();return {state,signals,pendingReceipts:pendingReceipts.size,lastHeartbeatOk:lastHeartbeatOk?new Date(lastHeartbeatOk).toISOString():null,heartbeatFailures,deliveryVerified:deliveryVerified(),historicalReceiptOk:historicalReceiptOk?new Date(historicalReceiptOk).toISOString():null,lastReceiptOk:lastReceiptOk?new Date(lastReceiptOk).toISOString():null,budgetOk,connectionLog:connectionLog.slice(),lastSignal:lastSignal?new Date(lastSignal).toISOString():null,failures,pollingFallback:true,duplicateSignals:duplicates,legacySignals,measurementScope:'current_browser_session_since_load',server:serverMetrics?{...serverMetrics,ageMs:Math.max(0,Date.now()-Date.parse(serverMetrics.fetchedAt))}:null,clockSample:clockSample?{uncertaintyMs:clockSample.uncertaintyMs,at:new Date(clockSample.at).toISOString()}:null,recentSignals:receivedSamples.slice(),syncSources:window.MyfntAutoSync?.sourceMetrics?.()||null};}
 async function heartbeat(probe=false){
  const owner=scope(),ch=channel,gen=epoch;if(!owner||!ch||!ready()||state!=='subscribed'||leaseFlight||deactivateFlight||Date.now()<heartbeatRetryAt)return;
  const batch=[...pendingReceipts].slice(0,50);lastLease=Date.now();
  const job=(async()=>{try{const r=await window.OzanApi.request('/realtime/presence',{method:'POST',body:{channel:ch,active:true,received:batch,...(probe?{probe:true}:{})},timeoutMs:probe?10000:8000});
   if(gen!==epoch||owner!==scope())return;if(r?.ok){lastHeartbeatOk=Date.now();budgetOk=r.budget_available===true;for(const id of batch){if((r.acknowledged||[]).includes(id)){pendingReceipts.delete(id);if(connectionReceived.has(id)){lastReceiptOk=historicalReceiptOk=Date.now();confirmedIds.add(id);if(confirmedIds.size>256)confirmedIds.delete(confirmedIds.values().next().value);note('receipt-confirmed');}}else if(pendingReceipts.delete(id))pendingReceipts.add(id);}persist();if(r.enabled===false){stop();update('disabled');later(60000);}return r;}heartbeatFailures++;budgetOk=false;if(r?.status===429)heartbeatRetryAt=Date.now()+Math.max(60000,Number(r.retryAfterMs)||0);note('heartbeat-rejected',r?.code||r?.status);return r;
  }catch{if(owner===scope()){heartbeatFailures++;budgetOk=false;note('heartbeat-error');}/* Polling never depends on acknowledgement. */}})();leaseFlight=job;try{return await job;}finally{if(leaseFlight===job)leaseFlight=null;}
 }
 function receiveSignal(m){ensureMetricScope();let d;try{d=typeof m.data==='string'?JSON.parse(m.data):m.data;}catch{}const valid=/^[a-f0-9]{32}$/.test(d?.id||'')&&Number.isSafeInteger(d?.sentAtMs)&&d.sentAtMs>0;
  if(valid&&receivedIds.has(d.id)){duplicates++;return;}if(valid){receivedIds.add(d.id);connectionReceived.add(d.id);if(connectionReceived.size>256)connectionReceived.delete(connectionReceived.values().next().value);if(pendingReceipts.size<250){pendingReceipts.add(d.id);persist();}if(receivedIds.size>256)receivedIds.delete(receivedIds.values().next().value);}else legacySignals++;
  const now=Date.now();lastSignal=now;signals++;note('signal',valid?d.kind==='probe'?'probe':'change':'legacy');let estimate=null,uncertainty=null;if(valid&&clockSample&&now>=clockSample.at&&now-clockSample.at<=300000){const x=now+clockSample.offsetMs-d.sentAtMs;if(x>=-clockSample.uncertaintyMs&&x<=300000){estimate=Math.max(0,Math.round(x));uncertainty=Math.ceil(clockSample.uncertaintyMs);}}
  receivedSamples.push({kind:d?.kind==='probe'?'probe':'change',id:valid?d.id:null,receivedAt:new Date(now).toISOString(),sentAtMs:valid?d.sentAtMs:null,estimatedDeliveryMs:estimate,clockUncertaintyMs:uncertainty});if(receivedSamples.length>40)receivedSamples.shift();if(d?.kind!=='probe')wake();if(valid&&!leaseFlight&&Date.now()-lastLease>=5000)void heartbeat();
 }
 const ready=()=>window.MyfntAdaptivePolicy?.pusherEnabled?.()===true&&!!scope()&&!window.MyfntServerSession?.isOfflineVerified?.()&&navigator.onLine!==false&&document.visibilityState==='visible'&&!!window.OzanApi?.request;
 const update=s=>{if(state!==s)note('state',s);state=s;};
 const wake=()=>document.dispatchEvent(new Event('myfnt:realtime-wake'));
 function stop(){const owner=active,ch=channel,previous=leaseFlight;const canDeactivate=!!ch&&owner===scope()&&navigator.onLine!==false&&state==='subscribed';epoch++;clearTimeout(retry);clearInterval(watch);retry=watch=0;busy=false;const old=ws;ws=null;active='';channel='';lastLease=0;lastHeartbeatOk=lastReceiptOk=0;budgetOk=false;connectionReceived=new Set();confirmedIds=new Set();awaitingPong=false;if(canDeactivate){const job=(async()=>{try{if(previous)await previous;if(owner!==scope())return;const batch=[...pendingReceipts].slice(0,50);const r=await window.OzanApi.request('/realtime/presence',{method:'POST',body:{channel:ch,active:false,received:batch},timeoutMs:5000});if(owner===scope()&&r?.ok){for(const id of batch){if((r.acknowledged||[]).includes(id))pendingReceipts.delete(id);else if(pendingReceipts.delete(id))pendingReceipts.add(id);}persist();}}catch{}})();deactivateFlight=job;job.finally(()=>{if(deactivateFlight===job){deactivateFlight=null;if(ready())void start();}});}if(old)try{old.close();}catch{}update('idle');}
 function later(ms){clearTimeout(retry);retry=setTimeout(()=>{retry=0;void start();},ms);}
 function failed(reason='connection-failed'){note('failure',reason);stop();if(ready()){update('fallback');later(Math.min(120000,2000*2**Math.min(++failures,6)));}}
 function send(socket,event,data={}){if(socket.readyState===1)socket.send(JSON.stringify({event,data}));}
 async function start(){
  if(!ready()){stop();return;}const owner=scope();if(active&&active!==owner)stop();if(ws||busy||retry||deactivateFlight)return;
  ensureMetricScope();busy=true;active=owner;const gen=++epoch;update('configuring');
  try{
   const configStart=Date.now();const config=await window.OzanApi.request('/realtime/channel',{method:'GET',timeoutMs:8000});
   if(gen!==epoch||owner!==scope()||!ready())return;
   if(config?.ok!==true)throw Error('CONFIG');readServerMetrics(config,owner,configStart,Date.now());
   if(config.enabled!==true){update('disabled');later(60000);return;}
   if(!/^[a-zA-Z0-9]+$/.test(config.key)||!/^[a-z0-9]+$/.test(config.cluster)||!/^private-myfnt-[a-f0-9]{64}$/.test(config.channel))throw Error('INVALID_CONFIG');
   channel=config.channel;const socket=new WebSocket('wss://ws-'+config.cluster+'.pusher.com/app/'+config.key+'?protocol=7&client=myfnt&version=2.17.245&flash=false');ws=socket;connectedAt=lastFrame=Date.now();timeout=15000;update('connecting');
   const current=()=>gen===epoch&&socket===ws&&owner===scope()&&ready();
   watch=setInterval(()=>{if(!current()){stop();return;}const age=Date.now()-lastFrame;if(state!=='subscribed'){if(age>15000)failed('subscribe-timeout');return;}if(Date.now()-lastLease>25000||pendingReceipts.size&&Date.now()-lastLease>5000)void heartbeat();if(awaitingPong){if(age>timeout+10000)failed('pong-timeout');return;}if(age>timeout){awaitingPong=true;send(socket,'pusher:ping');}},3000);
   socket.onclose=e=>{if(current())failed('close-'+(Number(e?.code)||0));};socket.onerror=()=>{if(current())failed('socket-error');};
   socket.onmessage=async ev=>{
    if(!current())return;lastFrame=Date.now();awaitingPong=false;
    try{const m=JSON.parse(ev.data);if(m.event==='pusher:connection_established'&&state==='connecting'){
      const d=typeof m.data==='string'?JSON.parse(m.data):m.data;if(!/^\d+\.\d+$/.test(d.socket_id))throw Error('SOCKET');timeout=Math.max(10000,Math.min(120000,(Number(d.activity_timeout)||30)*1000));update('authorizing');
      const auth=await window.OzanApi.request('/realtime/channel',{body:{socket_id:d.socket_id,channel_name:config.channel},timeoutMs:8000});
      if(!current())return;if(!auth?.ok||auth.channel!==config.channel||typeof auth.auth!=='string')throw Error('AUTH');send(socket,'pusher:subscribe',{channel:config.channel,auth:auth.auth});
     }else if(m.event==='pusher_internal:subscription_succeeded'&&m.channel===config.channel&&state==='authorizing'){failures=0;update('subscribed');void heartbeat();document.dispatchEvent(new Event('myfnt:realtime-catchup'));}
     else if(m.event==='pusher:ping')send(socket,'pusher:pong');
     else if(m.event==='pusher:error'){let e;try{e=typeof m.data==='string'?JSON.parse(m.data):m.data;}catch{}failed('pusher-'+(Number(e?.code)||0));}
     else if(m.event==='sync.changed'&&m.channel===config.channel&&state==='subscribed'){receiveSignal(m);}
    }catch(e){if(current())failed(['SOCKET','AUTH'].includes(e?.message)?e.message:'frame-error');}
   };
  }catch(e){if(gen===epoch)failed(['CONFIG','INVALID_CONFIG'].includes(e?.message)?e.message:'connect-error');}finally{if(gen===epoch)busy=false;}
 }
 async function liveProbe(){
  if(window.MyfntAdaptivePolicy?.pusherEnabled?.()!==true)return {ok:false,code:'LARAVEL_MODE'};
  if(probeFlightLive)return probeFlightLive;const owner=scope(),gen=epoch;if(!owner||state!=='subscribed'||!ready())return {ok:false,code:'NOT_SUBSCRIBED',state};
  const job=(async()=>{if(leaseFlight)await leaseFlight;if(owner!==scope()||gen!==epoch)return {ok:false,code:'SESSION_CHANGED'};const r=await heartbeat(true);const id=r?.probe?.id;if(!id)return {ok:false,code:r?.probe?.code||r?.code||'PROBE_NOT_SENT'};
   const until=Date.now()+16000;while(Date.now()<until&&owner===scope()&&gen===epoch){if(confirmedIds.has(id))return {ok:true,code:'LIVE_RECEIPT_CONFIRMED',id,providerAccepted:r.probe.accepted,received:true,acknowledged:true};if(receivedIds.has(id)&&!leaseFlight&&Date.now()-lastLease>=5000)await heartbeat();await new Promise(resolve=>setTimeout(resolve,300));}
   return {ok:false,code:owner!==scope()||gen!==epoch?'CONNECTION_CHANGED':receivedIds.has(id)?'ACK_NOT_CONFIRMED':'FRAME_NOT_RECEIVED',id,providerAccepted:r.probe.accepted,received:receivedIds.has(id),acknowledged:false};})();probeFlightLive=job;try{return await job;}finally{if(probeFlightLive===job)probeFlightLive=null;}
 }
 window.MyfntRealtime=Object.freeze({status,refreshMetrics,liveProbe,deliveryVerified,isSubscribed:()=>state==='subscribed'&&lastHeartbeatOk>0&&Date.now()-lastHeartbeatOk<65000});
 const refresh=()=>{if(!ready()||active&&active!==scope()){if(ws||active||busy||retry)stop();if(window.MyfntAdaptivePolicy?.pusherEnabled?.()!==true)update('laravel-mode');}if(ready())void start();};
 document.addEventListener('myfnt:adaptive-policy',refresh);document.addEventListener('DOMContentLoaded',refresh,{once:true});document.addEventListener('myfnt:startup-ready',refresh);document.addEventListener('myfnt:server-reverified',refresh);document.addEventListener('ozan:auth-changed',refresh);document.addEventListener('myfnt:server-session-expired',stop);document.addEventListener('visibilitychange',refresh);addEventListener('online',refresh);addEventListener('offline',stop);addEventListener('pagehide',stop);addEventListener('pageshow',refresh);
 setInterval(refresh,30000);setTimeout(refresh,1200);
})();
