/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: اختبارات انحدار أساسية للحجوزات والتفاعل.
 * الدوال الأساسية الموجودة: `run`.
 * نقطة التكامل: `MyfntRegressionTests`، `MyfntFix58Tests`.
 * آلية العمل والأداء: اختبارات تشخيصية فقط؛ لا تشغلها دوريًا على بيانات المستخدم.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.7 — non-destructive architecture regression tests.
 * These tests never create/delete production rows. They verify pure contracts and canonical identity behavior only.
 */
'use strict';
(()=>{
 const UUID='123e4567-e89b-42d3-a456-426614174000';
 const result=(name,ok,detail='')=>({name,ok:Boolean(ok),detail:String(detail||'')});
 async function run(){
  const tests=[];
  try{
   const row={id:UUID,legacy_id:'standalone-receipt-1',booking_id:null,booking_legacy_id:'',customer_id:null,amount_minor:12500,currency:'YER',direction:'in',receipt_no:'900001',movement_no:'900001',posted_at:'2026-10-02T12:00:00.000Z',status:'posted'};
   const payment=window.MyfntMappers?.payment?.fromRow?.(row,{bookingByUuid:new Map(),customerByUuid:new Map()});
   const keep=window.MyfntHydration?.testHooks?.keepHydratedPayment?.(payment);
   tests.push(result('سند بدون حجز يبقى بعد Hydration/إعادة التشغيل',payment?.id==='standalone-receipt-1'&&payment?.bookingId===''&&keep===true,`bookingId=${payment?.bookingId??'null'}`));
  }catch(e){tests.push(result('سند بدون حجز يبقى بعد Hydration/إعادة التشغيل',false,e.message));}
  try{
   const canonical=await window.MyfntLocal?.uuidFor?.('bookings',UUID);
   tests.push(result('UUID القانوني لا يتغير',canonical===UUID,canonical||'no-result'));
  }catch(e){tests.push(result('UUID القانوني لا يتغير',false,e.message));}
  try{
   const policy=window.MyfntOffline?.restorePolicy?.();
   tests.push(result('Restore لا ينشئ Sync Queue',policy?.enqueue===false&&policy?.createsQueue===false&&policy?.reason==='restore',JSON.stringify(policy||{})));
  }catch(e){tests.push(result('Restore لا ينشئ Sync Queue',false,e.message));}
  try{
   const display=window.MyfntPhone?.display?.('+967777123456'),digits=window.MyfntPhone?.digits?.('777123456');
   tests.push(result('عرض الهاتف محلي والإرسال يعيد 967',display==='777123456'&&digits==='967777123456',`display=${display}; digits=${digits}`));
  }catch(e){tests.push(result('عرض الهاتف محلي والإرسال يعيد 967',false,e.message));}
  try{
   const b=window.MyfntBackup,ok=!!b&&b.filename?.('2026-10-03')==='myfnt-backup-2026-10-03.db'&&b.excludedStores?.includes?.('sync_queue')&&b.excludedStores?.includes?.('users');
   tests.push(result('نسخة .db تستبعد Queue والجلسات/الحسابات الحساسة',ok,b?.filename?.('2026-10-03')||'backup module missing'));
  }catch(e){tests.push(result('نسخة .db تستبعد Queue والجلسات/الحسابات الحساسة',false,e.message));}
  try{
   const registry=window.MyfntEventRegistry,policy=window.MyfntCommunicationPolicy,regCodes=registry?.communicationEvents?.().map(x=>x.code).sort()||[],policyCodes=(policy?.events||[]).map(x=>x.code).sort(),smartRequired=['booking.amount_missing','booking.overpaid','booking.unpaid_after_event','booking.temporary_expired'];
   const aligned=regCodes.length>0&&JSON.stringify(regCodes)===JSON.stringify(policyCodes),smartOk=smartRequired.every(code=>!!registry?.definition?.(code));
   tests.push(result('Event Registry موحد مع Communication Policy ومراقبات Smart',aligned&&smartOk,`communication=${regCodes.length}; smart=${smartOk}`));
  }catch(e){tests.push(result('Event Registry موحد مع Communication Policy ومراقبات Smart',false,e.message));}
  try{
   const hooks=window.MyfntBootstrap?.testHooks,fixture={replacePending:true,reconciliation:{conflict:1,'local-newer':0,'identity-conflict':0},tables:{'working:bookings':{done:true},'archive:bookings':{done:true}}};
   const blocked=hooks?.hasBlockingReconciliation?.(fixture)===true,canPrune=hooks?.canFinalizeReplacement?.(fixture)===true;
   tests.push(result('Bootstrap لا يمسح Local data عند Conflict',blocked&&!canPrune,`blocked=${blocked}; canPrune=${canPrune}`));
  }catch(e){tests.push(result('Bootstrap لا يمسح Local data عند Conflict',false,e.message));}
  try{
   const authority=window.MyfntRepositories?.authority?.();
   tests.push(result('IndexedDB هو السلطة القانونية وLocalStorage توافق فقط',authority?.version>=2&&authority?.domain==='indexeddb'&&authority?.legacySyncReads==='compatibility-only',JSON.stringify(authority||{})));
  }catch(e){tests.push(result('IndexedDB هو السلطة القانونية وLocalStorage توافق فقط',false,e.message));}
  const reach=window.MyfntConnectivity?.status?.();tests.push(result('مراقب الاتصال لا يعتبر إشارة الشبكة إثباتًا للخادم',!!reach&&['unknown','offline','unverified','server-unavailable','rate-limited','ready','weak','writes-disabled'].includes(reach.state),reach?.state||'missing'));
  return {version:'2.17.172',generatedAt:new Date().toISOString(),healthy:tests.every(x=>x.ok),passed:tests.filter(x=>x.ok).length,total:tests.length,tests};
 }
 window.MyfntRegressionTests=Object.freeze({run});

// 2.14.11: preview phone contract uses the centralized MyfntPhone service.
try{
  const sample=window.MyfntPhone?.display?.(window.MyfntPhone?.digits?.('777123456')||'777123456');
  if(!sample) throw new Error('preview phone formatting unavailable');
}catch(err){ console.error('[Regression] preview phone contract',err); }
})();


