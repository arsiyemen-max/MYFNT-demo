/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: النوافذ والطبقات والتنقل وتحديث الحالة المرئية.
 * الدوال الأساسية الموجودة: `safeRun`، `uiBookingRepo`، `uiPackageRepo`، `uiSettingsRepo`، `uiSettings`.
 * نقطة التكامل: `OzanReminderMessage`، `MyfntCalendarFoldState`، `MyfntNavigationPerformance`.
 * آلية العمل والأداء: التمرير/الانتقالات/DOM مصدر تكلفة؛ تجنب فتح طبقتين وإعادة الرسم.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
// OZAN V1.9.1 — assets/js/ui.js
// رسم الواجهة والتقويم والإشعارات
function safeRun(name, fn){ try{return fn();}catch(error){console.error(`[OZAN:${name}]`,error);return null;} }
function uiBookingRepo(){return window.MyfntRepositories?.bookings||null;}
function uiPackageRepo(){return window.MyfntRepositories?.packages||null;}
function uiSettingsRepo(){return window.MyfntRepositories?.settings||null;}
function uiSettings(){return uiSettingsRepo()?.all?.()||{};}
// RC156: one frame for asynchronous domain changes; explicit navigation is synchronous.
// RC224: only asynchronous visual work yields. Explicit renderAll retains its contract.
let myfntVisualQuietUntil=0;
const myfntRenderSamples=[],myfntLongFrameSamples=[];
// Bounded, local timing only. Record whitelisted static module names, not URLs or user data.
if(typeof PerformanceObserver==='function'){
 const types=PerformanceObserver.supportedEntryTypes||[];
 const type=types.includes('long-animation-frame')?'long-animation-frame':types.includes('longtask')?'longtask':null;
 if(type)try{new PerformanceObserver(list=>{for(const e of list.getEntries())myfntBoundedSample(myfntLongFrameSamples,{type:e.entryType,startMs:Math.round(e.startTime),durationMs:Math.round(e.duration),blockingMs:Number.isFinite(e.blockingDuration)?Math.round(e.blockingDuration):null,modules:Array.from(e.scripts||[]).slice(0,8).flatMap(s=>{try{const u=new URL(s.sourceURL,location.origin);if(u.origin!==location.origin||!/^\/assets\/js\/[a-zA-Z0-9_-]+\.js$/.test(u.pathname))return [];return [{module:u.pathname.split('/').pop(),durationMs:Math.round(s.duration||0)}];}catch{return [];}})});}).observe({type});}catch(_){}
}
const MyfntRenderScheduler=(()=>{
 const tasks={identity:()=>renderAppIdentity(),connection:()=>renderConnectionStatus(),calendar:()=>renderCalendar(),filters:()=>renderFilterState(),bookings:()=>renderBookings(),notifications:()=>{state._notificationCache=null;renderNotificationBadge();}};
 const pending=new Map();let frame=null,timer=null;
 function record(name,queued,mode){const start=performance.now();safeRun(name,tasks[name]);myfntBoundedSample(myfntRenderSamples,{name,mode,waitMs:Math.round(start-queued),durationMs:Math.round((performance.now()-start)*10)/10});}
 function cancel(){if(frame!==null)cancelAnimationFrame(frame);if(timer!==null)clearTimeout(timer);frame=timer=null;}
 function schedule(){if(!pending.size||frame!==null||timer!==null)return;frame=requestAnimationFrame(flush);}
 function flush(){
  frame=null;if(!pending.size)return;
  const now=performance.now(),oldest=Math.min(...pending.values());
  // Continuous navigation must not starve the renderer. Do not postpone a render > 400ms intentionally.
  const wait=Math.min(myfntVisualQuietUntil-now,400-(now-oldest));
  if(wait>0){timer=setTimeout(()=>{timer=null;schedule();},Math.ceil(wait));return;}
  const [name,queued]=pending.entries().next().value;pending.delete(name);record(name,queued,'frame');schedule();
 }
 function request(...names){const requested=new Set(names),now=performance.now();for(const name of Object.keys(tasks))if(requested.has(name)&&!pending.has(name))pending.set(name,now);schedule();}
 function all(){cancel();const now=performance.now(),work=new Map(pending);pending.clear();for(const name of Object.keys(tasks))record(name,work.get(name)??now,'explicit');schedule();}
 return Object.freeze({request,all});
})();
window.MyfntRenderScheduler=MyfntRenderScheduler;
function renderAll(){MyfntRenderScheduler.all();}

// هل انتهى سبب الإشعار؟ يستخدم فقط لإخفاء التنبيهات المحلولة؛
// أي إشعار مقروء يُزال من القائمة بعد 24 ساعة مع الاحتفاظ بإيصال منع إعادة إنشائه.
function notificationResolved(n){
 if(n?.eventNotification)return !!n?.resolved;
 const b=uiBookingRepo()?.get?.(n.bookingId);
 if(!b||["cancelled","archived"].includes(b.status))return true;
 if(n.type==="phone")return !!String(b.phone||"").trim();
 if(n.type==="overdue"||n.type==="balance")return remainingFor(b)<=0;
 if(n.type==="pending")return b.status!=="pending";
 if(n.type==="today"||n.type==="reminder")return (n.date||b.date)<isoDate(new Date());
 return false;
}
// تاريخ وقوع المناسبة: في التنبيه السنوي نبحث في السنة الحالية والقادمة والسنة الماضية
// حتى تعمل قواعد «قبل/بعد» وتظل المواعيد المضافة محليًا متزامنة مع الحالة الراهنة.
function bookingOccurrences(b){
 if(!b.annualRepeat)return [b.date];
 const now=new Date(),original=Number(b.date.slice(0,4)),dates=[];
 for(const y of [now.getFullYear()-1,now.getFullYear(),now.getFullYear()+1]){
  if(y<original)continue;
  const date=y+b.date.slice(4),parsed=parseIso(date);
  if(isoDate(parsed)===date)dates.push(date);
 }
 return dates;
}
/* Smart collection reminders: 10/5-day upcoming dues first; only then historic arrears. */
function balanceReminderText(booking,stage='10',occurrenceDate=''){
 const first=String(booking.name||'عميلنا العزيز').trim().split(/\s+/)[0],company=uiSettingsRepo()?.get?.('company.name')||'مايفنت';
 const money=numberText(remainingFor(booking))+' '+currencyLabel(booking);
 const date=formatDateLabel(occurrenceDate||booking.date),event=booking.type||'مناسبتكم';
 if(stage==='5')return `مرحبًا ${first}، معك فريق ${company}. يسعدنا قرب موعد ${event} يوم ${date}. للتجهيز بكل عناية، نذكّرك بالمبلغ المتبقي ${money}. هل يناسبك استكماله قبل المناسبة؟ نتمنى لكم مناسبة جميلة.`;
 if(stage==='past')return `أهلًا ${first}، تحية طيبة من ${company}. نراجع حساب ${event} بتاريخ ${date}، ويظهر لدينا مبلغ متبقٍ قدره ${money}. إذا سبق السداد، نرجو إرسال التفاصيل لتحديث السجل. شكرًا لتعاونك.`;
 return `أهلًا ${first}، معك فريق ${company}. نتطلع لخدمتكم في ${event} بتاريخ ${date}. نود تذكيركم بلطف بالمبلغ المتبقي ${money}، ويسعدنا التنسيق معكم لاستكماله قبل المناسبة في الوقت المناسب لكم.`;
}
window.OzanReminderMessage=balanceReminderText;

function notificationEpoch(day,hour='09:00'){
 const value=String(day||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return 0;
 const ts=Date.parse(`${value}T${hour}:00+03:00`);return Number.isFinite(ts)?ts:0;
}
function notificationTimestamp(value){
 const raw=String(value??'');if(!raw)return 0;
 if(/^\d+$/.test(raw)){const n=Number(raw);return Number.isFinite(n)&&n>0?n:0;}
 const iso=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)?raw.replace(' ','T')+'Z':raw;
 const n=Date.parse(iso);return Number.isFinite(n)&&n>0?n:0;
}
function notificationSortAt(n){
 // Generated/added time (or explicit timeline stamp), not read time or priority.
 const explicit=Math.max(...[n?.generatedAt,n?.generated_at,n?.createdAt,n?.created_at,n?.sortAt].map(notificationTimestamp));
 return explicit||notificationTimestamp(n?.updatedAt||n?.updated_at)||notificationTimestamp(n?.scheduledAt)||notificationEpoch(n?.date||'');
}
function compareNotificationInbox(a,b){
 return Number(notificationIsRead(a))-Number(notificationIsRead(b))||notificationSortAt(b)-notificationSortAt(a)||String(b.id||'').localeCompare(String(a.id||''));
}
// RC228: calculate volatile read status and the existing timestamp exactly once per item per sort.
function myfntSortNotificationInbox(items){
 return items.map(item=>({item,read:Number(notificationIsRead(item)),at:notificationSortAt(item),id:String(item.id||'')}))
 .sort((a,b)=>a.read-b.read||b.at-a.at||b.id.localeCompare(a.id)).map(row=>row.item);
}

