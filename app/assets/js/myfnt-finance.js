/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: سندات القبض والصرف والإلغاء والتعديل والتقارير المالية.
 * الدوال الأساسية الموجودة: `paymentPeriodBounds`، `paymentFilterChips`، `financeActiveFilterCount`، `paymentFilterPanel`، `paymentEditChips`.
 * نقطة التكامل: `requestIdleCallback`، `__myfntBookingsRevision`، `MyfntFinance`.
 * آلية العمل والأداء: مسار حساس: تحقق العلاقات والرصيد والحفظ الذري؛ البيانات من payments لا من البطاقات.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.10.1 Step 21B: IndexedDB-authoritative local finance and customer directory.
   NOT a server trust boundary; server must validate auth, company, ledger and roles. */
'use strict';
(()=>{
 const AUDIT_KEY='ozan.finance.audit.v1', JOURNAL_KEY='ozan.finance.journal.v1', CUSTOMERS_KEY='ozan.finance.customers.v1', DIRECTORY_KEY='ozan.customers.directory.v1';
 const q=id=>document.getElementById(id), esc=v=>escapeHtml(String(v??''));
 const customerRepository=()=>window.MyfntRepositories?.customers||null;
 const paymentRepository=()=>window.MyfntRepositories?.payments||null;
 const allPayments=()=>paymentRepository()?.all?.()||(Array.isArray(state.receipts)?state.receipts:[]);
 const paymentById=id=>paymentRepository()?.get?.(id)||allPayments().find(x=>[x?.id,x?.legacyId,x?.legacy_id,x?.serverId,x?.server_id].some(v=>v!=null&&String(v)===String(id)))||null;
 const allCustomers=()=>customerRepository()?.all?.()||(Array.isArray(state.customers)?state.customers:[]);
 const customerById=id=>customerRepository()?.get?.(id)||window.MyfntCustomers?.byId?.(id)||null;
 const clone=x=>JSON.parse(JSON.stringify(x));
 // RC93: لا نضع اسم عملة أخرى على سند يحمل رمزًا مختلفًا.
 const textMoney=(v,c)=>`${numberText(Number(v||0))} ${CURRENCIES[c]||c||CURRENCIES.YER}`;
 let audit=[],notes={},selectedCustomer='',selectedAuditReceipt='',auditPage=0,page=0,search='',status='active',correctionPending=false;
 // If durable recovery fails, never auto-migrate or accept another financial write.
 let recoveryBlocked=false,startupRecoveryChecked=false;
 const voidPending=new Set();
 const financialBookingWrites=new Set();
 // Lock the complete async preparation path (sequence allocation and day checks),
 // not only the final ledger commit. A failed attempt releases the lock.
 const pendingReceiptOperations=new Set();
 const receiptContract=r=>JSON.stringify([
   Number(r?.amount||0),r?.direction==='out'?'out':'in',r?.method||'cash',
   String(r?.note||'').trim(),String(r?.reference||'').trim(),String(r?.tag||'').trim(),String(r?.date||'').slice(0,10)
 ]);
 const security=()=>window.MyfntSecurityDepositPolicy;
 // كل الشاشات المالية تستخدم التصنيف نفسه الذي تعتمد عليه قاعدة IndexedDB.
 const bookingDelta=r=>{const p=security();if(!p?.bookingDelta)throw Error('محرك السياسة المالية غير محمل');return p.bookingDelta(r);};
 const cashDelta=r=>{const p=security();if(!p?.cashDelta)throw Error('محرك السياسة المالية غير محمل');return p.cashDelta(r);};
 const sumActivePayments=bookingId=>{const policy=security();if(!policy?.sumBookingPaid)throw Error('محرك الرصيد المالي غير جاهز');return policy.sumBookingPaid(allPayments(),bookingId);};

 const paymentFilters={direction:'all',period:'all',tag:'all',category:'all'};
 const tagOptions=[['all','كل الوسوم'],['تأمين','تأمين'],['غرامة','غرامة'],['عربون','عربون'],['دفعة','دفعة'],['تسوية','تسوية'],['__other','وسوم أخرى']];
 function paymentPeriodBounds(period){if(period==='all')return null;const now=new Date(),start=new Date(now.getFullYear(),now.getMonth(),now.getDate());let end=new Date(start);end.setDate(end.getDate()+1);if(period==='week'){const offset=(start.getDay()+1)%7;start.setDate(start.getDate()-offset);}else if(period==='month')start.setDate(1);else if(period==='year'){start.setMonth(0,1);}const day=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;return [day(start),day(end)];}
 const matchesPaymentFilter=r=>{if(paymentFilters.category!=='all'&&window.MyfntMovementCategories?.classify?.(r)!==paymentFilters.category)return false;if(paymentFilters.direction!=='all'&&direction(r)!==paymentFilters.direction)return false;if(paymentFilters.tag!=='all'&&(paymentFilters.tag==='__other'?(!r.tag||['تأمين','غرامة','عربون','دفعة','تسوية'].includes(String(r.tag).trim())):String(r.tag||'').trim()!==paymentFilters.tag))return false;const range=paymentPeriodBounds(paymentFilters.period);return !range||(String(r.date||'').slice(0,10)>=range[0]&&String(r.date||'').slice(0,10)<range[1]);};
 function paymentFilterChips(){
  const chips=(name,values,chosen)=>`<div class="mf-filter-chips mf-filter-chips--grid" role="group" aria-label="${esc(name)}">${values.map(([v,l])=>`<button type="button" class="mf-filter-chip ${chosen===v?'is-active':''}" data-mf-finance-filter="${name}" data-mf-finance-value="${esc(v)}" aria-pressed="${chosen===v}">${esc(l)}</button>`).join('')}</div>`;
  const categories=[['all','كل التصنيفات'],...(window.MyfntMovementCategories?.categories||[]).map(x=>[x.value,x.label])];
  const tags=[...tagOptions];if(paymentFilters.tag!=='all'&&!tags.some(([v])=>v===paymentFilters.tag))tags.push([paymentFilters.tag,paymentFilters.tag]);
  return `<div class="mf-payment-filters">
    <div class="mf-filter-section"><strong>نوع الحركة</strong>${chips('direction',[['all','الكل'],['in','قبض'],['out','صرف']],paymentFilters.direction)}</div>
    <div class="mf-filter-section"><strong>الفترة</strong>${chips('period',[['all','الكل'],['day','اليوم'],['week','الأسبوع'],['month','الشهر'],['year','السنة']],paymentFilters.period)}</div>
    <div class="mf-filter-section"><strong>تصنيف الحركة</strong>${chips('category',categories,paymentFilters.category)}</div>
    <div class="mf-filter-section"><strong>وسم الحركة</strong>${chips('tag',tags,paymentFilters.tag)}<label class="field mf-custom-tag-label"><span class="field__label">وسم مخصص</span><input id="myfntPaymentExactTag" type="search" placeholder="بحث بوسم محدد ثم Enter" value="${esc(tags.some(([v])=>v===paymentFilters.tag)?'':paymentFilters.tag)}" autocomplete="off"></label></div>
  </div>`;
 }
 function financeActiveFilterCount(){return ['direction','period','tag','category'].filter(k=>paymentFilters[k]!=='all').length+Number(status!=='active')+Number(view.paymentSort!=='newest')+Number(Boolean(search.trim()));}
 function paymentFilterPanel(){const count=financeActiveFilterCount();return `<div class="mf-finance-filter-launch"><button type="button" class="mf-finance-filter-trigger" data-mf-toggle-filters aria-expanded="${Boolean(view.paymentFiltersOpen)}">${icon('sliders')} الفلاتر ${count?`<b>${count}</b>`:''}</button><button type="button" class="mf-finance-filter-reset" data-mf-clear-filters ${count?'':'disabled'}>${icon('rotate-ccw')} مسح الفلاتر</button><span class="mf-finance-filter-note">${count?`${count} مرشّح نشط`:'عرض جميع الحركات الفعالة'}</span>${view.paymentFiltersOpen?`<button type="button" class="mf-finance-filter-backdrop" data-mf-toggle-filters aria-label="إغلاق الفلاتر"></button><div class="mf-finance-filter-popover" role="region" aria-label="فلترة السجل"><div class="mf-finance-filter-popover-head"><strong>تصفية سجل الحركات</strong><button type="button" data-mf-toggle-filters aria-label="إغلاق الفلاتر">${icon('xmark')} إغلاق</button></div>${paymentFilterChips()}</div>`:''}</div>`;}
 function paymentEditChips(){const form=q('myfntPaymentEditForm');if(!form||form.dataset.chipsReady)return;form.dataset.chipsReady='1';for(const name of ['direction','method']){const select=form.elements[name];if(!select)continue;const box=document.createElement('div');box.className='mf-edit-choice';box.dataset.editChoice=name;select.after(box);select.classList.add('mf-native-choice');const sync=()=>{box.innerHTML=Array.from(select.options).map(o=>`<button type="button" class="mf-filter-chip ${o.value===select.value?'is-active':''}" data-mf-edit-choice="${name}" data-mf-edit-value="${esc(o.value)}" aria-pressed="${o.value===select.value}">${esc(o.textContent)}</button>`).join('');};sync();select.addEventListener('change',sync);}const tag=form.elements.tag;if(tag){const box=document.createElement('div');box.className='mf-edit-choice mf-edit-tags';tag.before(box);const common=['عربون','دفعة','تأمين','غرامة'];const sync=()=>{box.innerHTML=common.map(t=>`<button type="button" class="mf-filter-chip ${tag.value.trim()===t?'is-active':''}" data-mf-edit-tag="${esc(t)}" aria-pressed="${tag.value.trim()===t}">${esc(t)}</button>`).join('');};tag.addEventListener('input',sync);sync();}form.addEventListener('click',e=>{const btn=e.target.closest('[data-mf-edit-choice],[data-mf-edit-tag]');if(!btn)return;if(btn.dataset.mfEditTag){const tag=form.elements.tag;if(tag.readOnly)return;tag.value=tag.value.trim()===btn.dataset.mfEditTag?'':btn.dataset.mfEditTag;tag.dispatchEvent(new Event('input',{bubbles:true}));}else{const field=form.elements[btn.dataset.mfEditChoice];if(field.disabled)return;field.value=btn.dataset.mfEditValue;field.dispatchEvent(new Event('change',{bubbles:true}));}});}
 // RC91: المرجع الموحد لفرز الحركات: تاريخ الحركة، ثم رقم الحركة التسلسلي، ثم المعرف.
 // لا نرتب حسب وقت تعديل السند، لأن التعديل لا يجعله سندًا جديدًا.
 const movementSerial=row=>{const raw=String(row?.movementNo??row?.movement_no??'').trim();const m=raw.match(/^(\d+)(?:-[0-9a-f]{8,32})?$/i);return m&&Number.isSafeInteger(Number(m[1]))?Number(m[1]):0;};
 const paymentChronology=(a,b)=>Number(b.createdAt||0)-Number(a.createdAt||0)||String(b.id||'').localeCompare(String(a.id||''));
 const PAGE_SIZE=25,view={customerPage:0,customerQuery:'',customerSort:'latest',customerBalanceCurrency:(state.settings?.preferences?.currency||'YER'),paymentSort:'newest',paymentFiltersOpen:false,detailBookings:0,detailPayments:0,loading:false};
 const direction=r=>r.direction==='out'?'out':'in';
 const signed=r=>(direction(r)==='out'?-1:1)*Number(r.amount||0);
 const allowInitialOverpay=()=>false;
 // Laravel FinancialPolicy rejects overpayment; do not queue a locally accepted impossible command.
 const allowReceiptOverRemaining=()=>false;
 const icon=(name)=>`<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
 const fmtDate=v=>v?esc(String(v).slice(0,10)):'—';
 const safeContact=c=>{const digits=normalizePhone(c.phone||'');return /^\d{7,15}$/.test(digits)?digits:'';};
 const displayContact=v=>window.MyfntPhone?.display?.(v)||String(v||'');
 const validIsoDate=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
   const [y,m,d]=value.split('-').map(Number),dt=new Date(Date.UTC(y,m-1,d));
   return dt.getUTCFullYear()===y&&dt.getUTCMonth()+1===m&&dt.getUTCDate()===d;
 };
 // RC90: عكس أثر الحفظ الفاشل على الصف المتغير فقط؛ لا تنسخ آلاف الحجوزات والسندات.
 // تحتفظ معاملة IndexedDB بذرّية البيانات، وهذه الدالة تعيد واجهة الذاكرة إلى ما قبل المحاولة.
 const restoreRow=(item,snapshot)=>{
   if(!item||!snapshot)return;
   for(const key of Object.keys(item))if(!Object.hasOwn(snapshot,key))delete item[key];
   Object.assign(item,snapshot);
 };
 const navigateList=(windowId,selector)=>{
   const win=q(windowId),body=win?.querySelector('.window__body'),target=body?.querySelector(selector);
   if(!body||!target||!win.classList.contains('is-open'))return;
   // Only the window body scrolls. Preserve the list header, not the page hero.
   const position=target.getBoundingClientRect().top-body.getBoundingClientRect().top+body.scrollTop-9;
   body.scrollTo({top:Math.max(0,position),behavior:'auto'});
 };
 const afterPaint=fn=>{if(typeof requestAnimationFrame==='function')requestAnimationFrame(fn);else fn();};
 const refreshMainWhenIdle=({markers=true}={})=>{
   window.MyfntRenderScheduler.request(...(markers?['calendar','bookings','notifications']:['bookings','notifications']));
 };
 const allowed=cap=>(window.MyfntAccess?.isActive?.()!==false)&&(window.OzanPermissions?.can?.(cap)!==false);
 const user=()=>{const s=window.OzanScope?.read(),u=window.OzanAuth?.data?.users?.find(x=>x.id===s?.userId);return {id:s?.userId||'local',name:u?.name||'مستخدم محلي',companyId:s?.companyId||'local'};};
 const canWrite=cap=>{if(window.MyfntAccess?.requireWrite?.())return false;if(window.OzanPermissions?.denied?.(cap))return false;return true;};
 const readJson=(key,fallback)=>{try{return JSON.parse(safeStorage.get(key)||'null')??fallback}catch{return fallback}};
 const recordAudit=(type,entityId,bookingId,before,after,reason)=>{
   const actor=user();return {id:uid('audit'),type,entityId,bookingId,at:Date.now(),actorId:actor.id,actorName:actor.name,companyId:actor.companyId,before:before?clone(before):null,after:after?clone(after):null,reason:String(reason||'').slice(0,350)};
 };
 // Step 21B: financial atomicity is provided by one IndexedDB transaction.
 // The old full localStorage pre-image journal is obsolete and is removed on startup.
 function recover(){try{safeStorage.remove(JOURNAL_KEY);}catch{} recoveryBlocked=false;return false;}
 function recoverBeforeLoad(){startupRecoveryChecked=true;recover();return {recovered:false,blocked:false};}
 const requireCleanJournal=()=>{
   if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت البيانات في تبويب آخر؛ أعد فتح التطبيق قبل أي تعديل مالي.');
   if(!window.MyfntLocal?.recordOne)throw Error('قاعدة IndexedDB المحلية غير جاهزة للحفظ المالي.');
 };
 async function commitPayment(booking,doChange,action,reason,targetReceiptId=null){
   // All edit, void and create routes share this financial commit boundary.
   // A hidden button or a stale modal must not bypass the active-plan write gate.
   if(!allowed('payments.write')||!canWrite('payments.write'))throw Error('إنشاء أو تعديل السندات المالية غير متاح للخطة أو الجلسة الحالية.');
   // RC92: حد السندات على الإنشاء فقط؛ تعديل/إلغاء السند الموجود لا يستهلك حصة إضافية.
   if(action==='create'){
     const countGate=window.MyfntFeatureGate?.checkCount?.('transactions_limit',allPayments().length,{delta:1});
     if(countGate&&!countGate.ok)throw Error('بلغت الحد المسموح للحركات المالية في خطتك الحالية');
   }
   requireCleanJournal();
   // Financial writes must validate the persisted customer relationship, not a
   // presentation-directory readiness flag. The latter may be invalidated after
   // a query refresh even while the canonical IndexedDB repository is ready.
   // RC66: resolve the canonical relationship against IndexedDB, never the
   // partially hydrated UI cache or a directory readiness flag.
   // RC69: validate the real booking -> customer foreign key. UI customerId may
   // be absent after partial hydration and must never be treated as authority.
   await window.MyfntLocal.canonicalFinancialCustomer(booking.id);
   // Voiding an existing payment must remain possible even if historical
   // customer data is incomplete; all payment/booking/ledger guards still apply.
   if(!state.bookings.includes(booking))throw Error('الحجز تغيّر منذ فتح النموذج. أعد اختيار الحجز قبل إضافة حركة مالية.');
   if(financialBookingWrites.has(booking.id))throw Error('يجري تسجيل حركة مالية لهذا الحجز؛ انتظر اكتمالها قبل إعادة المحاولة.');
   financialBookingWrites.add(booking.id);
   try{

   security()?.check(allPayments(),booking.id);
   const reconciled=sumActivePayments(booking.id);
   if(reconciled!==Number(booking.paid))throw Error('يوجد اختلاف بين السندات والمدفوع في هذا الحجز. يرجى فحص البيانات وعدم إضافة حركة قبل المصالحة.');
   // RC90: نسخة سطحية للقائمة للحفاظ على ترتيبها، ونسخة عميقة للصفوف التي قد تتغير فقط.
   // يظل التحقق المحاسبي ومعاملة IndexedDB دون أي تخفيف.
   const receiptRefs=state.receipts.slice(),originalBookingSnapshot=clone(booking),previousAuditLength=audit.length;
   const targetReceipt=targetReceiptId?paymentById(targetReceiptId):null;
   const targetReceiptSnapshot=targetReceipt?clone(targetReceipt):null;
   let change,paymentId,bookingStatusEvent=null;
   const originalStatus=booking.status,cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey();
   try{
     const {oldRecord,newRecord}=doChange();change={oldRecord,newRecord};
     // قد يؤكد استكمال العربون الحجز تلقائيًا. نسجل هذا الانتقال داخل نفس معاملة السند.
     if(booking.status!==originalStatus){
       if(originalStatus!=='pending'||booking.status!=='confirmed')
        throw Error('تغيير حالة الحجز أثناء سند مالي غير مدعوم؛ استخدم معاملة الحجز المخصصة.');
       bookingStatusEvent={id:uid('h'),at:Date.now(),kind:'confirm',label:'تأكيد الحجز بعد استكمال العربون',
        changedFields:['status','depositPending','temporaryExpiresAt'],before:originalBookingSnapshot,after:clone(booking)};
     }
     // P0: Check the immutable financial identity at the shared commit boundary.
     // A correction cannot silently move an existing receipt to a different booking,
     // change its currency, or change its primary ID. A void is still the same receipt.
     if(!newRecord||!newRecord.id||String(newRecord.bookingId)!==String(booking.id))
       throw Error('رُفضت العملية: ارتباط السند المالي بالحجز غير صحيح.');
     if(oldRecord){
       if(String(oldRecord.id)!==String(newRecord.id)||String(oldRecord.bookingId)!==String(newRecord.bookingId))
         throw Error('لا يمكن تغيير هوية السند أو نقله إلى حجز آخر أثناء التصحيح المحاسبي.');
       if(String(oldRecord.currency||booking.currency||'')!==String(newRecord.currency||booking.currency||''))
         throw Error('لا يمكن تغيير عملة سند محفوظ أثناء التعديل أو الإلغاء.');
       if(oldRecord.status==='voided'&&newRecord.status!=='voided')
         throw Error('لا يمكن إعادة تفعيل سند ملغى محاسبيًا دون عملية موثقة مستقلة.');
     }
     security()?.check(allPayments(),booking.id);
     const newLedgerTotal=sumActivePayments(booking.id);
     if(!Number.isSafeInteger(newLedgerTotal)||!Number.isSafeInteger(Number(booking.paid))||
        Number(booking.paid)<0||newLedgerTotal!==Number(booking.paid))
       throw Error('رُفضت العملية: رصيد الحجز لا يطابق مجموع سنداته بعد التعديل.');
     booking.updatedAt=Date.now();
     const entry=recordAudit(action,newRecord?.id||oldRecord?.id,booking.id,oldRecord,newRecord,reason);audit.push(entry);
     paymentId=newRecord?.id||oldRecord?.id;
     await window.MyfntLocal.recordOne('payments',paymentId,action,{paymentAuditId:entry.id,bookingAuditEvent:bookingStatusEvent});
   }catch(err){
     // إلغاء التعديلات البصرية فقط؛ IndexedDB تلغي المعاملة كلها عند الفشل.
     // edit/void يلتقطان السند المستهدف قبل doChange حتى لو رمت الدالة خطأ منتصف تعديلها.
     if(targetReceiptSnapshot)restoreRow(targetReceipt,targetReceiptSnapshot);
     else if(change?.oldRecord){
       const row=receiptRefs.find(r=>String(r.id)===String(change.oldRecord.id));
       restoreRow(row,change.oldRecord);
     }
     state.receipts=receiptRefs;
     restoreRow(booking,originalBookingSnapshot);
     audit.length=previousAuditLength;
     if(!err?.code||!['LOCAL_WRITE_FAILED','LOCAL_WRITE_REJECTED','V2_GROUP_INCOMPLETE'].includes(err.code)){
       try{window.MyfntUnifiedDiagnostics?.record?.('financial-write-failure',err?.message||'تعذر حفظ الحركة المالية',{operation:String(action||''),code:String(err?.code||'FINANCE_LOCAL_REJECTED')});}catch{}
     }
     throw err;
   }
   // Only after durable commit; payment changes must never leave month balances cached.
   if(window.MyfntBookingCacheRevisions)window.MyfntBookingCacheRevisions.invalidate({dates:[originalBookingSnapshot.date,booking.date],markers:originalStatus!==booking.status||originalBookingSnapshot.date!==booking.date,owner:cacheOwner});
   else window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   if(bookingStatusEvent){try{recordBookingHistoryEvent(booking.id,bookingStatusEvent);}catch(e){console.warn('[deposit confirmation history]',e);}}
   try{markBookingPending(booking);}catch(e){console.warn('[finance pending marker]',e);}
   try{document.dispatchEvent(new CustomEvent('myfnt:finance-changed',{detail:{bookingId:booking.id,bookingStatus:booking.status,paymentId,action,userId:user().id,userName:user().name}}));}catch(e){console.warn('[finance event]',e);}
   try{
     if(q('myfntPaymentsWindow')?.classList.contains('is-open'))renderPayments();
     if(q('myfntCustomersWindow')?.classList.contains('is-open'))renderCustomers();
     if(q('myfntCustomerDetailWindow')?.classList.contains('is-open'))customerDetails(selectedCustomer,{keepScroll:true});
   }catch(e){console.error('[finance repaint]',e);}
   refreshMainWhenIdle({markers:originalStatus!==booking.status||originalBookingSnapshot.date!==booking.date});
   return true;
   }finally{financialBookingWrites.delete(booking.id);}
 }
 // Initial payment uses the SAME durable pre-operation journal as later receipts.
 // Write only after journal is durable, and never mirror a partly written booking.
 async function commitInitialBooking(booking,receipt){
   // RC92: سند العربون الأولي يخضع لنفس حد الحركات قبل إنشاء الحجز والسند ذريًا.
   const txGate=window.MyfntFeatureGate?.checkCount?.('transactions_limit',allPayments().length,{delta:1});
   if(txGate&&!txGate.ok)throw Error('بلغت الحد المسموح للحركات المالية في خطتك الحالية');
   requireCleanJournal();
   if(!booking||!receipt||booking.id!==receipt.bookingId||state.bookings.some(b=>b.id===booking.id)
       ||allPayments().some(r=>r.id===receipt.id))throw Error('الحجز أو سند العربون مكرر أو غير متطابق.');
   if(!Number.isSafeInteger(Number(booking.amount))||!Number.isSafeInteger(Number(booking.paid))
       ||Number(booking.paid)<=0||(!allowInitialOverpay()&&Number(booking.paid)>Number(booking.amount))
       ||Number(receipt.amount)!==Number(booking.paid)||receipt.status!=='active'
       ||(receipt.direction||'in')!=='in'||!validIsoDate(receipt.date))throw Error('معلومات العربون الأولي غير متطابقة مع الحجز.');
   const cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey();
   const owner=window.OzanScope?.owner?.();if(owner){Object.assign(booking,owner);Object.assign(receipt,owner);}
   const entry=recordAudit('create',receipt.id,booking.id,null,receipt,'عربون أولي أثناء إنشاء الحجز');
   state.bookings.push(booking);state.receipts.push(receipt);audit.push(entry);
   try{
     await window.MyfntLocal.commitBookingAggregate(booking.id,{paymentLegacyId:receipt.id,paymentOperation:'create',paymentReason:entry.reason,isNew:true});
   }catch(error){
     const bi=state.bookings.indexOf(booking),ri=state.receipts.indexOf(receipt);if(bi>=0)state.bookings.splice(bi,1);if(ri>=0)state.receipts.splice(ri,1);audit=audit.filter(x=>x!==entry);throw error;
   }
   if(window.MyfntBookingCacheRevisions)window.MyfntBookingCacheRevisions.invalidate({dates:[booking.date],owner:cacheOwner});
   else window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   return {receipt,entry};
 }
 // One-time migration upgrades previous booking and receipt links with a
 // directory. A power loss replays all three prior data sets on next launch.
 async function commitCustomerMigration(){
   requireCleanJournal();
   if(!window.MyfntCustomers?.ready?.())throw Error('دليل العملاء لم يكتمل تحميله');
   // Fresh-start Step 21B does not import historical localStorage. This path only
   // normalizes current RAM once if an older caller invokes it.
   await window.MyfntLocal.mirrorAll({enqueue:false,reason:'finance-recovery'});
   window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   return true;
 }
 // Save a new/edited booking and its canonical customer in one recoverable
 // operation. An initial receipt and its audit record join the SAME journal.
 async function commitBookingCustomer(booking,customer,receipt=null,options={}){
   requireCleanJournal();
   if(!window.MyfntCustomers?.ready?.())throw Error('دليل العملاء غير جاهز؛ أعد فتح التطبيق.');
   if(!customer?.id||!window.MyfntSequences?.valid?.(customer.customerNo)||!booking?.id||booking.customerId!==customer.id)
     throw Error('معرّف العميل أو ارتباط الحجز غير صحيح');
   const old=state.bookings.find(b=>b.id===booking.id);
   if(receipt && (old||receipt.bookingId!==booking.id||allPayments().some(r=>r.id===receipt.id)
       ||Number(receipt.amount)!==Number(booking.paid)||Number(booking.paid)<=0))throw Error('عربون الحجز أو رقم السند غير متطابق');
   if(old&&old.customerId!==booking.customerId&&allPayments().some(r=>r.bookingId===booking.id))
     throw Error('لا يمكن تغيير ملف عميل حجز لديه سندات مالية؛ يلزم إبقاء ارتباط السندات سليمًا.');
   const knownCustomer=window.MyfntCustomers.byId(customer.id);
   const unchangedContact=Boolean(knownCustomer&&window.MyfntCustomers.nameKey(knownCustomer.name)===window.MyfntCustomers.nameKey(customer.name)
     &&window.MyfntCustomers.phoneKey(knownCustomer.phone)===window.MyfntCustomers.phoneKey(customer.phone));
   if(!unchangedContact&&window.MyfntCustomers?.conflicts(customer.name,customer.phone,customer.id)?.length&&!options.allowCustomerDuplicate)
     throw Error('يوجد عميل آخر بنفس الاسم والهاتف؛ أكّد إنشاء ملف مستقل من نافذة الحجز');
   // RC90: لا ننسخ كل الدليل المالي عند حفظ حجز واحد. نحتفظ بمراجع القوائم
   // وبصمة الصفّين الممكن تعديلهما، ثم نعيدهما فقط إذا أُجهض الحفظ الذري.
   const bookingRefs=state.bookings.slice(),customerRefs=state.customers.slice(),receiptRefs=state.receipts.slice();
   const cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey();
   const oldBookingSnapshot=old?clone(old):null,oldCustomerSnapshot=knownCustomer?clone(knownCustomer):null;
   const priorAuditLength=audit.length;
   const entry=receipt?recordAudit('create',receipt.id,booking.id,null,receipt,'عربون أولي أثناء إنشاء الحجز'):null;
   try{
     const owner=window.OzanScope?.owner?.();if(owner){Object.assign(booking,owner);if(receipt)Object.assign(receipt,owner);}
     const ci=state.customers.findIndex(c=>c.id===customer.id);if(ci<0)state.customers.push(customer);else state.customers[ci]=customer;
     // Do not rewrite historical contact snapshots of OTHER bookings when
     // a customer changes their name or phone in this booking. Only the current
     // booking's snapshot is updated through its explicit form submission.
     const bi=state.bookings.findIndex(b=>b.id===booking.id);if(bi<0)state.bookings.push(booking);else Object.assign(state.bookings[bi],booking);
     if(receipt){state.receipts.push(receipt);audit.push(entry);}
     await window.MyfntLocal.commitBookingAggregate(booking.id,{paymentLegacyId:receipt?.id||null,paymentOperation:'create',paymentReason:entry?.reason||'',isNew:!old,auditEvent:options.auditEvent||null,creationDetails:options.creationDetails??null});
   }catch(err){
     restoreRow(old,oldBookingSnapshot);restoreRow(knownCustomer,oldCustomerSnapshot);
     state.bookings=bookingRefs;state.customers=customerRefs;state.receipts=receiptRefs;
     audit.length=priorAuditLength;throw err;
   }
   if(window.MyfntBookingCacheRevisions){
     const sharedContactChanged=Boolean(oldCustomerSnapshot&&(String(oldCustomerSnapshot.name||'')!==String(customer.name||'')||String(oldCustomerSnapshot.phone||'')!==String(customer.phone||'')));
     window.MyfntChangeSet.invalidateBooking(oldBookingSnapshot,booking,{owner:cacheOwner,unknown:sharedContactChanged});
   }else window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   return {customer,receipt,entry};
 }
 function nextReceiptNumber(){return window.MyfntSequences?.nextReceipt?.()||String(Math.max(0,...allPayments().map(r=>Number(r.receiptNo)||0))+1);}
 function nextMovementNumber(){return window.MyfntSequences?.nextMovement?.()||String(Math.max(0,...allPayments().map(r=>Number(r.movementNo)||0))+1);}

 async function postPayment(b,amount,date,note,meta={}){
   const kind=meta.direction??'in',method=meta.method||'cash',tag=String(meta.tag||'').trim();
   if(!tag)throw Error('يجب اختيار وسم الحركة المالية قبل الحفظ؛ افتح السند وحدد الوسم المناسب.');
   const category=security()?.requireKnown({tag,tagCode:meta.tagCode||''})||'booking';
   if(['refund','forfeit'].includes(category))throw Error('تسويات التأمين تُنفذ من نافذة تسوية التأمين فقط.');
   if(category!=='booking'&&kind!=='in')throw Error('وسما التأمين والغرامة مخصصان للقبض فقط.');
   if(category==='fine'&&String(note||'').trim().length<6)throw Error('عند تسجيل غرامة يلزم كتابة السبب في البيان (6 أحرف على الأقل).');
   if(!allowed('payments.write')||!canWrite('payments.write'))throw Error('ليس لديك صلاحية لإنشاء حركة مالية');
   if(!Number.isSafeInteger(amount)||amount<=0||!['in','out'].includes(kind)||!['cash','voucher'].includes(method))throw Error('قيمة أو نوع الحركة أو طريقة الدفع غير صحيحة');
   if(!validIsoDate(date))throw Error('تاريخ الدفعة غير صحيح');
   if(kind==='in'&&category==='booking'&&remainingFor(b)<=0)throw Error('المتبقي صفر: لا يمكن قبض دفعة حجز إضافية. اختر تأمينًا أو غرامة فقط إذا كانت حركة مستقلة حقيقية.');
   if(kind==='in'&&(b.status==='cancelled'||(category==='booking'&&!allowReceiptOverRemaining()&&amount>remainingFor(b))))throw Error('قيمة الدفعة خارج الحدود أو الحجز ملغى');
   if(kind==='out'&&amount>Number(b.paid||0))throw Error('الصرف يتجاوز الرصيد المقبوض المرتبط بهذا الحجز');
   if(pendingReceiptOperations.has(b.id))throw Error('تجري معالجة سند أو تسوية لهذا الحجز؛ انتظر اكتمال العملية.');
   pendingReceiptOperations.add(b.id);
   try{
   if(typeof window.MyfntCashboxControls?.assertDayOpen!=='function')throw Error('محرك حماية إغلاق الصندوق غير جاهز؛ أعد فتح التطبيق');
   await window.MyfntCashboxControls.assertDayOpen({date,currency:b.currency,method});
   const receiptId=uid('r');
   const receiptNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('receipt'):nextReceiptNumber(),movementNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('movement'):nextMovementNumber();
   const r={id:receiptId,receiptNo,movementNo,bookingId:b.id,customerId:b.customerId,direction:kind,amount,date,note:String(note||'').slice(0,160),
    method,reference:String(meta.reference||'').trim().slice(0,190),tag:tag.slice(0,90),tagCode:security().tagCodes[category],
    createdAt:Date.now(),createdBy:user().name,createdById:user().id,status:'active',source:'receipt'};
   const delta=bookingDelta(r),completedDeposit=Boolean(category==='booking'&&kind==='in'&&b.depositPending&&b.paid+amount>=Number(b.depositRequired||0));
   await commitPayment(b,()=>{
    // Revalidate inside the per-booking commit lock. An earlier concurrent
    // operation may have changed the balance during day/sequence awaits.
    if(kind==='in'&&category==='booking'&&(remainingFor(b)<=0||(!allowReceiptOverRemaining()&&amount>remainingFor(b))))
      throw Error('تغيّر المتبقي من الحجز قبل الحفظ؛ راجع آخر السندات وأعد إدخال المبلغ.');
    if(kind==='out'&&amount>Number(b.paid||0))
      throw Error('تغيّر رصيد الحجز قبل الصرف؛ المبلغ يتجاوز المدفوع حاليًا.');
    if(b.status==='cancelled')throw Error('الحجز ملغى؛ لا يمكن تسجيل سند جديد.');
    state.receipts.push(r);b.paid=Number(b.paid)+delta;
    if(completedDeposit){b.status='confirmed';b.depositPending=false;b.temporaryExpiresAt=0;}
    return {oldRecord:null,newRecord:clone(r)};},'create',`${kind==='out'?'سند صرف':'سند قبض'} للحجز #${b.bookingNo}`);
   try{
     recordBookingHistory(b.id,'payment',(kind==='out'?'صرف':'قبض')+' بقيمة '+numberText(amount)+' '+currencyLabel(b),{amount,date,receiptId:r.id,direction:kind});
     // سجل التأكيد التلقائي يُحفظ ذريًا من commitPayment ولا ننشئ سجلًا ثانيًا هنا.
   }catch(e){console.warn('[finance booking history]',e);}
   return {receipt:r,completedDeposit};
   }finally{pendingReceiptOperations.delete(b.id);}
 }
 // RC85 — إلغاء حجز مع رد كامل في معاملة واحدة، وليس صرفًا يتبعه إلغاء منفصل.
 // يتم إنشاء سند الصرف وسجل الدفع وسجل الحجز وإعادة حساب الرصيد ضمن saveBatch واحدة.
 async function cancelBookingWithRefund(booking,auditEvent){
  if(!booking||!state.bookings.includes(booking)||!['pending','confirmed'].includes(booking.status))
   throw Error('الحجز تغيّر أو لم يعد قابلًا للإلغاء؛ أعد فتح المعاينة.');
  if(!auditEvent?.id||auditEvent.kind!=='cancel')throw Error('سجل إلغاء الحجز غير مكتمل.');
  if(!allowed('payments.write')||!canWrite('payments.write')||!allowed('bookings.write')||!canWrite('bookings.write'))
   throw Error('الصرف مع الإلغاء يتطلب صلاحية الحجوزات والسندات.');
  requireCleanJournal();
  await window.MyfntLocal.canonicalFinancialCustomer(booking.id);
  const amount=Number(booking.paid);
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('الرصيد المراد رده غير صالح أو يساوي صفرًا.');
  if(pendingReceiptOperations.has(booking.id)||financialBookingWrites.has(booking.id))
   throw Error('هناك عملية مالية أخرى للحجز؛ لا يمكن إجراء صرف متزامن.');
  pendingReceiptOperations.add(booking.id);financialBookingWrites.add(booking.id);
  try{
   security()?.check(allPayments(),booking.id);
   if(sumActivePayments(booking.id)!==amount)
    throw Error('مدفوع الحجز لا يطابق السندات المحملة. أوقفنا الصرف لتجنب رد مبلغ خاطئ.');
   const date=isoDate(new Date());
   if(typeof window.MyfntCashboxControls?.assertDayOpen!=='function')throw Error('محرك الصندوق غير جاهز للتحقق من يوم الصرف.');
   await window.MyfntCashboxControls.assertDayOpen({date,currency:booking.currency,method:'cash'});
   const receiptNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('receipt'):nextReceiptNumber();
   const movementNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('movement'):nextMovementNumber();
   const actor=user(),stamp=Date.now(),receipt={id:uid('r'),receiptNo,movementNo,bookingId:booking.id,customerId:booking.customerId,
    direction:'out',amount,date,note:'رد كامل لمدفوع الحجز عند الإلغاء',method:'cash',reference:'',
    tag:'إلغاء حجز',tagCode:security().tagCodes.booking,createdAt:stamp,createdBy:actor.name,createdById:actor.id,
    status:'active',source:'booking-cancellation'};
   // نحفظ نسخة RAM قبل التعديل؛ عند إجهاض معاملة IndexedDB لا يُترك تغيير وهمي في الواجهة.
   const cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey(),previousBooking=clone(booking),previousReceipts=state.receipts.slice(),previousAuditLength=audit.length;
   const financeEntry=recordAudit('create',receipt.id,booking.id,null,receipt,'رد المدفوع وإلغاء الحجز في عملية ذرية');
   try{
    state.receipts.push(receipt);audit.push(financeEntry);
    booking.paid=0;booking.status='cancelled';booking.depositPending=false;booking.temporaryExpiresAt=0;
    booking.cancellationSettlement='refund';booking.updatedAt=stamp;
    // لا توجد أي كتابة قبل هذه النقطة؛ المستودع يكتب جميع الصفوف في معاملة واحدة.
    await window.MyfntLocal.updateBookingStatus(booking.id,'cancelled',{
     expectedStatus:previousBooking.status,auditEvent,refundReceiptLegacyId:receipt.id});
   }catch(error){
    for(const key of Object.keys(booking))if(!Object.hasOwn(previousBooking,key))delete booking[key];
    Object.assign(booking,previousBooking);state.receipts=previousReceipts;audit.length=previousAuditLength;
    throw error;
   }
   if(window.MyfntBookingCacheRevisions)window.MyfntBookingCacheRevisions.invalidate({dates:[previousBooking.date,booking.date],owner:cacheOwner});
   else window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   try{document.dispatchEvent(new CustomEvent('myfnt:finance-changed',{detail:{bookingId:booking.id,paymentId:receipt.id,action:'create',userId:actor.id,userName:actor.name}}));}catch(e){console.warn('[cancellation finance event]',e);}
   refreshMainWhenIdle();
   return {receipt,entry:financeEntry};
  }finally{pendingReceiptOperations.delete(booking.id);financialBookingWrites.delete(booking.id);}
 }
 async function settleSecurityDeposit(booking,kind,amount,reason,refundMethod='cash'){
   const policy=security();if(!policy)throw Error('محرك سياسة التأمين غير جاهز');
   if(!allowed('payments.write')||!canWrite('payments.write'))throw Error('ليست لديك صلاحية لتسوية التأمين.');
   if(!booking||!state.bookings.includes(booking))throw Error('الحجز غير متاح؛ أعد فتحه.');
   // Never initiate high-risk security settlements while offline: another device may
   // have already settled the same hold and the local IndexedDB snapshot is stale.
   if(!navigator.onLine)throw Error('تسوية التأمين تتطلب اتصالاً بالخادم؛ لا يمكن اعتماد صرف التأمين أثناء عدم الاتصال.');
   const label=kind==='refund'?policy.tags.refund:kind==='forfeit'?policy.tags.forfeit:null;
   if(!label)throw Error('نوع تسوية التأمين غير معروف.');
   if(kind==='refund'&&!['cash','voucher'].includes(refundMethod))throw Error('طريقة رد التأمين غير صحيحة.');
   if(!policy.validAmount(amount)||String(reason||'').trim().length<6)throw Error('أدخل مبلغًا صحيحًا وسببًا لا يقل عن 6 أحرف.');
   if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.ensureBooking)await window.MyfntQuery.ensureBooking(booking.id);
   const current=policy.check(allPayments(),booking.id);
   if(amount>current.outstanding)throw Error('المبلغ أكبر من التأمين غير المسوى. أعد فتح تفاصيل التأمين.');
   if(pendingReceiptOperations.has(booking.id))throw Error('تجري معالجة سند أو تسوية لهذا الحجز؛ انتظر اكتمال العملية.');
   pendingReceiptOperations.add(booking.id);
   try{
   const date=isoDate(new Date());
   if(typeof window.MyfntCashboxControls?.assertDayOpen!=='function')throw Error('محرك حماية إغلاق الصندوق غير جاهز؛ أعد فتح التطبيق');
   await window.MyfntCashboxControls.assertDayOpen({date,currency:booking.currency,method:kind==='refund'?refundMethod:'voucher'});
   const id=uid('r');
   const receiptNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('receipt'):nextReceiptNumber();
   const movementNo=window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('movement'):nextMovementNumber();
   const r={id,receiptNo,movementNo,bookingId:booking.id,customerId:booking.customerId,direction:kind==='refund'?'out':'in',amount,date,
     note:String(reason).trim().slice(0,160),method:kind==='refund'?refundMethod:'voucher',reference:'',tag:label,tagCode:policy.tagCodes[kind],createdAt:Date.now(),createdBy:user().name,createdById:user().id,status:'active',source:'security-settlement'};
   await commitPayment(booking,()=>{
    // Never use the outstanding amount read before async sequence allocation.
    const latest=policy.check(allPayments(),booking.id);
    if(amount>latest.outstanding)throw Error('تغيّر التأمين غير المسوى أثناء الحفظ؛ افتح التسوية مجددًا للمراجعة.');
    state.receipts.push(r);return {oldRecord:null,newRecord:clone(r)};},'create',label+' · '+String(reason).trim());
   try{recordBookingHistory(booking.id,'payment',label+' بقيمة '+numberText(amount)+' '+currencyLabel(booking),{amount,date,receiptId:r.id,direction:r.direction});}catch(e){console.warn('[deposit history]',e);}
   return r;
   }finally{pendingReceiptOperations.delete(booking.id);}
 }
 async function openSecuritySettlement(bookingId){
   try{if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.ensureBooking)await window.MyfntQuery.ensureBooking(bookingId);
   const b=state.bookings.find(x=>String(x.id)===String(bookingId)),policy=security();if(!b||!policy)return;
   const total=policy.check(allPayments(),b.id);if(total.outstanding<=0)return showToast('لا يوجد تأمين معلّق لهذا الحجز.');
   const form=q('myfntSecuritySettlementForm');if(!form)return;
   form.reset();q('myfntRefundMethodField').hidden=false;form.elements.bookingId.value=b.id;form.elements.amount.max=String(total.outstanding);form.elements.amount.value=String(total.outstanding);
   q('myfntSecuritySettlementContext').textContent=`${b.name} · الحجز #${b.bookingNo} · التأمين المتاح: ${textMoney(total.outstanding,b.currency)}`;
   // RC37: اقتراحات النصوص للسبب فقط، لا تغير نوع التسوية ولا قيمة التأمين.
   const host=q('myfntSettlementReasonChips');
   if(host){
     const presets=form.elements.kind.value==='forfeit'
       ? ['خصم مقابل أضرار موثقة','تسوية مستحقات متفق عليها','تعويض وفق شروط العقد','اعتماد جزء من التأمين مقابل خسائر']
       : ['إرجاع التأمين بعد انتهاء المناسبة','رد التأمين بعد فحص الموقع','رد المتبقي بعد التسوية','إرجاع التأمين حسب الاتفاق'];
     host.replaceChildren();
     for(const phrase of presets){const chip=document.createElement('button');chip.type='button';chip.className='mf-settlement-chip';chip.textContent=phrase;chip.dataset.reason=phrase;host.appendChild(chip);}
   }
   openWindow('myfntSecuritySettlementWindow');
   }catch(error){showToast(error.message||'تعذر تحميل كل سندات التأمين','warning');}
 }
 let settling=false;
 async function submitSecuritySettlement(event){event.preventDefault();if(settling)return;
   const form=event.currentTarget,b=state.bookings.find(x=>String(x.id)===String(form.elements.bookingId.value));
   if(!b)return showToast('الحجز غير متاح؛ أعد فتح التسوية','warning');
   settling=true;const btn=form.querySelector('[type="submit"]');if(btn)btn.disabled=true;
   try{const r=await settleSecurityDeposit(b,form.elements.kind.value,Number(form.elements.amount.value),form.elements.reason.value,form.elements.refundMethod.value);
     closeWindow('myfntSecuritySettlementWindow');showToast('تم حفظ طلب تسوية التأمين محليًا؛ لا يُعد صرفًا معتمدًا حتى يؤكده الخادم.');
   }catch(error){showToast(error.message||'تعذر تسوية التأمين','warning');}
   finally{settling=false;if(btn)btn.disabled=false;}
 }
 function activeReceipts(bookingId){return paymentRepository()?.activeByBooking?.(bookingId)||allPayments().filter(r=>r.bookingId===bookingId&&r.status!=='voided');}
 function repairAudit(){return 0;} // Step 21B fresh-start: no historical localStorage audit repair
 function registerOpeningPayments(){return 0;} // Step 21B fresh-start: no legacy opening-balance migration
 function paymentTotals(){const by=new Map(),bi=bookingIndex();for(const r of allPayments()){if(r.status==='voided')continue;const b=bi.get(r.bookingId);const c=r.currency||b?.currency||state.settings?.preferences?.currency||'YER';by.set(c,(by.get(c)||0)+cashDelta(r));}return by;}
 function moneyLines(map){return [...map].map(([c,v])=>`<div><strong>${textMoney(v,c)}</strong><small>${esc(c)}</small></div>`).join('')||'<p>لا توجد مبالغ</p>';}
 function bookingIndex(){return new Map(state.bookings.map(b=>[b.id,b]));}
 function statMoney(map){return [...map].map(([currency,amount])=>`<div class="myfnt-money-row"><strong>${textMoney(amount,currency)}</strong><small>${esc(currency)}</small></div>`).join('')||'<small>لا توجد حركات بعد</small>';}
 function metric(title,iconName,value,desc='',tone='primary'){
   return `<section class="mf-metric mf-metric--${tone}"><div class="mf-metric-top"><span class="mf-metric-icon">${icon(iconName)}</span><span>${esc(title)}</span></div><div class="mf-metric-value">${value}</div>${desc?`<small>${esc(desc)}</small>`:''}</section>`;
 }
 // Cashbox statement is derived from the canonical payment repository; never stores an independent balance.
 function cashboxStatementRows(){
   const books=bookingIndex(),balances=new Map();
   return allPayments().map(r=>({r,booking:books.get(r.bookingId)}))
     .sort((a,b)=>String(a.r.date||'').localeCompare(String(b.r.date||''))||Number(a.r.createdAt||0)-Number(b.r.createdAt||0)||String(a.r.id).localeCompare(String(b.r.id)))
     .map(({r,booking})=>{
       const currency=r.currency||booking?.currency||state.settings?.preferences?.currency||'YER';
       const voided=r.status==='voided',delta=voided?0:cashDelta(r);
       // A voided movement is displayed but has no effect on the current ledger balance.
       const balance=(balances.get(currency)||0)+delta;
       if(!Number.isSafeInteger(balance)||!Number.isSafeInteger(delta))throw Error('تعذر إعداد كشف الصندوق: قيمة مالية خارج النطاق الصحيح.');
       balances.set(currency,balance);
       return {date:String(r.date||'').slice(0,10),number:r.movementNo||r.receiptNo||r.id,customer:booking?.name||r.customerName||'',booking:booking?.bookingNo||'',tag:r.tag||'',method:r.method||'',reference:r.reference||'',note:r.note||'',currency,received:delta>0?delta:0,spent:delta<0?-delta:0,balance,status:voided?'ملغاة':'فعالة'};
     });
 }
 // Read-only movement balance: reconstruct from committed payment rows and the
 // recorded opening balance. Never invent an actual counted cash balance.
 async function movementBalances(id){
   const control=window.MyfntCashboxControls;
   if(!control?.read)throw Error('محرك جرد الصندوق غير جاهز');
   const {payments,events}=await control.read();
   // RC152-E: one target, no full-ledger Map; retain the old last-match rule.
   const targetId=String(id);let target;
   for(let i=payments.length-1;i>=0;i--){const r=payments[i];if(String(r.legacy_id||r.id)===targetId){target=r;break;}}
   if(!target)throw Error('لم يُعثر على السند في السجلات المحفوظة');
   const currency=target.currency||'YER';
   const opening=events.filter(e=>e.kind==='opening'&&e.currency===currency&&e.effective_date<=String(target.posted_at||'').slice(0,10)).sort((a,b)=>String(b.effective_date).localeCompare(String(a.effective_date)))[0];
   const start=opening?.effective_date||'0000-01-01';
   const ordered=payments.filter(r=>r.currency===currency&&String(r.posted_at||'').slice(0,10)>=start).sort((a,b)=>String(a.posted_at||'').localeCompare(String(b.posted_at||''))||(window.MyfntLocal?.compareMovementReferences?.(a.movement_no,b.movement_no)??(Number(a.movement_no)-Number(b.movement_no)||0))||String(a.id).localeCompare(String(b.id)));
   const policy=window.MyfntSecurityDepositPolicy;
   let cash=Number(opening?.amount_minor||0),ledger=Number(opening?.amount_minor||0),found=null;
   for(const r of ordered){
     const active=!['reversed','voided'].includes(r.status);
     const change=active?policy.cashDeltaMinor(r):0;
     if(!Number.isSafeInteger(change))throw Error('قيمة مالية غير صالحة في سجل الصندوق');
     ledger+=change;
     if(r.payment_method==='cash')cash+=change;
     if(!Number.isSafeInteger(ledger)||!Number.isSafeInteger(cash))throw Error('رصيد الصندوق خارج نطاق الدقة المسموحة');
     if(r.id===target.id)found={ledger,cash,change,opening:opening||null};
   }
   if(!found)throw Error('تعذر تحديد موضع الحركة في كشف الصندوق');
   const latestCount=events.filter(e=>e.kind==='count'&&e.currency===currency&&e.effective_date<=String(target.posted_at||'').slice(0,10)).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')))[0];
   const savedLedger=Number(target.balance_after_minor),savedCash=Number(target.cash_after_minor);
   const hasSnapshot=Number.isSafeInteger(target.balance_after_minor)&&Number.isSafeInteger(target.cash_after_minor);
   return {...found,currency,latestCount,hasSnapshot,savedLedger:hasSnapshot?savedLedger:null,savedCash:hasSnapshot?savedCash:null,
     snapshotMismatch:hasSnapshot&&(savedLedger!==found.ledger||savedCash!==found.cash)};
 }
 let movementPreviewSerial=0;
 async function previewMovement(id){
   const previewSerial=++movementPreviewSerial;
   const previewOpenedAt=performance.now();
   const original=paymentById(id);
   let r=original;
   if(!r&&window.MyfntQuery?.ensurePayment)r=await window.MyfntQuery.ensurePayment(id);
   if(!r){showToast('الحركة غير موجودة في بيانات الشركة المحلية؛ راجع مزامنة السند أو الإشعار القديم','warning');return false;}
   const b=state.bookings.find(x=>x.id===r.bookingId)||window.MyfntRepositories?.bookings?.get?.(r.bookingId);
   // RC111: لا نحجب فتح النافذة بقراءة جميع حركات IndexedDB وحساب الرصيد.
   const balance=null,issue='جاري حساب الرصيد الدفتري من البيانات المحفوظة...';
   const company=window.MyfntRepositories?.settings?.get?.('company')||window.state?.settings?.company||{};
   const companyName=String(company.name||'مايفنت').trim()||'مايفنت';
   const companyDesc=String(company.description||'').trim();
   const companyAddress=String(company.addresses||'').trim();
   const companyPhones=[company.phone,company.phone2].map(v=>String(v||'').trim()).filter(Boolean);
   const companyLogo=''; // Resolve after rendering; media may be slow on some devices.
   const currencyCode=r.currency||b?.currency||window.state?.settings?.preferences?.currency||'YER';
   const customer=window.MyfntRepositories?.customers?.get?.(b?.customerId)||{};
   const customerName=b?.name||r.customerName||customer.name||'حركة مستقلة';
   const customerPhone=b?.phone||r.customerPhone||customer.phone||'—';
   const createdAtText=r.createdAt||r.created_at?new Date(r.createdAt||r.created_at).toLocaleString('ar-YE-u-nu-latn'):'—';
   const editedAtText=r.editedAt?new Date(r.editedAt).toLocaleString('ar-YE-u-nu-latn'):'لا يوجد تعديل موثق';
   const voidedAtText=r.voidedAt?new Date(r.voidedAt).toLocaleString('ar-YE-u-nu-latn'):'—';
   const operator=(()=>{try{const current=window.OzanScope?.read?.();return String(current?.deviceName||'').trim();}catch{return '';}})()||'—';
   const typeLabel=direction(r)==='out'?'عليه · صرف':'له · قبض';
   const methodLabel=r.method==='voucher'?'سند':'نقدًا';
   const categoryLabel=window.MyfntMovementCategories?.label?.(r)||'حركة مالية';
   const amountLabel=textMoney(r.amount,currencyCode);
   const movementState=r.status==='voided'?'ملغاة محاسبيًا':'فعالة';
   const detailRows=[
     ['رقم السند',r.receiptNo||r.receipt_no||'—'],['رقم الحركة',r.movementNo||r.movement_no||r.id],
     ['هاتف العميل',customerPhone],
     ['رقم الحجز',b?.bookingNo||r.bookingNo||'—'],['تاريخ الحركة',r.date||r.posted_at||'—'],
     ['نوع الحركة',typeLabel],['طريقة الدفع',methodLabel],
     ['التصنيف',categoryLabel],['الوسم',r.tag||'غير محدد'],
     ['العملة',CURRENCIES[currencyCode]||currencyCode],['الرقم المرجعي',r.reference||'—'],
     ['أُعد بواسطة',operator],
     ['حالة الحركة',movementState],['وقت الإضافة',createdAtText],
     ...(r.editedAt?[['آخر تعديل',editedAtText]]:[]),...(r.voidedAt?[['وقت الإلغاء',voidedAtText]]:[])
   ];
   const pairRows=[];for(let i=0;i<detailRows.length;i+=2)pairRows.push([detailRows[i],detailRows[i+1]||null]);
   const termsRaw=[company.terms,company.receiptNotes].map(v=>String(v||'').trim()).filter(Boolean).join('\n');
   const terms=[...new Set(termsRaw.split(/\r?\n|[•●▪]+/).map(v=>v.replace(/^\s*[-–—*\d\.)\(]+\s*/,'').trim()).filter(Boolean))];
   const logoHtml=`<div class="mf-movement-brand-fallback" data-mf-preview-logo aria-hidden="true">${esc(companyName.slice(0,1))}</div>`;
   const pairRowsHtml=pairRows.map(([a,b])=>`<div class="mf-pair-row"><div class="mf-pair-card"><small>${esc(a[0])}</small><strong ${a[0]==='وقت الإضافة'?'data-mf-created-at':''}>${esc(a[1]||'—')}</strong></div>${b?`<div class="mf-pair-card"><small>${esc(b[0])}</small><strong ${b[0]==='وقت الإضافة'?'data-mf-created-at':''}>${esc(b[1]||'—')}</strong></div>`:'<div class="mf-pair-card is-empty" aria-hidden="true"></div>'}</div>`).join('');
   const termsHtml=terms.length?`<section class="mf-movement-sheet-section"><div class="mf-sheet-section-title"><span>${icon('file-signature')} شروط السند</span><small>من إعدادات الشركة</small></div><div class="mf-movement-terms-box"><ol class="mf-sheet-terms">${terms.map(item=>`<li>${esc(item)}</li>`).join('')}</ol></div></section>`:'';
   const noteHtml=r.note?`<section class="mf-movement-sheet-section"><div class="mf-sheet-section-title"><span>${icon('note-sticky')} البيان</span><small>يظهر في السند</small></div><div class="mf-movement-note-box"><p>${esc(r.note)}</p></div></section>`:'';
   const brandMeta=[companyDesc,companyPhones.join(' · '),companyAddress].filter(Boolean).join(' · ');
   const canChange=r.status!=='voided'&&allowed('payments.write')&&Boolean(b);
   const actions=`<div class="mf-movement-preview-actions" role="group" aria-label="إجراءات الحركة">
     ${canChange?`<button type="button" class="mf-preview-action mf-preview-action--edit" data-mf-preview-edit="${esc(r.id)}">${icon('pen')} تعديل</button><button type="button" class="mf-preview-action mf-preview-action--void" data-mf-preview-void="${esc(r.id)}">${icon('ban')} إلغاء محاسبي</button>`:''}
     <button type="button" class="mf-preview-action mf-preview-action--image" data-mf-preview-image="${esc(r.id)}">${icon('image')} صورة</button>
     ${hasRealPaymentHistory(r)?`<button type="button" class="mf-preview-action" data-mf-preview-audit="${esc(r.id)}">${icon('clock-rotate-left')} سجل التعديلات</button>`:''}
     <button type="button" class="mf-preview-action mf-preview-action--back" data-mf-preview-back>${icon('arrow-right')} رجوع</button>
   </div>`;
   const renderBalanceHtml=(balance,issue)=>balance?`<section class="mf-movement-internal"><div class="mf-sheet-section-title"><span>${icon('scale-balanced')} معلومات داخلية لا تُطبع</span><small>للمراجعة فقط</small></div>${balance.snapshotMismatch?'<p class="myfnt-warning" role="alert">الرصيد المحفوظ لا يطابق الرصيد المعاد حسابه؛ يلزم فحص سجل الصندوق قبل الاعتماد.</p>':''}<div class="mf-movement-balance-grid"><div><small>الرصيد الدفتري بعد الحركة</small><b>${esc(numberText(balance.ledger/100))} ${esc(CURRENCIES[balance.currency]||balance.currency)}</b></div><div><small>رصيد النقد المحسوب بعد الحركة</small><b>${esc(numberText(balance.cash/100))} ${esc(CURRENCIES[balance.currency]||balance.currency)}</b></div></div><p class="mf-movement-balance-disclaimer">${balance.latestCount?`آخر جرد موثق قبل الحركة: ${esc(balance.latestCount.effective_date)} · ${esc(numberText(Number(balance.latestCount.amount_minor||0)/100))} ${esc(CURRENCIES[balance.currency]||balance.currency)}. `:'لا يوجد جرد نقدي معتمد سابق لهذه الحركة. '}الأرصدة معلومات داخلية لا تُطبع في السند.</p></section>`:`<p class="${issue.startsWith('جاري')?'mf-movement-balance-pending':'myfnt-warning'}" role="${issue.startsWith('جاري')?'status':'alert'}">${esc(issue||'تعذر التحقق من الرصيد')}${issue.startsWith('جاري')?'':'. لا يُعرض رصيد غير موثوق.'}</p>`;
   const balanceHtml=`<div data-mf-preview-balance>${renderBalanceHtml(balance,issue)}</div>`;
   const content=`<article class="mf-movement-preview-sheet ${r.status==='voided'?'is-voided':''}">
     <header class="mf-movement-sheet-head">
       <div class="mf-movement-brand">${logoHtml}<div class="mf-movement-brand-info"><strong>${esc(companyName)}</strong>${brandMeta?`<span>${esc(brandMeta)}</span>`:''}${companyPhones.length?`<small>${esc(companyPhones.join(' · '))}</small>`:''}</div></div>
       <div class="mf-movement-sheet-title"><small>سند حركة مالية</small><h3>${esc(typeLabel)}</h3><small>${esc(categoryLabel)}</small></div>
       <div class="mf-movement-sheet-badge">${icon('receipt')} ${esc(r.receiptNo||r.receipt_no||'بدون رقم')}</div>
     </header>
     <section class="mf-movement-amount-band">
       <div class="mf-movement-amount-card"><small>قيمة الحركة</small><strong>${esc(amountLabel)}</strong><span>${esc(methodLabel)} · ${esc(CURRENCIES[currencyCode]||currencyCode)}${r.tag?` · ${esc(r.tag)}`:''}</span></div>
       <div class="mf-movement-meta-card"><small>ملخص سريع</small><div class="mf-movement-meta-grid"><div><b>${esc(b?.bookingNo||r.bookingNo||'—')}</b><span>رقم الحجز</span></div><div><b>${esc(r.date||r.posted_at||'—')}</b><span>تاريخ الحركة</span></div><div><b>${esc(customerName)}</b><span>اسم العميل</span></div><div><b>${esc(movementState)}</b><span>الحالة</span></div></div></div>
     </section>
     <section class="mf-movement-sheet-section"><div class="mf-sheet-section-title"><span>${icon('table-list')} تفاصيل السند</span><small>بيانات الحركة</small></div><div class="mf-pair-rows">${pairRowsHtml}</div></section>
     ${noteHtml}
     ${termsHtml}
     <div class="mf-movement-footer-note">${esc(company.receiptNotes||'هذا السند صادر من مايفنت محليًا ويُحفظ معه سجل التعديلات عند التعديل أو الإلغاء المحاسبي.')}</div>
   </article><div class="mf-movement-sync-state" data-myfnt-payment-id="${esc(r.id)}"><span data-mf-payment-sync-slot></span></div>${balanceHtml}${actions}`;
   const body=q('myfntMovementPreviewBody');if(!body)return false;
   body.innerHTML=content;
   Promise.resolve().then(async()=>{try{const t=await window.MyfntQuery?.paymentCreationTime?.(id);if(t&&previewSerial===movementPreviewSerial){const el=body.querySelector('[data-mf-created-at]');if(el)el.textContent=new Date(t).toLocaleString('ar-YE-u-nu-latn');}}catch{}});
   openWindow('myfntMovementPreviewWindow');
   const initialMs=Math.round(performance.now()-previewOpenedAt);
   if(initialMs>300)window.MyfntUnifiedDiagnostics?.record?.('cashbox-preview','تأخر الرسم الأولي لمعاينة الحركة',{ms:initialMs});
   // حساب الرصيد/تحميل الشعار بعد ظهور النافذة، كل واحد بصورة مستقلة.
   // رقم التسلسل يمنع نتيجة حركة قديمة من تغيير معاينة حركة أحدث.
   Promise.resolve().then(async()=>{
     try{
       const result=await movementBalances(id);
       if(previewSerial!==movementPreviewSerial||!body.isConnected)return;
       const slot=body.querySelector('[data-mf-preview-balance]');
       if(slot)slot.innerHTML=renderBalanceHtml(result,'');
     }catch(error){
       if(previewSerial!==movementPreviewSerial||!body.isConnected)return;
       const slot=body.querySelector('[data-mf-preview-balance]');
       if(slot)slot.innerHTML=renderBalanceHtml(null,error?.message||'تعذر حساب رصيد الحركة من البيانات الدائمة');
     }
   });
   Promise.resolve().then(async()=>{
     try{
       const url=await window.MyfntMedia?.companyLogoUrl?.(company);
       if(!url||previewSerial!==movementPreviewSerial||!body.isConnected)return;
       const target=body.querySelector('[data-mf-preview-logo]');
       if(!target)return;
       const img=document.createElement('img');img.className='mf-movement-brand-logo';img.setAttribute('data-mf-preview-logo','');img.alt='شعار '+companyName;img.src=url;
       target.replaceWith(img);
     }catch(error){console.warn('[movement preview] logo unavailable',error?.name||'media');}
   });
   return true;
 }
 let cashboxExportLastAt=0;
 function exportCashboxStatement(){
   if(Date.now()-cashboxExportLastAt<1800)return;
   try{
     const rows=cashboxStatementRows();
     if(!rows.length)return showToast('لا توجد سندات لتصدير كشف الصندوق.','warning');
     const headers=['التاريخ','رقم الحركة','العميل','رقم الحجز','الوسم','طريقة الدفع','المرجع','البيان','العملة','المقبوض','المنصرف','الرصيد التراكمي','الحالة'];
     const safeCell=v=>{let value=String(v??'');if(/^[\s]*[=+@\-\t\r]/.test(value)&&!/^-[0-9]+(?:\.[0-9]+)?$/.test(value))value="'"+value;return '"'+value.replace(/"/g,'""')+'"';};
     const csv='\uFEFF'+[headers,...rows.map(r=>[r.date,r.number,r.customer,r.booking,r.tag,r.method,r.reference,r.note,r.currency,r.received,r.spent,r.balance,r.status])].map(row=>row.map(safeCell).join(',')).join('\r\n');
     const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
     const a=document.createElement('a');a.href=url;a.download=`Myfnt_Cashbox_${new Date().toISOString().slice(0,10)}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
     cashboxExportLastAt=Date.now();showToast('تم تجهيز كشف الصندوق حسب العملة وطلب تنزيله؛ راجع تنزيلات المتصفح.');
   }catch(error){console.error('[cashbox statement]',error);showToast(error.message||'تعذر تصدير كشف الصندوق','warning');}
 }
 function cashboxPanel(received,spent,{incoming=0,outgoing=0,insurance=new Map()}={}){
   const currencies=[...new Set([...received.keys(),...spent.keys(),...insurance.keys()])].sort();
   const rows=currencies.map(c=>{
     const inValue=Number(received.get(c)||0),outValue=Number(spent.get(c)||0),pending=Number(insurance.get(c)||0);
     return `<div class="mf-cashbox-currency"><div class="mf-cashbox-currency-head"><strong>${esc(CURRENCIES[c]||c)}</strong><span>${esc(c)}</span></div>
       <div class="mf-cashbox-figures"><div><small>إجمالي المقبوض</small><b class="mf-cashbox-positive">${esc(numberText(inValue))}</b></div><div><small>إجمالي المنصرف</small><b class="mf-cashbox-negative">${esc(numberText(outValue))}</b></div>
       <div class="mf-cashbox-net"><small>الرصيد الدفتري</small><strong>${esc(numberText(inValue-outValue))}</strong></div></div>
       ${pending>0?`<small class="mf-cashbox-hold">${icon('shield-halved')} يتضمن تأمينًا غير مسوّى: ${esc(numberText(pending))} — ليس إيرادًا</small>`:''}</div>`;
   });
   return `<section class="mf-panel mf-cashbox" aria-label="الصندوق الرئيسي"><div class="mf-cashbox-title"><span class="mf-cashbox-symbol">${icon('vault')}</span><div><h4>الصندوق الرئيسي</h4><p>صندوق واحد للشركة · الرصيد مشتق من السندات المعتمدة، وليس قيمة قابلة للتعديل.</p></div><button type="button" class="secondary-btn mf-cashbox-action" data-myfnt-cashbox-control>${icon('clipboard-check')} رصيد افتتاحي / جرد نقدي</button></div>
     <div class="mf-cashbox-grid">${rows.join('')||'<p class="mf-cashbox-empty">لا توجد حركات مالية معتمدة بعد.</p>'}</div>
     <div class="mf-cashbox-foot">${icon('receipt')} ${incoming} حركة قبض · ${outgoing} حركة صرف. التسوية الداخلية للتأمين لا تزيد المقبوض. الرصيد المعروض دفتري لجميع طرق الدفع المسجلة، وليس نتيجة جرد نقدي فعلي.</div></section>`;
 }
 function pager(prefix,current,total){const totalPages=Math.max(1,Math.ceil(total/PAGE_SIZE)),p=Math.min(current,totalPages-1);
   const indices=new Set([0,totalPages-1,p-1,p,p+1].filter(x=>x>=0&&x<totalPages));
   return `<nav class="mf-pages" aria-label="ترقيم صفحات ${prefix}"><button data-mf-pager="${prefix}" data-mf-page="${p-1}" ${p===0?'disabled':''} aria-label="السابق">${icon('chevron-right')}</button>${[...indices].sort((a,b)=>a-b).map((x,i,arr)=>`${i&&x>arr[i-1]+1?'<span>…</span>':''}<button data-mf-pager="${prefix}" data-mf-page="${x}" aria-current="${x===p?'page':'false'}">${x+1}</button>`).join('')}<button data-mf-pager="${prefix}" data-mf-page="${p+1}" ${p===totalPages-1?'disabled':''} aria-label="التالي">${icon('chevron-left')}</button><small>${total?`${p*PAGE_SIZE+1}–${Math.min((p+1)*PAGE_SIZE,total)} من ${total}`:'0 سجل'}</small></nav>`;
 }
 function renderPaymentsLegacy({keepFocus=false,jumpToList=false}={}){
   const host=q('myfntPaymentsContent');if(!host)return;const bi=bookingIndex(),totals=new Map(),received=new Map(),spent=new Map(),owed=new Map(),insurance=new Map(),insuranceEarned=new Map(),fineEarned=new Map(),netByBooking=new Map();
   let incoming=0,outgoing=0;for(const r of allPayments()){if(r.status==='voided')continue;const b=bi.get(r.bookingId);const c=r.currency||b?.currency||state.settings?.preferences?.currency||'YER';const movement=cashDelta(r),map=movement<0?spent:received;if(movement)map.set(c,(map.get(c)||0)+Math.abs(movement));totals.set(c,(totals.get(c)||0)+cashDelta(r));if(b)netByBooking.set(b.id,(netByBooking.get(b.id)||0)+bookingDelta(r));if(movement)(movement<0?outgoing++:incoming++);
     const kind=security()?.kind(r);const held=kind==='hold'?Number(r.amount):['refund','forfeit'].includes(kind)?-Number(r.amount):0;
     if(held)insurance.set(c,(insurance.get(c)||0)+held);
     if(kind==='forfeit')insuranceEarned.set(c,(insuranceEarned.get(c)||0)+Number(r.amount));
     if(kind==='fine')fineEarned.set(c,(fineEarned.get(c)||0)+Number(r.amount));}
   for(const b of state.bookings.filter(x=>x.status!=='cancelled'))owed.set(b.currency||'YER',(owed.get(b.currency||'YER')||0)+Math.max(0,remainingFor(b)));
   const qnorm=normalizeSearch(search.trim());const receipts=allPayments().filter(r=>{
     const b=bi.get(r.bookingId);return (!qnorm||normalizeSearch([r.id,r.receiptNo,r.movementNo,r.reference,r.tag,r.note,b?.name,b?.phone,b?.bookingNo].join(' ')).includes(qnorm))&&
       (status==='all'||(status==='voided'?r.status==='voided':r.status!=='voided'))&&matchesPaymentFilter(r);
   }).sort((a,b)=>view.paymentSort==='oldest'?-paymentChronology(a,b):view.paymentSort==='amount-high'?(Number(b.amount||0)-Number(a.amount||0)||paymentChronology(a,b)):view.paymentSort==='amount-low'?(Number(a.amount||0)-Number(b.amount||0)||paymentChronology(a,b)):paymentChronology(a,b));
   page=Math.min(page,Math.max(0,Math.ceil(receipts.length/PAGE_SIZE)-1));
   const inconsistent=state.bookings.filter(b=>Number(b.paid||0)!==(netByBooking.get(b.id)||0));
   const focused=keepFocus&&document.activeElement?.id==='myfntPaymentSearch';const selection=focused?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
   host.innerHTML=`<div class="mf-page-head"><div class="mf-kicker">${icon('vault')} إدارة المالية</div><h3>الدفعات والصندوق</h3><p>سجل مترابط بالحجوزات · أرقام مرجعية · تاريخ كامل للتصحيحات</p></div>
    ${inconsistent.length?`<div class="myfnt-warning" role="alert">${icon('triangle-exclamation')} توجد ${inconsistent.length} حجوزات تحتاج مراجعة تطابق المدفوع والسندات. لا تُجرِ تعديلات عليها قبل المصالحة.</div>`:''}
    <div class="mf-metrics">${metric('المقبوض', 'arrow-down-to-bracket',statMoney(received),'كل سندات القبض الفعّالة','success')}${metric('المنصرف','arrow-up-from-bracket',statMoney(spent),'سندات الصرف الفعّالة','danger')}${metric('رصيد الصندوق الدفتري','wallet',statMoney(totals),'من السندات الفعالة، دون دمج العملات')}${metric('المتبقي المستحق','hourglass-half',statMoney(owed),'للحجوزات غير الملغاة','warning')}${metric('عدد حركات القبض','receipt',`<strong>${incoming}</strong>`)}${metric('التأمين غير المسوّى','shield-halved',statMoney(insurance),'أموال ضمان تعاد أو تُسوّى')}${metric('إيراد من تسوية التأمين','file-circle-check',statMoney(insuranceEarned),'تحويل داخلي دون قبض جديد')}${metric('الغرامات المحصلة','triangle-exclamation',statMoney(fineEarned),'إيرادات مستقلة عن قيمة الحجز')}${metric('عدد حركات الصرف','money-bill-transfer',`<strong>${outgoing}</strong>`)} </div>
    ${cashboxPanel(received,spent,{incoming,outgoing,insurance})}
    <div class="mf-panel mf-panel--filters"><div class="mf-panel-title"><h4>سجل الحركات</h4><div class="myfnt-actions"><button type="button" data-myfnt-cashbox-export>${icon('file-csv')} كشف الصندوق CSV</button><button type="button" class="primary-btn" data-myfnt-new-payment>${icon('plus')} حركة جديدة</button></div></div>
     <div class="mf-controls"><label class="mf-search">${icon('magnifying-glass')}<input type="search" id="myfntPaymentSearch" placeholder="اسم، هاتف، رقم حجز، مرجع أو وسم" value="${esc(search)}" autocomplete="off" aria-label="بحث الدفعات"></label>
      <label class="mf-field"><span>الحالة</span><select id="myfntPaymentStatus">${[['active','الفعّالة'],['voided','الملغاة'],['all','الكل']].map(([v,l])=>`<option value="${v}" ${status===v?'selected':''}>${l}</option>`).join('')}</select></label>
      <label class="mf-field"><span>الترتيب</span><select id="myfntPaymentSort">${[['newest','الأحدث إضافةً'],['oldest','الأقدم إضافةً'],['amount-high','الأعلى مبلغًا'],['amount-low','الأقل مبلغًا']].map(([v,l])=>`<option value="${v}" ${view.paymentSort===v?'selected':''}>${l}</option>`).join('')}</select></label></div>${paymentFilterPanel()}
      <div class="mf-results-count" role="status" aria-live="polite">${icon('list-check')} ${receipts.length} حركة · ${PAGE_SIZE} سجل لكل صفحة</div>
      <div class="myfnt-records mf-records">${receipts.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE).map(r=>{
       const b=bi.get(r.bookingId),out=direction(r)==='out';return `<article data-myfnt-payment-id="${esc(r.id)}" class="myfnt-record mf-record ${r.status==='voided'?'is-void':''}">
       <div class="mf-record-top"><span class="mf-avatar mf-avatar--${out?'out':'in'}">${icon(out?'arrow-up':'arrow-down')}</span><div class="mf-record-heading"><b>${esc(b?.name||'حجز غير متاح')}</b><small>حجز #${esc(b?.bookingNo||'—')} · ${fmtDate(r.date)}</small></div><span class="mf-pill mf-pill--${r.status==='voided'?'void':out?'out':'in'}">${r.status==='voided'?'ملغاة':out?'عليه · صرف':'له · قبض'}</span></div>
       <div class="mf-record-amount"><strong class="mf-money-${out?'out':'in'}">${out?'−':'+'}${textMoney(r.amount,b?.currency)}</strong><small>سند #${esc(r.receiptNo||'—')} · حركة #${esc(r.movementNo||'—')} <span data-mf-payment-sync-slot></span></small></div>
       <div class="mf-record-meta"><span>${icon('credit-card')} ${r.method==='voucher'?'سند':'كاش'}</span>${r.reference?`<span>${icon('hashtag')} ${esc(r.reference)}</span>`:''}<span class="mf-category-pill">${icon('layer-group')} ${esc(window.MyfntMovementCategories?.label?.(r)||'حركة')}</span>${r.tag?`<span class="mf-tag">${icon('tag')} ${esc(r.tag)}</span>`:''}${r.note?`<span>${icon('note-sticky')} ${esc(r.note)}</span>`:''}<span>${icon('user-pen')} ${esc(r.editedByName||r.createdBy||'غير مسجل')}</span></div>
       <div class="myfnt-actions">${r.status!=='voided'&&allowed('payments.write')?`<button data-myfnt-edit="${esc(r.id)}">${icon('pen')} تعديل</button><button data-myfnt-void="${esc(r.id)}" class="is-danger">${icon('ban')} إلغاء محاسبي</button>`:''}${r.status!=='voided'&&allowed('payments.write')&&security()?.kind(r)==='hold'&&security().liability(allPayments(),r.bookingId).outstanding>0?`<button data-myfnt-settle="${esc(r.bookingId)}">${icon('shield-halved')} تسوية التأمين</button>`:''}<button data-myfnt-preview="${esc(r.id)}">${icon('eye')} معاينة</button><button data-myfnt-image="${esc(r.id)}">${icon('image')} صورة</button>${hasRealPaymentHistory(r)?`<button data-myfnt-audit="${esc(r.id)}">${icon('clock-rotate-left')} السجل</button>`:''}</div></article>`;}).join('')||`<div class="mf-empty">${icon('inbox')}<strong>لا توجد حركات مطابقة</strong><span>عدّل معايير البحث أو أضف حركة جديدة.</span></div>`}</div>${pager('payments',page,receipts.length)}</div><p class="mf-footnote">الإلغاء يحفظ السند الأصلي وسجل التدقيق. مبالغ التأمين المحتجزة ليست دفعات من سعر الحجز ولا إيرادات. هذه الإحصائيات محلية وليست كشفًا بنكيًا معتمدًا.</p>`;
   if(focused){const el=q('myfntPaymentSearch');el?.focus({preventScroll:true});if(selection&&selection[0]!=null)el.setSelectionRange(...selection);}
   if(jumpToList)afterPaint(()=>navigateList('myfntPaymentsWindow','.mf-panel--filters'));
 }
 function customerKey(b){return b.customerId||('legacy-booking:'+b.id);}
 function groups(){const m=new Map();for(const b of state.bookings){const key=customerKey(b);if(!m.has(key))m.set(key,{key,name:b.name,phone:b.phone,bookings:[],last:0,lastDate:''});const c=m.get(key);const master=customerById(key);if(master){c.name=master.name;c.phone=master.phone;c.customerNo=master.customerNo;}c.bookings.push(b);c.last=Math.max(c.last,Number(b.createdAt)||Date.parse(b.date)||0);if(!c.lastDate||String(b.date||'')>c.lastDate)c.lastDate=String(b.date||'');if(!c.name&&b.name)c.name=b.name;if(!c.phone&&b.phone)c.phone=b.phone;}return [...m.values()];}
 function clientTotals(c){const amounts=new Map();for(const b of c.bookings.filter(x=>x.status!=='cancelled')){const k=b.currency||'YER',v=amounts.get(k)||{total:0,paid:0};v.total+=Number(b.amount||0);v.paid+=Number(b.paid||0);amounts.set(k,v);}return amounts;}
 function customerLedger(c){return [...clientTotals(c)].map(([currency,v])=>`<div class="mf-client-ledger"><strong>${esc(currency)}</strong><span>الإجمالي: ${numberText(v.total)}</span><span>المدفوع: ${numberText(v.paid)}</span><span class="mf-owed">عليه: ${numberText(Math.max(0,v.total-v.paid))}</span><span>له: ${numberText(Math.max(0,v.paid-v.total))}</span></div>`).join('')||'<small>لا توجد حجوزات نشطة</small>';}
 let customerExportBusy=false;
 async function exportCustomersExcel(button){
   if(customerExportBusy||!allowed('exports.read'))return;
   customerExportBusy=true;button.disabled=true;button.setAttribute('aria-busy','true');
   try{
     const loader=window.MyfntExcelLoader;if(!loader||!window.MyfntQuery?.exportCustomersSnapshot)throw Error('محرك تصدير العملاء غير جاهز');
     const owner=loader.owner(),guard=()=>{loader.assertOwner(owner);if(!allowed('exports.read'))throw Error('لم تعد صلاحية التصدير متاحة');};
     const gate=window.MyfntFeatureGate?.check?.('exports_monthly_limit',{message:'تم بلوغ حد التصدير الشهري لخطتك'});if(gate&&!gate.ok)throw Error(gate.message);
     guard();await loader.load();guard();const rows=await window.MyfntQuery.exportCustomersSnapshot();guard();
     if(!rows.length)throw Error('لا توجد سجلات عملاء للتصدير');
     await window.OzanExcel.exportWorkbook({kind:'customers',rows,fields:[['customerNo','رقم العميل'],['name','الاسم'],['phone','الهاتف'],['address','العنوان'],['notes','الملاحظات']],filename:'myfnt-customers-'+isoDate(new Date())+'.xlsx',assertOwner:guard});
     guard();window.MyfntFeatureGate?.consume?.('exports_monthly_limit',1);showToast('تم تجهيز ملف العملاء Excel وطلب تنزيله');
   }catch(error){showToast(error.message||'تعذر تصدير العملاء','warning');}
   finally{customerExportBusy=false;button.disabled=false;button.removeAttribute('aria-busy');}
 }
 const customerExportButton=()=>allowed('exports.read')?'<button type="button" class="secondary-btn" data-mf-customer-export><i class="fa-solid fa-file-excel" aria-hidden="true"></i> تصدير جميع العملاء Excel</button>':'';
 function renderCustomersLegacy(query=view.customerQuery,{keepFocus=false,jumpToList=false}={}){
   const host=q('myfntCustomersContent');if(!host)return;view.customerQuery=query;
   const all=groups(),totalsByCustomer=new Map(all.map(c=>[c.key,clientTotals(c)]));
   const currencies=[...new Set([...totalsByCustomer.values()].flatMap(t=>[...t.keys()]))].sort();
   if(currencies.length&&!currencies.includes(view.customerBalanceCurrency))view.customerBalanceCurrency=currencies[0];
   // Compare balances ONLY within a single currency; adding YER+USD+SAR is misleading.
   const dueByCustomer=new Map([...totalsByCustomer].map(([key,totals])=>[key,Math.max(0,(totals.get(view.customerBalanceCurrency)?.total||0)-(totals.get(view.customerBalanceCurrency)?.paid||0))]));
   const qnorm=normalizeSearch(query.trim());const matching=all.filter(c=>!qnorm||normalizeSearch([c.name,c.phone,c.customerNo,...c.bookings.map(b=>b.bookingNo)].join(' ')).includes(qnorm)).sort((a,b)=>{
     if(view.customerSort==='name')return String(a.name).localeCompare(String(b.name),'ar');
     if(view.customerSort==='bookings')return b.bookings.length-a.bookings.length;
     if(view.customerSort==='balance')return (dueByCustomer.get(b.key)||0)-(dueByCustomer.get(a.key)||0);
     return b.last-a.last;
   });
   const tally=new Map();let bookingsCount=0;for(const c of all){bookingsCount+=c.bookings.length;for(const [currency,v] of totalsByCustomer.get(c.key)){const entry=tally.get(currency)||{total:0,paid:0};entry.total+=v.total;entry.paid+=v.paid;tally.set(currency,entry);}}
   view.customerPage=Math.min(view.customerPage,Math.max(0,Math.ceil(matching.length/PAGE_SIZE)-1));
   const focused=keepFocus&&document.activeElement?.id==='myfntCustomerSearch',selection=focused?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
   host.innerHTML=`<div class="mf-page-head"><div class="mf-kicker">${icon('address-book')} دليل العملاء</div><h3>العملاء</h3><p>ملف مستقل لكل عميل، مرتبط بجميع حجوزاته ودفعاته وسنداته.</p></div>
   <div class="mf-metrics">${metric('إجمالي العملاء','users',`<strong>${all.length}</strong>`,'عميل مسجل')}${metric('عدد الحجوزات','calendar-check',`<strong>${bookingsCount}</strong>`,'جميع الحجوزات')}${metric('المبالغ المستحقة','hand-holding-dollar',statMoney(new Map([...tally].map(([k,v])=>[k,Math.max(0,v.total-v.paid)]))),'دون تجميع العملات','warning')}${metric('المبالغ المقبوضة','sack-dollar',statMoney(new Map([...tally].map(([k,v])=>[k,v.paid]))),'للعملاء النشطين','success')}</div>
   <div class="mf-panel mf-panel--filters"><div class="mf-panel-title"><h4>دليل العملاء</h4>${customerExportButton()}<span class="mf-count">${matching.length} نتيجة</span></div>
    <div class="mf-controls"><label class="mf-search">${icon('magnifying-glass')}<input id="myfntCustomerSearch" type="search" placeholder="بحث بالاسم أو الهاتف أو رقم العميل أو الحجز" value="${esc(query)}" autocomplete="off" aria-label="بحث العملاء"></label>
    <label class="mf-field"><span>ترتيب حسب</span><select id="myfntCustomerSort">${[['latest','أحدث حجز'],['name','الاسم أبجديًا'],['bookings','الأكثر حجوزات'],['balance','الأعلى مستحقات بالعملة المختارة']].map(([v,l])=>`<option value="${v}" ${view.customerSort===v?'selected':''}>${l}</option>`).join('')}</select></label>
    <label class="mf-field"><span>عملة الفرز المالي</span><select id="myfntCustomerBalanceCurrency" aria-label="عملة الفرز المالي">${(currencies.length?currencies:[view.customerBalanceCurrency]).map(c=>`<option value="${esc(c)}" ${view.customerBalanceCurrency===c?'selected':''}>${esc(CURRENCIES[c]||c)}</option>`).join('')}</select></label></div>
    <div class="mf-results-count" role="status" aria-live="polite">${icon('list')} ${PAGE_SIZE} عميلًا في الصفحة · السجلات القديمة المتشابهة لا تُدمَج تلقائيًا</div>
    <div class="myfnt-records mf-records">${matching.slice(view.customerPage*PAGE_SIZE,(view.customerPage+1)*PAGE_SIZE).map(c=>`<article class="myfnt-record mf-record mf-customer-card"><div class="mf-record-top"><span class="mf-avatar">${icon('user')}</span><div class="mf-record-heading"><b>${esc(c.name||'عميل دون اسم')}</b><small dir="auto">${esc(displayContact(c.phone)||'لم يُسجَّل هاتف')} · عميل #${esc(c.customerNo||'—')}</small></div><span class="mf-pill">${c.bookings.length} حجز</span></div><div class="mf-customer-money">${customerLedger(c)}</div><div class="mf-record-meta"><span>${icon('calendar-days')} آخر حجز: ${fmtDate(c.lastDate)}</span></div><div class="myfnt-actions"><button data-myfnt-customer="${esc(c.key)}" class="mf-open-client">${icon('arrow-up-right-from-square')} ملف العميل وسنداته</button></div></article>`).join('')||`<div class="mf-empty">${icon('users-slash')}<strong>لم يُعثر على عملاء</strong><span>حاول اسمًا أو رقمًا آخر.</span></div>`}</div>${pager('customers',view.customerPage,matching.length)}</div>`;
   if(focused){const el=q('myfntCustomerSearch');el?.focus({preventScroll:true});if(selection&&selection[0]!=null)el.setSelectionRange(...selection);}
   if(jumpToList)afterPaint(()=>navigateList('myfntCustomersWindow','.mf-panel--filters'));
 }
 function customerDetailsLegacy(key,{keepScroll=false,jumpTo=null}={}){const c=groups().find(x=>x.key===key);if(!c)return;
   const unsavedDraft=keepScroll&&selectedCustomer===key?q('myfntCustomerNote')?.value:null;
   selectedCustomer=key;
   const detailBody=q('myfntCustomerDetailWindow')?.querySelector('.window__body'),prevScroll=detailBody?.scrollTop||0;
   const customerBookingIds=new Set(c.bookings.map(b=>b.id)),receipts=allPayments().filter(r=>customerBookingIds.has(r.bookingId)).sort(paymentChronology);
   const bookings=[...c.bookings].sort((a,b)=>Number(b.createdAt||0)-Number(a.createdAt||0));
   view.detailPayments=Math.min(view.detailPayments,Math.max(0,Math.ceil(receipts.length/PAGE_SIZE)-1));
   view.detailBookings=Math.min(view.detailBookings,Math.max(0,Math.ceil(bookings.length/PAGE_SIZE)-1));
   const bi=bookingIndex(),p=view.detailPayments*PAGE_SIZE,bp=view.detailBookings*PAGE_SIZE;
   const host=q('myfntCustomerDetail');if(!host)return;
   const phone=safeContact(c),contactText=encodeURIComponent(`مرحبًا ${c.name||''}، نتواصل معك من ${state.settings.company?.name||'مايفنت'} بخصوص حجزك.`);
   host.innerHTML=`<div class="mf-client-hero"><div class="mf-avatar mf-avatar--large">${icon('user-tie')}</div><div><div class="mf-kicker">ملف العميل</div><h3>${esc(c.name||'عميل')}</h3><span dir="auto">${esc(displayContact(c.phone)||'دون هاتف')} · رقم العميل #${esc(c.customerNo||'—')}</span><p>${bookings.length} حجز · ${receipts.length} حركة مالية</p></div></div>
    <div class="mf-contact-bar" role="group" aria-label="طرق التواصل مع العميل">
      <a href="${phone?'tel:+'+phone:'#'}" ${phone?'':'aria-disabled="true" tabindex="-1"'} class="mf-contact-link mf-contact-call" data-mf-contact="call">${icon('phone')} اتصال</a>
      <a href="${phone?'https://wa.me/'+phone+'?text='+contactText:'#'}" target="_blank" rel="noopener noreferrer" ${phone?'':'aria-disabled="true" tabindex="-1"'} class="mf-contact-link mf-contact-wa" data-mf-contact="whatsapp">${icon('comment-dots')} واتساب</a>
      <a href="${phone?'sms:+'+phone+'?body='+contactText:'#'}" ${phone?'':'aria-disabled="true" tabindex="-1"'} class="mf-contact-link mf-contact-sms" data-mf-contact="sms">${icon('envelope')} رسالة</a>
    </div>
    <section class="mf-panel"><div class="mf-panel-title"><h4>${icon('chart-pie')} كشف الحساب حسب العملة</h4></div><div class="mf-client-balances">${customerLedger(c)}</div></section>
    <section class="mf-panel"><label for="myfntCustomerNote" class="mf-note-label">${icon('note-sticky')} ملاحظات العميل</label><textarea id="myfntCustomerNote" rows="3" maxlength="2000" placeholder="ملاحظات محفوظة محليًا...">${esc(unsavedDraft??notes[key]??'')}</textarea><button type="button" id="myfntCustomerSaveNote" class="primary-btn">${icon('floppy-disk')} حفظ الملاحظات</button></section>
    <section class="mf-panel mf-client-section--bookings"><div class="mf-panel-title"><h4>${icon('calendar-check')} حجوزات العميل</h4><span class="mf-count">${bookings.length}</span></div><div class="mf-client-list">${bookings.slice(bp,bp+PAGE_SIZE).map(b=>`<article class="mf-client-item"><div><b>#${esc(b.bookingNo)} · ${fmtDate(b.date)}</b><small>${esc(b.type||'مناسبة')} · ${b.status==='cancelled'?'ملغى':'نشط'}</small>${String(b.identityNumber||'').trim()?`<small class="mf-booking-identity">${icon(b.identityType==='passport'?'passport':'id-card')} ${b.identityType==='passport'?'جواز السفر':'البطاقة الشخصية'}: <b dir="ltr">${esc(String(b.identityNumber).trim())}</b></small>`:''}<span>${textMoney(b.amount,b.currency)} · المدفوع ${numberText(b.paid)} · المتبقي ${numberText(remainingFor(b))}</span></div><button data-myfnt-view-booking="${esc(b.id)}">${icon('eye')} عرض</button></article>`).join('')||'<p>لا توجد حجوزات.</p>'}</div>${pager('detailBookings',view.detailBookings,bookings.length)}</section>
    <section class="mf-panel mf-client-section--payments"><div class="mf-panel-title"><h4>${icon('receipt')} سندات ودفعات العميل</h4><span class="mf-count">${receipts.length}</span></div><div class="mf-client-list">${receipts.slice(p,p+PAGE_SIZE).map(r=>{const b=bi.get(r.bookingId);return `<article class="mf-client-item"><div><b class="mf-money-${direction(r)==='out'?'out':'in'}">${direction(r)==='out'?'صرف':'قبض'} · ${textMoney(r.amount,b?.currency)}</b><small>#${esc(b?.bookingNo||'—')} · ${fmtDate(r.date)} · ${r.status==='voided'?'ملغى':'فعّال'}</small><span>سند #${esc(r.receiptNo||'—')} · حركة #${esc(r.movementNo||'—')} ${r.reference?'· '+esc(r.reference):''}</span></div><div class="mf-client-buttons">${r.status!=='voided'&&allowed('payments.write')&&security()?.kind(r)==='hold'&&security().liability(allPayments(),r.bookingId).outstanding>0?`<button data-myfnt-settle="${esc(r.bookingId)}">${icon('shield-halved')} تسوية التأمين</button>`:''}<button data-myfnt-preview="${esc(r.id)}">${icon('eye')} معاينة</button><button data-myfnt-image="${esc(r.id)}">${icon('image')} صورة</button>${hasRealPaymentHistory(r)?`<button data-myfnt-audit="${esc(r.id)}">${icon('clock-rotate-left')} السجل</button>`:''}${r.status!=='voided'&&allowed('payments.write')?`<button data-myfnt-edit="${esc(r.id)}">${icon('pen')} تعديل</button>`:''}</div></article>`;}).join('')||'<p>لا توجد سندات.</p>'}</div>${pager('detailPayments',view.detailPayments,receipts.length)}</section>`;
   openWindow('myfntCustomerDetailWindow');
   if(jumpTo)afterPaint(()=>navigateList('myfntCustomerDetailWindow',jumpTo==='detailBookings'?'.mf-client-section--bookings':'.mf-client-section--payments'));
   else if(keepScroll&&detailBody)afterPaint(()=>{detailBody.scrollTop=prevScroll;});
 }

 async function renderPayments(options={}){
   // The IndexedDB query layer owns global financial totals regardless of the lazy UI setting.
   // Never calculate full-company balances from a partially hydrated state.receipts array.
   if(!window.MyfntQuery?.paymentPage||!window.MyfntQuery?.paymentStats){
     const host=q('myfntPaymentsContent');
     if(host)host.innerHTML='<div class="myfnt-warning" role="alert">تعذرت قراءة الإحصائيات المالية من قاعدة البيانات المحلية. أعد فتح التطبيق بعد التأكد من جاهزية التخزين. لم تُعرض أرصدة جزئية.</div>';
     return;
   }
   const host=q('myfntPaymentsContent');if(!host)return;const keepFocus=Boolean(options.keepFocus),jumpToList=Boolean(options.jumpToList),focused=keepFocus&&document.activeElement?.id==='myfntPaymentSearch',selection=focused?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null;
   const token=(view.paymentRenderToken||0)+1;view.paymentRenderToken=token;view.loading=true;host.setAttribute('aria-busy','true');
   // Show a light skeleton only for genuinely slow IDB queries; do not flash on cached pages.
   const skeletonTimer=setTimeout(()=>{if(token!==view.paymentRenderToken||!q('myfntPaymentsWindow')?.classList.contains('is-open'))return;const records=host.querySelector('.mf-records')||host;if(records)records.innerHTML='<div class="mf-skeleton-grid" role="status" aria-label="جاري تحميل الحركات" aria-busy="true">'+Array.from({length:4},()=>'<div class="mf-skeleton"><span></span><span></span><span></span></div>').join('')+'</div>';},180);
   try{const measure=window.MyfntPerf?.measure||((name,fn)=>fn());const [result,stats]=await Promise.all([measure('query.paymentPage',()=>window.MyfntQuery.paymentPage({query:search,status,sort:view.paymentSort,page,pageSize:PAGE_SIZE,direction:paymentFilters.direction,periodBounds:paymentPeriodBounds(paymentFilters.period),tag:paymentFilters.tag,category:paymentFilters.category})),measure('query.paymentStats',()=>window.MyfntQuery.paymentStats())]);clearTimeout(skeletonTimer);if(token!==view.paymentRenderToken)return;
    // RC90: فهرس مؤقت في الذاكرة لهذه الصفحة؛ لا تفحص قائمة الآلاف لكل سند ظاهر.
    const bookingPositions=new Map(state.bookings.map((row,i)=>[String(row.id),i]));
    const paymentPositions=new Map(state.receipts.map((row,i)=>[String(row.id),i]));
    for(const item of result.items||[]){
      if(item.booking){const id=String(item.booking.id),bi=bookingPositions.get(id);
        if(bi===undefined){bookingPositions.set(id,state.bookings.length);state.bookings.push(item.booking);}
        else Object.assign(state.bookings[bi],item.booking);}
      if(item.payment){const id=String(item.payment.id),ri=paymentPositions.get(id);
        if(ri===undefined){paymentPositions.set(id,state.receipts.length);state.receipts.push(item.payment);}
        else Object.assign(state.receipts[ri],item.payment);}
    }
    const receipts=(result.items||[]).map(x=>x.payment),bookingMap=new Map((result.items||[]).map(x=>[x.payment?.bookingId,x.booking]));page=Math.min(Number(page)||0,Math.max(0,Math.ceil(result.total/PAGE_SIZE)-1));
    host.innerHTML=`<div class="mf-page-head"><div class="mf-kicker">${icon('vault')} إدارة المالية</div><h3>الدفعات والصندوق</h3><p>قراءة مباشرة من IndexedDB · تحميل صفحات فقط عند الحاجة</p></div>
    <div class="mf-metrics">${metric('المقبوض','arrow-down-to-bracket',statMoney(stats.received),'يتضمن النقد المقبوض كتأمين، وليس كله إيرادًا','success')}${metric('المنصرف','arrow-up-from-bracket',statMoney(stats.spent),'جميع سندات الصرف','danger')}${metric('رصيد الصندوق الدفتري','wallet',statMoney(stats.net),'من السندات الفعالة دون دمج العملات')}${metric('المتبقي المستحق','hourglass-half',statMoney(stats.owed),'للحجوزات غير الملغاة','warning')}${metric('عدد حركات القبض','receipt',`<strong>${stats.incoming}</strong>`)}${metric('التأمين غير المسوّى','shield-halved',statMoney(stats.insurance),'مبالغ ضمان خارج مدفوع الحجوزات')}${metric('إيراد تسوية التأمين','file-circle-check',statMoney(stats.insuranceEarned),'تحويل داخلي دون قبض جديد')}${metric('الغرامات المحصلة','triangle-exclamation',statMoney(stats.fineEarned),'إيرادات غرامات مستقلة')}${metric('عدد حركات الصرف','money-bill-transfer',`<strong>${stats.outgoing}</strong>`)}</div>
    ${cashboxPanel(stats.received,stats.spent,stats)}
    <div class="mf-panel mf-panel--filters"><div class="mf-panel-title"><h4>سجل الحركات</h4><div class="myfnt-actions"><button type="button" data-myfnt-cashbox-export>${icon('file-csv')} كشف الصندوق CSV</button><button type="button" class="primary-btn" data-myfnt-new-payment>${icon('plus')} حركة جديدة</button></div></div>
    <div class="mf-controls"><label class="mf-search">${icon('magnifying-glass')}<input type="search" id="myfntPaymentSearch" placeholder="اسم، هاتف، رقم حجز، مرجع أو وسم" value="${esc(search)}" autocomplete="off"></label><label class="mf-field"><span>الحالة</span><select id="myfntPaymentStatus">${[['active','الفعّالة'],['voided','الملغاة'],['all','الكل']].map(([v,l])=>`<option value="${v}" ${status===v?'selected':''}>${l}</option>`).join('')}</select></label><label class="mf-field"><span>الترتيب</span><select id="myfntPaymentSort">${[['newest','الأحدث إضافةً'],['oldest','الأقدم إضافةً'],['amount-high','الأعلى مبلغًا'],['amount-low','الأقل مبلغًا']].map(([v,l])=>`<option value="${v}" ${view.paymentSort===v?'selected':''}>${l}</option>`).join('')}</select></label></div>${paymentFilterPanel()}
    <div class="mf-results-count">${icon('database')} ${result.total} حركة · الصفحة محمّلة مباشرة من IndexedDB</div><div class="myfnt-records mf-records">${receipts.map(r=>{const b=bookingMap.get(r.bookingId),out=direction(r)==='out';return `<article data-myfnt-payment-id="${esc(r.id)}" class="myfnt-record mf-record ${r.status==='voided'?'is-void':''}"><div class="mf-record-top"><span class="mf-avatar mf-avatar--${out?'out':'in'}">${icon(out?'arrow-up':'arrow-down')}</span><div class="mf-record-heading"><b>${esc(b?.name||'حجز')}</b><small>حجز #${esc(b?.bookingNo||'—')} · ${fmtDate(r.date)}</small></div><span class="mf-pill mf-pill--${r.status==='voided'?'void':out?'out':'in'}">${r.status==='voided'?'ملغاة':out?'عليه · صرف':'له · قبض'}</span></div><div class="mf-record-amount"><strong class="mf-money-${out?'out':'in'}">${out?'−':'+'}${textMoney(r.amount,b?.currency||r.currency)}</strong><small>سند #${esc(r.receiptNo||'—')} · حركة #${esc(r.movementNo||'—')} <span data-mf-payment-sync-slot></span></small></div><div class="mf-record-meta"><span>${icon('credit-card')} ${r.method==='voucher'?'سند':'كاش'}</span>${r.reference?`<span>${icon('hashtag')} ${esc(r.reference)}</span>`:''}<span class="mf-category-pill">${icon('layer-group')} ${esc(window.MyfntMovementCategories?.label?.(r)||'حركة')}</span>${r.tag?`<span class="mf-tag">${icon('tag')} ${esc(r.tag)}</span>`:''}${r.note?`<span>${icon('note-sticky')} ${esc(r.note)}</span>`:''}</div><div class="myfnt-actions">${r.status!=='voided'&&allowed('payments.write')?`<button data-myfnt-edit="${esc(r.id)}">${icon('pen')} تعديل</button><button data-myfnt-void="${esc(r.id)}" class="is-danger">${icon('ban')} إلغاء محاسبي</button>`:''}${r.status!=='voided'&&allowed('payments.write')&&security()?.kind(r)==='hold'&&security().liability(allPayments(),r.bookingId).outstanding>0?`<button data-myfnt-settle="${esc(r.bookingId)}">${icon('shield-halved')} تسوية التأمين</button>`:''}<button data-myfnt-preview="${esc(r.id)}">${icon('eye')} معاينة</button><button data-myfnt-image="${esc(r.id)}">${icon('image')} صورة</button>${hasRealPaymentHistory(r)?`<button data-myfnt-audit="${esc(r.id)}">${icon('clock-rotate-left')} السجل</button>`:''}</div></article>`;}).join('')||`<div class="mf-empty">${icon('inbox')}<strong>لا توجد حركات مطابقة</strong></div>`}</div>${pager('payments',page,result.total)}</div><p class="mf-footnote">وضع البيانات الكبيرة نشط: لا يتم تحميل السجل المالي كاملًا إلى الذاكرة.</p>`;
    if(focused){const el=q('myfntPaymentSearch');el?.focus({preventScroll:true});if(selection&&selection[0]!=null)el.setSelectionRange(...selection);}if(jumpToList)afterPaint(()=>navigateList('myfntPaymentsWindow','.mf-panel--filters'));
   }catch(error){clearTimeout(skeletonTimer);if(token!==view.paymentRenderToken)return;console.error('[lazy finance]',error);host.innerHTML=`<div class="mf-empty">${icon('triangle-exclamation')}<strong>تعذر قراءة السجل المالي</strong><span>${esc(error.message||'خطأ IndexedDB')}</span></div>`;}finally{if(token===view.paymentRenderToken){view.loading=false;host.removeAttribute('aria-busy');}}
 }
 async function renderCustomers(query=view.customerQuery,options={}){
   if(!window.MyfntDomainRuntime?.lazy||!window.MyfntQuery?.customerPage)return renderCustomersLegacy(query,options);
   const host=q('myfntCustomersContent');if(!host)return;view.customerQuery=query;const keepFocus=Boolean(options.keepFocus),jumpToList=Boolean(options.jumpToList),focused=keepFocus&&document.activeElement?.id==='myfntCustomerSearch',selection=focused?[document.activeElement.selectionStart,document.activeElement.selectionEnd]:null,token=(view.customerRenderToken||0)+1;view.customerRenderToken=token;host.setAttribute('aria-busy','true');
   try{const result=await window.MyfntQuery.customerPage({query,page:view.customerPage,pageSize:PAGE_SIZE});if(token!==view.customerRenderToken)return;
    // RC90: نفس مبدأ فهرس الصفحة لتحديث العملاء دون بحث خطي متكرر لكل بطاقة.
    const customerPositions=new Map(state.customers.map((row,i)=>[String(row.id),i]));
    for(const cx of result.items||[]){if(cx.customer){const id=String(cx.customer.id),i=customerPositions.get(id);
      if(i===undefined){customerPositions.set(id,state.customers.length);state.customers.push(cx.customer);}else Object.assign(state.customers[i],cx.customer);}}
    const summaryLedger=summary=>(summary?.totals||[]).map(([currency,v])=>`<div class="mf-client-ledger"><strong>${esc(currency)}</strong><span>الإجمالي: ${numberText(v.total)}</span><span>المدفوع: ${numberText(v.paid)}</span><span class="mf-owed">عليه: ${numberText(Math.max(0,v.total-v.paid))}</span><span>له: ${numberText(Math.max(0,v.paid-v.total))}</span></div>`).join('')||'<small>لا توجد حجوزات نشطة</small>';
    const cards=(result.items||[]).map(cx=>{const c={key:cx.customer?.id,name:cx.customer?.name,phone:cx.customer?.phone,customerNo:cx.customer?.customerNo},summary=cx.summary||{};return `<article class="myfnt-record mf-record mf-customer-card"><div class="mf-record-top"><span class="mf-avatar">${icon('user')}</span><div class="mf-record-heading"><b>${esc(c.name||'عميل دون اسم')}</b><small dir="auto">${esc(displayContact(c.phone)||'لم يُسجَّل هاتف')} · عميل #${esc(c.customerNo||'—')}</small></div><span class="mf-pill">${summary.bookingCount||0} حجز</span></div><div class="mf-customer-money">${summaryLedger(summary)}</div><div class="mf-record-meta"><span>${icon('calendar-days')} آخر حجز: ${fmtDate(summary.lastDate)}</span></div><div class="myfnt-actions"><button data-myfnt-customer="${esc(c.key)}" class="mf-open-client">${icon('arrow-up-right-from-square')} ملف العميل وسنداته</button></div></article>`;}).join('');
    host.innerHTML=`<div class="mf-page-head"><div class="mf-kicker">${icon('address-book')} دليل العملاء</div><h3>العملاء</h3><p>دليل كسول التحميل: الصفحة الحالية فقط في الذاكرة</p></div><div class="mf-metrics">${metric('إجمالي العملاء','users',`<strong>${result.total}</strong>`,'حسب قاعدة البيانات المحلية')}</div><div class="mf-panel mf-panel--filters"><div class="mf-panel-title"><h4>دليل العملاء</h4>${customerExportButton()}<span class="mf-count">${result.total} نتيجة</span></div><div class="mf-controls"><label class="mf-search">${icon('magnifying-glass')}<input id="myfntCustomerSearch" type="search" placeholder="بحث بالاسم أو الهاتف أو رقم العميل" value="${esc(query)}" autocomplete="off"></label></div><div class="myfnt-records mf-records">${cards||`<div class="mf-empty">${icon('users-slash')}<strong>لم يُعثر على عملاء</strong></div>`}</div>${pager('customers',view.customerPage,result.total)}</div>`;
    if(focused){const el=q('myfntCustomerSearch');el?.focus({preventScroll:true});if(selection&&selection[0]!=null)el.setSelectionRange(...selection);}if(jumpToList)afterPaint(()=>navigateList('myfntCustomersWindow','.mf-panel--filters'));
   }catch(error){console.error('[lazy customers]',error);host.innerHTML=`<div class="mf-empty">${icon('triangle-exclamation')}<strong>تعذر قراءة دليل العملاء</strong><span>${esc(error.message||'خطأ IndexedDB')}</span></div>`;}finally{host.removeAttribute('aria-busy');}
 }
 async function customerDetails(key,options={}){if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.ensureCustomer){try{const cx=await window.MyfntQuery.ensureCustomer(key);if(cx?.customer?.notes)notes={...notes,[String(key)]:cx.customer.notes};}catch(error){showToast(error.message||'تعذر تحميل ملف العميل','warning');return;}}return customerDetailsLegacy(key,options);}
 // A create event alone is not a change history. Avoid expensive per-row IDB audit queries.
 function hasRealPaymentHistory(r){return Boolean(r&&(r.editedAt||r.voidedAt||r.status==='voided'||audit.some(a=>String(a.entityId)===String(r.id)&&['edit','void'].includes(a.type))));}
 function renderPaymentAuditLegacy(id=selectedAuditReceipt,{jumpToList=false}={}){
   const host=q('myfntPaymentAuditBody');if(!host)return;
   if(id!==selectedAuditReceipt){auditPage=0;selectedAuditReceipt=id;}
   const items=audit.filter(x=>x.entityId===id).sort((a,b)=>b.at-a.at);
   auditPage=Math.min(auditPage,Math.max(0,Math.ceil(items.length/PAGE_SIZE)-1));
   host.innerHTML=`<div class="mf-audit-heading"><strong>${icon('shield-halved')} سجل التغييرات (${items.length})</strong><small>25 عملية بكل صفحة · التعديلات السابقة محفوظة</small></div><div class="mf-audit-records">${items.slice(auditPage*PAGE_SIZE,(auditPage+1)*PAGE_SIZE).map(a=>`<article class="myfnt-record mf-audit-record"><b>${esc(({create:'إنشاء',edit:'تعديل',void:'إلغاء محاسبي','opening-migration':'ترحيل افتتاحي'})[a.type]||a.type)}</b><small>${new Date(a.at).toLocaleString('ar-YE-u-nu-latn')} · ${esc(a.actorName)} · ${esc(a.actorId)}</small><small>${esc(a.reason||'')}</small><details><summary>عرض تفاصيل القيم القديمة والجديدة</summary><pre>قبل: ${esc(JSON.stringify(a.before))}\nبعد: ${esc(JSON.stringify(a.after))}</pre></details></article>`).join('')||'<p>لا يوجد سجل بعد.</p>'}</div>${pager('audit',auditPage,items.length)}`;
   openWindow('myfntPaymentAuditWindow');if(jumpToList)afterPaint(()=>navigateList('myfntPaymentAuditWindow','.mf-audit-records'));
 }

 async function renderPaymentAudit(id=selectedAuditReceipt,{jumpToList=false}={}){
   if(!window.MyfntDomainRuntime?.lazy||!window.MyfntQuery?.paymentAudit)return renderPaymentAuditLegacy(id,{jumpToList});
   try{
     const remote=await window.MyfntQuery.paymentAudit(id,{limit:1000});
     const other=audit.filter(x=>String(x.entityId)!==String(id)),merged=new Map();
     for(const a of [...remote,...audit.filter(x=>String(x.entityId)===String(id))])merged.set(String(a.id||`${a.type}:${a.at}`),a);
     audit=[...other,...merged.values()];
   }catch(error){console.warn('[lazy payment audit]',error);}
   return renderPaymentAuditLegacy(id,{jumpToList});
 }
 function openPaymentEditor(id){const r=paymentById(id);if(r?.status==='voided')return;if(!r||!canWrite('payments.write'))return;const b=state.bookings.find(x=>x.id===r.bookingId);if(!b)return;
   const form=q('myfntPaymentEditForm');form.elements.paymentId.value=r.id;form.elements.amount.value=r.amount;if(form.elements.date)form.elements.date.value=r.date||isoDate(new Date());form.elements.note.value=r.note||'';form.elements.direction.value=direction(r);form.elements.method.value=r.method||'cash';form.elements.reference.value=r.reference||'';form.elements.tag.value=r.tag||'';form.elements.tag.readOnly=['refund','forfeit'].includes(security()?.kind(r));form.elements.reason.value='';const meta=q('myfntPaymentEditDateMeta');if(meta)meta.textContent='تاريخ الحركة الأصلي: '+fmtDate(r.date)+' · يُوثق وقت التصحيح بصورة مستقلة.';q('myfntPaymentEditContext').textContent=`${b.name} · حجز #${b.bookingNo} · ${CURRENCIES[b.currency]} · سند #${r.receiptNo||'—'} (لا يتغير)`;paymentEditChips();for(const name of ['direction','method'])form.elements[name].dispatchEvent(new Event('change'));form.elements.tag.dispatchEvent(new Event('input'));openWindow('myfntPaymentEditWindow');}
 async function editPayment(e){e.preventDefault();if(correctionPending||!canWrite('payments.write'))return;const form=e.currentTarget,r=paymentById(form.elements.paymentId.value),b=state.bookings.find(x=>x.id===r?.bookingId);if(!r||!b||r.status==='voided')return;
   const amount=Number(form.elements.amount.value),date=String(form.elements.date?.value||r.date||isoDate(new Date())).slice(0,10),note=form.elements.note.value.trim(),reason=form.elements.reason.value.trim(),
    nextDirection=form.elements.direction.value,method=form.elements.method.value,reference=form.elements.reference.value.trim(),tag=form.elements.tag.value.trim();
   if(!Number.isSafeInteger(amount)||amount<=0||!validIsoDate(date))return showToast('راجع قيمة المبلغ وتاريخ الحركة','warning');
   const proposed={amount,direction:nextDirection,method,note,reference,tag,tagCode:r.tagCode||r.tag_code||''};
   const wasClass=security().requireKnown(r),nextClass=security().requireKnown(proposed);
   // A code is immutable on correction: textual tags are only descriptive labels.
   if((r.tagCode||r.tag_code)&&security().kind({...proposed,tagCode:''})!==wasClass&&
      ['تأمين','غرامة','رد تأمين','تسوية تأمين'].includes(tag))return showToast('لا يمكن تبديل التصنيف المحاسبي بتغيير وسم السند','warning');
   if(wasClass!==nextClass||wasClass==='refund'||wasClass==='forfeit')return showToast('لا يمكن تبديل التصنيف المحاسبي أو تحرير سند التسوية؛ استخدم إلغاء محاسبي موثقًا.','warning');
   if(wasClass!=='booking'&&nextDirection!=='in')return showToast('لا يمكن تحويل التأمين أو الغرامة إلى حركة صرف عادية','warning');
   if(receiptContract(proposed)===receiptContract(r))return showToast('لا توجد تغييرات مالية أو وصفية لحفظها');
   if(reason.length<6)return showToast('اكتب سبب التعديل (6 أحرف على الأقل)','warning');
   if(!['in','out'].includes(nextDirection)||!['cash','voucher'].includes(method))return showToast('نوع الحركة أو طريقة الدفع غير صالحة','warning');
   const newPaid=Number(b.paid)-bookingDelta(r)+bookingDelta(proposed);if(newPaid<0||(!allowReceiptOverRemaining()&&newPaid>b.amount))return showToast('سيصبح المدفوع خارج حدود إجمالي الحجز؛ راجع القيمة','warning');
   try{if(typeof window.MyfntCashboxControls?.assertDayOpen!=='function')throw Error('تعذر التحقق من إغلاق الصندوق؛ أعد فتح التطبيق');await window.MyfntCashboxControls.assertDayOpen({date:r.date||date,currency:b.currency,method:r.method});if(date!==(r.date||date)||method!==r.method)await window.MyfntCashboxControls.assertDayOpen({date,currency:b.currency,method});}catch(err){return showToast(err.message||'تعذر التحقق من إغلاق الصندوق','warning');}
   correctionPending=true;const submit=form.querySelector('[type="submit"]');if(submit)submit.disabled=true;
   try{await commitPayment(b,()=>{const oldRecord=clone(r);const lockedPaid=Number(b.paid)-bookingDelta(oldRecord)+bookingDelta(proposed);
    if(!Number.isSafeInteger(lockedPaid)||lockedPaid<0||(!allowReceiptOverRemaining()&&lockedPaid>b.amount))throw Error('تغير رصيد الحجز؛ يرجى مراجعة المدفوع قبل التصحيح.');
    Object.assign(r,{amount,date,note,direction:nextDirection,method,reference,tag,tagCode:security().tagCodes[nextClass],editedById:user().id,editedByName:user().name,editedAt:Date.now()});b.paid=lockedPaid;return {oldRecord,newRecord:clone(r)};},'edit',reason,r.id);closeWindow('myfntPaymentEditWindow');showToast('تم حفظ التعديل مع هوية المحرر في سجل مستقل');}catch(err){ozWarn(err.message);}
   finally{correctionPending=false;if(submit)submit.disabled=false;}
 }
 // RC91: الإلغاء نافذة مستقلة؛ يظهر السند والرصيد قبل طلب سبب الإلغاء، ولا يحفظ أي شيء قبل الاعتماد.
 function openVoidEditor(id){
  const r=paymentById(id),b=state.bookings.find(x=>x.id===r?.bookingId)||window.MyfntRepositories?.bookings?.get?.(r?.bookingId);
  if(!r||!b||r.status==='voided'||!canWrite('payments.write'))return;
  const form=q('myfntVoidForm');if(!form)return;
  form.reset();form.elements.paymentId.value=r.id;
  q('myfntVoidContext').textContent=`${b.name} · حجز #${b.bookingNo} · سند #${r.receiptNo||'—'} · ${textMoney(r.amount,b.currency)}`;
  openWindow('myfntPaymentVoidWindow');
 }
 async function voidPayment(id){if(voidPending.has(id)||!canWrite('payments.write'))return;const r=paymentById(id),b=state.bookings.find(x=>x.id===r?.bookingId);if(!r||!b||r.status==='voided')return;const form=q('myfntVoidForm');if(!form||String(form.elements.paymentId.value)!==String(id))return;const reason=String(form.elements.reason.value||'').trim();if(reason.length<6){showToast('يجب كتابة سبب الإلغاء (6 أحرف على الأقل)','warning');form.elements.reason.focus();return;}
   try{if(typeof window.MyfntCashboxControls?.assertDayOpen!=='function')throw Error('تعذر التحقق من إغلاق الصندوق؛ أعد فتح التطبيق');await window.MyfntCashboxControls.assertDayOpen({date:r.date,currency:b.currency,method:r.method});}catch(err){return showToast(err.message||'تعذر التحقق من إغلاق الصندوق','warning');}
   voidPending.add(id);
   try{
   if(Number(b.paid)-bookingDelta(r)<0||(!allowReceiptOverRemaining()&&Number(b.paid)-bookingDelta(r)>Number(b.amount)))return showToast('لا يمكن إلغاء السند مع وجود حركات لاحقة تعتمد على رصيده؛ راجع السندات أولًا','warning');
   try{await commitPayment(b,()=>{const oldRecord=clone(r);const oldDelta=bookingDelta(oldRecord);const lockedPaid=Number(b.paid)-oldDelta;
    if(!Number.isSafeInteger(lockedPaid)||lockedPaid<0||(!allowReceiptOverRemaining()&&lockedPaid>b.amount))throw Error('تغير الرصيد أثناء التأكيد؛ لا يمكن إلغاء السند دون مراجعة.');r.status='voided';r.voidReason=reason;r.voidedAt=Date.now();r.editedById=user().id;r.editedByName=user().name;b.paid=lockedPaid;return {oldRecord,newRecord:clone(r)};},'void',reason,r.id);closeWindow('myfntPaymentVoidWindow');showToast('تم إلغاء أثر الدفعة وحفظ سجل التدقيق');}catch(err){ozWarn(err.message);}
   }finally{voidPending.delete(id);}
 }
 async function printPayment(id){
   const scopeKey=()=>JSON.stringify([window.OzanScope?.read?.()?.companyId,window.OzanScope?.read?.()?.userId,window.OzanScope?.read?.()?.sessionId]);
   const owner=scopeKey(),popup=window.open('','_blank');if(popup)popup.opener=null;if(!popup){showToast('اسمح بنوافذ الطباعة المنبثقة','warning');return;}
   const guard=()=>{if(scopeKey()!==owner||popup.closed)throw Error('تغير الحساب أو أغلقت نافذة الطباعة');};
   try{let r=paymentById(id);if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.ensurePayment)r=await window.MyfntQuery.ensurePayment(id);guard();
   let b=state.bookings.find(x=>x.id===r?.bookingId);if(r&&!b&&window.MyfntQuery?.ensureBooking)b=await window.MyfntQuery.ensureBooking(r.bookingId);guard();if(!b||!r)throw Error('تعذر قراءة السند والحجز من قاعدة البيانات المحلية');
   const lines=[['الشركة',state.settings.company?.name||'مايفنت'],['العميل',b.name],['رقم الحجز',b.bookingNo],['رقم السند',r.receiptNo||'—'],['رقم الحركة',r.movementNo||'—'],['نوع الحركة',security()?.kind(r)==='forfeit'?'تحويل تأمين إلى إيراد دون قبض نقدي':direction(r)==='out'?'صرف / عليه':'قبض / له'],['طريقة الدفع',r.method==='voucher'?'سند':'كاش'],['المرجع',r.reference||'—'],['الوسم',r.tag||'—'],['تاريخ الحركة',r.date],['مبلغ الحركة',textMoney(r.amount,r.currency||b.currency)],['البيان',r.note||'—'],['الحالة',r.status==='voided'?'ملغى محاسبيًا':'فعّال'],['المحرر',r.editedByName||r.createdBy||'غير مسجل']];
   const company=window.MyfntRepositories?.settings?.get?.('company')||state.settings.company||{};
   const logo=await window.MyfntMedia?.companyLogoPrintUrl?.(company).catch(()=> '')||'';
   guard();popup.document.write('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>سند مالي</title><style>body{font:15px Arial;margin:24px;line-height:1.5}h1{color:#C4014D;font-size:22px}.brand{display:flex;align-items:center;gap:14px;border-bottom:2px solid #c4014d;padding-bottom:10px}.brand img{width:65px;height:65px;object-fit:contain}section>div{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding:6px}@media print{body{margin:12mm}}</style><header class="brand">'+(logo?`<img src="${esc(logo)}" alt="شعار الشركة">`:'')+'<h1>'+esc(company.name||'مايفنت')+' — سند مالي</h1></header><section>'+lines.map(([a,v])=>`<div><b>${esc(a)}</b><span>${esc(v)}</span></div>`).join('')+'</section></html>');popup.document.close();
   // ننتظر تحميل صورة الشعار قبل فتح الطباعة، ولا نعرّض النافذة لحظر popup بعد await.
   try{const img=popup.document.querySelector('.brand img');if(img)await Promise.race([img.decode(),new Promise(resolve=>setTimeout(resolve,900))]);}catch{}guard();try{popup.focus();popup.print();}catch(e){console.warn('[receipt print]',e)} }catch(e){try{popup.close();}catch{}showToast(e.message||'تعذر طباعة السند','warning');} }

 async function openPaymentRecord(id){try{return await previewMovement(id)===true;}catch(error){console.error('[movement preview]',error);showToast(error.message||'تعذر فتح معاينة الحركة','warning');return false;}}
 async function openCustomerRecord(id){let c=customerById(id);if(!c&&window.MyfntQuery?.ensureCustomer){try{await window.MyfntQuery.ensureCustomer(id);c=customerById(id);}catch(error){console.warn('[lazy customer open]',error);}}if(!c)return false;view.detailBookings=0;view.detailPayments=0;customerDetails(c.id);return true;}
 function init(){if(!startupRecoveryChecked)recover();audit=[];notes={};
   if(!recoveryBlocked){registerOpeningPayments();repairAudit();}
   else console.error('Finance recovery pending: automatic migrations and financial writes disabled');
   const skeleton=()=>`<div class="mf-skeleton-grid" aria-busy="true" aria-live="polite">${Array.from({length:4},()=>'<div class="mf-skeleton"><span></span><span></span><span></span></div>').join('')}</div>`;
   // RC90: أعطِ نافذة السندات / العملاء فرصة للظهور أولًا قبل كلفة قراءة الفهارس ورسم البطاقات.
   // بعد الانتقال مرة واحدة فقط، لا نؤجل التحقق المالي أو نعرض إحصاءات جزئية.
   // RC226: use the current window lifecycle, not a retired CSS transition event.
   // Read-only initial rendering starts after the shell, and resumes if covered.
   document.querySelectorAll('[data-myfnt-open]').forEach(btn=>btn.addEventListener('click',()=>{
     const w=btn.dataset.myfntOpen;
     if(!['myfntPaymentsWindow','myfntCustomersWindow'].includes(w))return;
     const host=q(w==='myfntPaymentsWindow'?'myfntPaymentsContent':'myfntCustomersContent');
     if(!host)return;
     openWindow(w,{prepare:()=>{host.innerHTML=skeleton();},afterOpen:()=>{
       void (w==='myfntPaymentsWindow'?renderPayments():renderCustomers());
     }});
   }));
   const handlePaymentButton=btn=>{if(btn.hasAttribute('data-mf-toggle-filters')){view.paymentFiltersOpen=!view.paymentFiltersOpen;renderPayments();return;}if(btn.hasAttribute('data-mf-clear-filters')){paymentFilters.direction='all';paymentFilters.period='all';paymentFilters.tag='all';paymentFilters.category='all';search='';status='active';view.paymentSort='newest';page=0;view.paymentFiltersOpen=false;renderPayments();return;}if(btn.hasAttribute('data-mf-finance-filter')){const key=btn.dataset.mfFinanceFilter;if(['direction','period','category','tag'].includes(key)){paymentFilters[key]=btn.dataset.mfFinanceValue;page=0;renderPayments();}return;}if(btn.hasAttribute('data-myfnt-cashbox-export'))exportCashboxStatement();else if(btn.hasAttribute('data-myfnt-new-payment'))openReceipt({useActive:false});else if(btn.dataset.myfntSettle)openSecuritySettlement(btn.dataset.myfntSettle);else if(btn.dataset.myfntEdit)openPaymentEditor(btn.dataset.myfntEdit);
     else if(btn.dataset.myfntVoid)openVoidEditor(btn.dataset.myfntVoid);else if(btn.dataset.myfntPreview)previewMovement(btn.dataset.myfntPreview);else if(btn.dataset.myfntPrint)printPayment(btn.dataset.myfntPrint);else if(btn.dataset.myfntImage)window.MyfntReceiptImage?.open(btn.dataset.myfntImage);
     else if(btn.dataset.myfntAudit)renderPaymentAudit(btn.dataset.myfntAudit);
     else if(btn.dataset.mfPager==='payments'){page=Number(btn.dataset.mfPage)||0;renderPayments({jumpToList:true});}
   };
   q('myfntPaymentsContent')?.addEventListener('click',e=>{const btn=e.target.closest('button');if(btn)handlePaymentButton(btn);});
   // تُنفّذ عمليات التعديل والإلغاء عبر المحرك المالي الأصلي؛ لا تُكتب حركة مالية من المعاينة.
   q('myfntMovementPreviewBody')?.addEventListener('click',e=>{
     const btn=e.target.closest('button');if(!btn)return;
     if(btn.hasAttribute('data-mf-preview-back')){closeWindow('myfntMovementPreviewWindow');return;}
     const id=btn.dataset.mfPreviewEdit||btn.dataset.mfPreviewVoid||btn.dataset.mfPreviewImage||btn.dataset.mfPreviewAudit;
     if(!id)return;
     if(btn.hasAttribute('data-mf-preview-edit')){closeWindow('myfntMovementPreviewWindow');openPaymentEditor(id);}
     else if(btn.hasAttribute('data-mf-preview-void')){closeWindow('myfntMovementPreviewWindow');openVoidEditor(id);}
     else if(btn.hasAttribute('data-mf-preview-image'))window.MyfntReceiptImage?.open(id);
     else if(btn.hasAttribute('data-mf-preview-audit')){closeWindow('myfntMovementPreviewWindow');renderPaymentAudit(id);}
   });
   let pTimer,cTimer;
   q('myfntPaymentsContent')?.addEventListener('input',e=>{if(e.target.id==='myfntPaymentSearch'){search=e.target.value;page=0;clearTimeout(pTimer);pTimer=setTimeout(()=>{if(q('myfntPaymentsWindow')?.classList.contains('is-open'))renderPayments({keepFocus:true});},230);}});
   q('myfntPaymentsContent')?.addEventListener('keydown',e=>{if(e.target.id==='myfntPaymentExactTag'&&e.key==='Enter'){e.preventDefault();paymentFilters.tag=e.target.value.trim()||'all';page=0;renderPayments();}});
   q('myfntPaymentsContent')?.addEventListener('change',e=>{if(e.target.id==='myfntPaymentStatus'){status=e.target.value;page=0;renderPayments();}if(e.target.id==='myfntPaymentSort'){view.paymentSort=e.target.value;page=0;renderPayments();}if(e.target.id==='myfntPaymentExactTag'){paymentFilters.tag=e.target.value.trim()||'all';page=0;renderPayments();}});
   q('myfntCustomersContent')?.addEventListener('input',e=>{if(e.target.id==='myfntCustomerSearch'){view.customerQuery=e.target.value;view.customerPage=0;clearTimeout(cTimer);cTimer=setTimeout(()=>{if(q('myfntCustomersWindow')?.classList.contains('is-open'))renderCustomers(view.customerQuery,{keepFocus:true});},230);}});
   q('myfntCustomersContent')?.addEventListener('change',e=>{
     if(e.target.id==='myfntCustomerSort'){view.customerSort=e.target.value;view.customerPage=0;renderCustomers();}
     if(e.target.id==='myfntCustomerBalanceCurrency'){view.customerBalanceCurrency=e.target.value;view.customerPage=0;renderCustomers();}
   });
   q('myfntCustomersContent')?.addEventListener('click',e=>{const btn=e.target.closest('button');if(!btn)return;if(btn.hasAttribute('data-mf-customer-export')){exportCustomersExcel(btn);return;}if(btn.dataset.myfntCustomer){view.detailBookings=0;view.detailPayments=0;customerDetails(btn.dataset.myfntCustomer);}if(btn.dataset.mfPager==='customers'){view.customerPage=Number(btn.dataset.mfPage)||0;renderCustomers(view.customerQuery,{jumpToList:true});}});
   q('myfntCustomerDetail')?.addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;
     if(t.id==='myfntCustomerSaveNote'){const next={...notes,[selectedCustomer]:q('myfntCustomerNote').value};notes=next;const c=customerById(selectedCustomer);if(c){c.notes=notes[selectedCustomer];Promise.resolve(window.MyfntLocal?.recordOne?.('customers',selectedCustomer,'update')).then(()=>showToast('تم حفظ ملاحظات العميل')).catch(e=>showToast(e.message||'تعذر حفظ الملاحظات','warning'));}}
     if(t.dataset.myfntViewBooking){const b=state.bookings.find(x=>x.id===t.dataset.myfntViewBooking);if(b)openPreview(b);}
     if(t.dataset.myfntPreview)previewMovement(t.dataset.myfntPreview);if(t.dataset.myfntSettle)openSecuritySettlement(t.dataset.myfntSettle);if(t.dataset.myfntPrint)printPayment(t.dataset.myfntPrint);if(t.dataset.myfntImage)window.MyfntReceiptImage?.open(t.dataset.myfntImage);if(t.dataset.myfntAudit)renderPaymentAudit(t.dataset.myfntAudit);if(t.dataset.myfntEdit)openPaymentEditor(t.dataset.myfntEdit);
     if(['detailPayments','detailBookings'].includes(t.dataset.mfPager)){view[t.dataset.mfPager]=Number(t.dataset.mfPage)||0;customerDetails(selectedCustomer,{jumpTo:t.dataset.mfPager});}
   });
   q('myfntPaymentEditForm')?.addEventListener('submit',editPayment);
   q('myfntVoidForm')?.addEventListener('submit',e=>{e.preventDefault();const id=e.currentTarget.elements.paymentId.value;if(!voidPending.has(id))voidPayment(id);});
   q('myfntSecuritySettlementForm')?.addEventListener('submit',submitSecuritySettlement);
   q('myfntSecuritySettlementForm')?.elements.kind.addEventListener('change',e=>{const method=q('myfntRefundMethodField');if(method)method.hidden=e.target.value!=='refund';
     const host=q('myfntSettlementReasonChips');if(host){const choices=e.target.value==='forfeit'?['خصم مقابل أضرار موثقة','تسوية مستحقات متفق عليها','تعويض وفق شروط العقد','اعتماد جزء من التأمين مقابل خسائر']:['إرجاع التأمين بعد انتهاء المناسبة','رد التأمين بعد فحص الموقع','رد المتبقي بعد التسوية','إرجاع التأمين حسب الاتفاق'];host.replaceChildren();for(const phrase of choices){const b=document.createElement('button');b.type='button';b.className='mf-settlement-chip';b.dataset.reason=phrase;b.textContent=phrase;host.appendChild(b);}}
   });
   q('myfntSettlementReasonChips')?.addEventListener('click',event=>{
     const chip=event.target.closest('[data-reason]'),note=q('myfntSecuritySettlementForm')?.elements.reason;if(!chip||!note)return;
     const phrase=chip.dataset.reason||'';const previous=note.value.trim();
     if(!previous.includes(phrase)){const next=[previous,phrase].filter(Boolean).join('، ');note.value=next.slice(0,note.maxLength>0?note.maxLength:160);note.dispatchEvent(new Event('input',{bubbles:true}));}
     chip.classList.add('is-selected');
   });
   q('myfntPaymentAuditBody')?.addEventListener('click',e=>{
     const btn=e.target.closest('[data-mf-pager="audit"]');if(!btn||btn.disabled)return;
     auditPage=Number(btn.dataset.mfPage)||0;renderPaymentAudit(selectedAuditReceipt,{jumpToList:true});
   });
   // Finance transactions checkpoint explicitly after a successful durable commit.
   // The finance-changed event remains a domain/UI event, not a second persistence trigger.
 }
 window.MyfntFinance={init,recoverBeforeLoad,isRecoveryBlocked:()=>recoveryBlocked,nextReceiptNumber,nextMovementNumber,
   reload:()=>{},reloadFromHydration:(nextNotes={})=>{notes={...nextNotes};audit=[];},
   postPayment,cancelBookingWithRefund,settleSecurityDeposit,commitInitialBooking,commitBookingCustomer,commitCustomerMigration,renderPayments,renderCustomers,activeReceipts,recordAudit,
   registerOpeningPayments,paymentTotals,printPayment,audit:()=>clone(audit),notes:()=>clone(notes),
   transaction:commitPayment,signedAmount:signed,pageSize:PAGE_SIZE,groups,openPaymentRecord,openCustomerRecord};
})();
