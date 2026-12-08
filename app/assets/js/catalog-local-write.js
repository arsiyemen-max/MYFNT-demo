/* Development-only contract. No dispatch; requires verified V20 schema and compatible transport before loading. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.MyfntCatalogLocalWrite=factory();})(globalThis,function(){
'use strict';
const tables=['products','addons','booking_items'],active=new Set(['pending','sending','failed','conflict','review_held']),uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const max=BigInt(Number.MAX_SAFE_INTEGER),fail=code=>{throw Object.assign(new Error(code),{code});};
const id=v=>typeof v==='string'&&uuid.test(v)?v:fail('CATALOG_INVALID_ID');
const catalogNumber=v=>typeof v==='string'&&/^D[1-9]\d{0,17}-[1-9]\d{0,14}$/.test(v);
const price=v=>Number.isSafeInteger(v)&&v>=0?v:fail('CATALOG_INVALID_PRICE');
const text=(v,max,required=false)=>{if(typeof v!=='string')fail('CATALOG_INVALID_TEXT');v=v.trim();if((required&&!v)||Array.from(v).length>max)fail('CATALOG_INVALID_TEXT');return v;};
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)?v:fail('CATALOG_INVALID_IMAGE');
const icon=v=>v==null||v===''?null:typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v)?v:fail('CATALOG_INVALID_ICON');
const bool=v=>typeof v==='boolean'?v:fail('CATALOG_INVALID_BOOLEAN');
const currency=v=>['YER','SAR','USD'].includes(v)?v:fail('CATALOG_INVALID_CURRENCY');
function quantity(v){if(typeof v!=='string'||!/^\d{1,6}(\.\d{1,3})?$/.test(v))fail('CATALOG_INVALID_QUANTITY');const [a,b='']=v.split('.');const q=BigInt(a)*1000n+BigInt(b.padEnd(3,'0'));if(q<=0n||q>999999999n)fail('CATALOG_INVALID_QUANTITY');return {q,value:String(q/1000n)+(q%1000n?'.'+String(q%1000n).padStart(3,'0').replace(/0+$/,''):'')};}
const validBooking=b=>b&&!b.deleted&&['active','confirmed','pending','completed'].includes(b.status);
function total(p,q){const v=(BigInt(price(p))*q+500n)/1000n;if(v>max)fail('CATALOG_TOTAL_OVERFLOW');return Number(v);}
function assertScope(r,c){if(!r||r.company_id!==c)fail('CATALOG_TENANT_MISMATCH');return r;}
function entityKey(c,t,i){return [c,t,i].join('|');}
function plan({scope,flags,companyCurrency,table,entityId,operation,draft,expectedLocalVersion,prior,queue,booking,catalog,occupancy=0,dependentRows=[],opId,stamp}){
 const c=id(scope.companyId),user=id(scope.userId);if(!scope.sessionId)fail('CATALOG_SCOPE_CHANGED');id(entityId);id(opId);if(!tables.includes(table)||!['upsert','delete'].includes(operation))fail('CATALOG_INVALID_COMMAND');if(flags[table==='booking_items'?'details':table]!==true)fail('CATALOG_FEATURE_DISABLED');
 if(prior){assertScope(prior,c);if(prior.id!==entityId||prior.deleted)fail('CATALOG_ENTITY_DELETED');}
 if(!Number.isSafeInteger(expectedLocalVersion)||expectedLocalVersion<0||expectedLocalVersion!==(prior?.local_version??0))fail('CATALOG_LOCAL_VERSION_CONFLICT');
 if(operation==='delete'&&!prior)fail('ENTITY_NOT_FOUND');
 if(draft?.company_id!=null&&draft.company_id!==c||draft?.id!=null&&draft.id!==entityId)fail('CATALOG_TENANT_MISMATCH');
 const key=entityKey(c,table,entityId),live=queue.filter(x=>active.has(x.status));
 if(live.some(x=>x.entity_key!==key||x.company_id!==c||x.workspace!==`${c}:${user}`))fail('CATALOG_QUEUE_SCOPE_MISMATCH');
 if(live.some(x=>x.status!=='pending'||x.attempts!==0||x.local_ack||x.transaction_id))fail('CATALOG_PENDING_UNCERTAIN');
 const base=prior?.server_version??0;if(!Number.isSafeInteger(base)||base<0||live.some(x=>x.base_version!==base))fail('CATALOG_BASE_VERSION_INVALID');
 if(prior&&base===0&&!live.length)fail('CATALOG_LOCAL_ORIGIN_UNVERIFIED');
 let data={id:entityId,company_id:c},parents=[],media=[];
 if(operation==='delete'){
  if(table!=='booking_items'&&base===0&&dependentRows.some(r=>r.company_id===c&&!r.deleted))fail('CATALOG_LOCAL_REFERENCE_EXISTS');
  if(table==='booking_items'&&flags[prior.item_type==='product'?'products':'addons']!==true)fail('CATALOG_FEATURE_DISABLED');
  data={...prior};
 }else if(table!=='booking_items'){
  const cur=currency(companyCurrency);if(draft.currency!=null&&draft.currency!==cur)fail('CATALOG_CURRENCY_MISMATCH');
  const number=prior?.catalog_no??draft.catalog_no;if(prior?.catalog_no!=null&&draft.catalog_no!=null&&draft.catalog_no!==prior.catalog_no)fail('CATALOG_NUMBER_IMMUTABLE');if(number!=null){if(!catalogNumber(number))fail('CATALOG_INVALID_NUMBER');data.catalog_no=number;}
  Object.assign(data,{name:text(draft.name,180,true),icon:icon(draft.icon),currency:cur,enabled:bool(draft.enabled??true)});
  if(table==='products'){
   const category=Object.hasOwn(draft,'category_id')?draft.category_id:prior?.category_id;if(category!==undefined){if(typeof category!=='string'||!/^C[1-5]$/.test(category))fail('CATALOG_INVALID_CATEGORY');data.category_id=category;}
   const limit=draft.daily_booking_limit??null;if(limit!==null&&(!Number.isInteger(limit)||limit<1||limit>10000))fail('CATALOG_INVALID_LIMIT');
   const images=draft.images??[];if(!Array.isArray(images)||images.length>5||new Set(images).size!==images.length)fail('CATALOG_INVALID_IMAGE');media=images.map(hash).filter(h=>!(prior?.images??[]).includes(h));
   Object.assign(data,{description:text(draft.description??'',2000),images:images.slice(),regular_price_minor:price(draft.regular_price_minor),season_price_minor:price(draft.season_price_minor),unit:text(draft.unit,30,true),daily_booking_limit:limit});
  }else{const h=draft.image_sha256==null?null:hash(draft.image_sha256);media=h&&h!==prior?.image_sha256?[h]:[];Object.assign(data,{image_sha256:h,price_minor:price(draft.price_minor)});}
  // Preserve dependencies of superseded, never-attempted commands for images still selected.
  const selected=table==='products'?data.images:(data.image_sha256?[data.image_sha256]:[]);
  media=[...new Set([...media,...live.flatMap(x=>x.catalog_media_hashes??[]).filter(h=>selected.includes(h))])];
  if(media.length&&flags.images!==true)fail('CATALOG_FEATURE_DISABLED');
 }else{
  const kind=draft.item_type,refTable=kind==='product'?'products':kind==='addon'?'addons':fail('CATALOG_INVALID_RELATION');if(flags[refTable]!==true)fail('CATALOG_FEATURE_DISABLED');
  const field=kind==='product'?'product_id':'addon_id',other=kind==='product'?'addon_id':'product_id',ref=id(draft[field]),bid=id(draft.booking_id);if(draft[other]!=null)fail('CATALOG_INVALID_RELATION');
  if(prior&&(prior.booking_id!==bid||prior.item_type!==kind||prior[field]!==ref))fail('CATALOG_RELATION_IMMUTABLE');
  if(!booking||booking.id!==bid)fail('CATALOG_BOOKING_NOT_FOUND');assertScope(booking,c);if(!validBooking(booking))fail('CATALOG_BOOKING_INACTIVE');
  if(!catalog||catalog.id!==ref)fail('CATALOG_REFERENCE_NOT_FOUND');assertScope(catalog,c);if(!prior&&(catalog.deleted||catalog.enabled!==true))fail('CATALOG_REFERENCE_INACTIVE');
  const cur=currency(booking.currency);if(draft.currency!=null&&draft.currency!==cur||prior&&prior.currency!==cur||!prior&&catalog.currency!==cur)fail('CATALOG_CURRENCY_MISMATCH');
  if(!prior&&kind==='product'&&flags.duplicate_check===true&&catalog.daily_booking_limit!=null&&occupancy>=catalog.daily_booking_limit)fail('CATALOG_PRODUCT_DATE_OCCUPIED');
  const q=quantity(draft.quantity),p=price(draft.unit_price_minor),h=prior?prior.image_sha256_snapshot:kind==='product'?catalog.images?.[0]??null:catalog.image_sha256??null;if(h!==null)hash(h);
  Object.assign(data,{booking_id:bid,item_type:kind,product_id:kind==='product'?ref:null,addon_id:kind==='addon'?ref:null,name_snapshot:text(prior?.name_snapshot??catalog.name,180,true),icon_snapshot:icon(prior?prior.icon_snapshot:catalog.icon),image_sha256_snapshot:h,image_name_snapshot:h===null?null:'catalog:'+h,unit:text(prior?.unit??(kind==='product'?catalog.unit:'قطعة'),30,true),quantity:q.value,unit_price_minor:p,total_minor:total(p,q.q),currency:cur,notes:text(draft.notes??'',1000)});
  parents=[entityKey(c,'bookings',bid),entityKey(c,refTable,ref)];
 }
 const supersede=live.map(x=>({...x,status:'superseded',updated_at:stamp}));
 const row={...data,table,id:entityId,company_id:c,local_version:expectedLocalVersion+1,server_version:base,deleted:operation==='delete',updated_at:stamp,created_at:prior?.created_at??stamp};
 if(operation==='delete'){row.deleted_at=stamp;if(table==='booking_items')parents=[entityKey(c,'bookings',prior.booking_id),entityKey(c,prior.item_type==='product'?'products':'addons',prior.product_id??prior.addon_id)];}
 const command=operation==='delete'&&base===0?null:{id:opId,op_id:opId,workspace:`${c}:${user}`,company_id:c,entity_key:key,entity_type:table,entity_id:entityId,operation,payload:operation==='delete'?{id:entityId,company_id:c}:data,base_version:base,status:'pending',attempts:0,created_at:stamp,updated_at:stamp,next_attempt_at:null,last_error:null,catalog_parent_keys:parents,catalog_media_hashes:media};
 return {row,command,supersede,parents,media};
}
/** Called before local booking writes, inside their existing readwrite transaction.
 * Count the union of current and staged reservations because remote booking writes may settle separately. */