function notificationItems(){
 if(state._notificationReceiptsHydrating)return [];
 if(state._notificationCache&&Date.now()-state._notificationCache.at<10000&&
    !state._notificationCache.items.some(n=>notificationExpiredAfterRead(n)))return myfntSortNotificationInbox(state._notificationCache.items);
 const today=isoDate(new Date()),items=[];
 const alertTemplates=window.MyfntRepositories?.alerts?.all?.()||[];
 // Explicit empty alert rules means notifications are disabled; never re-enable them via preference defaults.
 const reminders=new Set(Array.isArray(uiSettings().alertTemplates)?[]:(Array.isArray(uiSettings().reminders)?uiSettings().reminders.map(Number):[]));
 const byPackage=new Map((uiPackageRepo()?.all?.()||[]).map(p=>[p.id,p]));
 // The configured alert scheduler owns reminders; do NOT rescan every booking on each
 // badge render or produce a second notification for the same rule/event.
 if(!window.MyfntAlertScheduler)for(const b of (uiBookingRepo()?.all?.()||[])){
  if(['cancelled','archived'].includes(b.status))continue;
  const occurrences=bookingOccurrences(b),nextDate=occurrences.find(date=>date>=today)||b.date;
  const days=daysFromToday(nextDate),remain=remainingFor(b);
  // v2.5 schedules the same custom rules against the company timezone and preferred time.
  for(const t of alertTemplates){
   if(t?.enabled===false)continue;
   const eventCode=String(t.id||'').startsWith('default-before')||t.id==='default-event-day'?'event.approaching':'custom.alert';
   const gate=window.MyfntCommunicationPolicy?.policy?.().events?.[eventCode];
   if(gate&&(gate.enabled===false||gate.inApp===false))continue;
   if(!['staff','both'].includes(t.recipient)||!Array.isArray(t.channels)||!t.channels.includes('inApp'))continue;
   const unit={days:86400000,hours:3600000,minutes:60000}[t.unit]||86400000;
   if(!Number.isFinite(Number(t.value))||Number(t.value)<0)continue;
   for(const occurrence of occurrences){
    const event=new Date(occurrence+'T'+(b.hasTime?b.timeFrom:'09:00')+':00');const at=event.getTime()+(t.direction==='after'?1:-1)*Number(t.value)*unit;
    if(Date.now()>=at&&Date.now()-at<86400000){
     const pkg=byPackage.get(b.packageId),vars={name:b.name,phone:b.phone,number:b.bookingNo,package:pkg?.name||b.type,date:occurrence,amount:b.amount,paid:b.paid,remaining:remain};
     const message=String(t.staffMessage||t.name||'تذكير الحجز').replace(/\{(name|phone|number|package|date|amount|paid|remaining)\}/g,(_,key)=>String(vars[key]??''));
     items.push({id:`template:${t.id}:${b.id}:${occurrence}`,type:'reminder',bookingId:b.id,priority:3,date:occurrence,icon:'fa-bell',tone:'primary',title:String(t.name||'تذكير'),text:message,createdAt:at});
    }
   }
  }
  // RC64: a pending booking is visible in the booking dashboard; no automatic inbox entry.
  if(days>=0&&reminders.has(days))items.push({id:`reminder:${b.id}:${nextDate}:${days}`,type:'reminder',bookingId:b.id,priority:3,date:b.date,icon:'fa-bell',tone:'primary',title:`تذكير مناسبة بعد ${days} يوم`,text:`${b.name} · ${b.type||'مناسبة'}`,createdAt:Math.max(0,notificationEpoch(nextDate)-days*86400000)});
  // RC64: missing fields belong to diagnostics, not the notifications inbox.
 }
 const activeIds=new Set(items.map(n=>n.id)),now=Date.now();
 // Read/dismiss receipts are bookkeeping metadata, never inbox entries.
 // Do not resurrect old snapshots after a session restore.
 if(window.MyfntAlertScheduler)items.push(...window.MyfntAlertScheduler.due());
 if(window.MyfntNotificationCenter)items.push(...window.MyfntNotificationCenter.items());
 // RC104: derived from durable indexed financial checkpoints, not transient event history.
 if(window.MyfntNotificationCenter?.followupItems)items.push(...window.MyfntNotificationCenter.followupItems());
 const admin=window.MyfntAdminAnnouncements?.items?.()||[];items.push(...admin);
 const merged=myfntSortNotificationInbox((window.MyfntNotificationCenter?.mergeItems?.(items)||items).filter(n=>!notificationExpiredAfterRead(n,now)&&!window.MyfntNotificationDismissals?.isDismissed?.(n)));
 state._notificationCache={at:now,items:merged};return merged;
}

