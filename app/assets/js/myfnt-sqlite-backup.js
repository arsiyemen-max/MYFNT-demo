/*
 * MYFNT RC81 — محرك موحّد للنسخ الكامل والاستعادة الكاملة.
 * المصدر: IndexedDB الحقيقي بجميع مخازنه + مخزن الوسائط + مفاتيح إعدادات التشغيل المحلية.
 * استثناء الاستعادة: سجلات المستخدمين المخصصة للمصادقة، ومفاتيح الجلسات والثيم وCSS.
 * الاستعادة: معاينة وفحص SHA-256، ثم استبدال كامل لكل مخزن داخل معاملة IndexedDB واحدة.
 * مهم: IndexedDB لا يدعم معاملة ذرية مشتركة بين قاعدتي البيانات؛ لذلك توجد خطة تراجع
 * في الذاكرة عند فشل التنفيذ الاعتيادي، ولا يجوز الادعاء بالحماية من إغلاق المتصفح القسري.
 */
(()=>{'use strict';
const $=id=>document.getElementById(id), MAIN='myfnt-local-3.1', MEDIA=window.MyfntMedia?.dbName||'myfnt-media-v1';
const RECOVERY_KEY='myfnt.restore.guard.v1';
const RESCUE_DB='myfnt-restore-rescue-v1',RESCUE_STORE='baseline';
const MAGIC='MYFNT_SQLITE_FULL_V1', CDN='https://cdn.jsdelivr.net/npm/sql.js@1.13.0/dist/';
const txt=new TextEncoder(), dec=new TextDecoder();
// تعيين الجهاز الرئيسي تفضيل أمني خاص بالجهاز نفسه؛ لا يُصدر ولا يُستبدل عند الاستعادة.
// كذلك تُستثنى بيانات المصادقة والجلسات والمظهر كما في العقد السابق.
const EXCEPTION=/restore\.guard|auth|session|token|password|passwd|secret|credential|otp|theme|css|font|appearance|dark.?mode|light.?mode|contrast|accent|palette|color.?scheme|device\.id|device\.name|primary[-.]device|initial.password/i;
const APP_KEY=/^(ozan[.:]|myfnt[.:]|mf[.:])/i;
const SECURITY_STORES=new Set(['users']);
const READ_JOURNAL_ID='__myfnt_atomic_read_journal_v1__';
const portableMainVersion=v=>v===19?18:v;
const CATALOG_STORES=['products','addons','booking_items'];
// Called only after the original file manifest and all hashes have been verified.
// Never disguise a partial V20 archive as a legacy one.
function normalizeCatalogArchive(data){
 const expected=window.MyfntLocal?.expectedStores?.();
 if(!expected||!CATALOG_STORES.every(n=>expected.includes(n)))throw Error('مخطط الأصناف غير متاح');
 if(data.versions?.main===20)return false;
 if(data.versions?.main!==18)throw Error('إصدار النسخة غير مدعوم');
 const legacy=expected.filter(n=>!CATALOG_STORES.includes(n));
 if(!data.main||Object.keys(data.main).length!==legacy.length||legacy.some(n=>!Object.hasOwn(data.main,n)))throw Error('بنية النسخة القديمة غير مطابقة');
 if((data.main.sync_queue||[]).some(r=>CATALOG_STORES.includes(r?.value?.entity_type)))throw Error('نسخة قديمة تحتوي أوامر أصناف غير متوافقة');
 for(const name of CATALOG_STORES)data.main[name]=[];
 data.versions={...data.versions,main:20};return true;
}
function rejectLegacyCatalogLoss(target,current){
 if(!target.legacyCatalogArchive)return;
 if(CATALOG_STORES.some(n=>(current.main[n]||[]).length)||
    (current.main.sync_queue||[]).some(r=>CATALOG_STORES.includes(r?.value?.entity_type))||
    (current.main.entity_tombstones||[]).some(r=>CATALOG_STORES.includes(r?.value?.entity_type))||
    (current.media.media||[]).some(r=>String(r?.value?.name||'').startsWith('catalog:')||String(r?.key||'').includes('catalog:')))
   throw Error('النسخة القديمة لا تحتوي بيانات الأصناف الحالية؛ أُوقف الاستبدال لحمايتها.');
}
// Validate archive primary keys before building any relationship maps, including on export.
function verifyArchiveKeys(data){
 for(const db of ['main','media'])for(const [name,rows] of Object.entries(data[db])){
  if(!Array.isArray(rows))throw Error('مخزن غير صالح: '+name);
  const seen=new Set(),field=db==='main'&&name==='snapshots'?'workspace':'id';
  for(const row of rows){
   if(!row||!row.value||typeof row.key!=='string'||!row.key||row.value[field]!==row.key||seen.has(row.key))throw Error('مفتاح أساسي غير مطابق أو مكرر: '+name);
   seen.add(row.key);
  }
 }
}
// Compare relationship fields of queued detail upserts to their durable rows, not display labels.
function verifyDetailCommandLinks(data){
 const items=new Map(data.main.booking_items.map(r=>[r.key,r.value]));
 const active=new Set(['pending','sending','failed','conflict','review_held']);
 for(const {value:q} of data.main.sync_queue||[]){
  if(q.entity_type!=='booking_items'||!active.has(q.status))continue;
  const item=items.get(q.entity_id),p=q.payload;
  if(!item||!p||q.id!==q.op_id||q.company_id!==item.company_id||p.id!==item.id||p.company_id!==item.company_id||q.entity_key!==item.company_id+'|booking_items|'+item.id||!['upsert','delete'].includes(q.operation)||item.deleted!==(q.operation==='delete'))throw Error('أمر تفاصيل غير مرتبط بمعرف السجل الأصلي');
  if(q.operation==='upsert'&&['booking_id','item_type','product_id','addon_id','currency'].some(k=>(p[k]??null)!==(item[k]??null)))throw Error('علاقات أمر التفاصيل لا تطابق المعرفات المحفوظة');
 }
}
function verifyCatalogRows(data){
 const companies=new Set(data.main.companies.map(r=>r.value.id));
 for(const {value:r} of data.main.company_settings||[]){const a=r?.profile_snapshot?.productCategories;if(a!==undefined&&(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).length!==5||!['C1','C2','C3','C4','C5'].every(k=>typeof a[k]==='string'&&a[k].trim()&&Array.from(a[k]).length<=60)))throw Error('تعريف فئات المنتجات غير صالح');const ui=r?.profile_snapshot?.catalogUi;if(ui!==undefined&&(!ui||typeof ui!=='object'||Array.isArray(ui)||Object.keys(ui).length!==2||typeof ui.products!=='boolean'||typeof ui.addons!=='boolean'))throw Error('إعدادات عرض التفاصيل غير صالحة');}
 const maps=Object.fromEntries(['bookings','products','addons'].map(n=>[n,new Map(data.main[n].map(r=>[r.value.id,r.value]))]));
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
 const validPrice=v=>Number.isSafeInteger(v)&&v>=0, numbers=new Set();
 for(const n of CATALOG_STORES)for(const {key,value:r} of data.main[n]){
  if(!r||!uuid.test(r.id)||key!==r.id||!companies.has(r.company_id))throw Error('معرف أو شركة صنف غير صالح');
  // A remote bootstrap tombstone has identity and versions, not a live catalog payload.
  if(r.deleted===true&&r.table===n&&Number.isSafeInteger(r.server_version)&&r.server_version>0&&Number.isSafeInteger(r.local_version)&&r.local_version>0&&typeof r.deleted_at==='string'&&Number.isFinite(Date.parse(r.deleted_at))&&Object.keys(r).every(k=>['id','company_id','table','server_version','local_version','deleted','created_at','updated_at','deleted_at'].includes(k)))continue;
  if(n!=='booking_items'&&r.catalog_no!=null){const k=JSON.stringify([n,r.company_id,r.catalog_no]);if(typeof r.catalog_no!=='string'||!/^D[1-9]\d{0,17}-[1-9]\d{0,14}$/.test(r.catalog_no)||numbers.has(k))throw Error('رقم صنف أو إضافة غير صالح أو مكرر');numbers.add(k);}
  if(n==='products'&&Object.hasOwn(r,'category_id')&&(typeof r.category_id!=='string'||!/^C[1-5]$/.test(r.category_id)))throw Error('معرف فئة المنتج غير صالح');
  if(n==='products'&&(!validPrice(r.regular_price_minor)||!validPrice(r.season_price_minor)))throw Error('سعر صنف غير صالح');
  if(n==='addons'&&!validPrice(r.price_minor))throw Error('سعر إضافة غير صالح');
  if(n==='booking_items'){
   const product=r.item_type==='product',addon=r.item_type==='addon';
   if(!product&&!addon||product&&r.addon_id!=null||addon&&r.product_id!=null)throw Error('نوع تفاصيل غير صالح: '+key+' | item_type='+String(r.item_type)+' | product_id='+String(r.product_id)+' | addon_id='+String(r.addon_id));
   const b=maps.bookings.get(r.booking_id),ref=maps[product?'products':'addons'].get(product?r.product_id:r.addon_id);
   if(!b||!ref||b.company_id!==r.company_id||ref.company_id!==r.company_id||b.currency!==r.currency)throw Error('علاقة تفاصيل حجز غير صالحة');
   const q=String(r.quantity);if(!/^\d{1,6}(\.\d{1,3})?$/.test(q)||!validPrice(r.unit_price_minor)||!validPrice(r.total_minor))throw Error('كمية أو سعر تفاصيل غير صالح');
   const [a,f='']=q.split('.'),scaled=BigInt(a)*1000n+BigInt(f.padEnd(3,'0'));
   if(scaled<=0n||scaled>999999999n||(scaled*BigInt(r.unit_price_minor)+500n)/1000n!==BigInt(r.total_minor))throw Error('إجمالي تفاصيل غير مطابق');
  }
 }
}
// Reject structurally incomplete active catalog transactions before export or replacement.
// A restored in-flight group remains in-flight with its original IDs; no inferred ACK.
function mixedMarker(q){return q?.creation_details_contract!=null||q?.detail_edit_contract!=null||q?.group_types?.includes('booking_items')===true;}
function mixedArchiveGroups(data){
 const active=new Set(['pending','sending','failed','conflict','review_held']);
 const all=(data.main.sync_queue||[]).map(x=>x.value),groups=new Map(),mixedIds=new Set(),activeCounts=new Map();
 for(const q of all)if(active.has(q.status))activeCounts.set(q.entity_key,(activeCounts.get(q.entity_key)||0)+1);
 const bad=()=>{throw Error('V2_MIXED_BACKUP_INCOMPLETE: معاملة حجز وتفاصيل غير مكتملة؛ لم تُعدّل النسخة.');};
 for(const q of all)if(active.has(q.status)&&mixedMarker(q)){if(!receiptUuid(q.transaction_id)||q.creation_details_contract!==1||q.detail_edit_contract!=null)bad();mixedIds.add(q.transaction_id);}
 if(!mixedIds.size)return groups;
 const names=new Set(all.filter(q=>mixedIds.has(q.transaction_id)).map(q=>q.entity_type));
 const byStore=new Map([...names].map(n=>[n,new Map((data.main[n]||[]).map(r=>[r.key,r.value]))]));
 for(const q of all)if(mixedIds.has(q.transaction_id)){if(!groups.has(q.transaction_id))groups.set(q.transaction_id,[]);groups.get(q.transaction_id).push(q);}
 for(const [id,rows] of groups){
  const first=rows[0],types=first.group_types,company=first.company_id,ws=first.workspace;
  if(!receiptUuid(company)||typeof ws!=='string'||!ws.startsWith(company+':')||!receiptUuid(ws.slice(company.length+1))||!Array.isArray(types)||types.length!==rows.length||rows.length<3||rows.length>105||JSON.stringify([...types].sort())!==JSON.stringify(rows.map(q=>q.entity_type).sort())||new Set(rows.map(q=>q.op_id)).size!==rows.length||new Set(rows.map(q=>q.entity_type+'|'+q.entity_id)).size!==rows.length)bad();
  for(const q of rows){const row=byStore.get(q.entity_type)?.get(q.entity_id);if(!active.has(q.status)||q.creation_details_contract!==1||q.id!==q.op_id||!receiptUuid(q.op_id)||q.op_id===id||q.company_id!==company||q.workspace!==ws||q.status!==first.status||q.attempts!==first.attempts||!Number.isSafeInteger(q.attempts)||q.attempts<0||q.retryable!==first.retryable||q.lease_until!==first.lease_until||q.next_attempt_at!==first.next_attempt_at||q.queue_group_order!==first.queue_group_order||JSON.stringify(q.group_types)!==JSON.stringify(types)||q.entity_key!==company+'|'+q.entity_type+'|'+q.entity_id||!row||row.company_id!==company||!q.payload||typeof q.payload!=='object'||Array.isArray(q.payload)||(q.entity_type==='booking_items'?(q.payload.company_id!==company||q.payload.id!==q.entity_id):(q.payload.company_id!=null&&q.payload.company_id!==company||q.payload.id!=null&&q.payload.id!==q.entity_id))||!Number.isSafeInteger(q.base_version)||q.base_version<0)bad();
   if(q.entity_type==='booking_items'&&(row.deleted||row.server_version!==q.base_version||['booking_id','item_type','product_id','addon_id','currency','quantity','unit_price_minor','total_minor'].some(k=>(row[k]??null)!==(q.payload[k]??null))))bad();
  }
  if(rows.some(q=>activeCounts.get(q.entity_key)!==1))bad();
  const pricing=window.MyfntBookingCreationDraft?.(window.MyfntCatalogLocalWrite),guard=window.MyfntSyncGuard?.prepareCreationDetails;
  if(typeof guard!=='function'||!pricing)bad();guard(rows,{companyId:company,pricing});
 }
 return groups;
}
function verifyCatalogGroups(data){
 const rows=(data.main.sync_queue||[]).map(x=>x.value),items=new Map((data.main.booking_items||[]).map(x=>[x.value.id,x.value]));
 const active=new Set(['pending','sending','failed','conflict','review_held']),uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
 const bad=()=>{throw Error('مجموعة مزامنة تفاصيل الحجز غير مكتملة أو غير متسقة؛ لم تُعتمد النسخة.');};
 const mixed=mixedArchiveGroups(data);const groups=new Map(),byId=new Map(),byEntity=new Map();
 for(const q of rows){if(!q)continue;if(byId.has(q.id)&&q.transaction_id&&q.entity_type==='booking_items'&&active.has(q.status))bad();byId.set(q.id,q);if(active.has(q.status)){byEntity.set(q.entity_key,(byEntity.get(q.entity_key)||0)+1);if(q.entity_type==='booking_items'&&!mixed.has(q.transaction_id)&&(q.transaction_id!=null||q.catalog_group_members!=null||q.catalog_group_booking!=null)){if(!uuid.test(q.transaction_id||''))bad();if(!groups.has(q.transaction_id))groups.set(q.transaction_id,[]);groups.get(q.transaction_id).push(q);}}}
 for(const [g,members] of groups){const first=members[0],ids=first.catalog_group_members,b=first.catalog_group_booking,company=first.company_id,ws=first.workspace;
  if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.length!==members.length||new Set(ids).size!==ids.length||ids.includes(g)||ids.some(id=>!uuid.test(id))||!uuid.test(b||'')||!uuid.test(company||'')||typeof ws!=='string'||!ws.startsWith(company+':')||!uuid.test(ws.slice(company.length+1)))bad();
  const entities=new Set();for(const id of ids){const q=byId.get(id),item=items.get(q?.entity_id);if(!q||q.id!==q.op_id||q.entity_type!=='booking_items'||q.transaction_id!==g||q.company_id!==company||q.workspace!==ws||q.catalog_group_booking!==b||JSON.stringify(q.catalog_group_members)!==JSON.stringify(ids)||q.status!==first.status||q.attempts!==first.attempts||!Number.isSafeInteger(q.attempts)||q.attempts<0||q.retryable!==first.retryable||q.lease_until!==first.lease_until||q.next_attempt_at!==first.next_attempt_at||!['upsert','delete'].includes(q.operation)||!Number.isSafeInteger(q.base_version)||q.base_version<0||q.entity_key!==company+'|booking_items|'+q.entity_id||byEntity.get(q.entity_key)!==1||entities.has(q.entity_id)||!item||item.company_id!==company||item.booking_id!==b||item.server_version!==q.base_version||item.deleted!==(q.operation==='delete')||q.payload?.id!==q.entity_id||q.payload?.company_id!==company||q.operation==='upsert'&&q.payload.booking_id!==b)bad();entities.add(q.entity_id);
   if(q.status==='conflict'&&JSON.stringify(q.catalog_group_failure)!==JSON.stringify(first.catalog_group_failure))bad();
  }
 }
}