async function checkBookingBatch(tx,rows,flagsFor){
 const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('CATALOG_IDB_FAILED'));});
 const get=(t,k)=>req(tx.objectStore(t).get(k)),index=(t,i,k)=>req(tx.objectStore(t).index(i).getAll(k));
 const staged=new Map();for(const row of rows){const key=entityKey(row.company_id,'bookings',row.id);if(staged.has(key))fail('CATALOG_DUPLICATE_BOOKING_BATCH');staged.set(key,row);}
 for(const next of rows){
  const c=next.company_id,bid=next.id,prior=await get('bookings',bid);if(!prior)continue;assertScope(prior,c);
  const changeCurrency=prior.currency!==next.currency,reserve=validBooking(next)&&(!validBooking(prior)||prior.event_date!==next.event_date),checkLimit=reserve&&flagsFor(c)?.duplicate_check===true;
  if(!changeCurrency&&!checkLimit)continue;
  const items=await index('booking_items','company_booking',[c,bid]),seen=new Set();
  for(const item of items){assertScope(item,c);if(item.booking_id!==bid)fail('CATALOG_GROUP_BOOKING_MISMATCH');if(item.deleted)continue;
   if(changeCurrency&&item.currency!==next.currency)fail('CATALOG_BOOKING_CURRENCY_IMMUTABLE');
   if(!checkLimit||item.item_type!=='product')continue;
   const pid=id(item.product_id);if(seen.has(pid))continue;seen.add(pid);
   const product=await get('products',pid);if(!product)fail('CATALOG_REFERENCE_NOT_FOUND');assertScope(product,c);if(product.id!==pid)fail('CATALOG_INVALID_RELATION');
   const limit=product.daily_booking_limit;if(limit==null)continue;if(!Number.isInteger(limit)||limit<1||limit>10000)fail('CATALOG_INVALID_LIMIT');
   const [onDay,linked]=await Promise.all([index('bookings','company_date',[c,next.event_date]),index('booking_items','company_product',[c,pid])]);
   const activeIds=new Set(onDay.filter(r=>r.company_id===c&&validBooking(r)).map(r=>r.id));
   for(const final of staged.values())if(final.company_id===c&&validBooking(final)&&final.event_date===next.event_date)activeIds.add(final.id);
   activeIds.delete(bid);
   const occupancy=new Set(linked.filter(r=>r.company_id===c&&!r.deleted&&r.item_type==='product'&&r.product_id===pid&&activeIds.has(r.booking_id)).map(r=>r.booking_id)).size;
   if(occupancy>=limit)fail('CATALOG_PRODUCT_DATE_OCCUPIED');
  }
 }
}
/** Adapter for the real main IndexedDB. No parallel queue. Caller must supply an approved schema/transport capability. */
// CORE02D: a disable-only intent may follow previously queued detail upserts.
// This is local scheduling metadata; never add it to the wire payload or receipt hash.
function referencesCatalog(q,company,table,entityId){
 if(!['products','addons'].includes(table)||q?.company_id!==company||q.entity_type!=='booking_items'||!active.has(q.status))return false;
 const field=table==='products'?'product_id':'addon_id';
 return q.payload?.[field]===entityId||q.catalog_parent_keys?.includes(entityKey(company,table,entityId))===true;
}
function deferredDisable(q){return q?.catalog_deferred_disable===1&&['products','addons'].includes(q.entity_type)&&q.operation==='upsert'&&Number.isSafeInteger(q.base_version)&&q.base_version>0&&q.payload?.enabled===false&&q.payload?.id===q.entity_id&&q.payload?.company_id===q.company_id&&!q.transaction_id;}
function allowsDeferredParent(parent,detail){return deferredDisable(parent)&&parent.status==='pending'&&parent.attempts===0&&parent.retryable!==false&&!parent.local_ack&&!parent.lease_until&&parent.workspace===detail?.workspace&&referencesCatalog(detail,parent.company_id,parent.entity_type,parent.entity_id);}
function deferDisableBlocked(q,rows){return deferredDisable(q)&&rows.some(x=>referencesCatalog(x,q.company_id,q.entity_type,q.entity_id));}
function canDeferCatalogDisable(prior,command,queue,refs){
 if(!prior||prior.deleted||prior.enabled!==true||!command||command.operation!=='upsert'||!['products','addons'].includes(command.entity_type)||!Number.isSafeInteger(prior.server_version)||prior.server_version<1||command.base_version!==prior.server_version||command.payload?.enabled!==false||command.entity_id!==prior.id||command.company_id!==prior.company_id||queue.some(x=>active.has(x.status))||command.catalog_media_hashes?.length||!refs.length)return false;
 // No other catalog field may change. Uncertain or other-workspace details remain guarded.
 if(refs.some(x=>!referencesCatalog(x,command.company_id,command.entity_type,command.entity_id)||x.workspace!==command.workspace||x.operation!=='upsert'||x.status!=='pending'||x.attempts!==0||x.retryable===false||x.local_ack||x.lease_until))return false;
 const fields=command.entity_type==='products'?['name','icon','currency','description','images','regular_price_minor','season_price_minor','unit','daily_booking_limit','catalog_no','category_id']:['name','icon','currency','image_sha256','price_minor','catalog_no'];
 return fields.every(k=>JSON.stringify(command.payload[k])===JSON.stringify(prior[k]));
}
function repository(deps){
 const capture=()=>{const s=deps.scope();if(!s?.companyId||!s.userId||!s.sessionId)fail('CATALOG_SCOPE_CHANGED');return {...s};};
 const current=s=>{const n=deps.scope();return n?.companyId===s.companyId&&n.userId===s.userId&&n.sessionId===s.sessionId;};
 const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('CATALOG_IDB_FAILED'));});
 async function write(inputs,groupBooking=null,atomic=false){const s=capture();if(deps.transportReady()!==true)fail('CATALOG_TRANSPORT_NOT_READY');if(inputs.some(input=>!tables.includes(input.table)))fail('CATALOG_INVALID_COMMAND');const db=await deps.open();if(!current(s)||deps.transportReady()!==true)fail('CATALOG_SCOPE_CHANGED');
  // A single readwrite transaction serializes booking/catalog/queue reads with writes across tabs.
  const tx=db.transaction([...tables,'bookings','companies','sync_queue'],'readwrite');let problem=null;
  const completion=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(problem||tx.error||Error('CATALOG_TX_ABORTED'));tx.onerror=()=>{};});
  // Observe abort immediately even if an outstanding request is cancelled before its callback.
  completion.catch(()=>{});const checked=r=>Promise.race([req(r),completion.then(()=>{throw Error('CATALOG_TX_ENDED_EARLY');})]);
  const get=(t,k)=>checked(tx.objectStore(t).get(k));const index=(t,i,k)=>checked(tx.objectStore(t).index(i).getAll(k));
  try{
   const results=[],groupCommands=[];
   for(const input of inputs){
   const c=s.companyId,key=entityKey(c,input.table,id(input.entityId));const [prior,queue,company]=await Promise.all([get(input.table,input.entityId),index('sync_queue','entity_key',key),get('companies',c)]);if(!current(s))fail('CATALOG_SCOPE_CHANGED');if(!company||company.id!==c)fail('CATALOG_COMPANY_NOT_FOUND');
   // Keep a deferred disable immutable until ACK; do not coalesce it into a rename/delete.
   let detailRefs=[];
   if(prior&&['products','addons'].includes(input.table)){
    if(queue.some(q=>active.has(q.status)&&deferredDisable(q)))fail('CATALOG_PENDING_DETAIL_DEPENDENCY');
    const unsettled=(await Promise.all([...active].map(status=>index('sync_queue','status',status)))).flat();
    detailRefs=unsettled.filter(q=>referencesCatalog(q,c,input.table,input.entityId));
   }
   const draft=input.draft??{};if(!prior&&input.operation==='upsert'&&input.table!=='booking_items'){
    const limit=deps.limits?.(s)?.[input.table];if(Number.isSafeInteger(limit)&&limit>=0){const rows=await index(input.table,'company_id',c);if(rows.filter(r=>r.company_id===c&&!r.deleted&&!r.deleted_at).length>=limit)fail(input.table==='products'?'CATALOG_PRODUCTS_LIMIT_REACHED':'CATALOG_ADDONS_LIMIT_REACHED');}
   }if(input.operation==='upsert'&&input.table!=='booking_items'){const number=prior?.catalog_no??draft.catalog_no;if(number!=null&&!prior?.catalog_no){if(!catalogNumber(number))fail('CATALOG_INVALID_NUMBER');const peers=await index(input.table,'company_id',c);if(peers.some(r=>r.company_id===c&&r.id!==input.entityId&&r.catalog_no===number))fail('CATALOG_DUPLICATE_NUMBER');}const nameKey=v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase();const keyName=nameKey(draft.name);if(keyName&&(!prior||nameKey(prior.name)!==keyName)){const peers=await index(input.table,'company_id',c);if(peers.some(r=>r.company_id===c&&r.id!==input.entityId&&!r.deleted&&!r.deleted_at&&nameKey(r.name)===keyName))fail('CATALOG_DUPLICATE_NAME');}}if(groupBooking!==null&&(input.operation==='delete'?prior?.booking_id:draft.booking_id)!==groupBooking)fail('CATALOG_GROUP_BOOKING_MISMATCH');let booking=null,catalog=null,occupancy=0,dependentRows=[];
   if(input.operation==='delete'&&input.table!=='booking_items'&&prior?.server_version===0)dependentRows=await index('booking_items',input.table==='products'?'company_product':'company_addon',[c,input.entityId]);
   if(input.table==='booking_items'&&input.operation==='upsert'){
    const kind=draft.item_type,t=kind==='product'?'products':kind==='addon'?'addons':fail('CATALOG_INVALID_RELATION');const ref=id(kind==='product'?draft.product_id:draft.addon_id);[booking,catalog]=await Promise.all([get('bookings',id(draft.booking_id)),get(t,ref)]);
    if(booking?.company_id===c&&catalog?.company_id===c&&kind==='product'&&!prior&&catalog.daily_booking_limit!=null){const [onDay,linked]=await Promise.all([index('bookings','company_date',[c,booking.event_date]),index('booking_items','company_product',[c,ref])]);const activeIds=new Set(onDay.filter(x=>x.company_id===c&&x.id!==booking.id&&validBooking(x)).map(x=>x.id));occupancy=new Set(linked.filter(x=>x.company_id===c&&!x.deleted&&x.item_type==='product'&&x.product_id===ref&&activeIds.has(x.booking_id)).map(x=>x.booking_id)).size;}
   }
   if(!current(s)||deps.transportReady()!==true)fail('CATALOG_SCOPE_CHANGED');const p=plan({...input,scope:s,flags:deps.flags(s),companyCurrency:company.currency,prior,queue,booking,catalog,occupancy,dependentRows,opId:deps.uuid(),stamp:deps.now()});
   if(detailRefs.length){if(!canDeferCatalogDisable(prior,p.command,queue,detailRefs))fail('CATALOG_PENDING_DETAIL_DEPENDENCY');p.command.catalog_deferred_disable=1;}
   const writes=p.supersede.map(cmd=>checked(tx.objectStore('sync_queue').put(cmd)));writes.push(checked(tx.objectStore(input.table).put(p.row)));if(p.command)writes.push(checked(tx.objectStore('sync_queue').add(p.command)));await Promise.all(writes);
   results.push({row:p.row,commandId:p.command?.id??null});if(p.command)groupCommands.push(p.command);
   }
   if(atomic&&groupCommands.length){const tid=id(deps.uuid()),members=groupCommands.map(c=>c.id);if(members.includes(tid))fail('CATALOG_INVALID_GROUP');for(const c of groupCommands)await checked(tx.objectStore('sync_queue').put({...c,transaction_id:tid,catalog_group_booking:groupBooking,catalog_group_members:members}));}
   await completion;if(!current(s))return {committed:true,scopeChanged:true};return groupBooking===null?{committed:true,...results[0]}:{committed:true,results};
  }catch(e){problem=e;try{tx.abort();}catch{}try{await completion;}catch{}throw e;}
 }
 // Group is atomic on the device only. Existing transport remains singleton; no false server ACK.
 function save(input){return write([input]);}
 function saveMany(bookingId,inputs){id(bookingId);if(!Array.isArray(inputs)||inputs.length<1||inputs.length>100||inputs.some(x=>!x||x.table!=='booking_items')||new Set(inputs.map(x=>id(x.entityId))).size!==inputs.length)fail('CATALOG_INVALID_GROUP');return write(inputs,bookingId);}
 function saveAtomicMany(bookingId,inputs){id(bookingId);if(!Array.isArray(inputs)||inputs.length<1||inputs.length>100||inputs.some(x=>!x||x.table!=='booking_items')||new Set(inputs.map(x=>id(x.entityId))).size!==inputs.length)fail('CATALOG_INVALID_GROUP');return write(inputs,bookingId,true);}
 // Financial edit is a separate contract; never silently route it through
 // the old detail-only writer or send it through the creation-only dispatcher.
 async function saveFinancialEdit(bookingId,inputs,options){
  id(bookingId);const s=capture();if(deps.detailEditReady?.()!==true||deps.transportReady()!==true)fail('DETAIL_EDIT_NOT_READY');
  const db=await deps.open();const live=()=>current(s)&&deps.detailEditReady?.()===true&&deps.transportReady()===true;
  if(!live())fail('CATALOG_SCOPE_CHANGED');
  const tx=db.transaction(['bookings','booking_items','products','addons','payments','booking_audit','sync_queue','local_meta'],'readwrite');
  let problem;const completion=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(problem||tx.error||Error('CATALOG_TX_ABORTED'));tx.onerror=()=>{};});completion.catch(()=>{});
  const checked=r=>Promise.race([req(r),completion.then(()=>{throw Error('CATALOG_TX_ENDED_EARLY');})]);
  try{const result=await stageFinancialEdit(tx,{bookingId,inputs,options,scope:s,current:live,flags:()=>deps.flags(s),uuid:deps.uuid,stamp:deps.now(),pricing:deps.pricing,request:checked,prepareBooking:deps.prepareBooking,validateEditCommands:deps.validateEditCommands});await completion;return {...result,committed:true,scopeChanged:!live()};}
  catch(e){problem=e;try{tx.abort();}catch{}try{await completion;}catch{}throw e;}
 }
 return {save,saveMany,saveAtomicMany,saveFinancialEdit};
}