function unreadNotifications(){ return notificationItems().filter(n=>!n.resolved&&!notificationIsRead(n)); }
let previousUnreadCount = null;
function renderNotificationBadge() {
  const count = unreadNotifications().length;
  // لا نشغّل صوتاً عند تحميل الصفحة لأول مرة، بل عند ظهور تنبيه جديد بعد ذلك.
  if(previousUnreadCount !== null && count > previousUnreadCount) window.OzanSounds?.play("notification");
  previousUnreadCount = count;
  const el = $("#notificationBadge");if(el){el.hidden=count===0;el.toggleAttribute("hidden",count===0);el.textContent=count>99?"99+":en(count);}
  const bell=$("#notificationBtn");if(bell){bell.classList.toggle('mf-has-unread',count>0);bell.setAttribute('aria-label',count?`الإشعارات · ${count} غير مقروء`:'الإشعارات');}
}
function notificationSafeLink(raw){
 try{const url=new URL(String(raw||''),location.origin);return url.protocol==='https:'?url.href:'';}catch{return '';}
}
function notificationVisualMeta(n){
  const map={
    balance:{label:'مالي',icon:'fa-hand-holding-dollar'},overdue:{label:'رصيد',icon:'fa-wallet'},pending:{label:'حجز مؤقت',icon:'fa-hourglass-half'},
    reminder:{label:'تذكير',icon:'fa-calendar-check'},today:{label:'اليوم',icon:'fa-calendar-day'},phone:{label:'بيانات ناقصة',icon:'fa-phone-slash'},
    booking:{label:'حجز',icon:'fa-calendar-check'},'booking-update':{label:'تحديث حجز',icon:'fa-pen-to-square'},payment:{label:'دفعة',icon:'fa-file-invoice-dollar'},
    message:{label:'رسالة',icon:'fa-comment-sms'},'admin.announcement':{label:'إعلان الإدارة',icon:'fa-bullhorn'},sync:{label:'مزامنة',icon:'fa-cloud-arrow-up'},'smart.balance':{label:'رصيد',icon:'fa-wallet'},
    'smart.missing-phone':{label:'بيانات ناقصة',icon:'fa-phone-slash'},'smart.missing-price':{label:'بيانات ناقصة',icon:'fa-money-bill-wave'},
    'smart.missing-number':{label:'بيانات ناقصة',icon:'fa-hashtag'},'smart.no-payment':{label:'متابعة',icon:'fa-coins'},
    'smart.event-today':{label:'اليوم',icon:'fa-calendar-day'},'smart.event-tomorrow':{label:'غدًا',icon:'fa-calendar-plus'},'smart.event-two-days':{label:'بعد يومين',icon:'fa-calendar-check'},
    'smart.overdue-balance':{label:'متابعة',icon:'fa-triangle-exclamation'},'smart.pending-expiring':{label:'حجز مؤقت',icon:'fa-hourglass-half'},'smart.pending-expired':{label:'منتهي',icon:'fa-clock-rotate-left'},
    'smart.bundle':{label:'يحتاج انتباه',icon:'fa-wand-magic-sparkles'},'smart.digest':{label:'ملخص اليوم',icon:'fa-chart-line'}
  };
  return map[n?.type]||{label:n?.eventNotification?'نشاط':'تنبيه',icon:n?.icon||'fa-bell'};
}
function notificationTimeLabel(n){
  const raw=notificationSortAt(n);if(raw>0){
    const diff=Math.max(0,Date.now()-raw),m=Math.floor(diff/60000),h=Math.floor(m/60),d=Math.floor(h/24);
    if(m<1)return 'الآن';if(m<60)return `منذ ${en(m)} د`;if(h<24)return `منذ ${en(h)} س`;if(d<7)return `منذ ${en(d)} ي`;
    return formatDateLabel(isoDate(new Date(raw)));
  }
  if(n?.date)return formatDateLabel(n.date);return '';
}
function notificationDefaultActions(n){
  if(n?.resolved)return [];
  if(n?.type==='balance.followup'&&n.bookingId&&n.title==='متبقي بعد موعد المناسبة')return [{action:'receipt-remaining',label:'إنشاء دفعة للمتبقي'},{action:'preview',label:'فتح الحجز'}];
  if(Array.isArray(n?.actions)&&n.actions.length)return n.actions;
  const t=n?.target||{},out=[];
  if(n?.type==='smart.bundle'&&Array.isArray(n.issues)){
    for(const issue of n.issues){if(issue?.action&&!out.some(x=>x.action===issue.action))out.push({action:issue.action,label:issue.label||'فتح'});if(out.length>=4)break;}
  } else if(t.kind==='payment')out.push({action:'payment',label:'فتح الحركة'});
  else if(t.kind==='customer')out.push({action:'customer',label:'فتح العميل'});
  else if(t.kind==='messages'||n?.type==='message')out.push({action:'messages',label:'سجل الرسائل'});
  else if(n?.bookingId)out.push({action:'preview',label:'فتح الحجز'});
  if(window.MyfntNotificationCenter?.needsAttention?.(n))out.push({action:'snooze',label:'تذكير لاحقًا'});
  return out;
}
function notificationActionIcon(action){
  return ({amount:'fa-coins',package:'fa-box-open',receipt:'fa-money-bill-wave','receipt-remaining':'fa-money-bill-wave',phone:'fa-phone',sms:'fa-comment-sms',whatsapp:'fa-whatsapp',payment:'fa-file-invoice-dollar',customer:'fa-user',messages:'fa-comments',preview:'fa-arrow-up-right-from-square',snooze:'fa-clock', 'snooze-hour':'fa-hourglass-half','snooze-evening':'fa-moon','snooze-tomorrow':'fa-calendar-plus'})[action]||'fa-eye';
}
let notificationInboxFilter='all';
let notificationDisplayLimit=20;
function setNotificationInboxFilter(value){notificationInboxFilter=value==='attention'?'attention':'all';notificationDisplayLimit=20;renderNotifications();}
function loadMoreNotifications(){
 notificationDisplayLimit=Math.min(500,notificationDisplayLimit+20);
 renderNotifications();
}
function renderNotifications({appendFrom=0}={}) {
  const all = notificationItems(), attention=all.filter(n=>window.MyfntNotificationCenter?.needsAttention?.(n)), unread = all.filter(n=>!n.resolved&&!notificationIsRead(n));
  const shown=notificationInboxFilter==='attention'?attention:all;
  const visible=shown.slice(appendFrom,notificationDisplayLimit);
  const list = $("#notificationsList"), summary = $("#notificationsSummary");
  if (!list || !summary) return;
  if(!appendFrom)summary.innerHTML = `<div class="notifications-summary__stats"><div class="notification-summary__item"><strong>${en(unread.length)}</strong><span>غير مقروء</span></div><div class="notification-summary__divider"></div><div class="notification-summary__item"><strong>${en(attention.length)}</strong><span>يحتاج انتباه</span></div></div><div class="notification-filterbar" role="tablist" aria-label="تصفية الإشعارات"><button type="button" role="tab" aria-selected="${notificationInboxFilter==='all'}" class="${notificationInboxFilter==='all'?'is-active':''}" data-notification-filter="all">الكل <b>${en(all.length)}</b></button><button type="button" role="tab" aria-selected="${notificationInboxFilter==='attention'}" class="${notificationInboxFilter==='attention'?'is-active':''}" data-notification-filter="attention"><i class="fa-solid fa-triangle-exclamation"></i> يحتاج انتباه <b>${en(attention.length)}</b></button></div>`;
  if (!shown.length) {
    list.innerHTML = notificationInboxFilter==='attention'?'<div class="notification-empty is-success"><i class="fa-solid fa-circle-check"></i><strong>لا يوجد شيء يحتاج انتباهك</strong><span>كل الحجوزات المهمة تبدو مستقرة الآن.</span></div>':'<div class="notification-empty"><i class="fa-solid fa-bell-slash"></i><strong>لا توجد إشعارات الآن</strong><span>ستظهر هنا تنبيهات المواعيد والدفعات والحجوزات المعلقة.</span></div>';
    return;
  }
  if(appendFrom)list.querySelector('.notification-load-more')?.remove();
  const newMarkup = visible.map(n => {
    const read=notificationIsRead(n),meta=notificationVisualMeta(n),actions=notificationDefaultActions(n),time=notificationTimeLabel(n);
    const urgent=Number(n.priority)<=0||n.tone==='danger',bookingNo=window.MyfntActivityBanner?.businessNumber?.(uiBookingRepo()?.get?.(n.bookingId)?.bookingNo,n.bookingNo,n.bookingId)||'',bookingLabel=escapeHtml(bookingNo);
    const linkedPayment=n.target?.kind==='payment'?window.MyfntRepositories?.payments?.get?.(n.target.id):null;
    const eventTag=n.tag||window.MyfntMovementCategories?.displayTag?.(linkedPayment)||'';
    const eventTone=n.tagTone||window.MyfntMovementCategories?.tone?.(linkedPayment)||'neutral';
    const severityLabel=({critical:'عاجل',high:'أولوية عالية',normal:'متابعة',low:'منخفض'})[n.severity]||'';
    const issues=Array.isArray(n.issues)?n.issues:[];
    return `<article class="notification-card ${read?'is-read':'is-unread'} ${n.resolved?'is-resolved':''} is-tone-${escapeHtml(n.tone||'primary')} ${urgent?'is-urgent':''} ${n.type==='admin.announcement'?'is-admin-announcement':''}" data-notification-id="${escapeHtml(n.id)}" data-booking-id="${escapeHtml(n.bookingId||'')}" data-target-kind="${escapeHtml(n.target?.kind||'')}" data-target-id="${escapeHtml(n.target?.id||'')}">
      <span class="notification-card__rail" aria-hidden="true"></span>
      <span class="notification-card__icon is-${escapeHtml(n.tone||'primary')}"><i class="fa-solid ${escapeHtml(n.icon||meta.icon||'fa-bell')}"></i></span>
      <div class="notification-card__content">
        <div class="notification-card__topline"><span class="notification-card__kind">${escapeHtml(meta.label)}</span>${severityLabel&&!n.resolved?`<span class="notification-card__severity is-${escapeHtml(n.severity)}">${escapeHtml(severityLabel)}</span>`:''}${n.resolved?'<span class="notification-card__resolved"><i class="fa-solid fa-check"></i> تمت المعالجة</span>':!read?'<span class="notification-card__new">جديد</span>':''}<span class="notification-card__time">${escapeHtml(time)}</span></div>
        <button type="button" class="notification-card__open" aria-label="${escapeHtml(n.title)}: فتح العنصر المرتبط"><strong>${escapeHtml(n.title)}</strong><small>${escapeHtml(n.text)}</small></button>
        ${n.type==='admin.announcement'&&notificationSafeLink(n.imageUrl)?`<img loading="lazy" class="notification-card__admin-image" alt="صورة إعلان الإدارة" src="${escapeHtml(notificationSafeLink(n.imageUrl))}">`:''}
        ${n.type==='admin.announcement'&&notificationSafeLink(n.url)?`<a class="notification-card__admin-link" href="${escapeHtml(notificationSafeLink(n.url))}" target="_blank" rel="noopener noreferrer">فتح رابط الإعلان</a>`:''}
        ${issues.length?`<div class="notification-card__issues">${issues.slice(0,4).map(x=>`<span class="is-${escapeHtml(x.level||'normal')}"><i class="fa-solid fa-circle"></i>${escapeHtml(x.title)}</span>`).join('')}${issues.length>4?`<span>+${en(issues.length-4)}</span>`:''}</div>`:''}
        <div class="notification-card__meta">${eventTag?`<span class="mf-ledger-tag is-${escapeHtml(eventTone)}"><i class="fa-solid fa-tag" aria-hidden="true"></i> وسم: ${escapeHtml(eventTag)}</span>`:''}${bookingLabel?`<span class="notification-card__reference" dir="ltr"><i class="fa-solid fa-hashtag"></i>${bookingLabel}</span>`:''}${n.date?`<span><i class="fa-regular fa-calendar"></i>${escapeHtml(formatDateLabel(n.date))}</span>`:''}${n.actorSessionName?`<span><i class="fa-solid fa-desktop"></i>${escapeHtml(n.actorSessionName)}</span>`:''}</div>
        ${actions.length?`<div class="notification-card__actions">${actions.map((a,i)=>`<button type="button" class="notification-card__action ${i===0?'is-primary':''}" data-smart-action="${escapeHtml(a.action)}"><i class="fa-solid ${notificationActionIcon(a.action)}" aria-hidden="true"></i><span>${escapeHtml(a.label)}</span></button>`).join('')}</div>`:''}
        ${actions.some(a=>a.action==='snooze')?`<div class="notification-card__snooze" hidden><button type="button" data-smart-action="snooze-hour"><i class="fa-solid fa-hourglass-half"></i> بعد ساعة</button><button type="button" data-smart-action="snooze-evening"><i class="fa-solid fa-moon"></i> المساء</button><button type="button" data-smart-action="snooze-tomorrow"><i class="fa-solid fa-calendar-plus"></i> غدًا</button></div>`:''}
      </div>
      <i class="fa-solid fa-chevron-left notification-card__arrow" aria-hidden="true"></i>
    </article>`;
  }).join('') + (shown.length>notificationDisplayLimit?`<div class="notification-load-more"><button type="button" class="secondary-btn" data-notification-load-more>عرض المزيد (${en(shown.length-notificationDisplayLimit)} متبقٍ)</button></div>`:'');
  if(appendFrom)list.insertAdjacentHTML('beforeend',newMarkup);
  else list.innerHTML=newMarkup;
}