let SQL=null,selected=null,working=false;
const update=(message,percent=null,keepStats=false)=>{let s=$('mfSQLiteStatus');if(s)s.textContent=message;let bar=$('mfSQLiteProgress');if(bar&&percent!=null)bar.value=Math.max(0,Math.min(100,percent));let counts=$('mfSQLiteStats');if(counts&&!keepStats){counts.textContent='';counts.hidden=true;}};
const err=e=>e instanceof Error?e:Error(String(e));
// سجل استعادة صغير ومستقل عن المخازن التي يجري استبدالها.
// لا يُدرج في ملف النسخة، ويبقى بعد انهيار المتصفح حتى يمكن كشف الاستعادة غير المكتملة.
function readRecovery(){try{const raw=localStorage.getItem(RECOVERY_KEY);return raw?JSON.parse(raw):null}catch{return {stage:'unknown'}}}
function recovery(stage,details={}){const previous=readRecovery()||{};localStorage.setItem(RECOVERY_KEY,JSON.stringify({...previous,...details,stage,updatedAt:new Date().toISOString()}));}
function clearRecovery(){localStorage.removeItem(RECOVERY_KEY)}
function warnUnfinished(){const pending=readRecovery();if(!pending)return;const stage=String(pending.stage||'unknown');
 const message='تحذير: رُصدت استعادة لم تكتمل (المرحلة: '+stage+'). لا تُدخل بيانات أو تمسح التخزين. افتح نافذة النسخ واختر «التعافي من نقطة الإنقاذ» بعد التحقق من هوية الحساب.';
 update(message,0);console.error('[Myfnt SQLite recovery]',message);setTimeout(()=>window.alert(message),250);
 const status=$('mfSQLiteStatus');if(status){status.setAttribute('role','alert');status.style.whiteSpace='pre-wrap';}
 const restore=$('mfSqliteRecover');if(restore)restore.hidden=false;
}

// نسخة إنقاذ دائمة خارج قاعدتي التشغيل والوسائط، تحفظ قبل أي عملية clear().
// هذه القاعدة لا تُضمّن في ملف النسخ الاعتيادي ولا تُحذف أثناء الاستعادة.
async function rescueDatabase(){return new Promise((resolve,reject)=>{
 const r=indexedDB.open(RESCUE_DB,1);
 r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(RESCUE_STORE))r.result.createObjectStore(RESCUE_STORE)};
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('تعذر فتح مخزن الإنقاذ'));
 r.onblocked=()=>reject(Error('مخزن الإنقاذ محجوب من نافذة أخرى'));
})}
async function rescueRecord(mode,record){const db=await rescueDatabase();try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction(RESCUE_STORE,mode),store=tx.objectStore(RESCUE_STORE);let result,requestError=null;
  const r=record===null?store.delete('current'):record===undefined?store.get('current'):store.put(record,'current');
  r.onsuccess=()=>{result=r.result};
  r.onerror=()=>{requestError=Error('فشل طلب نقطة الإنقاذ: '+(r.error?.name||'UnknownError')+': '+(r.error?.message||'لا توجد تفاصيل'))};
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(requestError||tx.error||Error('فشل حفظ نقطة الإنقاذ'));
  tx.onerror=()=>{};
 })}finally{db.close()}}
const readRescue=()=>rescueRecord('readonly',undefined);
const eraseRescue=()=>rescueRecord('readwrite',null);
async function saveRescue(bytes,hash,identity){
 const record={bytes,sha256:hash,owner:identity,created_at:new Date().toISOString()};
 await rescueRecord('readwrite',record);
 const back=await readRescue();
 if(!back||back.sha256!==hash||!same(back.owner,identity)||await digest(back.bytes)!==hash)throw Error('تعذر التحقق من نقطة الإنقاذ الدائمة؛ أُوقفت الاستعادة قبل تعديل البيانات');
}
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('فشل قراءة IndexedDB'))});
const transactionDone=t=>new Promise((resolve,reject)=>{t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error||Error('فشل المعاملة'));t.onabort=()=>reject(t.error||Error('تم التراجع عن المعاملة'))});
const hex=b=>[...b].map(x=>x.toString(16).padStart(2,'0')).join('');
const digest=async b=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',b)));
const bytes64=b=>{let parts=[];for(let i=0;i<b.length;i+=16384)parts.push(String.fromCharCode(...b.subarray(i,i+16384)));return btoa(parts.join(''));};
const un64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const owner=()=>{const s=window.OzanScope?.owner?.();if(!s?.userId||!s?.companyId)throw Error('سجل الدخول أولًا: المالك والشركة غير محددين');return {userId:String(s.userId),companyId:String(s.companyId)};};
const same=(a,b)=>a?.userId===b?.userId&&a?.companyId===b?.companyId;
const laravelConnected=()=>String(window.OzanApi?.config?.mode||'').toLowerCase()==='laravel';
const restorePolicyNotice='الاستعادة للجهاز الرئيسي المتصل فقط: تُسترد العمليات الأصلية المؤهلة، وتُجلب السجلات المعتمدة من Laravel دون استبدال الخادم بلقطة قديمة. التصدير والفحص متاحان دون إنترنت.';
async function engine(){if(SQL)return SQL;
 if(typeof window.initSqlJs!=='function')await new Promise((resolve,reject)=>{let script=document.createElement('script');script.src=CDN+'sql-wasm.js';script.crossOrigin='anonymous';script.onload=resolve;script.onerror=()=>reject(Error('تعذر تحميل محرك SQLite. يلزم الاتصال بالإنترنت في هذا الإصدار'));document.head.appendChild(script)});
 SQL=await window.initSqlJs({locateFile:()=>CDN+'sql-wasm.wasm'});return SQL;}
async function openDatabase(name,create=false){return new Promise((resolve,reject)=>{let r=indexedDB.open(name);r.onupgradeneeded=()=>{try{r.transaction.abort()}catch{};reject(Error('قاعدة '+name+' غير مهيأة: لن ننشئها أو نستبدل مخططها أثناء النسخ'))};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('تعذر فتح '+name));r.onblocked=()=>reject(Error('قاعدة '+name+' محجوبة بتبويب آخر'))})}
async function encodeValue(value){if(value===undefined)return {__mf:'undefined'};
 if(value===null||typeof value!=='object')return value;
 if(value instanceof Date)return {__mf:'date',value:value.toISOString()};
 if(value instanceof Blob)return {__mf:'blob',type:value.type,value:bytes64(new Uint8Array(await value.arrayBuffer()))};
 if(value instanceof ArrayBuffer)return {__mf:'arraybuffer',value:bytes64(new Uint8Array(value))};
 if(ArrayBuffer.isView(value))return {__mf:'typed',type:value.constructor.name,value:bytes64(new Uint8Array(value.buffer,value.byteOffset,value.byteLength))};
 if(Array.isArray(value)){const values=[];for(const v of value)values.push(await encodeValue(v));return values;}
 if(value instanceof Map){const items=[];for(const [k,v] of value)items.push([await encodeValue(k),await encodeValue(v)]);return {__mf:'map',items}};
 if(value instanceof Set){const items=[];for(const v of value)items.push(await encodeValue(v));return {__mf:'set',items}};
 const out={};for(const [k,v] of Object.entries(value))out[k]=await encodeValue(v);return out;
}
function decodeValue(value){if(!value||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(decodeValue);
 switch(value.__mf){case 'undefined':return undefined;case 'date':return new Date(value.value);case 'blob':return new Blob([un64(value.value)],{type:value.type});case 'arraybuffer':return un64(value.value).buffer;
 case 'typed':{const b=un64(value.value);if(value.type==='DataView')return new DataView(b.buffer);const c=globalThis[value.type];return typeof c==='function'?new c(b.buffer):b;}
 case 'map':return new Map(value.items.map(([k,v])=>[decodeValue(k),decodeValue(v)]));case 'set':return new Set(value.items.map(decodeValue));}
 const result={};for(const [k,v] of Object.entries(value))result[k]=decodeValue(v);return result;
}
async function gzip(bytes){if(typeof CompressionStream==='undefined')throw Error('هذا المتصفح لا يدعم ضغط gzip المطلوب للنسخة الشاملة');return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())}
// Bound expanded bytes before concatenation, including across all SQLite chunks.
const MAX_EXPANDED_BACKUP=350*1024*1024;
async function ungzip(bytes,budget={remaining:MAX_EXPANDED_BACKUP}){
 if(typeof DecompressionStream==='undefined')throw Error('هذا المتصفح لا يدعم فك ضغط النسخ الشاملة');
 const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(),parts=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(value.byteLength>budget.remaining)throw Error('حجم النسخة بعد فك الضغط يتجاوز حد الأمان');budget.remaining-=value.byteLength;size+=value.byteLength;parts.push(value);}}
 catch(e){try{await reader.cancel()}catch{}throw e;}finally{reader.releaseLock();}
 const result=new Uint8Array(size);let offset=0;for(const chunk of parts){result.set(chunk,offset);offset+=chunk.byteLength;}return result;
}
// Missing downloaded remote media is allowed. Never describe a corrupt local blob
// or an absent image needed by an outstanding catalog write as a complete backup.
async function verifyCatalogMedia(data){
 const hashOk=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h),media=new Map(),seen=new Set(),issues=[];
 const note=(code,hash)=>issues.push({code,hash:hashOk(hash)?hash:null});
 const active=new Set(['pending','sending','failed','conflict','review_held']);let checked=0,valid=0,missingRequired=0;
 for(const {key,value:r} of data.media.media||[]){
  if(!String(r?.name||'').startsWith('catalog:')&&!String(key||'').includes('|catalog:'))continue;
  checked++;const h=String(r?.name||'').slice(8),ws=r?.workspace;
  if(!hashOk(h)||typeof ws!=='string'||!/^([^|]+)\|([^|]+)$/.test(ws)||key!==ws+'|catalog:'+h||r.id!==key||seen.has(key)){note('MEDIA_IDENTITY_INVALID',h);continue;}
  seen.add(key);
  if(r.sha256!==h||!(r.blob instanceof Blob)||r.blob.size===0||r.blob.size>5*1024*1024||!['image/webp','image/jpeg','image/png'].includes(r.blob.type)||r.type!==r.blob.type||r.size!==r.blob.size||await digest(await r.blob.arrayBuffer())!==h){note('MEDIA_BYTES_INVALID',h);continue;}
  media.set(key,r);valid++;
 }
 const required=new Set();
 for(const {value:q} of data.main.sync_queue||[]){
  if(!q||!active.has(q.status)||!['products','addons'].includes(q.entity_type)||q.operation!=='upsert')continue;
  // media dependencies are newly staged images, not all previously synced references.
  const deps=q.catalog_media_hashes;
  if(!Array.isArray(deps))continue;
  const company=String(q.company_id||''),workspace=String(q.workspace||'');
  const user=workspace.startsWith(company+':')?workspace.slice(company.length+1):'';
  for(const h of deps){if(!hashOk(h)||!user){note('MEDIA_DEPENDENCY_INVALID',h);missingRequired++;continue;}const key=user+'|'+company+'|catalog:'+h;if(required.has(key))continue;required.add(key);if(!media.has(key)){note('PENDING_MEDIA_MISSING',h);missingRequired++;}}
 }
 return {checked,valid,missingRequired,issueCount:issues.length,issues:issues.slice(0,30),complete:issues.length===0};
}
const mediaWarning=s=>s?.catalogMedia?.issueCount?' — تحذير: '+s.catalogMedia.issueCount+' مشكلة في وسائط الكتالوج؛ النسخة للإنقاذ والمراجعة ولا تُعد مكتملة الوسائط.':'';