/** RC216 stage 4: build mixed-creation item writes inside the caller's existing
 * readwrite transaction. No nested transaction, no independent catalog group. */
async function stageCreationItems(tx,{booking,draft,scope,flagsFor,current,uuid,stamp,transactionId,groupTypes,groupOrder,pricing}){
 const c=id(scope.companyId);id(scope.userId);id(transactionId);if(!current()||!scope.sessionId||!validBooking(booking)||booking.company_id!==c||!Array.isArray(draft?.rows)||draft.rows.length<1||draft.rows.length>100||draft.owner!==JSON.stringify([scope.companyId,scope.userId,scope.sessionId])||draft.date!==booking.event_date||draft.currency!==booking.currency||draft.base_minor!==booking.creation_base_minor||typeof pricing?.calculate!=='function')fail('CATALOG_INVALID_CREATION_DRAFT');
 const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('CATALOG_IDB_FAILED'));});
 const get=(t,k)=>req(tx.objectStore(t).get(k)),index=(t,i,k)=>req(tx.objectStore(t).index(i).getAll(k));
 const verify=rows=>{const totals=pricing.calculate(booking.creation_base_minor,booking.surcharge_minor,booking.discount_minor,rows,booking.currency);if(totals.agreed_total_minor!==booking.agreed_total_minor||booking.amount_minor!==booking.agreed_total_minor||!Number.isSafeInteger(booking.paid_minor)||booking.paid_minor<0||booking.paid_minor>booking.agreed_total_minor)fail('CATALOG_CREATION_TOTAL_MISMATCH');};
 verify(draft.rows);
 if(await get('bookings',booking.id))fail('CATALOG_CREATION_BOOKING_EXISTS');
 const plans=[],refs=new Map(),seen=new Set();let onDay=null;
 for(const item of draft.rows){
  const iid=id(item.id),kind=item.item_type,t=kind==='product'?'products':kind==='addon'?'addons':fail('CATALOG_INVALID_RELATION'),rid=id(kind==='product'?item.product_id:item.addon_id),key=entityKey(c,'booking_items',iid);
  if(seen.has(iid)||item.company_id!=null&&item.company_id!==c||item.booking_id!=null&&item.booking_id!==booking.id)fail('CATALOG_INVALID_CREATION_DRAFT');seen.add(iid);
  const [prior,queued]=await Promise.all([get('booking_items',iid),index('sync_queue','entity_key',key)]);
  if(prior||queued.length)fail('CATALOG_CREATION_ITEM_EXISTS');
  const rk=t+'|'+rid;let evidence=refs.get(rk);
  if(!evidence){const catalog=await get(t,rid);let occupancy=0;const flags=flagsFor();
   if(catalog&&catalog.company_id===c&&kind==='product'&&flags.duplicate_check===true&&catalog.daily_booking_limit!=null){
    if(!onDay)onDay=new Set((await index('bookings','company_date',[c,booking.event_date])).filter(b=>b.company_id===c&&b.id!==booking.id&&validBooking(b)).map(b=>b.id));
    const linked=await index('booking_items','company_product',[c,rid]);occupancy=new Set(linked.filter(x=>x.company_id===c&&!x.deleted&&x.item_type==='product'&&x.product_id===rid&&onDay.has(x.booking_id)).map(x=>x.booking_id)).size;
   }evidence={catalog,occupancy};refs.set(rk,evidence);
  }
  if(!current())fail('CATALOG_SCOPE_CHANGED');
  if(evidence.catalog?.deleted_at)fail('CATALOG_REFERENCE_INACTIVE');
  const p=plan({scope,flags:flagsFor(),companyCurrency:booking.currency,table:'booking_items',entityId:iid,operation:'upsert',draft:{...item,booking_id:booking.id},expectedLocalVersion:0,prior:null,queue:[],booking,catalog:evidence.catalog,occupancy:evidence.occupancy,opId:uuid(),stamp});
  for(const field of ['name_snapshot','icon_snapshot','image_sha256_snapshot','unit','quantity','unit_price_minor','total_minor','currency','notes'])if((item[field]??null)!==(p.row[field]??null))fail('CATALOG_CREATION_SNAPSHOT_CHANGED');
  plans.push(p);
 }
 verify(plans.map(p=>p.row));if(!current())fail('CATALOG_SCOPE_CHANGED');
 for(const p of plans){
  if(flagsFor().details!==true||flagsFor()[p.row.item_type==='product'?'products':'addons']!==true)fail('CATALOG_FEATURE_DISABLED');
  // add, never put: a UUID collision must abort the caller's ENTIRE transaction.
  await req(tx.objectStore('booking_items').add(p.row));
  await req(tx.objectStore('sync_queue').add({...p.command,transaction_id:transactionId,group_types:groupTypes.slice(),queue_group_order:groupOrder,creation_details_contract:1}));
 }
 if(!current())fail('CATALOG_SCOPE_CHANGED');return plans.length;
}

