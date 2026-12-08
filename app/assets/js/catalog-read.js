/* Tenant-scoped read adapter for actual main IndexedDB V20. Not registered in production until transport is ready. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.MyfntCatalogReadFactory=factory;})(globalThis,function(deps){
'use strict';
const types=['products','addons','booking_items'];
const uid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const id=v=>typeof v==='string'&&uid.test(v);
const active=b=>b&&!b.deleted&&!b.deleted_at&&['active','confirmed','pending','completed'].includes(b.status);
const snap=()=>{const s=deps.scope();if(!id(s?.companyId)||!id(s?.userId)||!s.sessionId)throw Error('CATALOG_SCOPE_MISSING');return {...s};};
const current=s=>{const a=deps.scope();return a?.companyId===s.companyId&&a.userId===s.userId&&a.sessionId===s.sessionId;};
function guard(s,c,flag){if(!current(s)||s.companyId!==c||deps.ready()!==true||deps.allows(flag,c)!==true)throw Error('CATALOG_READ_DISABLED_OR_SCOPE_CHANGED');}
const req=r=>new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error||Error('CATALOG_READ_FAILED'));});
async function read(c,flag,names,fn){const s=snap();guard(s,c,flag);const db=await deps.open();guard(s,c,flag);if(db.version!==20||names.some(n=>!db.objectStoreNames.contains(n)))throw Error('CATALOG_SCHEMA_MISMATCH');
 const tx=db.transaction(names,'readonly');const done=new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error||Error('CATALOG_READ_ABORTED'));tx.onerror=()=>{};});
 // Attach rejection handler immediately: a failed native request also aborts the transaction.
 done.catch(()=>{});
 try{const result=await fn(tx,s);await done;guard(s,c,flag);return result;}catch(e){try{tx.abort()}catch{};try{await done}catch{};throw e;}
}
const checkRows=(rows,c)=>{if(!Array.isArray(rows)||rows.some(r=>r?.company_id!==c))throw Error('CATALOG_TENANT_MISMATCH');return rows;};
async function readDay(c,date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('CATALOG_INVALID_DATE');return read(c,'day_preview',['bookings','booking_items'],async(tx)=>{
 const bookings=checkRows(await req(tx.objectStore('bookings').index('company_date').getAll([c,date])),c).filter(b=>active(b)&&b.event_date===date);
 const idx=tx.objectStore('booking_items').index('company_booking');const sets=await Promise.all(bookings.map(b=>req(idx.getAll([c,b.id]))));
 const items=sets.flatMap((rows,i)=>checkRows(rows,c).filter(r=>r.booking_id===bookings[i].id&&!r.deleted&&!r.deleted_at));return {bookings,items};
 });}
async function readBooking(c,bid,flag='booking_preview'){if(!id(bid)||!['booking_preview','invoice','details'].includes(flag))throw Error('CATALOG_INVALID_BOOKING');return read(c,flag,['bookings','booking_items'],async tx=>{
 const b=await req(tx.objectStore('bookings').get(bid));if(!b||b.company_id!==c)throw Error('CATALOG_BOOKING_NOT_FOUND');
 return checkRows(await req(tx.objectStore('booking_items').index('company_booking').getAll([c,bid])),c).filter(r=>r.booking_id===bid&&!r.deleted&&!r.deleted_at);
 });}
async function list(c,table,withStatus=false){if(!types.slice(0,2).includes(table))throw Error('CATALOG_INVALID_TABLE');return read(c,table,withStatus?[table,'sync_queue']:[table],async(tx,s)=>{const rowsRequest=req(tx.objectStore(table).index('company_id').getAll(c));if(!withStatus)return checkRows(await rowsRequest,c).filter(r=>!r.deleted&&!r.deleted_at);const index=tx.objectStore('sync_queue').index('workspace_status'),workspace=c+':'+s.userId;const [rows,...commands]=await Promise.all([rowsRequest,...['pending','sending','failed','conflict','review_held'].map(status=>req(index.getAll([workspace,status])))]);const priority={review_held:6,conflict:5,failed:4,sending:3,pending:2},byId=new Map();for(const x of commands.flat()){if(x.company_id!==c||x.workspace!==workspace||x.entity_type!==table||!priority[x.status])continue;const old=byId.get(x.entity_id);if(!old||priority[x.status]>priority[old.status])byId.set(x.entity_id,x);}return checkRows(rows,c).filter(r=>!r.deleted&&!r.deleted_at).map(r=>{const command=byId.get(r.id);return {...r,catalogSyncState:command?.status||(Number(r.server_version||0)>0?'synced':'local'),catalogSyncDetail:command?String(command.last_error_code||''):''};});});}
return Object.freeze({readDay,readBooking,list});
});