// لقطة متسقة لكل مخازن القاعدة الواحدة: معاملة قراءة واحدة بدل معاملة لكل مخزن.
// لا يوجد ضمان ذرية بين قاعدة التشغيل وقاعدة الوسائط المنفصلتين في IndexedDB.
async function snapshotDB(db){
 const names=[...db.objectStoreNames];if(!names.length)throw Error('قاعدة بدون مخازن؛ أُوقف النسخ');
 return new Promise((resolve,reject)=>{
  const result={},tx=db.transaction(names,'readonly');let settled=false;
  const fail=e=>{if(settled)return;settled=true;reject(err(e));};
  tx.oncomplete=()=>{if(!settled){settled=true;resolve(result)}};
  tx.onerror=()=>fail(tx.error||Error('فشل قراءة القاعدة'));
  tx.onabort=()=>fail(tx.error||Error('أُلغيت معاملة قراءة النسخة'));
  try{for(const name of names){
   const rows=[];result[name]=rows;
   const cursor=tx.objectStore(name).openCursor();
   cursor.onsuccess=()=>{const row=cursor.result;if(row){if(!(db.name===MAIN&&name==='local_meta'&&row.primaryKey===READ_JOURNAL_ID))rows.push({key:row.primaryKey,value:row.value});row.continue()}};
   cursor.onerror=()=>{try{tx.abort()}catch{};fail(cursor.error||Error('فشل قراءة مخزن '+name))};
  }}catch(e){try{tx.abort()}catch{};fail(e)}
 });
}
const captureLocal=()=>{const out={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&APP_KEY.test(k)&&!EXCEPTION.test(k))out[k]=localStorage.getItem(k)}return out;};
function replaceLocal(values){const old=captureLocal();try{for(const k of Object.keys(old))localStorage.removeItem(k);for(const [k,v] of Object.entries(values))if(APP_KEY.test(k)&&!EXCEPTION.test(k))localStorage.setItem(k,v)}catch(e){for(const k of Object.keys(captureLocal()))localStorage.removeItem(k);for(const [k,v] of Object.entries(old))localStorage.setItem(k,v);throw e}}
// المقارنة التالية تمنع اعتماد نسخة استُخرجت أثناء تغيّر مخازن التشغيل أو الوسائط.
// نقرأ لقطة ثانية من المصدر الدائم بعد إنشاء SQLite وقبل تنزيله؛ عند الاختلاف نرفض الملف
// بدلاً من تصدير حالة قد تجمع جيلين مختلفين. لا ندّعي ذرية بين قاعدتين منفصلتين.
const canonicalValue=value=>{
 if(Array.isArray(value))return value.map(canonicalValue);
 if(value&&typeof value==='object'){
  const sorted={};for(const key of Object.keys(value).sort())sorted[key]=canonicalValue(value[key]);return sorted;
 }
 return value;
};
const identicalLocal=(a,b)=>JSON.stringify(canonicalValue(a))===JSON.stringify(canonicalValue(b));
// Presence clocks and leases are runtime coordination, not business preferences.
// Relax ONLY the live export fence, never round-trip or rollback verification.
const livePresenceKey=k=>/^myfnt:presence:(?:last|lease):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k);
const stableLiveLocal=values=>Object.fromEntries(Object.entries(values).filter(([k])=>!livePresenceKey(k)));
async function assertSnapshotUnchanged(before,after,{liveExport=false}={}){
 if(before.versions.main!==after.versions.main||before.versions.media!==after.versions.media)
  throw Error('تغيّر مخطط قاعدة البيانات أثناء إنشاء النسخة؛ لم يُنزّل ملف غير متسق');
 for(const dbName of ['main','media']){
  const expected=before[dbName],actual=after[dbName],names=Object.keys(expected).sort();
  if(names.length!==Object.keys(actual).length||names.some(name=>!Object.hasOwn(actual,name)))
   throw Error('تغيّر عدد مخازن '+dbName+' أثناء تجهيز النسخة');
  for(const name of names){
   const earlier=expected[name],later=actual[name];
   if(earlier.length!==later.length)throw Error('تغيّر عدد سجلات '+name+' أثناء إنشاء النسخة؛ أعد المحاولة بعد انتهاء الحفظ');
   for(let i=0;i<earlier.length;i++){
    // يعمل أيضًا مع Blob وTypedArray دون الاعتماد على مرجع كائن JavaScript.
    const original=canonicalValue([await encodeValue(earlier[i].key),await encodeValue(earlier[i].value)]);
    const latest=canonicalValue([await encodeValue(later[i].key),await encodeValue(later[i].value)]);
    if(JSON.stringify(original)!==JSON.stringify(latest))
     throw Error('تغيّر محتوى مخزن '+name+' أثناء إنشاء النسخة؛ لم يُنزّل الملف');
   }
  }
 }
 if(!identicalLocal(liveExport?stableLiveLocal(before.local):before.local,liveExport?stableLiveLocal(after.local):after.local)){
  const e=Error('تغيّرت تفضيلات التطبيق أثناء إنشاء النسخة؛ أعد المحاولة');if(liveExport)e.code='BACKUP_LOCAL_CHANGED';throw e;
 }
 return true;
}
async function assertExportRoundTrip(source,decoded){
 const expected={...source,main:{...source.main,local_meta:(source.main.local_meta||[]).map(row=>{
  const v=row.value;if(!/^ui:.*:sms-gateway:/i.test(String(v?.id||''))||!v.value||typeof v.value!=='object')return row;
  const value={...v.value};delete value.secret;delete value.localOnlySecret;return {...row,value:{...v,value}};
 })}};
 await assertSnapshotUnchanged(expected,decoded);
}
async function snapshotAll(){const main=await window.MyfntLocal?.open?.();if(!main)throw Error('محرك IndexedDB غير جاهز');await window.MyfntMedia?.profile?.();const media=await openDatabase(MEDIA);
 try{return {main:await snapshotDB(main),media:await snapshotDB(media),local:captureLocal(),versions:{main:portableMainVersion(main.version),media:media.version}}}finally{media.close()}}
// Read-only archive counts. These count command rows, not atomic groups or server receipts.
function queueBreakdown(entries){
 const c={total:0,synced:0,superseded:0,pending:0,sending:0,retryableFailed:0,blockedFailed:0,conflict:0,reviewHeld:0,unknown:0,active:0,catalogActive:0};
 for(const entry of entries||[]){const q=entry?.value;c.total++;let k;
 switch(q?.status){case 'synced':k='synced';break;case 'superseded':k='superseded';break;case 'pending':k='pending';break;case 'sending':k='sending';break;case 'failed':k=q.retryable===true?'retryableFailed':'blockedFailed';break;case 'conflict':k='conflict';break;case 'review_held':k='reviewHeld';break;default:k='unknown';}
 c[k]++;if(!['synced','superseded'].includes(k)){c.active++;if(CATALOG_STORES.includes(q?.entity_type))c.catalogActive++;}}
 return c;
}
const TABLE_LABELS={companies:['الشركات','building'],users:['المستخدمون','users'],company_settings:['إعدادات الشركات','gear'],plans:['الخطط','list'],company_subscriptions:['الاشتراكات','calendar'],booking_packages:['الباقات','box'],booking_types:['أنواع الحجوزات','list'],company_cashboxes:['الصناديق','wallet'],customers:['العملاء','user-group'],bookings:['الحجوزات','calendar-days'],payments:['السندات','receipt'],booking_audit:['تدقيق الحجوزات','clock-rotate-left'],payment_audit:['تدقيق السندات','clock-rotate-left'],cashbox_controls:['ضوابط الصندوق','cash-register'],notifications:['الإشعارات','bell'],sms_templates:['قوالب الرسائل','message'],sms_messages:['الرسائل','comment'],alert_rules:['قواعد التنبيهات','bell'],company_backups:['النسخ الاحتياطية','database'],support_tickets:['الدعم','headset'],sync_conflicts:['التعارضات','triangle-exclamation'],error_logs:['الأخطاء','bug'],calendar_blocks:['قيود التقويم','calendar-xmark'],sms_approvals:['اعتمادات الرسائل','check'],notification_jobs:['مهام الإشعارات','clock'],sync_queue:['أوامر المزامنة','arrows-rotate'],entity_tombstones:['علامات الحذف','trash'],local_meta:['البيانات الوصفية','gear'],outbox:['العمليات الصادرة','paper-plane'],snapshots:['اللقطات','layer-group'],products:['الأصناف','box'],addons:['الإضافات','layer-group'],booking_items:['تفاصيل الحجوزات','clipboard-list'],media:['الوسائط والصور','images']};
function showTableCounts(el,s){if(!s.detail)return;const header=document.createElement('strong');header.textContent='المخازن والسجلات — '+s.stores+' مخزن | '+s.rows+' سجل';el.append(header);const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0 14px';
 for(const [db,stores] of Object.entries(s.detail))for(const [name,count] of Object.entries(stores)){const [label,icon]=TABLE_LABELS[name]||[name,'database'];const tile=document.createElement('div');tile.style.cssText='border:1px solid var(--border,#7774);border-radius:10px;padding:8px;min-width:0;display:grid;gap:3px';const heading=document.createElement('span'),i=document.createElement('i');i.className='fa-solid fa-'+icon;i.setAttribute('aria-hidden','true');i.style.cssText='color:#BF014B;margin-inline-end:5px';const l=document.createElement('span');l.textContent=label;heading.append(i,l);const n=document.createElement('strong');n.textContent=String(count);n.style.cssText='font-size:1.25em;font-variant-numeric:tabular-nums';const key=document.createElement('small');key.textContent=db+'.'+name;key.style.cssText='direction:ltr;overflow-wrap:anywhere;opacity:.75';tile.append(heading,n,key);grid.append(tile);}el.append(grid);const prefs=document.createElement('p');prefs.textContent='مفاتيح إعدادات التشغيل خارج المخازن: '+s.local;el.append(prefs);const h=document.createElement('strong');h.textContent='حالات أوامر المزامنة';el.append(h);}