/* Fix58: isolated real-IndexedDB recovery regression lab.
 * Uses a disposable, separately named database. Never opens or changes production DB.
 * Tests the browser engine's upgrade-abort, atomic rollback, and queue persistence.
 * This does NOT yet exercise MyfntLocal.applyRemoteChanges end-to-end.
 */
(()=>{
 'use strict';
 const prefix='myfnt-fix58-isolated-test-';
 const result=(name,passed,detail='')=>({name,passed:!!passed,detail:String(detail)});
 const request=(r)=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('IndexedDB request failed'));});
 const transaction=(db,stores,mode,work)=>new Promise((resolve,reject)=>{
  const tx=db.transaction(stores,mode);let completed=false;
  tx.oncomplete=()=>{completed=true;resolve(true);};
  tx.onabort=()=>reject(tx.error||Error('transaction aborted'));
  try{work(tx);}catch(e){try{tx.abort();}catch(_){} reject(e);}
 });
 const openDb=(name,version,upgrade)=>new Promise((resolve,reject)=>{
  const r=indexedDB.open(name,version);
  r.onupgradeneeded=e=>upgrade?.(r.result,r.transaction,e.oldVersion);
  r.onsuccess=()=>resolve(r.result);
  r.onerror=()=>reject(r.error||Error('open failed'));
  r.onblocked=()=>reject(Error('test database blocked'));
 });
 const drop=(name)=>new Promise(resolve=>{
  const r=indexedDB.deleteDatabase(name);r.onsuccess=r.onerror=r.onblocked=()=>resolve();
 });
 async function run(){
  const tests=[];
  if(!globalThis.indexedDB)return {healthy:false,tests:[result('IndexedDB available',false)]};
  const name=prefix+Date.now()+'-'+Math.random().toString(36).slice(2);let db;
  try{
   db=await openDb(name,1,(d)=>d.createObjectStore('bookings',{keyPath:'id'}));
   await transaction(db,['bookings'],'readwrite',tx=>tx.objectStore('bookings').put({id:'original',amount_minor:2300}));
   db.close();db=null;
   try{
    db=await openDb(name,17,(d,tx,oldVersion)=>{if(oldVersion>0){tx.abort();return;}d.createObjectStore('bookings',{keyPath:'id'});});
    tests.push(result('legacy upgrade abort',false,'old DB upgrade unexpectedly committed'));db.close();db=null;
   }catch(e){tests.push(result('legacy upgrade abort',true,e.name));}
   db=await openDb(name,1);
   const old=await request(db.transaction('bookings').objectStore('bookings').get('original'));
   tests.push(result('legacy row survived abort',old?.amount_minor===2300));db.close();db=null;
   db=await openDb(name,2,d=>{
    const queue=d.createObjectStore('sync_queue',{keyPath:'id'});
    d.createObjectStore('local_meta',{keyPath:'id'});
    if(!d.objectStoreNames.contains('bookings'))throw Error('original store missing');
   });
   await transaction(db,['sync_queue','local_meta'],'readwrite',tx=>{
    tx.objectStore('sync_queue').put({id:'operation-1',status:'pending'});
    tx.objectStore('local_meta').put({id:'cursor',value:'cursor-before'});
   });
   // A duplicate key is intentionally queued after earlier writes in one transaction.
   // Any earlier writes must roll back and the cursor must NOT advance.
   let aborted=false;
   try{await transaction(db,['bookings','local_meta'],'readwrite',tx=>{
     tx.objectStore('bookings').put({id:'should-rollback',amount_minor:999});
     tx.objectStore('local_meta').put({id:'cursor',value:'cursor-after'});
     tx.objectStore('bookings').add({id:'original',amount_minor:1});
   });}catch(e){aborted=true;}
   const rolled=await request(db.transaction('bookings').objectStore('bookings').get('should-rollback'));
   const cursor=await request(db.transaction('local_meta').objectStore('local_meta').get('cursor'));
   tests.push(result('failed transaction aborts',aborted));
   tests.push(result('page write rollback',!rolled));
   tests.push(result('cursor rollback',cursor?.value==='cursor-before'));
   db.close();db=null;
   db=await openDb(name,2);
   const persisted=await request(db.transaction('sync_queue').objectStore('sync_queue').get('operation-1'));
   tests.push(result('pending queue survives reopening',persisted?.status==='pending'));
  }catch(e){tests.push(result('test harness setup',false,e?.stack||e));}
  finally{try{db?.close();}catch(_){}await drop(name);}
  return {version:'Fix58',isolated:true,productionDataTouched:false,healthy:tests.length===6&&tests.every(t=>t.passed),passed:tests.filter(t=>t.passed).length,total:tests.length,tests};
 }
 window.MyfntFix58Tests=Object.freeze({run});
})();
