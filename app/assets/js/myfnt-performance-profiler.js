/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: أدوات قياس الأداء واختبارات سلامة التخزين.
 * الدوال الأساسية الموجودة: `wrap`، `install`، `measure`، `start`، `stop`.
 * نقطة التكامل: `MyfntPerf`، `MyfntIntegrityTests`، `MyfntRecoveryDiagnostics`.
 * آلية العمل والأداء: أدوات تشخيص قد تؤثر على القياس إذا شغلت باستمرار؛ استخدمها عند الطلب.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Fix67/6 — voluntary, memory-only performance measurements (no customer or financial payloads).
 * Enable: MyfntPerf.start(); use the app; MyfntPerf.download(); MyfntPerf.stop().
 * IndexedDB is never modified. Limited to 300 duration samples and 100 long tasks.
 */
'use strict';
(()=>{
 const MAX=300, LONG_MAX=100;
 let enabled=false, entries=[],longTasks=[],observer=null,wrapped=false;
 // RC171: bounded, passive measurements of actual hydration work. No extra
 // IndexedDB reads, storage writes, timers, customer data or identifiers.
 let hydrationOwner='',hydrationReads=[],hydrationCycles=[],calendarReads=[];
 const scopeKey=()=>{const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId||'',s?.userId||'',s?.sessionId||'']);};
 function recordHydration(list,sample,owner){
  const current=scopeKey();if(owner!==current)return;
  if(hydrationOwner!==current){hydrationReads=[];hydrationCycles=[];calendarReads=[];hydrationOwner=current;}
  const target=list==='read'?hydrationReads:list==='calendar'?calendarReads:hydrationCycles;
  target.push(JSON.parse(JSON.stringify(sample)));if(target.length>30)target.shift();
 }
 function hydrationReport(){return hydrationOwner===scopeKey()?JSON.parse(JSON.stringify({reads:hydrationReads,cycles:hydrationCycles,calendarReads})):{reads:[],cycles:[],calendarReads:[]};}
 const time=()=>performance.now();
 const record=(name,ms,outcome='ok')=>{
  if(!enabled)return;
  entries.push({operation:name,durationMs:Math.round(ms*10)/10,outcome});
  if(entries.length>MAX)entries.shift();
 };
 function wrap(holder,key,label){
  const original=holder?.[key];
  if(typeof original!=='function'||original.__mfProfileWrapped)return false;
  const instrumented=function(...args){
   if(!enabled)return original.apply(this,args);
   const started=time();
   try{
    const result=original.apply(this,args);
    if(result&&typeof result.then==='function'){
     return result.then(value=>{record(label,time()-started);return value;},error=>{record(label,time()-started,'error');throw error;});
    }
    record(label,time()-started);return result;
   }catch(error){record(label,time()-started,'error');throw error;}
  };
  instrumented.__mfProfileWrapped=true;
  try{holder[key]=instrumented;return holder[key]===instrumented;}catch{return false;}
 }
 function install(){
  if(wrapped)return;
  wrapped=true;
  for(const key of ['renderAll','renderCalendar','renderBookings'])wrap(window,key,key);
  // Frozen module exports cannot be reassigned. RC153-A uses direct entry points
  // for indexed calendar/month queries and the existing hydrationSnapshot measure call.
  // Other query/finance paths are not yet directly instrumented.
 }
 function begin(label){if(!enabled)return null;const started=time();let finished=false;return(outcome='ok')=>{if(finished)return;finished=true;record(label,time()-started,outcome);};}
 function measure(label,work){
  if(!enabled)return work();
  const started=time();
  try{const result=work();if(result&&typeof result.then==='function')return result.then(v=>{record(label,time()-started);return v;},e=>{record(label,time()-started,'error');throw e;});record(label,time()-started);return result;}
  catch(e){record(label,time()-started,'error');throw e;}
 }
 const report=()=>{
  const grouped={};
  for(const r of entries){let x=grouped[r.operation];if(!x)x=grouped[r.operation]={calls:0,totalMs:0,maxMs:0,errors:0};
   x.calls++;x.totalMs+=r.durationMs;x.maxMs=Math.max(x.maxMs,r.durationMs);if(r.outcome==='error')x.errors++;}
  const summary=Object.fromEntries(Object.entries(grouped).map(([k,v])=>[k,{...v,totalMs:Math.round(v.totalMs),averageMs:Math.round(v.totalMs/v.calls*10)/10}]));
  return {schema:'myfnt-performance-v1',version:'2.17.146',coverage:['renderAll','renderCalendar','renderBookings','query.bookingsCalendarRange','query.bookingsMonthView','query.bookingsMonth','local.hydrationSnapshot'],generatedAt:new Date().toISOString(),mode:'manual-in-memory',
   note:'No customer data, bookings, payments, phone numbers or credentials are collected.',summary,samples:entries.slice(),longTasks:longTasks.slice()};
 };
 function start(){install();entries=[];longTasks=[];enabled=true;
  if(typeof PerformanceObserver==='function'){
   try{observer?.disconnect();observer=new PerformanceObserver(list=>{
    if(!enabled)return;
    for(const e of list.getEntries()){longTasks.push({durationMs:Math.round(e.duration),startMs:Math.round(e.startTime)});
     if(longTasks.length>LONG_MAX)longTasks.shift();}
   });observer.observe({type:'longtask',buffered:false});}catch{observer=null;}
  }
  return {enabled:true,tip:'Navigate between calendar, bookings and payments; call MyfntPerf.download() afterwards.'};
 }
 function stop(){enabled=false;observer?.disconnect();observer=null;return report();}
 function download(){const blob=new Blob([JSON.stringify(report(),null,2)],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='Myfnt_Performance_Fix67_6.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);return report();}
 window.MyfntPerf=Object.freeze({start,stop,report,download,measure,begin,hydrationReport,recordHydrationRead:(sample,owner)=>recordHydration('read',sample,owner),recordHydrationCycle:(sample,owner)=>recordHydration('cycle',sample,owner),recordCalendarRead:(sample,owner)=>recordHydration('calendar',sample,owner),isEnabled:()=>enabled});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();

/* RC66: Non-destructive IndexedDB atomic transaction diagnostic. */
(function(){
 'use strict';
 async function run(){
  if(!('indexedDB' in window))return {ok:false,error:'IndexedDB غير متاح'};
  const name='myfnt-rc66-integrity-test-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const tests=[];
  let db=null;
  const reqDone=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||Error('IndexedDB request failed'));});
  const done=tx=>new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||Error('Transaction failed'));tx.onabort=()=>reject(tx.error||Error('Transaction aborted'));});
  const record=(name,passed,details)=>tests.push({test:name,passed,details:details||''});
  try{
   const request=indexedDB.open(name,1);
   request.onupgradeneeded=()=>{
    const d=request.result;
    d.createObjectStore('bookings',{keyPath:'id'});
    const payments=d.createObjectStore('payments',{keyPath:'id'});
    payments.createIndex('booking_id','bookingId',{unique:false});
   };
   db=await reqDone(request);
   // A forced failure must roll back writes to both stores.
   let tx=db.transaction(['bookings','payments'],'readwrite');let finished=done(tx).then(()=>false,()=>true);
   tx.objectStore('bookings').put({id:'b1',paid:25});
   tx.objectStore('payments').put({id:'p1',bookingId:'b1',amount:25});
   tx.abort();
   const aborted=await finished;
   tx=db.transaction(['bookings','payments'],'readonly');let checkDone=done(tx);
   let b=await reqDone(tx.objectStore('bookings').get('b1'));
   let p=await reqDone(tx.objectStore('payments').get('p1'));
   await checkDone;
   record('فشل ذرّي وتراجع كامل',aborted&&!b&&!p,`aborted=${aborted}, booking=${!!b}, payment=${!!p}`);
   // Successful transaction commits both records.
   tx=db.transaction(['bookings','payments'],'readwrite');finished=done(tx);
   tx.objectStore('bookings').put({id:'b1',paid:25});
   tx.objectStore('payments').put({id:'p1',bookingId:'b1',amount:25});
   await finished;
   tx=db.transaction(['bookings','payments'],'readonly');checkDone=done(tx);
   const bs=tx.objectStore('bookings').get('b1');
   const ps=tx.objectStore('payments').index('booking_id').getAll('b1');
   b=await reqDone(bs);const rows=await reqDone(ps);await checkDone;
   record('حفظ ذرّي متعدد الجداول',b?.paid===25&&rows.length===1&&rows[0].amount===25);
   record('استعلام فهرس الحجز',rows.length===1&&rows[0].bookingId==='b1');
   return {ok:tests.every(t=>t.passed),scope:'قاعدة اختبار مؤقتة منفصلة؛ لا تُلمس بيانات النظام',tests};
  }catch(error){return {ok:false,error:String(error?.message||error),tests};}
  finally{
   try{db?.close();}catch{}
   try{indexedDB.deleteDatabase(name);}catch{}
  }
 }
 window.MyfntIntegrityTests=Object.freeze({run});
})();