function showQueueSummary(s){const el=$('mfSQLiteStats');if(!el)return;const q=s.queueBreakdown;if(!q)return;
 el.textContent='';showTableCounts(el,s);const lines=[['إجمالي أوامر النسخة',q.total],['غير نهائية (تشمل الحالات غير المعروفة)',q.active],['معتمدة محليًا',q.synced],['مستبدلة',q.superseded],['معلقة',q.pending],['قيد الإرسال أو انتظار التأكيد',q.sending],['فشل قابل لإعادة المحاولة',q.retryableFailed],['فشل يحتاج مراجعة',q.blockedFailed],['متعارضة',q.conflict],['محجوزة للمراجعة',q.reviewHeld],['حالة غير معروفة',q.unknown],['أوامر كتالوج غير نهائية (ضمن الإجمالي)',q.catalogActive]];
 for(const [label,value] of lines){const row=document.createElement('div');row.style.cssText='display:flex;justify-content:space-between;gap:12px;padding:4px 0';const text=document.createElement('span');text.textContent=label;const number=document.createElement('strong');number.textContent=String(value);row.append(text,number);el.append(row);}
 const note=document.createElement('p');note.textContent='الأعداد من الملف أو لقطة الجهاز، وليست تحققًا مباشرًا من الخادم. كل عضو في مجموعة التفاصيل يُحسب أمرًا مستقلًا.';el.append(note);el.hidden=false;
}
function reconciliationNotice(data,identity){try{const n=reconciliationCommands(data.main.sync_queue||[],identity).length;return n===0?'لا توجد أوامر مؤهلة للمصالحة في هذه النسخة.':n>100?'تتجاوز الأوامر المؤهلة حد المصالحة الحالي (100).':'أوامر مؤهلة مبدئيًا للمصالحة: '+n+'؛ يتطلب اعتمادها معاينة الخادم.';}catch(e){return 'المصالحة محظورة: '+err(e).message;}}
function stats(data){const s=x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,v.length]));return {stores:Object.keys(data.main).length+Object.keys(data.media).length,bookings:data.main.bookings?.length||0,payments:data.main.payments?.length||0,customers:data.main.customers?.length||0,products:data.main.products?.length||0,addons:data.main.addons?.length||0,booking_items:data.main.booking_items?.length||0,queue:data.main.sync_queue?.length||0,queueBreakdown:queueBreakdown(data.main.sync_queue),media:data.media.media?.length||0,rows:Object.values(data.main).concat(Object.values(data.media)).reduce((n,x)=>n+x.length,0),local:Object.keys(data.local).length,detail:{main:s(data.main),media:s(data.media)}}}
function assertStructure(data){if(data.versions?.main!==20)throw Error('مخطط نسخة الأصناف غير مطابق');if(data.main?.local_meta?.some(item=>item?.key===READ_JOURNAL_ID||item?.value?.id===READ_JOURNAL_ID))throw Error('النسخة تحتوي سجلًا داخليًا غير مسموح باستعادته');const expected=window.MyfntLocal?.expectedStores?.();if(!expected||expected.some(n=>!Object.hasOwn(data.main,n))||Object.keys(data.main).length!==expected.length)throw Error('عدد أو أسماء مخازن قاعدة التشغيل لا يطابق مخطط Myfnt الحالي');if(!Object.hasOwn(data.media,'media'))throw Error('مخزن الوسائط غير موجود');
 verifyArchiveKeys(data);verifyCatalogRows(data);verifyCatalogGroups(data);verifyDetailCommandLinks(data);
 const tables=Object.fromEntries(Object.entries(data.main).map(([k,entries])=>[k,entries.map(e=>e.value)]));
 const verifier=window.MyfntCashboxSnapshotVerifier?.validate;if(typeof verifier!=='function')throw Error('مدقق الأرصدة غير متاح');
 // فحص الحسابات المالية لكل شركة مستقلة لتدعم النسخة الشاملة أكثر من شركة في الجهاز.
 const ids=new Set([...tables.customers||[],...tables.bookings||[],...tables.payments||[],...tables.cashbox_controls||[],...tables.booking_audit||[],...tables.payment_audit||[]].map(v=>String(v.company_id||'')));
 // لا يجوز اعتبار مراجعة شركة أخرى «حذفًا تاريخيًا» ولو كان الأب موجودًا في نسخة شركة أخرى.
 const bookingCompanies=new Map((tables.bookings||[]).map(b=>[String(b.id),String(b.company_id||'')]));
 for(const row of tables.booking_audit||[]){const parentCompany=bookingCompanies.get(String(row.booking_id||''));
  if(parentCompany!==undefined&&parentCompany!==String(row.company_id||''))
   throw Error('مراجعة مرتبطة بحجز تابع لشركة أخرى: '+row.id);
 }
 const auditWarnings=[];
 for(const id of ids){const subset={};for(const name of ['customers','bookings','payments','cashbox_controls','booking_audit','payment_audit'])subset[name]=(tables[name]||[]).filter(v=>String(v.company_id||'')===id);
  // RC86: نسخ كل الأدلة التاريخية حتى إن لم يعد الحجز موجودًا؛ لا نُسقط أي صف.
  // السندات والرصيد وعزل الشركة تظل خاضعة للفحص الصارم.
  const result=verifier(subset,{historicalAuditMode:'preserve'});auditWarnings.push(...(result?.auditWarnings||[]));}
 
 for(const [store,entries] of Object.entries(data.main)){const keys=new Set();for(const item of entries){const k=JSON.stringify(item.key);if(keys.has(k))throw Error('مفتاح مكرر في '+store);keys.add(k)}}
 // التحذيرات معلوماتية ولا تعدل البيانات، ووجودها يجب أن يظهر بعد التصدير والاستيراد.
 const summary=stats(data);summary.historicalAuditOrphans=auditWarnings.length;
 summary.historicalAuditSample=auditWarnings.slice(0,10);
 summary.historicalPaymentAuditOrphans=auditWarnings.filter(x=>x.table==='payment_audit').length;
 summary.historicalBookingAuditOrphans=auditWarnings.filter(x=>x.table==='booking_audit').length;
 return summary;
}
async function buildSqlite(data,onProgress=()=>{},{includeLegacyGatewaySecret=false}={}){const Lib=await engine(),db=new Lib.Database(),entries=[['main',data.main],['media',data.media]];let n=0;
 try{db.run('CREATE TABLE manifest (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE store_chunks (db_name TEXT NOT NULL,store_name TEXT NOT NULL,body BLOB NOT NULL,sha256 TEXT NOT NULL,row_count INTEGER NOT NULL,PRIMARY KEY(db_name,store_name))');
 const ins=db.prepare('INSERT INTO store_chunks VALUES (?,?,?,?,?)'),checks=[];
 try{for(const [name,stores] of entries)for(const [store,rows] of Object.entries(stores)){
  const packed=[];let yieldAt=performance.now();
  for(const item of rows){
   if(performance.now()-yieldAt>12){await new Promise(resolve=>setTimeout(resolve,0));yieldAt=performance.now();}
   let value=item.value;
   // لا نضع كلمة سر بوابة قديمة في النسخة الصادرة؛ نبقي السجل ومعرّفه وإعداداته الأخرى.
   // هذه العملية على صورة التصدير فقط، ولا تمس قاعدة المستخدم الأصلية تلقائيًا.
   if(!includeLegacyGatewaySecret&&store==='local_meta'&&/^ui:.*:sms-gateway:/i.test(String(value?.id||''))&&value?.value&&typeof value.value==='object'){
    const profile={...value.value};delete profile.secret;delete profile.localOnlySecret;
    value={...value,value:profile};
   }
   packed.push([await encodeValue(item.key),await encodeValue(value)]);
  }
  const compressed=await gzip(txt.encode(JSON.stringify(packed))),hash=await digest(compressed);
  ins.run([name,store,compressed,hash,rows.length]);checks.push({db:name,store,count:rows.length,sha256:hash});n++;onProgress(n/Math.max(1,stats(data).stores));
 }}finally{ins.free()}
 const local=await gzip(txt.encode(JSON.stringify(data.local))),localHash=await digest(local);
 db.run('CREATE TABLE local_preferences (id INTEGER PRIMARY KEY,body BLOB NOT NULL,sha256 TEXT NOT NULL)');db.run('INSERT INTO local_preferences VALUES (1,?,?)',[local,localHash]);
 // رقم إصدار التطبيق للتشخيص فقط؛ لا يغيّر صيغة SQLite أو إصدارات IndexedDB.
 const meta={format:MAGIC,app_version:window.MYFNT_VERSION||'2.16.133',created_at:new Date().toISOString(),owner:owner(),schema:data.versions,stores:checks,local_sha256:localHash,totals:stats(data),restore_policy:'replace-all-except-auth-and-display-prefs',sync_policy:'restore-queue-unchanged',compression:'gzip-per-store'};
 db.run('INSERT INTO manifest VALUES (?,?)',['manifest',JSON.stringify(meta)]);
 if(db.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0]!=='ok')throw Error('ملف SQLite غير سليم بعد إنشائه');return {bytes:db.export(),meta};
 }finally{db.close()}}
// RC88: independent offline full-fidelity archive. NOT SQLite; .mfbackup.gz is
// gzipped JSON with per-archive SHA-256, strict owner/schema/financial checks.
// Keys and values retain Date/Blob/typed-array types using the existing codec.
const OFFLINE_MAGIC='MYFNT_OFFLINE_FULL_V1';
async function buildOffline(data,onProgress=()=>{},{includeLegacyGatewaySecret=false,rescue=false}={}){
 const clean={main:{},media:{},local:data.local,versions:data.versions};
 let done=0;const total=Object.keys(data.main).length+Object.keys(data.media).length;
 for(const db of ['main','media'])for(const [store,rows] of Object.entries(data[db])){
  const values=[];let yieldAt=performance.now();
  for(const row of rows){if(performance.now()-yieldAt>12){await new Promise(resolve=>setTimeout(resolve,0));yieldAt=performance.now();}let value=row.value;
   if(!includeLegacyGatewaySecret&&store==='local_meta'&&/^ui:.*:sms-gateway:/i.test(String(value?.id||''))&&value?.value&&typeof value.value==='object'){
    const safe={...value.value};delete safe.secret;delete safe.localOnlySecret;value={...value,value:safe};
   }
   values.push([await encodeValue(row.key),await encodeValue(value)]);
  }
  clean[db][store]=values;onProgress(++done/total);
 }
 const payload=txt.encode(JSON.stringify(clean));const checksum=await digest(payload);
 const envelope=txt.encode(JSON.stringify({format:rescue?'MYFNT_RESCUE_READ_ONLY_V1':OFFLINE_MAGIC,owner:owner(),created_at:new Date().toISOString(),checksum,data:clean}));
 return {bytes:await gzip(envelope),meta:{format:OFFLINE_MAGIC,checksum}};
}
async function parseOffline(bytes){
 const decoded=await ungzip(bytes);if(decoded.byteLength>350*1024*1024)throw Error('حجم النسخة بعد فك الضغط يتجاوز حد الأمان');
 const obj=JSON.parse(dec.decode(decoded));if(obj?.format==='MYFNT_RESCUE_READ_ONLY_V1')throw Error('ملف إنقاذ للمعالجة فقط؛ لا يسمح باستيراده مباشرة');if(obj?.format!==OFFLINE_MAGIC||!same(obj.owner,owner()))throw Error('صيغة النسخة أو مالكها غير مطابق');
 if(!obj.data||!obj.data.main||!obj.data.media||!obj.data.versions)throw Error('بيان النسخة غير مكتمل');
 const value=txt.encode(JSON.stringify(obj.data));if(await digest(value)!==obj.checksum)throw Error('فشل التحقق من بصمة النسخة');
 const data={main:{},media:{},local:obj.data.local,versions:obj.data.versions};
 for(const db of ['main','media'])for(const [store,rows] of Object.entries(obj.data[db])){
  if(!Array.isArray(rows)||rows.some(r=>!Array.isArray(r)||r.length!==2))throw Error('بنية مخزن غير صالحة: '+store);
  data[db][store]=rows.map(([key,value])=>({key:decodeValue(key),value:decodeValue(value)}));
 }
 data.legacyCatalogArchive=normalizeCatalogArchive(data);const summary=assertStructure(data);summary.catalogMedia=await verifyCatalogMedia(data);return {meta:obj,data,summary};
}
async function buildPortable(data,onProgress=()=>{},{includeLegacyGatewaySecret=false}={}){
 if(navigator.onLine===false)return buildOffline(data,onProgress,{includeLegacyGatewaySecret});
 try{return await buildSqlite(data,onProgress,{includeLegacyGatewaySecret})}
 catch(error){console.warn('[MYFNT backup] SQLite unavailable; using offline archive',error?.message);return buildOffline(data,onProgress,{includeLegacyGatewaySecret})}
}
async function parseSqlite(bytes){if(dec.decode(bytes.slice(0,16))!=='SQLite format 3\0')return parseOffline(bytes);const Lib=await engine(),db=new Lib.Database(bytes);
 try{if(db.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0]!=='ok')throw Error('ملف SQLite تالف');const r=db.exec("SELECT value FROM manifest WHERE key='manifest'");if(!r[0]?.values?.length)throw Error('بيان النسخة غير موجود');const meta=JSON.parse(r[0].values[0][0]);if(meta.format!==MAGIC)throw Error('هذه ليست نسخة شاملة معتمدة. لا يمكن إجراء استبدال كامل باستخدام نسخة SQLite قديمة');if(!Array.isArray(meta.stores)||!meta.schema||typeof meta.local_sha256!=='string')throw Error('بيان النسخة ناقص أو غير صالح');if(!same(meta.owner,owner()))throw Error('مالك النسخة أو الشركة يختلف عن الجلسة الحالية');
 const budget={remaining:MAX_EXPANDED_BACKUP};const main={},media={},rows=db.prepare('SELECT db_name,store_name,body,sha256,row_count FROM store_chunks'),checks=[];
 try{while(rows.step()){const [dbName,store,body,sha256,count]=rows.get();if(!['main','media'].includes(dbName)||Object.hasOwn(dbName==='main'?main:media,store))throw Error('مخزن مكرر أو غير معتمد');if(await digest(body)!==sha256)throw Error('فشل تحقق SHA-256 للمخزن '+store);
  const parsed=JSON.parse(dec.decode(await ungzip(body,budget)));if(!Array.isArray(parsed)||parsed.length!==count||parsed.some(row=>!Array.isArray(row)||row.length!==2))throw Error('عدد أو بنية سجلات المخزن غير مطابق: '+store);
  (dbName==='main'?main:media)[store]=parsed.map(([key,value])=>({key:decodeValue(key),value:decodeValue(value)}));checks.push({db:dbName,store,count,sha256});
 }}finally{rows.free()}
 if(JSON.stringify(checks.sort((a,b)=>(a.db+a.store).localeCompare(b.db+b.store)))!==JSON.stringify(meta.stores.slice().sort((a,b)=>(a.db+a.store).localeCompare(b.db+b.store))))throw Error('قائمة المخازن لا تطابق البيان');
 const lr=db.exec('SELECT hex(body),sha256 FROM local_preferences WHERE id=1');if(!lr[0]?.values?.length)throw Error('إعدادات التشغيل غير موجودة');// SELECT يعيد صفًا من عمودين [hex(body), sha256]، وليس الحرف الأول من عمود hex.
 const [lh,lsha]=lr[0].values[0];
 if(typeof lh!=='string'||!lh.length||lh.length%2!==0||!/^[0-9a-f]+$/i.test(lh)||typeof lsha!=='string'||!/^[0-9a-f]{64}$/i.test(lsha))throw Error('تنسيق إعدادات التشغيل غير صالح');
 const localBytes=Uint8Array.from(lh.match(/../g),x=>parseInt(x,16));
 if(await digest(localBytes)!==lsha||lsha!==meta.local_sha256)throw Error('إعدادات التشغيل تالفة');
 const local=JSON.parse(dec.decode(await ungzip(localBytes,budget)));if(!local||Array.isArray(local)||typeof local!=='object'||Object.entries(local).some(([k,v])=>typeof k!=='string'||typeof v!=='string'))throw Error('إعدادات التشغيل داخل النسخة غير صالحة');const data={main,media,local,versions:meta.schema};data.legacyCatalogArchive=normalizeCatalogArchive(data);const summary=assertStructure(data);summary.catalogMedia=await verifyCatalogMedia(data);return {meta,data,summary};
 }finally{db.close()}}
