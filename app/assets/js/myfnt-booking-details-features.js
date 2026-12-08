/* Production feature policy: tenant/session-scoped cache, epoch pin and legacy wire compatibility. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else {root.MyfntBookingDetailsFeatures=factory({scope:()=>root.OzanScope?.read?.(),storage:()=>root.MyfntLocal,token:()=>root.MyfntServerSession?.token?.(),online:()=>root.navigator.onLine,fetch:(...a)=>root.fetch(...a),notify:()=>root.document.dispatchEvent(new CustomEvent('myfnt:booking-details-policy-changed'))});const restore=()=>{void root.MyfntBookingDetailsFeatures.restoreCached();};for(const event of ['DOMContentLoaded','ozan:auth-changed','myfnt:startup-ready'])root.document.addEventListener(event,restore);root.addEventListener('pageshow',restore);}})(typeof globalThis==='object'?globalThis:this,function(deps){
'use strict';
const epochValid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
const pinKey=s=>'catalog_epoch:v1:'+s.companyId;
// Pin is company-wide, not user/session-wide. Never replace a pin or adopt an unpinned catalog.
async function pinEpoch(s,p,allowCreate,still){
 if(!epochValid(p.catalog_epoch)||!still())return false;
 const db=await deps.storage().open();if(!still())return false;
 // Fast path is a read-only metadata lookup; only first enrollment locks the catalog stores.
 const existingTx=db.transaction(['local_meta'],'readonly');
 const existingDone=new Promise((resolve,reject)=>{existingTx.oncomplete=resolve;existingTx.onabort=()=>reject(existingTx.error||Error('CATALOG_EPOCH_TX_ABORT'));existingTx.onerror=()=>{};});
 const existingReq=existingTx.objectStore('local_meta').get(pinKey(s));let existing;
 try{existing=await new Promise((resolve,reject)=>{existingReq.onsuccess=()=>resolve(existingReq.result);existingReq.onerror=()=>reject(existingReq.error);});await existingDone;}catch(e){try{await existingDone;}catch{}throw e;}
 if(!still())return false;
 if(existing){if(existing.company_id!==s.companyId||existing.value!==p.catalog_epoch)throw Error('CATALOG_EPOCH_MISMATCH');return true;}
 if(!allowCreate)throw Error('CATALOG_EPOCH_PIN_MISSING');
 const tables=['products','addons','booking_items'];const tx=db.transaction(['local_meta','sync_queue','entity_tombstones',...tables], 'readwrite');
 const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('CATALOG_EPOCH_TX_ABORT'));tx.onerror=()=>{};});
 const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 try{
  const meta=tx.objectStore('local_meta'),row=await req(meta.get(pinKey(s)));
  if(row){if(row.company_id!==s.companyId||row.value!==p.catalog_epoch)throw Error('CATALOG_EPOCH_MISMATCH');}
  else{
   if(!allowCreate)throw Error('CATALOG_EPOCH_PIN_MISSING');
   const [counts,queue,tombs,metadata]=await Promise.all([Promise.all(tables.map(t=>req(tx.objectStore(t).index('company_id').count(s.companyId)))),req(tx.objectStore('sync_queue').getAll()),req(tx.objectStore('entity_tombstones').index('company_id').getAll(s.companyId)),req(meta.getAll())]);
   const belongs=r=>r?.company_id===s.companyId&&tables.includes(r.entity_type);
   const existing=metadata.some(r=>typeof r.id==='string'&&r.id.startsWith('catalog_pull_')&&r.id.includes(':'+s.companyId+':')&&r.value!==null&&r.value!=='0');
   if(counts.some(Boolean)||queue.some(belongs)||tombs.some(belongs)||existing)throw Error('CATALOG_EPOCH_UNPINNED_DATA');
   if(!still())throw Error('CATALOG_SCOPE_CHANGED');
   await req(meta.put({id:pinKey(s),company_id:s.companyId,workspace:'catalog:'+s.companyId,value:p.catalog_epoch,updated_at:new Date().toISOString()}));
  }
  if(!still())throw Error('CATALOG_SCOPE_CHANGED');await done;return still();
 }catch(e){try{tx.abort();}catch{}try{await done;}catch{}throw e;}
}
const flags=['products','addons','images','details','day_preview','booking_preview','invoice','duplicate_check'];
const scope=()=>deps.scope(),owner=s=>s?.companyId&&s?.userId&&s?.sessionId?[s.companyId,s.userId,s.sessionId].join('|'):'';
const key=s=>'booking-details-policy-v1:'+s.companyId+':'+s.userId;
let epoch=0,active=null,request=null,lastFailure=null,refreshFlight=null;
const current=(s,n)=>!!owner(s)&&owner(s)===owner(scope())&&n===epoch;
function valid(raw,s){if(!raw||raw.company_id!==s.companyId||!Number.isSafeInteger(raw.revision)||raw.revision<0||typeof raw.enabled!=='boolean'||(Object.hasOwn(raw,'pricing_enabled')&&typeof raw.pricing_enabled!=='boolean')||(Object.hasOwn(raw,'history_recovery')&&typeof raw.history_recovery!=='boolean')||((raw.enabled||raw.history_recovery===true)&&!epochValid(raw.catalog_epoch))||!raw.features||Object.keys(raw.features).length!==flags.length||flags.some(k=>typeof raw.features[k]!=='boolean'))return null;const f=Object.fromEntries(flags.map(k=>[k,raw.enabled&&raw.features[k]]));const catalog=f.products||f.addons;f.images&&=catalog;f.details&&=catalog;for(const k of ['day_preview','booking_preview','invoice'])f[k]&&=f.details;f.duplicate_check&&=f.details&&f.products;const limits=raw.catalog_limits??{products:null,addons:null};if(!limits||typeof limits!=='object'||['products','addons'].some(k=>limits[k]!==null&&(!Number.isSafeInteger(limits[k])||limits[k]<0||limits[k]>100000000)))return null;return Object.freeze({catalog_limits:Object.freeze({products:limits.products,addons:limits.addons}),company_id:s.companyId,pricing_enabled:(typeof raw.pricing_enabled==='boolean'?raw.pricing_enabled:raw.pricing_pilot===true)&&raw.enabled&&f.details,pricing_pilot:(typeof raw.pricing_enabled==='boolean'?raw.pricing_enabled:raw.pricing_pilot===true)&&raw.enabled&&f.details,history_recovery:raw.history_recovery===true,revision:raw.revision,enabled:raw.enabled,catalog_epoch:epochValid(raw.catalog_epoch)?raw.catalog_epoch:null,features:Object.freeze(f)});}
function reset(){refreshFlight=null;epoch++;request?.abort();request=null;active=null;lastFailure=null;deps.notify?.();}
function publish(s,n,p){if(!current(s,n))return false;const changed=active?.owner!==owner(s)||JSON.stringify(active?.policy)!==JSON.stringify(p);active={owner:owner(s),policy:p};if(changed)deps.notify?.();return true;}
async function restoreCached(){const s=scope(),n=epoch;if(!owner(s))return false;if(active?.owner===owner(s))return !!active.policy;try{const cached=await deps.storage()?.getUiMeta?.(key(s));if(!current(s,n))return false;const p=valid(cached,s);if(!p||(p.enabled||p.history_recovery)&&!await pinEpoch(s,p,false,()=>current(s,n)))return false;return publish(s,n,p);}catch{return false;}}
async function initialize(){reset();const s=scope(),n=epoch;if(!owner(s))return false;try{const cached=await deps.storage()?.getUiMeta?.(key(s));if(current(s,n)){const p=valid(cached,s);if(p&&(!(p.enabled||p.history_recovery)||await pinEpoch(s,p,false,()=>current(s,n))))publish(s,n,p);}}catch{}if(!current(s,n))return false;if(deps.online())return refresh();return !!active;}
function refresh(){const s=scope(),who=owner(s);if(!who||!deps.online())return Promise.resolve(false);if(refreshFlight?.owner===who)return refreshFlight.promise;const entry={owner:who,promise:null};entry.promise=refreshNow().finally(()=>{if(refreshFlight===entry)refreshFlight=null;});refreshFlight=entry;return entry.promise;}
async function refreshNow(){const s=scope(),initialEpoch=epoch;if(!owner(s)||!deps.online())return false;if(active?.owner!==owner(s)||!active.policy)await restoreCached();if(owner(s)!==owner(scope())||initialEpoch!==epoch)return false;request?.abort();const n=++epoch;const c=new AbortController();request=c;lastFailure=null;const timer=setTimeout(()=>c.abort(),12000);try{const token=await deps.token();if(!token||!current(s,n)){if(current(s,n))publish(s,n,null);return false;}const r=await deps.fetch('/api/v1/booking-details/features',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',credentials:'omit',signal:c.signal});if(!current(s,n))return false;if(!r.ok){const raw=String(r.headers?.get?.('Retry-After')||'');const delay=/^\d+$/.test(raw)?Number(raw)*1000:Math.max(0,Date.parse(raw)-Date.now())||0;lastFailure={owner:owner(s),code:'CATALOG_POLICY_HTTP_'+r.status,retryAfterMs:r.status===429?Math.max(60000,delay):delay};if(![408,425,429].includes(r.status)&&r.status<500){publish(s,n,null);try{await deps.storage()?.setUiMeta?.(key(s),null);}catch{}}return false;}const body=await r.json();if(!current(s,n))return false;const p=valid(body,s);if(!p){publish(s,n,null);try{await deps.storage()?.setUiMeta?.(key(s),null);}catch{}return false;}if(p.enabled||p.history_recovery){if(active?.owner===owner(s)&&active.policy&&p.revision<active.policy.revision)throw Error('CATALOG_POLICY_REGRESSED');if(!await pinEpoch(s,p,true,()=>current(s,n)))return false;}publish(s,n,p);try{await deps.storage()?.setUiMeta?.(key(s),p);}catch{}return current(s,n);}catch(e){if(current(s,n)){lastFailure={owner:owner(s),code:e?.message==='CATALOG_EPOCH_MISMATCH'?'CATALOG_EPOCH_MISMATCH':e?.name==='AbortError'?'CATALOG_POLICY_TIMEOUT':'CATALOG_POLICY_UNAVAILABLE'};if(['CATALOG_EPOCH_MISMATCH','CATALOG_EPOCH_PIN_MISSING','CATALOG_EPOCH_UNPINNED_DATA','CATALOG_POLICY_REGRESSED'].includes(e?.message)){publish(s,n,null);try{await deps.storage()?.setUiMeta?.(key(s),null);}catch{}}}return false;}finally{clearTimeout(timer);if(request===c)request=null;}}
function allows(flag,company){return !!active&&active.owner===owner(scope())&&active.policy?.company_id===company&&active.policy.features[flag]===true;}
function snapshot(){return active?.owner===owner(scope())?active.policy:null;}
return Object.freeze({initialize,restoreCached,refresh,reset,allows,snapshot,failure:()=>lastFailure?.owner===owner(scope())?{code:lastFailure.code,retryAfterMs:lastFailure.retryAfterMs||0}:null});
});