/* RC66: safe, isolated verification of restore, optimistic conflicts and index speed.
   Runs against a dedicated disposable database only. No production data is read/written. */
(function(){
 'use strict';
 const completed=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error||Error('IDB request error'));});
 const transactionDone=tx=>new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||Error('IDB transaction error'));tx.onabort=()=>reject(tx.error||Error('IDB transaction aborted'));});
 const now=()=>performance.now();
 async function run({sampleSize=1500}={}){
  if(!window.indexedDB)return {ok:false,error:'IndexedDB is unavailable'};
  const n=Math.min(5000,Math.max(100,Math.trunc(Number(sampleSize)||1500)));
  const name='myfnt-rc66-diagnostics-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  const tests=[];let db;
  const result=(name,passed,details={})=>tests.push({test:name,passed:Boolean(passed),details});
  try{
   const open=indexedDB.open(name,1);
   open.onupgradeneeded=()=>{
    const d=open.result;
    d.createObjectStore('bookings',{keyPath:'id'});
    const p=d.createObjectStore('payments',{keyPath:'id'});
    p.createIndex('company_booking',['companyId','bookingId']);
    p.createIndex('company_posted',['companyId','postedAt']);
   };
   db=await completed(open);
   const seed={booking:{id:'b1',version:1,paidMinor:2500},payments:[{id:'p1',companyId:'test',bookingId:'b1',amountMinor:2500,postedAt:'2026-11-01',version:1}]};
   // Simulate export -> restore to the same disposable database, including content check.
   let tx=db.transaction(['bookings','payments'],'readwrite'),finished=transactionDone(tx);
   tx.objectStore('bookings').put(seed.booking);
   tx.objectStore('payments').put(seed.payments[0]);await finished;
   tx=db.transaction(['bookings','payments'],'readonly');finished=transactionDone(tx);
   const bReq=tx.objectStore('bookings').getAll(),pReq=tx.objectStore('payments').getAll();
   const snapshot={bookings:await completed(bReq),payments:await completed(pReq)};await finished;
   tx=db.transaction(['bookings','payments'],'readwrite');finished=transactionDone(tx);
   tx.objectStore('bookings').clear();tx.objectStore('payments').clear();
   for(const b of snapshot.bookings)tx.objectStore('bookings').put(b);
   for(const p of snapshot.payments)tx.objectStore('payments').put(p);
   await finished;
   tx=db.transaction(['bookings','payments'],'readonly');finished=transactionDone(tx);
   const recoveredBooking=await completed(tx.objectStore('bookings').get('b1'));
   const recoveredPayment=await completed(tx.objectStore('payments').get('p1'));await finished;
   result('نسخ واستعادة معزولة',JSON.stringify(recoveredBooking)===JSON.stringify(seed.booking)&&JSON.stringify(recoveredPayment)===JSON.stringify(seed.payments[0]),{rows:2});
   // Simulate optimistic version conflict with atomic abort, no silent overwrite.
   async function conditionalUpdate(expectedVersion,nextPaid){
    const t=db.transaction('bookings','readwrite'),completion=transactionDone(t).then(()=>true,()=>false);
    const store=t.objectStore('bookings'),r=store.get('b1');
    r.onsuccess=()=>{if(r.result?.version!==expectedVersion){try{t.abort();}catch{}}else store.put({...r.result,version:expectedVersion+1,paidMinor:nextPaid});};
    return completion;
   }
   const accepted=await conditionalUpdate(1,3000);
   const staleAccepted=await conditionalUpdate(1,9000);
   tx=db.transaction('bookings','readonly');finished=transactionDone(tx);
   const finalBooking=await completed(tx.objectStore('bookings').get('b1'));await finished;
   result('رفض تعارض base_version',accepted&&!staleAccepted&&finalBooking.version===2&&finalBooking.paidMinor===3000,{accepted,staleAccepted,version:finalBooking.version});
   // Unique operation IDs model retry idempotency; isolated test only.
   db.close();db=null;
   const upgrade=indexedDB.open(name,2);
   upgrade.onupgradeneeded=()=>upgrade.result.createObjectStore('operations',{keyPath:'opId'});
   db=await completed(upgrade);
   tx=db.transaction('operations','readwrite');finished=transactionDone(tx);
   tx.objectStore('operations').add({opId:'op-test-1',paymentId:'p1'});await finished;
   tx=db.transaction('operations','readwrite');const duplicate=transactionDone(tx).then(()=>false,()=>true);
   tx.objectStore('operations').add({opId:'op-test-1',paymentId:'p1'});
   result('منع تكرار op_id',await duplicate);
   // Populate synthetic data in a single transaction to benchmark indexed filtering.
   tx=db.transaction('payments','readwrite');finished=transactionDone(tx);
   const store=tx.objectStore('payments');
   for(let i=0;i<n;i++)store.put({id:'bench-'+i,companyId:'bench',bookingId:'b'+(i%20),postedAt:'2026-11-'+String(1+i%28).padStart(2,'0'),amountMinor:100+i,version:1});
   await finished;
   const indexedStart=now();tx=db.transaction('payments','readonly');finished=transactionDone(tx);
   const indexedRows=await completed(tx.objectStore('payments').index('company_booking').getAll(['bench','b1']));await finished;
   const indexedMs=Math.round((now()-indexedStart)*100)/100;
   const scanStart=now();tx=db.transaction('payments','readonly');finished=transactionDone(tx);
   const allRows=await completed(tx.objectStore('payments').getAll());await finished;
   const scanned=allRows.filter(p=>p.companyId==='bench'&&p.bookingId==='b1');
   const scanMs=Math.round((now()-scanStart)*100)/100;
   result('دقة نتائج فهرس السندات',indexedRows.length===scanned.length&&indexedRows.every(p=>scanned.some(q=>p.id===q.id)),{records:n,matched:indexedRows.length,indexedMs,scanMs,warning:'زمن تقريبي على بيانات صناعية، وليس قياسا لإنتاج الشركة'});
   return {ok:tests.every(x=>x.passed),scope:'قاعدة مؤقتة معزولة؛ لا تختبر استعادة MYFNTDB2 الحقيقية أو خادم Laravel',tests};
  }catch(error){return {ok:false,error:String(error?.message||error),tests};}
  finally{try{db?.close();}catch{}try{indexedDB.deleteDatabase(name);}catch{}}
 }
 window.MyfntRecoveryDiagnostics=Object.freeze({run});
})();
