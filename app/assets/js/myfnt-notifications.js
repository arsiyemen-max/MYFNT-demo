/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إدارة الإشعارات والتنبيهات وتحديث حالاتها.
 * الدوال الأساسية الموجودة: `notificationWindow`، `refreshLazyNotificationBookings`، `readMeta`، `writeMeta`، `notificationKey`.
 * نقطة التكامل: `MyfntNotificationCenter`، `MyfntAlertScheduler`.
 * آلية العمل والأداء: اقرأ النطاق المطلوب فقط وتجنب المؤقتات وإعادة الفحص المتكرر.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.0 Step 21N — Smart Notification Engine v3 / bounded transient timeline. */
'use strict';
(()=>{
 const tz='Asia/Aden', q=id=>document.getElementById(id), esc=s=>escapeHtml(String(s??''));
 const scope=()=>window.OzanScope?.read?.(), storageKey=()=>`myfnt.alert.approvals.v25.${encodeURIComponent(scope()?.companyId||'no-company')}`;
 const companyReminderTime=()=>window.MyfntCommunicationPolicy?.policy?.().preferredSendTime||state?.settings?.communication?.preferredSendTime||state?.settings?.company?.notifyTime||'09:00';
 const INTERNAL_DAY_TIME='09:00';
 // RC35: لا يجوز إعادة استخدام بيانات الإشعارات بعد تغيير مساحة الشركة.
 const lazyNotificationState={bookings:[],loadedAt:0,loading:null,companyId:'',requestCompany:''};
 const notificationBookings=()=>window.MyfntDomainRuntime?.lazy&&lazyNotificationState.companyId===String(scope()?.companyId||'')?lazyNotificationState.bookings:(window.MyfntRepositories?.bookings?.all?.()||state?.bookings||[]);
 function notificationWindow(){
   const today=todayInZone(),alerts=reminders(),prefDays=Number(window.ozPreferences?.reminderDays||1),settingDays=Math.max(0,...((state?.settings?.reminders||[]).map(Number).filter(Number.isFinite)),prefDays,10);
   let before=Math.max(14,settingDays),after=45;
   for(const r of alerts){const v=Math.max(0,Number(r?.value||0)),days=r?.unit==='hours'?Math.ceil(v/24):r?.unit==='minutes'?Math.ceil(v/1440):v;if(r?.direction==='after')after=Math.max(after,Math.min(days+2,36500));else before=Math.max(before,Math.min(days+2,36500));}
   // RC35: حساب حدود التاريخ بمنتصف النهار UTC حتى لا ينقص يومًا عند التحويل من +03.
   const base=Date.parse(today+'T12:00:00Z'),fmt=ms=>new Date(ms).toISOString().slice(0,10);
   return {from:fmt(base-after*86400000),to:fmt(base+before*86400000)};
 }
 async function refreshLazyNotificationBookings({force=false}={}){
   if(!window.MyfntDomainRuntime?.lazy||!window.MyfntQuery?.notificationBookingCandidates)return notificationBookings();
   const now=Date.now(),companyId=String(scope()?.companyId||'');
   if(!force&&companyId===lazyNotificationState.companyId&&now-lazyNotificationState.loadedAt<30000)return lazyNotificationState.bookings;
   if(lazyNotificationState.loading&&lazyNotificationState.requestCompany===companyId)return lazyNotificationState.loading;
   // تغيير الشركة يبطل النتائج القديمة حتى لو كان هناك طلب سابق لم ينتهِ.
   lazyNotificationState.requestCompany=companyId;
   const request=(async()=>{const range=notificationWindow(),rows=await window.MyfntQuery.notificationBookingCandidates({...range,pastLimit:180,limit:20000});
     if(companyId!==String(scope()?.companyId||'')||lazyNotificationState.requestCompany!==companyId)return [];
     if(rows.length>=20000)throw Error('مرشحو التنبيهات بلغوا حد القراءة؛ لا يمكن اعتماد قائمة ناقصة');
     lazyNotificationState.bookings=rows;lazyNotificationState.companyId=companyId;lazyNotificationState.loadedAt=Date.now();state._notificationCache=null;return rows;
   })().catch(error=>{console.warn('[notifications lazy query]',error);return companyId===lazyNotificationState.companyId?lazyNotificationState.bookings:[];}).finally(()=>{if(lazyNotificationState.loading===request)lazyNotificationState.loading=null;});
   lazyNotificationState.loading=request;
   return lazyNotificationState.loading;
 }


 // Persistent in-app event notifications (bookings/payments/messages/sync).
 // Smart reminders remain computed in ui.js; these rows make the inbox useful even when no reminder is due now.
 const eventStorageKey=()=>`myfnt.notifications.events.v1.${encodeURIComponent(scope()?.companyId||'no-company')}`;
 // Keep the parsed inbox in memory for this company; invalidate on every local write or cross-tab storage event.
 let eventRowsCacheKey='',eventRowsCache=null;
 const metaStorageKey=()=>`myfnt.notifications.meta.v2.${encodeURIComponent(scope()?.companyId||'no-company')}`;
 function readMeta(){try{const m=JSON.parse(safeStorage.get(metaStorageKey())||'{}')||{};return {snoozes:m.snoozes&&typeof m.snoozes==='object'?m.snoozes:{}};}catch{return {snoozes:{}};}}
 function writeMeta(m){safeStorage.set(metaStorageKey(),JSON.stringify({snoozes:m?.snoozes||{}}));}
 function notificationKey(n){return String(n?.dedupeKey||n?.id||'');}
 function isSnoozed(n,now=Date.now(),snoozes=null){const key=notificationKey(n),until=Number((snoozes||readMeta().snoozes)[key]||0);return !!key&&until>now;}
 function snoozeUntil(mode){const now=new Date();if(mode==='hour')return Date.now()+3600000;if(mode==='evening'){const d=new Date();d.setHours(19,0,0,0);if(d.getTime()<=Date.now())d.setDate(d.getDate()+1);return d.getTime();}const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,0,0,0);return d.getTime();}
 function snooze(n,mode='hour'){const key=notificationKey(n);if(!key)return false;const m=readMeta();m.snoozes[key]=snoozeUntil(mode);writeMeta(m);state._notificationCache=null;try{renderNotificationBadge?.();renderNotifications?.();}catch{}return true;}
 function clearExpiredSnoozes(){const m=readMeta(),now=Date.now();let changed=false;for(const [k,v] of Object.entries(m.snoozes))if(Number(v)<=now){delete m.snoozes[k];changed=true;}if(changed)writeMeta(m);}
 function readEventRows(){
   const key=eventStorageKey();
   if(eventRowsCache&&eventRowsCacheKey===key)return eventRowsCache;
   try{const rows=JSON.parse(safeStorage.get(key)||'[]');eventRowsCacheKey=key;eventRowsCache=Array.isArray(rows)?rows:[];return eventRowsCache;}catch{eventRowsCacheKey=key;eventRowsCache=[];return eventRowsCache;}
 }
 function writeEventRows(rows){
   const now=Date.now(),cutoff=now-30*86400000;
   const timelineAt=x=>Number(x?.updatedAt||x?.createdAt||0);
   const cleaned=(Array.isArray(rows)?rows:[]).filter(x=>{
     if(notificationExpiredAfterRead(x,now))return false;
     if(x?.type==='smart.bundle'&&!x?.resolvedAt)return true;
     if(x?.type==='smart.digest'&&String(x?.date||'')===todayInZone())return true;
     const expires=Number(x?.expiresAt||0);if(expires>0&&expires<=now)return false;return Number(x?.createdAt||0)>=cutoff||Number(x?.resolvedAt||0)>=now-86400000;
   }).sort((a,b)=>timelineAt(b)-timelineAt(a)||Number(a?.priority||0)-Number(b?.priority||0)).slice(0,500);
   const key=eventStorageKey();
   if(safeStorage.set(key,JSON.stringify(cleaned))===false){
     // If every row was removed (e.g. after confirmed delete), eviction is safer
     // than leaving stale notification bodies behind on a quota-full device.
     if(cleaned.length===0&&safeStorage.remove(key)===true){
       eventRowsCacheKey=key;eventRowsCache=[];return [];
     }
     console.warn('[Myfnt notifications] could not persist inbox cleanup');
     return rows;
   }
   eventRowsCacheKey=key;eventRowsCache=cleaned;
   return cleaned;
 }
 async function mirrorEvent(){
   // Step 21C: generated inbox events are device-local/transient and intentionally NOT mirrored
   // into domain IndexedDB or sync outbox. Alert rules are the shared configuration entity.
   return false;
 }
 // Historical operational notifications may contain the account label in the title.
 // Keep their ID, timestamps and read receipts intact; only project their display.
 function projectActivity(row){
   const type=String(row?.type||'');
   if(!/^(booking|payment)\.(created|updated|cancelled|voided|activity)$/.test(type))return row;
   let name=String(row.actorSessionName||'').trim();
   if(!name&&type.endsWith('.activity')){const parts=String(row.actorName||'').split(' · ');if(parts.length===2)name=parts[1].trim();}
   name=name||'جلسة غير معروفة';
   const titles={'booking.created':`أنشأ ${name} حجزًا جديدًا`,'booking.updated':`عدّل ${name} حجزًا`,'booking.cancelled':`ألغى ${name} حجزًا`,'payment.created':`سجّل ${name} حركة مالية`,'payment.updated':`عدّل ${name} حركة مالية`,'payment.voided':`ألغى ${name} حركة مالية`};
   let title=titles[type];if(type.endsWith('.activity')){
     if(row.actorSessionName)title=row.title;
     else if(String(row.title||'').startsWith('أنشأ '))title=`أنشأ ${name} حجزًا جديدًا`;
     else if(String(row.title||'').startsWith('سجّل '))title=`سجّل ${name} حركة مالية`;
     else title=type==='booking.activity'?`نشاط حجز من ${name}`:`نشاط مالي من ${name}`;
   }
   return {...row,title,actorSessionName:name};
 }
 function eventItems(){
   clearExpiredSnoozes();
   const now=Date.now(),rows=readEventRows(),keep=[],out=[],currentUserId=String(scope()?.userId||''),snoozes=readMeta().snoozes;
   for(const row of rows){
     // Remove inbox content after 24h even if the underlying issue is unresolved.
     // The durable read receipt is intentionally retained to prevent regeneration.
     if(notificationExpiredAfterRead(row,now))continue;
     const scheduled=Date.parse(row?.scheduledAt||'');if(Number.isFinite(scheduled)&&scheduled>now){keep.push(row);continue;}
     if(row?.resolvedAt&&now-Number(row.resolvedAt)>86400000)continue;
     keep.push(row);
     if(Array.isArray(row.recipientUserIds)&&row.recipientUserIds.length&&!row.recipientUserIds.map(String).includes(currentUserId))continue;
     if(isSnoozed(row,now,snoozes))continue;
     out.push({...projectActivity(row),date:row.date||'',eventNotification:true,resolved:!!row.resolvedAt});
   }
   if(keep.length!==rows.length)writeEventRows(keep);
   return out;
 }
 function addEvent({id='',type='system',bookingNo='',bookingId='',priority=3,tone='primary',icon='fa-bell',title='إشعار',text='',date='',dedupeKey='',target=null,scheduledAt='',urgent=false,recipientUserIds=null,actorId='',actorName='',actorSessionName='',actorSessionId='',tag='',tagTone='',expiresAt=0}){
   const rows=readEventRows(),key=dedupeKey||id||`${type}:${bookingId}:${title}:${text}`;
   const identity={id:id||`event:key:${encodeURIComponent(key)}`,dedupeKey:key};
   if(notificationExpiredAfterRead(identity)||window.MyfntNotificationDismissals?.isDismissed?.(identity))return null;
   const existing=rows.find(x=>x.dedupeKey===key);
   if(existing)return existing;
   const row={id:id||`event:key:${encodeURIComponent(key)}`,dedupeKey:key,type,bookingNo:String(bookingNo||''),bookingId:String(bookingId||target?.bookingId||''),target:target||null,priority:Number.isFinite(Number(priority))?Number(priority):3,tone,icon,title:String(title||'إشعار'),text:String(text||''),date:String(date||''),scheduledAt:String(scheduledAt||''),urgent:!!urgent,recipientUserIds:Array.isArray(recipientUserIds)?[...new Set(recipientUserIds.map(String).filter(Boolean))]:null,actorId:String(actorId||''),actorName:String(actorName||''),actorSessionName:String(actorSessionName||''),actorSessionId:String(actorSessionId||''),tag:String(tag||'').slice(0,70),tagTone:String(tagTone||''),createdAt:Date.now(),expiresAt:Number(expiresAt||0)||0};
   writeEventRows([row,...rows]);mirrorEvent(row);state._notificationCache=null;try{renderNotificationBadge?.();}catch{};try{if(q('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch{};
   document.dispatchEvent(new CustomEvent('myfnt:notification-created',{detail:{id:row.id,type:row.type,bookingId:row.bookingId}}));
   return row;
 }
 function latestPaymentForBooking(bookingId){try{return (window.MyfntRepositories?.payments?.byBooking?.(bookingId)||[]).filter(x=>x.status!=='voided').sort((a,b)=>Number(b.createdAt||b.created_at||0)-Number(a.createdAt||a.created_at||0))[0]||null;}catch{return null;}}
 // Booking/payment activity is emitted only by the confirmed local save event.
 // Never reconstruct this activity by scanning records on startup or sync pull.
 function addOperationalActivity(){return null;} // CommunicationPolicy.handle owns the single notification.
 // Validate only the booking that has actually changed. Do not scan all bookings at login.
 function reconcileChangedBooking(b){
   if(!b?.id||!scope()?.companyId)return 0;
   const id=String(b.id),rows=readEventRows(),key=`smart:bundle:${id}`;
   const old=rows.find(x=>x.type==='smart.bundle'&&x.dedupeKey===key);
   const options=state?.settings?.smartNotifications||{};
   const checksEnabled=options.enabled!==false&&state?.settings?.communication?.enabled!==false;
   const issues=[];
   if(checksEnabled&&!['cancelled','archived'].includes(String(b.status||''))){
     const customer=window.MyfntRepositories?.customers?.get?.(b.customerId)||{};
     const phone=String(b.phone||customer.phone||customer.phone1||'').trim();
     const price=Number(b.amount??b.agreedTotal??b.agreed_total??0);
     const allow=code=>options?.events?.[code]!==false;
     const required=state?.settings?.bookingUi?.requiredFields||{};
     const ui=state?.settings?.bookingUi||{};
     if(!phone&&allow('booking.phone_missing'))issues.push(smartIssue('missing-phone',{level:'high',title:'رقم هاتف العميل غير موجود',text:'أضف رقم هاتف العميل لإكمال بيانات الحجز'}));
     if(!b.packageId&&required.package===true&&allow('booking.package_missing'))issues.push(smartIssue('missing-package',{level:'high',title:'الباقة المطلوبة غير محددة',text:'حدد الباقة وفق إعدادات الشركة'}));
     if((!Number.isFinite(price)||price<=0)&&allow('booking.amount_missing'))issues.push(smartIssue('missing-price',{level:'high',title:'قيمة الحجز غير محددة',text:'حدد مبلغ الحجز من شاشة التعديل'}));
     // Only raise a real financial inconsistency; ordinary outstanding balances aren't faults.
     const paid=Number(b.paid??b.paidAmount??0);
     if(Number.isFinite(price)&&price>0&&Number.isFinite(paid)&&paid<=0&&
       (ui.requireExactDeposit===true||required.paid===true)&&allow('booking.no_payment'))
       issues.push(smartIssue('no-payment',{level:'high',title:'لم تُسجل دفعة للحجز',text:'أضف سند قبض لتغطية العربون أو المبلغ المستحق'}));
     if(Number.isFinite(price)&&price>0&&Number.isFinite(paid)&&paid>price&&allow('booking.overpaid'))issues.push(smartIssue('overpaid',{level:'critical',title:'المدفوع أكبر من قيمة الحجز',text:'راجع إجمالي الحجز وسندات القبض'}));
   }
   if(!issues.length){
     if(!old)return 0;
     writeEventRows(rows.filter(x=>x!==old));state._notificationCache=null;return -1;
   }
   // Upsert uses a stable per-booking identity; read/dismiss receipts prevent replay.
   const saved=upsertSmartBundle(b,issues);
   if(saved){state._notificationCache=null;return 1;}
   return 0;
 }
 function todayInZone(){const f=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}),parts=Object.fromEntries(f.formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return `${parts.year}-${parts.month}-${parts.day}`;}
 function dayDiff(day){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(day||'')))return null;const a=Date.parse(todayInZone()+'T00:00:00+03:00'),b=Date.parse(String(day)+'T00:00:00+03:00');return Math.round((b-a)/86400000);}
 // RC104: dynamic balance follow-ups. Nothing is written to notifications, outbox, payments or SMS.
 // Only a minimal read/dismiss receipt may be stored by the existing notification UI.
 let followupData=[],followupScope='',followupDay='',followupFetched=0,followupPromise=null,followupTimer=0,followupWarning='';
 const followupVisible=()=>followupScope===String(scope()?.companyId||'')&&followupDay===todayInZone()?followupData:[];
 async function refreshBalanceFollowups({force=false}={}){
   const tenant=String(scope()?.companyId||'');if(!tenant||!window.MyfntQuery?.balanceFollowupCandidates)return [];
   const day=todayInZone();if(!force&&tenant===followupScope&&day===followupDay&&Date.now()-followupFetched<5*60000)return followupVisible();
   if(followupPromise)return followupPromise;
   const request=(async()=>{
     const data=await window.MyfntQuery.balanceFollowupCandidates({daysAhead:3,scanLimit:15000,matchLimit:100});
     if(tenant!==String(scope()?.companyId||'')||day!==todayInZone())return [];
     const enabled=state?.settings?.smartNotifications?.events?.['balance.remaining']!==false;
     const rows=[],previousTimes=new Map((tenant===followupScope?followupData:[]).map(n=>[n.id,n.createdAt]));
     if(enabled){for(const b of data.items){const offset=dayDiff(b.date);if(offset===null||offset>3)continue;
       const past=offset<0,period=past?'overdue-week-'+Math.floor(Date.parse(day+'T12:00:00Z')/604800000):'upcoming-'+day;
       const key=`balance-followup:${tenant}:${b.id}:${period}`;
       const amount=(b.remainingMinor/100).toLocaleString('en-US',{maximumFractionDigits:2});
       const ref=window.MyfntActivityBanner?.businessNumber?.(b.bookingNo,b.id);const label=ref?'#'+ref:'الحجز';
       rows.push({id:key,dedupeKey:key,type:'balance.followup',bookingId:b.id,
         priority:past?-2:offset<=1?-1:1,tone:past?'warning':'primary',icon:'fa-wallet',
         title:past?'متبقي بعد موعد المناسبة':'حجز قريب عليه مبلغ متبقٍ',
         text:`${label} · ${b.name||'عميل'} · ${b.date} · المتبقي ${amount} ${b.currency} · متابعة العميل`,
         date:b.date,createdAt:previousTimes.get(key)||Date.now(),attention:true,localOnly:true,
         target:{kind:'booking',id:b.id,bookingId:b.id}});
     }}
     if(rows.length){
       const past=rows.filter(x=>x.title==='متبقي بعد موعد المناسبة').length;
       const upcoming=rows.length-past;
       const key=`balance-followup-digest:${tenant}:${day}`;
       rows.unshift({id:key,dedupeKey:key,type:'balance.followup-digest',bookingId:'',
         priority:-2,tone:'warning',icon:'fa-list-check',title:'متابعة أرصدة الحجوزات',
         text:`${past} حجوزات مضى موعدها، و${upcoming} حجوزات خلال 3 أيام · افتح التفاصيل لمتابعة العملاء${data.truncated?' · النتائج محدودة':''}`,
         date:day,createdAt:previousTimes.get(key)||Date.now(),attention:true,localOnly:true,target:null});
     }
     followupData=rows;followupScope=tenant;followupDay=day;followupFetched=Date.now();
     followupWarning=data.truncated?'بعض الحجوزات الأقدم لم تدخل الفحص المحدود':data.invalid?'حجوزات برصيد غير صالح لم تُحتسب':'';
     if(followupWarning)console.warn('[Myfnt balance followups]',followupWarning,{scanned:data.scanned,invalid:data.invalid,truncated:data.truncated});
     state._notificationCache=null;
     try{renderNotificationBadge?.();if(q('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch{}
     try{window.MyfntBrowserInbox?.schedule?.();}catch{}
     return rows;
   })().catch(e=>{console.warn('[Myfnt balance followups] query failed',e);return followupVisible();}).finally(()=>{if(followupPromise===request)followupPromise=null;});
   followupPromise=request;return request;
 }
 function scheduleBalanceFollowups({force=false}={}){
   clearTimeout(followupTimer);
   followupTimer=setTimeout(()=>{if(document.visibilityState==='hidden')return;
     const run=()=>refreshBalanceFollowups({force}).catch(e=>console.warn('[balance followups]',e));
     if(typeof requestIdleCallback==='function')requestIdleCallback(run,{timeout:4000});else run();
   },force?700:1800);
 }
 function severityMeta(level){return ({critical:{priority:-6,tone:'danger'},high:{priority:-2,tone:'warning'},normal:{priority:1,tone:'primary'},low:{priority:3,tone:'primary'}})[level]||{priority:2,tone:'primary'};}
 function smartIssue(code,{level='normal',title,text,action='preview',label='فتح الحجز'}={}){const eventCode=({
   'missing-price':'booking.amount_missing','missing-phone':'booking.phone_missing','missing-package':'booking.package_missing','no-payment':'booking.no_payment','overpaid':'booking.overpaid','balance':'balance.remaining','event-today':'booking.today','event-tomorrow':'booking.tomorrow','event-two-days':'booking.two_days','past-balance':'booking.unpaid_after_event','temporary-expired':'booking.temporary_expired','temporary-soon':'booking.temporary_soon'
  })[code]||`smart.${code}`;
  const suggested={'missing-phone':['phone','إضافة رقم الهاتف'],'missing-price':['amount','تحديد المبلغ'],'missing-package':['package','اختيار الباقة'],'no-payment':['receipt','إضافة دفعة']};
  if(action==='preview'&&suggested[code])[action,label]=suggested[code];
  return {code,eventCode,eventDefinition:window.MyfntEventRegistry?.definition?.(eventCode)||null,level,title:String(title||'تنبيه'),text:String(text||''),action,label};}
 function upsertSmartBundle(booking,issues,sharedRows=null,sharedIndex=null){
   const rows=sharedRows||readEventRows(),key=`smart:bundle:${booking.id}`,existing=sharedIndex?sharedIndex.get(key):rows.find(x=>x.dedupeKey===key),now=Date.now();
   if(notificationExpiredAfterRead({id:existing?.id||`event:smart:bundle:${encodeURIComponent(booking.id)}`,dedupeKey:key},now)){
     if(existing){const i=rows.indexOf(existing);if(i>=0)rows.splice(i,1);sharedIndex?.delete(key);if(!sharedRows)writeEventRows(rows);}
     return null;
   }
   const order={critical:0,high:1,normal:2,low:3},sorted=[...issues].sort((a,b)=>(order[a.level]??9)-(order[b.level]??9));
   const top=sorted[0]||smartIssue('general'),sev=severityMeta(top.level),label=window.MyfntActivityBanner?.businessNumber?.(booking.bookingNo,booking.id)?`#${window.MyfntActivityBanner.businessNumber(booking.bookingNo,booking.id)}`:'الحجز';
   const title=sorted.length>1?`${label} يحتاج انتباه`:top.title;
   const text=sorted.length>1?sorted.slice(0,4).map(x=>x.title).join(' · '):top.text;
   const signature=JSON.stringify({title,text,date:String(booking.date||''),severity:top.level,issues:sorted.map(x=>[x.code,x.level,x.title,x.text])}),previousSignature=existing?.contentSignature||'';
   const next={id:existing?.id||`event:smart:bundle:${encodeURIComponent(booking.id)}`,dedupeKey:key,type:'smart.bundle',bookingId:String(booking.id||''),target:{kind:'booking',id:booking.id,bookingId:booking.id},priority:sev.priority,tone:sev.tone,icon:top.level==='critical'?'fa-triangle-exclamation':'fa-wand-magic-sparkles',title,text,date:String(booking.date||''),scheduledAt:'',urgent:top.level==='critical',recipientUserIds:null,actorId:'system',actorName:'Myfnt',issues:sorted,severity:top.level,attention:true,status:'active',resolvedAt:0,createdAt:existing?.createdAt||now,updatedAt:existing&&previousSignature===signature?Number(existing.updatedAt||existing.createdAt||now):now,contentSignature:signature};
   if(existing){/* RC30: تحديث النص لا يبدّل هوية التنبيه ولا يعيد فتح إيصال القراءة. */Object.assign(existing,next);}else rows.push(next);if(sharedIndex)sharedIndex.set(key,next);if(!sharedRows)writeEventRows(rows);return next;
 }
 function resolveInactiveBundles(activeBookingIds,sharedRows=null){
   const rows=sharedRows||readEventRows(),now=Date.now();let changed=false;
   for(const row of rows){if(row.type!=='smart.bundle'||row.resolvedAt||activeBookingIds.has(String(row.bookingId||'')))continue;row.resolvedAt=now;row.status='resolved';row.priority=8;row.tone='success';row.icon='fa-circle-check';row.title='تمت معالجة تنبيهات الحجز';row.text='اختفت الأسباب التي كانت تحتاج انتباهًا.';row.updatedAt=now;changed=true;}
   if(changed&&!sharedRows)writeEventRows(rows);return changed;
 }
 function buildDigest(bookings,bundles,sharedRows=null){
   const dayKey=todayInZone(),rows=sharedRows||readEventRows(),key=`smart:digest:${dayKey}`,existing=rows.find(x=>x.dedupeKey===key),activeBookings=bookings.filter(b=>!['cancelled','archived'].includes(b.status)),todayCount=activeBookings.filter(b=>dayDiff(b.date)===0).length;
   if(notificationExpiredAfterRead({id:existing?.id||`event:smart:digest:${encodeURIComponent(dayKey)}`,dedupeKey:key})){
     if(existing){const i=rows.indexOf(existing);if(i>=0)rows.splice(i,1);if(!sharedRows)writeEventRows(rows);}
     return null;
   }
   const active=bundles.filter(Boolean),critical=active.filter(x=>x.severity==='critical').length,high=active.filter(x=>x.severity==='high').length;
   const totalRemaining=activeBookings.reduce((sum,b)=>sum+Math.max(0,Number(b.amount||0)-Number(b.paid||0)),0);
   if(!active.length&&!todayCount)return null;
   const now=Date.now(),meta=critical?severityMeta('critical'):high?severityMeta('high'):severityMeta('normal');
   const text=[todayCount?`${todayCount} مناسبة اليوم`:'',critical?`${critical} عاجل`:'',high?`${high} أولوية عالية`:'',totalRemaining>0?`متبقي ${totalRemaining.toLocaleString('en-US')}`:''].filter(Boolean).join(' · ');
   const signature=JSON.stringify({text,critical,high,todayCount,totalRemaining}),previousSignature=existing?.contentSignature||'';
   const next={id:existing?.id||`event:smart:digest:${encodeURIComponent(dayKey)}`,dedupeKey:key,type:'smart.digest',bookingId:'',target:null,priority:meta.priority,tone:meta.tone,icon:'fa-chart-line',title:'ملخص اليوم',text,date:dayKey,scheduledAt:'',urgent:critical>0,recipientUserIds:null,actorId:'system',actorName:'Myfnt',attention:critical>0||high>0,severity:critical?'critical':high?'high':'normal',createdAt:existing?.createdAt||now,updatedAt:existing&&previousSignature===signature?Number(existing.updatedAt||existing.createdAt||now):now,contentSignature:signature};
   if(existing){/* RC30: تحديث النص لا يبدّل هوية التنبيه ولا يعيد فتح إيصال القراءة. */Object.assign(existing,next);}else rows.unshift(next);if(!sharedRows)writeEventRows(rows);return next;
 }
 function reconcileSmartInsights(){
   // Never rebuild the smart inbox from historical bookings during login or sync.
   // Issue creation/cleanup is triggered only by an actual local booking/payment edit.
   return 0;
 }

 function mergeItems(items){
   const list=Array.isArray(items)?items:[],bundleBookings=new Set(list.filter(x=>x.type==='smart.bundle'&&!x.resolved).map(x=>String(x.bookingId||''))),legacy=new Set(['balance','overdue','pending','today','phone']);
   const seen=new Set(),semantic=new Set(),now=Date.now(),snoozes=readMeta().snoozes;
   return list.filter(n=>{
     if(notificationExpiredAfterRead(n,now)||bundleBookings.has(String(n.bookingId||''))&&legacy.has(n.type))return false;
     const key=notificationKey(n);
     if(key&&seen.has(key))return false;
     // Two schedulers may describe the same reminder. Keep different rules/events,
     // but suppress identical text and target for this occurrence.
     const comparable=['reminder','today','pending','balance','overdue','phone'].includes(String(n.type||''));
     const signature=comparable?JSON.stringify([n.type,n.bookingId,n.date,n.title,n.text]):'';
     if(signature&&semantic.has(signature))return false;
     if(isSnoozed(n,now,snoozes))return false;
     if(key)seen.add(key);if(signature)semantic.add(signature);
     return true;
   });
 }
 function pruneDismissed(){
   const rows=readEventRows(),kept=rows.filter(row=>!window.MyfntNotificationDismissals?.isDismissed?.(row));
   if(kept.length!==rows.length)writeEventRows(kept);
   state._notificationCache=null;return rows.length-kept.length;
 }
 function pruneExpiredReads(){
   const rows=readEventRows(),now=Date.now(),kept=rows.filter(row=>!notificationExpiredAfterRead(row,now));
   if(kept.length===rows.length)return 0;
   writeEventRows(kept);state._notificationCache=null;
   return rows.length-kept.length;
 }
 // No heavy query or notification regeneration at startup: only the bounded local event cache.
 const TRANSIENT_SWEEP_GAP=12*3600000;
 let lastTransientSweep=0,sweepTask=0;
 function sweepTransient({force=false}={}){
  if(document.visibilityState==='hidden')return 0;
  const now=Date.now();if(!force&&now-lastTransientSweep<TRANSIENT_SWEEP_GAP)return 0;
  lastTransientSweep=now;
  const rows=readEventRows(),kept=rows.filter(row=>{
   if(notificationExpiredAfterRead(row,now)||window.MyfntNotificationDismissals?.isDismissed?.(row))return false;
   if(row?.resolvedAt&&now-Number(row.resolvedAt)>86400000)return false;
   if(Number(row?.expiresAt||0)>0&&Number(row.expiresAt)<=now)return false;
   return true;
  });
  clearExpiredSnoozes();
  if(kept.length!==rows.length){writeEventRows(kept);state._notificationCache=null;return rows.length-kept.length;}
  return 0;
 }
 let dbCleanupRunning=false,dbCleanupAtByWorkspace=new Map();
 async function sweepDeviceStore({force=false}={}){
  if(dbCleanupRunning||document.visibilityState==='hidden'||!window.MyfntLocal?.purgeNotificationTransients)return;
  const s=scope(),ws=String(s?.companyId||'')+':'+String(s?.userId||'');
  if(!s?.companyId||!s?.userId||(!force&&Date.now()-Number(dbCleanupAtByWorkspace.get(ws)||0)<3600000))return;
  dbCleanupRunning=true;
  try{await window.MyfntLocal.purgeNotificationTransients();dbCleanupAtByWorkspace.set(ws,Date.now());}
  catch(e){console.warn('[notifications transient db cleanup]',e);}
  finally{dbCleanupRunning=false;}
 }
 function scheduleTransientSweep(){
  if(sweepTask||document.visibilityState==='hidden')return;
  const run=()=>{sweepTask=0;try{sweepTransient();}catch(e){console.warn('[notifications idle sweep]',e);}sweepDeviceStore().catch(()=>{});};
  if(typeof requestIdleCallback==='function')sweepTask=requestIdleCallback(run,{timeout:5000});
  else sweepTask=setTimeout(run,1800);
 }
 function needsAttention(n){return !n?.resolved&&(n?.attention===true||n?.type==='smart.bundle'||Number(n?.priority)<=1||n?.tone==='danger'||n?.type==='message'&&String(n?.title||'').includes('فشل'));}
 // Same five defaults shown in Advanced > Alert Rules. Use them only when rules
 // have never been initialized. An explicit [] means the user disabled/deleted them.
 const DEFAULT_IN_APP_RULES=Object.freeze([
  {id:'default-before-10',name:'قبل المناسبة بـ10 أيام',direction:'before',value:10},
  {id:'default-before-3',name:'قبل المناسبة بـ3 أيام',direction:'before',value:3},
  {id:'default-before-1',name:'قبل المناسبة بيوم',direction:'before',value:1},
  {id:'default-event-day',name:'يوم المناسبة',direction:'before',value:0},
  {id:'default-overdue',name:'بعد المناسبة بيوم',direction:'after',value:1}
 ].map(r=>Object.freeze({...r,unit:'days',channels:['inApp'],recipient:'staff',staffMessage:'تذكير بالحجز {number}: {name} - {date} - {package} - {remaining}'})));
 const reminders=()=>{
  const configured=state?.settings?.alertTemplates;
  if(Array.isArray(configured))return configured;
  // No session/company yet: do not fabricate reminders on the login screen.
  return scope()?.companyId?DEFAULT_IN_APP_RULES:[];
 };
 const booked=()=>notificationBookings();
 const pad=n=>String(n).padStart(2,'0');
 const validTime=t=>/^([01]\d|2[0-3]):[0-5]\d$/.test(String(t));
 function offsetMs(utc,zone=tz){
   // Resolve UTC offset via Intl, including DST if server config later changes timezone.
   try{const f=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'shortOffset',year:'numeric'});
     const raw=f.formatToParts(new Date(utc)).find(x=>x.type==='timeZoneName')?.value||'';
     const match=raw.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
     if(!match)return raw==='GMT'?0:3*3600000;
     return (match[1]==='-'?-1:1)*(Number(match[2])*60+Number(match[3]||0))*60000;
   }catch{return 3*3600000;}
 }
 function zonedEpoch(day,time,zone=tz){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!validTime(time))return null;
   const [y,m,d]=day.split('-').map(Number),[hh,mm]=time.split(':').map(Number);
   const local=Date.UTC(y,m-1,d,hh,mm);if(new Date(local).toISOString().slice(0,10)!==day)return null;
   let utc=local-offsetMs(local,zone);utc=local-offsetMs(utc,zone);return utc;
 }
 function eventTimes(b){
   const dates=typeof bookingOccurrences==='function'?bookingOccurrences(b):[b.date];
   return (Array.isArray(dates)?dates:[b.date]).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0,30);
 }
 function scheduleOne(rule,b,eventDay){
   if(rule?.enabled===false)return null;
   const unit=({days:86400000,hours:3600000,minutes:60000})[rule.unit]||86400000;
   const value=Number(rule.value||0);if(!Number.isFinite(value)||value<0||value>36500)return null;
   const preferred=validTime(companyReminderTime())?companyReminderTime():INTERNAL_DAY_TIME;
   const usesDay=rule.unit==='days'||!rule.unit;
   const event=zonedEpoch(eventDay,b.hasTime&&validTime(b.timeFrom)?b.timeFrom:preferred);if(event===null)return null;
   const relative=event+(rule.direction==='after'?1:-1)*value*unit;
   if(!usesDay)return relative; // الساعات/الدقائق دقيقة؛ القواعد اليومية تستخدم وقت الشركة المفضل للتنبيه الداخلي.
   const f=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'});
   const parts=Object.fromEntries(f.formatToParts(new Date(relative)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
   return zonedEpoch(`${parts.year}-${parts.month}-${parts.day}`,preferred);
 }
 function sameRuleDayAtCompanySmsTime(epoch){const f=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}),parts=Object.fromEntries(f.formatToParts(new Date(epoch)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value])),time=validTime(companyReminderTime())?companyReminderTime():'09:00';return zonedEpoch(`${parts.year}-${parts.month}-${parts.day}`,time);}
 function smsDueEpoch(rule,baseEpoch){if(baseEpoch==null)return null;const mode=String(rule?.recipient||'staff'),dayBased=!rule?.unit||rule.unit==='days';if(!dayBased||!['staff','both'].includes(mode))return baseEpoch;const staff=sameRuleDayAtCompanySmsTime(baseEpoch);return staff==null?baseEpoch:Math.min(baseEpoch,staff);}
 function due(now=Date.now()){
   if(!scope()||!Array.isArray(reminders()))return [];
   const items=[];
   for(const b of booked()){
     if(['cancelled','archived'].includes(b.status))continue;
     for(const rule of reminders()){
       const ruleEvent=String(rule.id||'').startsWith('default-before')||String(rule.id||'')==='default-event-day'?'event.approaching':'custom.alert';
       const communicationGate=window.MyfntCommunicationPolicy?.policy?.().events?.[ruleEvent];
       if(communicationGate&&(communicationGate.enabled===false||communicationGate.inApp===false))continue;
       if(!rule||rule.enabled===false||!['staff','both'].includes(rule.recipient)||!rule.channels?.includes('inApp'))continue;
       for(const eventDay of eventTimes(b)){
         const scheduled=scheduleOne(rule,b,eventDay);
         if(scheduled==null||now<scheduled||now-scheduled>86400000)continue;
         const title=String(rule.name||'تنبيه');
         const message=window.MyfntCommunicationPolicy?.formatTemplate?.('custom.alert',rule.staffMessage||title,{booking:b,message:title},'staff')||String(rule.staffMessage||title);
         items.push({id:`preferred:${rule.id}:${b.id}:${eventDay}`,type:'reminder',bookingId:b.id,priority:rule.priority==='critical'?-6:rule.priority==='high'?-2:3,date:eventDay,
           icon:rule.priority==='critical'?'fa-triangle-exclamation':'fa-bell',tone:rule.priority==='critical'?'danger':'primary',title,text:message,scheduledAt:scheduled,
           localOnly:true,target:{kind:'booking',id:b.id,bookingId:b.id},createdAt:scheduled});
       }
     }
   }
   return items;
 }
 // Read-only rule diagnosis. Never creates notifications during login or audit.
 function diagnoseTomorrow(now=Date.now()){
   const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'});
   const dayOf=when=>{const parts=Object.fromEntries(dayFormat.formatToParts(new Date(when)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return `${parts.year}-${parts.month}-${parts.day}`;};
   const tomorrow=dayOf(now+86400000),rules=reminders(),bookings=booked();
   const tally={bookingsTomorrow:0,rules:rules.length,eligible:0,dueNow:0,notYetScheduled:0,expired:0,disabledRule:0,disabledPolicy:0,wrongRecipientOrChannel:0,missingSchedule:0};
   const samples=[];
   for(const b of bookings){
    if(['cancelled','archived'].includes(b.status))continue;
    if(!eventTimes(b).includes(tomorrow))continue;
    tally.bookingsTomorrow++;
    for(const rule of rules){
     let why='eligible';
     const event=String(rule?.id||'').startsWith('default-before')||rule?.id==='default-event-day'?'event.approaching':'custom.alert';
     const policy=window.MyfntCommunicationPolicy?.policy?.().events?.[event];
     if(!rule||rule.enabled===false)why='disabledRule';
     else if(policy&&(policy.enabled===false||policy.inApp===false))why='disabledPolicy';
     else if(!['staff','both'].includes(rule.recipient)||!rule.channels?.includes('inApp'))why='wrongRecipientOrChannel';
     const at=why==='eligible'?scheduleOne(rule,b,tomorrow):null;
     if(why==='eligible'&&at===null)why='missingSchedule';
     if(why==='eligible'){tally.eligible++;if(at>now){tally.notYetScheduled++;why='notYetScheduled';}else if(now-at>86400000){tally.expired++;why='expired';}else{tally.dueNow++;why='dueNow';}}
     else tally[why]++;
     if(samples.length<12)samples.push({bookingId:b.id,ruleId:rule?.id||'',status:why,scheduledAt:at==null?null:new Date(at).toISOString()});
    }
   }
   return {date:tomorrow,timeZone:tz,preferredTime:companyReminderTime(),...tally,samples,readOnly:true};
 }
 const approvalId=(r,b,d)=>`${r.id}:${b.id}:${d}`;
 function readApprovals(){try{return JSON.parse(safeStorage.get(storageKey())||'{}')||{};}catch{return {};}}
 function pendingApprovalItems(now=Date.now()){
   const approvals=readApprovals(),out=[];
   for(const b of booked()){
     if(['cancelled','archived'].includes(b.status))continue;
     for(const r of reminders()){
       if(!r||r.enabled===false||r.priority!=='critical'||!r.channels?.includes('sms')||!['client','both'].includes(r.recipient))continue;
       for(const day of eventTimes(b)){
         const scheduled=scheduleOne(r,b,day);
         if(scheduled==null||now<scheduled||now-scheduled>86400000)continue;
         const id=approvalId(r,b,day);out.push({id,rule:r,booking:b,day,scheduled,approved:approvals[id]||null});
       }
     }
   }
   return out;
 }
 function renderApprovals(){const host=q('myfntCriticalApprovals');if(!host)return;
   const list=pendingApprovalItems();host.innerHTML=`<div class="mf-approval-card"><strong><i class="fa-solid fa-shield-halved"></i> إذن التنبيهات ذات الأولوية القصوى</strong><p>يتطلب SMS الخارجي موافقة صريحة على كل رسالة. تُسجّل الموافقة في الجهاز فقط حتى يتم توصيل خادم الرسائل والتحقق من الصلاحيات والرصيد.</p><p>وقت تذكيرات SMS لأرقام الرسائل: ${esc(validTime(companyReminderTime())?companyReminderTime():'09:00')} · ${tz} · الدقة أثناء فتح التطبيق فقط.</p></div>${list.map(x=>`<div class="mf-approval-card"><strong>${esc(x.rule.name)} — ${esc(x.booking.name||'عميل')} · #${esc(x.booking.bookingNo)}</strong><span>الموعد: ${new Date(x.scheduled).toLocaleString('ar-YE-u-nu-latn',{timeZone:tz})} · ${esc(window.MyfntPhone?.display?.(x.booking.phone)||x.booking.phone||'بدون رقم')}</span>${x.approved?`<span>تم تسجيل الموافقة في ${new Date(x.approved.at).toLocaleString('ar-YE-u-nu-latn')} وربطها بطابور الإرسال.</span>`:`<button type="button" class="primary-btn" data-mf-approve="${esc(x.id)}" ${!x.booking.phone?'disabled':''}>مراجعة ومنح الإذن</button>`}</div>`).join('')}${!list.length?'<p class="mf-footnote">لا توجد حاليًا طلبات SMS قصوى تستدعي موافقة.</p>':''}`;
 }
 async function approve(id){const item=pendingApprovalItems().find(x=>x.id===id);if(!item||item.approved)return;
   if(window.MyfntAccess?.requireWrite?.()||window.OzanPermissions?.denied?.('messages.approve'))return;
   if(!item.booking.phone){showToast('لم يُسجل رقم هاتف للعميل','warning');return;}
   const yes=await ozConfirm(`هل تؤكد موافقة المستلم على استقبال تنبيه «${item.rule.name}» عبر SMS على ${item.booking.phone}، وتجيز إرساله؟ بعد الموافقة يصبح مسموحًا للطابور بإرساله عند توفر بوابة SMS والرصيد.`,{title:'موافقة خاصة على تنبيه خارجي',confirmLabel:'تسجيل الموافقة'});
   if(!yes)return;
   const approvals=readApprovals();approvals[id]={at:Date.now(),userId:scope()?.userId,companyId:scope()?.companyId,bookingId:item.booking.id,ruleId:item.rule.id};
   if(safeStorage.set(storageKey(),JSON.stringify(approvals))===false){showToast('فشل حفظ الموافقة؛ لا تتابع الإرسال','warning');return;}
   try{await window.MyfntLocal?.saveSmsApproval?.({id,bookingId:item.booking.id,ruleId:item.rule.id,scheduledAt:new Date(item.scheduled).toISOString(),recipient:item.booking.phone,actorId:scope()?.userId});}
   catch(e){console.error('Local SMS approval mirror failed',e);showToast('حُفظت الموافقة، لكن تعذرت كتابة مرآة IndexedDB؛ تحقق من التخزين','warning');}
   try{await window.MyfntMessages?.approveWhere?.({ruleApprovalId:id,bookingId:item.booking.id,ruleId:item.rule.id,consentConfirmed:true});}catch(e){console.warn('[rule approval bridge]',e);}
   renderApprovals();showToast('تم تسجيل الموافقة وربطها بطابور الرسائل');
 }
 async function processDueRuleSms(now=Date.now()){
   if(!window.MyfntCommunicationPolicy?.processRuleSms)return;
   for(const b of booked()){
    if(['cancelled','archived'].includes(b.status))continue;
    for(const r of reminders()){
     if(!r||r.enabled===false||!r.channels?.includes('sms'))continue;
     for(const day of eventTimes(b)){const scheduled=scheduleOne(r,b,day),dueAt=smsDueEpoch(r,scheduled);if(scheduled==null||dueAt==null||now<dueAt||now-dueAt>86400000)continue;try{await window.MyfntCommunicationPolicy.processRuleSms(r,b,day,scheduled);}catch(e){console.warn('[rule sms request]',e);}}
    }
   }
 }
 let timer=null;
 function reconcileSecurityDepositReminders(){
   const policy=window.MyfntSecurityDepositPolicy,receipts=window.MyfntRepositories?.payments?.all?.()||[];
   if(!policy||!receipts.length)return;
   const bookings=new Map((window.MyfntRepositories?.bookings?.all?.()||[]).map(b=>[String(b.id),b]));
   const byBooking=new Map();for(const r of receipts){if(r?.status==='voided'||!r?.bookingId)continue;const id=String(r.bookingId);if(!byBooking.has(id))byBooking.set(id,[]);byBooking.get(id).push(r);}
   const live=new Set(),currentRows=new Map(),loadedIds=new Set(receipts.map(x=>String(x.id)));
   for(const [bookingId,payments] of byBooking){const b=bookings.get(bookingId);if(!b)continue;
     for(const x of policy.outstandingHolds(payments,bookingId)){
       const due=policy.nextDayNine(x.receipt.date);if(!due)continue;
       const key=`security:review:${x.receipt.id}`;live.add(key);
       const text=`${b.name||'عميل'} · التأمين المعلّق ${Number(x.remaining).toLocaleString('en-US')} · رد المبلغ أو اعتماد تسويته بعد المراجعة`;
       currentRows.set(key,text);
       addEvent({type:'security.review',bookingId,priority:1,tone:'warning',icon:'fa-shield-halved',
         title:'مراجعة مصير مبلغ التأمين',text,
         date:String(x.receipt.date||''),dedupeKey:key,scheduledAt:due,target:{kind:'payment',id:x.receipt.id,bookingId}});
     }
   }
   const rows=readEventRows(),kept=rows.filter(r=>!String(r.dedupeKey||'').startsWith('security:review:')||live.has(String(r.dedupeKey))||!loadedIds.has(String(r.dedupeKey).slice('security:review:'.length)));
   let changed=kept.length!==rows.length;
   for(const item of kept){const txt=currentRows.get(item.dedupeKey);if(txt&&item.text!==txt){item.text=txt;changed=true;}}
   if(changed){writeEventRows(kept);state._notificationCache=null;}
 }
 // Coalesce bursts of domain events into one reconciliation pass. A single worker
 // serializes refreshes so several booking/payment events cannot launch overlapping scans.
 let reconcileQueued=false,reconcileRunning=false,reconcileTimer=0,reconcileWaiters=[];
 let lastFullReconcileAt=0;
 async function runReconcilePass(){
   // Only fetch booking candidates when an actual in-app/SMS rule needs scheduling.
   // Diagnostic smart-insight cards no longer cause these reads.
   if(reminders().some(r=>r?.enabled!==false&&Array.isArray(r.channels)&&r.channels.some(ch=>ch==='inApp'||ch==='sms')))await refreshLazyNotificationBookings();
   reconcileSmartInsights();
   reconcileSecurityDepositReminders();
   processDueRuleSms().catch(console.error);
   state._notificationCache=null;
   try{renderNotificationBadge?.();}catch{}
   try{if(q('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch{}
   renderApprovals();
   try{window.MyfntBrowserInbox?.schedule?.();}catch{}
   lastFullReconcileAt=Date.now();
 }
 function reschedule(){
   reconcileQueued=true;
   clearTimeout(reconcileTimer);
   const promise=new Promise(resolve=>reconcileWaiters.push(resolve));
   reconcileTimer=setTimeout(async()=>{
     if(reconcileRunning)return;
     reconcileRunning=true;
     try{
       // Drain all events that arrived during the previous pass without overlapping work.
       while(reconcileQueued){
         reconcileQueued=false;
         try{await runReconcilePass();}catch(error){console.error('[notification reconcile]',error);}
       }
     }finally{
       reconcileRunning=false;
       const waiters=reconcileWaiters.splice(0);for(const resolve of waiters)resolve();
       // An event may have arrived between the final loop check and cleanup.
       if(reconcileQueued)reschedule();
     }
   },180);
   return promise;
 }
 function subscriptionGrantNotice(d){
   if(!d||!d.subscription_id||!Number.isInteger(Number(d.sms_granted))||Number(d.sms_granted)<=0)return;
   // Never show a grant belonging to a different or guest workspace.
   if(!scope()?.companyId)return;
   const days=Number(d.duration_days);
   const period=Number.isFinite(days)&&days>0?(days>=28&&days<=31?'شهر':days+' يوم'):'فترة الاشتراك';
   addEvent({type:'subscription.grant',priority:1,tone:'success',icon:'fa-gift',
      title:'تم منحك اشتراك '+period,
      text:'تم منحك '+Number(d.sms_granted).toLocaleString('ar-YE-u-nu-latn')+' رسالة SMS ضمن خطة '+String(d.plan_name||'الاشتراك'),
      dedupeKey:'subscription:sms-grant:'+String(d.subscription_id),
      target:{kind:'subscription',id:String(d.subscription_id)}});
 }
 function init(){if(timer)return;
   // Step 21N: prune expired transient inbox rows/snoozes on every startup before rendering.
   try{writeEventRows(readEventRows().filter(x=>!(x?.type==='message'&&['queued','scheduled','created','sending','blocked'].includes(String(x?.status||x?.messageStatus||'')))&&!String(x?.title||'').includes('بانتظار الإرسال')));clearExpiredSnoozes();}catch(e){console.warn('[notification transient cleanup]',e);}
   // After initialization, further expiry scans run only in browser idle time.
   scheduleTransientSweep();
   scheduleBalanceFollowups({force:true});
   q('myfntCriticalApprovals')?.addEventListener('click',e=>{const btn=e.target.closest('[data-mf-approve]');if(btn)approve(btn.dataset.mfApprove).catch(console.error);});
   // Scheduled SMS still needs minute-level delivery checks, but that lightweight
   // check must not trigger a full bookings/notifications reconciliation every minute.
   timer=setInterval(()=>{if(document.visibilityState==='visible')processDueRuleSms().catch(console.error);},60000);
   document.addEventListener('visibilitychange',()=>{
     if(document.visibilityState!=='visible')return;
     scheduleBalanceFollowups();
     // Reconcile only when the app was away long enough for date-based reminders to change.
     if(Date.now()-lastFullReconcileAt>5*60000)reschedule().catch(console.error);
     else processDueRuleSms().catch(console.error);
   });
   function addPaymentChangeActivity(){return null;}
   const consumeCanonicalEvent=env=>{
     const code=String(env?.code||''),d=env?.payload||{},b=d.booking||null,r=d.payment||null,actorId=env?.actorId||d.actorId||'',actorName=env?.actorName||d.actorName||'',actorSessionName=env?.actorSessionName||d.actorSessionName||'';let handled=false;
     const localSave=(code.startsWith('booking.')&&env?.source==='ozan:booking-saved')||(code.startsWith('payment.')&&env?.source==='myfnt:finance-changed');
     const sessionLabel=actorSessionName||(localSave?window.MyfntEventRegistry?.currentSessionName?.()||'جلسة غير معروفة':'');
     if(['booking.created','booking.updated','booking.cancelled'].includes(code)){
       handled=true;
       if(b&&['booking.updated','booking.cancelled'].includes(code))window.MyfntMessages?.cancelPendingForBooking?.(b.id,{ruleOnly:true,reason:code==='booking.cancelled'?'booking_cancelled':'booking_rescheduled'}).catch(console.error);
       if(localSave&&b)reconcileChangedBooking(b);
       if((!['booking.created','payment.created'].includes(code)||localSave)&&window.MyfntCommunicationPolicy?.handle)window.MyfntCommunicationPolicy.handle(code,{...d,version:env.version,actorId,actorName,actorSessionName:sessionLabel,actorSessionId:env.actorSessionId}).catch(console.error);
     }else if(['payment.created','payment.updated','payment.voided'].includes(code)){
       handled=true;
       if(localSave&&b)reconcileChangedBooking(b);
       if((code==='payment.updated'||code==='payment.voided')&&r)addPaymentChangeActivity(code,b,r,actorId,actorName,env.version);
       if(code!=='payment.updated'&&window.MyfntCommunicationPolicy?.handle)window.MyfntCommunicationPolicy.handle(code,{...d,version:env.version,actorId,actorName,actorSessionName:sessionLabel,actorSessionId:env.actorSessionId}).catch(console.error);
     }else if(code==='customer.created'){handled=true;if((!['booking.created','payment.created'].includes(code)||localSave)&&window.MyfntCommunicationPolicy?.handle)window.MyfntCommunicationPolicy.handle(code,{...d,version:env.version,actorId,actorName,actorSessionName:sessionLabel,actorSessionId:env.actorSessionId}).catch(console.error);}
     if(handled){scheduleBalanceFollowups({force:true});reschedule().catch(console.error);}
   };
   document.addEventListener('ozan:auth-changed',()=>{followupData=[];followupScope='';followupDay='';followupFetched=0;clearTimeout(followupTimer);scheduleBalanceFollowups({force:true});});
   document.addEventListener('myfnt:bootstrap-working-ready',()=>scheduleBalanceFollowups({force:true}));
   document.addEventListener('myfnt:auto-sync-complete',()=>scheduleBalanceFollowups());
   // Coalesce notification-only cleanup, while retaining all individual durable ACK events.
   let ackCleanupTimer=0,ackCleanupOwner='',ackCleanupIds=new Set();
   const ackOwner=()=>{const s=scope();return s?.companyId&&s?.sessionId?JSON.stringify([s.companyId,s.userId,s.sessionId]):'';};
   function flushAckCleanup(){clearTimeout(ackCleanupTimer);ackCleanupTimer=0;const ids=ackCleanupIds;ackCleanupIds=new Set();if(!ids.size||ackCleanupOwner!==ackOwner())return;
     const rows=readEventRows(),prefixes=[...ids].map(id=>'sync:fail:'+id+':');
     const next=rows.filter(x=>!prefixes.some(prefix=>String(x.dedupeKey||'').startsWith(prefix)));
     if(next.length!==rows.length){writeEventRows(next);state._notificationCache=null;try{renderNotificationBadge?.();if(q('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch{}}
   }
   document.addEventListener('myfnt:sync-command-synced',e=>{const id=String(e.detail?.id||''),owner=ackOwner();if(!id||!owner)return;if(ackCleanupOwner!==owner){clearTimeout(ackCleanupTimer);ackCleanupTimer=0;ackCleanupIds.clear();ackCleanupOwner=owner;}ackCleanupIds.add(id);if(!ackCleanupTimer)ackCleanupTimer=setTimeout(flushAckCleanup,80);});
   document.addEventListener('myfnt:sync-batch-settled',flushAckCleanup);
   document.addEventListener('ozan:auth-changed',()=>{clearTimeout(ackCleanupTimer);ackCleanupTimer=0;ackCleanupIds.clear();ackCleanupOwner='';});
   window.addEventListener('pagehide',flushAckCleanup);
   document.addEventListener('myfnt:subscription-grant',e=>subscriptionGrantNotice(e.detail));
   document.addEventListener('ozan:auth-changed',()=>subscriptionGrantNotice(window.__myfntLatestSubscriptionGrant));
   subscriptionGrantNotice(window.__myfntLatestSubscriptionGrant);
   document.addEventListener('myfnt:event',e=>consumeCanonicalEvent(e.detail));
   // Compatibility fallback only if the canonical registry failed to load.
   if(!window.MyfntEventRegistry){
     document.addEventListener('ozan:booking-saved',e=>{const b=window.MyfntRepositories?.bookings?.get?.(e.detail?.id);if(!b)return;const code=b.status==='cancelled'?'booking.cancelled':e.detail?.kind==='update'?'booking.updated':'booking.created';consumeCanonicalEvent({code,source:'ozan:booking-saved',version:b.updatedAt||b.createdAt,actorId:e.detail?.userId||'',actorName:e.detail?.userName||'مستخدم',payload:{booking:b,awaitCommittedCommunication:e.detail?.awaitCommittedCommunication===true,customer:window.MyfntRepositories?.customers?.get?.(b.customerId),initialPayment:e.detail?.paymentId?window.MyfntRepositories?.payments?.get?.(e.detail.paymentId):null}});});
     document.addEventListener('myfnt:finance-changed',e=>{const b=window.MyfntRepositories?.bookings?.get?.(e.detail?.bookingId),r=e.detail?.paymentId?window.MyfntRepositories?.payments?.get?.(e.detail.paymentId):latestPaymentForBooking(e.detail?.bookingId);if(!b)return;const code=e.detail?.action==='void'?'payment.voided':e.detail?.action==='edit'?'payment.updated':'payment.created';consumeCanonicalEvent({code,source:'myfnt:finance-changed',version:r?.updatedAt||r?.createdAt||Date.now(),actorId:e.detail?.userId||'',actorName:e.detail?.userName||'مستخدم',payload:{booking:b,payment:r,paymentId:r?.id||e.detail?.paymentId}});});
   }
   document.addEventListener('myfnt:messages-changed',e=>{
     const row=e.detail?.row;if(!row)return reschedule().catch(console.error);
     if(row.status==='sent'||row.status==='failed'){const rows=readEventRows().filter(x=>!String(x.dedupeKey||'').startsWith(`message:${row.id}:`));writeEventRows(rows);}
     // مركز الإشعارات يعرض فقط نتيجة الإرسال، لا حالات الانتظار/الجدولة.
     if(row.status==='sent'||row.status==='failed')addEvent({type:'message',bookingId:row.bookingId||'',priority:row.status==='failed'?0:3,tone:row.status==='sent'?'success':'danger',icon:row.status==='sent'?'fa-comment-circle-check':'fa-message-xmark',title:row.status==='sent'?'تم إرسال رسالة':'فشل إرسال رسالة',tag:row.tag||window.MyfntSecurityDepositPolicy?.tagLabel?.(row.tagCode)||'',tagTone:window.MyfntMovementCategories?.tone?.({tag:row.tag,tag_code:row.tagCode})||'',text:`${row.clientName||row.phone||'عميل'} · ${row.error||row.message||''}`.slice(0,180),dedupeKey:`message:${row.id}:${row.status}`,target:row.target||{kind:'messages',id:row.id,bookingId:row.bookingId||''}});
     reschedule().catch(console.error);
   });

   document.addEventListener('myfnt:remote-activity',e=>{scheduleBalanceFollowups({force:true});const d=e.detail||{};if(d.operation==='derived_financial'||d.sourceOperation==='derived_financial')return;
    // Emitted only after committed IndexedDB changes; dedupe on immutable server sequence.
    if(!d.eventId)return;const currentSession=String(scope()?.sessionId||'');if(d.actorSessionId&&currentSession&&String(d.actorSessionId)===currentSession)return;const recipients=Array.isArray(d.recipientUserIds)?d.recipientUserIds:null;const activity=window.MyfntActivityBanner?.format?.(d);addEvent({type:d.type||'remote.activity',bookingNo:activity?.number||d.bookingNo||'',bookingId:d.bookingId||'',date:d.eventDate||'',priority:Number(d.priority??2),tone:d.tone||({green:'success',red:'danger',amber:'warning',blue:'primary',violet:'primary'}[activity?.tone])||'primary',icon:d.icon||(activity?.icon?'fa-'+activity.icon:'fa-bell'),title:activity?.title||d.title||'نشاط جديد في الشركة',tag:d.tag||'',tagTone:d.tagTone||'',text:activity?.sub||d.text||'',dedupeKey:d.dedupeKey||`remote:${d.eventId||d.entityType||'activity'}:${d.entityId||''}:${d.version||''}`,target:d.target||null,recipientUserIds:recipients,actorId:d.actorId||'',actorName:d.actorName||'',actorSessionId:d.actorSessionId||'',actorSessionName:d.actorSessionName||''});reschedule().catch(console.error);});
   document.addEventListener('myfnt:adoption-blocked',e=>{const d=e.detail||{},reason=d.reason||window.MyfntSyncFailure?.describe?.({code:d.code,table:d.table});addEvent({type:'sync',priority:0,tone:'danger',icon:'fa-triangle-exclamation',title:'تعذر اعتماد البيانات المحلية',text:`${reason?.tableLabel||d.table||'سجل'}: ${reason?.title||d.message||'فشل الاعتماد'} · ${reason?.solution||'راجع التشخيص'}`,dedupeKey:`sync:adoption:${d.code||'unknown'}:${d.table||''}`});reschedule().catch(console.error);});
   // نجاح المزامنة الروتيني يظهر في مؤشر الحالة، وليس إشعارًا جديدًا مع كل تحديث للصفحة.
   document.addEventListener('myfnt:sync-command-failed',e=>{const d=e.detail||{};if(d.reason?.temporary===true)return;addEvent({type:'sync',priority:0,tone:'danger',icon:'fa-triangle-exclamation',title:'فشلت عملية مزامنة',text:`${e.detail?.reason?.tableLabel||e.detail?.entityType||'سجل'}: ${e.detail?.reason?.title||e.detail?.error||'تعذر الإرسال'} · ${e.detail?.reason?.solution||'راجع مركز المزامنة'}`,dedupeKey:`sync:fail:${e.detail?.id||e.detail?.op_id||e.detail?.entityType||'unknown'}:${e.detail?.error?.code||e.detail?.reason?.code||'error'}`});reschedule().catch(console.error);});
   document.addEventListener('myfnt:sync-conflict',e=>{addEvent({type:'sync',priority:-1,tone:'danger',icon:'fa-code-compare',title:'تعارض مزامنة يحتاج مراجعة',text:e.detail?.reason?`${e.detail.reason.tableLabel}: ${e.detail.reason.title} · ${e.detail.reason.solution}`:`عدد التعارضات: ${Number(e.detail?.count||1)}`,dedupeKey:`sync:conflict:${e.detail?.source||'sync'}:${e.detail?.id||e.detail?.entityId||e.detail?.entityType||'summary'}:${e.detail?.code||''}`});reschedule().catch(console.error);});
   reschedule().catch(console.error);
 }
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleTransientSweep();});
 window.addEventListener('storage',e=>{if(e.key&&e.key.startsWith('myfnt.notifications.events.v1.')){eventRowsCacheKey='';eventRowsCache=null;state._notificationCache=null;try{renderNotificationBadge?.();if(q('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch{}}});
 window.MyfntNotificationCenter=Object.freeze({items:eventItems,followupItems:followupVisible,refreshFollowups:refreshBalanceFollowups,add:addEvent,addOperationalActivity,reconcileSmartInsights,mergeItems,pruneExpiredReads,pruneDismissed,sweepTransient,sweepReadStore:(options)=>sweepDeviceStore(options),needsAttention,isSnoozed,snooze,clear:()=>{writeEventRows([]);writeMeta({snoozes:{}});state._notificationCache=null;reschedule().catch(console.error);}});
 window.MyfntAlertScheduler=Object.freeze({init,due,pendingApprovalItems,renderApprovals,reschedule,refreshLazyNotificationBookings,scheduleOne,zonedEpoch,diagnoseTomorrow});
})();