// يتحقق من إمكانية إعادة كتابة كل سجل حسب مخطط IDB الفعلي قبل أول clear().
// يمنع أن تبدأ الاستعادة ثم يفشل put بسبب مفتاح ناقص أو مختلف.
function assertWritableSchema(db,data,preserveAuth){
 const names=[...db.objectStoreNames];
 if(names.some(n=>!Object.hasOwn(data,n))||Object.keys(data).length!==names.length)throw Error('اختلاف مخطط القاعدة؛ لم يبدأ الاستبدال');
 const writable=names.filter(n=>!(preserveAuth&&SECURITY_STORES.has(n)));
 const tx=db.transaction(writable,'readonly');
 try{for(const name of writable){
  const store=tx.objectStore(name),keyPath=store.keyPath;
  for(const item of data[name]){
   if(!item||!Object.hasOwn(item,'key')||!Object.hasOwn(item,'value'))throw Error('سجل غير مكتمل في '+name);
   if(keyPath!==null){
    const paths=Array.isArray(keyPath)?keyPath:[keyPath];
    const resolved=paths.map(path=>String(path).split('.').reduce((v,k)=>v?.[k],item.value));
    if(resolved.some(v=>v===undefined||v===null))throw Error('مفتاح أساسي مفقود في '+name);
    const actual=Array.isArray(keyPath)?resolved:resolved[0];
    if(JSON.stringify(actual)!==JSON.stringify(item.key))throw Error('عدم تطابق مفتاح السجل في '+name);
   }else if(item.key===undefined||item.key===null)throw Error('مفتاح سجل خارجي مفقود في '+name);
  }
   // Validate every UNIQUE index before any store is cleared.
   const keyOf=value=>{
    if(value===undefined||value===null)return null;
    if(Array.isArray(value)){if(value.some(v=>v===undefined||v===null))return null;return 'a:'+JSON.stringify(value.map(keyOf));}
    if(value instanceof Date)return 'd:'+value.getTime();
    if(typeof value==='number')return 'n:'+String(value);
    if(typeof value==='string')return 's:'+value;
    if(value instanceof ArrayBuffer)return 'b:'+Array.from(new Uint8Array(value)).join(',');
    if(ArrayBuffer.isView(value))return 'b:'+Array.from(new Uint8Array(value.buffer,value.byteOffset,value.byteLength)).join(',');
    return 'x:'+String(value);
   };
   for(const indexName of store.indexNames){
    const index=store.index(indexName);if(!index.unique)continue;
    const paths=Array.isArray(index.keyPath)?index.keyPath:[index.keyPath],seen=new Map();
    for(const item of data[name]){
     const parts=paths.map(path=>String(path).split('.').reduce((v,k)=>v?.[k],item.value));
     if(parts.some(v=>v===undefined||v===null))continue;
     const token=keyOf(Array.isArray(index.keyPath)?parts:parts[0]);if(token===null)continue;
     if(seen.has(token))throw Error('تعارض فهرس فريد قبل الاستعادة: '+name+'.'+indexName+' بين المفتاحين '+JSON.stringify(seen.get(token))+' و '+JSON.stringify(item.key));
     seen.set(token,item.key);
    }
   }
  }}finally{try{tx.abort()}catch{}}
 }
async function replaceStoreSet(db,data,preserveAuth){
  const names=[...db.objectStoreNames];
  if(names.some(n=>!Object.hasOwn(data,n))||Object.keys(data).length!==names.length)throw Error('اختلاف مخطط القاعدة؛ لم يبدأ الاستبدال');
  const writable=names.filter(n=>!(preserveAuth&&SECURITY_STORES.has(n)));
  await new Promise((resolve,reject)=>{
    let tx,firstFailure=null,settled=false;
    const describe=(error,store,operation,key)=>{
      const e=err(error||Error('سبب غير محدد'));
      const keyText=key===undefined?'':(' | المفتاح: '+(()=>{try{return JSON.stringify(key)}catch{return String(key)}})());
      return Error('فشل '+operation+' في مخزن '+store+': '+e.name+': '+e.message+keyText);
    };
    const fail=e=>{if(settled)return;settled=true;reject(err(e));};
    try{tx=db.transaction(writable,'readwrite')}catch(e){fail(Error('تعذر بدء معاملة الاستعادة: '+err(e).message));return;}
    tx.oncomplete=()=>{if(!settled){settled=true;resolve()}};
    tx.onerror=event=>{const target=event?.target;if(!firstFailure&&target?.error)firstFailure=describe(target.error,'غير محدد','طلب كتابة')};
    tx.onabort=()=>fail(firstFailure||Error('أُلغيت معاملة الاستعادة: '+(tx.error?.name||'UnknownError')+': '+(tx.error?.message||'لا توجد تفاصيل من IndexedDB')));
    try{
      for(const name of writable){
        const store=tx.objectStore(name),clearRequest=store.clear();
        clearRequest.onerror=()=>{if(!firstFailure)firstFailure=describe(clearRequest.error,name,'مسح المخزن')};
        for(const item of data[name]){
          const request=store.keyPath!=null?store.put(item.value):store.put(item.value,item.key);
          request.onerror=()=>{if(!firstFailure)firstFailure=describe(request.error,name,'حفظ السجل',item.key)};
        }
      }
    }catch(e){firstFailure=firstFailure||Error('خطأ أثناء تجهيز طلبات الاستعادة: '+err(e).name+': '+err(e).message);try{tx.abort()}catch{}}
  });
 }
// A portable archive cannot replace a pinned catalog (including an apparently empty old archive).
function rejectCatalogReplacement(target,current){
 const has=d=>CATALOG_STORES.some(n=>(d.main[n]||[]).length)||
  (d.main.sync_queue||[]).some(r=>CATALOG_STORES.includes(r?.value?.entity_type))||
  (d.main.entity_tombstones||[]).some(r=>CATALOG_STORES.includes(r?.value?.entity_type))||
  (d.main.local_meta||[]).some(r=>String(r?.key||r?.value?.id||'').startsWith('catalog_epoch:')||String(r?.key||r?.value?.id||'').startsWith('catalog_pull_'))||
  (d.media.media||[]).some(r=>String(r?.value?.name||'').startsWith('catalog:')||String(r?.key||'').includes('catalog:'));
 if(has(target)||has(current))throw Error('استبدال نسخة تحتوي بيانات أو جيل مزامنة الكتالوج محظور؛ احتفظ بالنسخة للمصالحة المخصصة.');
}
async function restoreData(target,baseline){const integrity=await verifyCatalogMedia(target);if(!integrity.complete)throw Error('أُوقف الاستبدال: وسائط الكتالوج غير سليمة أو غير مكتملة. احتفظ بملف الإنقاذ.');const main=await window.MyfntLocal.open();const media=await openDatabase(MEDIA);let mediaChanged=false,mainChanged=false;
 try{rejectLegacyCatalogLoss(target,baseline);rejectCatalogReplacement(target,baseline);if(portableMainVersion(main.version)!==target.versions.main||media.version!==target.versions.media)throw Error('إصدارات قاعدة البيانات تختلف عن النسخة؛ تم إيقاف الاستعادة');
  // فحص مخططات القاعدتين كاملًا قبل لمس البيانات في أي منهما.
  assertWritableSchema(main,target.main,true);assertWritableSchema(media,target.media,false);
  recovery('media-started');update('استبدال الوسائط ضمن معاملة واحدة...',56);await replaceStoreSet(media,target.media,false);mediaChanged=true;recovery('media-complete');
  recovery('main-started');update('إعادة تعبئة مخازن IndexedDB التشغيلية...',71);await replaceStoreSet(main,target.main,true);mainChanged=true;recovery('main-complete');
  recovery('local-started');update('استعادة الإعدادات التشغيلية باستثناء المصادقة والثيم...',84);replaceLocal(target.local);recovery('local-complete');
  update('التحقق النهائي من البيانات...',91);const check=await snapshotAll();
  const actual=stats(check),expected=stats(target);for(const key of ['bookings','payments','queue','media','customers'])if(actual[key]!==expected[key])throw Error('اختلاف عدد السجلات بعد الاستعادة: '+key);
  assertStructure(check);
  // لا تُعلن الاستعادة ناجحة إذا لم تعد إعدادات الشركة/الموسم والتفضيلات المحلية كما في النسخة.
  // تُستبعد المفاتيح الخاصة بالجهاز والمصادقة عمدًا، حتى في النسخ القديمة.
  const desiredLocal=Object.fromEntries(Object.entries(target.local).filter(([key])=>APP_KEY.test(key)&&!EXCEPTION.test(key)));
  if(!identicalLocal(check.local,desiredLocal))throw Error('لم تُستعد تفضيلات التطبيق بالكامل؛ جارٍ التراجع عن الاستعادة');
  for(const dbName of ['main','media'])for(const [name,records] of Object.entries(target[dbName])){
   if(dbName==='main'&&SECURITY_STORES.has(name))continue;
   const actualRows=check[dbName][name];if(actualRows.length!==records.length)throw Error('البيانات المستعادة غير مكتملة: '+name);
   // المقارنة بالقيم الموحّدة، لا بترتيب خصائص JSON أثناء structured-clone.
   const toSign=async list=>{
    const pairs=await Promise.all(list.map(async item=>[await encodeValue(item.key),await encodeValue(item.value)]));
    pairs.sort((a,b)=>{const x=JSON.stringify(canonicalValue(a[0])),y=JSON.stringify(canonicalValue(b[0]));return x<y?-1:x>y?1:0});
    return digest(txt.encode(JSON.stringify(canonicalValue(pairs))));
   };
   if(await toSign(actualRows)!==await toSign(records))throw Error('اختلاف محتوى المخزن بعد الاستعادة: '+name);
  }
  recovery('verified');clearRecovery();return actual;
 }catch(e){if(mediaChanged||mainChanged){update('فشل الاستعادة، جارٍ التراجع عن التغييرات...',90);try{
   if(mainChanged)await replaceStoreSet(main,baseline.main,true);
   if(mediaChanged)await replaceStoreSet(media,baseline.media,false);
   replaceLocal(baseline.local);
   // لا نمسح علم الاستعادة قبل التأكد من أن التراجع أعاد محتوى كل مخزن وتفضيل.
   const rolledBack=await snapshotAll();await assertSnapshotUnchanged(baseline,rolledBack);
   recovery('rolled-back');clearRecovery();
  }catch(rollback){throw Error('فشل الاستعادة والتراجع التلقائي: '+err(e).message+'؛ '+err(rollback).message+'. لا تغلق الصفحة أو تمسح بياناتها، استخدم ملف إنقاذ مستقلًا')}}else{clearRecovery()}throw e;
 }finally{media.close()}}
async function locked(task){if(working)return;working=true;for(const id of ['mfSqliteCreate','mfSqlitePreflight','mfSqliteRestore','mfSqliteRecover','mfSqliteStage','mfSqliteStageInspect','mfSqliteReceiptAudit','mfSqliteDiagnostic'])if($(id))$(id).disabled=true;
 try{if(navigator.locks?.request)return await navigator.locks.request('myfnt-full-backup-v1',{mode:'exclusive'},task);return await task();}
 finally{working=false;for(const id of ['mfSqliteCreate','mfSqlitePreflight','mfSqliteStageInspect','mfSqliteDiagnostic'])if($(id))$(id).disabled=false;if($('mfSqliteRestore'))$('mfSqliteRestore').disabled=!selected;if($('mfSqliteRecover'))$('mfSqliteRecover').disabled=false;for(const id of ['mfSqliteStage','mfSqliteReceiptAudit'])if($(id))$(id).disabled=!selected;}}
