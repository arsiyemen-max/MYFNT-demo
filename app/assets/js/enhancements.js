/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تحسينات الاستخدام والتذكيرات وسجل الحجز.
 * الدوال الأساسية الموجودة: `ozRead`، `loadEnhancements`، `recordBookingHistory`، `renderBookingHistory`، `ozFieldLabel`.
 * نقطة التكامل: `__ozanRemindersInterval`، `__ozanReminderListener`، `MyfntHaptics`.
 * آلية العمل والأداء: انتبه للمستمعات والمؤقتات حتى لا تتكرر وتبطئ الشاشة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* OZAN V1.9.3 — الميزات المستقلة؛ كل دالة موثقة بالعربية.
   يُحمّل بعد core/bookings/ui وقبل app، ولا يغيّر مفاتيح بيانات الإصدارات السابقة. */
"use strict";
const OZ_HISTORY_KEY = "ozan.booking-history.v1";
const OZ_PREF_KEY = "ozan.experience.v1";
const OZ_REMINDER_SENT_KEY = "ozan.reminder-delivery.v1";
let ozHistory = {};
let ozPreferences = {sounds:true,vibration:true,motion:true,reminderDays:1};

// قراءة JSON مخزّن دون السماح لبيانات تالفة بتعطيل التطبيق.
function ozRead(key,fallback){try{const value=JSON.parse(safeStorage.get(key)||"null");return value===null?fallback:value;}catch{return fallback;}}

// تحميل السجل والإعدادات، واحترام إعداد النظام لتقليل الحركة ما لم يغيّره المستخدم.
function loadEnhancements(){
  const history=ozRead(OZ_HISTORY_KEY,{});ozHistory=history&&typeof history==="object"&&!Array.isArray(history)?history:{};
  const saved=ozRead(OZ_PREF_KEY,{});
  ozPreferences={...ozPreferences,...(saved&&typeof saved==="object"&&!Array.isArray(saved)?saved:{})};
  // Older builds defaulted vibration to OFF. Enable it once for this release unless
  // the user has explicitly saved a preference in the new settings UI.
  if(!Object.hasOwn(saved||{},"hapticsExplicit")){ozPreferences.vibration=true;}
  if(!Object.hasOwn(saved||{},"motion")&&window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)ozPreferences.motion=false;
  if(!Object.hasOwn(saved||{},"sounds"))ozPreferences.sounds=window.OzanSounds?.enabled()!==false;
  applyExperiencePreferences();
  // التذكيرات تظهر أثناء استخدام التطبيق، وعند العودة من تبويب آخر.
  checkUpcomingReminders();
  if(!window.__ozanRemindersInterval)window.__ozanRemindersInterval=window.setInterval(()=>{if(!document.hidden)checkUpcomingReminders();},60000);
  if(!window.__ozanReminderListener){window.__ozanReminderListener=true;document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkUpcomingReminders();});}
}

// حفظ حدث زمني مستقل عن الحجز، للرجوع إلى التعديلات والدفعات لاحقاً.
function createBookingHistoryEvent(kind,label,details={}){
  const {before,after,...rest}=details;
  const changedFields=before&&after?Object.keys(after).filter(k=>!['updatedAt','createdAt'].includes(k)&&JSON.stringify(before[k])!==JSON.stringify(after[k])):[];
  return {id:uid('h'),at:Date.now(),kind,label,changedFields,...rest,
    ...(before?{before:structuredClone(before)}:{}),...(after?{after:structuredClone(after)}:{})};
}
function recordBookingHistoryEvent(bookingId,event){
  if(!bookingId||!event?.id)return;
  const list=Array.isArray(ozHistory[bookingId])?ozHistory[bookingId]:[];
  if(list.some(item=>String(item.id)===String(event.id)))return;
  list.push(structuredClone(event));ozHistory[bookingId]=list.slice(-150);
  safeStorage.set(OZ_HISTORY_KEY,JSON.stringify(ozHistory));
}
function recordBookingHistory(bookingId,kind,label,details={}){
  recordBookingHistoryEvent(bookingId,createBookingHistoryEvent(kind,label,details));
}

