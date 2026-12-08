/* MYFNT RC16 — read-only sync status badges for bookings & payments.
 * The durable queue (not an optimistic toast) decides pending/failure/conflict;
 * a verified server_version is required before displaying success.
 */
'use strict';
(()=>{
 const classes={synced:['fa-cloud-circle-check','متزامن'],pending:['fa-cloud-arrow-up','بانتظار التزامن'],sending:['fa-arrows-rotate','جارِ الإرسال'],failed:['fa-triangle-exclamation','فشل الإرسال'],conflict:['fa-triangle-exclamation','تعارض حقيقي يحتاج مراجعة'],review_held:['fa-triangle-exclamation','تحتاج مراجعة'],local:['fa-mobile-screen','محلي فقط']};
 let scheduled=0,flight=null,dirty=false,generation=0,lastCounts={},countsOwner='';
 const local=()=>window.MyfntLocal;
 function style(){if(document.getElementById('myfnt-sync-badges-style'))return;
 const css=`.mf-sync-proof{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;line-height:1.3;min-width:0;vertical-align:middle;color:var(--text-secondary,#526071)}.mf-sync-proof i{font-size:12px}.mf-sync-proof[data-status=synced]{color:#087f52}.mf-sync-proof[data-status=review_held],.mf-sync-proof[data-status=failed],.mf-sync-proof[data-status=conflict]{color:#b92e48}.mf-sync-proof[data-status=pending],.mf-sync-proof[data-status=local]{color:#a16b18}.mf-sync-proof[data-status=sending]{color:var(--primary)}.mf-sync-proof[data-status=sending] i{animation:mf-sync-spin 1.6s linear infinite}.booking-card__row--number .mf-sync-proof{flex:none;margin-inline-start:3px}.booking-card__row--number .mf-sync-proof>span{display:none}.preview-grid .oz-preview-row strong .mf-sync-proof{margin-inline-start:6px;max-width:100%;white-space:nowrap;font-size:10px}.preview-grid .oz-preview-row strong .mf-sync-proof i{font-size:11px}.mf-movement-sync-state{padding:10px 12px;text-align:center}.mf-record [data-mf-payment-sync-slot]{display:inline-block;margin-inline-start:6px}@media print{.mf-movement-sync-state{display:none!important}}@keyframes mf-sync-spin{to{transform:rotate(360deg)}}`;
 const element=document.createElement('style');element.id='myfnt-sync-badges-style';element.textContent=css;document.head.appendChild(element);}
 const scopeKey=s=>JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);
 const nodeIdentity=node=>({type:node.matches('.booking-card')||node.id==='previewContent'?'bookings':'payments',legacy:node.dataset.id||node.dataset.myfntBookingId||node.dataset.myfntPaymentId});
 function paint(host,status,detail=''){
  if(!host)return;style();const s=classes[status]?status:'local';
  let badge=host.querySelector(':scope > .mf-sync-proof');
  if(!badge){badge=document.createElement('span');badge.className='mf-sync-proof';host.appendChild(badge);}
  if(badge.dataset.status===s && badge.dataset.detail===detail)return badge;
  badge.dataset.status=s;badge.dataset.detail=detail;
  badge.replaceChildren();const i=document.createElement('i');i.className='fa-solid '+classes[s][0];i.setAttribute('aria-hidden','true');const label=document.createElement('span');label.textContent=classes[s][1];badge.append(i,label);
  badge.title=detail?classes[s][1]+' — '+detail:classes[s][1];badge.setAttribute('aria-label',badge.title);return badge;
 }
 function mark(node,status,detail=''){
  if(!node.isConnected)return;
  const host=node.matches('.booking-card')?node.querySelector('.booking-card__row--number'):node.matches('#previewContent')?node.querySelector('.preview-grid .oz-preview-row strong'):node.querySelector('[data-mf-payment-sync-slot]')||node;
  paint(host,status,detail);
 }
 // Read proofs only for the active, visible surface. Hidden cards are refreshed on opening.
 function visible(node,top=document.querySelector(".window.is-open:not(.is-under):not(.is-closing)")){
  if(document.hidden||!node.isConnected||node.closest('[hidden],[aria-hidden="true"],.window.is-under,.window:not(.is-open)'))return false;
  const health=document.getElementById('mfUnifiedDiag');if(health?.open)return false;
  if(top&&!top.contains(node))return false;
  return node.getClientRects().length>0&&getComputedStyle(node).visibility==='visible';
 }
 // Queue mutations and a changed DOM identity invalidate an in-flight proof.
 async function readProofs(){
  const service=local(),start=window.OzanScope?.read?.(),owner=scopeKey(start),epoch=generation;
  if(!service?.badgeProofSnapshot||!start?.companyId)return;
  const current=()=>epoch===generation&&scopeKey(window.OzanScope?.read?.())===owner;
  const top=document.querySelector(".window.is-open:not(.is-under):not(.is-closing)");
  const cards=[...(top||document).querySelectorAll('.booking-card[data-id],.mf-record[data-myfnt-payment-id],.mf-movement-sync-state[data-myfnt-payment-id],#previewContent[data-myfnt-booking-id]')].filter(node=>visible(node,top));
  if(!cards.length)return;
  const identities=new Map();
  const mapped=await Promise.all(cards.map(async node=>{
   const {type,legacy}=nodeIdentity(node),key=JSON.stringify([type,legacy]);
   try{if(!identities.has(key))identities.set(key,service.uuidFor(type,legacy));const id=await identities.get(key);return {node,type,id,legacy,key:JSON.stringify([type,id])};}catch{return null;}
  }));
  if(!current())return;
  const wanted=[...new Map(mapped.filter(Boolean).map(x=>[x.key,{type:x.type,id:x.id}])).values()];
  if(!wanted.length)return;
  const snapshot=await service.badgeProofSnapshot(wanted);if(!current())return;
  const activeTop=document.querySelector(".window.is-open:not(.is-under):not(.is-closing)");
  const paintable=mapped.filter(x=>{if(!x||!visible(x.node,activeTop))return false;const identity=nodeIdentity(x.node);return identity.type===x.type&&identity.legacy===x.legacy;});
  for(const x of paintable){const proof=snapshot.proofs[x.key];if(proof)mark(x.node,proof.status,proof.detail);}
  lastCounts=snapshot.counts;countsOwner=owner;
 }
 function refresh(){
  if(flight)return flight;
  clearTimeout(scheduled);scheduled=0;dirty=false;
  flight=Promise.resolve().then(readProofs).catch(e=>console.warn('[sync badges]',e?.code||e?.name||'read-error')).finally(()=>{flight=null;if(dirty)arm();});return flight;
 }
 function arm(){if(scheduled||flight)return;scheduled=setTimeout(()=>{scheduled=0;void refresh();},240);}
 function schedule(){generation++;dirty=true;arm();}
 function ownBadgeMutation(record){
  // Insertion of a new badge or changes inside it are output, not source data.
  if(record.target.nodeType===1&&record.target.closest('.mf-sync-proof'))return true;
  return record.removedNodes.length===0&&record.addedNodes.length>0&&[...record.addedNodes].every(node=>node.nodeType===1&&node.matches('.mf-sync-proof'));
 }
 function start(){style();for(const id of ['bookingList','searchResults','myfntPaymentsContent','myfntMovementPreviewBody','previewContent']){
  const root=document.getElementById(id);if(root){const o=new MutationObserver(records=>{if(visible(root)&&records.some(r=>!ownBadgeMutation(r)))schedule();});o.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-id','data-myfnt-booking-id','data-myfnt-payment-id']});}}
  for(const event of ['myfnt:sync-command-synced','myfnt:sync-command-failed','myfnt:sync-conflict','myfnt:sync-pulled','myfnt:hydrated','myfnt:local-sync-queued','myfnt:sync-batch-settled','myfnt:finance-data-committed','ozan:auth-changed'])document.addEventListener(event,schedule);
  document.addEventListener('myfnt:window-layer-changed',schedule);document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});document.addEventListener('myfnt:health-closed',schedule);
  schedule();
 }
 window.MyfntSyncBadges=Object.freeze({refresh,schedule,paint,diagnostics:()=>countsOwner===scopeKey(window.OzanScope?.read?.())?Object.fromEntries(Object.entries(lastCounts).map(([k,v])=>[k,{...v}])):{}});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