function download(bytes,name){const sqlite=dec.decode(bytes.slice(0,16))==='SQLite format 3\0';const u=URL.createObjectURL(new Blob([bytes],{type:sqlite?'application/x-sqlite3':'application/gzip'})),a=document.createElement('a');a.href=u;a.download=sqlite?name:name.replace(/\.db$/i,'.mfbackup.gz');document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}
// RC200: recovery staging. Never attach the staged database to MyfntLocal or any sync writer.
const STAGE_META='__archive_manifest__';
const stageNames=data=>[...Object.keys(data.main).map(n=>'main:'+n),...Object.keys(data.media).map(n=>'media:'+n),STAGE_META].sort();
async function stageName(identity){return 'myfnt-recovery-stage-v1-'+await digest(txt.encode(JSON.stringify([identity.companyId,identity.userId])));}
async function openStage(identity,names,create){const name=await stageName(identity);return new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);let cancelled=false;r.onupgradeneeded=()=>{if(!create){r.transaction.abort();return;}for(const n of names)r.result.createObjectStore(n);};r.onblocked=()=>{cancelled=true;reject(Error('مخزن الاسترداد محجوب من نافذة أخرى'));};r.onerror=()=>reject(r.error||Error('تعذر فتح مخزن الاسترداد'));r.onsuccess=()=>{if(cancelled){r.result.close();return;}const db=r.result;if(names&&JSON.stringify([...db.objectStoreNames].sort())!==JSON.stringify(names)){db.close();reject(Error('مخطط مخزن الاسترداد المعزول غير مطابق'));return;}resolve(db);};});}
async function archiveSignatures(data){const result={};for(const db of ['main','media'])for(const [name,rows] of Object.entries(data[db])){const encoded=await Promise.all(rows.map(async r=>[await encodeValue(r.key),await encodeValue(r.value)]));encoded.sort((a,b)=>{const x=JSON.stringify(canonicalValue(a[0])),y=JSON.stringify(canonicalValue(b[0]));return x<y?-1:x>y?1:0;});result[db+':'+name]=await digest(txt.encode(JSON.stringify(canonicalValue(encoded))));}return result;}
async function readStaged(db,identity){const rows=await snapshotDB(db),manifest=rows[STAGE_META]?.find(x=>x.key==='manifest')?.value;if(!manifest||!same(manifest.owner,identity)||!same(owner(),identity))throw Error('نسخة الاسترداد المعزولة غير موجودة أو لا تخص الحساب');const data={main:{},media:{},local:manifest.local,versions:manifest.versions};for(const [name,entries] of Object.entries(rows)){if(name===STAGE_META)continue;const i=name.indexOf(':');const section=name.slice(0,i),store=name.slice(i+1);if(!['main','media'].includes(section))throw Error('مخزن استرداد غير معروف');data[section][store]=entries;}
 const summary=assertStructure(data);summary.catalogMedia=await verifyCatalogMedia(data);if(!summary.catalogMedia.complete||!identicalLocal(await archiveSignatures(data),manifest.signatures)||await digest(txt.encode(JSON.stringify(canonicalValue(data.local))))!==manifest.localHash)throw Error('محتوى الاسترداد المعزول غير مطابق للبصمات');if(!same(owner(),identity))throw Error('تغير الحساب');return {data,summary,manifest};}
async function writeStaged(data,identity,fileHash){if(!same(owner(),identity))throw Error('تغير الحساب');const summary=assertStructure(data);if(!(await verifyCatalogMedia(data)).complete||summary.historicalPaymentAuditOrphans)throw Error('نسخة إنقاذ غير مؤهلة للاستيراد المعزول الكامل');const names=stageNames(data),signatures=await archiveSignatures(data),localHash=await digest(txt.encode(JSON.stringify(canonicalValue(data.local))));if(!same(owner(),identity))throw Error('تغير الحساب');const db=await openStage(identity,names,true);try{if(!same(owner(),identity))throw Error('تغير الحساب');const tx=db.transaction(names,'readwrite'),done=transactionDone(tx);try{for(const name of names){const store=tx.objectStore(name);store.clear();if(name===STAGE_META){store.put({owner:identity,fileHash,versions:data.versions,local:data.local,localHash,signatures,createdAt:new Date().toISOString()},'manifest');continue;}const i=name.indexOf(':');for(const row of data[name.slice(0,i)][name.slice(i+1)])store.put(row.value,row.key);}}catch(e){try{tx.abort();}catch{}await done.catch(()=>{});throw e;}await done;return await readStaged(db,identity);}finally{db.close();}}
async function freshSelected(plan,identity){if(!plan)throw Error('اختر ملف النسخة وافحصه أولًا');const bytes=new Uint8Array(await plan.file.arrayBuffer());if(await digest(bytes)!==plan.fileHash)throw Error('تغير ملف النسخة منذ الفحص');const fresh=await parseSqlite(bytes);if(!same(owner(),identity))throw Error('تغير الحساب');return fresh;}
async function stageImport(){const plan=selected;if(!plan)return;await locked(async()=>{try{const identity=owner();const authority=await recoveryAuthority(identity);if(!confirm('سيتم استيراد النسخة إلى مخازن استرداد معزولة على الجهاز، دون تغيير التقويم أو جداول التشغيل أو طابور المزامنة. تُستبدل النسخة المعزولة السابقة فقط. هل توافق؟'))return;update('التحقق من النسخة قبل الاستيراد المحلي المعزول...',10);const fresh=await freshSelected(plan,identity);showQueueSummary(fresh.summary);update('حفظ كل المخازن والمعرفات والوسائط في معاملة محلية معزولة...',55,true);await authority.verify();const result=await writeStaged(fresh.data,identity,plan.fileHash);update('تم الاستيراد المعزول والتحقق من جميع بصمات المخازن. لم تتغير بيانات التشغيل ولم يُنشأ أي أمر مزامنة.',100);showQueueSummary(result.summary);}catch(e){update('لم يكتمل التحقق من الاستيراد المعزول: '+err(e).message+' — بيانات التشغيل لم تُستبدل.',0);}});}
async function inspectStage(){await locked(async()=>{try{const identity=owner();update('قراءة النسخة المحلية المعزولة والتحقق من بصماتها...',20);const db=await openStage(identity,null,false);try{const result=await readStaged(db,identity);update('النسخة المحلية المعزولة سليمة. لا ترتبط بطابور التشغيل.',100);showQueueSummary(result.summary);}finally{db.close();}}catch(e){update('تعذر فحص النسخة المحلية المعزولة: '+err(e).message,0);}});}
// Receipt audit is read-only: no push, commit, queue mutation or inferred acknowledgement.
const receiptCommand=q=>Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,q[k]]));
const receiptUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
function receiptPlan(data,identity){const ws=identity.companyId+':'+identity.userId,all=(data.main.sync_queue||[]).map(r=>r.value),single=[],groups=new Map();let terminal=0,foreign=0,held=0;for(const q of all){if(q.workspace!==ws||q.company_id!==identity.companyId){foreign++;continue;}if(['synced','superseded'].includes(q.status)){terminal++;continue;}if(!['pending','sending','failed','conflict','review_held'].includes(q.status)||q.id!==q.op_id||!receiptUuid(q.op_id)||!receiptUuid(q.entity_id)||!Number.isSafeInteger(q.base_version)||q.base_version<0||!q.payload||typeof q.payload!=='object'||Array.isArray(q.payload)||(mixedMarker(q)&&q.entity_type!=='booking_items'?(q.payload.company_id!=null&&q.payload.company_id!==identity.companyId||q.payload.id!=null&&q.payload.id!==q.entity_id):(q.payload.company_id!==identity.companyId||q.payload.id!==q.entity_id))){held++;continue;}if(q.transaction_id||q.catalog_group_members||q.group_types){if(!receiptUuid(q.transaction_id)){held++;continue;}if(!groups.has(q.transaction_id))groups.set(q.transaction_id,[]);groups.get(q.transaction_id).push(q);}else single.push(q);}
 const mixed=mixedArchiveGroups(data);const units=[];for(const [id,rows] of groups){const first=rows[0],isMixed=mixed.has(id),catalog=!isMixed&&first.entity_type==='booking_items';let ordered=null;if(isMixed){ordered=mixed.get(id);if(ordered.length!==rows.length||ordered.some(q=>!rows.includes(q)))ordered=null;}else if(catalog){const ids=first.catalog_group_members;if(Array.isArray(ids)&&ids.length===rows.length&&new Set(ids).size===ids.length&&rows.every(q=>q.entity_type==='booking_items'&&q.catalog_group_booking===first.catalog_group_booking&&JSON.stringify(q.catalog_group_members)===JSON.stringify(ids))&&receiptUuid(first.catalog_group_booking))ordered=ids.map(op=>rows.find(q=>q.op_id===op));}else{const types=first.group_types;if(Array.isArray(types)&&types.length===rows.length&&rows.length>=2&&rows.length<=5&&new Set(types).size===types.length&&rows.every(q=>!CATALOG_STORES.includes(q.entity_type)&&JSON.stringify(q.group_types)===JSON.stringify(types)))ordered=types.map(t=>rows.find(q=>q.entity_type===t));}if(!ordered||ordered.some(x=>!x)||new Set(ordered).size!==rows.length){held+=rows.length;continue;}units.push({id,kind:catalog?'catalog':'v2',mixed:isMixed,booking:first.catalog_group_booking,commands:ordered.map(receiptCommand)});}
 return {single,units,terminal,foreign,held};}
async function auditReceipts(data,identity,progress=()=>{}){const scope=window.OzanScope?.read?.(),session=scope?.sessionId;if(!session||!scope.serverVerified||navigator.onLine===false)throw Error('يلزم اتصال وجلسة موثقة لفحص الإيصالات');const token=await window.MyfntServerSession?.token?.();if(!token)throw Error('الجلسة غير متاحة');const check=()=>{const now=window.OzanScope?.read?.();if(!same(owner(),identity)||now?.sessionId!==session||!now?.serverVerified)throw Error('تغيرت الجلسة أثناء فحص الإيصالات');};const p=receiptPlan(data,identity),out={matched:0,unknown:0,mismatch:0,held:p.held,terminal:p.terminal,foreign:p.foreign,matchedIds:[]};const epochRow=(data.main.local_meta||[]).find(r=>r.key==='catalog_epoch:v1:'+identity.companyId)?.value;const epoch=epochRow?.company_id===identity.companyId?epochRow.value:null;const validEpoch=typeof epoch==='string'&&/^[a-f0-9]{64}$/.test(epoch)&&epoch!=='0'.repeat(64);
 const call=async(path,body)=>{check();const r=await window.OzanApi.request(path,{method:'POST',body,expectedToken:token});check();if(!r?.ok)throw Error(r?.code||'RECEIPT_CHECK_FAILED');return r;};let done=0;const total=p.single.length+p.units.reduce((a,g)=>a+g.commands.length,0);const tick=n=>{done+=n;progress(done,total);};
 for(const catalog of [false,true]){const rows=p.single.filter(q=>CATALOG_STORES.includes(q.entity_type)===catalog);if(catalog&&!validEpoch){out.held+=rows.length;tick(rows.length);continue;}for(let i=0;i<rows.length;i+=50){const commands=rows.slice(i,i+50).map(receiptCommand);const r=await call('/sync/operations/match-receipts'+(catalog?'?catalog_epoch='+epoch:''),{commands});if(!Array.isArray(r.results)||r.results.length!==commands.length)throw Error('إيصالات غير مكتملة');const seen=new Set();for(const x of r.results){const c=commands.find(q=>q.op_id===x.op_id);if(!c||seen.has(x.op_id)||x.entity_id!==c.entity_id||!['matched','mismatch','unconfirmed'].includes(x.state))throw Error('إيصال غير مطابق');seen.add(x.op_id);if(x.state==='matched'){if(x.receipt?.op_id!==c.op_id||x.receipt?.entity_id!==c.entity_id||x.receipt?.status!=='synced'||!Number.isSafeInteger(x.receipt?.server_version)||x.receipt.server_version<1)throw Error('إيصال غير صالح');out.matched++;out.matchedIds.push(c.op_id);}else out[x.state==='mismatch'?'mismatch':'unknown']++;}tick(commands.length);}}
 for(const g of p.units){const n=g.commands.length;if(g.kind==='catalog'&&!validEpoch){out.held+=n;tick(n);continue;}const r=g.kind==='catalog'?await call('/sync/catalog/recover-group?catalog_epoch='+epoch,{transaction_id:g.id,booking_id:g.booking,commands:g.commands}):await call('/sync/v2/transactions/'+encodeURIComponent(g.id)+'/match-receipt',{commands:g.commands});const v=r.result;const state=g.kind==='catalog'?v?.status:r.state;if(g.kind==='catalog'&&(r.company_id!==identity.companyId||v?.transaction_id!==g.id||v?.booking_id!==g.booking))throw Error('إيصال مجموعة غير مطابق');if(state==='committed'||state==='matched'){if(v?.status!=='committed'||v.transaction_id!==g.id||!Array.isArray(v.receipts)||v.receipts.length!==n||g.commands.some(c=>v.receipts.filter(a=>a.op_id===c.op_id&&a.entity_id===c.entity_id&&a.status==='synced'&&Number.isSafeInteger(a.server_version)&&a.server_version>0).length!==1))throw Error('إيصال مجموعة غير مكتمل');out.matched+=n;out.matchedIds.push(...g.commands.map(c=>c.op_id));}else if(['unknown','unconfirmed'].includes(state))out.unknown+=n;else if(state==='mismatch')out.mismatch+=n;else if(['held','abandoned'].includes(state))out.held+=n;else throw Error('حالة مجموعة غير معروفة');tick(n);}return out;}