/** A new financial detail group: all local writes and its immutable intent in
 * one IDB transaction. Caller must own the transaction and abort on error. */
async function stageFinancialEdit(tx,{bookingId,inputs,options,scope,current,flags,uuid,stamp,pricing,request,prepareBooking,validateEditCommands}){
 const c=id(scope.companyId),u=id(scope.userId),bid=id(bookingId);if(!scope.sessionId||!current()||typeof pricing?.calculateEdit!=='function'||typeof prepareBooking!=='function')fail('DETAIL_EDIT_NOT_READY');
 if(!Array.isArray(inputs)||!inputs.length||inputs.length>100||inputs.some(x=>x?.table!=='booking_items')||new Set(inputs.map(x=>id(x.entityId))).size!==inputs.length)fail('CATALOG_INVALID_GROUP');
 if(options?.baseline!=='preserve_current_agreement')fail('DETAIL_EDIT_BASELINE_REQUIRED');const reason=text(options.reason,1000,true);
 const get=(t,k)=>request(tx.objectStore(t).get(k)),idx=(t,i,k)=>request(tx.objectStore(t).index(i).getAll(k));
 const [booking,allItems,payments,workspaceQueue]=await Promise.all([get('bookings',bid),idx('booking_items','company_booking',[c,bid]),idx('payments','company_booking',[c,bid]),idx('sync_queue','workspace',`${c}:${u}`)]);
 if(!validBooking(booking)||booking.company_id!==c||!Number.isSafeInteger(booking.server_version)||booking.server_version<1||!Number.isSafeInteger(booking.local_version??0)||(booking.local_version??0)!==options.expectedBookingLocalVersion||booking.server_version!==options.expectedBookingServerVersion||booking.agreed_total_minor!==options.expectedTotalMinor||booking.amount_minor!==booking.agreed_total_minor)fail('DETAIL_EDIT_STALE_BOOKING');
 const related=cmd=>cmd.entity_type==='bookings'&&cmd.entity_id===bid||cmd.payload?.booking_id===bid||cmd.queue_booking_id===bid||cmd.entity_type==='payment_audit'&&payments.some(p=>p.id===cmd.payload?.payment_id)||['payments','payment_audit'].includes(cmd.entity_type)&&!cmd.payload?.booking_id&&!cmd.queue_booking_id;
 const pending=workspaceQueue.filter(x=>active.has(x.status)&&related(x));
 if(pending.length)return coalesceFinancialEdit(tx,{bookingId,inputs,options,scope,current,flags,uuid,stamp,pricing,request,prepareBooking,validateEditCommands,booking,allItems,payments,workspaceQueue,pending});
 const before=allItems.filter(x=>!x.deleted&&!x.deleted_at);if(before.some(x=>x.company_id!==c||x.booking_id!==bid||!Number.isSafeInteger(x.server_version)||x.server_version<1))fail('DETAIL_EDIT_UNVERIFIED_ITEM');
 const keys=[entityKey(c,'bookings',bid),...allItems.map(x=>entityKey(c,'booking_items',x.id)),...payments.map(x=>entityKey(c,'payments',x.id))];
 for(const k of new Set(keys))if((await idx('sync_queue','entity_key',k)).some(x=>active.has(x.status)))fail('DETAIL_EDIT_PENDING_MUTATION');
 const final=new Map(before.map(x=>[x.id,x])),plans=[],originalItems=[];
 for(const input of inputs){const iid=id(input.entityId),prior=await get('booking_items',iid),draft=input.draft??{},queue=await idx('sync_queue','entity_key',entityKey(c,'booking_items',iid));
  if(queue.some(x=>active.has(x.status))||prior&&(prior.company_id!==c||prior.booking_id!==bid||prior.deleted||prior.deleted_at))fail('DETAIL_EDIT_PENDING_MUTATION');
  originalItems.push({id:iid,row:prior?{...prior}:null});
  if((input.operation==='delete'?prior?.booking_id:draft.booking_id)!==bid)fail('CATALOG_GROUP_BOOKING_MISMATCH');
  let catalog=null,occupancy=0;if(input.operation==='upsert'){const kind=draft.item_type,t=kind==='product'?'products':kind==='addon'?'addons':fail('CATALOG_INVALID_RELATION'),rid=id(kind==='product'?draft.product_id:draft.addon_id);catalog=await get(t,rid);
   if((await idx('sync_queue','entity_key',entityKey(c,t,rid))).some(x=>active.has(x.status)))fail('DETAIL_EDIT_PENDING_REFERENCE');if(!catalog||catalog.deleted_at||!Number.isSafeInteger(catalog.server_version)||catalog.server_version<1)fail('DETAIL_EDIT_UNVERIFIED_REFERENCE');
   if(!prior&&kind==='product'&&catalog.daily_booking_limit!=null&&flags().duplicate_check===true){const [day,linked]=await Promise.all([idx('bookings','company_date',[c,booking.event_date]),idx('booking_items','company_product',[c,rid])]);const ids=new Set(day.filter(x=>x.company_id===c&&x.id!==bid&&validBooking(x)).map(x=>x.id));occupancy=new Set(linked.filter(x=>x.company_id===c&&!x.deleted&&!x.deleted_at&&ids.has(x.booking_id)).map(x=>x.booking_id)).size;}
  }
  if(!current())fail('CATALOG_SCOPE_CHANGED');const p=plan({...input,scope,flags:flags(),companyCurrency:booking.currency,prior,queue,booking,catalog,occupancy,opId:uuid(),stamp});if(!p.command||p.supersede.length)fail('DETAIL_EDIT_PENDING_MUTATION');
  if(input.operation==='delete'){final.delete(iid);p.command.payload={id:iid,company_id:c,booking_id:bid};}else final.set(iid,p.row);plans.push(p);
 }
 const totals=pricing.calculateEdit(before,[...final.values()],booking.agreed_total_minor,booking.paid_minor,booking.currency);
 const next=prepareBooking({...booking,amount_minor:totals.agreed_total_minor,agreed_total_minor:totals.agreed_total_minor,local_version:(booking.local_version??0)+1,local_updated_at:stamp});
 if(next.id!==bid||next.company_id!==c||next.paid_minor!==booking.paid_minor||next.server_version!==booking.server_version||next.amount_minor!==totals.agreed_total_minor||next.agreed_total_minor!==totals.agreed_total_minor)fail('DETAIL_EDIT_INVALID_BOOKING');
 const auditId=id(uuid()),tid=id(uuid()),audit={id:auditId,company_id:c,booking_id:bid,action:'details_edit',reason,pricing_baseline:'preserve_current_agreement',previous_total_minor:totals.previous_total_minor,new_total_minor:totals.agreed_total_minor,details_delta_minor:totals.delta_minor,changed_fields:['amount_minor','booking_items'],before_json:{agreed_total_minor:totals.previous_total_minor},after_json:{agreed_total_minor:totals.agreed_total_minor,details_delta_minor:totals.delta_minor},happened_at:stamp,source:'offline_demo'};
 const command=(t,e,p,b)=>{const op=id(uuid());return {id:op,op_id:op,workspace:`${c}:${u}`,company_id:c,entity_key:entityKey(c,t,e),entity_type:t,entity_id:e,operation:'upsert',payload:p,base_version:b,status:'pending',attempts:0,created_at:stamp,updated_at:stamp,next_attempt_at:null,last_error:null};};
 // Only send financial intent, never overwrite unrelated server payload fields.
 const cmds=[command('bookings',bid,{id:bid,company_id:c,detail_edit_intent:1,amount_minor:totals.agreed_total_minor,agreed_total_minor:totals.agreed_total_minor},booking.server_version),...plans.map(x=>x.command),command('booking_audit',auditId,audit,0)];
 if(new Set(cmds.map(x=>x.id)).size!==cmds.length||cmds.some(x=>x.id===tid))fail('CATALOG_INVALID_GROUP');
 if(typeof validateEditCommands==='function')validateEditCommands(cmds);const groupTypes=cmds.map(x=>x.entity_type);if(!current())fail('CATALOG_SCOPE_CHANGED');
 await request(tx.objectStore('bookings').put(next));for(const p of plans)await request(tx.objectStore('booking_items').put(p.row));
 await request(tx.objectStore('booking_audit').add({...audit,table:'booking_audit',server_version:0,local_version:1}));
 const ws=`${c}:${u}`,clockId='sync-group-clock:'+ws,clock=await get('local_meta',clockId),prior=Number(clock?.value||0),order=Math.max(Date.parse(stamp),Number.isSafeInteger(prior)?prior+1:0);if(!Number.isSafeInteger(order)||order<1)fail('DETAIL_EDIT_INVALID_CLOCK');
 await request(tx.objectStore('local_meta').put({id:clockId,workspace:ws,value:order,updated_at:stamp}));
 const original={schema:1,booking_id:bid,company_id:c,server_version:booking.server_version,agreed_total_minor:booking.agreed_total_minor,paid_minor:booking.paid_minor,currency:booking.currency,items:originalItems};
 for(const cmd of cmds)await request(tx.objectStore('sync_queue').add({...cmd,transaction_id:tid,group_types:groupTypes,queue_group_order:order,detail_edit_contract:1,...(cmd.entity_type==='bookings'?{detail_edit_original:original}:{})}));
 if(!current())fail('CATALOG_SCOPE_CHANGED');return {transaction_id:tid,pricing:totals,results:plans.map(p=>({row:p.row,commandId:p.command.id}))};
}
/** Rebase only a never-attempted local edit on its exact pre-edit evidence.
 * The old and replacement intents are changed inside the SAME IDB transaction.
 * Sending/failed/conflict/recovered groups are immutable even if offline. */