function openNotifications(){
  // نُصدر نغمة عند وجود إشعارات غير مقروءة فقط، بعد تفاعل المستخدم.
  if(unreadNotifications().length)window.OzanSounds?.play("notification");
  renderNotifications();openWindow("notificationsWindow");
}
// The fold is local UI state, never a company settings mutation.
let calendarCollapsedState=false;
function setCalendarCollapsed(value,{persist=true}={}){
  // Default expanded on every page refresh; toggles apply immediately.
  calendarCollapsedState=Boolean(value);
  document.body.classList.toggle("calendar-collapsed",calendarCollapsedState);
  window.OzanCalendar?.syncCollapsedState?.();
  return calendarCollapsedState;
}
window.MyfntCalendarFoldState={current:()=>calendarCollapsedState};
function initCalendarCore(){
  try{
    if(!window.OzanCalendar) throw new Error("CALENDAR_MODULE_NOT_LOADED");
    const initialized=window.OzanCalendar.init({
      elements:{grid:$("#calendarGrid"),card:$("#calendarCard"),title:$("#monthTitle"),prevBtn:$("#prevMonthBtn"),nextBtn:$("#nextMonthBtn"),todayBtn:$("#todayBtn"),foldHandle:$("#calendarFoldHandle")},
      getViewDate:()=>state.viewDate,setViewDate:v=>{state.viewDate=v;},getSelectedDate:()=>state.selectedDate,setSelectedDate:v=>{state.selectedDate=v;},
      // Only fields affecting cell structure; changes to these still force a full grid render.
      getStructureKey:()=>{const season=state.settings?.season||{},days=window.MyfntRepositories?.specialDays?.all?.()||state.specialDays||[];return JSON.stringify([season.enabled,season.start,season.end,days.map(d=>[d.date,d.kind,d.from,d.to,d.weekdays])]);},
      getMarkerCacheKey:()=>window.MyfntCalendarData?.markerCacheKey?.(),
      getMarkerDelta:()=>window.MyfntCalendarData?.markerDelta?.(),
      getBookings:()=>window.MyfntCalendarData?.current?.()||window.MyfntMonthData?.current?.()||uiBookingRepo()?.all?.()||[],isSpecialDate:value=>Boolean(getSpecialDay(value)),isSeasonDate:value=>isSeasonDate(value),monthNames:MONTH_AR,en,isoDate,parseIso,
      isCollapsed:()=>calendarCollapsedState,setCollapsed:value=>setCalendarCollapsed(value),
      onMonthChanged:(next)=>{syncAvailableDatesMonth(next);state.hasExplicitDateSelection=false;state.viewFilter="all";state.renderLimit=40;state.timelinePositioned=false;safeRun("filters",renderFilterState);safeRun("bookings",renderBookings);window.MyfntMonthData?.refresh?.();window.MyfntCalendarData?.refresh?.();},
      onDateSelected:(value)=>{
        state.hasExplicitDateSelection=Boolean(value);
        state.viewFilter=value?"date":"all";state.renderLimit=40;
        safeRun("filters",renderFilterState);safeRun("bookings",renderBookings);
        if(value && (window.MyfntMonthData?.forDate?.(value)||[]).length)openDayBookings(value);
      },
      onDateLongPress:(value)=>{
        state.selectedDate=value;state.hasExplicitDateSelection=true;
        state.viewDate=startOfMonth(parseIso(value));
        openBookingForm();
      },
      onToday:()=>{state.hasExplicitDateSelection=false;state.viewFilter="all";state.renderLimit=40;safeRun("filters",renderFilterState);safeRun("bookings",renderBookings);}
    });
    // Fold UI initializes independently from workspace credentials.
    setCalendarCollapsed(false,{persist:false});
    // RC33: the authenticated first month is painted by MyfntHydration, not from an empty pre-auth scope.
    if(initialized&&!window.MyfntStartupGate?.active?.())queueMicrotask(()=>window.MyfntCalendarData?.refresh?.());
    return initialized;
  }catch(error){console.error("[CalendarCore] init failed",error);return false;}
}
function renderCalendar(){ try{const core=window.OzanCalendar;if(core?.cfg?.getStructureKey&&core.renderMarkers)core.renderMarkers();else core?.render();}catch(error){console.error("[CalendarCore] render bridge failed",error);} }
function syncCalendarSelection(){ try{window.OzanCalendar?.syncSelection();}catch(error){console.error("[CalendarCore] selection bridge failed",error);} }
function moveMonth(delta){ window.OzanCalendar?.moveMonth(delta); }
function selectDate(value){ window.OzanCalendar?.selectDate(value); }
function goToday(){ if(window.OzanCalendar) window.OzanCalendar.goToday(); else { const d=new Date(); state.viewDate=startOfMonth(d); state.selectedDate=""; state.hasExplicitDateSelection=false; state.viewFilter="all"; state.renderLimit=40; safeRun("bookings",renderBookings); } }
function setViewFilter(view){ state.viewFilter=view; state.renderLimit=40; state.timelinePositioned=false; if(view!=="date") state.hasExplicitDateSelection=false; renderFilterState(); renderBookings(); }


