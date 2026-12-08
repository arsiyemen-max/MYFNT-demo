/* Myfnt RC29 — مركز مزامنة غير إتلافي، قراءة IDB+API عند الطلب فقط.
 * لا يشغّل عدادات في الخلفية، ولا يصفر cursor، ولا يعيد إنشاء أو حذف سجل.
 */
'use strict';
(()=>{
 const host=()=>document.getElementById('mfSyncCenterPanel');
 const esc=x=>String(x??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
 const recordLabel=x=>x?.payload?.catalog_no||window.MyfntActivityBanner?.businessNumber?.(x?.payload?.booking_no,x?.payload?.booking_no_snapshot,x?.payload?.receipt_no,x?.payload?.customer_no,x?.payload?.legacy_id,x?.entity_id)||'معرّف تقني في التفاصيل';
 const fmt=x=>x===undefined||x===null?'—':new Intl.NumberFormat('en-US').format(Number(x||0));
 const labels={companies:'الشركة',company_settings:'إعدادات الشركة',booking_packages:'الباقات',booking_types:'أنواع الحجوزات',company_cashboxes:'الصناديق',customers:'العملاء',bookings:'الحجوزات',payments:'الحركات والسندات',booking_audit:'سجل تعديل الحجوزات',payment_audit:'سجل تعديل السندات',calendar_blocks:'الأيام المميزة',alert_rules:'قواعد التنبيهات',sms_approvals:'موافقات الرسائل',sms_templates:'قوالب SMS',sms_messages:'رسائل SMS',users:'المستخدمون',plans:'الخطط',company_subscriptions:'الاشتراكات',subscription_requests:'طلبات الترقية',subscription_usage:'استهلاك الاشتراك',account_devices:'الأجهزة',account_sessions:'الجلسات',sms_wallets:'رصيد الرسائل',support_tickets:'الدعم الفني',company_backups:'النسخ الاحتياطية',notifications:'إشعارات محلية',notification_jobs:'مهام التنبيه المحلية',cashbox_controls:'رقابة الصندوق المحلية',sync_conflicts:'تعارضات الجهاز',error_logs:'سجل أخطاء الجهاز',sync_queue:'طابور المزامنة',entity_tombstones:'علامات الحذف',local_meta:'بيانات حالة الجهاز',outbox:'الطابور القديم',snapshots:'لقطات الطوارئ',company_logos:'شعارات الشركات',company_public_numbers:'معرفات الشركات',adoption_sessions:'جلسات الاعتماد',adoption_records:'صفوف الاعتماد',sync_idempotency:'أوامر اعتمدت خادميًا',sync_change_log:'سجل تغييرات الخادم',admin_actions:'سجل قرارات الإدارة',admin_operation_ids:'منع تكرار قرارات الإدارة',account_deletion_requests:'طلبات الحذف',registration_requests:'طلبات تسجيل الشركات',primary_device_events:'سجل الجهاز الرئيسي',message_bundle_requests:'طلبات باقات الرسائل',sms_gateway_delivery_logs:'سجل بوابة SMS العام',system_event_logs:'سجل أحداث النظام العام'};
 Object.assign(labels,Object.fromEntries(Object.entries(window.MyfntLocal?.entityRegistry||{}).map(([k,v])=>[k,v.label])));labels.catalog_sync_checkpoints='نقاط استعادة الكتالوج';
 const isCatalog=x=>['products','addons','booking_items'].includes(typeof x==='string'?x:x?.entity_type)||String(x?.source||'').startsWith('catalog_');
 const modes={catalog_delta:'مزامنة الكتالوج التفاضلية',delta:'Push / Pull تفاضلي',bootstrap:'تحميل أولي',server:'Laravel فقط',server_global:'خطة عامة',adoption_metadata:'اعتماد وصف النسخة',device_local:'محلي (لا يُزامن تلقائيًا)',device_runtime:'تشغيل محلي فقط'};
 const safeTable=t=>Object.prototype.hasOwnProperty.call(labels,t)?t:'';
 let catalogScopeKey="",busy=false,sampling=false,retrying=false,view=null,local={},queue=[],conflicts=[],checked=new Set(),focus='all',sampleState={},sampleInfo={};
 let detailId='',operationEvidence=new Map(),checking=new Set(),actionBusy=false;
 let showDismissed=false,advanced=false,rejectedEditor=null;
 const grouped=()=>{const groups=new Map();for(const c of queue){if((isCatalog(c)&&!(c.entity_type==='booking_items'&&(c.creation_details_contract===1||c.detail_edit_contract===1)))||!c.transaction_id||!['pending','sending','failed','conflict','review_held'].includes(c.status))continue;if(!groups.has(c.transaction_id))groups.set(c.transaction_id,[]);groups.get(c.transaction_id).push(c);}return [...groups].reverse();};
 const canResolve=rows=>!rows.some(c=>c.entity_type==='booking_items'||c.creation_details_contract!=null||c.detail_edit_contract!=null)&&rows.some(c=>c.entity_type==='bookings'&&c.base_version===0&&c.operation==='upsert')&&rows.every(c=>c.status==='failed'&&c.retryable===false&&c.last_error_code==='PACKAGE_DATE_OCCUPIED');
 const canResolvePayment=rows=>rows.length===2&&rows.some(c=>c.entity_type==='payments'&&c.operation==='create')&&rows.some(c=>c.entity_type==='payment_audit')&&rows.every(c=>c.status==='failed'&&c.retryable===false&&c.base_version===0&&c.last_error_code==='INVALID_BOOKING_BALANCE'&&Number(c.last_http_status)===409);
 const issueGroup=g=>g.some(c=>['failed','conflict','review_held'].includes(c.status));
 const prioritizedCatalogGroups=groups=>{const issues=groups.filter(issueGroup).reverse(),ordinary=groups.filter(g=>!issueGroup(g)).slice(-40).reverse();return [...issues,...ordinary];};
 const canResolveCatalog=rows=>rows.length===1&&['products','addons'].includes(rows[0].entity_type)&&!rows[0].transaction_id&&rows[0].status==='failed'&&rows[0].retryable===false&&rows[0].base_version===0&&['CATALOG_PRODUCTS_LIMIT_REACHED','CATALOG_ADDONS_LIMIT_REACHED'].includes(rows[0].last_error_code);
 const FINANCIAL_TYPES=new Set(['bookings','payments','booking_audit','payment_audit']);
 const FATAL_CODES=new Set(['AUDIT_PARENT_NOT_FOUND','VERSION_CONFLICT','BOOKING_HAS_PAYMENTS','REFUND_REQUIRED_BEFORE_CANCELLATION','INVALID_BOOKING_BALANCE','INVALID_CASHBOX','PAYMENT_RELATION_MISMATCH','OP_ID_REUSED','ADOPTION_REVIEW_REQUIRED','SMS_PHONE_REQUIRED','INVALID_COMMAND']);
 // لا نعيد تجهيز أمور قد تتضمن صكًا ماليًا أو رفضًا تعاقديًا/محاسبيًا.
 const canRetry=x=>{
  if(!x||isCatalog(x)||String(x.status)!=='failed'||x.retryable!==true||FINANCIAL_TYPES.has(String(x.entity_type||'')))return false;
  const code=String(x.last_error_code||'').toUpperCase(),status=Number(x.last_http_status||0);
  return !FATAL_CODES.has(code)&&(status===0||status===408||status===429||status>=500);
 };
 const visibleQueue=()=>queue.filter(x=>!isCatalog(x)&&!x.transaction_id&&['pending','sending','failed','conflict','review_held'].includes(String(x.status))&&(focus==='all'||String(x.entity_type)===focus)).slice(-40).reverse();
 const api=route=>window.OzanApi?.request?.(route,{method:'GET'});
 let statusMessage='',statusBad=false,serverAudit=null,catalogAuditInfo=null;
 const show=(s,bad=false)=>{statusMessage=String(s);statusBad=bad;for(const el of host()?.querySelectorAll('[data-mfsc-status]')||[]){el.textContent=statusMessage;el.dataset.bad=bad?'1':'0';}};
 const scope=()=>window.OzanScope?.read?.();
 const isShown=()=>host()?.closest('.window')?.classList.contains('is-open');
 async function countLocal(){
  const db=await window.MyfntLocal?.open?.(),s=scope();if(!db||!s?.companyId)return {};
  const company=await window.MyfntLocal.uuidFor('companies',s.companyId),names=Object.keys(labels).filter(x=>db.objectStoreNames.contains(x));
  if(!names.length)return {};
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(names,'readonly'),out={};
   for(const name of names){
    const store=tx.objectStore(name);
    if(name==='companies'){const r=store.get(company);r.onsuccess=()=>{out[name]=r.result?1:0;};continue;}
    if(!store.indexNames.contains('company_id')){out[name]=null;continue;}
    const r=store.index('company_id').count(company);r.onsuccess=()=>{out[name]=r.result;};
   }
   tx.oncomplete=()=>resolve(out);tx.onerror=()=>reject(tx.error||Error('فشل فحص IndexedDB'));
  });
 }
 function queues(){
  const states={pending:0,sending:0,failed:0,conflict:0,review_held:0};
  const per={};for(const q of queue){const type=String(q.entity_type||'other'),status=String(q.status||'');
   if(!per[type])per[type]={pending:0,sending:0,failed:0,conflict:0,review_held:0};
   if(status in states){states[status]++;per[type][status]++;}
  }return {states,per};
 }
 function rowHtml(t,s,q){
  const localCount=Object.prototype.hasOwnProperty.call(local,t)?local[t]:null;
  const count=s?.count,per=q.per[t]||{};
  const issue=Number(per.failed||0)+Number(per.conflict||0)+Number(per.review_held||0);
  const stat=(title,value,cls='')=>`<div class="mfsc-table-stat ${cls}"><small>${title}</small><b>${value}</b></div>`;
  return `<article class="mfsc-table-card"><header><strong>${esc(labels[t]||t)}</strong><small>${esc(modes[s?.mode]||(isCatalog(t)?modes.catalog_delta:'محلي فقط'))}</small></header>
   <div class="mfsc-table-stats">${stat('الجهاز',localCount===null?'—':fmt(localCount))}${stat('Laravel',count===null||count===undefined?'—':fmt(count))}${stat('انتظار',fmt(Number(per.pending||0)+Number(per.sending||0)))}${stat('أخطاء',fmt(issue),issue?'mfsc-issue':'')}</div>${isCatalog(t)?`<small>أحداث خادمية مسجلة: ${view?fmt(view.data?.change_log_by_table?.[t]||0):'—'} (ليست عدد الإقرارات)</small>`:''}
   <div class="mfsc-actions"><button type="button" data-mfsc-focus="${esc(t)}">تفاصيل</button><button type="button" data-mfsc-sample="${esc(t)}" ${s?.available&&s?.row_audit_supported===true&&s?.comparable===true&&localCount!==null?'':'disabled'}>فحص عينات</button></div></article>`;
 }
 function groupedCards(){
  const groups=grouped();if(!groups.length)return '';
  return `<section class="mfsc-block"><h4>معاملات الحجوزات والسندات (${groups.length})</h4><div class="mfsc-items">${groups.map(([tid,rows])=>{
   const b=rows.find(c=>c.entity_type==='bookings'),p=b?.payload||{},pay=rows.find(c=>c.entity_type==='payments'),isReview=canResolve(rows),failed=rows.find(c=>c.status==='failed'||c.status==='conflict'||c.status==='review_held');
   const label=isReview?'تعارض في موعد الحجز':failed?(window.MyfntSyncFailure?.describe?.(failed)?.title||failed.last_error_code||'تحتاج مراجعة'):rows.some(c=>c.status==='sending')?'جارٍ اعتماد المعاملة':'بانتظار المزامنة';
   const editing=rejectedEditor?.tid===tid?rejectedEditor:null;
   return `<article class="mfsc-recovery-item" data-state="${failed?'failed':'pending'}"><div class="mfsc-recovery-top"><b>${esc(label)}</b><small>${rows.length} سجلات · معاملة واحدة</small></div>
   <p>${esc(p.customer_name_snapshot||'')} ${p.booking_no?'· حجز '+esc(p.booking_no):''} ${p.event_date?'· '+esc(p.event_date):''} ${p.package_name_snapshot?'· '+esc(p.package_name_snapshot):''}</p>
   ${pay?`<small>سند مرتبط: ${esc(pay.payload?.receipt_no||'')} · ${fmt(Number(pay.payload?.amount_minor||0)/100)} ${esc(pay.payload?.currency||'')}</small>`:''}
   ${failed?.atomic_catalog_reference?`<p class="mfsc-note mfsc-issue">المرجع المتسبب: ${esc(failed.atomic_catalog_reference.name||failed.atomic_catalog_reference.id||'')} · ${esc(failed.atomic_catalog_reference.code||failed.last_error_code||'')}</p>`:''}
   ${window.MyfntSync?.isCatalogRecoveryGroup?.(rows)?`<div class="mfsc-actions"><button type="button" data-mfsc="review-mixed-catalog" data-tid="${esc(tid)}">فحص المراجع والإقرار الخادمي</button><button type="button" class="primary-btn" data-mfsc="recover-mixed-catalog" data-tid="${esc(tid)}">استعادة المعاملة كاملة</button></div>`:''}
   ${canResolvePayment(rows)?`<div class="mfsc-actions"><button type="button" data-mfsc="repair-payment" data-tid="${esc(tid)}">تصحيح مبلغ السند المرفوض</button><button type="button" data-mfsc="inspect-payment-discard" data-tid="${esc(tid)}">فحص الحذف النهائي</button><button type="button" class="mfsc-danger" data-mfsc="discard-creation" data-tid="${esc(tid)}">حذف السند غير المعتمد نهائيًا</button></div>`:''}${isReview?`<p class="mfsc-note">لم يُعتمد الحجز. غيّر الموعد أو الباقة، أو احذف الإنشاء غير المعتمد بعد تحقق الخادم.</p><div class="mfsc-actions"><button class="primary-btn" type="button" data-mfsc="open-rejected" data-tid="${esc(tid)}"><i class="fa-solid fa-pen"></i> تعديل الحجز</button><button type="button" class="mfsc-danger" data-mfsc="open-rejected" data-tid="${esc(tid)}">حذف الحجز غير المعتمد</button></div>`:failed?'<p class="mfsc-note">محفوظة للمراجعة. لا يُسمح بحذف سجل منفرد أو تجاوز اعتماد مالي. اختر مزامنة الآن لاسترجاع الإقرار إن وجد.</p>':''}
   ${editing?`<div class="mfsc-recovery-detail"><b>الموعد والباقة</b><small>الإجمالي المتفق عليه والمدفوع ورقم الحجز والسند لا تتغير.</small><label>التاريخ<input type="date" data-mfsc-rejected-date value="${esc(editing.booking.event_date)}"></label><label>الباقة<select data-mfsc-rejected-package>${editing.packages.map(p=>`<option value="${esc(p.id)}" ${p.id===editing.booking.package_id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>
   ${editing.occupied.length?`<div class="mfsc-note">الحجز الآخر على الجهاز: ${editing.occupied.map(r=>`<button type="button" data-mfsc="view-occupied" data-booking="${esc(r.legacy_id||r.id)}">${esc(r.booking_no)} · ${esc(r.customer_name_snapshot||'عرض الحجز')}</button>`).join(' ')}</div>`:'<small>لا يوجد حجز آخر في اللقطة المحلية؛ سيعيد الخادم فحص الموعد عند الإرسال.</small>'}
   <div class="mfsc-actions"><button type="button" class="primary-btn" data-mfsc="apply-rejected" data-tid="${esc(tid)}">حفظ وإعادة المزامنة</button><button type="button" class="mfsc-danger" data-mfsc="delete-rejected" data-tid="${esc(tid)}" ${editing.deleteBlocked?'disabled':''}>حذف الحجز غير المعتمد</button><button type="button" data-mfsc="close-rejected">إغلاق</button></div>${editing.deleteBlocked?`<small>${esc(editing.deleteBlocked)}</small>`:''}<p class="mfsc-status" data-mfsc-status role="status" data-bad="${statusBad?1:0}">${esc(statusMessage)}</p></div>`:''}</article>`;
  }).join('')}</div></section>`;
 }
 function catalogCards(){
  const rows=queue.filter(x=>isCatalog(x)&&!(x.entity_type==='booking_items'&&x.transaction_id&&(x.creation_details_contract===1||x.detail_edit_contract===1))&&['pending','sending','failed','conflict','review_held'].includes(x.status));
  const groups=new Map();for(const r of rows){const k=r.transaction_id||r.id;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
  const evidence=conflicts.filter(x=>isCatalog(x)&&x.status==='open');
  return `<section class="mfsc-block"><h4>مزامنة الأصناف والإضافات · ${groups.size} عملية/مجموعة</h4><p class="mfsc-note">مسار مستقل عن السندات. الإقرار والتسوية من محرك الكتالوج فقط.</p><div class="mfsc-actions"><button type="button" data-mfsc="catalog-review">مراجعة مزامنة الكتالوج</button><button type="button" data-mfsc="catalog-audit">حساب الأصناف الفعلية</button><button type="button" data-mfsc="export-operational-catalog">تصدير الكتالوج غير المحذوف</button></div>${catalogAuditInfo?.inventory?`<p class="mfsc-note">${["products","addons"].map(t=>`${esc(labels[t])}: ${fmt(catalogAuditInfo.inventory[t].active)} نشط · ${fmt(catalogAuditInfo.inventory[t].disabled)} معطل · ${fmt(catalogAuditInfo.inventory[t].deleted)} محذوف محفوظ للتاريخ فقط`).join(" | ")}</p>`:""}${prioritizedCatalogGroups([...groups.values()].filter(g=>focus==='all'||g.some(x=>x.entity_type===focus))).map(g=>`<article class="mfsc-recovery-item"><b>${g[0].transaction_id?'مجموعة ذرية':'عملية منفردة'} · ${g.length} سجل</b>${g.map(r=>`<div class="mfsc-item"><b>${esc(labels[r.entity_type])} · ${esc(r.status)}</b><small>${esc(r.operation)} · الإصدار الأساسي ${fmt(r.base_version)} · محاولات ${fmt(r.attempts)} · ${esc(r.last_error_code||'')}</small><small>${esc(r.payload?.catalog_no||'')} ${esc(r.payload?.name||'')} · ${esc(r.entity_id||'')}</small></div>`).join('')}${canResolveCatalog(g)?`<div class="mfsc-actions"><button type="button" data-mfsc="inspect-catalog-rejection" data-tid="${esc(g[0].id)}">فحص إمكانية الاستبعاد</button><button type="button" data-mfsc="retry-catalog-quota" data-tid="${esc(g[0].id)}">إعادة المحاولة بعد توفير سعة</button><button type="button" class="mfsc-danger" data-mfsc="discard-creation" data-tid="${esc(g[0].id)}">استبعاد الإنشاء غير المعتمد</button></div>`:issueGroup(g)?`<p class="mfsc-note">لا ينطبق مسار حذف الإنشاء الجديد على هذه المجموعة؛ صدّر تشخيص الحارس لمعرفة المانع.</p>${g.length===1&&!g[0].transaction_id&&['products','addons'].includes(g[0].entity_type)?`<button type="button" data-mfsc="inspect-catalog-rejection" data-tid="${esc(g[0].id)}">فحص سبب منع الاستبعاد</button>`:''}`:''}</article>`).join('')}<small>تعارضات الكتالوج المسجلة: ${evidence.length} · جميع المرفوضة وأحدث 40 مجموعة عادية.</small></section>`;
 }
 function render(){
  const el=host();if(!el)return;const toolsExpanded=el.querySelector('details.mfsc-tools')?.open===true;
  const sv=view?.data||{},tables=sv.tables||{},q=queues();
  const all=[...new Set([...Object.keys(tables),...Object.keys(local),...Object.keys(q.per)])].filter(safeTable);
  let chosen=all.filter(t=>focus==='all'||t===focus);
  const outstanding=queue.filter(x=>['pending','sending','failed','conflict','review_held'].includes(String(x.status)));
  const filtered=visibleQueue();
  const allowedIds=new Set(filtered.map(x=>String(x.id||'')));checked=new Set([...checked].filter(x=>allowedIds.has(x)));
  const selected=filtered.filter(x=>checked.has(String(x.id||''))&&canRetry(x));
  const issueCount=new Set(queue.filter(x=>(['conflict','review_held'].includes(x.status)||x.status==='failed'&&x.retryable===false)).map(x=>x.transaction_id||x.id)).size;
  const summary=`<div class="mfsc-stats"><div><b>${fmt(local.bookings)}</b><small>حجوزات هذا الجهاز</small></div><div><b>${fmt(tables.bookings?.count)}</b><small>حجوزات الخادم</small></div><div><b>${fmt(q.states.pending+q.states.sending)}</b><small>أوامر قيد الإرسال</small></div><div><b>${fmt(issueCount)}</b><small>معاملات تحتاج مراجعة</small></div></div>`;
  el.innerHTML=`<header class="mfsc-head"><h3>حالة المزامنة</h3><small>${!navigator.onLine?'تعمل دون إنترنت — محفوظ على الجهاز':(['unverified','server-unavailable','rate-limited'].includes(window.MyfntConnectivity?.status?.()?.state))?'تعذر الاتصال بالخادم مؤقتًا — العمليات المحلية محفوظة':q.states.conflict+q.states.review_held+conflicts.filter(c=>c.status==='open').length||queue.some(c=>c.status==='failed'&&c.retryable===false)?'توجد بيانات تحتاج مراجعة':outstanding.length?'تغييرات محفوظة تنتظر اعتماد الخادم':'لا توجد عمليات محلية معلقة'}</small></header>
   <div class="mfsc-actions"><button type="button" data-mfsc="sync" class="primary-btn">مزامنة العمليات المؤهلة</button><button type="button" data-mfsc="inspect-queue-guard">فحص أسباب توقف الطابور</button><button type="button" data-mfsc="export-queue-guard">تصدير تشخيص الحارس</button><button type="button" data-mfsc="toggle-advanced">${advanced?'إخفاء التفاصيل':'التفاصيل المتقدمة'}</button></div>${groupedCards()}${catalogCards()}<div class="mfsc-advanced" ${advanced?'':'hidden'}>
   ${summary}<section class="mfsc-block"><h4>تشخيص الكتالوج</h4><p class="mfsc-note">تهيئة الكتالوج: ${esc(({ready:"معتمدة",disabled:"غير مطلوبة وفق السياسة",pending:"بانتظار الاستكمال",downloading:"جارٍ التنزيل",checking:"جارٍ التحقق"})[window.MyfntCatalogSync?.status?.()?.phase]||"بانتظار التحقق")} ${esc(window.MyfntCatalogSync?.status?.()?.code||"")}</p><p class="mfsc-note">${(()=>{const m=window.MyfntMedia?.catalogMediaStatus?.();return !m?.enabled?'صور الكتالوج: غير مفعلة':!m.scanned?'صور الكتالوج: بانتظار فحص التخزين المحلي':`صور الكتالوج: ${fmt(m.verified)} / ${fmt(m.references)} مؤكدة محليًا · ${fmt(m.pending)} قيد التحقق · ${fmt(m.retry)} بانتظار إعادة المحاولة`;})()}</p><p class="mfsc-note">مؤشر الخادم: ${esc(sv.catalog?.checkpoint?.last_sequence??'—')} · بداية التاريخ: ${esc(sv.catalog?.checkpoint?.floor_sequence??'—')} · مؤشر الجهاز: ${esc(catalogAuditInfo?.cursor??'—')}</p><p class="mfsc-note">${sv.catalog?.audit?`الخادم: ${fmt(sv.catalog.audit.checked_items)} تفاصيل مفحوصة · مجموع ملاحظات العلاقات والأسعار ${fmt(Object.entries(sv.catalog.audit).filter(([k])=>k!=='checked_items').reduce((a,[,v])=>a+Number(v||0),0))}`:'فحص علاقات الخادم غير متاح بعد.'}</p><p class="mfsc-note">${catalogAuditInfo?`فُحص ${fmt(catalogAuditInfo.checkedItems)} من التفاصيل · ${catalogAuditInfo.truncated?'عينة غير مكتملة':catalogAuditInfo.ok?'لا ملاحظات في النطاق المفحوص':'توجد ملاحظات'} · أخطاء العلاقات والأسعار ${fmt(Object.values(catalogAuditInfo.errors||{}).reduce((a,b)=>a+b,0))} · دليل مراجعة ${catalogAuditInfo.reviewPresent?'موجود':'غير موجود'}`:'الفحص المحلي عند الطلب فقط.'}</p><button type="button" data-mfsc="catalog-audit">فحص الكتالوج والعلاقات</button></section>${window.__myfntFinancialReconciliation?.status==='LOCAL_LEDGER_MISMATCH'?`<p class="mfsc-note mfsc-issue">يوجد ${fmt(window.__myfntFinancialReconciliation.count)} فرق مالي محلي يحتاج تحققًا؛ لا تعد إصدار سند.</p>`:Number(window.__myfntFinancialReconciliation?.checkpointCount||0)?`<p class="mfsc-note">رصيد التحقق الخادمي المحفوظ لم يتطابق بعد مع السندات المحلية (${fmt(window.__myfntFinancialReconciliation.checkpointCount)}). اضغط «مزامنة الآن» للتحقق؛ لا يعد ذلك تدقيقًا مباشرًا للخادم.</p>`:''}<div class="mfsc-actions"><button type="button" data-mfsc="refresh">تحديث الإحصاءات</button></div><details class="mfsc-tools" ${toolsExpanded?'open':''}><summary>أدوات الفحص والاستعادة</summary><div class="mfsc-actions">
   <button type="button" data-mfsc="financial-audit">فحص دفتر الخادم${serverAudit?.next_after?' — الصفحة التالية':''}</button>
   <button type="button" data-mfsc="recovery">فحص إمكانية الاستعادة</button>
   <button type="button" data-mfsc="export">حفظ أدلة العمليات المعلقة</button>
   <button type="button" data-mfsc="legacy">مراجعة التعارضات المتقدمة</button></div></details>
   <p class="mfsc-note">إذا ظهر فرق في الرصيد، اختر «مزامنة الآن» ولا تُصدر سندًا بديلًا. ${q.states.review_held?`${fmt(q.states.review_held)} عملية محفوظة للمراجعة؛ لم تُحذف ولن تُرسل. تبعياتها فقط تبقى محمية.`:''} الأرقام ليست دائمًا متطابقة: الأرشيف والبيانات غير المحمّلة على الجهاز قد يختلفان. عدد الطابور لا يمثل إجمالي العمليات الناجحة تاريخيًا. لا يُنزل هذا المركز كل الحجوزات.</p>
   <section class="mfsc-block"><h4>الجداول وحالة البيانات</h4><label for="mfscFilter">تصفية حسب الجدول</label><select id="mfscFilter"><option value="all">جميع الجداول</option>${all.map(t=>`<option value="${esc(t)}" ${focus===t?'selected':''}>${esc(labels[t]||t)}</option>`).join('')}</select><div class="mfsc-tablecards">${chosen.map(t=>rowHtml(t,tables[t],q)).join('')||'<p class="mfsc-note">لا توجد إحصاءات متاحة.</p>'}</div></section>
   <div class="mfsc-block" id="mfscOperations"><h4>العمليات المعلقة والتعارضات ${focus==='all'?'':'— '+esc(labels[focus]||focus)}</h4>

     ${filtered.some(canRetry)?`<div class="mfsc-actions"><button type="button" data-mfsc="selectfailed">تحديد الفاشلة القابلة للإعادة</button><button type="button" data-mfsc="retry" ${selected.length&&!retrying?'':'disabled'}>تجهيز المحددة للمحاولة (${selected.length})</button></div>`:''}
     <div class="mfsc-items">${filtered.length?filtered.map(x=>{
       const id=String(x.id||''),status=String(x.status||''),retry=canRetry(x);
       const info=window.MyfntSyncFailure?.describe?.(x)||{title:x.last_error_code||'تحتاج مراجعة',solution:'راجع السجل',category:'unknown'};
       const evidence=operationEvidence.get(id),isDetail=detailId===id;
       const opId=String(x.op_id||x.id||'');
       const verified=evidence?.state==='confirmed';
       const is422=status==='failed'&&x.retryable===false&&Number(x.last_http_status)===422;
       return `<div class="mfsc-recovery-item" data-state="${esc(status)}">
         <div class="mfsc-recovery-top"><b>${esc(labels[x.entity_type]||x.entity_type)} · ${esc(status==='review_held'?'محفوظ للمراجعة':status==='failed'?(x.local_ack?'معتمد خادميًا · ينتظر تثبيتًا':x.retryable?'ينتظر إعادة المحاولة':'مرفوض'):status==='conflict'?'تعارض':status==='pending'?'ينتظر':'جارٍ الإرسال')}</b>
         <small>${esc(recordLabel(x))}</small></div>
         <p class="mfsc-recovery-reason">${esc(info.title)}${x.last_http_status?' · HTTP '+esc(x.last_http_status):''}</p>
         <div class="mfsc-actions"><button type="button" data-mfsc-detail="${esc(id)}">${isDetail?'إخفاء التفاصيل':'السبب والإجراءات'}</button>
         <button type="button" data-mfsc-verify="${esc(id)}" ${checking.has(id)?'disabled':''}>${checking.has(id)?'جارٍ التحقق':'فحص اعتماد Laravel'}</button>
         <button type="button" data-mfsc-copy="${esc(id)}">نسخ التقرير المختصر</button>
         ${retry?`<label class="mfsc-pick"><input type="checkbox" data-mfsc-pick="${esc(id)}" ${checked.has(id)?'checked':''}> إعادة محاولة آمنة</label>`:''}</div>
         ${isDetail?`<div class="mfsc-recovery-detail"><div><b>السبب:</b> ${esc(info.solution)}</div>
         <div><b>رمز الخطأ:</b> ${esc(info.code||x.last_error_code||'—')}</div>
         <div><b>معرّف العملية:</b> <code dir="ltr">${esc(opId)}</code></div>
         ${x.last_dependency?`<div><b>الأصل المطلوب:</b> ${esc(x.last_dependency.entity_type||'')} · ${esc(x.last_dependency.entity_id||'')}</div>`:''}
         <div><b>إقرار Laravel:</b> ${esc(verified?'موجود ومعتمد':evidence?.state==='unconfirmed'?'لا يوجد إقرار مسجل حاليًا، لا يثبت فقد الطلب':'لم يُفحص بعد')}</div>
         ${verified&&['failed','conflict','review_held'].includes(status)?`<button type="button" data-mfsc-confirm="${esc(id)}" class="primary-btn">مطابقة الإقرار وإنهاء انتظار العملية</button><p class="mfsc-status" data-mfsc-status role="status" aria-live="polite" data-bad="${statusBad?1:0}">${esc(statusMessage)}</p>`:''}
         ${is422&&evidence?.state==='unconfirmed'?`<button type="button" data-mfsc-hold="${esc(id)}">نقل الطلب المرفوض للمراجعة (لا حذف)</button>`:''}
         ${is422&&x.entity_type==='bookings'&&String(x.last_error_code)==='REFUND_REQUIRED_BEFORE_CANCELLATION'?`<button type="button" data-mfsc-keep="${esc(id)}" class="primary-btn">تسوية الإلغاء بالخادم · الاحتفاظ بالمدفوع</button>`:''}
         ${status==='review_held'?'<small>مراجعة محفوظة: لن يعاد إرسال الطلب. السجل والدفعات محفوظة، ولا تُستبدل تلقائيًا.</small>':''}
         </div>`:''}</div>`;
     }).join(''):'<p>لا توجد عمليات غير منتهية ضمن نطاق العرض.</p>'}</div>
     ${outstanding.filter(x=>!isCatalog(x)&&!x.transaction_id).length>filtered.length?'<small>يعرض حتى 40 سجلًا من أحدث العمليات ذات الحالة غير المنتهية. بقية السجلات لم تُحذف.</small>':''}
   </div><div class="mfsc-block"><h4>تعارضات محفوظة للمراجعة (${conflicts.filter(x=>!isCatalog(x)&&x.status==='open').length})</h4>
     <p class="mfsc-note">تظل المزامنة تستقبل السجلات المستقلة. لا يعني التعارض حذفًا أو فقدانًا للدفعات.</p>
     <p class="mfsc-note">يمكن إخفاء التعارض التاريخي بعد حفظ الدليل. لن يحذف ذلك السند أو الحجز أو طلب المزامنة، ولن يعتمد أي حركة مالية. إذا بقي السبب فسيظهر تعارض جديد عند تحديث لاحق.</p>
     <div class="mfsc-actions"><button type="button" data-mfsc="toggle-dismissed">${showDismissed?'إخفاء المؤرشفة':'عرض التعارضات المغلقة'}</button></div>
     <div class="mfsc-items">${conflicts.filter(x=>!isCatalog(x)&&(x.status==='open'||(showDismissed&&x.status==='dismissed_user'))).slice(0,40).map(x=>`<div class="mfsc-item"><span><b>${esc(labels[x.entity_type]||x.entity_type)} · ${esc(x.last_error_code||'تعارض يحتاج مراجعة')}</b><small>${esc(x.error||x.message||'لم تتحدد تفاصيل التعارض')} · ${esc(recordLabel(x))}</small><small>${x.status==='dismissed_user'?'مغلق من العرض مع الاحتفاظ بالدليل':esc(String(x.source||'تعارض محفوظ'))}</small></span>${x.status==='open'&&!['v2_group_deferred','pull_deferred_rc81'].includes(x.source)?`<button type="button" data-mfsc-dismiss="${esc(String(x.id||''))}">إغلاق التعارض</button>`:''}</div>`).join('')||'<p>لا توجد تعارضات بهذه الحالة.</p>'}</div>
   </div><div class="mfsc-block"><h4>فحص عينات المعرفات (قراءة فقط)</h4><p class="mfsc-note">لن تعتبر المقارنة السجل مفقودًا بشكل مؤكد؛ البيانات قد تكون خارج النطاق المحمّل. لا تُعد تشغيل فحص الجدول بعد نهايته إلا بزر إعادة الفحص.</p><button type="button" data-mfsc="sample-reset" ${focus==='all'?'disabled':''}>بدء فحص الجدول من البداية</button><progress id="mfscProgress" max="100" value="0" hidden></progress><p id="mfscSample">${esc(sampleInfo[focus]||'اختر «فحص عينات» بجانب الجدول. نقارن أول دفعة محدودة من معرفات الخادم مع IndexedDB، دون تعديل بيانات الجهاز أو مؤشر Pull.')}</p></div>
   <div class="mfsc-block"><h4>سجل نشاط Laravel</h4><button type="button" data-mfsc="history">عرض آخر 30 تغييرًا</button><div id="mfscHistory"></div></div>
   </div><p class="mfsc-status" id="mfSyncCenterStatus" data-mfsc-status role="status" aria-live="polite" data-bad="${statusBad?1:0}">${esc(statusMessage)}</p>`;
 }
 async function refresh(){
   if(busy)return;busy=true;
   try{
     const before=scope();if(!before?.companyId)throw Error('لا توجد شركة محلية نشطة');const key=before.companyId+'|'+before.sessionId;if(key!==catalogScopeKey){catalogScopeKey=key;catalogAuditInfo=null;serverAudit=null;detailId='';rejectedEditor=null;sampleState={};sampleInfo={};operationEvidence.clear();local={};queue=[];conflicts=[];view=null;focus='all';}
     const data=await Promise.all([countLocal(),window.MyfntLocal.queue(),window.MyfntLocal.conflicts({status:null})]);
     if(scope()?.companyId!==before.companyId||scope()?.sessionId!==before.sessionId)throw Error('تغيرت الجلسة');
     [local,queue,conflicts]=data;view=null;checked.clear();render();
     if(navigator.onLine&&before.serverVerified&&advanced){try{const remote=await api('/sync/inspector');if(scope()?.companyId!==before.companyId||scope()?.sessionId!==before.sessionId)return;view=remote;render();}catch(e){show('تعذر فحص الخادم؛ البيانات المحلية معروضة.',true);}}
   }catch(e){show('تعذر الفحص: '+String(e.message||e),true);}
   finally{busy=false;}
 }
 async function sampleTable(table){
   if(!safeTable(table)||sampling)return;
   const state=sampleState[table]||{cursor:null,finished:false,pages:0,checked:0,missing:0,versions:0};
   if(state.finished){show(`انتهى فحص ${labels[table]} عند آخر صفحة. لإعادته اضغط «بدء فحص الجدول من البداية».`);return;}
   sampling=true;
   const companyAtStart=String(scope()?.companyId||''),sessionAtStart=String(scope()?.sessionId||'');
   const el=host();show('جارٍ مقارنة دفعة 100 معرف كحد أقصى...');const progress=el?.querySelector('#mfscProgress');if(progress){progress.hidden=false;progress.value=0;}
   try{
     if(!scope()?.serverVerified)throw Error('يلزم دخول موثق للفحص');
     const url='/sync/inspector/rows?table='+encodeURIComponent(table)+'&limit=100'+(state.cursor?'&after='+encodeURIComponent(state.cursor):'');
     const res=await api(url),db=await window.MyfntLocal.open();
     if((String(scope()?.companyId||'')!==companyAtStart||String(scope()?.sessionId||'')!==sessionAtStart))throw Error('تغير حساب الشركة أثناء الفحص؛ أعد فتح المركز');
     if(!db.objectStoreNames.contains(table))throw Error('هذا الجدول غير موجود في مخزن الجهاز');
     const rows=Array.isArray(res.items)?res.items:[];let missing=0,versions=0;
     for(let i=0;i<rows.length;i+=25){
       if((String(scope()?.companyId||'')!==companyAtStart||String(scope()?.sessionId||'')!==sessionAtStart))throw Error('تغير حساب الشركة أثناء الفحص');
       const batch=rows.slice(i,i+25),found=await new Promise((resolve,reject)=>{
         const tx=db.transaction(table,'readonly'),store=tx.objectStore(table),data=[];
         for(const item of batch){const r=store.get(item.id);r.onsuccess=()=>{data.push({local:r.result,server:item});};}
         tx.oncomplete=()=>resolve(data);tx.onerror=()=>reject(tx.error||Error('فشل قراءة IndexedDB'));
       });
       if(progress)progress.value=Math.round(Math.min(rows.length,i+batch.length)/Math.max(1,rows.length)*100);
       missing+=found.filter(x=>!x.local||x.local.company_id!==companyAtStart).length;
       versions+=found.filter(x=>x.local&&x.local.company_id===companyAtStart&&x.server.version!=null&&Number(x.local.server_version??x.local.version??-1)!==x.server.version).length;
     }
     state.pages++;state.checked+=rows.length;state.missing+=missing;state.versions+=versions;
     state.finished=!res.more;
     if(res.more&&!res.next_cursor)throw Error('أرسل الخادم صفحات إضافية دون مؤشر متابعة صالح');
     state.cursor=res.more?res.next_cursor:null;
     sampleState[table]=state;
     const message=`${labels[table]}: فُحص إجمالًا ${state.checked} معرفًا عبر ${state.pages} دفعة؛ ${state.missing} غير متاح محليًا، ${state.versions} بإصدار مختلف ظاهريًا. ${state.finished?'اكتمل الفحص ولا يعاد من أوله تلقائيًا.':'اضغط فحص عينات لمتابعة الدفعة التالية.'} هذه مؤشرات مراجعة، لا إثبات فقد أو تعارض مالي.`;
     sampleInfo[table]=message;
     const target=host()?.querySelector('#mfscSample');if(target)target.textContent=message;
     show('اكتملت المقارنة دون أي تعديل للبيانات.');
   }catch(e){show('تعذر مقارنة العينات: '+(e.message||e),true);}
   finally{sampling=false;if(progress)progress.hidden=true;}
 }
 async function restorePreview(){
  show('جارٍ فحص حالة التهيئة المحلية...');
  try{const s=await window.MyfntBootstrap?.status?.();show(`حالة التهيئة: ${s?.workingReady?'البيانات التشغيلية جاهزة':'تحتاج مراجعة'}؛ ${s?.complete?'مكتملة':'غير مكتملة'}. لا تبدأ الاستعادة من هنا تلقائيًا. افتح أداة الاستعادة المتقدمة بعد نسخة احتياطية.`);}catch(e){show(e.message,true);}
 }
 async function history(){
  const target=host()?.querySelector('#mfscHistory');if(!target)return;target.textContent='جارٍ جلب آخر 30 تغييرًا...';
  try{const start=scope(),selected=focus;const r=await api('/sync/inspector/history?limit=30'+(selected!=='all'?'&table='+encodeURIComponent(selected):''));if(scope()?.companyId!==start?.companyId||scope()?.sessionId!==start?.sessionId||selected!==focus)return;target.innerHTML=(r.items||[]).map(x=>`<div class="mfsc-item"><b>${esc(labels[x.table]||x.table)} · ${esc(x.operation)}</b><small>${esc(x.actor_name||'الخادم')} · إصدار ${fmt(x.version)} · ${esc(String(x.at||'').slice(0,19))}</small></div>`).join('')||'<p>لا توجد تغييرات خادمية مسجلة.</p>';}catch(e){target.textContent=e.message||'فشل الطلب';}
 }
 async function verifyOperation(id){
  if(checking.has(id))return;const row=queue.find(x=>String(x.id)===id);
  if(!row||isCatalog(row))throw Error('استخدم مراجعة الكتالوج للعمليات الخاصة به.');
  if(!scope()?.serverVerified||!navigator.onLine)throw Error('يجب تسجيل الدخول والاتصال بالخادم للتحقق.');
  const opId=String(row.op_id||row.id||'');
  if(!/^[0-9a-f-]{36}$/i.test(opId))throw Error('معرف العملية غير صالح. لا يمكن تأكيدها دون فحص.');
  checking.add(id);show('جارٍ التحقق من معرف العملية على Laravel...');render();
  try{
   const proof=await api('/sync/operations/'+encodeURIComponent(opId)+'/receipt');
   if(String(proof?.op_id||'')!==opId||!['confirmed','unconfirmed'].includes(proof?.state))throw Error('استجابة التحقق غير متوافقة.');
   operationEvidence.set(id,proof);detailId=id;
   show(proof.state==='confirmed'?'عثر Laravel على إقرار محفوظ. راجع التطابق ثم سجّل نتيجة المزامنة.':'لا يوجد إقرار مثبت حاليًا. لا تعِد العملية المالية تلقائيًا.');
  }finally{checking.delete(id);render();}
 }
 async function recoverConfirmed(id){
  const row=queue.find(x=>String(x.id)===id);
  if(!row||isCatalog(row)||!scope()?.serverVerified||!navigator.onLine)throw Error('يلزم اتصال وجلسة موثقة.');
  // Recheck using Laravel's actual normalized command hash. A read-only proof is not a new financial write.
  const results=await window.MyfntSync.matchReceipts([row]);const proof=results.get(String(row.op_id||row.id));
  if(proof?.state!=='matched')throw Error(proof?.state==='mismatch'?'محتوى العملية لا يطابق الإقرار؛ محفوظ للمراجعة.':'لم يعثر الخادم على إقرار مطابق. لم تُرسل عملية جديدة.');
  const ok=await window.MyfntLocal.confirmRecoveredCommand(id,proof,row);
  if(!ok)throw Error('تغيرت حالة العملية أثناء الفحص؛ حدّث القائمة وحاول مرة أخرى.');
  operationEvidence.delete(id);await window.MyfntLocal.prepareSafeAckRecovery();window.MyfntSync.requestRecovery();
  await window.MyfntAutoSync?.resume?.();await refresh();
  const remains=(await window.MyfntLocal.queue()).some(q=>String(q.id)===id);
  show(remains?'تمت مطابقة الإقرار وحفظه؛ ينتظر تثبيته مع السجلات المرتبطة. لم يُنشأ سند جديد.':'تم تثبيت الإقرار وإنهاء انتظار العملية دون إنشاء سند جديد.');
 }
 async function holdRejected(id){
  const row=queue.find(x=>String(x.id)===id),proof=operationEvidence.get(id);
  if(!row||isCatalog(row)||!proof||proof.state!=='unconfirmed')throw Error('يلزم فحص عدم وجود إقرار خادمي أولًا.');
  const latest=await api('/sync/operations/'+encodeURIComponent(String(row.op_id||row.id))+'/receipt');
  if(latest?.state!=='unconfirmed'||String(latest.op_id||'')!==String(row.op_id||row.id))
   throw Error('تغيرت حالة العملية في Laravel. أعد الفحص؛ لن تُنقل للمراجعة.');
  if(!confirm('هذه العملية رُفضت نهائيًا HTTP 422 ولم يظهر لها إقرار خادمي عند الفحص.\nسيُوقف إعادة إرسالها فقط، مع إبقاء السجل المالي المحلي كما هو وحماية التبعيات.\nهذا ليس اعتمادًا أو حذفًا أو تسوية للمبلغ. هل تتابع؟'))return;
  const ok=await window.MyfntLocal.holdRejectedCommand(id,latest);
  if(!ok)throw Error('لم تعد العملية مؤهلة للنقل إلى المراجعة؛ حدّث العرض.');
  operationEvidence.delete(id);await refresh();show('نُقل الطلب إلى مراجعة محفوظة. بقي السند الأصلي في الجهاز، وبقية السجلات المستقلة يمكن مزامنتها.');
 }
 // RC108: real server settlement workflow, not an explanation-only button.
 async function settleKeepCancellation(id){
  const row=queue.find(x=>String(x.id)===id);
  if(!row||row.entity_type!=='bookings'||row.status!=='failed'||
      row.last_error_code!=='REFUND_REQUIRED_BEFORE_CANCELLATION')throw Error('الطلب غير مؤهل للتسوية.');
  if(!scope()?.serverVerified||!navigator.onLine)throw Error('تسوية الإلغاء تتطلب جلسة خادم موثقة.');
  const other=(await window.MyfntLocal.queue()).filter(x=>x.id!==row.id&&
   ['pending','sending','failed','conflict','review_held'].includes(x.status)&&
   ((x.entity_type==='bookings'&&x.entity_id===row.entity_id)||
    (['payments','payment_audit'].includes(x.entity_type)&&
     String(x.payload?.booking_id||x.payload?.bookingId||'')===String(row.entity_id))));
  if(other.length)throw Error('توجد عمليات مالية أو سجلات تدقيق مرتبطة بالحجز. راجعها أولًا قبل تسوية الإلغاء.');
  const oldOp=String(row.op_id||row.id||'');
  const proof=await api('/sync/operations/'+encodeURIComponent(oldOp)+'/receipt');
  if(proof?.state!=='unconfirmed'||String(proof?.op_id||'')!==oldOp)
   throw Error('لم يثبت رفض العملية القديمة، أو تغيرت حالتها على الخادم. تحقق من الإقرار أولًا.');
  const reason=window.prompt('اكتب سببًا موثقًا للاحتفاظ بالمدفوع وفق سياسة الشركة (12 حرفًا على الأقل):',
   'الاحتفاظ بالمبلغ المدفوع عند إلغاء الحجز وفق سياسة الشركة المعتمدة');
  if(reason===null)return;
  if(reason.trim().length<12||reason.length>500)throw Error('اكتب سببًا من 12 إلى 500 حرف.');
  if(!confirm('سيؤكد Laravel إلغاء الحجز مع الاحتفاظ بالدفعات المعتمدة دون سند صرف أو تعديل للمبلغ. لا يمكن التراجع عن القرار دون إجراء محاسبي جديد. متابعة؟'))return;
  // One new operation ID for the explicit decision. Never reuse the rejected request's ID.
  const opId=crypto.randomUUID();
  show('جارٍ توثيق قرار الاحتفاظ والتحقق من رصيد Laravel...');
  const response=await window.OzanApi.request('/sync/bookings/'+encodeURIComponent(row.entity_id)+'/cancel-keep',
   {method:'POST',body:{op_id:opId,reason:reason.trim()}});
  if(!response?.ok||!['synced','already_kept'].includes(response?.result?.status))
   throw Error('الخادم لم يعتمد قرار الاحتفاظ: '+String(response?.result?.code||response?.code||'UNKNOWN'));
  const applied=await window.MyfntLocal.settleRejectedCancellation(id,response);
  if(!applied)throw Error('اعتمد الخادم الإلغاء، لكن يوجد تعديل محلي تابع؛ احتفظ ببيانات الجهاز وراجع المركز قبل تحديثها.');
  operationEvidence.delete(id);await refresh();show('اعتمد Laravel إلغاء الحجز مع الاحتفاظ بالمدفوع. أُغلق الطلب القديم كطلب مستبدل، دون سند صرف جديد.');
 }
 async function copyRecovery(id){
  const row=queue.find(x=>String(x.id)===id);if(!row)throw Error('العملية غير متاحة. حدّث المركز.');
  const info=window.MyfntSyncFailure?.describe?.(row)||{};
  const report=[`MYFNT ${document.querySelector('meta[name=ozan-app-version]')?.content||'unknown'}`, `الجدول: ${row.entity_type}`, `الحالة: ${row.status}`,
   `رمز الخطأ: ${info.code||row.last_error_code||'—'}`,`السبب: ${info.title||row.last_error||'—'}`,
   `الحل: ${info.solution||'مراجعة العملية'}`,`op_id: ${row.op_id||row.id}`,`entity_id: ${row.entity_id}`,
   `HTTP: ${row.last_http_status||'—'}`].join('\n');
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(report);show('نُسخ التقرير المختصر دون محتوى السند أو أرقام العملاء.');}
  else window.prompt('انسخ تقرير العملية',report);
 }
 async function exportRecovery(){
  if(!confirm('سيُنشأ ملف خاص يحتوي العمليات غير المعتمدة وتفاصيلها المالية والشخصية.\nاحفظه في مكان آمن ولا تشاركه مع أحد. هذا تصدير أدلة، وليس ملف استعادة تلقائية. هل تتابع؟'))return;
  const companyAtStart=String(scope()?.companyId||'');
  const [rows,openConflicts]=await Promise.all([window.MyfntLocal.queue(),window.MyfntLocal.conflicts()]);
  if(!companyAtStart||companyAtStart!==String(scope()?.companyId||''))throw Error('تغير حساب الشركة أثناء تصدير الأدلة.');
  const contents={format:'MYFNT_RECOVERY_EVIDENCE_V1',note:'Contains sensitive data; not an importable backup',
   created_at:new Date().toISOString(),app_version:document.querySelector('meta[name=ozan-app-version]')?.content||'unknown',company_id:companyAtStart,queue:rows,conflicts:openConflicts};
  const url=URL.createObjectURL(new Blob([JSON.stringify(contents,null,2)],{type:'application/json;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='myfnt-recovery-evidence-'+new Date().toISOString().slice(0,10)+'.json';
  document.body.appendChild(a);try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  show('جرى تجهيز ملف أدلة العمليات المحفوظة في هذا الجهاز؛ لا يمس البيانات ولا ينقلها للخادم.');
 }
 async function dismissSavedConflictIds(ids){
  if(!window.MyfntLocal?.dismissSavedConflicts)throw Error('بوابة إغلاق التعارضات غير جاهزة');
  const latest=await window.MyfntLocal.conflicts({status:'open'}),set=new Set(ids.map(String));
  const selected=latest.filter(x=>set.has(String(x.id))&&!isCatalog(x)&&!['pull_deferred_rc81','v2_group_deferred'].includes(x.source));
  if(!selected.length){await refresh();show('لا توجد تعارضات تاريخية قابلة للإغلاق؛ التحديثات المؤجلة تبقى محمية حتى معالجتها.');return;}
  const financial=selected.filter(x=>FINANCIAL_TYPES.has(String(x.entity_type||''))).length;
  const text=`سيتم إغلاق ${selected.length} تعارض من العداد مع الاحتفاظ بكل بياناته محليًا.\n`
   +`منها ${financial} مرتبطة بحجوزات أو سندات. لن يُحذف أي سند ولن تُعد أي عملية معتمدة.\n`
   +'التعارضات الناتجة عن سبب ما زال قائمًا قد تتكرر. تأكد من تصدير دليل العمليات أولًا. هل تريد الإغلاق؟';
  if(!confirm(text))return;
  const result=await window.MyfntLocal.dismissSavedConflicts(selected.map(x=>x.id),{reason:'إغلاق المستخدم من مركز المزامنة RC109'});
  await refresh();show(`أُغلق ${result.dismissed} تعارض من العرض، وبقي ${result.remaining} مفتوحًا. لم تُحذف البيانات أو الأوامر المالية.`);
 }
 async function execute(action){
   if(action==='export-operational-catalog'){
    const before=scope();if(!before?.companyId||window.OzanPermissions?.can?.('exports.read')!==true)throw Error('لا توجد صلاحية لتصدير الكتالوج');
    const data=await window.MyfntLocal.exportOperationalCatalog();const after=scope();if(before.companyId!==after?.companyId||before.userId!==after?.userId||before.sessionId!==after?.sessionId||window.OzanPermissions?.can?.('exports.read')!==true)throw Error('تغيرت الجلسة');
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MYFNT_CATALOG_ACTIVE_'+new Date().toISOString().slice(0,10)+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);show('تم تصدير الكتالوج غير المحذوف. هذا تقرير تشغيلي، وليس نسخة احتياطية قابلة للاستعادة.');return;
   }
   if(action==='catalog-audit'){try{const start=scope();const a=await window.MyfntLocal.catalogAudit();if(scope()?.companyId!==start?.companyId||scope()?.sessionId!==start?.sessionId)return;catalogAuditInfo=a;render();show('تم فحص الكتالوج للقراءة فقط.');}catch(e){show('تعذر فحص الكتالوج: '+String(e.message||e),true);}return;}
   if(action==='catalog-review'){const b=document.getElementById('mfCatalogReviewMenu');if(b){b.click();}else show('مراجعة الكتالوج غير متاحة لهذه الشركة أو الميزة معطلة.',true);return;}
   if(action==='refresh')return refresh();
   if(action==='dismiss-all')return dismissSavedConflictIds(conflicts.filter(x=>x.status==='open').map(x=>x.id));
   if(action==='toggle-dismissed'){showDismissed=!showDismissed;render();return;}
   if(action==='toggle-advanced'){advanced=!advanced;render();if(advanced)return refresh();return;}
   if(action==='history')return history();
   if(action==='financial-audit'){
    const company=String(scope()?.companyId||''),session=String(scope()?.sessionId||'');if(!scope()?.serverVerified||!navigator.onLine){show('يلزم اتصال موثق لفحص دفتر الخادم.',true);return;}
    if(serverAudit?.company!==company||serverAudit?.session!==session||!serverAudit?.next_after)serverAudit={company,session,checked:0,issues:0,next_after:null};
    const r=await api('/sync/financial-audit'+(serverAudit.next_after?'?after='+encodeURIComponent(serverAudit.next_after):''));
    if(company!==String(scope()?.companyId||'')||session!==String(scope()?.sessionId||''))return;
    if(!r?.ok||r.company_id!==company||!Array.isArray(r.issues)){show('تعذر فحص دفتر الخادم؛ لم تُغيّر البيانات.',true);return;}
    serverAudit={company,session,checked:serverAudit.checked+Number(r.checked||0),issues:serverAudit.issues+r.issues.length,next_after:r.next_after};
    window.__myfntServerLedgerAudit={...serverAudit,checkedAt:r.checked_at,scope:'server_ledger_pages',lastIssues:r.issues};
    window.MyfntUnifiedDiagnostics?.record?.('server-ledger-audit','فحص دفتر الخادم (قراءة فقط)',{checked:serverAudit.checked,issues:serverAudit.issues});
    render();show(`فُحص ${serverAudit.checked} حجز على الخادم؛ ${serverAudit.issues} حالة تحتاج مراجعة. ${serverAudit.next_after?'اضغط فحص دفتر الخادم للصفحة التالية.':'انتهت الصفحات؛ النتيجة لكل صفحة وقت قراءتها.'}`,serverAudit.issues>0);return;
   }
   if(action==='export')return exportRecovery();
   if(action==='recovery')return restorePreview();
   if(action==='sample-reset'){if(focus==='all'||!safeTable(focus))return;sampleState[focus]={cursor:null,finished:false,pages:0,checked:0,missing:0,versions:0};sampleInfo[focus]='بدأ فحص جديد؛ اختر «فحص عينات» بجانب الجدول.';render();show('أُعيد ضبط مؤشر الفحص لهذا الجدول فقط؛ لم تتغير بيانات الجهاز أو مؤشر Pull.');return;}
   if(action==='legacy'){if(typeof closeWindow==='function')closeWindow('syncCenterWindow',{skipHistory:true});window.MyfntUnifiedDiagnostics?.openAdvanced?.();return;}
   if(action==='selectfailed'){checked=new Set(visibleQueue().filter(canRetry).map(x=>String(x.id)));render();show(`تم تحديد ${checked.size} عملية غير مالية، قابلة لإعادة المحاولة بعد فشل اتصال/خادم مؤقت. لم يُرسل شيء.`);return;}
   if(action==='retry'){
     if(retrying)return;
     const fresh=await window.MyfntLocal.queue();
     const eligible=fresh.filter(x=>checked.has(String(x.id||''))&&canRetry(x));
     if(!eligible.length){checked.clear();render();show('لا توجد أوامر آمنة مؤهلة حاليًا. لا تُعاد محاولة العمليات المالية أو التعارضات تلقائيًا.',true);return;}
     if(!confirm(`سيتم تجهيز ${eligible.length} أوامر غير مالية فاشلة بسبب اتصال/خادم مؤقت. لا تُعد العمليات المالية أو الرفض النهائي. هل تتابع؟`))return;
     retrying=true;let done=0,failed=0;
     try{
       for(const row of eligible){
         try{if(await window.MyfntLocal.retryFailedCommand(row.id))done++;else failed++;}
         catch(e){failed++;console.warn('[sync center retry]',e);}
       }
     }finally{retrying=false;checked.clear();await refresh();}
     show(`جُهّز ${done} أمر غير مالي؛ تعذر تجهيز ${failed}. اضغط «مزامنة الآن» عند الرغبة في الإرسال.`);return;
   }
   if(action==='sync'){
      if(!navigator.onLine||!window.MyfntAutoSync?.resume){show('لا يمكن الطلب دون اتصال وجلسة مزامنة جاهزة.',true);return;}
      show('استعادة الإقرارات العالقة ثم مزامنة التغييرات؛ لا يُعاد إصدار أي سند…');
      try{await window.MyfntLocal.prepareSafeAckRecovery();window.MyfntSync?.requestRecovery?.();const r=await window.MyfntAutoSync.resume();await window.MyfntHydration?.hydrate?.({reason:'safe-recovery'});await refresh();const q=queues().states;const remaining=q.pending+q.sending+q.failed+q.conflict+q.review_held;const unresolved=conflicts.filter(x=>x.status==='open').length,financial=Number(window.__myfntFinancialReconciliation?.count||0)+Number(window.__myfntFinancialReconciliation?.checkpointCount||0);show(remaining||unresolved||financial?'بعض البيانات تنتظر الاعتماد أو المراجعة. محفوظة على الجهاز؛ لم يُصدر سند جديد.':r?.ok?'لا توجد عمليات محلية معلقة.': 'لم تُثبت دورة كاملة بعد؛ البيانات محفوظة.',remaining>0||unresolved>0||financial>0||!r?.ok);}catch(e){show(e.message||'تعذرت المزامنة',true);}return;
   }
 }
 document.addEventListener('DOMContentLoaded',()=>{
   document.addEventListener('click',e=>{
     const open=e.target.closest('[data-mfsc-open]');if(open){e.preventDefault();if(typeof openWindow==='function')openWindow('syncCenterWindow');refresh();return;}
     // RC107R: one inflight recovery action at a time, preserve production anti-double-click guard.
     const actionBtn=e.target.closest('#mfSyncCenterPanel [data-mfsc-dismiss],#mfSyncCenterPanel [data-mfsc-copy],#mfSyncCenterPanel [data-mfsc-detail],#mfSyncCenterPanel [data-mfsc-verify],#mfSyncCenterPanel [data-mfsc-confirm],#mfSyncCenterPanel [data-mfsc-hold],#mfSyncCenterPanel [data-mfsc-keep],#mfSyncCenterPanel [data-mfsc]');
     if(actionBtn){
       e.preventDefault();if(actionBusy||actionBtn.disabled||actionBtn.dataset.running==='1')return;
       actionBusy=true;
       const original=actionBtn.textContent,oldDisabled=actionBtn.disabled;
       actionBtn.dataset.running='1';actionBtn.disabled=true;actionBtn.setAttribute('aria-busy','true');
       actionBtn.textContent='جارٍ التنفيذ…';
       const executeAction=async()=>{
         if(actionBtn.hasAttribute('data-mfsc-dismiss'))return dismissSavedConflictIds([actionBtn.dataset.mfscDismiss]);
         if(actionBtn.hasAttribute('data-mfsc-copy'))return copyRecovery(actionBtn.dataset.mfscCopy);
         if(actionBtn.hasAttribute('data-mfsc-detail')){detailId=detailId===actionBtn.dataset.mfscDetail?'':actionBtn.dataset.mfscDetail;render();return;}
         if(actionBtn.hasAttribute('data-mfsc-verify'))return verifyOperation(actionBtn.dataset.mfscVerify);
         if(actionBtn.hasAttribute('data-mfsc-confirm'))return recoverConfirmed(actionBtn.dataset.mfscConfirm);
         if(actionBtn.hasAttribute('data-mfsc-hold'))return holdRejected(actionBtn.dataset.mfscHold);
         if(actionBtn.hasAttribute('data-mfsc-keep'))return settleKeepCancellation(actionBtn.dataset.mfscKeep);
         const action=actionBtn.dataset.mfsc,tid=actionBtn.dataset.tid;
         if(action==='inspect-queue-guard'){
          const data=await window.MyfntLocal.inspectQueueGuard(),live=new Set(data.commands.flatMap(c=>[c.id,c.transaction_id]));
          const observations=(window.MyfntCatalogSync?.guardReport?.()||[]).filter(x=>live.has(x.id));
          const counts={};for(const g of data.groups){if(['SINGLE_COMMAND','ELIGIBLE'].includes(g.reason))continue;const code=g.guardCode||g.reason;counts[code]=(counts[code]||0)+1;}for(const g of observations)counts[g.code]=(counts[g.code]||0)+1;
          for(const c of data.commands)if(c.retryable===false&&c.last_error_code)counts[c.last_error_code]=(counts[c.last_error_code]||0)+1;
          show('الطابور: '+data.total+' أمر · الدفعة الذرية المؤهلة: '+data.firstAtomic.length+' · المستقلات المؤهلة: '+data.eligibleSingle.length+' · أسباب الفحص (قد تتداخل): '+(Object.entries(counts).map(([k,v])=>k+' × '+v).join(' | ')||'لا يوجد مانع مسجل في هذا الفحص')+' · صدّر التقرير للحصول على المعرفات والتبعيات.');return;
         }
         if(action==='export-queue-guard'){
          if(!window.OzanPermissions?.can?.('exports.read'))throw Error('لا توجد صلاحية لتصدير التشخيص');const before=scope();const data=await window.MyfntLocal.inspectQueueGuard();const live=new Set(data.commands.flatMap(c=>[c.id,c.transaction_id]));data.catalogGuard=(window.MyfntCatalogSync?.guardReport?.()||[]).filter(x=>live.has(x.id));const after=scope();if(before?.companyId!==after?.companyId||before?.sessionId!==after?.sessionId||!window.OzanPermissions?.can?.('exports.read'))throw Error('تغيرت الجلسة');const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='MYFNT_QUEUE_GUARD_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);show('تم تجهيز تقرير الحارس للتحميل؛ لم تتغير أي بيانات.');return;
         }
         if(action==='review-mixed-catalog'||action==='recover-mixed-catalog'){
          const plan=await window.MyfntSync.reviewMixedCatalog(tid);
          const refs=(plan.references||[]).filter(x=>x.state!=='active');
          const report=plan.state==='matched'?'يوجد إقرار مطابق؛ لن يعاد إصدار السند.':refs.length?refs.map(x=>`${x.name||x.id} — ${x.state==='historical_review'?'لقطة تاريخية مثبتة':x.code||x.state}`).join('\n'):'جميع المراجع نشطة ومطابقة.';
          if(plan.state!=='reviewable'&&plan.state!=='matched'){show('المعاملة محفوظة؛ '+report+' · '+plan.state,true);return;}
          if(action==='review-mixed-catalog'){show(report);return;}
          if(!confirm(report+'\nسيبقى مبلغ الحجز والسند والتفاصيل ومعرفات الأوامر دون تغيير. لن يعاد تفعيل صنف محذوف. هل توافق؟'))return;
          await window.MyfntSync.requeueMixedCatalog(tid,plan);await refresh();show('تم تجهيز المعاملة الأصلية؛ يجري التحقق النهائي من الخادم.');
          window.MyfntAutoSync?.resume?.().then(()=>refresh()).catch(()=>{});return;
         }
         if(action==='retry-catalog-quota'){
          if(!confirm('هل تم توفير سعة في الخطة؟ سيعاد إرسال الطلب الأصلي نفسه، ولن تتغير الحجوزات التابعة أو حدود الخطة.'))return;
          await window.MyfntLocal.retryQuotaRejectedCreation(tid);await refresh();show('تم تجهيز الطلب الأصلي للمزامنة. سيعيد الخادم فحص حد الخطة.');window.MyfntAutoSync?.resume?.().then(()=>refresh()).catch(()=>{});return;
         }
         if(action==='inspect-catalog-rejection'){await window.MyfntLocal.inspectRejectedCreation(tid);show('اجتاز شروط الفحص المحلي. الاستبعاد يتطلب تأكيد الخادم وفحص التبعيات مرة أخرى.');return;}
         if(action==='inspect-payment-discard'){
          const plan=await window.MyfntLocal.inspectRejectedCreation(tid);if(plan.kind!=='payment')throw Error('ليست معاملة سند');
          show('اجتاز الفحص المحلي. الرصيد قبل الاستبعاد '+fmt(plan.beforePaid/100)+'، بعده '+fmt(plan.afterPaid/100)+' '+plan.payment.currency+' · '+plan.followups.length+' معاملات لاحقة ستبقى محفوظة. الحذف يتطلب إغلاق الطلب في الخادم.');return;
         }
         if(['repair-payment','discard-creation'].includes(action)){
          const plan=await window.MyfntLocal.inspectRejectedCreation(tid),editing=action==='repair-payment';
          const subject=plan.kind==='payment'?'السند '+String(plan.payment.receipt_no||'')+' · '+fmt(plan.payment.amount_minor/100)+' '+plan.payment.currency:'الصنف/الإضافة '+String(plan.catalog.name||'');
          if(editing&&plan.followups.length)throw Error('لا يمكن تعديل مبلغ هذا السند مع وجود معاملات لاحقة؛ افحص الحذف النهائي أو راجع التبعيات.');
          let amountMinor=null;
          if(editing){if(plan.kind!=='payment')throw Error('نوع المعاملة غير صالح للتصحيح');const raw=prompt('مبلغ القبض الصحيح فعليًا ('+plan.payment.currency+'):',String(plan.payment.amount_minor/100));if(raw===null)return;const value=raw.trim().replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace('٫','.');if(!/^\d+(\.\d{1,2})?$/.test(value)||!Number.isSafeInteger(Math.round(Number(value)*100))||Number(value)<=0)throw Error('المبلغ غير صالح');amountMinor=Math.round(Number(value)*100);}
          if(!confirm(subject+'\n'+(editing?'سيُغلق الطلب القديم خادميًا ويُنشأ طلب جديد بالمبلغ الذي أدخلته. أكد أنه المبلغ الحقيقي المقبوض.':plan.kind==='payment'?'أكد أن المبلغ لم يُقبض فعليًا أو تمت تسويته خارج النظام. سيُستبعد السند والتدقيق المحليان ويُعاد حساب الرصيد من بقية السندات.':'سيُستبعد هذا الإنشاء فقط إذا لم يُعتمد ولم يرتبط بتفاصيل حجز. لن تُحذف الصور المشتركة.')+(plan.kind==='payment'?'\nالرصيد المحلي بعد الاستبعاد: '+fmt(plan.afterPaid/100)+' '+plan.payment.currency+' · المعاملات اللاحقة المحفوظة: '+plan.followups.length:'')+'\nلن يُحذف سجل معتمد. هل تتابع؟'))return;
          const result=await window.MyfntLocal.resolveRejectedCreation(tid,{action:editing?'edit':'delete',amountMinor,expected:plan.fingerprint});
          let warning='';try{await window.MyfntHydration?.hydrate?.({reason:'rejected-creation-resolved'});}catch{warning=' · المعالجة محفوظة؛ أعد فتح التطبيق لتحديث العرض.';}
          await refresh();show((result.newTransaction?'حُفظ التصحيح محليًا بمعرف جديد؛ ينتظر اعتماد الخادم.':'أُغلق الطلب القديم خادميًا واستُبعد الإنشاء المحلي غير المعتمد.'+(result.retainedFollowups?' بقيت '+result.retainedFollowups+' معاملات لاحقة بطلباتها الأصلية.':''))+warning,Boolean(warning));
          window.MyfntAutoSync?.resume?.().then(()=>refresh()).catch(()=>{});return;
         }
         if(action==='open-rejected'){const plan=await window.MyfntLocal.inspectRejectedBooking(tid);rejectedEditor={tid,...plan};show('');render();return;}
         if(action==='close-rejected'){rejectedEditor=null;render();return;}
         if(action==='view-occupied'){const booking=await window.MyfntQuery?.ensureBooking?.(actionBtn.dataset.booking);if(!booking)throw Error('لم يُحمّل الحجز الآخر محليًا');if(typeof openPreview==='function')openPreview(booking);return;}
         if(['apply-rejected','delete-rejected'].includes(action)){
          if(rejectedEditor?.tid!==tid)throw Error('أعد فتح المعاملة');
          const deleting=action==='delete-rejected',plan=rejectedEditor,options={action:deleting?'delete':'edit',expected:plan.fingerprint,eventDate:host()?.querySelector('[data-mfsc-rejected-date]')?.value,packageId:host()?.querySelector('[data-mfsc-rejected-package]')?.value};
          if(deleting&&!window.confirm('حذف الحجز غير المعتمد وسجلاته المحلية التابعة فقط؟ '+(plan.payment?'يوجد سند بمبلغ '+fmt(Number(plan.payment.amount_minor||0)/100)+' '+plan.payment.currency+'. أكد أن المبلغ لم يُقبض فعليًا أو تمت تسويته خارج النظام؛ حذف السجل لا يعيد النقد. ':'')+'لن يحذف أي حجز معتمد أو يعاد استخدام الأرقام.'))return;
          if(!deleting&&options.packageId!==plan.booking.package_id&&!window.confirm('تغيير الباقة مع إبقاء الإجمالي المتفق عليه والمدفوع كما هما؟'))return;
          const result=await window.MyfntLocal.resolveRejectedBooking(tid,options);rejectedEditor=null;
          let note='';try{await window.MyfntMessages?.cancelPendingForBooking?.(result.legacyId,{ruleOnly:false,reason:deleting?'booking_cancelled':'booking_changed'});}catch(e){note=' · راجع طلبات SMS المعلقة للحجز';}
          try{await window.MyfntHydration?.hydrate?.({reason:'rejected-booking-resolved'});}catch(e){note+=' · أعد فتح التطبيق لتحديث العرض؛ المعالجة محفوظة';}
          await refresh();show((deleting?'تم حذف الإنشاء المحلي المرفوض وسجلاته':'تم حفظ التصحيح محليًا؛ يجري التحقق من اعتماده')+note,Boolean(note));
          if(!deleting)window.MyfntAutoSync?.resume?.().then(()=>refresh()).catch(()=>{});return;
         }
         return execute(action);
       };
       Promise.resolve().then(executeAction).catch(err=>show('فشل واضح: '+String(err?.message||err),true))
        .finally(()=>{if(actionBtn.isConnected){actionBtn.textContent=original;actionBtn.disabled=oldDisabled;actionBtn.removeAttribute('aria-busy');delete actionBtn.dataset.running;}actionBusy=false;});
       return;
     }
     const focusBtn=e.target.closest('#mfSyncCenterPanel [data-mfsc-focus]');if(focusBtn){focus=focusBtn.dataset.mfscFocus;render();host()?.querySelector('#mfscOperations')?.scrollIntoView({block:'start'});return;}
     const sample=e.target.closest('#mfSyncCenterPanel [data-mfsc-sample]');if(sample){focus=sample.dataset.mfscSample;render();sampleTable(focus);return;}
   });
   document.addEventListener('change',e=>{
      if(e.target.id==='mfscFilter'){focus=e.target.value;render();return;}
      if(e.target.matches('#mfSyncCenterPanel [data-mfsc-pick]')){const id=e.target.dataset.mfscPick;if(e.target.checked)checked.add(id);else checked.delete(id);render();}
   });
 });
 document.addEventListener('myfnt:sync-batch-settled',()=>{if(isShown()&&!actionBusy&&!rejectedEditor)refresh();});
 window.MyfntSyncCenter=Object.freeze({open:()=>{if(typeof openWindow==='function')openWindow('syncCenterWindow');return refresh();},refresh});
})();