// RC100: سجل موحد للمعاينة؛ استعلامات للقراءة فقط من مخازن الشركة الموثقة.
// لا ننشئ سندات أو قيود تدقيق هنا، ولا نُعيد كتابة سجل ozHistory القديم.
function renderBookingHistory(bookingId){
  const host=$("#bookingHistory");if(!host)return;
  const id=String(bookingId??'');
  const token=String((Number(host.dataset.historyToken)||0)+1);
  host.dataset.historyToken=token;
  const localEvents=Array.isArray(ozHistory[id])?ozHistory[id]:[];
  const owner=()=>{const x=window.OzanScope?.read?.();return `${x?.companyId||''}:${x?.userId||''}`;};
  const workspace=owner();
  const historyKey=workspace+'|'+id,samePreview=host.dataset.historyKey===historyKey;host.dataset.historyKey=historyKey;
  const current=()=>host.dataset.historyToken===token&&host.isConnected&&owner()===workspace&&String(state.activeBookingId||'')===id;
  const timestamp=value=>{
    if(typeof value==='number')return Number.isFinite(value)?value:0;
    if(typeof value==='string'&&/^\d+$/.test(value))return Number(value);
    const raw=String(value||'');const iso=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)?raw.replace(' ','T')+'Z':raw;
    const n=Date.parse(iso);return Number.isFinite(n)&&n>0?n:0;
  };
  const paint=(events,{loading=false,partial=false}={})=>{
    if(!current())return;
    const unique=new Map();
    for(const item of events){if(!item?.id)continue;const key=String(item.id);if(!unique.has(key))unique.set(key,item);}
    const list=[...unique.values()].sort((a,b)=>timestamp(b.at)-timestamp(a.at)||String(a.id).localeCompare(String(b.id)));
    host.innerHTML=list.map(item=>`<div class="oz-history-row"><strong>${escapeHtml(item.label||'تغيير')}</strong><time>${escapeHtml(timestamp(item.at)>0?formatAuditTimestamp(timestamp(item.at)):"وقت غير متاح")}</time>${item.changedFields?.length?`<small>الحقول المعدلة: ${escapeHtml(item.changedFields.map(ozFieldLabel).join('، '))}</small>`:''}</div>`).join('')
      +(loading?'<p class="oz-hint">جارٍ تحميل السندات وسجلات التدقيق…</p>':partial?'<p class="oz-hint">تعذر قراءة بعض سجلات التدقيق من هذا الجهاز؛ يمكن إعادة فتح المعاينة بعد اكتمال المزامنة.</p>':'')
      ||'<p class="oz-hint">لا توجد أحداث موثقة لهذا الحجز.</p>';
  };
  const query=window.MyfntQuery;
  // Legacy UI history is only a fallback, and must belong to this booking.
  const localAsEvents=localEvents.map(e=>({...e,id:'local:'+String(e.id)}));
  if(!samePreview||!query?.paymentsByBooking)paint(localAsEvents,{loading:!!query?.paymentsByBooking});
  if(!query?.paymentsByBooking)return;
  (async()=>{
    let partial=false;
    const safe=(fn,fallback=[])=>Promise.resolve().then(fn).catch(error=>{partial=true;console.warn('[booking history readonly]',error);return fallback;});
    // paymentsByBooking reads the indexed durable ledger, not the UI cache.
    const [paymentRows,bookingRows]=await Promise.all([
      safe(()=>query.paymentsByBooking(id,{limit:5000})),
      query.bookingAudit?safe(()=>query.bookingAudit(id,{limit:3000})):Promise.resolve([])
    ]);
    if(!current())return;
    const payments=Array.isArray(paymentRows)?paymentRows:[];
    const receiptIds=new Set();
    const official=[],ledgerById=new Map();
    for(const row of payments){
      const paymentId=String(row?.id||'');if(!paymentId)continue;
      const legacy=String(row.legacy_id||paymentId),receipt=String(row.receipt_no||'');
      receiptIds.add(paymentId);receiptIds.add(legacy);if(receipt)receiptIds.add(receipt);
      const amount=Number(row.amount_minor);
      const money=Number.isFinite(amount)?`${new Intl.NumberFormat('ar').format(Math.abs(amount)/100)} ${String(row.currency||'')}`:'';
      const direction=row.direction==='out'?'صرف':'قبض';
      const status=['reversed','voided'].includes(String(row.status||''))?' (ملغى)':'';
      const receiptLabel=receipt?' — سند '+receipt:'';
      const entry={id:'ledger:'+paymentId,at:timestamp(row.created_at||row.posted_at),kind:'payment',label:`${direction}${money?' بقيمة '+money:''}${receiptLabel}${status}`};
      official.push(entry);ledgerById.set(paymentId,entry);
    }
    const audits=query.paymentAuditsForRows?await safe(()=>query.paymentAuditsForRows(payments,{limit:1000})):await Promise.all(payments.map(row=>{
      const pid=String(row?.legacy_id||row?.id||'');
      return query.paymentAudit&&pid?safe(()=>query.paymentAudit(pid,{limit:1000})):Promise.resolve([]);
    }));
    if(!current())return;
    const auditEvents=[];
    for(let i=0;i<payments.length;i++){
      const row=payments[i],pid=String(row?.id||'');
      const entries=Array.isArray(audits[i])?audits[i]:[];
      const creation=entries.filter(a=>a.type==='create'&&timestamp(a.at)>0).sort((a,b)=>timestamp(a.at)-timestamp(b.at))[0];
      const ledger=ledgerById.get(pid);
      if(ledger)ledger.at=creation?timestamp(creation.at):timestamp(row.created_at||row.posted_at);
      for(const a of entries){
        if(!a?.id)continue;
        const action=String(a.type||'');
        if(action==='create')continue; // السند نفسه يُظهر حدث الإنشاء بالمبلغ والرقم
        const kind=({create:'إصدار سند',edit:'تعديل سند',void:'إلغاء سند','opening-migration':'ترحيل سند'})[action]||'تغيير سند';
        const no=String(row.receipt_no||'');
        auditEvents.push({id:'payment-audit:'+String(a.id),at:timestamp(a.at),
          label:`${kind}${no?' '+no:''}${a.reason?' — '+String(a.reason):''}`});
      }
    }
    // الأحداث المحلية المرتبطة بسند رسمي موجود لا تُعرض ثانية؛ أما التاريخ المحلي
    // غير المُعتمد فيظل مرئياً حتى لا يختفي أثر سابق دون تحقق.
    const filteredLocal=localEvents.filter(e=>{
      const receipt=String(e?.receiptId||e?.details?.receiptId||'');
      if(receipt&&receiptIds.has(receipt)&&String(e.kind||'')==='payment')return false;
      // RC110: Old releases added an 'initial-payment' marker without receiptId,
      // duplicating the actual initial receipt in payments. Suppress it ONLY if
      // the corresponding first receipt exists in the durable ledger.
      if(String(e.kind||'')==='initial-payment'){
        const sum=Number(e.amount??e.details?.amount);
        const matching=payments.some(p=>{
          const source=String(p.source||p.origin||'');
          const note=String(p.memo||p.note||'');
          const initial=source==='initial'||note.includes('دفعة أولية عند إنشاء الحجز');
          const amount=Number(p.amount_minor)/100;
          return initial&&Number.isFinite(sum)&&Number.isFinite(amount)&&amount===sum;
        });
        if(matching)return false;
      }
      return true;
    }).map(e=>({...e,id:'local:'+String(e.id)}));
    const officialBooking=(Array.isArray(bookingRows)?bookingRows:[]).filter(Boolean).map(e=>({...e,id:'booking-audit:'+String(e.id)}));
    // سجلات booking_audit الموروثة من ozHistory تحمل المعرّف نفسه؛ نظهرها مرة واحدة.
    const auditIds=new Set(officialBooking.flatMap(e=>[String(e.id).replace(/^booking-audit:/,''),String(e.uuid||'')]).filter(Boolean));
    const retainedLocal=[];
    for(const e of filteredLocal){
      const legacy=String(e.id).replace(/^local:/,'');if(auditIds.has(legacy))continue;
      let uuid='';if(window.MyfntLocal?.uuidFor)try{uuid=await window.MyfntLocal.uuidFor('booking_audit',legacy);}catch{}
      if(!current())return;if(!uuid||!auditIds.has(String(uuid)))retainedLocal.push(e);
    }
    paint([...officialBooking,...auditEvents,...official,...retainedLocal],{partial});
  })().catch(error=>{console.warn('[booking history readonly]',error);paint(localAsEvents,{partial:true});});
}
document.addEventListener('myfnt:hydrated',e=>{
  if(e.detail?.reason==='remote-pull'&&document.getElementById('previewWindow')?.classList.contains('is-open')&&state.activeBookingId)renderBookingHistory(state.activeBookingId);
});
function ozFieldLabel(key){return ({name:'اسم العميل',phone:'الهاتف',date:'التاريخ',type:'الباقة',status:'الحالة',amount:'الإجمالي',paid:'المدفوع',notes:'الملاحظات',address:'عنوان المناسبة',adjustments:'الخصم والإضافة',hasTime:'تحديد الوقت',timeFrom:'من الساعة',timeTo:'إلى الساعة'})[key]||key;}