// مدير نوافذ موحّد: لا نجمع بين إغلاق DOM و history.back للأزرار.
// آخر ثلاث شاشات فقط في ذاكرة التنقل؛ الرجوع الرابع من الرئيسية يعرض تأكيد المغادرة.
const WINDOW_LAYER=Object.freeze({BASE:500,UNDER:510,TOP:520});
// RC13: only mutate layers that changed. The initial pass still normalizes every window.
let previousLayerIds=[],windowLayersInitialized=false;
const myfntNavigationSamples=[],myfntSurfaceSamples=[],myfntMenuSamples=[];
function myfntBoundedSample(list,item){list.push(item);if(list.length>50)list.shift();}
function myfntRecordSurface(action,id){myfntBoundedSample(myfntSurfaceSamples,{action,id:String(id||''),at:Date.now(),depth:state.windowStack.length});}
let myfntMenuSequence=0;
function myfntMeasureMenu(started,phases){
  const seq=++myfntMenuSequence;
  const sample={syncMs:Math.round((performance.now()-started)*10)/10,frameMs:null,...phases};
  myfntBoundedSample(myfntMenuSamples,sample);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(seq===myfntMenuSequence&&state.windowStack.at(-1)==='menuWindow')sample.frameMs=Math.round((performance.now()-started)*10)/10;}));
}
window.MyfntNavigationPerformance=Object.freeze({
  snapshot:()=>myfntNavigationSamples.map(x=>({...x})),
  menuSnapshot:()=>myfntMenuSamples.map(x=>({...x})),
  renderSnapshot:()=>myfntRenderSamples.map(x=>({...x})),
  prepareSnapshot:()=>myfntPrepareSamples.map(x=>({...x})),
  motionSnapshot:()=>MyfntMotion.snapshot(),
  longFrameSnapshot:()=>myfntLongFrameSamples.map(x=>({...x})),
  clear:()=>{myfntNavigationSamples.length=0;myfntMenuSamples.length=0;myfntRenderSamples.length=0;myfntPrepareSamples.length=0;myfntLongFrameSamples.length=0;MyfntMotion.clear();}
});
// RC238: prepare lightweight content before entry. Optional read-only content is
// started only once the visual surface settles. Never defer domain writes/auth.
const myfntPrepareSamples=[],myfntAfterOpenJobs=new Map();
let myfntAfterOpenFrame=0,myfntAfterOpenTimer=0,myfntAfterOpenGeneration=0;
function myfntCancelAfterOpen(){++myfntAfterOpenGeneration;cancelAnimationFrame(myfntAfterOpenFrame);clearTimeout(myfntAfterOpenTimer);myfntAfterOpenFrame=myfntAfterOpenTimer=0;}
function myfntPrepareWindow(id,callback){
 if(typeof callback!=='function')return true;
 const start=performance.now();let ok=false;
 try{callback();ok=true;}catch(error){console.error('[MYFNT window preparation]',id,error);safeRun('window-preparation-warning',()=>showToast('تعذر تجهيز النافذة، أعد فتحها','warning'));}
 myfntBoundedSample(myfntPrepareSamples,{id,ok,waitMs:0,durationMs:Math.round((performance.now()-start)*10)/10});return ok;
}
function myfntAfterOpenOwner(){const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId||null,s?.userId||null,s?.sessionId||null]);}
function myfntRunAfterOpen(top){
 myfntCancelAfterOpen();const job=myfntAfterOpenJobs.get(top);if(!job)return;
 const generation=myfntAfterOpenGeneration;
 const current=()=>generation===myfntAfterOpenGeneration&&state.windowStack.at(-1)===top&&myfntAfterOpenJobs.get(top)===job&&!MyfntMotion.active();
 myfntAfterOpenFrame=requestAnimationFrame(()=>{if(!current())return;myfntAfterOpenTimer=setTimeout(()=>{if(!current())return;myfntAfterOpenJobs.delete(top);if(job.owner===myfntAfterOpenOwner())myfntPrepareWindow(top,job.callback);},0);});
}
function myfntBackdropState(top,keep=false){
 const backdrop=$('#drawerBackdrop');if(!backdrop)return;
 const show=top==='menuWindow'||keep;
 if(backdrop.hidden===show)backdrop.hidden=!show;
 backdrop.classList.toggle('is-open',show);
 const pointer=top==='menuWindow'&&!keep?'':'none';if(backdrop.style.pointerEvents!==pointer)backdrop.style.pointerEvents=pointer;
}
// One foreground visual transaction. Logical ownership is immediate; the outgoing
// surface stays inert and painted until the real browser animation ends.
const MyfntMotion=(()=>{
 const preference=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 let run=null,slowUntil=0;const samples=[];
 function settle(){myfntBackdropState(state.windowStack.at(-1));myfntRunAfterOpen(state.windowStack.at(-1));}
 function finish(reason='completed'){
  const job=run;if(!job)return;run=null;
  clearTimeout(job.timer);
  const played=job.primary?.currentTime==null?NaN:Number(job.primary.currentTime);
  if(job.exit){job.node.classList.remove('mf-layer-exit');job.node.style.removeProperty('--mf-exit-height');if(state.windowStack.at(-1)!==job.node.id)job.node.style.zIndex=String(WINDOW_LAYER.BASE);}
  job.cover?.classList.remove('mf-layer-cover');
  // Remove the filled surfaces and animation in the same JS task, never paint a reset frame.
  for(const anim of job.animations){try{anim.onfinish=null;anim.cancel();}catch(_){}}
  document.body.classList.remove('mf-window-motion');myfntVisualQuietUntil=0;
  const now=performance.now();
  myfntBoundedSample(samples,{id:job.node.id,kind:job.exit?'exit':'enter',durationMs:Math.round(now-job.start),plannedMs:job.duration,startDelayMs:job.readyAt===null?null:Math.round(job.readyAt-job.start),animationMs:Number.isFinite(played)?Math.max(0,Math.min(job.duration,Math.round(played))):null,reason});
  if(reason!=='superseded')settle();
  for(const cb of job.afterExit)safeRun('motion-exit-cleanup',cb);
 }
 function enabled(node){return !!node?.animate&&!document.hidden&&!preference?.matches&&!document.body.classList.contains('oz-reduce-motion');}
 function play(node,{exit=false,backdrop=null,fadeBackdrop=false,hideBackdrop=false,from=null,cover=null,keyboard=false}={}){
  if(!enabled(node)){node?.classList.remove('mf-layer-exit');node?.style.removeProperty('--mf-exit-height');cover?.classList.remove('mf-layer-cover');settle();return false;}
  const drawer=node.id==='menuWindow',start=performance.now();
  const long=myfntLongFrameSamples.filter(x=>x.startMs>=start-2000&&x.startMs<=start&&x.durationMs>=80);
  if(long.length>=2)slowUntil=start+5000;
  const lite=start<slowUntil,duration=keyboard?110:lite?(drawer?140:110):(drawer?(exit?160:200):(exit?130:160));
  const displaced=drawer?'translateX(100%)':`translateX(${keyboard?0:lite?6:14}px)`;
  const resting='translateX(0px)';
  const job={node,exit,backdrop,hideBackdrop,cover,start,duration,readyAt:null,primary:null,animations:[],afterExit:[],timer:0};run=job;
  document.body.classList.add('mf-window-motion');myfntVisualQuietUntil=start+Math.min(400,duration+150);
  try{
   const frames=[{transform:from?.transform|| (exit?resting:displaced)},{transform:exit?displaced:resting}];
   if(!drawer){frames[0].opacity=from?.opacity??(exit?1:.96);frames[1].opacity=exit?0:1;}
   const primary=node.animate(frames,{duration,easing:exit?'cubic-bezier(.4,0,.7,1)':'cubic-bezier(.22,.8,.25,1)',fill:'both'});job.primary=primary;job.animations.push(primary);
   if(fadeBackdrop&&backdrop?.animate){const alpha=Number.isFinite(from?.backdropOpacity)?from.backdropOpacity:(exit?1:0);job.animations.push(backdrop.animate([{opacity:alpha},{opacity:hideBackdrop?0:1}],{duration:Math.min(duration,exit?110:140),easing:'ease-out',fill:'both'}));}
   const complete=()=>{if(run===job&&job.animations.every(anim=>anim.playState==='finished'))finish('completed');};
   // A pending animation may wait for the first compositor frame on a busy phone.
   // The old deadline started at animate() and could cancel a still-running exit.
   // Watchdog starts at ready; an independent pre-ready ceiling protects lost timelines.
   const watchdog=()=>{if(run!==job)return;if(job.animations.every(anim=>anim.playState==='finished'))finish('completed-state');else finish(job.readyAt===null?'start-watchdog':'end-watchdog');};
   job.timer=setTimeout(watchdog,800);
   for(const anim of job.animations){anim.onfinish=complete;anim.finished.then(complete,()=>{if(run===job)finish('cancelled');});}
   primary.ready.then(()=>{if(run!==job)return;job.readyAt=performance.now();myfntVisualQuietUntil=job.readyAt+duration;clearTimeout(job.timer);job.timer=setTimeout(watchdog,duration+200);complete();},()=>{if(run===job)finish('cancelled');});
   return true;
  }catch(_){finish('unsupported');return false;}
 }
 preference?.addEventListener?.('change',()=>{if(preference.matches)finish('reduced-motion');});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)finish('hidden');else if(!run)settle();});
 window.addEventListener('beforeprint',()=>finish('print'));
 return Object.freeze({enabled,play,finish,active:()=>!!run,phase:id=>run?.node.id===id?(run.exit?'exiting':'entering'):state.windowStack.at(-1)===id?'open':state.windowStack.includes(id)?'covered':'closed',position:()=>{if(!run)return null;const style=getComputedStyle(run.node);const backdropOpacity=run.backdrop&&!run.backdrop.hidden?Number(getComputedStyle(run.backdrop).opacity):0;return {id:run.node.id,transform:style.transform,opacity:Number(style.opacity),backdropOpacity};},afterExit:(node,cb)=>{if(run?.exit&&run.node===node)run.afterExit.push(cb);else cb();},snapshot:()=>samples.map(x=>({...x})),clear:()=>{samples.length=0;}});
})();
window.MyfntMotion=MyfntMotion;
let myfntLayerEventGeneration=0;
function syncWindowLayers({skipMotion=false,resetScroll=null}={}){
  const started=performance.now(),top=state.windowStack.at(-1),oldTop=previousLayerIds.at(-1),changed=oldTop!==top;
  const returning=!!top&&previousLayerIds.includes(top);
  const interrupted=changed?MyfntMotion.position():null;
  if(changed){myfntCancelAfterOpen();MyfntMotion.finish('superseded');}
  const focused=document.activeElement,oldWindow=oldTop&&document.getElementById(oldTop),newWindow=top&&document.getElementById(top);
  const keyboard=!!(changed&&oldWindow?.contains(focused)&&focused?.matches?.('input,textarea,select,[contenteditable="true"]'));
  const exiting=changed&&!!oldWindow&&(!top||returning)&&!skipMotion&&MyfntMotion.enabled(oldWindow);
  const entering=changed&&!!newWindow&&!returning&&!skipMotion&&MyfntMotion.enabled(newWindow);
  const current=new Set(state.windowStack),ids=new Set([...previousLayerIds,...current]);
  const cover=entering&&oldWindow&&current.has(oldTop)?oldWindow:null;
  // Keep the exiting surface painted before removing its logical open class. A
  // keyboard resize must not change the exiting window's height mid-transition.
  if(exiting){if(keyboard&&oldTop!=='menuWindow'){const h=oldWindow.getBoundingClientRect().height;if(h>0)oldWindow.style.setProperty('--mf-exit-height',`${h}px`);}oldWindow.classList.add('mf-layer-exit');}
  if(cover)cover.classList.add('mf-layer-cover');
  if(changed&&oldWindow?.contains(focused))try{focused.blur();}catch(_){}
  for(const id of myfntAfterOpenJobs.keys())if(!current.has(id))myfntAfterOpenJobs.delete(id);
  const previous=new Set(previousLayerIds);
  const windows=windowLayersInitialized?[...ids].map(id=>document.getElementById(id)).filter(Boolean):$$('.window');
  let updated=0;
  for(const win of windows){
    const inStack=current.has(win.id),isTop=win.id===top;
    if(windowLayersInitialized&&previous.has(win.id)===inStack&&(win.id===oldTop)===isTop&&win.classList.contains('mf-layer-managed'))continue;
    updated++;
    win.classList.add('mf-layer-managed');
    win.classList.toggle('is-open',inStack);win.classList.toggle('is-under',inStack&&!isTop);
    if(win.getAttribute('aria-hidden')!==(isTop?'false':'true'))win.setAttribute('aria-hidden',isTop?'false':'true');
    if(win.getAttribute('aria-modal')!==String(isTop))win.setAttribute('aria-modal',String(isTop));
    const z=String(exiting&&win===oldWindow?WINDOW_LAYER.TOP+10:isTop?WINDOW_LAYER.TOP:inStack?WINDOW_LAYER.UNDER:WINDOW_LAYER.BASE);
    if(win.style.zIndex!==z)win.style.zIndex=z;
    if('inert' in win&&win.inert===isTop)win.inert=!isTop;
  }
  if(previousLayerIds.includes('searchWindow')&&!current.has('searchWindow'))cancelBookingSearch();
  if(changed){
    myfntRecordSurface('layer-change',top);
    const layerGeneration=++myfntLayerEventGeneration;
    queueMicrotask(()=>{if(layerGeneration===myfntLayerEventGeneration&&state.windowStack.at(-1)===top)document.dispatchEvent(new CustomEvent('myfnt:window-layer-changed',{detail:{top:top||null}}));});
  }
  const firstLayerPass=!windowLayersInitialized;windowLayersInitialized=true;previousLayerIds=[...current];
  if(document.body.classList.contains('has-window')!==Boolean(top))document.body.classList.toggle('has-window',Boolean(top));
  if(changed&&top)window.MyfntQuickSurface?.close?.();
  if(resetScroll===top&&newWindow&&top!=='menuWindow'){const body=newWindow.querySelector('.window__body');if(body&&body.scrollTop!==0)body.scrollTop=0;}
  const backdrop=$('#drawerBackdrop'),drawerOpen=top==='menuWindow',drawerExit=exiting&&oldTop==='menuWindow',drawerCovered=cover?.id==='menuWindow';
  if(changed||firstLayerPass)myfntBackdropState(top,drawerExit||drawerCovered);
  if(exiting)MyfntMotion.play(oldWindow,{exit:true,backdrop,fadeBackdrop:drawerExit,hideBackdrop:drawerExit&&!drawerOpen,keyboard,from:interrupted?.id===oldTop?interrupted:null});
  else if(entering)MyfntMotion.play(newWindow,{backdrop,cover,fadeBackdrop:drawerOpen,from:interrupted?.id===top?interrupted:null});
  else if(changed){myfntBackdropState(top);myfntRunAfterOpen(top);}
  const sample={durationMs:Math.round((performance.now()-started)*10)/10,activeWindows:current.size,updatedWindows:updated,frameMs:null};
  myfntNavigationSamples.push(sample);
  if(changed){const token=state.transitionToken;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(token===state.transitionToken&&state.windowStack.at(-1)===top)sample.frameMs=Math.round((performance.now()-started)*10)/10;}));}
  if(myfntNavigationSamples.length>50)myfntNavigationSamples.shift();
}
let ozNavReady=false,ozNavExiting=false,ozNavPosition=0,ozNavPendingClose=null;
const OZ_MAX_BACK_STEPS=3;
function navState(){return {ozanNavigation:true,ozanHomeGuard:!state.windowStack.length,ozanStack:state.windowStack.slice(-OZ_MAX_BACK_STEPS)};}
function sameNavStack(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((id,i)=>id===b[i]);}
function cleanNavStack(value){return Array.isArray(value)?value.filter((id,i,arr)=>typeof id==='string'&&document.getElementById(id)&&arr.indexOf(id)===i).slice(-OZ_MAX_BACK_STEPS):[];}
function replaceOzanNavigation(){if(ozNavReady)history.replaceState({...history.state,...navState()},'');}
function initOzanNavigation(){
  if(ozNavReady)return;
  ozNavReady=true;
  state.windowStack=[];
  history.replaceState({...history.state,...navState()},'');
  history.pushState(navState(),'');ozNavPosition=1;
  window.addEventListener('popstate',event=>{
    if(ozNavExiting){ozNavExiting=false;return;}
    ozNavPosition=Math.max(0,ozNavPosition-1);
    // Closing by × already updated the visible stack; its matching history step
    // must not close the previous window a second time.
    if(ozNavPendingClose){
      const pending=ozNavPendingClose;ozNavPendingClose=null;
      if(sameNavStack(state.windowStack,pending.stack)){
        replaceOzanNavigation();return;
      }
      // A new window was opened before the asynchronous pop completed.
      history.pushState(navState(),'');ozNavPosition++;return;
    }
    const saved=cleanNavStack(event.state?.ozanStack);
    if(Array.isArray(event.state?.ozanStack)){
      if(sameNavStack(saved,state.windowStack)){
        if(!saved.length){history.pushState(navState(),'');ozNavPosition++;showExitDialog();}
        else history.back(); // skip a stale duplicate created by a programmatic close
        return;
      }
      state.windowStack=saved;++state.transitionToken;syncWindowLayers();replaceOzanNavigation();
      return;
    }
    if(state.windowStack.length){state.windowStack.pop();++state.transitionToken;syncWindowLayers();replaceOzanNavigation();}
    else{history.pushState(navState(),'');ozNavPosition++;showExitDialog();}
  });
}
function pushOzanNavigation(){if(ozNavReady){history.pushState(navState(),'');ozNavPosition++;}}