async function receiptAudit(){const plan=selected;if(!plan)return;await locked(async()=>{try{const identity=owner(),fresh=await freshSelected(plan,identity);showQueueSummary(fresh.summary);update('فحص إيصالات العمليات فقط؛ لا يتم إرسال أي تعديل...',10,true);const r=await auditReceipts(fresh.data,identity,(d,t)=>update('تم فحص '+d+' / '+t+' أمرًا...',10+(t?d/t*85:85),true));update('نتيجة قراءة الإيصالات: '+r.matched+' مؤكدة ببصمتها، '+r.unknown+' غير مؤكدة، '+r.mismatch+' مختلفة، '+r.held+' تحتاج مراجعة، '+r.terminal+' نهائية حسب النسخة، '+r.foreign+' خارج مساحة الحساب. لا تعني الإيصالات المفقودة أن العمليات لم تصل. لم تُكتب أي بيانات.',100,true);}catch(e){update('فحص الإيصالات لم يكتمل: '+err(e).message+' — لم تُرسل أي كتابة.',0,true);}});}
async function exportRescue(data,identity,reason){
 const {bytes}=await buildOffline(data,()=>{},{rescue:true});
 const obj=JSON.parse(dec.decode(await ungzip(bytes)));
 if(obj.format!=='MYFNT_RESCUE_READ_ONLY_V1'||!same(obj.owner,identity)||await digest(txt.encode(JSON.stringify(obj.data)))!==obj.checksum)throw Error('فشل تحقق ملف الإنقاذ');
 const decoded={main:{},media:{},local:obj.data.local,versions:obj.data.versions};
 for(const db of ['main','media'])for(const [name,rows] of Object.entries(obj.data[db]))decoded[db][name]=rows.map(([key,value])=>({key:decodeValue(key),value:decodeValue(value)}));
 await assertExportRoundTrip(data,decoded);
 if(!same(identity,owner()))throw Error('تغير الحساب أثناء الإنقاذ');
 download(bytes,'MYFNT_RESCUE_'+new Date().toISOString().replace(/[:.]/g,'-')+'.db');
 update('تم تجهيز ملف إنقاذ غير قابل للاستيراد المباشر. لم تُعدّل البيانات. سبب عدم اعتماد النسخة: '+reason+' | احفظ الملف محليًا في مكان آمن؛ غير مشفر.',100);
}
async function create(){await locked(async()=>{try{const identity=owner();for(let attempt=0;attempt<2;attempt++){try{if(!same(identity,owner()))throw Error('تغير الحساب أثناء النسخ');update('قراءة جميع مخازن التطبيق والوسائط وطابور المزامنة...',5);const data=await snapshotAll();if(!same(identity,owner()))throw Error('تغير الحساب أثناء النسخ');let counts;try{counts=assertStructure(data)}catch(e){await exportRescue(data,identity,err(e).message);return;}showQueueSummary(counts);
 update('تجميع نسخة SQLite أو أرشيف مضغوط يعمل دون اتصال...',21,true);const progress=p=>update('ضغط مخازن التطبيق: '+Math.round(p*100)+'%',25+p*60,true);const {bytes}=await ($('mfSqlitePortable')?.checked?buildOffline(data,progress):buildPortable(data,progress));
 update('التحقق من سلامة الملف المنشأ...',86,true);const check=await parseSqlite(bytes);counts.catalogMedia=check.summary.catalogMedia;if(!same(identity,owner()))throw Error('تغير الحساب أثناء النسخ');if(check.summary.rows!==counts.rows)throw Error('عدد السجلات تغير أثناء التغليف');await assertExportRoundTrip(data,check.data);
 update('مطابقة جميع السجلات مع التخزين الفعلي قبل التنزيل...',93,true);
 const latest=await snapshotAll();await assertSnapshotUnchanged(data,latest,{liveExport:true});if(!same(identity,owner()))throw Error('تغير الحساب قبل تنزيل النسخة');
 download(bytes,'MYFNT_FULL_'+new Date().toISOString().replace(/[:.]/g,'-')+'.db');
 try{const cid=window.OzanScope?.read?.()?.companyId||'';if(cid)localStorage.setItem('myfnt.backup-download-attempt.v1.'+encodeURIComponent(cid),new Date().toISOString());}catch{}
 const warn=counts.historicalAuditOrphans?' — تنبيه: '+counts.historicalAuditOrphans+' مراجعة بلا سجل أصلي ('+(counts.historicalPaymentAuditOrphans||0)+' لسندات). حُفظت الأدلة كاملة في نسخة الإنقاذ، لكن الاستعادة المالية محظورة حتى مراجعة السبب.':'';
 update((counts.catalogMedia?.complete?'تم إنشاء نسخة شاملة ':'تم إنشاء نسخة إنقاذ ')+(bytes.length/1024).toFixed(1)+' KB — '+counts.rows+' سجل، '+counts.bookings+' حجز، '+counts.payments+' سند، '+counts.products+' صنف، '+counts.addons+' إضافة، '+counts.booking_items+' تفاصيل حجز، '+counts.queue+' أمر مزامنة، '+counts.media+' وسيط. احفظ الملف في مكان آمن؛ النسخة غير مشفّرة وقد تحتوي بيانات عملاء.'+warn+mediaWarning(counts),100);showQueueSummary(counts);
 if(counts.historicalAuditOrphans)console.warn('[MYFNT backup historical audit orphans]',counts.historicalAuditOrphans,counts.historicalAuditSample);
 return;
 }catch(e){if(attempt===0&&e?.code==='BACKUP_LOCAL_CHANGED'&&same(identity,owner())){update('تغيرت تفضيلات التشغيل؛ إعادة التقاط النسخة مرة واحدة...',5);continue;}throw e;}}
 }catch(e){update('فشل إنشاء النسخة دون تعديل بيانات الجهاز: '+err(e).message,0);console.error(e)}})}
async function inspect(){await locked(async()=>{selected=null;if($('mfSqliteRestore'))$('mfSqliteRestore').disabled=true;try{const file=$('mfSqliteFile')?.files?.[0];if(!file){update('اختر ملف نسخة .db أو .mfbackup.gz أولًا، ثم اضغط «فحص الملف». لم يحدث أي تغيير.',0);return;}if(file.size>300*1024*1024)throw Error('ملف النسخة كبير جدًا للفحص في المتصفح');update('قراءة الملف والتحقق من سلامة النسخة...',6);
 const bytes=new Uint8Array(await file.arrayBuffer()),fileHash=await digest(bytes);update('فحص SHA-256 والعلاقات والأرصدة...',22);
 const parsed=await parseSqlite(bytes),current=await snapshotAll();rejectLegacyCatalogLoss(parsed.data,current);if(parsed.data.versions.main!==current.versions.main||parsed.data.versions.media!==current.versions.media)throw Error('النسخة تستخدم إصدارات قاعدة مختلفة؛ الاستعادة مرفوضة');
 const s=parsed.summary;selected={file,fileHash,parsed};
 if($('mfSqliteRestore'))$('mfSqliteRestore').textContent=laravelConnected()?'استرداد ومصالحة من الجهاز الرئيسي':'الاستعادة تتطلب حساب Laravel موثقًا';
 const warn=s.historicalAuditOrphans?' تحذير: '+s.historicalAuditOrphans+' مراجعة تاريخية بلا أصل، منها '+(s.historicalPaymentAuditOrphans||0)+' مراجعة سند. لم تُحذف البيانات؛ تُمنع الاستعادة إذا نقص سجل سند.':'';
 update((s.catalogMedia?.complete?'فحص ناجح — ':'فحص نسخة إنقاذ — ')+s.rows+' سجلًا | '+s.bookings+' حجزًا | '+s.payments+' سندًا | '+s.products+' صنفًا | '+s.addons+' إضافة | '+s.booking_items+' تفاصيل حجز | '+s.queue+' أمر مزامنة إجماليًا | '+s.media+' وسيطًا. '+(laravelConnected()?restorePolicyNotice:'الاستعادة ستستبدل جميع بيانات التطبيق عدا المستخدم/المصادقة والثيم.')+warn+mediaWarning(s)+(laravelConnected()?' '+reconciliationNotice(parsed.data,owner()):''),100);showQueueSummary(s);
 }catch(e){selected=null;update('فشل الفحص دون أي تغيير: '+err(e).message,0);console.error(e)}});if($('mfSqliteRestore'))$('mfSqliteRestore').disabled=!selected}