// إظهار التفضيلات المحفوظة في صفحة الإعدادات.
function fillExperienceSettings(){
  $("#prefSounds").checked=!!ozPreferences.sounds;$("#prefVibration").checked=!!ozPreferences.vibration;
  $("#prefMotion").checked=!!ozPreferences.motion;$("#prefReminderDays").value=String(ozPreferences.reminderDays);
}

// تطبيق تفضيلات الحركة والصوت والاهتزاز فوراً.
function applyExperiencePreferences(){
  document.body.classList.toggle('oz-reduce-motion',!ozPreferences.motion);
  const soundEnabled=window.OzanSounds?.enabled();
  if(typeof soundEnabled==='boolean'&&soundEnabled!==!!ozPreferences.sounds)window.OzanSounds.toggle();
  if(typeof updateSoundButton==='function')updateSoundButton();
}
function saveExperiencePreferences(){
  const days=Number($("#prefReminderDays").value);
  if(!Number.isInteger(days)||days<0||days>365){$("#experienceResult").textContent='اختر عدداً صحيحاً من 0 إلى 365 يوماً';return;}
  ozPreferences={sounds:$("#prefSounds").checked,vibration:$("#prefVibration").checked,hapticsExplicit:true,motion:$("#prefMotion").checked,reminderDays:days};
  safeStorage.set(OZ_PREF_KEY,JSON.stringify(ozPreferences));applyExperiencePreferences();
  $("#experienceResult").textContent='تم حفظ الإعدادات';showToast('تم حفظ إعدادات التفاعل');renderNotificationBadge();checkUpcomingReminders();
}
// Feedback مركزي: يحترم الإعداد المحفوظ، وحالة الصفحة، ودعم الجهاز.
let ozLastTapHapticAt=0;
function ozVibrate(pattern=18,kind='normal'){
  if(!ozPreferences.vibration||document.hidden||document.visibilityState==='hidden'||typeof navigator.vibrate!=='function')return false;
  const now=performance.now();
  if(kind==='tap'&&now-ozLastTapHapticAt<65)return false;
  if(kind==='tap')ozLastTapHapticAt=now;
  try{return navigator.vibrate(pattern)===true;}catch{return false;}
}
window.MyfntHaptics=Object.freeze({
  supported:()=>typeof navigator.vibrate==='function',
  enabled:()=>!!ozPreferences.vibration,
  tap:()=>ozVibrate(12,'tap'),
  success:()=>ozVibrate([12,24,18],'status'),
  warning:()=>ozVibrate([18,30,18],'status'),
  cancel:()=>{if(typeof navigator.vibrate==='function')try{navigator.vibrate(0);}catch{}}
});
// App-wide haptics: buttons, links, calendar cells, custom controls and toggles.
// Capture phase makes the feedback consistent even when a component stops bubbling.
if(!window.__myfntGlobalTapHaptics){
  window.__myfntGlobalTapHaptics=true;
  document.addEventListener('click',event=>{
    if(event.defaultPrevented && event.target?.closest?.('[data-no-haptic]'))return;
    const target=event.target instanceof Element?event.target.closest('button,a,[role="button"],[role="gridcell"],summary,label[for],input[type="checkbox"],input[type="radio"],select,[data-tap-haptic]'):null;
    if(!target||target.matches(':disabled,[aria-disabled="true"],[data-no-haptic]')||target.closest('[inert],[aria-hidden="true"]'))return;
    window.MyfntHaptics?.tap?.();
  },true);
}