// حالة الأسطح المرئية المركزية: تستخدمها عناصر الظهور التلقائي حتى لا تتزاحم فوق النوافذ أو الحوارات.
function myfntSurfaceActuallyVisible(node){
  if(!node||!node.isConnected)return false;
  if(node.closest('[hidden]'))return false;
  if(node.closest('[aria-hidden="true"]'))return false;
  const style=getComputedStyle(node);
  if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse')return false;
  return node.getClientRects().length>0;
}
function myfntBlockingSurfaceOpen(excludeIds=[]){
  const excluded=new Set(Array.isArray(excludeIds)?excludeIds:[excludeIds]);
  if(document.hidden||window.MyfntStartupGate?.active?.())return true;
  // Visual exit blocks only optional overlays, not durable work.
  if(MyfntMotion.active())return true;
  if(state.windowStack.some(id=>!excluded.has(id)&&document.getElementById(id)?.classList.contains('is-open')))return true;
  const selectors=[
    '[role="dialog"]','[role="alertdialog"]',
    '.mf-visitor-overlay',
    '#ozAuth','#ozSetupWelcome','#ozLocalSync','#ozGuestGate','#ozAuthAccount','#ozSetupProgress',
    '#ozQuickSetup','#ozCountryDialog','#ozPrivacyDialog','#ozExitDialog','#installGuide'
  ];
  for(const node of document.querySelectorAll(selectors.join(','))){
      if(excluded.has(node.id))continue;
      if(node.id==='ozTourHint'||node.id==='installBanner'||node.matches('.window:not(.is-open),.window.is-under'))continue;
      if(!myfntSurfaceActuallyVisible(node))continue;
      return true;
  }
  return false;
}
const myfntUiSchedules=new Map();
let myfntScheduleTimer=0;
function myfntArmSchedules(delay){
  clearTimeout(myfntScheduleTimer);myfntScheduleTimer=0;
  if(myfntUiSchedules.size&&!document.hidden&&!window.MyfntStartupGate?.active?.())myfntScheduleTimer=setTimeout(myfntRunSchedules,Math.max(0,delay));
}
function myfntRunSchedules(){
  myfntScheduleTimer=0;
  if(document.hidden||window.MyfntStartupGate?.active?.())return;
  // RC226: automatic (not manual/financial) dialogs must not preempt the first painted close.
  const quiet=myfntVisualQuietUntil-performance.now();
  if(quiet>0){myfntArmSchedules(Math.ceil(quiet));return;}
  const now=Date.now();let next=Infinity;
  for(const [id,job] of [...myfntUiSchedules]){
    if(myfntUiSchedules.get(id)!==job)continue;
    if(job.eligibleAt>now){next=Math.min(next,job.eligibleAt-now);continue;}
    if(myfntBlockingSurfaceOpen(job.excludeIds)){next=Math.min(next,job.pollMs);continue;}
    myfntUiSchedules.delete(id);
    try{job.callback({startedAt:job.startedAt,eligibleAt:job.eligibleAt,shownAt:Date.now()});}catch(error){console.error('[MyfntUiState schedule]',id,error);}
    // Only one automatic surface can open per turn; recheck actual blockers next turn.
    if(myfntUiSchedules.size)next=Math.min(next,200);
    break;
  }
  if(myfntUiSchedules.size)myfntArmSchedules(Number.isFinite(next)?next:200);
}
function myfntScheduleWhenClear({key,delayMs=0,excludeIds=[],callback,pollMs=500}={}){
  if(typeof callback!=='function')return ()=>{};
  const id=String(key||('schedule:'+Date.now()+':'+Math.random()));
  const startedAt=Date.now(),eligibleAt=startedAt+Math.max(0,Number(delayMs)||0);
  const job={startedAt,eligibleAt,excludeIds,callback,pollMs:Math.max(200,Number(pollMs)||500)};
  job.cancel=()=>{if(myfntUiSchedules.get(id)===job){myfntUiSchedules.delete(id);myfntArmSchedules(0);}};
  myfntUiSchedules.set(id,job);myfntArmSchedules(0);return job.cancel;
}
document.addEventListener('visibilitychange',()=>myfntArmSchedules(0));
document.addEventListener('myfnt:startup-ready',()=>myfntArmSchedules(0));
window.MyfntUiState=Object.freeze({
  blockingSurfaceOpen:myfntBlockingSurfaceOpen,
  isClear:(excludeIds=[])=>!myfntBlockingSurfaceOpen(excludeIds),
  scheduleWhenClear:myfntScheduleWhenClear,
  cancelSchedule:key=>myfntUiSchedules.get(String(key||''))?.cancel?.(),
  recordSurface:myfntRecordSurface,
  hasScheduled:key=>myfntUiSchedules.has(String(key||'')),
  snapshot:()=>({stack:state.windowStack.slice(),visibleDialogs:[...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(n=>!n.matches('.window.is-under,.window:not(.is-open)')&&myfntSurfaceActuallyVisible(n)).map(n=>n.id||'anonymous-dialog').slice(0,30),scheduled:[...myfntUiSchedules.keys()].slice(0,30),events:myfntSurfaceSamples.map(x=>({...x}))})
});

function openWindow(id,{prepare,afterOpen}={}){
  if(!document.getElementById(id)||state.windowStack.at(-1)===id)return;
  const start=performance.now(),ms=(a,b)=>Math.round((b-a)*10)/10;
  if(window.OzanGate?.blockedWindow?.(id))return;
  const gated=performance.now();
  if(!myfntPrepareWindow(id,prepare))return;
  const prepared=performance.now();
  if(typeof afterOpen==='function')myfntAfterOpenJobs.set(id,{callback:afterOpen,owner:myfntAfterOpenOwner()});
  hideExitDialog();
  state.windowStack=state.windowStack.filter(x=>x!==id);
  state.windowStack.push(id);
  if(state.windowStack.length>OZ_MAX_BACK_STEPS)state.windowStack=state.windowStack.slice(-OZ_MAX_BACK_STEPS);
  ++state.transitionToken;
  syncWindowLayers({resetScroll:id});
  const layered=performance.now();pushOzanNavigation();const pushed=performance.now();myfntRecordSurface('open',id);
  return {gateMs:ms(start,gated),prepareMs:ms(gated,prepared),layerMs:ms(prepared,layered),historyMs:ms(layered,pushed)};
}
function closeWindow(id=null,{skipHistory=false}={}){
  const target=id||state.windowStack.at(-1);
  if(!target)return;
  const element=document.getElementById(target);
  if(!state.windowStack.includes(target)&&element?.classList.contains('mf-layer-exit'))return;
  // RC39: إنهاء التركيز داخل النافذة المغلقة دون إعادة فتح لوحة المفاتيح تلقائيًا.
  const focus=document.activeElement;
  if(element&&focus&&element.contains(focus)&&state.windowStack.at(-1)!==target){
    try{focus.blur();}catch(_){/* Safari: تجاهل فشل إزالة التركيز */}
  }
  const wasTop=state.windowStack.at(-1)===target;
  const previous=state.windowStack[state.windowStack.lastIndexOf(target)-1];
  // Recover gracefully if a dynamically-created dialog was opened outside the
  // navigation manager: its × must still close it instead of silently doing nothing.
  state.windowStack=state.windowStack.filter(x=>x!==target);
  if(previous==='menuWindow'&&['myfntPaymentsWindow','myfntCustomersWindow'].includes(target)){
    state.windowStack=state.windowStack.filter(x=>x!=='menuWindow');
  }
  ++state.transitionToken;
  if(element&&!previousLayerIds.includes(target)&&!state.windowStack.includes(target)){
    element.classList.remove('is-open','is-under','mf-layer-exit');
    element.setAttribute('aria-hidden','true');element.setAttribute('aria-modal','false');
    if('inert' in element)element.inert=true;
  }
  syncWindowLayers({skipMotion:!wasTop});myfntRecordSurface('close',target);myfntArmSchedules(0);
  if(!skipHistory&&wasTop&&ozNavReady){
    const expected=state.windowStack.slice();
    ozNavPendingClose={stack:expected};
    history.back();
    // If the browser cannot traverse (embedded preview), keep state coherent.
    setTimeout(()=>{if(ozNavPendingClose&&sameNavStack(state.windowStack,expected)){ozNavPendingClose=null;replaceOzanNavigation();}},350);
  }else replaceOzanNavigation();
}
function closeAllWindows({immediate=false}={}){
  if(!state.windowStack.length){if(immediate)MyfntMotion.finish('immediate');return;}
  ++state.transitionToken;
  state.windowStack=[];syncWindowLayers({skipMotion:immediate});replaceOzanNavigation();myfntRecordSurface('close-all','');myfntArmSchedules(0);
}
function switchWindow(id){openWindow(id);}
function showExitDialog(){const dialog=$('#ozExitDialog');if(!dialog)return;dialog.hidden=false;dialog.querySelector('#ozExitCancel')?.focus();}
function hideExitDialog(){const dialog=$('#ozExitDialog');if(dialog)dialog.hidden=true;}
function requestOzanExit(){
  hideExitDialog();
  // Exit application view, NOT logout or removal of server session.
  // Honor the requested two history steps; browser/PWA controls actual close.
  ozNavExiting=true;
  history.go(-2);
}
let ozExitWorking=false;
async function exitSyncAttempt(){
 if(navigator.onLine===false||!window.MyfntSync?.enabled?.())return {ok:false,reason:'offline-or-sync-disabled'};
 const task=async()=>{
  const cycle=await window.MyfntSync.syncCycle({pushLimit:50,pullLimit:250});
  const q=await window.MyfntLocal?.queue?.({includeTerminal:false});
  const pending=Array.isArray(q)&&q.some(r=>['pending','sending','failed','conflict'].includes(String(r?.status||'')));
  return {ok:!pending,reason:pending?'pending-commands':'synced',cycle};
 };
 // Timeouts stop waiting only; they never cancel or delete persistent sync commands.
 return Promise.race([task().catch(e=>({ok:false,reason:String(e?.message||e)})),new Promise(resolve=>setTimeout(()=>resolve({ok:false,reason:'timeout'}),9000))]);
}
function initExitDialog(){
 const yes=$('#ozExitYes'),sync=$('#ozExitSync'),cancel=$('#ozExitCancel'),help=$('#ozExitHelp');
 cancel?.addEventListener('click',()=>{if(!ozExitWorking)hideExitDialog()});
 const run=async(strict)=>{
  if(ozExitWorking)return;ozExitWorking=true;
  for(const button of [yes,sync,cancel])if(button)button.disabled=true;
  const selected=strict?sync:yes,old=selected?.innerHTML;
  if(selected)selected.textContent='جارٍ محاولة المزامنة…';
  if(help)help.textContent='فحص الطابور وإرسال العمليات الممكنة؛ لن تُحذف أي تغييرات محلية.';
  try{
   const result=await exitSyncAttempt();
   if(strict&&!result.ok){
    showToast('لم تُؤكد كل العمليات على الخادم. بقيت محفوظة؛ يمكنك اختيار خروج فقط.','warning');
    if(help)help.textContent='بعض العمليات لا تزال معلقة. «مزامنة وخروج» تتطلب إقرارها؛ «خروج فقط» يحتفظ بها للمحاولة لاحقًا.';
    return;
   }
   if(!result.ok)showToast('لم تكتمل المزامنة، وستبقى العمليات محليًا حتى يعود الاتصال.','warning');
   requestOzanExit();
  }finally{
   ozExitWorking=false;if(selected)selected.innerHTML=old;
   for(const button of [yes,sync,cancel])if(button)button.disabled=false;
  }
 };
 yes?.addEventListener('click',()=>run(false));
 sync?.addEventListener('click',()=>run(true));
}

// التنبيهات والثيم وعامل الخدمة
// RC38: طابور توست موحد يمنع ازدحام الرسائل ووميضها عند تزامن التحقق والحفظ.
const mfToastQueue=[];
let mfToastVisible=false,mfToastTimer=0,mfToastLastText='',mfToastLastAt=0,mfToastActiveText='';
function mfToastAdvance(){
  const t=document.getElementById('toast');if(!t){mfToastQueue.length=0;mfToastVisible=false;return;}
  const next=mfToastQueue.shift();if(!next){mfToastVisible=false;mfToastActiveText='';return;}
  mfToastVisible=true;mfToastActiveText=next.text;
  const icon=next.type==='error'?'fa-circle-xmark':next.type==='warning'?'fa-circle-info':'fa-circle-check';
  t.setAttribute('role',next.type==='error'?'alert':'status');
  t.setAttribute('aria-live',next.type==='error'?'assertive':'polite');
  t.className=`toast toast--${next.type}`;
  t.innerHTML=`<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${escapeHtml(next.text)}</span>`;
  window.MyfntActivityBanner?.place?.(t);
  document.dispatchEvent(new Event('myfnt:local-toast-show'));
  t.classList.add('is-show');
  clearTimeout(mfToastTimer);
  mfToastTimer=setTimeout(()=>{
    t.classList.remove('is-show');
    mfToastTimer=setTimeout(mfToastAdvance,200);
  },2600);
}
function showToast(message,type='success'){
  const text=en(message),now=Date.now();if(!text)return;
  if(text===mfToastLastText&&now-mfToastLastAt<1800)return;
  mfToastLastText=text;mfToastLastAt=now;
  if(text===mfToastActiveText||mfToastQueue.some(item=>item.text===text))return;
  // سقف قصير: لا تتكدس رسائل قديمة خلف إشعارات متكررة.
  if(mfToastQueue.length>=5)return;
  mfToastQueue.push({text,type});
  if(!mfToastVisible)mfToastAdvance();
}


function toggleTheme(){
  // RC111: حدّث الثيم أولًا دون الاعتماد على صلاحية الجهاز الرئيسي أو قراءة إعدادات قديمة.
  const root=document.documentElement;
  const nextTheme=root.dataset.theme==='dark'?'light':'dark';
  root.dataset.theme=nextTheme;
  window.__myfntDeviceTheme=nextTheme;
  try{localStorage.setItem('myfnt:theme:device:v1',nextTheme);}catch(error){
    // وضع التصفح الخاص قد يمنع التخزين؛ يبقى الاختيار يعمل طوال الجلسة.
    console.warn('[MYFNT theme] device preference not persisted',error?.name||'storage');
  }
  const button=document.getElementById('themeBtn');
  button?.setAttribute('aria-pressed',String(nextTheme==='dark'));
  button?.setAttribute('aria-label',nextTheme==='dark'?'التحويل إلى الوضع الفاتح':'التحويل إلى الوضع الداكن');
  try{document.dispatchEvent(new CustomEvent('myfnt:theme-changed',{detail:{theme:nextTheme}}));}catch(_){}
}
let myfntSwRegistrationPending=null;
function registerServiceWorker(){
  if(myfntSwRegistrationPending)return myfntSwRegistrationPending;
  myfntSwRegistrationPending=registerServiceWorkerOnce().finally(()=>{myfntSwRegistrationPending=null;});
  return myfntSwRegistrationPending;
}
async function registerServiceWorkerOnce(){
  if(!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return null;
  try{
    // Preserve an existing registration URL (including legacy ?v=) permanently.
    // A different URL triggers a second install even when the script bytes match.
    const sw=navigator.serviceWorker;
    const scope=new URL('./',location.href);
    let registration=await sw.getRegistration(scope.href);
    if(registration && registration.scope!==scope.href)registration=null;
    if(!registration){
      registration=await sw.register(new URL('service-worker.js',scope).href,{scope:scope.href,updateViaCache:'none'});
    }
    // Do not await ready here: an installing or failed worker can leave it pending.
    // The update coordinator observes installing/waiting states directly.
    try{
      const diag=window.MyfntUnifiedDiagnostics;
      const state=()=>({
        scope:registration.scope,
        scriptURL:registration.active?.scriptURL||registration.waiting?.scriptURL||registration.installing?.scriptURL||'',
        activeState:registration.active?.state||'none',
        waitingState:registration.waiting?.state||'none',
        installingState:registration.installing?.state||'none',
        controllerURL:navigator.serviceWorker.controller?.scriptURL||''
      });
      diag?.record?.('service-worker-registration','تم التحقق من تسجيل Service Worker',state());
      if(!registration.__myfntUpdateObserved){
        registration.__myfntUpdateObserved=true;
        registration.addEventListener('updatefound',()=>{
          const worker=registration.installing;
          diag?.record?.('service-worker-update','اكتشاف نسخة Service Worker قيد التثبيت',{
            scriptURL:worker?.scriptURL||'',
            initialState:worker?.state||'unknown'
          });
          worker?.addEventListener('statechange',()=>{
            diag?.record?.('service-worker-state','تغيرت حالة Service Worker',{
              state:worker.state,
              scriptURL:worker.scriptURL||''
            });
          });
        });
      }
    }catch(_){}
    return registration;
  }catch(error){
    console.error("[SW:register]",error);
    return null;
  }
}

// تحسين التاريخ وإمكانية الوصول والتحقق الذاتي
function formatDateInputDisplay(value){
  const raw=String(value||"").trim();
  const m=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!m) return "";
  return `${m[1]}/${Number(m[2])}/${Number(m[3])}`;
}
function syncDateDisplay(input){
  if(!input) return;
  const shell=input.closest(".date-picker-shell");
  const display=shell?.querySelector(".date-picker-display");
  if(display) display.textContent=formatDateInputDisplay(input.value)||"YYYY/M/D";
}
function refreshDateDisplays(root=document){
  root.querySelectorAll?.('input[type="date"].date-picker-native').forEach(syncDateDisplay);
}
function enhanceDateInputs(root=document){
  root.querySelectorAll?.('input[type="date"]:not(.date-picker-native)').forEach(input=>{
    const shell=document.createElement("span");
    shell.className="date-picker-shell";
    input.parentNode.insertBefore(shell,input);
    shell.appendChild(input);
    input.classList.add("date-picker-native");
    input.lang="en";
    input.setAttribute("inputmode","none");
    const display=document.createElement("span");
    display.className="date-picker-display";
    display.setAttribute("aria-hidden","true");
    shell.appendChild(display);
    const sync=()=>syncDateDisplay(input);
    input.addEventListener("input",sync);
    input.addEventListener("change",sync);
    input.addEventListener("blur",sync);
    sync();
  });
  root.addEventListener?.("reset",e=>{if(e.target instanceof HTMLFormElement)requestAnimationFrame(()=>refreshDateDisplays(e.target));},true);
}

function runtimeIntegrityCheck(){
  const checks={
    renderBookings:typeof renderBookings,
    scheduleTimelineCenter:typeof scheduleTimelineCenter,
    renderFilterState:typeof renderFilterState,
    createBookingCard:typeof createBookingCard,
    createAvailabilityCard:typeof createAvailabilityCard,
    bookingsForViewMonth:typeof bookingsForViewMonth,
    bookingsForCurrentFilter:typeof bookingsForCurrentFilter,
    bindEvents:typeof bindEvents
  };
  const missing=Object.entries(checks).filter(([,type])=>type!=="function").map(([name])=>name);
  if(missing.length){console.error("[OZAN:INTEGRITY] Missing runtime functions:",missing);document.documentElement.dataset.runtimeIntegrity="fail";return false;}
  document.documentElement.dataset.runtimeIntegrity="pass";
  return true;
}
function runCoreSelfTest(){
  const result={calendar:false,bookings:false,availability:false,card:false};
  try{result.calendar=Boolean(window.OzanCalendar&&typeof window.OzanCalendar.render==="function");}catch{}
  try{result.bookings=runtimeIntegrityCheck();}catch{}
  try{result.availability=createAvailabilityCard(isoDate(new Date())) instanceof HTMLElement;}catch{}
  try{
    const sample={id:"self-test",name:"اختبار",phone:"",date:isoDate(new Date()),type:"مناسبة",status:"confirmed",amount:1,paid:0,createdAt:Date.now()};
    result.card=createBookingCard(sample) instanceof HTMLElement;
  }catch{}
  const pass=Object.values(result).every(Boolean);
  document.documentElement.dataset.coreSelfTest=pass?"pass":"fail";
  console.info("[OZAN:SELF-TEST]",result);
  return pass;
}

