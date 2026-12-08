/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: استعلامات IndexedDB للحجوزات والسندات والإحصائيات.
 * الدوال الأساسية الموجودة: `ctx`، `bounded`، `bookingsRange`، `bookingsMonth`، `bookingsMonthView`.
 * نقطة التكامل: `__myfntBookingsRevision`، `MyfntQuery`.
 * آلية العمل والأداء: استخدم الفهارس والقراءة التفاضلية؛ لا تعتمد على قوائم الواجهة الجزئية.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.12.8 Step 21K — Lazy notification/query runtime.
 * Index-backed reads for month/range/customer/payment views.
 * Keeps current UI facade intact while removing repeated full-array scans.
 */
'use strict';
(()=>{
 const local=()=>window.MyfntLocal;
 const scope=()=>window.OzanScope?.read?.()||null;
 const once=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
 const assertDate=v=>{v=String(v||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('تاريخ الاستعلام غير صالح');return v;};
 const clampLimit=(limit,fallback=500,max=10000)=>Math.max(1,Math.min(Number(limit)||fallback,max));
 const bindAbort=(tx,signal)=>{if(!signal)return ()=>{};const abort=()=>{try{tx.abort();}catch{}};if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});return ()=>signal.removeEventListener('abort',abort);};
 async function ctx(){const s=scope();if(!s?.companyId||!s?.userId)throw Error('لا توجد مساحة شركة نشطة');const api=local();if(!api?.open||!api?.uuidFor)throw Error('قاعدة Myfnt المحلية غير جاهزة');const key=readOwnerKey(),db=await api.open();assertReadOwner(key);const companyId=await api.uuidFor('companies',s.companyId);assertReadOwner(key);return {db,companyId};}
 // RC117: Infinity scans the whole indexed date range; the UI paginates cards.
 function bounded(index,range,limit=500,{direction='next'}={}){return new Promise((resolve,reject)=>{const out=[],req=index.openCursor(range,direction);req.onsuccess=()=>{const cur=req.result;if(!cur||out.length>=limit)return resolve(out);out.push(cur.value);cur.continue();};req.onerror=()=>reject(req.error);});}
 async function bookingsRange({from,to,status=null,limit=500,signal=null}={}){
   from=assertDate(from);to=assertDate(to);if(to<from)throw Error('نهاية نطاق الحجوزات تسبق بدايته');
   const owner=readOwnerKey(),{db,companyId}=await ctx();assertReadOwner(owner);if(signal?.aborted)throw new DOMException('تم إلغاء استعلام الشهر','AbortError');
   const tx=db.transaction('bookings','readonly'),cleanupAbort=bindAbort(tx,signal),store=tx.objectStore('bookings'),safeLimit=limit===null?Infinity:clampLimit(limit,500,50001);
   try{let rows;
   if(status&&store.indexNames.contains('company_status_date')){
     const range=IDBKeyRange.bound([companyId,String(status),from],[companyId,String(status),to]);
     rows=await bounded(store.index('company_status_date'),range,safeLimit);
   }else{
     const range=IDBKeyRange.bound([companyId,from],[companyId,to]);
     rows=await bounded(store.index('company_date'),range,safeLimit);
     if(status)rows=rows.filter(x=>x.status===status);
   }
   assertReadOwner(owner);if(signal?.aborted)throw new DOMException('تم إلغاء استعلام الشهر','AbortError');return rows;}finally{cleanupAbort();}
 }
 async function bookingsCalendarRange({from,to,limit=null,signal=null}={}){
   const finish=window.MyfntPerf?.begin?.('query.bookingsCalendarRange');
   const clock=()=>typeof performance!=='undefined'?performance.now():Date.now(),started=clock();
   let outcome='ok',profileOwner='',strategy='unstarted',scanned=0,requestCount=0,cursorSteps=0,returned=0;
   try{
   from=assertDate(from);to=assertDate(to);if(to<from)throw Error('نهاية نطاق التقويم تسبق بدايته');
   const key=readOwnerKey(),{db,companyId}=await ctx(),safeLimit=limit===null?Infinity:Math.ceil(clampLimit(limit,10000,50001));
   const owner=scope();profileOwner=JSON.stringify([owner?.companyId||'',owner?.userId||'',owner?.sessionId||'']);
   assertReadOwner(key);if(signal?.aborted)throw new DOMException('تم إلغاء استعلام التقويم','AbortError');
   const tx=db.transaction('bookings','readonly'),cleanupAbort=bindAbort(tx,signal),store=tx.objectStore('bookings');
   const range=IDBKeyRange.bound([companyId,from],[companyId,to]);
   try{
    // RC171: ordinary calendar ranges are small. Read at most 2048 raw rows
    // in one indexed request instead of one IDB callback per row. Large ranges
    // retain streaming projection; the count and body read share a snapshot.
    const rows=await new Promise((resolve,reject)=>{
     const out=[],idx=store.index('company_date'),cap=2048;let failure=null;
     const abort=e=>{failure=e;try{tx.abort();}catch{}};
     const project=row=>{scanned++;if(!['cancelled','archived'].includes(String(row.status||'')))out.push(projectCalendarRow(row));};
     const read=(req,consume)=>{requestCount++;req.onsuccess=()=>{try{consume(req.result);}catch(e){abort(e);}};};
     function stream(){strategy='cursor';requestCount++;const req=idx.openCursor(range);req.onsuccess=()=>{try{cursorSteps++;const cursor=req.result;if(!cursor||scanned>=safeLimit)return;project(cursor.value);cursor.continue();}catch(e){abort(e);}};}
     function bulk(n){strategy='bounded-bulk';if(!n)return;read(idx.getAll(range,n),items=>{for(const row of items||[])project(row);});}
     tx.oncomplete=()=>resolve(out);tx.onabort=()=>reject(failure||tx.error||new DOMException('تم إلغاء استعلام التقويم','AbortError'));tx.onerror=()=>{};
     try{
      if(typeof idx.getAll!=='function'||typeof idx.count!=='function'){stream();return;}
      if(safeLimit<=cap){bulk(safeLimit);return;}
      read(idx.count(range),n=>{const effective=Math.min(n,safeLimit);if(effective<=cap)bulk(effective);else stream();});
     }catch(e){abort(e);}
    });
    assertReadOwner(key);if(signal?.aborted)throw new DOMException('تم إلغاء استعلام التقويم','AbortError');returned=rows.length;return rows;
   }finally{cleanupAbort();}
   }catch(error){outcome=error?.name==='AbortError'?'aborted':'error';throw error;}finally{
    finish?.(outcome);try{window.MyfntPerf?.recordCalendarRead?.({durationMs:Math.round((clock()-started)*10)/10,outcome,strategy,scanned,returned,requestCount,cursorSteps},profileOwner);}catch{}
   }
 }
 async function bookingsMonth(year,month,{status=null,limit=null,signal=null}={}){
   const finish=window.MyfntPerf?.begin?.('query.bookingsMonth');let outcome='ok';try{
   year=Number(year);month=Number(month);if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)throw Error('شهر الاستعلام غير صالح');
   const last=new Date(Date.UTC(year,month,0)).getUTCDate(),m=String(month).padStart(2,'0');
   return await bookingsRange({from:`${year}-${m}-01`,to:`${year}-${m}-${String(last).padStart(2,'0')}`,status,limit,signal});
   }catch(error){outcome=error?.name==='AbortError'?'aborted':'error';throw error;}finally{finish?.(outcome);}
 }
 async function bookingsMonthView(year,month,{limit=null,signal=null}={}){
   const finish=window.MyfntPerf?.begin?.('query.bookingsMonthView');let outcome='ok';try{
   if(!window.MyfntSecurityDepositPolicy?.bookingDeltaMinor)throw Error('محرك حساب السندات غير جاهز.');
   // RC153-C: read the month, related identities and missing ledgers from one
   // committed snapshot. Schedule dependent requests inside IDB callbacks.
   year=Number(year);month=Number(month);if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)throw Error('شهر الاستعلام غير صالح');
   const key=readOwnerKey(),{db,companyId}=await ctx();assertReadOwner(key);
   if(signal?.aborted)throw new DOMException('تم إلغاء تحميل الشهر','AbortError');
   const m=String(month).padStart(2,'0'),last=new Date(Date.UTC(year,month,0)).getUTCDate();
   const range=IDBKeyRange.bound([companyId,`${year}-${m}-01`],[companyId,`${year}-${m}-${String(last).padStart(2,'0')}`]);
   const safeLimit=limit===null?null:clampLimit(limit,500,50001);
   let rows=[];const fallbackPaid=new Map(),customerLegacyIds=new Map(),currentCustomers=new Map(),packageLegacy=new Map(),customerIds=new Set(),packageIds=new Set(),ledgerByBooking=new Map();
   const tx=db.transaction(['bookings','payments','customers','booking_packages'],'readonly'),cleanupAbort=bindAbort(tx,signal);
   try{await new Promise((resolve,reject)=>{
     let failure=null;const abort=error=>{failure=error;try{tx.abort();}catch{}};
     const read=(request,consume)=>{request.onsuccess=()=>{try{consume(request.result);}catch(error){abort(error);}};};
     tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||new DOMException('تم إلغاء تحميل الشهر','AbortError'));tx.onerror=()=>{};
     try{
       const idx=tx.objectStore('bookings').index('company_date');
       read(safeLimit===null?idx.getAll(range):idx.getAll(range,safeLimit),result=>{
         rows=(result||[]).filter(row=>!['cancelled','archived'].includes(row.status));
         for(const row of rows){
           if(String(row.company_id)!==String(companyId))throw Error('MONTH_TENANT_MISMATCH');
           if(row.customer_id)customerIds.add(String(row.customer_id));if(row.package_id)packageIds.add(String(row.package_id));
           if(!Number.isSafeInteger(row.paid_minor)||row.paid_minor<0)read(tx.objectStore('payments').index('company_booking').getAll([companyId,row.id]),ledger=>ledgerByBooking.set(String(row.id),ledger||[]));
         }
         for(const id of customerIds)read(tx.objectStore('customers').get(id),customer=>{if(customer&&String(customer.company_id)===String(companyId)){customerLegacyIds.set(id,legacyId(customer));currentCustomers.set(id,customerLegacy(customer));}});
         for(const id of packageIds)read(tx.objectStore('booking_packages').get(id),pkg=>{if(pkg&&String(pkg.company_id)===String(companyId))packageLegacy.set(id,legacyId(pkg));});
       });
     }catch(error){abort(error);}
   });}finally{cleanupAbort();}
   assertReadOwner(key);if(signal?.aborted)throw new DOMException('تم إلغاء تحميل الشهر','AbortError');
   for(const id of customerIds)if(!customerLegacyIds.has(id))throw Error('ارتباط عميل الحجز غير سليم في قاعدة البيانات؛ لا يمكن عرض الحجز للتعديل قبل إصلاح العلاقة.');
   for(const row of rows)if(ledgerByBooking.has(String(row.id))){const paid=window.MyfntSecurityDepositPolicy.sumBookingPaid(ledgerByBooking.get(String(row.id)),row.id,{minor:true});if(!Number.isSafeInteger(paid)||paid<0)throw Error('رصيد حجز قديم يحتاج إلى مصالحة مالية.');fallbackPaid.set(String(row.id),paid);}
   return projectMonthRows(rows,fallbackPaid,customerLegacyIds,currentCustomers,packageLegacy);
   }catch(error){outcome=error?.name==='AbortError'?'aborted':'error';throw error;}finally{finish?.(outcome);}
 }
 // RC173: use precisely the same projection for a verified committed
 // hydration snapshot and the indexed month query. Only a complete month
 // inside the snapshot's working range qualifies; never trust UI state.
 function projectMonthRows(rows,fallbackPaid,customerLegacyIds,currentCustomers,packageLegacy){
   const details=rows;
   return rows.map((row,i)=>{
     const d=details[i]||{};
     const paidMinor=fallbackPaid.has(String(row.id))?fallbackPaid.get(String(row.id)):row.paid_minor;
     if(!Number.isSafeInteger(paidMinor)||paidMinor<0)throw Error('رصيد الحجز غير صالح للعرض.');
     const normalizedStatus=row.status==='archived'?'archived':row.status==='cancelled'?'cancelled':row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed';
     return {
       id:String(row.legacy_id||row.id),
       bookingNo:String(row.booking_no||''),
       customerId:customerLegacyIds.get(String(row.customer_id||''))||'', 
       packageId:d.package_id?(packageLegacy.get(String(d.package_id))||String(d.package_id)):null,
       name:String(currentCustomers.get(String(row.customer_id))?.name??d.customer_name_snapshot??''),
       phone:String(currentCustomers.get(String(row.customer_id))?.phone??d.customer_phone_snapshot??''),
       address:String(d.address_snapshot||''),
       date:String(row.event_date||''),
       hasTime:Boolean(row.starts_at&&row.ends_at),
       timeFrom:row.starts_at||'',timeTo:row.ends_at||'',
       type:String(d.package_name_snapshot||'مناسبة'),
       amount:Number(d.agreed_total_minor??row.agreed_total_minor??row.amount_minor??0)/100,
       paid:Math.max(0,paidMinor/100),
       currency:String(d.currency||'YER'),
       notes:String(d.description||''),
       status:normalizedStatus,
       createdAt:row.local_created_at?Date.parse(row.local_created_at)||0:0,
       updatedAt:row.local_updated_at?Date.parse(row.local_updated_at)||0:0,
       createdById:row.created_by_id||null,createdBy:row.created_by_name||null,
       updatedById:row.updated_by_id||null,updatedBy:row.updated_by_name||null,
       serverVersion:Number(row.server_version)||0,
       syncStatus:'local',
       __queryRow:true
     };
   });
 }
 // RC174: project only fully covered grid ranges; never approximate adjacent days.
 function projectCalendarRow(row){return {id:legacyId(row),date:String(row.event_date||''),status:row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed',confirmation:String(row.confirmation||'')};}
 function bookingsCalendarRangeFromSnapshot(snap,{from,to}={}){
   const range=snap?.lazy?.range,rows=snap?.tables?.bookings,company=String(snap?.company_id||'');
   if(!company||snap?.lazy?.enabled!==true||!range||typeof range.from!=='string'||typeof range.to!=='string'||typeof from!=='string'||typeof to!=='string'||from>to||from<range.from||to>range.to||!Array.isArray(rows)||snap.lazy.working?.bookings!==rows.length)return null;
   if(rows.some(row=>String(row.company_id)!==company))return null;
   return rows.filter(row=>row.event_date>=from&&row.event_date<=to&&!['cancelled','archived'].includes(String(row.status||''))).map(projectCalendarRow);
 }
 function bookingsMonthViewFromSnapshot(snap,year,month){
   if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)return null;
   const m=String(month).padStart(2,'0'),last=new Date(Date.UTC(year,month,0)).getUTCDate(),from=`${year}-${m}-01`,to=`${year}-${m}-${String(last).padStart(2,'0')}`;
   const t=snap?.tables,range=snap?.lazy?.range,company=String(snap?.company_id||'');
   if(!company||snap?.lazy?.enabled!==true||!range||typeof range.from!=='string'||typeof range.to!=='string'||from<range.from||to>range.to||!['bookings','customers','booking_packages','payments'].every(k=>Array.isArray(t?.[k])))return null;
   if(['bookings','customers','payments'].some(k=>snap.lazy.working?.[k]!==t[k].length))return null;
   const rows=t.bookings.filter(row=>row.event_date>=from&&row.event_date<=to&&!['cancelled','archived'].includes(row.status));
   if(rows.some(r=>String(r.company_id)!==company))return null;
   const fallbackPaid=new Map(),customerLegacyIds=new Map(),currentCustomers=new Map(),packageLegacy=new Map();
   for(const c of t.customers){if(String(c.company_id)!==company)return null;customerLegacyIds.set(String(c.id),legacyId(c));currentCustomers.set(String(c.id),customerLegacy(c));}
   for(const pkg of t.booking_packages){if(String(pkg.company_id)!==company)return null;packageLegacy.set(String(pkg.id),legacyId(pkg));}
   const missing=new Set();for(const row of rows){if(row.customer_id&&!customerLegacyIds.has(String(row.customer_id)))return null;if(!Number.isSafeInteger(row.paid_minor)||row.paid_minor<0)missing.add(String(row.id));}
   if(missing.size){const ledgers=new Map();for(const p of t.payments){if(String(p.company_id)!==company)return null;const id=String(p.booking_id||'');if(missing.has(id)){if(!ledgers.has(id))ledgers.set(id,[]);ledgers.get(id).push(p);}}
    for(const id of missing){const paid=window.MyfntSecurityDepositPolicy.sumBookingPaid(ledgers.get(id)||[],id,{minor:true});if(!Number.isSafeInteger(paid)||paid<0)return null;fallbackPaid.set(id,paid);}}
   return projectMonthRows(rows,fallbackPaid,customerLegacyIds,currentCustomers,packageLegacy);
 }
 async function bookingByNumber(bookingNo){
   const {db,companyId}=await ctx(),tx=db.transaction('bookings','readonly'),idx=tx.objectStore('bookings').index('company_booking_no');
   const row=await once(idx.get([companyId,String(bookingNo||'')]));return row||null;
 }
 async function bookingsByCustomer(customerLegacyId,{limit=500}={}){
   const {db,companyId}=await ctx(),customerId=await local().uuidFor('customers',customerLegacyId),tx=db.transaction('bookings','readonly'),idx=tx.objectStore('bookings').index('company_customer');
   return bounded(idx,IDBKeyRange.only([companyId,customerId]),clampLimit(limit,500,5000));
 }
 async function bookingDetails(bookingLegacyId){
   const key=readOwnerKey(),{db,companyId}=await ctx(),bookingId=await local().uuidFor('bookings',bookingLegacyId);assertReadOwner(key);
   // القراءة الجديدة لا تعتمد على وجود مخزن التفاصيل المنفصل.
   const booking=await once(db.transaction('bookings','readonly').objectStore('bookings').get(bookingId));
   assertReadOwner(key);return booking&&String(booking.company_id)===String(companyId)&&('agreed_total_minor' in booking||'description' in booking)?booking:null;
 }
 async function paymentsByBooking(bookingLegacyId,{limit=1000}={}){
   const {db,companyId}=await ctx(),bookingId=await local().uuidFor('bookings',bookingLegacyId),tx=db.transaction('payments','readonly'),idx=tx.objectStore('payments').index('company_booking');
   return bounded(idx,IDBKeyRange.only([companyId,bookingId]),clampLimit(limit,1000,5000));
 }
 async function customerByPhone(phone){
   const {db,companyId}=await ctx(),key=window.MyfntCustomers?.phoneKey?.(phone)||String(phone||'').replace(/\D/g,''),tx=db.transaction('customers','readonly'),idx=tx.objectStore('customers').index('company_phone');
   const rows=await once(idx.getAll([companyId,key]));return rows||[];
 }
 async function customerByName(name){
   const {db,companyId}=await ctx(),key=window.MyfntCustomers?.nameKey?.(name)||String(name||'').trim().toLowerCase(),tx=db.transaction('customers','readonly'),idx=tx.objectStore('customers').index('company_name');
   const rows=await once(idx.getAll([companyId,key]));return rows||[];
 }

 // Read-only period movements for insights. Uses the same index as the cashbox statement.
 async function paymentsPeriod(options={}){return readPaymentsPeriod(options,false);}
 // RC168: aggregate in the same cursor and transaction. No persistent cache or
 // retained list of movements; the existing row API remains available.
 async function paymentPeriodSummary({from,to,limit=15000}={}){
  from=assertDate(from);to=assertDate(to);if(to<from)throw Error('تاريخ نهاية التقرير يسبق بدايته');
  const key=JSON.stringify({from,to,limit:clampLimit(limit,15000,50000)});
  return currentContext(ref=>readContextOnce('payment-period-summary',ref,raw=>readPaymentsPeriod(JSON.parse(raw),true)),key,value=>value);
 }
 async function readPaymentsPeriod({from,to,limit=15000}={},summaryOnly=false){
  from=assertDate(from);to=assertDate(to);if(to<from)throw Error('تاريخ نهاية التقرير يسبق بدايته');
  const owner=readOwnerKey(),{db,companyId}=await ctx(),max=clampLimit(limit,15000,50000);assertReadOwner(owner);
  const items=summaryOnly?null:[],accumulator=summaryOnly?window.MyfntPeriodFinance.createAccumulator({from,to}):null;
  let invalid=0,truncated=false,accepted=0;
  await new Promise((resolve,reject)=>{
   const tx=db.transaction('payments','readonly'),store=tx.objectStore('payments');let failed=false;
   const fail=error=>{if(failed)return;failed=true;try{tx.abort();}catch{}reject(error||tx.error||Error('تعذر قراءة حركات الفترة'));};
   const idx=store.index('company_posted');
   const req=idx.openCursor(IDBKeyRange.bound([companyId,from],[companyId,to+'\uffff']));
   req.onsuccess=()=>{try{
    const cursor=req.result;if(!cursor)return;
    if(accepted>=max){truncated=true;return;}
    const r=cursor.value||{};
    if(['voided','reversed'].includes(r.status)){cursor.continue();return;}
    const minor=Number(r.amount_minor);
    if(!Number.isSafeInteger(minor)||minor<=0||!['in','out'].includes(r.direction)||!/^[A-Z]{3}$/.test(String(r.currency||''))){invalid++;cursor.continue();return;}
    const item={id:String(r.id||''),date:String(r.posted_at||'').slice(0,10),amount_minor:minor,
     currency:String(r.currency),direction:r.direction,tag_code:r.tag_code||'',tag:r.tag||'',
     status:r.status,payment_method:r.payment_method||''};
    if(accumulator)accumulator.add(item);else items.push(item);accepted++;
    cursor.continue();
   }catch(error){fail(error);}};
   req.onerror=()=>fail(req.error);
   tx.oncomplete=()=>{if(!failed)resolve();};
   tx.onabort=()=>fail(tx.error||Error('تعذر إكمال فحص الحركات المالية'));
  });
  assertReadOwner(owner);
  if(summaryOnly)return {from,to,summary:truncated?null:accumulator.finish(),complete:!truncated,invalid,accepted};
  return {items,complete:!truncated,invalid};
 }
 const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[ًٌٍَُِّْـ]/g,'').replace(/\s+/g,' ').trim();
 const legacyId=row=>String(row?.legacy_id||row?.id||'');
 const ms=v=>{const n=Date.parse(v||'');return Number.isFinite(n)?n:0;};
 const hhmm=v=>{if(!v)return '';const m=String(v).match(/(?:T|^)(\d{2}:\d{2})/);return m?m[1]:String(v).slice(0,5);};
 function customerLegacy(row){if(!row)return null;const mapped=window.MyfntMappers?.customer?.fromRow?.(row);if(mapped)return mapped;return {id:legacyId(row),customerNo:String(row.customer_no||''),name:String(row.name||''),phone:String(row.phone_e164||''),address:String(row.address||''),notes:String(row.notes||''),createdAt:ms(row.created_at||row.local_created_at),updatedAt:ms(row.updated_at||row.local_updated_at)};}
 function creationStamp(row,created){return created?.get(row.id)||auditTime(row.local_created_at)||auditTime(row.created_at)||auditTime(row.legacy_raw?.createdAt)||auditTime(row.posted_at);}
 // RC162: read the receipt and its earliest creation event in one snapshot.
 // No array of audit bodies is needed for a single timestamp.
 async function paymentCreationTime(ref){
   const owner=readOwnerKey();
   return currentContext(reference=>readContextOnce('payment-creation',reference,async wanted=>{
     const {db,companyId}=await ctx(),id=await local().uuidFor('payments',wanted);assertReadOwner(owner);
     let row=null,earliest=0;
     await new Promise((resolve,reject)=>{
       const tx=db.transaction(['payments','payment_audit'],'readonly');let failure=null;
       const fail=e=>{failure=e;try{tx.abort();}catch{}reject(e);};
       tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('تعذر قراءة وقت إنشاء السند'));
       const pr=tx.objectStore('payments').get(id);pr.onerror=()=>fail(pr.error);
       pr.onsuccess=()=>{try{
         if(!pr.result||String(pr.result.company_id)!==String(companyId))return;
         row=pr.result;
         const req=tx.objectStore('payment_audit').index('company_id').openCursor(IDBKeyRange.only(companyId));
         req.onerror=()=>fail(req.error);req.onsuccess=()=>{try{const c=req.result;if(!c)return;const r=c.value;if(String(r.payment_id)===String(id)&&r.action==='create'){const t=auditTime(r.happened_at);if(t&&(!earliest||t<earliest))earliest=t;}c.continue();}catch(e){fail(e);}};
       }catch(e){fail(e);}};
     });assertReadOwner(owner);return row?(earliest||creationStamp(row)):0;
   }),String(ref??''),value=>value);
 }

 function paymentLegacy(row,booking=null){if(!row)return null;const bmap=new Map();if(booking&&row.booking_id)bmap.set(String(row.booking_id),booking);const mapped=window.MyfntMappers?.payment?.fromRow?.(row,{bookingByUuid:bmap,customerByUuid:new Map()});if(mapped)return {...mapped,createdAt:row.__creationStamp||creationStamp(row),__queryRow:true};return {id:legacyId(row),receiptNo:String(row.receipt_no||legacyId(row)),movementNo:String(row.movement_no||''),bookingId:booking?.id||String(row.booking_legacy_id||''),customerId:booking?.customerId||String(row.customer_legacy_id||''),direction:row.direction==='out'?'out':'in',amount:Number(row.amount_minor||0)/100,currency:String(row.currency||booking?.currency||'YER'),method:row.payment_method||'cash',reference:row.external_reference||'',note:row.memo||'',tag:row.tag||'',date:String(row.posted_at||'').slice(0,10),status:['reversed','voided'].includes(row.status)?'voided':'active',voidReason:row.reversal_reason||'',createdById:row.created_by_id||'',createdBy:row.created_by_name||row.edited_by_name_snapshot||'مستخدم',editedById:row.edited_by_id||'',editedByName:row.edited_by_name_snapshot||'',createdAt:row.__creationStamp||creationStamp(row),updatedAt:ms(row.updated_at||row.posted_at),__queryRow:true};}
 async function packageLegacyId(packageUuid,db,companyId){if(!packageUuid)return '';const row=await once(db.transaction('booking_packages','readonly').objectStore('booking_packages').get(packageUuid));return row&&String(row.company_id)===String(companyId)?legacyId(row):'';}
 function bookingLegacy(row,detail=null,customer=null,payments=[]){if(!row)return null;let paidMinor=Number(row.paid_minor);if(!Number.isFinite(paidMinor)){paidMinor=0;for(const p of payments||[])if(!['reversed','voided'].includes(p.status))paidMinor+=window.MyfntSecurityDepositPolicy.bookingDeltaMinor(p);}
   const mappedRow={...row,paid_minor:paidMinor},customers=new Map(),packages=new Map();if(customer&&row.customer_id)customers.set(String(row.customer_id),customer);if(detail?.package_id)packages.set(String(detail.package_id),{id:String(detail.package_legacy_id||detail.package_id),name:String(detail.package_name_snapshot||'مناسبة')});
   const mapped=window.MyfntMappers?.booking?.fromRows?.(mappedRow,detail,{customersByUuid:customers,packagesByUuid:packages,syncStatus:'local'});if(mapped)return {...mapped,__queryRow:true};
   const status=row.status==='archived'?'archived':row.status==='cancelled'?'cancelled':row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed';
   return {id:legacyId(row),bookingNo:String(row.booking_no||''),customerId:customer?.id||String(row.customer_legacy_id||''),packageId:detail?.package_id?String(detail.package_legacy_id||detail.package_id):'',name:String(customer?.name??detail?.customer_name_snapshot??row.customer_name_snapshot??''),phone:String(customer?.phone??detail?.customer_phone_snapshot??row.customer_phone_snapshot??''),address:String(detail?.address_snapshot||customer?.address||''),date:String(row.event_date||''),hasTime:Boolean(row.starts_at||row.ends_at),timeFrom:hhmm(row.starts_at)||'09:00',timeTo:hhmm(row.ends_at)||'21:00',type:String(detail?.package_name_snapshot||row.package_name_snapshot||'مناسبة'),amount:Number(detail?.agreed_total_minor??row.amount_minor??0)/100,paid:Math.max(0,paidMinor/100),currency:String(detail?.currency||row.currency||'YER'),notes:String(detail?.description||''),status,temporaryExpiresAt:row.temporary_expires_at?ms(row.temporary_expires_at):0,depositPending:status==='pending'&&Number(detail?.deposit_minor_snapshot||0)>0,depositRequired:Number(detail?.deposit_minor_snapshot||0)/100,createdAt:ms(row.local_created_at||row.created_at),updatedAt:ms(row.local_updated_at||row.updated_at),createdById:row.created_by_id||'',createdBy:row.created_by_name||'مستخدم',updatedById:row.updated_by_id||'',updatedBy:row.updated_by_name||'',serverVersion:Number(row.server_version)||0,syncStatus:'local',__queryRow:true};}
 // RC157: the booking and all its relationships come from one committed snapshot.
 // A legacy miss uses a cursor (bounded memory), preserving ambiguity detection.
 const contextFlights=new Map();
 function readContextOnce(kind,reference,read){
  if(typeof structuredClone!=='function')return read(reference);
  const owner=readOwnerKey(),key=JSON.stringify([kind,owner,Number(window.__myfntBookingsRevision||0),financeStatsEpoch,String(reference??'')]);
  let flight=contextFlights.get(key);
  if(!flight){flight={joiners:0,promise:read(reference)};contextFlights.set(key,flight);const release=()=>{if(contextFlights.get(key)===flight)contextFlights.delete(key);};flight.promise.then(release,release);}
  flight.joiners++;
  return flight.promise.then(result=>{assertReadOwner(owner);return flight.joiners>1?structuredClone(result):result;});
 }
 // RC158: a snapshot can be consistent yet outdated before publishing to shared UI memory.
 async function currentContext(read,reference,publish){
  const owner=readOwnerKey();
  for(let attempt=0;attempt<3;attempt++){
   assertReadOwner(owner);const revision=Number(window.__myfntBookingsRevision||0),epoch=financeStatsEpoch;
   const result=await read(reference);assertReadOwner(owner);
   if(revision===Number(window.__myfntBookingsRevision||0)&&epoch===financeStatsEpoch)return publish(result);
  }
  throw new DOMException('تغيرت البيانات أثناء القراءة؛ أعد المحاولة','AbortError');
 }
 function bookingContext(legacyBookingId){return readContextOnce('booking',legacyBookingId,readBookingContext);}
 async function readBookingContext(legacyBookingId){
  const key=readOwnerKey(),requested=String(legacyBookingId??'').trim();
  if(!requested)throw Error('معرّف الحجز مفقود؛ تعذر استعادة الحجز المستورد.');
  const {db,companyId}=await ctx(),candidate=await local().uuidFor('bookings',requested);assertReadOwner(key);
  const ui=(Array.isArray(state.bookings)?state.bookings:[]).find(b=>String(b?.id)===requested||String(b?.legacyId||'')===requested)||null;
  const bookingNo=String(ui?.bookingNo||ui?.booking_no||'').trim();
  let row=null,customerRow=null,paymentRows=[],packageRow=null;
  await new Promise((resolve,reject)=>{
   const tx=db.transaction(['bookings','customers','payments','booking_packages'],'readonly'),store=tx.objectStore('bookings');let failure=null;
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('تعذر قراءة تفاصيل الحجز'));tx.onerror=()=>{};
   const fail=e=>{failure=e;try{tx.abort();}catch{reject(e);}};
   const read=(req,fn)=>{req.onsuccess=()=>{try{fn(req.result);}catch(e){fail(e);}};req.onerror=()=>fail(req.error||Error('تعذر قراءة تفاصيل الحجز'));};
   const related=found=>{row=found;if(!row)return;
    if(row.customer_id)read(tx.objectStore('customers').get(row.customer_id),x=>{customerRow=x;});
    read(tx.objectStore('payments').index('company_booking').getAll([companyId,row.id]),x=>{paymentRows=x||[];});
    if(row.package_id)read(tx.objectStore('booking_packages').get(row.package_id),x=>{packageRow=x;});
   };
   try{read(store.get(candidate),found=>{
    if(found&&String(found.company_id)===String(companyId)){related(found);return;}
    let match=null;read(store.index('company_id').openCursor(IDBKeyRange.only(companyId)),cursor=>{
     if(!cursor){related(match);return;}const item=cursor.value;
     if(String(item.legacy_id||'')===requested||String(item.id||'')===requested||(bookingNo&&String(item.booking_no||'')===bookingNo)){
      if(match)throw Error('تعذر تحديد الحجز المستورد: توجد أكثر من مطابقة للمعرّف أو رقم الحجز.');match=item;
     }cursor.continue();
    });
   });}catch(e){fail(e);}
  });
  assertReadOwner(key);if(!row)return null;
  if(String(row.company_id)!==String(companyId)||!customerRow||String(customerRow.company_id)!==String(companyId))throw Error('الحجز أو ملف عميله غير مرتبط بالشركة الحالية؛ لم تُعدل أي بيانات.');
  if(row.package_id)row.package_legacy_id=packageRow&&String(packageRow.company_id)===String(companyId)?legacyId(packageRow):'';
  const customer=customerLegacy(customerRow),booking=bookingLegacy(row,row,customer,paymentRows);
  return {booking,customer,payments:paymentRows.map(x=>paymentLegacy(x,booking)),row,detail:row};
 }
 // RC153-B: القراءة ليست تغييراً؛ لا تبطل كاش الأشهر لبيانات متطابقة.
 function readOwnerKey(){const s=scope();return JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);}
 function assertReadOwner(key){if(key!==readOwnerKey())throw new DOMException('تغيرت مساحة العمل','AbortError');}
 function sameValue(a,b){
  if(Object.is(a,b))return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  // المخرجات سجلات JSON؛ الأنواع الأخرى لا تعتبر متطابقة بالافتراض.
  if(!Array.isArray(a)&&(Object.getPrototypeOf(a)!==Object.prototype||Object.getPrototypeOf(b)!==Object.prototype))return false;
  const keys=Object.keys(b);return Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k)&&sameValue(a[k],b[k]));
 }
 function mergeReadRecord(prev,item){let changed=false;for(const k of Object.keys(item)){if(!sameValue(prev[k],item[k])){prev[k]=item[k];changed=true;}}return changed;}
 function upsert(list,item){if(!item)return false;const i=list.findIndex(x=>String(x?.id)===String(item.id));if(i<0){list.push(item);return true;}return mergeReadRecord(list[i],item);}
 async function ensureBooking(legacyBookingId){
  return currentContext(bookingContext,legacyBookingId,context=>context?publishBookingContext(context):null);
 }
 // RC158: publish an already committed readonly context, without a second DB read.
 function publishBookingContext(context){
  const previous=state.bookings.find(b=>String(b.id)===String(context.booking?.id));
  const before=previous?{...previous}:null,owner=window.MyfntBookingCacheRevisions?.ownerKey();
  const changed=upsert(state.bookings,context.booking);const customerChanged=context.customer?upsert(state.customers,context.customer):false;
  const paymentChanged=upsertMany(state.receipts,context.payments);
  if(changed||customerChanged||paymentChanged){
   const cache=window.MyfntBookingCacheRevisions,change=window.MyfntChangeSet;
   if(!cache||!change||customerChanged)window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   else {const scope=change.booking(before,context.booking,owner);cache.invalidate({...scope,markers:changed&&scope.markers});}
  }
  return context.booking;
 }
 // RC120: بحث محلي لكل السنوات، صفحات قابلة للاستكمال، دون تحميل كل العملاء.
 async function searchBookingPage(term,{limit=30,after=null,signal=null}={}){
   const q=norm(term);if(!q)return {rows:[],next:null};
   const owner=scope(),ownerKey=JSON.stringify([owner?.companyId,owner?.userId]);
   const assertCurrent=()=>{const now=scope();if(signal?.aborted||JSON.stringify([now?.companyId,now?.userId])!==ownerKey)throw new DOMException('تم إلغاء البحث','AbortError');};
   assertCurrent();const {db,companyId}=await ctx();assertCurrent();
   const max=clampLimit(limit,30,100),matches=[],customers=new Map();let next=null;
   const tx=db.transaction(['bookings','customers'],'readonly'),cleanup=bindAbort(tx,signal);
   try{
     await new Promise((resolve,reject)=>{
       tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||new DOMException('تم إلغاء البحث','AbortError'));tx.onerror=()=>reject(tx.error||Error('تعذر البحث المحلي'));
       const req=tx.objectStore('bookings').index('company_id').openCursor(IDBKeyRange.only(companyId),'prev');
       const customerStore=tx.objectStore('customers');let seek=after!=null;
       const fail=e=>{reject(e);try{tx.abort();}catch{}};
       req.onerror=()=>fail(req.error||Error('تعذر قراءة الحجوزات'));
       req.onsuccess=()=>{try{
         assertCurrent();const c=req.result;if(!c)return;
         if(seek){const order=indexedDB.cmp(c.primaryKey,after);if(order>0){if(typeof c.continuePrimaryKey==='function')c.continuePrimaryKey(companyId,after);else c.continue();return;}seek=false;if(order===0){c.continue();return;}}
         const row=c.value||{};if(String(row.company_id)!==String(companyId)){c.continue();return;}
         const text=norm(row.search_text||[row.booking_no,row.event_date,row.customer_name_snapshot,row.customer_phone_snapshot,row.package_name_snapshot,row.description,row.identity_number].join(' '));
         const accept=linked=>{try{assertCurrent();if(text.includes(q)||norm([linked?.name,linked?.phone].join(' ')).includes(q)){
           if(matches.length===max){next=matches.at(-1).key;return;}
           matches.push({key:c.primaryKey,booking:bookingLegacy(row,row,linked,[])});
         }c.continue();}catch(e){fail(e);}};
         const id=String(row.customer_id||'');if(!id){accept(null);return;}
         if(customers.has(id)){accept(customers.get(id));return;}
         const cr=customerStore.get(row.customer_id);cr.onerror=()=>fail(cr.error||Error('تعذر قراءة العميل'));
         cr.onsuccess=()=>{try{const r=cr.result,linked=r&&String(r.company_id)===String(companyId)?customerLegacy(r):null;
           if(customers.size>=256)customers.delete(customers.keys().next().value);customers.set(id,linked);accept(linked);
         }catch(e){fail(e);}};
       }catch(e){fail(e);}};
     });
     assertCurrent();return {rows:matches.map(x=>x.booking),next};
   }finally{cleanup();}
 }
 async function searchBookingsIndexed(term,options={}){return (await searchBookingPage(term,options)).rows;}
 // Fix67/2: A scoped count cache avoids scanning every payment on repeated page/filter reads.
 // Counts are kept in memory only, have a short expiry, and are invalidated with finance writes.
 const PAYMENT_COUNT_TTL_MS=60000;
 const paymentCountCache=new Map();
 function paymentCountKey(owner,companyId,query,status,direction,periodBounds,tag,category){return JSON.stringify([owner,String(companyId),query,status,direction,periodBounds,tag,category]);}
 function clearPaymentCountCache(){paymentCountCache.clear();}
 async function paymentPage({query='',status='active',sort='newest',page=0,pageSize=25,direction='all',periodBounds=null,tag='all',category='all'}={}){
   const options={query,status,sort,page,pageSize,direction,periodBounds,tag,category};
   const owner=readOwnerKey(),key=JSON.stringify(options);
   for(let attempt=0;attempt<2;attempt++){
     assertReadOwner(owner);
     try{return await readContextOnce('payment-page',key,ref=>readPaymentPage(JSON.parse(ref)));}catch(error){if(error?.code!=='PAYMENT_PAGE_SUPERSEDED'||attempt===1)throw error;}
   }
 }
 async function readPaymentPage({query='',status='active',sort='newest',page=0,pageSize=25,direction='all',periodBounds=null,tag='all',category='all'}={}){
   const owner=readOwnerKey(),{db,companyId}=await ctx();assertReadOwner(owner);
   const q=norm(query),size=Math.max(1,Math.min(100,Number(pageSize)||25)),skip=Math.max(0,Number(page)||0)*size,rows=[],cursorDirection=sort==='oldest'?'next':sort==='amount-low'?'next':sort==='amount-high'?'prev':'prev';
   const countEpoch=financeStatsEpoch,key=paymentCountKey(owner,companyId,q,status,direction,periodBounds,tag,category),cached=paymentCountCache.get(key),knownTotal=cached&&cached.expiresAt>Date.now()&&cached.epoch===financeStatsEpoch?cached.total:null;
   let matched=0;
   // Chronology is the original creation audit, not business date or device series.
   const chronological=sort==='newest'||sort==='oldest',created=new Map();
   const order=(a,b)=>(sort==='oldest'?1:-1)*(a.__creationStamp-b.__creationStamp||String(a.id).localeCompare(String(b.id)));
   const bookingRows=new Map(),packageRows=new Map();
   if(chronological||knownTotal===null||skip<knownTotal){
     await new Promise((resolve,reject)=>{
       const tx=db.transaction(['payments','bookings','payment_audit','booking_packages'],'readonly'),store=tx.objectStore('payments'),bookings=tx.objectStore('bookings');
       const fail=e=>{reject(e);try{tx.abort();}catch{}};
       tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر إكمال قراءة الدفعات'));
       let selected=false;const parentCache=new Map();
       const parentFor=(id,consume)=>{if(parentCache.has(id)){consume(parentCache.get(id));return;}const request=bookings.get(id);request.onerror=()=>fail(request.error);request.onsuccess=()=>{try{const b=request.result,valid=b&&String(b.company_id)===String(companyId)?b:null;if(parentCache.size>=256)parentCache.delete(parentCache.keys().next().value);parentCache.set(id,valid);consume(valid);}catch(e){fail(e);}};};
       const finishSelection=()=>{
         if(selected)return;selected=true;
         if(chronological)rows.splice(0,skip);
         // Amount ordering does not depend on creation audits. Scan only after
         // selection, skip an empty page and retain timestamps for visible rows only.
         if(!chronological&&rows.length)scanAudits(new Set(rows.map(row=>String(row.id))),()=>{});
         const packages=new Set();
         for(const id of new Set(rows.map(row=>String(row.booking_id||'')).filter(Boolean))){
           parentFor(id,b=>{try{
             if(!b)return;bookingRows.set(id,b);
             if(b.package_id&&!packages.has(String(b.package_id))){const pid=String(b.package_id);packages.add(pid);
               const pr=tx.objectStore('booking_packages').get(pid);pr.onerror=()=>fail(pr.error);pr.onsuccess=()=>{try{if(pr.result&&String(pr.result.company_id)===String(companyId))packageRows.set(pid,legacyId(pr.result));}catch(e){fail(e);}};
             }
           }catch(e){fail(e);}});
         }
       };
       const scan=()=>{
         const amount=sort.startsWith('amount')&&store.indexNames.contains('company_amount');
         const idx=chronological?store.index('company_id'):amount?store.index('company_amount'):store.index('company_posted');
         const range=chronological?IDBKeyRange.only(companyId):amount?IDBKeyRange.bound([companyId,0],[companyId,Number.MAX_SAFE_INTEGER]):IDBKeyRange.bound([companyId,''],[companyId,'\uffff']);
         const req=idx.openCursor(range,cursorDirection);
         const accept=(row,text,c)=>{try{
           const isVoid=['reversed','voided'].includes(row.status),statusOk=status==='all'||(status==='voided'?isVoid:!isVoid);
           if(statusOk&&(direction==='all'||row.direction===direction)&&(tag==='all'||(tag==='__other'?(Boolean(row.tag)&&!['تأمين','غرامة','عربون','دفعة','تسوية'].includes(String(row.tag).trim())):String(row.tag||'').trim()===tag))&&(category==='all'||window.MyfntMovementCategories?.classify?.(row)===category)&&(!periodBounds||(String(row.posted_at||'').slice(0,10)>=periodBounds[0]&&String(row.posted_at||'').slice(0,10)<periodBounds[1]))&&(!q||norm(text).includes(q))){
             if(chronological){row.__creationStamp=creationStamp(row,created);let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(order(row,rows[m])<0)hi=m;else lo=m+1;}if(lo<skip+size){rows.splice(lo,0,row);if(rows.length>skip+size)rows.pop();}}
             else if(matched>=skip&&rows.length<size)rows.push(row);matched++;
           }
           if(!chronological&&knownTotal!==null&&rows.length>=size){finishSelection();return;}c.continue();
         }catch(e){fail(e);}};
         req.onsuccess=()=>{try{const c=req.result;if(!c){finishSelection();return;}const row=c.value||{};
           const base=row.search_text||[row.receipt_no,row.movement_no,row.external_reference,row.tag,row.memo,row.booking_no_snapshot,row.customer_name_snapshot,row.customer_phone_snapshot].join(' ');
           if(!q||row.search_text||norm(base).includes(q)||!row.booking_id){accept(row,base,c);return;}
           parentFor(String(row.booking_id),candidate=>{const b=candidate||{};accept(row,[base,b.booking_no,b.event_date,b.customer_name_snapshot,b.customer_phone_snapshot,b.package_name_snapshot,b.description].join(' '),c);});
         }catch(e){fail(e);}};req.onerror=()=>fail(req.error);
       };
       // One consistent snapshot; retain one timestamp per payment, not all audit bodies.
       const scanAudits=(wanted,done)=>{
         const ar=tx.objectStore('payment_audit').index('company_id').openCursor(IDBKeyRange.only(companyId));
         ar.onsuccess=()=>{try{const c=ar.result;if(!c){done();return;}const r=c.value;
           if(r.action==='create'&&(!wanted||wanted.has(String(r.payment_id)))){const t=auditTime(r.happened_at);if(t&&(!created.has(r.payment_id)||t<created.get(r.payment_id)))created.set(r.payment_id,t);}
           c.continue();}catch(e){fail(e);}};ar.onerror=()=>fail(ar.error);
       };
       if(chronological)scanAudits(null,scan);else scan();
     });
   }
   assertReadOwner(owner);
   if(countEpoch!==financeStatsEpoch)throw Object.assign(Error('تغيرت بيانات السندات أثناء القراءة؛ أعد المحاولة'),{code:'PAYMENT_PAGE_SUPERSEDED'});
   for(const row of rows)row.__creationStamp=creationStamp(row,created);
   const total=chronological||knownTotal===null?matched:knownTotal;
   if(chronological||knownTotal===null)paymentCountCache.set(key,{total,epoch:countEpoch,expiresAt:Date.now()+PAYMENT_COUNT_TTL_MS});
   if(paymentCountCache.size>80)paymentCountCache.delete(paymentCountCache.keys().next().value);
   const items=rows.map(row=>{
     const br=bookingRows.get(String(row.booking_id||''))||null;
     if(br?.package_id)br.package_legacy_id=packageRows.get(String(br.package_id))||String(br.package_id);
     const b=bookingLegacy(br,br,null,[row]),r=paymentLegacy(row,b);
     return {payment:r,booking:b};
   });
   return {items,total,page:Number(page)||0,pageSize:size};
 }
 function customerContext(legacyCustomerId){return readContextOnce('customer',legacyCustomerId,readCustomerContext);}
 async function readCustomerContext(legacyCustomerId){
   const key=readOwnerKey(),{db,companyId}=await ctx(),customerId=await local().uuidFor('customers',legacyCustomerId);assertReadOwner(key);
   let customerRow=null,rows=[],paymentLists=[];
   await new Promise((resolve,reject)=>{
    const tx=db.transaction(['customers','bookings','payments'],'readonly');let failure=null;
    tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('تعذر قراءة تفاصيل العميل'));tx.onerror=()=>{};
    const fail=e=>{failure=e;try{tx.abort();}catch{reject(e);}};
    const read=(req,fn)=>{req.onsuccess=()=>{try{fn(req.result);}catch(e){fail(e);}};req.onerror=()=>fail(req.error||Error('تعذر قراءة تفاصيل العميل'));};
    try{read(tx.objectStore('customers').get(customerId),r=>{
     if(!r||String(r.company_id)!==String(companyId))return;customerRow=r;
     read(tx.objectStore('bookings').index('company_customer').getAll([companyId,customerId]),bs=>{
      rows=bs||[];const idx=tx.objectStore('payments').index('company_booking');
      rows.forEach((row,i)=>read(idx.getAll([companyId,row.id]),ps=>{paymentLists[i]=ps||[];}));
     });
    });}catch(e){fail(e);}
   });
   assertReadOwner(key);if(!customerRow)return null;
   const bookings=[],payments=[],customer=customerLegacy(customerRow);
   for(let i=0;i<rows.length;i++){
     const prs=paymentLists[i]||[],b=bookingLegacy(rows[i],rows[i],customer,prs);
     bookings.push(b);for(const payment of prs)payments.push(paymentLegacy(payment,b));
   }
   return {customer,bookings,payments};
 }
 // RC24: Resolve both the server UUID and the old local identifier, but only inside
 // the current company's durable payment store. Never guess a payment by amount/name.
 // RC158: the payment and its parent context must belong to the same committed snapshot.
 function paymentContext(reference){return readContextOnce('payment',reference,readPaymentContext);}
 async function readPaymentContext(paymentReference){
  const key=readOwnerKey(),requested=String(paymentReference??'').trim();if(!requested)return null;
  const {db,companyId}=await ctx(),candidate=await local().uuidFor('payments',requested);assertReadOwner(key);
  let row=null,bookingRow=null,customerRow=null,packageRow=null,ledger=[];
  await new Promise((resolve,reject)=>{
   const tx=db.transaction(['payments','bookings','customers','booking_packages'],'readonly'),store=tx.objectStore('payments');let failure=null;
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('تعذر قراءة الحركة'));tx.onerror=()=>{};
   const fail=e=>{failure=e;try{tx.abort();}catch{reject(e);}};
   const read=(req,fn)=>{req.onsuccess=()=>{try{fn(req.result);}catch(e){fail(e);}};req.onerror=()=>fail(req.error||Error('تعذر قراءة الحركة'));};
   const related=found=>{row=found;if(!row||!row.booking_id)return;
    read(tx.objectStore('bookings').get(row.booking_id),b=>{
     if(!b||String(b.company_id)!==String(companyId))throw Error('الحركة غير مرتبطة بحجز صالح في الشركة الحالية.');
     bookingRow=b;
     if(b.customer_id)read(tx.objectStore('customers').get(b.customer_id),c=>{customerRow=c;});
     if(b.package_id)read(tx.objectStore('booking_packages').get(b.package_id),p=>{packageRow=p;});
     read(store.index('company_booking').getAll([companyId,b.id]),ps=>{ledger=ps||[];});
    });
   };
   try{read(store.get(candidate),found=>{
    if(found&&String(found.company_id)===String(companyId)){related(found);return;}
    let match=null;read(store.index('company_id').openCursor(IDBKeyRange.only(companyId)),cursor=>{
     if(!cursor){related(match);return;}const r=cursor.value;
     if(String(r.id)===requested||String(r.legacy_id||'')===requested){if(match)throw Error('توجد حركات متعددة بنفس المعرف؛ يلزم مراجعة سلامة المعرفات');match=r;}cursor.continue();
    });
   });}catch(e){fail(e);}
  });
  assertReadOwner(key);if(!row)return null;
  let context=null;
  if(bookingRow){
   if(!customerRow||String(customerRow.company_id)!==String(companyId))throw Error('الحجز أو ملف عميله غير مرتبط بالشركة الحالية؛ لم تُعدل أي بيانات.');
   if(bookingRow.package_id)bookingRow.package_legacy_id=packageRow&&String(packageRow.company_id)===String(companyId)?legacyId(packageRow):'';
   const customer=customerLegacy(customerRow),booking=bookingLegacy(bookingRow,bookingRow,customer,ledger);
   context={booking,customer,payments:ledger.map(x=>paymentLegacy(x,booking)),row:bookingRow,detail:bookingRow};
  }
  return {payment:paymentLegacy(row,context?.booking||null),context};
 }
 async function ensurePayment(paymentReference){
  return currentContext(paymentContext,paymentReference,result=>{
   if(!result?.payment)return null;
   if(result.context)publishBookingContext(result.context);
   upsert(state.receipts,result.payment);return result.payment;
  });
 }
 // Read only the actual persisted customer row. Never infer a customer by name or phone.
 async function persistedCustomerById(customerId){
  const id=String(customerId||'').trim();if(!id)return null;
  const {db,companyId}=await ctx();
  const uuid=await local().uuidFor('customers',id);
  const row=await once(db.transaction('customers','readonly').objectStore('customers').get(uuid));
  if(!row||String(row.company_id||'')!==String(companyId))return null;
  const customer=customerLegacy(row);
  return String(customer?.id||'')===id?customer:null;
 }
 function upsertMany(list,items){
   const byId=new Map(list.map((item,index)=>[String(item?.id),index]));let changed=false;
   for(const item of items||[]){if(!item)continue;const key=String(item.id),index=byId.get(key);if(index===undefined){byId.set(key,list.length);list.push(item);changed=true;}else if(mergeReadRecord(list[index],item))changed=true;}
   return changed;
 }
 async function ensureCustomer(legacyCustomerId){
   return currentContext(customerContext,legacyCustomerId,c=>{
    if(!c)return null;
    const a=upsertMany(state.customers,[c.customer]),b=upsertMany(state.bookings,c.bookings),p=upsertMany(state.receipts,c.payments);
    if(a||b||p)window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;return c;
   });
 }
 async function customerMatches(name,phone){const rows=await customerByName(name),phoneKey=window.MyfntCustomers?.phoneKey?.(phone)||String(phone||'').replace(/\D/g,'');return (rows||[]).filter(r=>String(r.phone_key||'')===String(phoneKey||'')).map(customerLegacy);}
 // RC161: share only matching in-flight pages; no persistent directory cache.
 async function exportCustomersSnapshot(){
   const owner=readOwnerKey(),{db,companyId}=await ctx();assertReadOwner(owner);
   const tx=db.transaction('customers','readonly'),idx=tx.objectStore('customers').index('company_id');
   const rows=await bounded(idx,IDBKeyRange.only(companyId),100001);assertReadOwner(owner);
   if(rows.length>100000)throw Error('يتجاوز دليل العملاء حد التصدير 100 ألف سجل');
   if(rows.some(r=>String(r.company_id)!==String(companyId)))throw Error('تغير نطاق الشركة');
   return rows.filter(r=>!r.deleted&&!r.deleted_at).map(customerLegacy);
 }
 function customerPage({query='',page=0,pageSize=25}={}){
   const options={query:String(query??''),page:Number(page)||0,pageSize:Number(pageSize)||25};
   return currentContext(ref=>readContextOnce('customer-page',ref,key=>readCustomerPage(JSON.parse(key))),JSON.stringify(options),value=>value);
 }
 async function readCustomerPage({query='',page=0,pageSize=25}={}){
   const owner=readOwnerKey(),{db,companyId}=await ctx();assertReadOwner(owner);
   const q=norm(query),size=Math.max(1,Math.min(100,Number(pageSize)||25)),skip=Math.max(0,Number(page)||0)*size,rows=[];
   let matched=0;const bookingLists=[],pending=[],paymentLists=[];
   // Directory, visible customers' bookings and missing legacy paid checkpoints
   // must observe the same committed snapshot. Only selected relationships are read.
   await new Promise((resolve,reject)=>{
     const tx=db.transaction(['customers','bookings','payments'],'readonly'),idx=tx.objectStore('customers').index('company_id'),range=IDBKeyRange.only(companyId);
     const bi=tx.objectStore('bookings').index('company_customer'),pi=tx.objectStore('payments').index('company_booking');
     let failure=null,selected=false;
     const fail=error=>{if(failure)return;failure=error||Error('تعذر قراءة دليل العملاء');try{tx.abort();}catch{};};
     const read=(req,consume)=>{req.onerror=()=>fail(req.error);req.onsuccess=()=>{try{consume(req.result);}catch(error){fail(error);}};};
     tx.oncomplete=()=>failure?reject(failure):resolve();tx.onabort=()=>reject(failure||tx.error||Error('تم إلغاء قراءة دليل العملاء'));tx.onerror=()=>{};
     const finishSelection=()=>{
       if(selected)return;selected=true;
       rows.forEach((row,i)=>read(bi.getAll([companyId,row.id]),list=>{
         bookingLists[i]=list||[];
         for(const b of bookingLists[i]){
           if(['cancelled','archived'].includes(b.status)||Number.isFinite(Number(b.paid_minor)))continue;
           const n=pending.length;pending.push(b);read(pi.getAll([companyId,b.id]),ledger=>{paymentLists[n]=ledger||[];});
         }
       }));
     };
     try{
       if(!q&&Number.isInteger(size)&&Number.isSafeInteger(skip)&&skip<=0xffffffff){
         read(idx.count(range),count=>{
           matched=count;if(skip>=matched){finishSelection();return;}
           let seek=skip>0;read(idx.openCursor(range),c=>{
             if(!c){finishSelection();return;}
             if(seek){seek=false;c.advance(skip);return;}
             rows.push(c.value||{});if(rows.length<size)c.continue();else finishSelection();
           });
         });
       }else read(idx.openCursor(range),c=>{
         if(!c){finishSelection();return;}
         const row=c.value||{},text=norm(row.search_text||[row.customer_no,row.name,row.phone_e164,row.address].join(' '));
         if(!q||text.includes(q)){if(matched>=skip&&rows.length<size)rows.push(row);matched++;}c.continue();
       });
     }catch(error){fail(error);}
   });
   assertReadOwner(owner);
   const paidByBooking=new Map();
   for(let i=0;i<pending.length;i++){
     let paid=0;for(const pr of paymentLists[i]||[])if(!['reversed','voided'].includes(pr.status))paid+=window.MyfntSecurityDepositPolicy.bookingDeltaMinor(pr);
     paidByBooking.set(String(pending[i].id),paid);
   }
   const items=rows.map((row,i)=>{
     const bookingRows=bookingLists[i]||[],totals=new Map();let lastDate='',activeCount=0;
     for(const b of bookingRows){
       if(String(b.event_date||'')>lastDate)lastDate=String(b.event_date||'');
       if(['cancelled','archived'].includes(b.status))continue;
       activeCount++;
       let amountMinor=Number(b.amount_minor),paidMinor=Number(b.paid_minor),currency=String(b.currency||'');
       if(!Number.isFinite(amountMinor)||!currency){amountMinor=Number(b.agreed_total_minor??0);currency=String(b.currency||'YER');}
       if(!Number.isFinite(paidMinor))paidMinor=paidByBooking.get(String(b.id))||0;
       const cur=currency||'YER',v=totals.get(cur)||{total:0,paid:0};
       v.total+=Math.max(0,amountMinor||0)/100;v.paid+=Math.max(0,paidMinor||0)/100;totals.set(cur,v);
     }
     return {customer:customerLegacy(row),summary:{bookingCount:bookingRows.length,activeCount,lastDate,totals:[...totals]}};
   });
   return {items,total:matched,page:Number(page)||0,pageSize:size};
 }
 // Fix67: Tenant-isolated, single-flight financial summary cache.
 // Cache is never persisted. A committed domain change invalidates it immediately.
 // A bounded lifetime is a second line of defence against unknown writers.
 const FINANCE_STATS_TTL_MS=30000; // Short safety window for non-financial booking changes.
 let financeStatsEpoch=0;
 const financeStatsCache=new Map();
 function invalidateFinanceStats(){financeStatsEpoch++;financeStatsCache.clear();clearPaymentCountCache();}
 ['myfnt:finance-data-committed','myfnt:remote-applied','myfnt:finance-changed','ozan:booking-saved'].forEach(name=>document.addEventListener(name,invalidateFinanceStats));
 // A resumed/background tab may have missed a cross-context update.
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')invalidateFinanceStats();});
 function copyPaymentStats(value){
   // Only small currency maps are copied, not ledger rows; keep cached totals private.
   return {...value,received:new Map(value.received),spent:new Map(value.spent),net:new Map(value.net),owed:new Map(value.owed),insurance:new Map(value.insurance),insuranceEarned:new Map(value.insuranceEarned),fineEarned:new Map(value.fineEarned)};
 }
 async function paymentStats(){
   const owner=readOwnerKey();
   // RC158: bound retries under frequent writes; never publish an older tenant/session snapshot.
   for(let attempt=0;attempt<3;attempt++){
     assertReadOwner(owner);const {db,companyId}=await ctx();assertReadOwner(owner);
     const key=JSON.stringify([owner,String(companyId)]),now=Date.now(),epoch=financeStatsEpoch;
     let cached=financeStatsCache.get(key);
     if(cached?.epoch===epoch&&cached.value&&now<cached.expiresAt)return copyPaymentStats(cached.value);
     if(cached?.epoch!==epoch||!cached?.promise){
       cached={epoch,promise:calculatePaymentStats(db,companyId),expiresAt:0};
       // One active scope; an old flight can finish but cannot populate another session's cache.
       financeStatsCache.clear();financeStatsCache.set(key,cached);
     }
     try{
       const value=await cached.promise;assertReadOwner(owner);
       if(financeStatsEpoch!==epoch)continue;
       if(financeStatsCache.get(key)===cached)financeStatsCache.set(key,{epoch,value,expiresAt:Date.now()+FINANCE_STATS_TTL_MS});
       return copyPaymentStats(value);
     }catch(error){if(financeStatsCache.get(key)===cached)financeStatsCache.delete(key);throw error;}
   }
   throw new DOMException('تغيرت البيانات المالية أثناء القراءة؛ أعد المحاولة','AbortError');
 }
 async function calculatePaymentStats(db,companyId){
   const received=new Map(),spent=new Map(),net=new Map(),insurance=new Map(),insuranceEarned=new Map(),fineEarned=new Map(),paidByBooking=new Map(),bookingInfo=new Map();let incoming=0,outgoing=0;
   // Read the ledger and bookings under one readonly transaction. The previous
   // implementation opened two sequential transactions, extending cashbox
   // startup and allowing the two halves of the summary to observe different
   // commits. Both indexed cursors now run concurrently over one snapshot.
   await new Promise((resolve,reject)=>{
     const tx=db.transaction(['payments','bookings'],'readonly');let failed=false;
     tx.oncomplete=()=>{if(!failed)resolve();};
     const fail=error=>{if(failed)return;failed=true;try{tx.abort();}catch{}reject(error||tx.error||Error('تعذر حساب ملخص الصندوق'));};
     const paymentReq=tx.objectStore('payments').index('company_id').openCursor(IDBKeyRange.only(companyId));
     paymentReq.onsuccess=()=>{try{const c=paymentReq.result;if(!c)return;const r=c.value||{};
       if(!['reversed','voided'].includes(r.status)){
         const currency=String(r.currency||'YER'),minor=Number(r.amount_minor||0),amount=minor/100,policy=window.MyfntSecurityDepositPolicy,k=policy?.kind(r)||'booking';
         const cashDelta=(policy?.cashDeltaMinor(r)??(k==='forfeit'?0:(r.direction==='out'?-minor:minor)))/100;
         const paidDelta=policy?.bookingDeltaMinor(r)??(k==='booking'?(r.direction==='out'?-minor:minor):0);
         if(cashDelta){const target=cashDelta<0?spent:received;target.set(currency,(target.get(currency)||0)+Math.abs(cashDelta));net.set(currency,(net.get(currency)||0)+cashDelta);cashDelta<0?outgoing++:incoming++;}
         const bookingId=String(r.booking_id||'');
         if(bookingId&&(paidDelta!==0||paidByBooking.has(bookingId)))paidByBooking.set(bookingId,(paidByBooking.get(bookingId)||0)+paidDelta);
         const ins=k==='hold'?amount:k==='refund'||k==='forfeit'?-amount:0;
         if(ins)insurance.set(currency,(insurance.get(currency)||0)+ins);
         if(k==='forfeit')insuranceEarned.set(currency,(insuranceEarned.get(currency)||0)+amount);
         if(k==='fine')fineEarned.set(currency,(fineEarned.get(currency)||0)+amount);
       }
       c.continue();
     }catch(error){fail(error);}};
     paymentReq.onerror=()=>fail(paymentReq.error);
     const bookingReq=tx.objectStore('bookings').index('company_id').openCursor(IDBKeyRange.only(companyId));
     bookingReq.onsuccess=()=>{try{const c=bookingReq.result;if(!c)return;const r=c.value||{};
       if(!['cancelled','archived'].includes(r.status))bookingInfo.set(String(r.id),{status:r.status,amountMinor:Number.isFinite(Number(r.agreed_total_minor??r.amount_minor))?Number(r.agreed_total_minor??r.amount_minor):null,currency:r.currency||null});c.continue();
     }catch(error){fail(error);}};
     bookingReq.onerror=()=>fail(bookingReq.error);
     tx.onabort=()=>{if(!failed)reject(tx.error||Error('تم إلغاء حساب ملخص الصندوق'));};
   });
   // Stored checkpoints are not required for the cashbook total: paidByBooking
   // is derived from the same verified ledger rows and keeps existing policy.
   const owed=new Map();for(const [id,b] of bookingInfo){if(['cancelled','archived'].includes(b.status))continue;const cur=String(b.currency||'YER'),remaining=Math.max(0,Number(b.amountMinor||0)-Number(paidByBooking.get(id)||0))/100;owed.set(cur,(owed.get(cur)||0)+remaining);}
   return {received,spent,net,owed,incoming,outgoing,insurance,insuranceEarned,fineEarned};
 }


 // RC163: notifications use one committed date-range snapshot. Project rows
 // immediately and share only in-flight reads; do not cache historical records.
 const adenDateFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'});
 function adenToday(){const parts=Object.fromEntries(adenDateFormatter.formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));return `${parts.year}-${parts.month}-${parts.day}`;}
 function notificationBookingModel(row){return {
     id:legacyId(row),bookingNo:String(row.booking_no||''),customerId:String(row.customer_legacy_id||''),packageId:String(row.package_legacy_id||''),
     name:String(row.customer_name_snapshot||''),phone:String(row.customer_phone_snapshot||''),address:'',date:String(row.event_date||''),
     hasTime:Boolean(row.starts_at&&row.ends_at),timeFrom:hhmm(row.starts_at),timeTo:hhmm(row.ends_at),type:String(row.package_name_snapshot||'مناسبة'),
     amount:Number(row.agreed_total_minor??row.amount_minor??0)/100,paid:Number(row.paid_minor??0)/100,currency:String(row.currency||'YER'),notes:'',
     status:row.status==='archived'?'archived':row.status==='cancelled'?'cancelled':row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed',
     temporaryExpiresAt:ms(row.temporary_expires_at),createdAt:ms(row.local_created_at),updatedAt:ms(row.local_updated_at||row.local_created_at),
     createdById:row.created_by_id||'',createdBy:row.created_by_name||'',updatedById:row.updated_by_id||'',updatedBy:row.updated_by_name||'',__notificationQuery:true
   };}
 async function notificationBookingCandidates({from='',to='',pastLimit=120,limit=12000}={}){
   const today=adenToday(),safeFrom=assertDate(from||today),safeTo=assertDate(to||today);
   if(safeTo<safeFrom)throw Error('نهاية نطاق التنبيهات تسبق بدايته');
   const safeLimit=clampLimit(limit,12000,50000),keepPast=Math.max(0,Math.min(Number(pastLimit)||120,1000));
   return currentContext(key=>readContextOnce('notification-candidates',key,ref=>readNotificationCandidates(...JSON.parse(ref))),JSON.stringify([safeFrom,safeTo,keepPast,safeLimit]),value=>value);
 }
 async function readNotificationCandidates(from,to,keepPast,safeLimit){
   const owner=readOwnerKey(),{db,companyId}=await ctx(),rows=[],seen=new Set();assertReadOwner(owner);
   const tx=db.transaction('bookings','readonly');
   await new Promise((resolve,reject)=>{
     let failure=null;
     const abort=error=>{failure=error;try{tx.abort();}catch{reject(error);}};
     tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||new DOMException('تم إلغاء قراءة التنبيهات','AbortError'));
     try{
       const idx=tx.objectStore('bookings').index('company_date');
       const add=row=>{if(!row||String(row.company_id)!==String(companyId))throw Error('NOTIFICATION_TENANT_MISMATCH');if(seen.has(String(row.id))||['cancelled','archived'].includes(String(row.status||'')))return false;seen.add(String(row.id));rows.push(notificationBookingModel(row));return true;};
       const past=()=>{if(keepPast<=0||rows.length>=safeLimit)return;
         let count=0;const req=idx.openCursor(IDBKeyRange.bound([companyId,'0000-01-01'],[companyId,from],false,true),'prev');
         req.onsuccess=()=>{try{const c=req.result;if(!c||count>=keepPast||rows.length>=safeLimit)return;
           if(add(c.value))count++;c.continue();}catch(error){abort(error);}};
         req.onerror=()=>abort(req.error||Error('تعذر قراءة التنبيهات السابقة'));
       };
       let scanned=0;const req=idx.openCursor(IDBKeyRange.bound([companyId,from],[companyId,to]));
       req.onsuccess=()=>{try{const c=req.result;if(!c||scanned>=safeLimit){past();return;}scanned++;add(c.value);c.continue();}catch(error){abort(error);}};
       req.onerror=()=>abort(req.error||Error('تعذر قراءة التنبيهات'));
     }catch(error){abort(error);}
   });
   assertReadOwner(owner);return rows.sort((a,b)=>Number(b.updatedAt||b.createdAt||0)-Number(a.updatedAt||a.createdAt||0));
 }

 // RC104: indexed-only, read-only follow-up candidates. Never infer debt from a missing paid checkpoint.
 async function balanceFollowupCandidates({daysAhead=3,scanLimit=15000,matchLimit=100}={}){
   const today=adenToday();
   const horizon=new Date(Date.parse(today+'T12:00:00Z')+Math.max(0,Math.min(Number(daysAhead)||3,14))*86400000).toISOString().slice(0,10);
   const maxScan=clampLimit(scanLimit,15000,50001),maxMatches=clampLimit(matchLimit,100,2000);
   return currentContext(key=>readContextOnce('balance-followup',key,ref=>readBalanceFollowups(...JSON.parse(ref))),JSON.stringify([today,horizon,maxScan,maxMatches]),value=>value);
 }
 async function readBalanceFollowups(today,horizon,maxScan,maxMatches){
   const owner=readOwnerKey(),{db,companyId}=await ctx(),rows=[];assertReadOwner(owner);
   let scanned=0,invalid=0,truncated=false;
   await new Promise((resolve,reject)=>{
     const tx=db.transaction('bookings','readonly'),idx=tx.objectStore('bookings').index('company_date');
     const range=IDBKeyRange.bound([companyId,'0000-01-01'],[companyId,horizon]);
     const req=idx.openCursor(range,'prev');let failure=null;
     tx.oncomplete=resolve;
     const abort=error=>{failure=error;try{tx.abort();}catch{reject(error);}};
     req.onsuccess=()=>{try{
       const c=req.result;if(!c)return;
       if(scanned>=maxScan||rows.length>=maxMatches){truncated=true;return;}
       scanned++;const b=c.value||{};if(String(b.company_id)!==String(companyId))throw Error('FOLLOWUP_TENANT_MISMATCH');
       if(![true,1,'1'].includes(b.deleted)&&!['cancelled','archived','deleted'].includes(String(b.status||''))&&b.confirmation!=='temporary'&&b.status!=='pending'){
         const rawTotal=b.agreed_total_minor??b.amount_minor,rawPaid=b.paid_minor;
         const missing=rawTotal==null||rawPaid==null||String(rawTotal).trim()===''||String(rawPaid).trim()==='';
         const total=Number(rawTotal),paid=Number(rawPaid);
         if(missing||!Number.isSafeInteger(total)||!Number.isSafeInteger(paid)||total<0||paid<0){invalid++;}
         else if(total>paid){rows.push({id:legacyId(b),bookingNo:String(b.booking_no||''),date:String(b.event_date||''),name:String(b.customer_name_snapshot||''),currency:String(b.currency||'YER'),remainingMinor:total-paid});}
       }
       c.continue();
     }catch(error){abort(error);}};
     req.onerror=()=>abort(req.error||Error('تعذر قراءة أرصدة المتابعة من IndexedDB'));
     tx.onabort=()=>reject(failure||tx.error||Error('انقطعت قراءة أرصدة المتابعة'));
   });
   assertReadOwner(owner);return {today,horizon,items:rows,scanned,invalid,truncated};
 }

 // RC140: UTC for SQL timestamps; select newest events before applying limits.
 function auditTime(v){
   if(typeof v==='number')return Number.isFinite(v)&&v>0?v:0;
   if(typeof v!=='string'||!v)return 0;
   if(/^\d+$/.test(v))return Number(v)||0;
   const iso=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(v)?v.replace(' ','T')+'Z':v;
   const n=Date.parse(iso);return Number.isFinite(n)&&n>0?n:0;
 }
 const auditNewest=(a,b)=>auditTime(b.happened_at)-auditTime(a.happened_at)||String(b.id||'').localeCompare(String(a.id||''));
 // RC162: retain at most the requested newest events per entity. The
 // existing company index is unchanged; an unindexed scan is still necessary.
 function insertNewestAudit(list,row,limit){
   if(list.length>=limit&&auditNewest(row,list[list.length-1])>=0)return;
   let lo=0,hi=list.length;
   while(lo<hi){const mid=(lo+hi)>>1;if(auditNewest(row,list[mid])<0)hi=mid;else lo=mid+1;}
   list.splice(lo,0,row);if(list.length>limit)list.pop();
 }
 async function relatedAudits(table,field,ids,companyId,db,limit){
   const owner=readOwnerKey(),wanted=new Set(ids.map(String)),groups=new Map([...wanted].map(id=>[id,[]]));if(!wanted.size)return groups;
   await new Promise((resolve,reject)=>{const tx=db.transaction(table,'readonly'),req=tx.objectStore(table).index('company_id').openCursor(IDBKeyRange.only(companyId));
    const fail=e=>{try{tx.abort();}catch{}reject(e);};
    req.onsuccess=()=>{try{const c=req.result;if(!c)return;const r=c.value||{},list=groups.get(String(r[field]||''));if(list)insertNewestAudit(list,r,limit);c.continue();}catch(e){fail(e);}};
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر قراءة سجل التدقيق'));req.onerror=()=>fail(req.error);
   });assertReadOwner(owner);return groups;
 }

 const bookingAuditModel=r=>({id:legacyId(r),uuid:String(r.id||''),at:auditTime(r.happened_at),kind:String(r.action||'change'),label:String(r.reason||r.action||'تعديل حجز'),changedFields:Array.isArray(r.changed_fields)?r.changed_fields:[],before:r.before_json??null,after:r.after_json??null});
 const paymentAuditModel=(r,entityId)=>({id:legacyId(r),uuid:String(r.id||''),entityId:String(entityId),bookingId:'',type:({correct:'edit',reverse:'void',legacy_import:'opening-migration',create:'create'})[r.action]||String(r.action||'historical'),actorName:String(r.actor_name_snapshot||'مستخدم'),actorId:String(r.actor_id||'local'),reason:String(r.reason||''),before:r.before_json??null,after:r.after_json??null,at:auditTime(r.happened_at)});
 async function bookingAudit(legacyBookingId,{limit=500}={}){
   const wanted=String(legacyBookingId??'');if(!wanted)return [];
   const n=Math.floor(clampLimit(limit,500,3000)),owner=readOwnerKey();
   return currentContext(key=>readContextOnce('booking-audit',key,async ref=>{
     const [wanted,n]=JSON.parse(ref),{db,companyId}=await ctx(),id=await local().uuidFor('bookings',wanted);assertReadOwner(owner);
     const groups=await relatedAudits('booking_audit','booking_id',[id],companyId,db,n);return (groups.get(String(id))||[]).map(bookingAuditModel);
   }),JSON.stringify([wanted,n]),value=>value);
 }
 async function paymentAudit(legacyPaymentId,{limit=500}={}){
   const n=Math.floor(clampLimit(limit,500,5000)),owner=readOwnerKey();
   return currentContext(key=>readContextOnce('payment-audit',key,async ref=>{
     const [wanted,n]=JSON.parse(ref),{db,companyId}=await ctx(),id=await local().uuidFor('payments',wanted);assertReadOwner(owner);
     const groups=await relatedAudits('payment_audit','payment_id',[id],companyId,db,n);return (groups.get(String(id))||[]).map(r=>paymentAuditModel(r,wanted));
   }),JSON.stringify([String(legacyPaymentId??''),n]),value=>value);
 }
 // One company-scoped scan for the whole preview instead of one scan per receipt.
 async function paymentAuditsForRows(payments,{limit=1000}={}){
   const owner=readOwnerKey(),n=Math.floor(clampLimit(limit,1000,5000));
   const refs=payments.map(p=>[String(p?.id||''),String(p?.legacy_id||p?.id||'')]);
   return currentContext(key=>readContextOnce('payment-audits-batch',key,async ref=>{
     const [refs,n]=JSON.parse(ref),{db,companyId}=await ctx();assertReadOwner(owner);
     const groups=await relatedAudits('payment_audit','payment_id',refs.map(r=>r[0]).filter(Boolean),companyId,db,n);
     return refs.map(([id,legacy])=>(groups.get(id)||[]).map(r=>paymentAuditModel(r,legacy)));
   }),JSON.stringify([refs,n]),value=>value);
 }

 async function exportLegacyDataset(){const snap=await local().hydrationSnapshot({forceFull:true}),t=snap.tables||{},customerByUuid=new Map((t.customers||[]).map(r=>[String(r.id),customerLegacy(r)])),packageByUuid=new Map((t.booking_packages||[]).map(r=>[String(r.id),legacyId(r)])),detailByBooking=new Map((t.bookings||[]).map(r=>{const merged={...r};if(merged.package_id)merged.package_legacy_id=packageByUuid.get(String(merged.package_id))||'';return [String(merged.id),merged];})),paymentsByBooking=new Map();for(const p of t.payments||[]){const k=String(p.booking_id||'');if(!paymentsByBooking.has(k))paymentsByBooking.set(k,[]);paymentsByBooking.get(k).push(p);}const bookings=[];for(const row of t.bookings||[]){const c=customerByUuid.get(String(row.customer_id||'')),b=bookingLegacy(row,detailByBooking.get(String(row.id)),c,paymentsByBooking.get(String(row.id))||[]);if(b)bookings.push(b);}const legacyBookingMap=new Map(bookings.map(b=>[String(b.id),b])),bookingByUuid=new Map((t.bookings||[]).map(r=>[String(r.id),legacyBookingMap.get(legacyId(r))]));const receipts=(t.payments||[]).map(r=>paymentLegacy(r,bookingByUuid.get(String(r.booking_id)))).filter(Boolean);return {bookings,customers:[...customerByUuid.values()],receipts,counts:snap.lazy?.counts||{bookings:bookings.length,customers:customerByUuid.size,payments:receipts.length}};}
 window.MyfntQuery=Object.freeze({exportCustomersSnapshot,bookingsRange,bookingsCalendarRange,bookingsMonth,bookingsMonthView,bookingsMonthViewFromSnapshot,bookingsCalendarRangeFromSnapshot,bookingByNumber,bookingsByCustomer,bookingDetails,paymentsByBooking,customerByPhone,customerByName,bookingContext,ensureBooking,searchBookings:searchBookingsIndexed,searchBookingPage,paymentPage,paymentCreationTime,ensurePayment,customerContext,ensureCustomer,persistedCustomerById,customerMatches,customerPage,paymentStats,paymentsPeriod,paymentPeriodSummary,paymentAudit,paymentAuditsForRows,bookingAudit,notificationBookingCandidates,balanceFollowupCandidates,exportLegacyDataset});
})();