// RC89 reconciliation: staged operation-by-operation server review. Never writes IndexedDB
// or deletes local media or old queues; a complete historical snapshot is NOT bulk-replayed.
// RC119: preserve command identity; never replay a manually held or foreign command.
function reconciliationCommands(entries,identity){
 const workspace=`${identity.companyId}:${identity.userId}`,commands=[],seen=new Set();
 for(const entry of entries){const row=entry?.value;
  if(!row||typeof row!=='object')throw Error('سجل طابور غير صالح في النسخة');
  if(row.workspace!==workspace||row.company_id!==identity.companyId){
   // An archive can contain another workspace. It must not be replayed in this one.
   if(row.workspace===workspace||row.company_id===identity.companyId)throw Error('هوية أمر المزامنة غير مطابقة لمساحة الحساب');
   if(!row.workspace||!row.company_id)throw Error('تعذر تحديد مالك أمر المزامنة');
   continue;
  }
  if(['synced','superseded'].includes(row.status))continue;
  if(row.transaction_id||row.group_types||row.catalog_group_members)throw Error('النسخة تحتوي معاملة جماعية؛ المصالحة الفردية محظورة حمايةً للذرية. استخدم فحص الإيصالات.');
  if(CATALOG_STORES.includes(row.entity_type))throw Error('توجد أوامر كتالوج في النسخة؛ يلزم مسار استرداد الكتالوج المخصص والتحقق من جيل المزامنة. لم تُرسل أي عملية.');
  if(row.status==='review_held'||row.status==='conflict'||(row.status==='failed'&&row.retryable!==true))throw Error('توجد عمليات محجوزة للمراجعة؛ لا يمكن تجاوز قرار المراجعة بالاستعادة');
  if(!['pending','failed','sending'].includes(row.status))throw Error('حالة أمر مزامنة غير معروفة');
  const op=row.op_id||row.id;
  if(!op||seen.has(op)||(row.op_id&&row.id&&row.op_id!==row.id)||!Number.isSafeInteger(row.base_version)||row.base_version<0||!row.payload||typeof row.payload!=='object'||Array.isArray(row.payload))throw Error('أمر مزامنة مكرر أو غير مكتمل');
  if(row.payload.company_id!=null&&row.payload.company_id!==identity.companyId)throw Error('محتوى أمر يتبع شركة أخرى');
  seen.add(op);commands.push({op_id:op,entity_type:row.entity_type,entity_id:row.entity_id,operation:row.operation,base_version:row.base_version,payload:row.payload,company_id:row.company_id});
 }
 return commands;
}
// RC201: server-authoritative recovery. An archive is evidence, not a fresh dataset.
async function recoveryAuthority(identity){
 if(!laravelConnected()||navigator.onLine===false||window.MyfntServerSession?.isOfflineVerified?.())throw Error('الاستعادة تتطلب إنترنت واتصالًا موثقًا بخادم Laravel من الجهاز الرئيسي.');
 const session=window.OzanScope?.read?.()?.sessionId,token=await window.MyfntServerSession?.token?.();
 const check=()=>{const scope=window.OzanScope?.read?.();if(!session||!token||!same(owner(),identity)||scope?.sessionId!==session||scope?.serverVerified!==true||navigator.onLine===false||window.MyfntServerSession?.isOfflineVerified?.())throw Error('تغيرت الجلسة أو انقطع الاتصال؛ أوقفت الاستعادة.');};
 const call=async(path,options={})=>{check();const out=await window.OzanApi.request(path,{...options,expectedToken:token});check();if(!out?.ok)throw Error(out?.code||'RECOVERY_REQUEST_FAILED');return out;};
 const verify=async()=>{const r=await call('/session/capabilities',{method:'GET'});if(r.is_primary!==true||r.company_status!=='active')throw Error('الاستعادة متاحة للجهاز الرئيسي النشط فقط.');return true;};
 await verify();return {check,call,verify,token};
}
function recoveryUnits(data,identity){
 const plan=receiptPlan(data,identity);if(plan.units.some(u=>u.mixed))throw Error('V2_MIXED_RECOVERY_NOT_READY: يمكن فحص إيصالات هذه المجموعة فقط؛ الاسترداد المؤجل لا يرسلها.');const byId=new Map((data.main.sync_queue||[]).map(r=>[r.value.op_id,r.value]));
 const eligible=q=>q&&(['pending','sending'].includes(q.status)||q.status==='failed'&&q.retryable===true);
 if(plan.held)throw Error('توجد أوامر أو مجموعات غير مكتملة في النسخة؛ يلزم مراجعتها أولًا.');
 const units=[...plan.single.map(q=>({kind:'single',commands:[receiptCommand(q)]})),...plan.units];
 for(const u of units){if(u.commands.some(c=>!eligible(byId.get(c.op_id))))throw Error('توجد أوامر متعارضة أو محجوزة للمراجعة؛ لا يمكن تجاوزها بالاستعادة.');}
 // Preserve unit identity; parents before children, and original time order within each lane.
 const rank=u=>u.kind==='catalog'||u.commands.some(c=>c.entity_type==='booking_items')?3:u.commands.some(c=>['products','addons'].includes(c.entity_type))?2:u.commands.some(c=>['company_settings','booking_packages','booking_types'].includes(c.entity_type))?0:1;
 const stamp=u=>u.commands.map(c=>String(byId.get(c.op_id)?.created_at||'')).sort()[0]||'';
 units.sort((a,b)=>rank(a)-rank(b)||stamp(a).localeCompare(stamp(b)));
 return {units,byId,terminal:plan.terminal,foreign:plan.foreign};
}
function backupEpoch(data,identity){const row=(data.main.local_meta||[]).find(x=>x.key==='catalog_epoch:v1:'+identity.companyId)?.value;return row?.company_id===identity.companyId&&typeof row.value==='string'&&/^[a-f0-9]{64}$/.test(row.value)&&row.value!=='0'.repeat(64)?row.value:null;}
function validateRecoveryAck(unit,response,identity){
 if(response?.ok!==true||response.company_id!==identity.companyId||typeof response.previously_committed!=='boolean')throw Error('إقرار استرداد غير مطابق');
 const v=response.result,rows=unit.kind==='single'?[v]:v?.receipts;
 if(unit.kind!=='single'&&(v?.status!=='committed'||v.transaction_id!==unit.id||unit.kind==='catalog'&&v.booking_id!==unit.booking))throw Error('إقرار مجموعة غير مطابق');
 if(!Array.isArray(rows)||rows.length!==unit.commands.length||unit.commands.some(c=>rows.filter(a=>a?.op_id===c.op_id&&a.entity_id===c.entity_id&&a.status==='synced'&&Number.isSafeInteger(a.server_version)&&a.server_version>0).length!==1))throw Error('إقرار ناقص؛ احتفظ بالملف وأعد فحص الإيصالات.');
 return rows.length;
}
async function recoverArchivedMedia(data,identity,unit,byId,epoch,authority,uploaded){
 for(const c of unit.commands){if(!['products','addons'].includes(c.entity_type)||c.operation!=='upsert')continue;
  const deps=byId.get(c.op_id)?.catalog_media_hashes||[];
  for(const h of deps){if(uploaded.has(h))continue;if(!epoch||!/^[a-f0-9]{64}$/.test(h))throw Error('بصمة صورة أو جيل مزامنة غير صالح');
   const name='catalog:'+h,key=identity.userId+'|'+identity.companyId+'|'+name,row=(data.media.media||[]).find(x=>x.key===key)?.value;
   if(!row||row.sha256!==h||!(row.blob instanceof Blob)||await digest(await row.blob.arrayBuffer())!==h)throw Error('صورة مطلوبة للاسترداد مفقودة أو تالفة');
   authority.check();const form=new FormData();form.append('name',name);form.append('image',row.blob,'image.'+({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[row.blob.type]||'invalid'));
   const reply=await window.MyfntMedia.sendFormWithProgress('/api/v1/backup/reconcile/media?catalog_epoch='+epoch,authority.token,form);authority.check();
   if(!reply?.ok||reply.body?.ok!==true||reply.body.name!==name||reply.body.sha256!==h||reply.body.size_bytes!==row.blob.size)throw Error('لم يؤكد الخادم رفع الصورة؛ توقف الاسترداد دون إرسال سجلها (HTTP '+(reply?.status||0)+').');
   uploaded.add(h);
  }
 }
}
const RECOVERY_CHECK_TABLES=['company_settings','booking_packages','booking_types','customers','bookings','payments','calendar_blocks','alert_rules','sms_approvals','booking_audit','payment_audit','sms_templates','products','addons','booking_items'];
async function verifyRestoredRows(archive,local,identity,authority,progress=()=>{}){
 const rows=[],localRows=new Map();for(const type of RECOVERY_CHECK_TABLES){for(const r of local.main[type]||[])if(r.value.company_id===identity.companyId)localRows.set(type+':'+r.key,r.value);for(const r of archive.main[type]||[])if(r.value.company_id===identity.companyId){if(!receiptUuid(r.key))throw Error('معرف أرشيف غير صالح للفحص');rows.push({type,id:r.key});}}
 const out={checked:0,missingServer:0,missingLocal:0,behindLocal:0,verified:0};
 for(let i=0;i<rows.length;i+=200){const batch=rows.slice(i,i+200),expected=new Set(batch.map(r=>r.type+':'+r.id));const response=await authority.call('/backup/reconcile/check-rows',{method:'POST',body:{rows:batch}});
  if(response.company_id!==identity.companyId||!Array.isArray(response.rows)||response.rows.length!==batch.length)throw Error('نتيجة مطابقة السجلات غير مكتملة');
  for(const r of response.rows){const key=r.type+':'+r.id;if(!expected.delete(key)||typeof r.deleted!=='boolean'||r.version!==null&&(!Number.isSafeInteger(r.version)||r.version<1))throw Error('نتيجة مطابقة معرف أو إصدار غير صالحة');out.checked++;const found=localRows.get(key);if(r.version===null)out.missingServer++;else if(r.deleted&&!found)out.verified++;else if(!found)out.missingLocal++;else if(!Number.isSafeInteger(found.server_version)||found.server_version!==r.version||r.deleted&&found.deleted!==true)out.behindLocal++;else out.verified++;}progress(out.checked,rows.length);
 }return out;
}
async function restore(){const plan=selected;if(!plan)return;await locked(async()=>{let confirmed=0;try{
 const identity=owner(),authority=await recoveryAuthority(identity),fresh=await freshSelected(plan,identity);
 showQueueSummary(fresh.summary);update('فحص أهلية الاسترداد والأوامر الأصلية...',5,true);
 if(fresh.summary.historicalPaymentAuditOrphans||!fresh.summary.catalogMedia?.complete)throw Error('نسخة إنقاذ تحتوي علاقات مالية أو وسائط ناقصة.');
 if(readRecovery())throw Error('توجد علامة استعادة غير مكتملة؛ لا تبدأ عملية استعادة أخرى قبل مراجعة نقطة الإنقاذ.');
 const replay=recoveryUnits(fresh.data,identity),epoch=backupEpoch(fresh.data,identity);
 await authority.call('/bootstrap/manifest',{method:'GET'}); // Must pass before any replay or media upload.
 const baseline=await snapshotAll();const current=(baseline.main.sync_queue||[]).filter(x=>x.value?.company_id===identity.companyId&&!['synced','superseded'].includes(x.value?.status));
 if(current.length)throw Error('يوجد '+current.length+' أمر غير نهائي في الجهاز الحالي. أكمل مزامنته أو راجع تعارضاته قبل الاسترداد.');
 const receipts=await auditReceipts(fresh.data,identity,(d,t)=>update('فحص الإيصالات: '+d+' / '+t,5+(t?d/t*20:20),true));
 if(receipts.mismatch||receipts.held)throw Error('توجد إيصالات مختلفة أو عمليات محجوزة؛ أوقف الاسترداد دون كتابة.');
 const matched=new Set(receipts.matchedIds),pending=replay.units.filter(u=>!u.commands.every(c=>matched.has(c.op_id)));
 if(pending.some(u=>u.commands.some(c=>matched.has(c.op_id))))throw Error('مجموعة مؤكدة جزئيًا؛ لا يجوز تفكيكها.');
 if(!confirm('فحص الإيصالات: '+receipts.matched+' أمرًا مؤكدًا سابقًا، '+receipts.unknown+' غير مؤكد. سيُسترد المؤهل بالمعرف والإصدار الأصلي ثم تُجلب بيانات الخادم. لن تُستبدل بيانات الخادم بلقطة تاريخية، وقد تتوقف العملية عند تعارض. هل توافق؟'))return;
 await authority.verify();
 // Keep the selected file intact; no clearing of local stores or queue in recovery.
 const uploaded=new Set();let unitsDone=0;
 for(const u of pending){authority.check();const cat=u.kind==='catalog'||u.commands.some(c=>CATALOG_STORES.includes(c.entity_type));if(cat&&!epoch)throw Error('جيل الكتالوج غير مثبت في النسخة.');
  await recoverArchivedMedia(fresh.data,identity,u,replay.byId,epoch,authority,uploaded);
  const body={kind:u.kind,commands:u.commands,...(u.kind!=='single'?{transaction_id:u.id}:{}),...(u.kind==='catalog'?{booking_id:u.booking}:{})};
  const result=await authority.call('/backup/reconcile/unit'+(cat?'?catalog_epoch='+epoch:''),{method:'POST',body});confirmed+=validateRecoveryAck(u,result,identity);unitsDone++;update('تم تأكيد '+confirmed+' أمرًا إضافيًا؛ '+unitsDone+' / '+pending.length+' معاملة.',25+(pending.length?unitsDone/pending.length*45:45),true);
 }
 // Bootstrap existing server data via its read-only reconciliation contract, not by copying archive rows.
 await authority.verify();update('جلب السجلات المعتمدة من الخادم إلى الجهاز...',75,true);
 if(!window.MyfntBootstrap?.start||!window.MyfntCatalogSync?.refreshSnapshot)throw Error('محرك إعادة الجلب غير متاح');
 const core=await window.MyfntBootstrap.start({restart:true,archive:true,showOverlay:false,recoveryReadOnly:true});authority.check();
 if(core?.coreComplete!==true||core?.workingReady!==true)throw Error('جلب البيانات الأساسية لم يكتمل؛ استأنف بعد عودة الاتصال.');
 const catalog=await window.MyfntCatalogSync.refreshSnapshot();authority.check();
 if(!(catalog?.snapshot===true||catalog?.disabled===true&&window.MyfntCatalogSync.status()?.required===false))throw Error('لم يكتمل جلب لقطة الكتالوج؛ استأنف الاسترداد دون إعادة إنشاء السجلات.');
 await authority.verify();await window.MyfntHydration?.hydrate?.({reason:'backup-recovery'});authority.check();
 const verified=await verifyRestoredRows(fresh.data,await snapshotAll(),identity,authority,(d,t)=>update('مطابقة معرفات السجلات: '+d+' / '+t,90+(t?d/t*9:9),true));
 if(verified.missingServer||verified.missingLocal||verified.behindLocal)throw Error('مطابقة المعرفات: '+verified.verified+' سليمة، '+verified.missingServer+' لا وجود لها على الخادم، '+verified.missingLocal+' لم تُجلب محليًا، '+verified.behindLocal+' أقدم محليًا. لم تُنشأ سجلات تاريخية جديدة.');
 update('تأكيد '+(receipts.matched+confirmed)+' أمرًا من النسخة وجلب البيانات المعتمدة، ومطابقة '+verified.verified+' معرفًا وإصدارًا من جداول المزامنة. احتفظ بالنسخة الأصلية. لم يُمسح طابور الجهاز.',100,true);
 }catch(e){update('الاسترداد لم يكتمل: '+err(e).message+' | أوامر مؤكدة في هذه المحاولة: '+confirmed+'. احتفظ بالملف؛ أعد الفحص قبل الاستئناف. لم تُستبدل جداول الجهاز بالنسخة.',0,true);console.error(e);}});}
// التعافي يطلب موافقة صريحة؛ لا يعيد كتابة قاعدة البيانات تلقائيًا عند بدء التطبيق.
async function recoverInterrupted(){await locked(async()=>{try{await recoveryAuthority(owner());if(!readRecovery()){update('لا توجد استعادة محلية غير مكتملة.',100);return;}throw Error('توجد نقطة إنقاذ من إصدار سابق. لا تستبدل جداول التشغيل مباشرة؛ احتفظ بالملف واطلب مراجعة نقطة الإنقاذ.');}catch(e){update(err(e).message,0);}});}
async function diagnostic(){try{const data=await snapshotAll(),s=assertStructure(data);
 const warning=s.historicalAuditOrphans?' | تنبيه: '+s.historicalAuditOrphans+' مراجعة تاريخية بلا حجز حالي؛ محفوظة ولن تُحذف.':'';
 update('قاعدة الجهاز: '+s.bookings+' حجز | '+s.payments+' سند | '+s.queue+' أمر مزامنة | '+s.media+' وسيط | '+s.stores+' مخزن. قراءة فقط.'+(laravelConnected()?' | '+restorePolicyNotice:'')+' وضع النسخ دون اتصال يستخدم أرشيف .mfbackup.gz؛ ملفات SQLite الأصلية تحتاج sql.js.'+warning,100);showQueueSummary(s);
 if(s.historicalAuditOrphans)console.warn('[MYFNT audit integrity read-only]',s.historicalAuditSample);
 }catch(e){update('تعذر فحص الجهاز: '+err(e).message,0)}}
document.addEventListener('click',e=>{if(e.target.closest('#myfntSqliteLauncher')){e.preventDefault();window.openWindow?.('myfntSQLiteWindow')}if(e.target.closest('#mfBackupOpenUnified')){e.preventDefault();window.openWindow?.('myfntSQLiteWindow')}});
document.addEventListener('DOMContentLoaded',()=>{warnUnfinished();$('mfSqliteCreate')?.addEventListener('click',create);$('mfSqlitePreflight')?.addEventListener('click',inspect);$('mfSqliteRestore')?.addEventListener('click',restore);$('mfSqliteDiagnostic')?.addEventListener('click',()=>locked(diagnostic));$('mfSqliteStage')?.addEventListener('click',stageImport);$('mfSqliteStageInspect')?.addEventListener('click',inspectStage);$('mfSqliteReceiptAudit')?.addEventListener('click',receiptAudit);$('mfSqliteRecover')?.addEventListener('click',recoverInterrupted);$('mfSqliteFile')?.addEventListener('change',()=>{selected=null;for(const id of ['mfSqliteRestore','mfSqliteStage','mfSqliteReceiptAudit'])if($(id))$(id).disabled=true;update('ملف جديد؛ اضغط فحص الملف قبل الاستعادة',0)})});
})();