async function coalesceFinancialEdit(tx,ctx){
 const {bookingId:bid,inputs,options,scope,current,flags,uuid,stamp,pricing,request,prepareBooking,validateEditCommands,booking,allItems,payments,workspaceQueue,pending}=ctx,c=scope.companyId,ws=`${c}:${scope.userId}`;
 const get=(t,k)=>request(tx.objectStore(t).get(k)),idx=(t,i,k)=>request(tx.objectStore(t).index(i).getAll(k));
 const blocked=()=>fail('DETAIL_EDIT_PENDING_MUTATION');
 const b=pending.find(x=>x.entity_type==='bookings'&&x.entity_id===bid),tid=b?.transaction_id;
 if(!tid||typeof validateEditCommands!=='function')blocked();id(tid);
 const group=workspaceQueue.filter(x=>x.transaction_id===tid),groupIds=new Set(group.map(x=>x.id));
 if(group.length!==pending.length||group.length<3||group.length>102||groupIds.size!==group.length||pending.some(x=>!groupIds.has(x.id))||group.some(x=>x.status!=='pending'||x.attempts!==0||x.local_ack||x.lease_until||x.sending_at||x.detail_edit_contract!==1||x.creation_details_contract!=null||x.company_id!==c||x.workspace!==ws||x.queue_group_order!==b.queue_group_order||JSON.stringify([...(x.group_types||[])].sort())!==JSON.stringify(group.map(q=>q.entity_type).sort())))blocked();
 validateEditCommands(group);
 const a=group.find(x=>x.entity_type==='booking_audit'),members=group.filter(x=>x.entity_type==='booking_items'),o=b.detail_edit_original;
 if(!a||!o||o.schema!==1||o.booking_id!==bid||o.company_id!==c||o.server_version!==booking.server_version||b.base_version!==booking.server_version||o.agreed_total_minor!==a.payload.previous_total_minor||o.paid_minor!==booking.paid_minor||o.currency!==booking.currency||b.payload.agreed_total_minor!==booking.agreed_total_minor||!Array.isArray(o.items)||o.items.length!==members.length)blocked();
 const original=new Map(o.items.map(x=>[id(x.id),x.row]));if(original.size!==members.length)blocked();
 const currentItems=new Map(allItems.map(x=>[x.id,x])),desired=new Map(),affected=new Map(),priorVersions=new Map();
 // Verify the audit and every locally projected item still match the unsent intent.
 const audit=await get('booking_audit',a.entity_id);if(!audit||audit.company_id!==c||audit.server_version!==0||Object.entries(a.payload).some(([k,v])=>JSON.stringify(audit[k])!==JSON.stringify(v)))blocked();
 for(const q of members){const x=currentItems.get(q.entity_id),base=original.get(q.entity_id);if(!original.has(q.entity_id)||!x||x.company_id!==c||x.booking_id!==bid||x.server_version!==q.base_version||!Number.isSafeInteger(x.local_version)||x.local_version<1||(base===null)!==(q.base_version===0)||base&&(base.id!==x.id||base.company_id!==c||base.booking_id!==bid||base.server_version!==q.base_version||base.deleted||base.deleted_at||!Number.isSafeInteger(base.local_version??0)||(base.local_version??0)>=x.local_version))blocked();
  if(q.operation==='delete'?!x.deleted:x.deleted||x.deleted_at||Object.entries(q.payload).some(([k,v])=>JSON.stringify(x[k])!==JSON.stringify(v)))blocked();
  affected.set(x.id,base);priorVersions.set(x.id,x.local_version);
  desired.set(x.id,{table:'booking_items',entityId:x.id,operation:q.operation,expectedLocalVersion:base?x.local_version:0,...(q.operation==='upsert'?{draft:q.payload}:{})});
 }
 // Check actual local versions from the editor, not the restored baseline.
 for(const input of inputs){const iid=id(input.entityId),x=await get('booking_items',iid);if((x?.local_version??0)!==input.expectedLocalVersion)fail('CATALOG_LOCAL_VERSION_CONFLICT');
  if(x&&(x.company_id!==c||x.booking_id!==bid))blocked();
  if(x&&input.operation==='upsert'){const d=input.draft||{};if(d.booking_id!==bid||d.item_type!==x.item_type||(d.product_id??null)!==(x.product_id??null)||(d.addon_id??null)!==(x.addon_id??null))fail('CATALOG_RELATION_IMMUTABLE');}
  if(!affected.has(iid)){if(x&&(x.deleted||x.deleted_at||x.server_version<1))blocked();desired.set(iid,input);continue;}
  const base=affected.get(iid);if(input.operation==='delete'&&base===null){desired.delete(iid);continue;}
  desired.set(iid,{...input,expectedLocalVersion:base?x.local_version:0});
 }
 if(desired.size>100)fail('CATALOG_INVALID_GROUP');
 const reason=text(`${a.payload.reason}\n${options.reason}`,1000,true);
 // Check cross-workspace/other pending intents before removing the old group.
 const keys=[entityKey(c,'bookings',bid),entityKey(c,'booking_audit',a.entity_id),...allItems.map(x=>entityKey(c,'booking_items',x.id)),...inputs.map(x=>entityKey(c,'booking_items',x.entityId)),...payments.map(x=>entityKey(c,'payments',x.id))];
 for(const k of new Set(keys))if((await idx('sync_queue','entity_key',k)).some(x=>active.has(x.status)&&!groupIds.has(x.id)))blocked();
 // Prove the restored base and current projection produce exactly the original
 // audit delta before writing anything. This also catches malformed evidence.
 const oldItems=allItems.filter(x=>!x.deleted&&!x.deleted_at&&!affected.has(x.id)).concat([...affected.values()].filter(Boolean));
 const newItems=allItems.filter(x=>!x.deleted&&!x.deleted_at);
 const proven=pricing.calculateEdit(oldItems,newItems,o.agreed_total_minor,o.paid_minor,o.currency);
 if(proven.agreed_total_minor!==booking.agreed_total_minor||proven.delta_minor!==a.payload.details_delta_minor)blocked();
 if(!current())fail('CATALOG_SCOPE_CHANGED');
 const restored=prepareBooking({...booking,amount_minor:o.agreed_total_minor,agreed_total_minor:o.agreed_total_minor});
 await request(tx.objectStore('bookings').put(restored));
 for(const [iid,base] of affected){if(base)await request(tx.objectStore('booking_items').put({...base,local_version:priorVersions.get(iid)}));else await request(tx.objectStore('booking_items').delete(iid));}
 await request(tx.objectStore('booking_audit').delete(a.entity_id));for(const q of group)await request(tx.objectStore('sync_queue').delete(q.id));
 if(!current())fail('CATALOG_SCOPE_CHANGED');
 if(!desired.size){
  // Only locally created, never-transmitted details were added and removed.
  // The remote agreement did not change; do not manufacture a financial audit.
  const next=prepareBooking({...restored,local_version:(booking.local_version??0)+1,local_updated_at:stamp});await request(tx.objectStore('bookings').put(next));
  if(!current())fail('CATALOG_SCOPE_CHANGED');return {transaction_id:null,pricing:pricing.calculateEdit(oldItems,oldItems,o.agreed_total_minor,o.paid_minor,o.currency),results:[],cancelledUnsent:true};
 }
 const result=await stageFinancialEdit(tx,{...ctx,inputs:[...desired.values()],options:{...options,reason,expectedTotalMinor:o.agreed_total_minor}});
 // A new local-only row recreated during coalescing must not reuse an old UI version.
 for(const entry of result.results){const iid=entry.row.id,version=priorVersions.get(iid);if(affected.has(iid)&&affected.get(iid)===null&&version>=entry.row.local_version){entry.row={...entry.row,local_version:version+1};await request(tx.objectStore('booking_items').put(entry.row));}}
 if(!current())fail('CATALOG_SCOPE_CHANGED');return {...result,replacedUnsent:tid};
}

return {plan,repository,quantity,total,entityKey,checkBookingBatch,stageCreationItems,stageFinancialEdit,referencesCatalog,deferredDisable,allowsDeferredParent,deferDisableBlocked,canDeferCatalogDisable};
});
