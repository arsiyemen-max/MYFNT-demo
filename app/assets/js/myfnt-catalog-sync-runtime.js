/* Optional lane invoked only by the existing auto-sync coordinator. No independent timer. */
(function(root){'use strict';
 const scope=()=>root.OzanScope?.read?.()||null,ready=()=>root.MyfntLocal?.catalogSchema?.()?.transportReady===true;
 const policy=()=>root.MyfntBookingDetailsFeatures?.snapshot?.()||null;
 const same=s=>{const n=scope();return n?.companyId===s?.companyId&&n?.userId===s?.userId&&n?.sessionId===s?.sessionId;};
 let flight=null,retryAt=0,retryOwner='',receiptAfter=null,receiptAt=0,snapshotAt=0,snapshotFlight=null,bootstrapState=null;
 const owner=s=>s?.companyId&&s?.userId&&s?.sessionId?[s.companyId,s.userId,s.sessionId].join('|'):'';
 function status(){const k=owner(scope());return bootstrapState?.owner===k?{...bootstrapState.state}: {phase:'unknown',ready:false};}
 function setBootstrap(s,state){if(!same(s)||!owner(s))return;const previous=status();bootstrapState={owner:owner(s),state};if(JSON.stringify(previous)!==JSON.stringify(state))root.document.dispatchEvent(new CustomEvent('myfnt:catalog-bootstrap-progress',{detail:state}));}
 function pendingBootstrap(s,code){const old=status();if(!old.ready||old.phase==='disabled'||/^(CATALOG_(CURSOR|HISTORY|GROUP_HISTORY|CHECKPOINT|RECOVERY|MIXED_SNAPSHOT|SNAPSHOT)|V2_MIXED)/.test(code))setBootstrap(s,{...old,phase:'pending',ready:false,code});}
 
 function repository(){return root.MyfntCatalogTransportFactory.repository({scope,ready:()=>ready()&&policy()?.enabled===true,mixedReady:()=>root.MyfntLocal?.mixedSyncReady?.()===true,flags:()=>policy()?.features||{},policyRevision:()=>policy()?.revision??-1,epoch:()=>policy()?.catalog_epoch,open:()=>root.MyfntLocal.open(),now:()=>new Date().toISOString(),mediaReady:(h,sc)=>root.MyfntMedia.catalogMediaReady(h,sc)});}
 const epochValid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
 const epochPath=(path,epoch)=>{if(!epochValid(epoch))throw Object.assign(Error('CATALOG_EPOCH_UNCONFIGURED'),{code:'CATALOG_EPOCH_UNCONFIGURED'});return path+(path.includes('?')?'&':'?')+'catalog_epoch='+epoch;};
 const reviewRequest=(e,epoch)=>root.OzanApi.request(epochPath('/sync/catalog/review-group',epoch),{method:'POST',body:{transaction_id:e.transaction_id,booking_id:e.booking_id,commands:e.members.map(cmd=>Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,cmd[k]])))}});
 async function readReview(){if(!ready()||!policy()?.enabled||!scope()?.serverVerified)return null;const s=scope(),repo=repository(),single=await repo.readReview(s);if(single&&!single.commands?.some(c=>c.transaction_id))return single;if(!root.navigator.onLine)return single;const evidence=await repo.readGroupEvidence(s,single?.commands?.[0]?.transaction_id??null);if(!evidence)return single;const epoch=policy()?.catalog_epoch;const response=await reviewRequest(evidence,epoch);if(policy()?.catalog_epoch!==epoch||!same(s)||policy()?.revision!==evidence.revision||!policy()?.enabled)return null;return repo.validateGroupReview(evidence,response,s);}
 async function acceptReview(expected,reason){if(!ready()||!policy()?.enabled||!scope()?.serverVerified)throw Error('CATALOG_TRANSPORT_NOT_READY');const s=scope(),repo=repository();let out;if(expected?.kind==='group'){if(!root.navigator.onLine)throw Error('CATALOG_GROUP_REVIEW_REQUIRES_ONLINE');const fresh=await repo.readGroupEvidence(s,expected.evidence.transaction_id);if(JSON.stringify(fresh)!==JSON.stringify(expected.evidence))throw Error('CATALOG_REVIEW_STALE');const epoch=policy()?.catalog_epoch;const response=await reviewRequest(fresh,epoch);if(policy()?.catalog_epoch!==epoch||!same(s)||!policy()?.enabled||policy()?.revision!==fresh.revision)throw Error('CATALOG_REVIEW_STALE');out=await repo.acceptGroupReview(expected,response,reason,s);}else out=await repo.acceptReview(expected,reason,s);if(same(s)){retryAt=0;root.document.dispatchEvent(new CustomEvent('myfnt:catalog-synced',{detail:{review:true}}));root.document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{catalog:true}}));}return out;}
 async function run({bootstrapOnly=false,forceSnapshot=false}={}){if(!ready()||!root.MyfntCatalogTransportFactory||!root.MyfntBookingDetailsFeatures||!root.navigator.onLine)return {disabled:true};
  const s=scope();if(!s?.serverVerified||!s.sessionId)return {disabled:true};const ws=[s.companyId,s.userId,s.sessionId].join('|');if(ws!==retryOwner){retryOwner=ws;retryAt=0;receiptAfter=null;receiptAt=0;snapshotAt=0;snapshotFlight=null;}if(Date.now()<retryAt)return {pending:true,retryAt};
  // A master OFF policy performs no catalog reads/writes/media transfers. Refresh the policy
  // through the existing cycle, so a new rollout is discovered without a second timer.
  const policyFresh=await root.MyfntBookingDetailsFeatures.refresh();if(!same(s))return {disabled:true};
  if(!policyFresh&&policy()){const e=root.MyfntBookingDetailsFeatures.failure?.()||{code:'CATALOG_POLICY_UNAVAILABLE'};retryAt=Date.now()+Math.max(30000,Number(e.retryAfterMs)||0);void restoreOfflineStatus();return {pending:true,code:e.code,retryAt};}
  if(!policy()){snapshotFlight=null;const e=root.MyfntBookingDetailsFeatures.failure?.()||{code:'CATALOG_POLICY_UNAVAILABLE'};setBootstrap(s,{phase:'pending',ready:false,code:e.code});retryAt=Date.now()+Math.max(30000,Number(e.retryAfterMs)||0);return {pending:true,code:e.code,retryAt};}
  if(!policy().enabled||!(policy().features?.products||policy().features?.addons)){snapshotFlight=null;setBootstrap(s,{phase:'disabled',ready:true,required:false});return {disabled:true};}
  if(status().phase==='disabled')setBootstrap(s,{phase:'checking',ready:false});
  const flags=()=>policy()?.features||{},revision=()=>policy()?.revision??-1;
  const repo=repository();
  const queueChanged=()=>{if(same(s))root.document.dispatchEvent(new CustomEvent('myfnt:catalog-queue-changed'));};
  const epoch=policy()?.catalog_epoch;const epochCurrent=()=>same(s)&&policy()?.catalog_epoch===epoch&&epochValid(epoch);const request=async(path,options)=>{if(!epochCurrent())throw Object.assign(Error('CATALOG_EPOCH_MISMATCH'),{code:'CATALOG_EPOCH_MISMATCH'});const out=await root.OzanApi.request(epochPath(path,epoch),{method:'GET',...options});if(!epochCurrent())throw Object.assign(Error('CATALOG_EPOCH_MISMATCH'),{code:'CATALOG_EPOCH_MISMATCH'});if(out?.ok===false)throw Object.assign(Error(out.code||'CATALOG_REQUEST_FAILED'),{code:out.code||'CATALOG_REQUEST_FAILED',status:Number(out.status)||0,retryAfterMs:Number(out.retryAfterMs)||0,response:out});return out;};let pushed=0,pulled=0,hasMore=false,blocked=null,snapshot=false;
  const enrollment=repo.bootstrapInfo?epoch:null;
  const enrolled=(data,result)=>{if(enrollment)setBootstrap(s,{phase:'ready',ready:true,required:true,cursor:data.next_cursor,counts:result.counts||data.counts});};
  // At most three pages per existing coordinator cycle. Nothing is written until finish.
  async function advanceSnapshot(cursor,rev){
   if(!snapshotFlight||snapshotFlight.epoch!==epoch||snapshotFlight.cursor!==cursor||snapshotFlight.rev!==rev||Date.now()>snapshotFlight.expires){snapshotFlight=null;throw Object.assign(Error('CATALOG_SNAPSHOT_CHANGED'),{code:'CATALOG_SNAPSHOT_CHANGED'});}
   const a=snapshotFlight.assembler;
   for(let i=0;i<3;i++){
    const page=await request('/sync/catalog/snapshot-page?cursor='+encodeURIComponent(cursor)+'&page='+a.nextPage()+(a.id()?'&snapshot_id='+encodeURIComponent(a.id()):''));
    if(!same(s)||revision()!==rev||!policy()?.enabled){snapshotFlight=null;return {disabled:true};}
    if(page?.ok===false)throw Object.assign(Error(page.code||'CATALOG_SNAPSHOT_PENDING'),{code:page.code||'CATALOG_SNAPSHOT_PENDING'});
    if(a.append(page)){const complete=a.finish();snapshotFlight=null;const result=await repo.applySnapshot(complete,cursor,rev,s,enrollment);enrolled(complete,result);return {done:true,applied:result.applied};}
    if(enrollment&&!status().ready)setBootstrap(s,{phase:'downloading',ready:false,required:true,pages:a.nextPage(),pageCount:page.page_count,counts:page.counts});
   }
   return {done:false};
  }
  async function startSnapshot(cursor,rev){
   if(!repo.applySnapshot||Date.now()<snapshotAt){const prior=status().code;const code=prior&&/^(CATALOG_(RECOVERY|MIXED_SNAPSHOT|SNAPSHOT)|V2_MIXED)/.test(prior)?prior:'CATALOG_SNAPSHOT_RETRY_PENDING';throw Object.assign(Error(code),{code});}
   snapshotAt=Date.now()+60000;
   const tooLarge=x=>x?.ok===false&&x.company_id===s.companyId&&x.recovery_required===true&&x.code==='CATALOG_SNAPSHOT_TOO_LARGE';
   let snap;try{snap=await request('/sync/catalog/snapshot?cursor='+encodeURIComponent(cursor)+(root.MyfntLocal?.mixedSyncReady?.()===true?'&core_recovery=1':''));}catch(e){if(!tooLarge(e.response))throw e;snap=e.response;}
   if(!same(s)||revision()!==rev||!policy()?.enabled)return {disabled:true};
   if(tooLarge(snap)&&root.MyfntCatalogTransportFactory.snapshotAssembler){snapshotFlight={cursor,rev,epoch,expires:Date.now()+300000,assembler:root.MyfntCatalogTransportFactory.snapshotAssembler(s.companyId,cursor,rev)};return advanceSnapshot(cursor,rev);}
   if(snap?.ok===false)throw Object.assign(Error(snap.code||'CATALOG_SNAPSHOT_PENDING'),{code:snap.code||'CATALOG_SNAPSHOT_PENDING'});
   if(snap.core_recovery){
    // Seed only independent source rows, then retry the existing atomic core Pull.
    // Do not advance the catalog cursor or publish details before core proof.
    const seeded=await repo.seedRecoveryReferences(snap,cursor,rev,s,enrollment);
    if(seeded){root.MyfntSync?.requestRecovery?.();await root.MyfntSync?.pull?.({limit:200});if(!same(s)||!epochCurrent()||revision()!==rev)return {disabled:true};}
   }
   const result=await repo.applySnapshot(snap,cursor,rev,s,enrollment);enrolled(snap,result);return {done:true,applied:result.applied};
  }
  try{
   if(!epochCurrent())throw Object.assign(Error('CATALOG_EPOCH_UNCONFIGURED'),{code:'CATALOG_EPOCH_UNCONFIGURED'});
   if(!bootstrapOnly){
   if(flags().images)void Promise.resolve(root.MyfntMedia.flushCatalogImages()).catch(()=>{});if(!same(s))return {disabled:true};
   for(let i=0;i<5;i++){if(!same(s)||!policy()?.enabled)break;const group=await repo.claimGroup?.(s);if(group){queueChanged();try{const commands=group.members.map(cmd=>Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,cmd[k]])));const body={transaction_id:group.transaction_id,booking_id:group.booking_id,commands};
     let res=null;
     // Only a group already eligible for an ordinary retry may use this path.
     // An unknown receipt never changes its original operation IDs or payload.
     if(group.members.some(c=>c.attempts>1&&(c.last_status==='sending'||['REQUEST_TIMEOUT','NETWORK_ERROR','REQUEST_ABORTED','CATALOG_GROUP_TRANSPORT_ERROR','CATALOG_INVALID_GROUP_RESPONSE'].includes(c.last_error_code)))){
      const recovered=await request('/sync/catalog/recover-group',{method:'POST',body});
      if(!same(s))return {disabled:true};
      if(recovered?.ok!==true||recovered.company_id!==s.companyId||recovered.result?.transaction_id!==group.transaction_id||recovered.result?.booking_id!==group.booking_id)throw Object.assign(Error('CATALOG_INVALID_GROUP_RESPONSE'),{code:'CATALOG_INVALID_GROUP_RESPONSE'});
      if(recovered.result.status==='committed')res=recovered;
      else if(recovered.result.status==='held'){blocked=recovered.result.code||'CATALOG_RECEIPT_UNAVAILABLE';await repo.deferGroup(group,{code:blocked,http_status:422,retryable:false},s);queueChanged();break;}
      else if(recovered.result.status!=='unknown')throw Object.assign(Error('CATALOG_INVALID_GROUP_RESPONSE'),{code:'CATALOG_INVALID_GROUP_RESPONSE'});
     }
     if(!res)res=await request('/sync/catalog/push-group',{method:'POST',body});if(!same(s))return {disabled:true};if(res?.ok!==true||res.company_id!==s.companyId||res.result?.transaction_id!==group.transaction_id||res.result?.booking_id!==group.booking_id)throw Object.assign(Error('CATALOG_INVALID_GROUP_RESPONSE'),{code:'CATALOG_INVALID_GROUP_RESPONSE'});if(res.result.status==='committed'){await repo.settleGroup(group,res.result,s);queueChanged();pushed+=group.members.length;}else if(res.result.status==='rolled_back'&&res.result.failure?.code){const failure=res.result.failure;const persisted=await repo.deferGroup(group,failure,s);queueChanged();blocked=failure.code;
      // Only an explicit terminal business rejection, durably recorded by this lease,
      // permits another independent command within the original five-claim budget.
      if(persisted===true&&[409,422].includes(failure.http_status)&&failure.retryable===false&&!['CATALOG_FEATURE_DISABLED','CATALOG_MEDIA_NOT_READY'].includes(failure.code)&&same(s)&&epochCurrent()&&policy()?.enabled)continue;
      break;}else throw Error('CATALOG_INVALID_GROUP_RESPONSE');}catch(e){if(same(s))await repo.deferGroup(group,{code:e.code||'CATALOG_GROUP_TRANSPORT_ERROR',http_status:Number(e.status||0),retryable:true},s);if(same(s)&&Number(e.status)===422){blocked=e.code||'CATALOG_GROUP_TRANSPORT_ERROR';break;}throw e;}continue;}const cmd=await repo.claim(s);if(!cmd)break;queueChanged();
    try{const command=Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,cmd[k]]));
     const res=await request('/sync/catalog/push',{method:'POST',body:{command}});if(!same(s))return {disabled:true};
     if(res?.ok!==true||res.company_id!==s.companyId||res.result?.op_id!==cmd.op_id||res.result?.entity_id!==cmd.entity_id)throw Object.assign(Error('CATALOG_INVALID_RESPONSE'),{code:'CATALOG_INVALID_RESPONSE'});
     if(res.result.status==='synced'){await repo.settle(cmd,res.result,s);queueChanged();pushed++;}
     else{await repo.defer(cmd,res.result,s);queueChanged();blocked=res.result.code||'CATALOG_WRITE_PENDING';if(res.result.retryable!==false||res.result.code==='CATALOG_FEATURE_DISABLED')break;}
    }catch(e){if(same(s))await repo.defer(cmd,{code:e.code||'CATALOG_TRANSPORT_ERROR',http_status:Number(e.status||0),retryable:true},s);if(same(s)&&Number(e.status)===422){blocked=e.code||'CATALOG_TRANSPORT_ERROR';break;}throw e;}
   }
   // One blocked-group lookup per minute, round-robin; no write request on unknown delivery.
   if(same(s)&&policy()?.enabled&&flags().details&&Date.now()>=receiptAt&&repo.readReceiptCandidate){
    receiptAt=Date.now()+60000;const candidate=await repo.readReceiptCandidate(receiptAfter,s);
    if(candidate){receiptAfter=candidate.transaction_id;const rev=revision();const commands=candidate.members.map(cmd=>Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,cmd[k]])));const res=await request('/sync/catalog/recover-group',{method:'POST',body:{transaction_id:candidate.transaction_id,booking_id:candidate.booking_id,commands}});
     if(!same(s)||!policy()?.enabled||revision()!==rev)return {disabled:true};
     if(res?.ok!==true||res.company_id!==s.companyId||res.result?.transaction_id!==candidate.transaction_id||res.result?.booking_id!==candidate.booking_id)throw Error('CATALOG_INVALID_GROUP_RESPONSE');
     if(res.result.status==='committed')pushed+=await repo.recoverGroupReceipt(candidate,res,s);
     else if(['unknown','held'].includes(res.result.status))blocked=res.result.code||'CATALOG_RECEIPT_UNAVAILABLE';else throw Error('CATALOG_INVALID_GROUP_RESPONSE');
    }
   }
   }
   if(forceSnapshot){
    const cursor=await repo.cursor(s),rev=revision();if(!same(s)||!epochCurrent())return {disabled:true};
    const next=snapshotFlight?await advanceSnapshot(cursor,rev):await startSnapshot(cursor,rev);
    if(next.done){pulled+=next.applied;snapshot=true;}
    return {pushed,pulled,snapshot,hasMore:!next.done,bootstrap:status()};
   }
   if(same(s)&&policy()?.enabled&&enrollment){
    const info=await repo.bootstrapInfo(s,epoch);if(!same(s)||!epochCurrent())return {disabled:true};
    if(info.ready&&!snapshotFlight){setBootstrap(s,{phase:'ready',ready:true,required:true,cursor:info.anchor??info.cursor,counts:info.counts});if(bootstrapOnly)return {pushed,pulled,hasMore:false,bootstrap:status()};}
    else if(!info.ready&&!snapshotFlight){
     // A missing marker covers both brand-new and already-provisioned devices. Never clear drafts.
     if(info.blocked){pendingBootstrap(s,info.blocked);if(bootstrapOnly)return {pending:true,code:info.blocked,bootstrap:status()};}
     else if(Date.now()>=snapshotAt){setBootstrap(s,{phase:'downloading',ready:false,required:true});const next=await startSnapshot(info.cursor,revision());if(next.disabled)return next;if(next.done){pulled+=next.applied;snapshot=true;}return {pushed,pulled,hasMore:true,...(snapshot?{snapshot:true}:{}),bootstrap:status()};}
     else if(bootstrapOnly)return {pending:true,code:'CATALOG_SNAPSHOT_RETRY_PENDING',bootstrap:status()};
    }
   }
   if(same(s)&&policy()?.enabled){for(let i=0;i<2;i++){const cursor=await repo.cursor(s),rev=revision();const recoveryCodes=['CATALOG_GROUP_HISTORY_INCOMPLETE','CATALOG_CURSOR_INSIDE_GROUP','CATALOG_CURSOR_HISTORY_MISSING','CATALOG_HISTORY_MISSING'];
    const needsSnapshot=p=>p?.ok===false&&p.company_id===s.companyId&&p.recovery_required===true&&recoveryCodes.includes(p.code);
    if(snapshotFlight){const next=await advanceSnapshot(cursor,rev);if(next.disabled)return next;hasMore=true;if(next.done){pulled+=next.applied;snapshot=true;}break;}
    let page;try{page=await request('/sync/catalog/pull?cursor='+encodeURIComponent(cursor)+'&limit=50'+(root.MyfntLocal?.mixedSyncReady?.()===true?'&creation_details=1':''));}catch(e){if(!needsSnapshot(e.response))throw e;page=e.response;}
    if(!same(s)||revision()!==rev||!policy()?.enabled)return {disabled:true};
    if(needsSnapshot(page)){
     if(Date.now()<snapshotAt){const prior=status().code;const code=prior&&/^(CATALOG_(RECOVERY|MIXED_SNAPSHOT|SNAPSHOT)|V2_MIXED)/.test(prior)?prior:page.code;throw Object.assign(Error(code),{code});}
     const next=await startSnapshot(cursor,rev);if(next.disabled)return next;hasMore=true;if(next.done){pulled+=next.applied;snapshot=true;}break;
    }
    let result;try{result=await repo.applyPage(page,cursor,rev,s);}catch(e){if(e.code!=='CATALOG_HISTORY_INCOMPLETE'||Date.now()<snapshotAt)throw e;const next=await startSnapshot(cursor,rev);if(next.disabled)return next;hasMore=true;if(next.done){pulled+=next.applied;snapshot=true;}break;}pulled+=result.applied;if(result.blocked){hasMore=true;throw Object.assign(Error(result.blocked),{code:result.blocked});}hasMore=page.has_more;if(!hasMore)break;}}
   return {pushed,pulled,hasMore,blocked,...(snapshot?{snapshot:true}:{})};
  }catch(e){if(!same(s)){snapshotFlight=null;return {disabled:true};}if(snapshotFlight){snapshotFlight=null;snapshotAt=Date.now()+60000;}const code=e.code||'CATALOG_SYNC_PENDING';if(same(s)){pendingBootstrap(s,code);const ms=Number(e.status)===429?Math.max(60000,Number(e.retryAfterMs)||0):30000;retryAt=Date.now()+ms;root.document.dispatchEvent(new CustomEvent('myfnt:catalog-sync-pending',{detail:{code}}));}return {pushed,pulled,pending:true,code,retryAt};}
  finally{ // A later page failure must not hide a previously committed page or ACK.
   if(same(s)&&policy()?.enabled&&flags().images)void root.MyfntMedia?.hydrateCatalogImages?.();
   if(same(s)&&(pushed||pulled||snapshot))root.document.dispatchEvent(new CustomEvent('myfnt:catalog-synced',{detail:{pushed,pulled,snapshot}}));
  }
 }
 // piggyback on the existing core HEAD; no timer, request or write of our own.
 async function probeParams(){
  const s=scope(),p=policy();
  if(!ready()||!s?.serverVerified||!s.sessionId||!p?.enabled||!(p.features?.products||p.features?.addons)||!epochValid(p.catalog_epoch)||!root.navigator.onLine)return null;
  const owner=[s.companyId,s.userId,s.sessionId].join('|');
  if(owner===retryOwner&&Date.now()<retryAt)return null;
  try{const cursor=await repository().cursor(s);
   if(!same(s)||policy()?.revision!==p.revision||policy()?.catalog_epoch!==p.catalog_epoch||!policy()?.enabled)return null;
   return {catalog_cursor:cursor,catalog_epoch:p.catalog_epoch};
  }catch{return null;} // core sync remains usable if catalog storage is unavailable.
 }
 function cycle(options){if(!flight){const s=scope();flight=run(options).catch(e=>{const code=e.code||'CATALOG_SYNC_PENDING';if(same(s)){pendingBootstrap(s,code);retryAt=Date.now()+30000;}return {pending:true,code};}).finally(()=>{flight=null;});}return flight;}
 function bootstrap(){return cycle({bootstrapOnly:true});}
 async function refreshSnapshot(){if(flight)await flight;let result=await cycle({bootstrapOnly:true,forceSnapshot:true});for(let n=0;n<20&&result?.hasMore&&!result.snapshot&&!result.pending;n++)result=await cycle({bootstrapOnly:true,forceSnapshot:true});return result;}
 async function restoreOfflineStatus(){const s=scope(),p=policy();if(!ready()||!owner(s)||!p)return;
  if(!p.enabled||!(p.features?.products||p.features?.addons)){setBootstrap(s,{phase:'disabled',ready:true,required:false});return;}
  try{const info=await repository().bootstrapInfo(s,p.catalog_epoch);if(!same(s)||policy()?.catalog_epoch!==p.catalog_epoch||policy()?.revision!==p.revision)return;if(info.ready)setBootstrap(s,{phase:'ready',ready:true,required:true,cursor:info.anchor??info.cursor,counts:info.counts});else pendingBootstrap(s,info.blocked||(root.navigator.onLine&&status().code)||'OFFLINE');}catch(e){if(same(s))pendingBootstrap(s,e.code||'CATALOG_BOOTSTRAP_METADATA_UNAVAILABLE');}}
 root.document.addEventListener?.('myfnt:booking-details-policy-changed',()=>{void restoreOfflineStatus();});root.addEventListener('pageshow',()=>{void restoreOfflineStatus();});
 root.MyfntCatalogSync=Object.freeze({cycle,bootstrap,refreshSnapshot,status,guardReport:()=>{try{return repository().guardReport(scope());}catch{return []; }},restoreStatus:restoreOfflineStatus,readReview,acceptReview,probeParams,retryDeadline:()=>retryOwner===owner(scope())?retryAt:0});
})(window);