// إشعارات محلية: لا تدّعي العمل بعد إغلاق التطبيق، ولا تطلب الإذن تلقائياً.
function checkUpcomingReminders(){
 // RC30: only the canonical browser inbox delivers OS notifications.
 // This compatibility hook must not send a second Notification/toast/vibration.
 if(document.hidden)return;
 window.MyfntBrowserInbox?.schedule?.();
}

// طلب إذن المتصفح بالنقر المباشر فقط، ولا يتطلب الإذن لاستخدام التنبيهات الداخلية.
async function requestOzanNotifications(){
  const result=$("#experienceResult");
  if(!('Notification'in window)||!window.isSecureContext){result.textContent='إشعارات النظام غير مدعومة هنا أو تتطلب HTTPS';return;}
  try{const permission=await Notification.requestPermission();result.textContent=permission==='granted'?'تم تفعيل الإشعارات أثناء فتح التطبيق':permission==='denied'?'تم حظر الإذن؛ افتح إعدادات الموقع في المتصفح للسماح':'لم يتم منح الإذن، يمكنك إعادة المحاولة';if(permission==='granted')checkUpcomingReminders();}
  catch{result.textContent='تعذر طلب الإذن في هذا المتصفح';}
}

// إنشاء بصمة SHA-256 محلية لمحتوى النسخة؛ لا تُرسل أي بيانات إلى خادم.
async function ozSha256(value){
  if(!crypto?.subtle)throw Error('التحقق المشفر يتطلب HTTPS ومتصفحاً حديثاً');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
// تصدير جميع المجموعات المستخدمة وبيانات السجل مع إصدار المخطط والتحقق من السلامة.
async function downloadFullBackup(){
  const result=document.getElementById('backupResult');
  if(!document.getElementById('mfSqliteCreate')){
    if(result)result.textContent='محرك SQLite الشامل غير جاهز؛ لا يمكن اعتبار النسخة القديمة شاملة.';
    return;
  }
  // RC87: this button must NOT export the legacy MYFNTDB3 format which omits
  // sync_queue, media and conflict state. Route all full exports to SQLite.
  window.openWindow?.('myfntSQLiteWindow');
  if(result)result.textContent='افتح النسخ الشامل SQLite، ثم اختر إنشاء النسخة. يشمل طابور المزامنة والوسائط والتعارضات.';
}

// تحقق صارم من بنية النسخة والعلاقات والأرقام قبل السماح باستبدال الحالة الحالية.
function validateOzanPayload(p){
  if(!p||p.schema!=='ozan-backup-v1')throw Error('صيغة النسخة غير مدعومة');
  for(const key of ['bookings','packages','receipts','specialDays'])if(!Array.isArray(p[key]))throw Error(`بيانات ${key} غير صالحة`);
  if(!p.settings||typeof p.settings!=='object'||Array.isArray(p.settings))throw Error('الإعدادات غير صالحة');
  if(!p.bookingHistory||typeof p.bookingHistory!=='object'||Array.isArray(p.bookingHistory))throw Error('سجل الحجوزات غير صالح');
  if(p.customers!==undefined){
    if(!Array.isArray(p.customers))throw Error('جدول العملاء غير صالح');
    const canonical=p.customers.every(c=>c&&typeof c.id==='string'&&c.id&&/^[1-9]\d*$/.test(String(c.customerNo||''))&&c.name);
    const legacyContacts=p.customers.every(c=>c&&typeof c.name==='string'&&!c.id);
    if(!canonical&&!legacyContacts)throw Error('نسخة العملاء غير مكتملة؛ لا يمكن الترحيل تلقائيًا');
    if(canonical){const ids=new Set(p.customers.map(c=>c.id)),numbers=new Set(p.customers.map(c=>String(c.customerNo)));
      if(ids.size!==p.customers.length||numbers.size!==p.customers.length)throw Error('معرّفات أو أرقام عملاء مكررة في النسخة');
      if(p.bookings.some(b=>!ids.has(b.customerId)))throw Error('حجز بلا ملف عميل في النسخة');
      const linked=new Map(p.bookings.map(b=>[b.id,b.customerId]));
      if(p.receipts.some(r=>r.bookingId&&r.customerId&&r.customerId!==linked.get(r.bookingId)))throw Error('سند يخص عميلًا مختلفًا عن حجزه');
    }
  }
  if(p.alertTemplates!==undefined&&!Array.isArray(p.alertTemplates))throw Error('جدول التنبيهات غير صالح');
  const ids=new Set();for(const b of p.bookings){
    if(!b||typeof b.id!=='string'||!b.id||ids.has(b.id)||typeof b.name!=='string'||!/^\d{4}-\d\d-\d\d$/.test(b.date)||!Number.isFinite(Number(b.amount))||!Number.isFinite(Number(b.paid))||Number(b.amount)<0||Number(b.paid)<0)throw Error('تكرار أو بيانات غير صالحة في الحجوزات');ids.add(b.id);
  }
  for(const b of p.bookings){if(b.identityType!==undefined&&!['card','passport',''].includes(String(b.identityType)))throw Error('نوع وثيقة الهوية غير مدعوم');if(b.identityNumber!==undefined&&(typeof b.identityNumber!=='string'||b.identityNumber.length>80))throw Error('رقم وثيقة الهوية غير صالح');}
  for(const r of p.receipts){const linked=typeof r?.bookingId==='string'&&r.bookingId!=='';if(!r||typeof r.bookingId!=='string'||(linked&&!ids.has(r.bookingId))||!Number.isFinite(Number(r.amount))||Number(r.amount)<0)throw Error('سند غير صالح أو يشير إلى حجز غير موجود');}
  return true;
}
function validateNormalizedBackupTables(tables){
 if(!tables)return true;
 if(typeof tables!=='object'||Array.isArray(tables))throw Error('جداول النسخة الدائمة غير صالحة');
 const indexes={};for(const [name,rows] of Object.entries(tables)){
  if(!Array.isArray(rows))throw Error('الجدول '+name+' لا يحتوي قائمة سجلات');
  const ids=new Set();for(const r of rows){if(!r||typeof r!=='object'||Array.isArray(r)||!r.id||ids.has(String(r.id)))throw Error('جدول '+name+' يحتوي سجلًا غير صالح أو معرفًا مكررًا');ids.add(String(r.id));}
  indexes[name]=ids;
 }
 for(const payment of tables.payments||[]){
  if(payment.booking_id&&indexes.bookings&&!indexes.bookings.has(String(payment.booking_id)))throw Error('سجل دفع دائم يشير إلى حجز غير موجود');
  if(!Number.isSafeInteger(Number(payment.amount_minor))||Number(payment.amount_minor)<0)throw Error('مبلغ سند دائم غير سليم');
  if(payment.tag_code&&!['booking_payment','security_deposit','security_refund','security_forfeit','fine'].includes(payment.tag_code))throw Error('تصنيف مالي غير معتمد في بيانات السندات');
 }
 return true;
}
function validateRestoreFinance(p){
 const bookings=new Map(p.bookings.map(b=>[String(b.id),b]));const ids=new Set(),totals=new Map(),holds=new Map();
 for(const r of p.receipts){
  const id=String(r.id||'');if(!id||ids.has(id))throw Error('يوجد سند بدون معرّف أو سند مكرر في النسخة');ids.add(id);
  const amount=Number(r.amount);if(!Number.isSafeInteger(amount)||amount<0)throw Error('تحتوي النسخة على مبلغ سند غير صحيح');
  if(r.status==='voided'||r.status==='reversed'||!r.bookingId)continue;
  const booking=bookings.get(String(r.bookingId));if(!booking)throw Error('سند مرتبط بحجز غير موجود');
  const currency=String(r.currency||booking.currency||'').toUpperCase();if(currency&&booking.currency&&currency!==String(booking.currency).toUpperCase())throw Error('اختلاف عملة الحجز والسند في النسخة');
  const tag=String(r.tag||'').trim(),key=String(r.bookingId);const dir=r.direction==='out'?-1:1;
  if(!['تأمين','غرامة','رد تأمين','تسوية تأمين'].includes(tag))totals.set(key,(totals.get(key)||0)+dir*amount);
  if(tag==='تأمين'||tag==='رد تأمين'||tag==='تسوية تأمين'){
   const item=holds.get(key)||{held:0,settled:0};if(tag==='تأمين')item.held+=amount;else item.settled+=amount;holds.set(key,item);
  }
 }
 for(const [key,item] of holds){if(item.settled>item.held)throw Error('تسويات تأمين تتجاوز المبالغ المحتجزة في النسخة');}
 for(const [key,book] of bookings){
  const paid=Number(book.paid||0);if(!Number.isSafeInteger(paid)||paid<0)throw Error('المبلغ المدفوع في الحجز غير صحيح');
  if((totals.get(key)||0)!==paid)throw Error('المدفوع لا يطابق مجموع سندات الحجز؛ أوقف الاستعادة وافحص كشف الحساب');
 }
 return {receipts:ids.size,bookings:bookings.size};
}
// استعادة آمنة قدر الإمكان: التحقق الكامل أولاً، ثم الاحتفاظ بنسخة الذاكرة واسترجاعها عند الفشل.
// إعادة تحميل السجل والتفضيلات بعد الاستعادة دون إنشاء مؤقت تذكيرات جديد.
function loadEnhancementStateOnly(){ozHistory=ozRead(OZ_HISTORY_KEY,{});ozPreferences={...ozPreferences,...ozRead(OZ_PREF_KEY,{})};applyExperiencePreferences();}
// A selected file is never restored automatically. Preview is read-only and uses the
// same decoding, owner and consistency guards as the actual restore path.
let mfInspectedBackup=null;
const mfRestoreElement=id=>document.getElementById(id);
function mfRestoreStatus(message,kind='info'){
 const box=mfRestoreElement('mfRestorePreview');if(box){box.textContent=message;box.dataset.status=kind;}
}
function mfResetBackupInspection(message){
 mfInspectedBackup=null;
 mfRestoreStatus(message||'اختر نسخة احتياطية لعرض تقرير الفحص.');
 const commit=mfRestoreElement('mfRestoreCommit');if(commit){commit.disabled=true;commit.setAttribute('aria-disabled','true');}
}
function mfTableCounts(tables){return Object.entries(tables||{}).filter(([,v])=>Array.isArray(v)).map(([name,rows])=>`${name}: ${rows.length}`).join(' · ');}
function mfNormalizeActivityPhone(value){
 const digits=String(value??'').replace(/[٠-٩]/g,d=>'0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]).replace(/[^0-9]/g,'');
 if(!digits)return '';
 let n=digits;
 if(n.startsWith('00967'))n=n.slice(5);
 else if(n.startsWith('967')&&n.length>=12)n=n.slice(3);
 if(n.startsWith('0')&&n.length===10)n=n.slice(1);
 return n;
}
function mfPhoneFromProfile(profile){
 if(!profile||typeof profile!=='object')return '';
 return profile.phone??profile.phone_1??profile.phone1??profile.mobile??profile.phone_number??'';
}
function mfCurrentActivityPhone(){
 const settings=window.MyfntRepositories?.settings?.snapshot?.()||window.MyfntRepositories?.settings?.get?.()||window.state?.settings||{};
 const fromSettings=mfPhoneFromProfile(settings?.company);
 if(fromSettings)return fromSettings;
 const scope=window.OzanScope?.read?.()||{};
 const company=window.OzanAuthData?.companies?.find?.(x=>String(x.id)===String(scope.companyId));
 return mfPhoneFromProfile(company);
}
function mfBackupActivityPhone(payload){
 const fromSettings=mfPhoneFromProfile(payload?.settings?.company);
 if(fromSettings)return fromSettings;
 const tables=payload?.database?.tables||{};
 const companyId=payload?.owner?.companyId;
 const rows=[...(Array.isArray(tables.companies)?tables.companies:[]),...(Array.isArray(tables.company_settings)?tables.company_settings:[])];
 const row=rows.find(x=>!companyId||String(x.company_id||x.companyId||x.id)===String(companyId))||rows[0];
 return mfPhoneFromProfile(row);
}
async function mfInspectBackupFile(file,{trustedLocal=false}={}){
 mfResetBackupInspection('جارٍ قراءة الملف والتحقق من البصمة والعلاقات…');
 const progress=mfRestoreElement('mfRestoreProgress'),result=mfRestoreElement('backupResult');
 if(progress)progress.textContent='المرحلة 1/2 — فحص الملف دون كتابة أي بيانات';
 if(result)result.textContent='';
 if(!file)return;
 try{
  if(file.size>30*1024*1024)throw Error('الملف أكبر من الحد المسموح (30 MB)');
  if(!window.MyfntBackup?.decodeFile)throw Error('محرك النسخ غير متاح');
  const wrapper=await window.MyfntBackup.decodeFile(file);
  const payload=wrapper?.payload;
  if(!payload||typeof wrapper.sha256!=='string')throw Error('النسخة غير معتمدة');
  if(payload.databaseSchema!=='myfnt-db-v3.1'||payload.database?.schemaRevision!==17)throw Error('مخطط النسخة غير متوافق مع قاعدة البيانات الحالية');
  validateOzanPayload(payload);validateRestoreFinance(payload);validateNormalizedBackupTables(payload.database?.tables);
  const backupPhone=mfNormalizeActivityPhone(mfBackupActivityPhone(payload));
  const currentPhone=mfNormalizeActivityPhone(mfCurrentActivityPhone());
  if(!backupPhone||!currentPhone)throw Error('تعذر التحقق من رقم هاتف النشاط. تأكد من وجود رقم الهاتف في إعدادات النشاط والنسخة الاحتياطية.');
  if(backupPhone!==currentPhone)throw Error('رقم هاتف النشاط في النسخة لا يطابق رقم الهاتف المسجل في هذا النشاط. لم يتم استيراد أي بيانات.');
  await window.MyfntLocal?.assertBackupRestoreSafe?.();
  if(!window.MyfntAccess?.isActive?.())throw Error('الاستعادة غير متاحة دون اشتراك نشط');
  const tables=payload.database.tables||{};
  const current=await window.MyfntLocal?.exportRows?.();
  const old=current?.tables||{};
  const entries=Object.entries(tables).filter(([,rows])=>Array.isArray(rows));
  const absent=entries.filter(([name])=>!Array.isArray(old[name]));
  if(absent.length)throw Error('تحتوي النسخة جداول غير متاحة محليًا: '+absent.map(([name])=>name).join(', '));
  const beforeCount=entries.reduce((n,[name])=>n+(old[name]?.length||0),0);
  const afterCount=entries.reduce((n,[,rows])=>n+rows.length,0);
  const checks={bookings:tables.bookings?.length||0,payments:tables.payments?.length||0,customers:tables.customers?.length||0,packages:tables.booking_packages?.length||0,settings:tables.company_settings?.length||0};
  const merge=await window.MyfntLocal.safeMergeBackupTables(tables);
  mfInspectedBackup={file,size:file.size,sha256:wrapper.sha256,trustedLocal,tables,mergeToken:merge.token,conflicts:merge.conflicts};
  const detail=Object.entries(merge.report).map(([name,n])=>`${name}: جديد ${n.new} · مطابق ${n.equal} · محلي فقط ${n.localOnly} · تعارض ${n.conflicts}`).join('\n');
  mfRestoreStatus(`تم فحص النسخة دون تغيير بيانات الجهاز.\nرقم هاتف النشاط: مطابق · فحص سلامة الملف: ناجح.\nسجلات جديدة: ${Object.values(merge.report).reduce((n,x)=>n+x.new,0)}.\nالتعارضات: ${merge.conflicts.length}.\nسيُحتفظ بكل السجلات المحلية، ولن تُستبدل السندات أو الحجوزات الموجودة.\n${detail}${merge.conflicts.length?'\nالتعارضات تحتاج مراجعة قبل التنفيذ: '+merge.conflicts.map(c=>c.table+'/'+c.id+': '+c.reason).join('، '):''}`,merge.conflicts.length?'warning':'success');
  if(progress)progress.textContent='اكتمل فحص الدمج الآمن — راجع الأعداد والتعارضات قبل الاعتماد';
  const commit=mfRestoreElement('mfRestoreCommit');if(commit){commit.disabled=merge.conflicts.length>0;commit.setAttribute('aria-disabled',String(merge.conflicts.length>0));}
 }catch(error){mfResetBackupInspection('فشل فحص الملف: '+(error?.message||String(error)));if(progress)progress.textContent='لم تتغير بيانات الجهاز.';}
}
async function mfCommitInspectedBackup(){
 const current=mfInspectedBackup;if(!current)return;
 const commit=mfRestoreElement('mfRestoreCommit');if(commit){commit.disabled=true;commit.setAttribute('aria-busy','true');}
 let committed=false;
 try{
  if(current.conflicts?.length)throw Error('توجد تعارضات تحتاج مراجعة؛ لم يُنفذ الدمج');
  const before=await window.MyfntLocal.exportRows();
  const outcome=await window.MyfntLocal.safeMergeBackupTables(current.tables,{commit:true,expectedToken:current.mergeToken});
  committed=true;
  // Read-only verification on the canonical store. Never mirror a lazy UI subset back into IndexedDB.
  const after=await window.MyfntLocal.exportRows();
  for(const name of ['bookings','customers','payments','booking_packages']){
   const ids=new Set((after.tables?.[name]||[]).map(r=>String(r.id)));
   if((before.tables?.[name]||[]).some(r=>!ids.has(String(r.id)))||(current.tables?.[name]||[]).some(r=>!ids.has(String(r.id)))){
    mfRestoreStatus('تم اعتماد الدمج، لكن تحقق السجلات الدائمة لم ينجح. لا تكرر الاستعادة؛ افحص IndexedDB.','warning');return;
   }
  }
  try{await window.MyfntHydration?.hydrate?.({reason:'backup-safe-merge-readonly'});}catch(error){mfRestoreStatus('الدمج محفوظ في IndexedDB، لكن فشل تحديث العرض: '+error.message+'؛ لا تكرر الاستعادة.','warning');return;}
  const message=`نجح الدمج الآمن: أُضيف ${outcome.added} سجل جديد، وتم التحقق من البيانات الدائمة بالقراءة فقط. لم يُنشأ طابور مزامنة.`;
  mfRestoreElement('backupResult').textContent=message;
  mfRestoreStatus(message,'success');
  mfInspectedBackup=null;
  mfRestoreElement('backupResult')?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
 }catch(error){
  mfRestoreStatus((committed?'تم حفظ الدمج، لكن فشل التحقق أو تحديث العرض. لا تكرر الاستعادة: ':'لم يتم اعتماد الدمج: ')+(error?.message||String(error)),'warning');
  console.error('[safe merge verification]',error);
 }finally{if(commit){commit.removeAttribute('aria-busy');commit.disabled=true;}}
}
window.MyfntBackupRestore=Object.freeze({fromFile:file=>mfInspectBackupFile(file),inspectFile:file=>mfInspectBackupFile(file),inspectLocalRecord:file=>mfInspectBackupFile(file)});

// ربط أحداث الواجهة مرة واحدة؛ واجهات فتح النوافذ تستعمل المدير الموجود أصلاً.
function bindEnhancementEvents(){
  $("#quickAddBooking")?.addEventListener('click',()=>{ozVibrate();openBookingForm();});
  $("#quickTodayBookings")?.addEventListener('click',()=>{goToday();setViewFilter('today');closeAllWindows();window.scrollTo({top:0,behavior:ozPreferences.motion?'smooth':'instant'});});
  $("#openBackupCenter")?.addEventListener('click',()=>switchWindow('backupCenterWindow'));
  $("#openExperienceSettings")?.addEventListener('click',()=>{fillExperienceSettings();switchWindow('experienceWindow');});
  $("#saveExperienceBtn")?.addEventListener('click',saveExperiencePreferences);
  $("#requestNotificationPermission")?.addEventListener('click',requestOzanNotifications);
  $("#backupDownloadBtn")?.addEventListener('click',downloadFullBackup);
  $("#backupRestoreFile")?.addEventListener('change',e=>{const file=e.target.files?.[0];window.mfChosenRestoreFile=file||null;const row=mfRestoreElement('mfRestorePasswordRow');if(row)row.hidden=true;mfInspectBackupFile(file);e.target.value='';});
  $("#mfRestoreInspectAgain")?.addEventListener('click',()=>mfInspectBackupFile(window.mfChosenRestoreFile));
  $("#mfRestoreCommit")?.addEventListener('click',mfCommitInspectedBackup);

  $("#bookingForm")?.addEventListener('submit',()=>ozVibrate());
  $("#receiptForm")?.addEventListener('submit',()=>ozVibrate());
}
