/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إنشاء الحجز وتعديله وبطاقاته وتقويمه وحساب مبالغه.
 * الدوال الأساسية الموجودة: `bookingRepository`، `allBookings`، `bookingById`، `filterBookings`، `paymentRepository`.
 * نقطة التكامل: `MyfntCalendarPerformance`، `__myfntMonthBookings`، `MyfntMonthData`.
 * آلية العمل والأداء: مسار حساس للأداء: تجهيز النموذج، قراءة الباقات، الرسم والحفظ؛ مصدر المدفوع هو السندات المصنفة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
// OZAN V1.9.3 — assets/js/bookings.js
// عمليات الحجز ومشاركة معلوماته
// تنسيق الساعات مع التمييز بين الصباح والمساء، وتوحيد البيانات بين الحجز والفاتورة والمشاركة.
// BookingRepository is the access boundary. Legacy state remains a compatibility cache during R15.
function bookingRepository(){return window.MyfntRepositories?.bookings||null;}
function allBookings(){return bookingRepository()?.all?.()||[];}
function bookingById(id){return bookingRepository()?.get?.(id)||allBookings().find(b=>String(b?.id)===String(id))||null;}
function filterBookings(predicate){return bookingRepository()?.filter?.(predicate)||allBookings().filter(predicate);}
function paymentRepository(){return window.MyfntRepositories?.payments||null;}
function packageRepository(){return window.MyfntRepositories?.packages||null;}
function allPackages(){return packageRepository()?.all?.()||[];}
function packageById(id){return packageRepository()?.get?.(id)||allPackages().find(p=>String(p?.id)===String(id))||null;}
function settingsRepository(){return window.MyfntRepositories?.settings||null;}
function specialRepository(){return window.MyfntRepositories?.specialDays||null;}
function allSpecialDays(){return specialRepository()?.all?.()||[];}
function appSettings(){return settingsRepository()?.all?.()||{};}
function allPayments(){return paymentRepository()?.all?.()||[];}
function bookingPlanAllows(name){const p=window.MyfntPlans;if(!p?.current?.())return true;return p.allowed(name);}
function paymentsForBooking(id,{activeOnly=false}={}){const repo=paymentRepository();if(activeOnly&&repo?.activeByBooking)return repo.activeByBooking(id);if(repo?.byBooking)return repo.byBooking(id);return allPayments().filter(r=>String(r?.bookingId)===String(id)&&(activeOnly?r?.status!=='voided':true));}

function formatBookingClock(value){if(!/^\d{2}:\d{2}$/.test(value||''))return '—';const [h,m]=value.split(':').map(Number);return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'صباحًا':'مساءً'}`;}
function bookingTimeLabel(b){return b?.hasTime?`من ${formatBookingClock(b.timeFrom)} إلى ${formatBookingClock(b.timeTo)}`:'غير محدد';}
function setBookingTimeVisible(visible){const panel=$("#bookingTimePanel"),btn=$("#dateTimeToggle");if(!panel)return;panel.hidden=!visible;btn?.setAttribute('aria-expanded',String(visible));updateBookingTimeSummary();}
function updateBookingTimeSummary(){const from=$("#bookingTimeFrom")?.value||'09:00',to=$("#bookingTimeTo")?.value||'21:00';const label=$("#bookingTimeSummary");if(label)label.textContent=`الوقت المحدد: من ${formatBookingClock(from)} إلى ${formatBookingClock(to)}`;}
function bookingShareText(b){ const company=appSettings().company.name||"مايفنت"; const remain=remainingFor(b); return en(`${company}\n${b.status==="pending"?(b.depositPending?"تم تسجيل حجزك المؤقت بانتظار استكمال العربون":"تم تسجيل حجزك المؤقت"):"تم تسجيل حجزك بنجاح"}\nالعميل: ${b.name}\nالمناسبة: ${b.type||"—"}\nالتاريخ: ${formatDateLabel(b.date)}\n${b.hasTime?`الوقت: ${bookingTimeLabel(b)}\n`:''}${Number(b.amount)>0?`المتبقي: ${numberText(remain)} ${currencyLabel(b)}\n`:""}معرف الحجز: #${bookingNumberFor(b)}`); }
function markBookingMessageOpened(b,channel){
 if(!b)return;
 const at=Date.now();
 bookingRepository()?.mutate?.(b.id,item=>{item.manualMessageAttempts=Array.isArray(item.manualMessageAttempts)?item.manualMessageAttempts:[];item.manualMessageAttempts.push({channel,at,state:"opened"});item.updatedAt=at;},{persist:false,sync:false});
 const current=bookingById(b.id)||b,attempts=Array.isArray(current.manualMessageAttempts)?current.manualMessageAttempts:[];
 window.MyfntLocal?.setUiMeta?.(`booking-message:${b.id}`,{attempts:structuredClone(attempts),lastChannel:channel,lastOpenedAt:at}).catch?.(e=>console.warn('[message ui meta]',e));
 recordBookingHistory(b.id,"message-opened",`تم فتح تطبيق ${channel==="sms"?"الرسائل النصية":"واتساب"} للتأكيد اليدوي`);
 if(state.activeBookingId===b.id&&state.windowStack.includes("previewWindow"))openPreview(current);
}
function openSmsForBooking(b){ if(!b?.phone)return; const phone=normalizePhone(b.phone);markBookingMessageOpened(b,"sms");location.href=`sms:${phone}?body=${encodeURIComponent(bookingShareText(b))}`; }
function openWhatsappForBooking(b){ if(!b?.phone)return; const phone=normalizePhone(b.phone);markBookingMessageOpened(b,"whatsapp");window.open(`https://api.whatsapp.com/send?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(bookingShareText(b))}`,"_blank","noopener"); }
function downloadSuccessNotice(b){
  if(!bookingPlanAllows('booking_receipt_download'))return showToast('تنزيل سند الحجز غير متاح في خطتك الحالية','warning');
  const c=document.createElement("canvas"); c.width=1080;c.height=1080;const x=c.getContext("2d");const g=x.createLinearGradient(0,0,1080,1080);g.addColorStop(0,"#fff7fa");g.addColorStop(1,"#ffffff");x.fillStyle=g;x.fillRect(0,0,1080,1080);x.fillStyle="#C4014D";x.fillRect(0,0,1080,20);x.textAlign="right";x.direction="rtl";x.fillStyle="#32091f";x.font="700 58px Arial";x.fillText(b.status==="pending"?"تم تسجيل حجز مؤقت":"تم تأكيد الحجز",970,145);x.font="700 68px Arial";x.fillText(b.name,970,260);x.font="42px Arial";x.fillStyle="#85536c";x.fillText(b.type||"مناسبة",970,345);x.fillText(formatDateLabel(b.date),970,430);x.fillText(formatHijriDate(b.date),970,505);if(Number(b.amount)>0)x.fillText(`${numberText(remainingFor(b))} ${currencyLabel(b)} متبقي`,970,590);x.fillStyle="#1f9d54";x.font="700 46px Arial";x.fillText("تم الحفظ بنجاح",970,735);x.fillStyle="#C4014D";x.font="700 31px Arial";x.fillText(en(`معرف الحجز: #${bookingNumberFor(b)}`),970,920);c.toBlob(blob=>window.MyfntNative.saveImage(blob,window.MyfntNative.filename(b.name||'عميل',b.bookingNo||b.id,'إشعار_حجز','jpg')).catch(error=>showToast(String(error.message||error),'warning')),"image/jpeg",.94);
}
function openSuccessWindow(b){
  if(!b)return; state.lastCreatedBookingId=b.id; $("#successTitle").textContent=`${b.status==="pending"?"تم اعتماد حجز مؤقت":"تم حفظ الحجز بنجاح"} — ${b.name}`; $("#successWindowHeading").textContent=b.status==="pending"?"تم إنشاء حجز مؤقت":"تمت إضافة الحجز"; $("#successText").textContent=`${formatDateLabel(b.date)} · ${b.type||"مناسبة"}${b.depositPending?` · متبقي لاستكمال العربون: ${numberText(Math.max(0,Number(b.depositRequired||0)-Number(b.paid||0)))} ${currencyLabel(b)}`:""}`; const note=$("#successOfflineNote");if(note)note.hidden=!b.offlineQueued; const has=Boolean(normalizePhone(b.phone)); $("#successSmsBtn").disabled=!has; $("#successWhatsappBtn").disabled=!has; $("#successSmsBtn").title=$("#successWhatsappBtn").title=has?"":"أضف رقم هاتف العميل لتفعيل الإرسال"; openWindow("successWindow");window.MyfntCatalogEditorRuntime?.success?.(b);
}
function normalizeBookingCustomerName(value){return String(value||'').normalize('NFC').replace(/\s+/gu,' ').trim();}
// Compare domain values only. Render state, timestamps and sync flags do not create edits.
const BOOKING_CONTRACT_KEYS=Object.freeze(['customerId','name','phone','address','identityType','identityNumber',
 'date','hasTime','timeFrom','timeTo','type','packageId','currency','status','amount','paid','notes',
 'annualRepeat','temporaryHours','temporaryExpiresAt','depositPending','depositRequired','depositPackageId','adjustments']);
function bookingContractFingerprint(booking){
 if(!booking)return '';
 const hasTime=Boolean(booking.hasTime),pending=booking.status==='pending',needsDeposit=Boolean(booking.depositPending);
 const values=BOOKING_CONTRACT_KEYS.map(key=>{
  const value=booking[key];
  if(key==='adjustments')return JSON.stringify(Array.isArray(value)?value:[]);
  if(key==='name')return normalizeBookingCustomerName(value);
  if(key==='phone')return String(value||'').replace(/\D/g,'');
  if(key==='identityType')return value==='passport'?'passport':'card';
  if(['identityNumber','notes','address'].includes(key))return String(value||'').trim();
  if((key==='timeFrom'||key==='timeTo')&&!hasTime)return '';
  if(['temporaryHours','temporaryExpiresAt'].includes(key)&&(!pending||needsDeposit))return 0;
  if(['depositRequired','depositPackageId'].includes(key)&&!needsDeposit)return key==='depositRequired'?0:'';
  if(['amount','paid','temporaryHours','temporaryExpiresAt','depositRequired'].includes(key))return Number(value||0);
  if(['hasTime','annualRepeat','depositPending'].includes(key))return Boolean(value);
  return value==null?'':String(value);
 });
 return JSON.stringify(values);
}
function validBookingIsoDate(value){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;
 const dt=new Date(value+'T12:00:00Z');
 return !Number.isNaN(dt.valueOf())&&dt.toISOString().slice(0,10)===value;
}
// Snapshot the actual contract at form opening so an out-of-date editor cannot overwrite it.
let ozBookingOpenedContract=null;
function bookingFormIsStale(id,current){
 return !!(ozBookingOpenedContract&&String(ozBookingOpenedContract.id)===String(id)&&
  (!current||bookingContractFingerprint(current)!==ozBookingOpenedContract.fingerprint));
}
function validateBookingDraft(booking, previous=null){
  if(booking.name.length<2) return "اسم العميل قصير جدًا";
  const nameWords=booking.name.split(' ').filter(Boolean);
  const preferredWords=Number(appSettings().bookingUi?.customerNameWords||0);
  if(preferredWords>0&&preferredWords<=4&&nameWords.length!==preferredWords)
    return `اسم العميل يجب أن يتكون من ${['','كلمة واحدة','كلمتين','ثلاث كلمات','أربع كلمات'][preferredWords]} بحسب إعدادات الحجز.`;
  if(!validBookingIsoDate(booking.date)) return "اختر تاريخًا صحيحًا (يوم وشهر وسنة)";
  if(!validPhone(booking.phone)) return "رقم الهاتف غير صحيح";
  if(!Number.isSafeInteger(booking.amount)||!Number.isSafeInteger(booking.paid)||booking.amount<0||booking.paid<0) return "أدخل مبلغًا صحيحًا غير سالب";
  if(booking.paid>booking.amount) return "المدفوع أكبر من إجمالي قيمة الحجز؛ راجع المدفوع والإجمالي";
  const pkg=packageById(booking.packageId);
  if(pkg && !pkg.allowDoubleBooking){
    const duplicate=filterBookings(b=>b.id!==booking.id&&b.date===booking.date&&b.packageId===booking.packageId&&!["cancelled","archived"].includes(b.status));
    if(duplicate.length)return `الباقة «${pkg.name}» لا تسمح بالحجز مرتين في نفس التاريخ`;
  }
  if(booking.hasTime && booking.timeTo<=booking.timeFrom)return "يجب أن يكون وقت النهاية بعد وقت البداية";
  return "";
}
function updateCompanySeasonHijri(){
  for(const [id,out] of [['companySeasonStart','companySeasonStartHijri'],['companySeasonEnd','companySeasonEndHijri']]){
    const input=document.getElementById(id),label=document.getElementById(out);if(!input||!label)continue;
    const value=input.value;
    label.textContent=/^\d{4}-\d{2}-\d{2}$/.test(value)?formatHijriDate(value):'اختر التاريخ لعرض المقابل الهجري';
  }
}
let companyLogoRenderSerial=0;
async function refreshCompanyLogoDisplays(){
 const serial=++companyLogoRenderSerial,sc=window.OzanScope?.read?.();
 const scopeKey=s=>[s?.companyId,s?.userId,s?.sessionId].join('|');
 const targets=[['#companyLogoPreview','',true],['#invoiceContent .invoice-heading .invoice-logo','invoice-logo',false],['[data-mf-preview-logo]','mf-movement-brand-logo',false]]
  .flatMap(([sel,cls,container])=>Array.from(document.querySelectorAll(sel)).map(node=>({node,cls,container,sel})));
 if(!targets.length)return;
 try{
  const url=await window.MyfntMedia?.companyLogoUrl?.(appSettings().company);
  if(serial!==companyLogoRenderSerial||scopeKey(sc)!==scopeKey(window.OzanScope?.read?.()))return;
  for(const {node,cls,container,sel} of targets){if(!node.isConnected)continue;
   if(!url){if(container){node.innerHTML='<i class="fa-solid fa-building"></i>';}continue;}
   const img=new Image();img.alt='شعار الشركة';img.decoding='async';img.src=url;if(cls)img.className=cls;
   if(sel==='[data-mf-preview-logo]')img.setAttribute('data-mf-preview-logo','');
   if(container)node.replaceChildren(img);else node.replaceWith(img);
  }
 }catch(error){console.warn('[company logo preview]',error?.name||'media');}
}
document.addEventListener('myfnt:media-changed',event=>{if(event?.detail?.name==='company-logo')refreshCompanyLogoDisplays();});
document.addEventListener('myfnt:cloud-logo-ready',refreshCompanyLogoDisplays);
function fillCompanyForm(){queueMicrotask(()=>window.OzanAdvanced?.fillPreferences?.()); const c=appSettings().company; const session=window.OzanScope?.read?.(); const company=window.OzanAuth?.data?.companies?.find?.(x=>x.id===session?.companyId); const type=window.OzanAuthData?.businessTypes?.find?.(x=>x.id===company?.type); $("#companyName").value=c.name||"";$("#companyPhone1").value=window.MyfntPhone?.display?.(c.phone)||c.phone||"";$("#companyPhone2").value=window.MyfntPhone?.display?.(c.phone2)||c.phone2||"";$("#companyDescription").value=c.description||type?.description||"";$("#companyAddresses").value=c.addresses||"الجمهورية اليمنية صنعاء";$("#companyTerms").value=c.terms||"";$("#companyReceiptNotes").value=c.receiptNotes||""; refreshCompanyLogoDisplays();
 const season=appSettings().season||{};
 const enabled=$('#companySeasonEnabled'),name=$('#companySeasonName'),start=$('#companySeasonStart'),end=$('#companySeasonEnd');
 if(enabled)enabled.checked=season.enabled!==false;
 if(name)name.value=season.name||'موسم';
 const year=new Date().getFullYear();
 if(start)start.value=season.start||`${year}-03-10`;
 if(end)end.value=season.end||`${year}-09-30`;
 updateCompanySeasonHijri();
}
function renderSyncWindow(){
  const surface=document.getElementById('syncWindow');if(!surface||surface.hidden||!surface.closest('dialog')?.open||window.OzanPermissions?.owner?.()!==true)return;
  const l=$("#lastSyncLabel"),t=Number(state.syncAudit.lastAt||0);if(l)l.textContent=t?new Date(t).toLocaleString("ar-YE-u-nu-latn"):"لم تتم مزامنة خادم بعد";
  const transport=window.MyfntSync?.status?.()||{enabled:false,mode:'none'},a=$("#mockApiStatus");
  const auto=window.MyfntAutoSync?.status?.()||{};
  const verified=Boolean(window.OzanScope?.read?.()?.serverVerified);
  if(a)a.textContent=transport.enabled&&verified?'موثَّق · جاهز للإرسال':verified?'الجلسة موثّقة · الموصل غير متاح':'بحاجة لتسجيل الدخول والتحقق';
  const panel=$("#syncAuditPanel");if(panel){
    panel.replaceChildren();
    const summary=document.createElement('div');summary.className='mf-rc17-summary';
    for(const [icon,label,value] of [['fa-database','الحفظ المحلي','IndexedDB'],['fa-cloud','الربط الخادمي',verified?'جلسة موثقة':'غير موثق'],['fa-arrows-rotate','التشغيل التلقائي',auto.busy?'جارٍ التنفيذ':'يعمل عند الاتصال']]){
      const item=document.createElement('div');const i=document.createElement('i');i.className='fa-solid '+icon;
      const strong=document.createElement('strong');strong.textContent=label;const span=document.createElement('span');span.textContent=value;
      item.append(i,strong,span);summary.appendChild(item);
    }
    const note=document.createElement('p');note.className='mf-rc17-message';note.textContent=auto.lastError?.code?`آخر عائق: ${window.MyfntSyncFailure?.describe?.(auto.lastError)?.title||auto.lastError.code} — السجلات محفوظة محليًا.`:'لا تُعد أي عملية متزامنة حتى يؤكد Laravel رقم الإصدار والمعرّف.';
    panel.append(summary,note);
  }
  window.MyfntOffline?.display?.().catch?.(e=>console.warn('[sync window]',e));
}



// عرض الحجوزات والبحث والتصفية
function sortBookings(list, direction="asc") {
  return [...list].sort((a,b)=>{
    const dateCompare=String(a.date||"").localeCompare(String(b.date||""));
    if(direction==="desc") return -dateCompare || (b.createdAt||0)-(a.createdAt||0);
    return dateCompare || (a.createdAt||0)-(b.createdAt||0);
  });
}
function monthKeyFromDate(date){ return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}`; }
function monthKeyFromIso(value){ return String(value||"").slice(0,7); }
let bookingMonthCache={key:'',companyKey:'',revision:-1,rows:[],byDate:new Map(),byId:new Map(),loadingKey:'',token:0};
// Fix67/5: share a pending month query for identical company/month/revision.
let pendingMonthRequest=null;
// RC153-A: failure is not a successful empty result. Backoff applies only to
// implicit reads; explicit refresh/navigation can retry immediately.
let monthReadFailure={key:'',retryAt:0},monthReadScheduled=false;
function bookingReadOwner(){const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId||'',s?.userId||'',s?.sessionId||'']);}
function monthCacheRevision(key=monthKeyFromDate(state.viewDate)){return window.MyfntBookingCacheRevisions?.month(key)??Number(window.__myfntBookingsRevision||0);}
function calendarCacheRevision(key=calendarRangeKey()){const [from,to]=key.split(':');return window.MyfntBookingCacheRevisions?.markers(from,to)??Number(window.__myfntBookingsRevision||0);}
function monthReadKey(key,revision){return JSON.stringify([bookingReadOwner(),key,revision]);}
function monthCacheIsCurrent(){return bookingMonthCache.key===monthKeyFromDate(state.viewDate)&&bookingMonthCache.companyKey===bookingReadOwner()&&bookingMonthCache.revision===monthCacheRevision();}
function scheduleMonthRead(key,revision){
  const requestKey=monthReadKey(key,revision);
  if(!window.OzanScope?.read?.()?.companyId||!window.MyfntQuery?.bookingsMonthView||monthReadScheduled||pendingMonthRequest?.key===requestKey)return;
  if(monthReadFailure.key===requestKey&&Date.now()<monthReadFailure.retryAt)return;
  monthReadScheduled=true;queueMicrotask(()=>{monthReadScheduled=false;const latest=monthReadKey(monthKeyFromDate(state.viewDate),monthCacheRevision());if(monthReadFailure.key===latest&&Date.now()<monthReadFailure.retryAt)return;if(window.OzanScope?.read?.()?.companyId&&!monthCacheIsCurrent())void refreshViewMonthFromIndexedDB();});
}
// RC7: lightweight performance telemetry; store only durations and counts, not customer data.
const monthPerformanceHistory=[];
function recordMonthPerformance(entry){
  monthPerformanceHistory.push(Object.freeze(entry));
  if(monthPerformanceHistory.length>30)monthPerformanceHistory.shift();
}
window.MyfntCalendarPerformance=Object.freeze({
  snapshot:()=>monthPerformanceHistory.map(x=>({...x})),
  clear:()=>{monthPerformanceHistory.length=0;}
});
function buildMonthIndexes(rows){const byDate=new Map(),byId=new Map();for(const b of rows||[]){byId.set(String(b.id),b);const key=String(b.date||'');if(!byDate.has(key))byDate.set(key,[]);byDate.get(key).push(b);}return {byDate,byId};}
// RC13: a fallback can be requested dozens of times while rendering 42 cells.
// Cache by month, company and booking revision, never across a mutation.
let fallbackMonthCache={key:'',revision:-1,company:'',rows:[]};
/* RC51: pure, ephemeral examples for visitor calendar only.
 * Never write these rows to booking/payment stores, sync, export or quota.
 */
function visitorSampleBookingsForMonth(key){
  if(!window.MyfntVisitorTrial?.isActive?.())return [];
  const current=isoDate(new Date()),month=monthKeyFromIso(current);
  const [yr,mo]=month.split('-').map(Number),today=Number(current.slice(8)),last=new Date(yr,mo,0).getDate();
  const pad=n=>String(n).padStart(2,'0');
  const previousDay=today>1?today-1:1;
  const futureDays=[];
  for(let n=today+1;n<=last&&futureDays.length<4;n++){
    // Spread out dates while keeping all five visible in the current month.
    if(n===today+1||n===today+4||n===today+9||n===today+16)futureDays.push(n);
  }
  for(let n=today+1;n<=last&&futureDays.length<4;n++)if(!futureDays.includes(n))futureDays.push(n);
  // At month edges, use today rather than creating fake dates in another month.
  const days=[previousDay,...futureDays.slice(0,4)];
  for(let n=last;n>=1&&days.length<5;n--)if(!days.includes(n))days.push(n);
  const templates=[
   ['أحمد القيسي','كراسي وطاولات',450000,'confirmed','fa-utensils'],
   ['عبدالله العريقي','مجلس نساء',320000,'confirmed','fa-users'],
   ['محمد الحرازي','مقيل',180000,'pending','fa-mug-hot'],
   ['يوسف الصبري','مقيل وسمرة',280000,'confirmed','fa-moon'],
   ['خالد الحميري','حفل تخرج',240000,'pending','fa-graduation-cap']
  ];
  return days.slice(0,5).map((day,i)=>{
    const [name,type,amount,status,icon]=templates[i],date=`${month}-${pad(day)}`;
    return {id:`myfnt-visitor-sample-${month}-${i+1}`,bookingNo:String(9001+i),number:String(9001+i),
      name,type,date,amount,paid:0,status,packageId:'',currency:'YER',
      createdAt:Date.now()-86400000,updatedAt:Date.now()-86400000,
      notes:'حجز عرض تجريبي افتراضي — لا يمثل حجزًا حقيقيًا أو بيانات عميل حقيقي.',
      createdBy:'أمثلة مايفنت',isVisitorSample:true,sampleIcon:icon,
      hasTime:i===0&&day===today,timeFrom:'08:00',timeTo:'10:00'};
  }).filter(b=>monthKeyFromIso(b.date)===key);
}
function withVisitorSamples(rows,key){
  const extras=visitorSampleBookingsForMonth(key);
  if(!extras.length)return rows;
  const ids=new Set(rows.map(b=>String(b.id)));
  return rows.concat(extras.filter(b=>!ids.has(String(b.id)))).sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.createdAt||0)-Number(b.createdAt||0));
}
function fallbackBookingsForMonth(key){
  const revision=monthCacheRevision(key),company=bookingReadOwner();
  if(fallbackMonthCache.key===key&&fallbackMonthCache.revision===revision&&fallbackMonthCache.company===company)return fallbackMonthCache.rows;
  const rows=allBookings().filter(b=>b&&!["cancelled","archived"].includes(b.status)&&monthKeyFromIso(b.date)===key)
    .sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.createdAt||0)-Number(b.createdAt||0));
  const displayed=withVisitorSamples(rows,key);
  fallbackMonthCache={key,revision,company,rows:displayed};return displayed;
}
const bookingMonthHistory=new Map();
// Offline-first: bounded, revision-keyed local snapshots. Never use network freshness.
const LOCAL_MONTH_HISTORY_LIMIT=24, LOCAL_MONTH_HISTORY_ROWS=12000;
function rememberLocalCalendarSnapshot(history,owner,revision,key,value,rowsOf){
  const cacheKey=`${owner}|${revision}|${key}`,prefix=`${owner}|`,suffix=`|${key}`;
  // Discard other owners and obsolete revisions of this same scope.
  for(const k of history.keys())if(!k.startsWith(prefix)||k.endsWith(suffix))history.delete(k);
  history.set(cacheKey,value);
  let count=0;for(const item of history.values())count+=rowsOf(item).length;
  while(history.size>LOCAL_MONTH_HISTORY_LIMIT||count>LOCAL_MONTH_HISTORY_ROWS){const oldest=history.keys().next().value;count-=rowsOf(history.get(oldest)).length;history.delete(oldest);}
}
let localCalendarMetricsOwner='',localCalendarMetrics=[];
function recordLocalCalendarCache(kind,result,key){
  const owner=bookingReadOwner();if(owner!==localCalendarMetricsOwner){localCalendarMetricsOwner=owner;localCalendarMetrics=[];}
  localCalendarMetrics.push({kind,result,key});if(localCalendarMetrics.length>100)localCalendarMetrics.shift();
}
window.MyfntLocalCalendarCacheDiagnostics=Object.freeze({snapshot:()=>localCalendarMetricsOwner===bookingReadOwner()?localCalendarMetrics.map(x=>({...x})):[]});
let pendingMonthAbort=null;
function rememberBookingMonth(cache){
  rememberLocalCalendarSnapshot(bookingMonthHistory,cache.companyKey,cache.revision,cache.key,cache,x=>x.rows);
}
function refreshViewMonthFromIndexedDB({force=false,snapshotMonth=null}={}){
  const key=monthKeyFromDate(state.viewDate),revision=monthCacheRevision(),query=window.MyfntQuery;
  // Guest has no company scope: do not query company-indexed IndexedDB before onboarding.
  if(!window.OzanScope?.read?.()?.companyId)return Promise.resolve(fallbackBookingsForMonth(key));
  if(!query?.bookingsMonthView)return Promise.resolve(fallbackBookingsForMonth(key));
  if(!force&&monthCacheIsCurrent()){recordLocalCalendarCache("month","active-hit",key);return Promise.resolve(bookingMonthCache.rows);}
  const companyKey=bookingReadOwner();
  const historyKey=`${companyKey}|${revision}|${key}`;
  if(!force&&bookingMonthHistory.has(historyKey)){
    recordLocalCalendarCache("month","history-hit",key);
    const cached=bookingMonthHistory.get(historyKey);bookingMonthHistory.delete(historyKey);bookingMonthHistory.set(historyKey,cached);
    bookingMonthCache={...cached,token:bookingMonthCache.token,loadingKey:''};
    window.__myfntMonthBookings=cached.rows;
    try{if(!calendarCacheIsCurrent())paintCalendarMarkers();renderBookings();}catch(error){console.warn('[month cache paint]',error);}
    return Promise.resolve(cached.rows);
  }
  const requestKey=monthReadKey(key,revision);
  if(pendingMonthRequest?.key===requestKey)return pendingMonthRequest.promise;
  const fromSnapshot=snapshotMonth?.key===key&&snapshotMonth.owner===companyKey&&snapshotMonth.revision===revision&&Array.isArray(snapshotMonth.rows);
  recordLocalCalendarCache("month",fromSnapshot?"hydration-snapshot":force?"forced-read":"miss-read",key);
  const startedAt=performance.now();
  if(pendingMonthRequest?.key!==requestKey&&pendingMonthAbort){try{pendingMonthAbort.abort();}catch{}pendingMonthAbort=null;}
  const monthController=typeof AbortController==='function'?new AbortController():null;pendingMonthAbort=monthController;
  const [year,month]=key.split('-').map(Number),token=++bookingMonthCache.token;
  bookingMonthCache.loadingKey=`${key}:${revision}`;
  const request=(fromSnapshot?Promise.resolve(snapshotMonth.rows):query.bookingsMonthView(year,month,{signal:monthController?.signal})).then(rows=>{
    // A result may arrive after swipe/navigation, company switch, or a booking mutation.
    // Do not let it overwrite the currently visible month or render stale financial data.
    const stillCurrent=token===bookingMonthCache.token
      &&monthKeyFromDate(state.viewDate)===key
      &&bookingReadOwner()===companyKey
      &&monthCacheRevision()===revision;
    if(!stillCurrent){
      recordMonthPerformance({month:key,status:'stale',durationMs:Math.round((performance.now()-startedAt)*10)/10,rowCount:rows.length});
      if(token===bookingMonthCache.token && bookingMonthCache.loadingKey===`${key}:${revision}`)bookingMonthCache.loadingKey='';
      return rows;
    }
    monthReadFailure={key:'',retryAt:0};
    const displayRows=withVisitorSamples(rows.sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.createdAt||0)-Number(b.createdAt||0)),key);
    const indexes=buildMonthIndexes(displayRows);bookingMonthCache={key,companyKey,revision,rows:displayRows,byDate:indexes.byDate,byId:indexes.byId,loadingKey:'',token};rememberBookingMonth(bookingMonthCache);
    calendarFallback.key='';
    window.__myfntMonthBookings=rows;
    const renderStartedAt=performance.now();
    // A valid independent marker snapshot is already authoritative.
    if(!calendarCacheIsCurrent())try{paintCalendarMarkers();}catch(error){console.warn('[calendar render]',error);}
    try{renderBookings();}catch(error){console.warn('[booking cards render]',error);}
    recordMonthPerformance({month:key,status:'applied',queryMs:Math.round((renderStartedAt-startedAt)*10)/10,renderMs:Math.round((performance.now()-renderStartedAt)*10)/10,rowCount:rows.length});
    try{syncAvailableDatesMonth?.(state.viewDate,{force:document.querySelector('#availableDatesWindow')?.classList.contains('is-open')});}catch{}
    return rows;
  }).catch(error=>{
    if(error?.name==='AbortError')return [];
    console.warn('[month query]',error);
    if(bookingReadOwner()!==companyKey)return [];
    const fallback=fallbackBookingsForMonth(key);
    if(token===bookingMonthCache.token&&monthKeyFromDate(state.viewDate)===key&&bookingReadOwner()===companyKey&&monthCacheRevision()===revision){
      monthReadFailure={key:requestKey,retryAt:Date.now()+1500};bookingMonthCache.loadingKey='';
      // Retain any previously verified snapshot; never publish a fallback as a new verified snapshot.
      try{if(!calendarCacheIsCurrent())paintCalendarMarkers();renderBookings();}catch(paintError){console.warn('[month fallback paint]',paintError);}
    }
    recordMonthPerformance({month:key,status:'error',durationMs:Math.round((performance.now()-startedAt)*10)/10,rowCount:fallback.length});
    return fallback;
  });
  pendingMonthRequest={key:requestKey,promise:request,token};
  void request.finally(()=>{if(pendingMonthRequest?.promise===request)pendingMonthRequest=null;if(pendingMonthAbort===monthController)pendingMonthAbort=null;}).catch(()=>{});
  return request;
}
function bookingsForViewMonth(){
  const key=monthKeyFromDate(state.viewDate),revision=monthCacheRevision();
  if(monthCacheIsCurrent())return bookingMonthCache.rows;
  const cached=bookingMonthHistory.get(`${bookingReadOwner()}|${revision}|${key}`);
  if(cached){scheduleMonthRead(key,revision);return cached.rows;}
  const fallback=fallbackBookingsForMonth(key);
  scheduleMonthRead(key,revision);
  return fallback;
}
window.MyfntMonthData=Object.freeze({
  current:()=>bookingsForViewMonth(),
  isAuthoritative:()=>monthCacheIsCurrent(),
  refresh:opts=>refreshViewMonthFromIndexedDB(opts),
  forDate:value=>{if(monthCacheIsCurrent())return bookingMonthCache.byDate.get(String(value||''))||[];return bookingsForViewMonth().filter(b=>b.date===value&&!["cancelled","archived"].includes(b.status));},
  byId:id=>{if(monthCacheIsCurrent())return bookingMonthCache.byId.get(String(id))||null;return null;}
});

// Calendar markers are loaded independently from detailed month cards.
// Only the visible 42-day grid is queried; adjacent-month cells are included.
const calendarRangeCache={key:'',companyKey:'',revision:-1,rows:[],loadingKey:'',token:0,promise:null,delta:null};
const calendarRangeHistory=new Map();
let calendarRangeAbort=null,calendarReadScheduled=false;
let calendarReadFailure={key:'',retryAt:0};
let calendarFallback={key:'',rows:[]};
function paintCalendarMarkers(){const core=window.OzanCalendar;if(core?.renderMarkers)core.renderMarkers();else renderCalendar();}
function calendarCacheIsCurrent(){return calendarRangeCache.key===calendarRangeKey()&&calendarRangeCache.companyKey===bookingReadOwner()&&calendarRangeCache.revision===calendarCacheRevision();}
function calendarReadKey(key,revision){return JSON.stringify([bookingReadOwner(),key,revision]);}
function scheduleCalendarRead(key,revision){
  const requestKey=calendarReadKey(key,revision);
  if(!window.OzanScope?.read?.()?.companyId||!window.MyfntQuery?.bookingsCalendarRange||calendarReadScheduled||calendarRangeCache.loadingKey===requestKey)return;
  if(calendarReadFailure.key===requestKey&&Date.now()<calendarReadFailure.retryAt)return;
  calendarReadScheduled=true;queueMicrotask(()=>{calendarReadScheduled=false;const latest=calendarReadKey(calendarRangeKey(),calendarCacheRevision());if(calendarReadFailure.key===latest&&Date.now()<calendarReadFailure.retryAt)return;if(window.OzanScope?.read?.()?.companyId&&!calendarCacheIsCurrent())void refreshCalendarRange();});
}
function fallbackCalendarRows(range,key,revision){
  const currentMonth=monthKeyFromDate(state.viewDate),verified=monthCacheIsCurrent();
  const cacheKey=JSON.stringify([bookingReadOwner(),key,revision,verified,Boolean(window.MyfntVisitorTrial?.isActive?.())]);
  if(calendarFallback.key===cacheKey)return calendarFallback.rows;
  const rows=allBookings().filter(b=>b&&b.date>=range.from&&b.date<=range.to&&!['cancelled','archived'].includes(b.status)&&(!verified||monthKeyFromIso(b.date)!==currentMonth));
  if(verified)rows.push(...bookingMonthCache.rows);else rows.push(...visitorSampleBookingsForMonth(currentMonth));
  const unique=[...new Map(rows.map(b=>[String(b.id),b])).values()].sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.createdAt||0)-Number(b.createdAt||0));
  calendarFallback={key:cacheKey,rows:unique};return unique;
}
// RC227: release old account's read-only view resources, never persisted records.
let mfBookingResourceOwner=bookingReadOwner();
function mfReleaseBookingViewResources(){
 const owner=bookingReadOwner();if(owner===mfBookingResourceOwner)return;
 mfBookingResourceOwner=owner;
 const monthAbort=pendingMonthAbort,gridAbort=calendarRangeAbort;
 pendingMonthAbort=null;pendingMonthRequest=null;calendarRangeAbort=null;
 bookingMonthCache={key:'',companyKey:'',revision:-1,rows:[],byDate:new Map(),byId:new Map(),loadingKey:'',token:bookingMonthCache.token+1};
 Object.assign(calendarRangeCache,{key:'',companyKey:'',revision:-1,rows:[],loadingKey:'',token:calendarRangeCache.token+1,promise:null,delta:null});
 bookingMonthHistory.clear();calendarRangeHistory.clear();fallbackMonthCache={key:'',revision:-1,company:'',rows:[]};calendarFallback={key:'',rows:[]};
 monthReadFailure={key:'',retryAt:0};calendarReadFailure={key:'',retryAt:0};
 window.__myfntMonthBookings=[];localCalendarMetrics=[];localCalendarMetricsOwner=owner;monthPerformanceHistory.length=0;
 try{monthAbort?.abort();}catch{}try{gridAbort?.abort();}catch{}
 cancelBookingSearch();const results=document.getElementById('searchResults');if(results)results.replaceChildren();
}
// Listen on the same scope lifecycle events as the workspace, after script initialization.
for(const event of ['ozan:scope-changed','ozan:auth-changed'])document.addEventListener(event,()=>mfReleaseBookingViewResources());
function calendarRangeCacheKey(companyKey,revision,key){return `${companyKey}|${revision}|${key}`;}
function rememberCalendarRange(companyKey,revision,key,rows){
  rememberLocalCalendarSnapshot(calendarRangeHistory,companyKey,revision,key,rows,x=>x);
}
function calendarVisibleRange(viewDate=state.viewDate){
  const view=viewDate instanceof Date?viewDate:new Date(viewDate);
  const first=new Date(view.getFullYear(),view.getMonth(),1);
  const saturdayOffset=(first.getDay()+1)%7;
  const start=new Date(first.getFullYear(),first.getMonth(),1-saturdayOffset);
  const end=new Date(start.getFullYear(),start.getMonth(),start.getDate()+41);
  const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return {from:iso(start),to:iso(end)};
}
function calendarRangeKey(){const r=calendarVisibleRange();return `${r.from}:${r.to}`;}
function refreshCalendarRange({force=false}={}){
  const query=window.MyfntQuery,range=calendarVisibleRange(),key=`${range.from}:${range.to}`;
  const companyKey=bookingReadOwner(),revision=calendarCacheRevision();
  if(!window.OzanScope?.read?.()?.companyId||!query?.bookingsCalendarRange)return Promise.resolve(fallbackCalendarRows(range,key,revision));
  if(!force&&calendarRangeCache.key===key&&calendarRangeCache.companyKey===companyKey&&calendarRangeCache.revision===revision){recordLocalCalendarCache("grid","active-hit",key);return Promise.resolve(calendarRangeCache.rows);}
  const historyKey=calendarRangeCacheKey(companyKey,revision,key);
  if(!force&&calendarRangeHistory.has(historyKey)){
    recordLocalCalendarCache("grid","history-hit",key);
    const cached=calendarRangeHistory.get(historyKey);calendarRangeHistory.delete(historyKey);calendarRangeHistory.set(historyKey,cached);
    calendarRangeCache.key=key;calendarRangeCache.companyKey=companyKey;calendarRangeCache.revision=revision;calendarRangeCache.rows=cached;calendarRangeCache.delta=null;
    try{paintCalendarMarkers();}catch{}return Promise.resolve(cached);
  }
  const requestKey=calendarReadKey(key,revision);
  if(calendarRangeCache.loadingKey===requestKey)return calendarRangeCache.promise||Promise.resolve(calendarRangeCache.rows);
  if(calendarRangeCache.loadingKey!==requestKey&&calendarRangeAbort){try{calendarRangeAbort.abort();}catch{}calendarRangeAbort=null;}
  const rangeController=typeof AbortController==='function'?new AbortController():null;calendarRangeAbort=rangeController;
  const token=++calendarRangeCache.token;calendarRangeCache.loadingKey=requestKey;
  // A verified same-range snapshot can be repaired with indexed day reads.
  // Never merge a fallback or a snapshot from another company/revision epoch.
  const previousRows=calendarRangeCache.rows;
  const dirty=!force&&calendarRangeCache.key===key&&calendarRangeCache.companyKey===companyKey
    ?window.MyfntBookingCacheRevisions?.markerChanges?.(range.from,range.to,calendarRangeCache.revision):null;
  const partial=Array.isArray(dirty)&&dirty.length>0&&dirty.length<=3;
  recordLocalCalendarCache("grid",force?"forced-read":partial?"day-read":"miss-read",key);
  let dayRows=null;
  const read=partial?Promise.all(dirty.map(day=>query.bookingsCalendarRange({from:day,to:day,signal:rangeController?.signal}))).then(parts=>{
    const days=new Set(dirty),next=previousRows.filter(row=>!days.has(row.date));dayRows=[];
    for(let i=0;i<parts.length;i++){if(!Array.isArray(parts[i]))throw Error('CALENDAR_DAY_READ_INVALID');dayRows.push(...parts[i].filter(row=>row.date===dirty[i]));}
    next.push(...dayRows);
    return next.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  }):query.bookingsCalendarRange({from:range.from,to:range.to,signal:rangeController?.signal});
  const promise=read.then(rows=>{
    const stillCurrent=token===calendarRangeCache.token&&calendarRangeKey()===key
      &&bookingReadOwner()===companyKey
      &&calendarCacheRevision()===revision;
    if(stillCurrent){
      calendarReadFailure={key:'',retryAt:0};
      calendarRangeCache.key=key;calendarRangeCache.companyKey=companyKey;calendarRangeCache.revision=revision;
      calendarRangeCache.rows=rows;calendarRangeCache.delta=partial?{previousRows,dates:dirty,rows:dayRows}:null;calendarRangeCache.loadingKey='';rememberCalendarRange(companyKey,revision,key,rows);
      try{paintCalendarMarkers();}catch(error){console.warn('[calendar marker render]',error);}
    }else if(token===calendarRangeCache.token)calendarRangeCache.loadingKey='';
    return rows;
  }).catch(error=>{
    if(token===calendarRangeCache.token)calendarRangeCache.loadingKey='';
    if(error?.name!=='AbortError'){if(token===calendarRangeCache.token&&requestKey===calendarReadKey(calendarRangeKey(),calendarCacheRevision()))calendarReadFailure={key:requestKey,retryAt:Date.now()+1500};console.warn('[calendar range query]',error);}
    return requestKey===calendarReadKey(calendarRangeKey(),calendarCacheRevision())?fallbackCalendarRows(range,key,revision):[];
  }).finally(()=>{if(calendarRangeAbort===rangeController)calendarRangeAbort=null;});
  calendarRangeCache.promise=promise;return promise;
}
// RC174: warm existing revision-keyed caches from one committed local snapshot.
// No retained raw snapshot, no extra IndexedDB reads, no network, bounded work.
function seedCalendarFromHydration(snap,owner,revision,{visibleOnly=false,startIndex=0,maxMonths=LOCAL_MONTH_HISTORY_LIMIT}={}){
  const q=window.MyfntQuery,r=window.MyfntBookingCacheRevisions,range=snap?.lazy?.range,t=snap?.tables;
  const valid=()=>bookingReadOwner()===owner&&Number(window.__myfntBookingsRevision||0)===revision&&!window.MyfntTabGuard?.isStale?.();
  if(!valid()||!r||!q?.bookingsMonthViewFromSnapshot||!q?.bookingsCalendarRangeFromSnapshot||snap?.lazy?.enabled!==true||!range||!['bookings','customers','payments','booking_packages'].every(k=>Array.isArray(t?.[k]))||['bookings','customers','payments','booking_packages'].reduce((n,k)=>n+t[k].length,0)>2400)return 0;
  const first=String(range.from||''),last=String(range.to||'');if(!/^\d{4}-\d{2}-01$/.test(first)||!/^\d{4}-\d{2}-\d{2}$/.test(last))return 0;
  const [y,m]=first.split('-').map(Number);if(m<1||m>12)return 0;
  let seeded=0;
  for(let i=visibleOnly?0:Math.max(0,startIndex);i<(visibleOnly?1:Math.min(LOCAL_MONTH_HISTORY_LIMIT,startIndex+maxMonths));i++){
    if(!valid())break;
    const d=visibleOnly?state.viewDate:new Date(y,m-1+i,1),key=monthKeyFromDate(d);if(key>last.slice(0,7)||key<first.slice(0,7))break;
    const rev=r.month(key),historyKey=`${owner}|${rev}|${key}`;
    if(!visibleOnly&&!bookingMonthHistory.has(historyKey)&&!(bookingMonthCache.key===key&&bookingMonthCache.companyKey===owner&&bookingMonthCache.revision===rev)){
      const rows=q.bookingsMonthViewFromSnapshot(snap,d.getFullYear(),d.getMonth()+1);
      if(Array.isArray(rows)){
        const display=withVisitorSamples(rows.sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.createdAt||0)-Number(b.createdAt||0)),key),indexes=buildMonthIndexes(display);
        rememberBookingMonth({key,companyKey:owner,revision:rev,rows:display,byDate:indexes.byDate,byId:indexes.byId,loadingKey:'',token:0});seeded++;
      }
    }
    const grid=calendarVisibleRange(d),gkey=`${grid.from}:${grid.to}`,grev=r.markers(grid.from,grid.to);
    if(!calendarRangeHistory.has(calendarRangeCacheKey(owner,grev,gkey))&&!(calendarRangeCache.key===gkey&&calendarRangeCache.companyKey===owner&&calendarRangeCache.revision===grev)){
      const rows=q.bookingsCalendarRangeFromSnapshot(snap,grid);
      if(Array.isArray(rows)){rememberCalendarRange(owner,grev,gkey,rows);seeded++;}
    }
  }
  return seeded;
}
window.MyfntCalendarSnapshotSeed=Object.freeze({seed:seedCalendarFromHydration});
window.MyfntCalendarData=Object.freeze({
  current:()=>{
    const range=calendarVisibleRange(),key=`${range.from}:${range.to}`,companyKey=bookingReadOwner(),revision=calendarCacheRevision();
    if(calendarCacheIsCurrent())return calendarRangeCache.rows;
    const cached=calendarRangeHistory.get(calendarRangeCacheKey(companyKey,revision,key));
    if(cached){scheduleCalendarRead(key,revision);return cached;}
    scheduleCalendarRead(key,revision);
    return fallbackCalendarRows(range,key,revision);
  },
  refresh:opts=>refreshCalendarRange(opts),
  markerCacheKey:()=>calendarCacheIsCurrent()?calendarReadKey(calendarRangeKey(),calendarCacheRevision()):null,
  markerDelta:()=>calendarCacheIsCurrent()?calendarRangeCache.delta:null,
  verifiedRange(from,to){
    const range=calendarVisibleRange();
    if(!calendarCacheIsCurrent()||from<range.from||to>range.to||from>to)return null;
    return calendarRangeCache.rows.filter(b=>b.date>=from&&b.date<=to);
  }
});

function bookingsForCurrentFilter() {
  const today = isoDate(new Date());
  // RC14: both the indexed month query and the local fallback are already
  // sorted by (date, createdAt). Filtering preserves that ordering; sorting
  // thousands of rows again on every chip click was redundant.
  const monthly = bookingsForViewMonth();
  switch(state.viewFilter){
    case "today": return monthly.filter(b=>b.date===today);
    case "upcoming": return monthly.filter(b=>b.date>=today&&!["cancelled","archived"].includes(b.status));
    case "confirmed": return monthly.filter(b=>b.status==="confirmed");
    case "pending": return monthly.filter(b=>b.status==="pending");
    case "date": return monthly.filter(b=>b.date===state.selectedDate);
    default: return monthly;
  }
}
function renderFilterState(){ $$("#bookingFilters .filter-chip").forEach(b=>b.classList.toggle("is-active",state.viewFilter===b.dataset.view)); }
function markTimelineCards(list){
  const today=isoDate(new Date());
  list?.querySelectorAll?.(".booking-card").forEach(card=>{
    const booking=window.MyfntMonthData?.byId?.(card.dataset.id)||bookingById(card.dataset.id);
    if(!booking) return;
    bookingCardTemporal(card,booking,today);
  });
}
function focusTimelineAroundToday({smooth=false}={}){
  if(state.viewFilter!=="all" || monthKeyFromDate(state.viewDate)!==monthKeyFromIso(isoDate(new Date()))) return;
  const list=$("#bookingList"); if(!list) return;
  const cards=[...list.querySelectorAll(".booking-card")]; if(!cards.length) return;
  const today=isoDate(new Date());
  // The visible month's index avoids rebuilding a map of two years of bookings.
  const getBooking=card=>window.MyfntMonthData?.byId?.(card.dataset.id)||bookingRepository()?.get?.(card.dataset.id);
  // RC152-D: one lookup per visible card, preserving today > first future > last past.
  let target=null,firstFuture=null,lastPast=null;
  for(const card of cards){
    const date=getBooking(card)?.date;
    if(date===today){target=card;break;}
    if(date>today&&!firstFuture)firstFuture=card;
    if(date<today)lastPast=card;
  }
  target=target||firstFuture||lastPast;
  if(!target) return;
  requestAnimationFrame(()=>{
    // Never scroll the underlying timeline while another window is opening.
    if(state.windowStack?.length || document.body.classList.contains("has-window") || !list.isConnected)return;
    const container=document.body.classList.contains("calendar-pinned")?list:null;
    if(container && container.scrollHeight>container.clientHeight){
      const top=Math.max(0,target.offsetTop-container.offsetTop-4);
      container.scrollTo({top,behavior:smooth?"smooth":"auto"});
    }else{
      target.scrollIntoView({block:"nearest",behavior:smooth?"smooth":"auto"});
    }
  });
}
function scheduleTimelineCenter({smooth=false,temporalReady=false}={}){
  const list=$("#bookingList");
  if(!list) return;
  if(!temporalReady)markTimelineCards(list);
  if(state.timelinePositioned || state.windowStack?.length || document.body.classList.contains("has-window")) return;
  if(state.viewFilter!=="all") return;
  const today=isoDate(new Date());
  if(monthKeyFromDate(state.viewDate)!==monthKeyFromIso(today)) return;
  state.timelinePositioned=true;
  requestAnimationFrame(()=>requestAnimationFrame(()=>focusTimelineAroundToday({smooth})));
}

// Fix67/3: reconcile booking cards by their stable id instead of destroying the entire list.
// Arabic: لا تعِد بناء البطاقات غير المتغيرة؛ حافظ على التركيز والتمرير ومستمع النقر المفوّض.
function bookingCardRenderSignature(booking, packageSignatures, currencySignature) {
  const pkg=packageSignatures.get(String(booking.packageId||'')) || packageSignatures.get('name:'+String(booking.type||'')) || '';
  return JSON.stringify([booking.id,booking.bookingNo,booking.number,booking.name,booking.type,
    booking.packageId,booking.date,booking.amount,booking.currency,booking.status,
    booking.isVisitorSample,booking.sampleIcon,pkg,currencySignature]);
}
const mfBookingRenderSamples=[];
window.MyfntBookingRenderPerformance=Object.freeze({snapshot:()=>mfBookingRenderSamples.map(x=>({...x}))});
function renderBookings() {
  const started=performance.now();let reused=0,patched=0,created=0;
  const list = $("#bookingList");
  if(!list)return;
  const bookings = bookingsForCurrentFilter();
  const visible = bookings.slice(0, state.renderLimit);
  const today=isoDate(new Date());
  const packages=allPackages();
  const packageSignatures=new Map(),packageById=new Map(),packageByName=new Map();
  for(const p of packages){
    const signature=JSON.stringify([p.id,p.name,p.icon,p.color,p.status]);
    packageSignatures.set(String(p.id),signature);
    packageSignatures.set('name:'+String(p.name),signature);
    packageById.set(String(p.id),p);packageByName.set(String(p.name),p);
  }
  const settings=appSettings();
  const currencySignature=JSON.stringify([settings?.preferences?.currency,settings?.currency,settings?.company?.currency]);
  const oldCards=new Map();
  for(const node of list.children){
    if(node.classList.contains('booking-card') && node.dataset.id && !oldCards.has(node.dataset.id))oldCards.set(node.dataset.id,node);
  }
  const desired=[];
  if(!bookings.length){
    if(window.OzanScope?.read?.()?.companyId&&window.MyfntQuery?.bookingsMonthView&&!monthCacheIsCurrent()){
      const failure=monthReadFailure.key===monthReadKey(monthKeyFromDate(state.viewDate),monthCacheRevision());
      const previous=list.querySelector('.mf-empty-month[data-read-state]'),mode=failure?'error':'loading';
      if(previous?.dataset.readState===mode)desired.push(previous);
      else{const hint=document.createElement('div');hint.className='mf-empty-month';hint.dataset.readState=mode;hint.innerHTML=failure?'<i class="fa-solid fa-circle-info" aria-hidden="true"></i><strong>تعذر قراءة حجوزات الشهر محليًا</strong><small>أعد المحاولة أو انتقل للشهر مرة أخرى.</small><button type="button" class="load-more" data-action="retry-month">إعادة المحاولة</button>':'<i class="fa-solid fa-calendar-days" aria-hidden="true"></i><strong>جاري قراءة حجوزات الشهر</strong>';desired.push(hint);}
    }else if(state.viewFilter==='date'&&state.selectedDate){
      const previous=list.querySelector('.availability-card');
      // Retain an unchanged availability card for the same date.
      if(previous?.dataset.date===state.selectedDate)desired.push(previous);
      else {const card=createAvailabilityCard(state.selectedDate);card.dataset.date=state.selectedDate;desired.push(card);}
    }else if(state.viewFilter==='all'){
      const previous=list.querySelector('.mf-empty-month:not([data-read-state])');
      if(previous)desired.push(previous);
      else {const hint=document.createElement('div');hint.className='mf-empty-month';
        hint.innerHTML='<i class="fa-solid fa-calendar-days" aria-hidden="true"></i><strong>لا توجد حجوزات لهذا الشهر</strong><small>اسحب التقويم يمينًا أو يسارًا للانتقال بين الشهور، أو أضف حجزًا جديدًا.</small>';
        desired.push(hint);}
    }
  }else{
    for(const booking of visible){
      const key=String(booking.id);
      const signature=bookingCardRenderSignature(booking,packageSignatures,currencySignature);
      const old=oldCards.get(key);
      if(old?.dataset.renderSignature===signature){bookingCardTemporal(old,booking,today);reused++;desired.push(old);continue;}
      const card=old&&patchBookingCard(old,booking,packageById,packageByName,today)?old:createBookingCard(booking,packageById,packageByName,today);
      if(card===old)patched++;else created++;
      card.dataset.renderSignature=signature;
      desired.push(card);
    }
    if(state.viewFilter==='date'&&state.selectedDate){
      const old=list.querySelector('[data-action="add-available"]');
      if(old)desired.push(old);
      else{const add=document.createElement('button');add.type='button';add.className='load-more';
        add.dataset.action='add-available';add.innerHTML='<i class="fa-solid fa-plus" aria-hidden="true"></i> إضافة حجز آخر في هذا اليوم';desired.push(add);}
    }
    if(bookings.length>state.renderLimit){
      const remaining=bookings.length-state.renderLimit;
      const old=list.querySelector('[data-action="load-more"]');
      const more=old||document.createElement('button');
      more.className='load-more';more.dataset.action='load-more';
      if(more.dataset.remaining!==String(remaining)){
        more.innerHTML=`عرض المزيد <small>${en(remaining)} متبقي</small>`;
        more.dataset.remaining=String(remaining);
      }
      desired.push(more);
    }
  }
  // Reorder only nodes that moved, remove obsolete nodes; never reset the entire container.
  const keep=new Set(desired);
  for(const node of Array.from(list.childNodes))if(!keep.has(node))node.remove();
  let cursor=list.firstChild;
  for(let i=0;i<desired.length;){
    const node=desired[i];
    if(node===cursor){cursor=cursor.nextSibling;i++;continue;}
    if(!node.parentNode){
      const fragment=document.createDocumentFragment();
      do{fragment.appendChild(desired[i++]);}while(i<desired.length&&!desired[i].parentNode);
      list.insertBefore(fragment,cursor);continue;
    }
    list.insertBefore(node,cursor);i++;
  }
  if(bookings.length)scheduleTimelineCenter({temporalReady:true});
  mfBookingRenderSamples.push({rows:bookings.length,visible:visible.length,reused,patched,created,durationMs:Math.round((performance.now()-started)*10)/10});
  if(mfBookingRenderSamples.length>40)mfBookingRenderSamples.shift();
}

function createAvailabilityCard(value){
  const d=parseIso(value), card=document.createElement("article"); card.className="availability-card";
  card.innerHTML=`<div class="availability-card__date"><span class="availability-card__day"><i class="fa-solid fa-calendar-day"></i>${WEEKDAY_AR[d.getDay()]}</span><strong>${formatGregorianDate(value)}</strong><span><i class="fa-solid fa-moon"></i>${formatHijriDate(value)}</span></div><div class="availability-card__action-wrap"><span class="availability-card__status"><i class="fa-solid fa-circle-check"></i>متوفر</span><button class="availability-card__add" data-action="add-available"><i class="fa-solid fa-plus"></i>إضافة حجز</button></div>`;
  return card;
}
// One view model for both creation and updates; only changed text/classes are written.
function bookingCardModel(booking,packageById=null,packageByName=null){
  const status=STATUS[booking.status]||STATUS.confirmed;
  const bookingNo=bookingNumberFor(booking);
  const clientName=booking.name||"بدون اسم";
  const packageInfo=packageById?.get(String(booking.packageId||''))
    ||packageByName?.get(String(booking.type||''))
    ||(!packageById||!packageByName?allPackages().find(p=>p.id===booking.packageId||p.name===booking.type):null)||null;
  const packageName=booking.type||packageInfo?.name||'بدون باقة';
  const packageIcon=booking.isVisitorSample&&/^fa-[a-z0-9-]+$/.test(booking.sampleIcon||'')?booking.sampleIcon:(/^fa-[a-z0-9-]+$/.test(packageInfo?.icon||'')?packageInfo.icon:'fa-box-open');
  const dateText=booking.date?formatDateLabel(booking.date):"بدون تاريخ";
  const amount=Number(booking.amount||0);
  return {status,bookingNo,clientName,packageName,packageIcon,dateText,amount,amountText:amount>0?`${numberText(amount)} ${currencyLabel(booking)}`:'',sample:Boolean(booking.isVisitorSample)};
}
const mfBookingTemporalState=new WeakMap();
function bookingCardTemporal(card,booking,today=isoDate(new Date())){
 const prior=mfBookingTemporalState.get(card);if(prior?.date===booking.date&&prior?.today===today)return;
 mfBookingTemporalState.set(card,{date:booking.date,today});
 // RC160: use the same date for every visible card; no second repository scan.
 const date=booking.date,classes=[['is-past',Boolean(date&&date<today)],['is-today',date===today],['is-future',Boolean(date&&date>today)]];
 for(const [name,on] of classes)if(card.classList.contains(name)!==on)card.classList.toggle(name,on);
}
function patchBookingCard(card,booking,packageById,packageByName,today){
 const main=card.querySelector('.booking-card__main'),meta=card.querySelector('.booking-card__meta');
 const number=main?.querySelector('.booking-card__row--number span:last-child'),client=main?.querySelector('.booking-card__row--client span'),pkg=main?.children[2],date=meta?.children[0],amount=meta?.children[1],status=meta?.querySelector('.booking-meta--status');
 const pkgText=pkg?.querySelector('span'),pkgIcon=pkg?.querySelector('i'),dateText=date?.querySelector('span'),statusText=status?.querySelector('span'),statusIcon=status?.querySelector('i');
 if(!number||!client||!pkgText||!pkgIcon||!dateText||!amount||!statusText||!statusIcon)return false;
 const m=bookingCardModel(booking,packageById,packageByName),text=(el,v)=>{v=String(v);if(el.textContent!==v)el.textContent=v;},cls=(el,v)=>{if(el.className!==v)el.className=v;};
 text(number,'#'+m.bookingNo);text(client,m.clientName);text(pkgText,m.packageName);cls(pkgIcon,'fa-solid '+m.packageIcon);text(dateText,m.dateText);
 const hasAmount=amount.classList.contains('booking-meta--amount');
 if(m.amount>0){if(!hasAmount){cls(amount,'booking-meta booking-meta--amount');amount.removeAttribute('aria-hidden');const icon=document.createElement('i');icon.className='fa-solid fa-wallet';amount.replaceChildren(icon,document.createElement('span'));}text(amount.querySelector('span'),m.amountText);}
 else if(hasAmount){cls(amount,'booking-meta booking-meta--empty');amount.setAttribute('aria-hidden','true');amount.replaceChildren();}
 cls(statusIcon,'fa-solid '+m.status.icon);cls(statusText,'booking-meta__status-text '+m.status.className);text(statusText,m.status.label);
 card.classList.toggle('mf-visitor-sample-card',m.sample);if(m.sample)card.setAttribute('aria-label','حجز تجريبي للعرض فقط');else card.removeAttribute('aria-label');bookingCardTemporal(card,booking,today);return true;
}
function createBookingCard(booking,packageById=null,packageByName=null,today){
  const card=document.createElement("article");card.className="booking-card";card.dataset.id=booking.id;card.tabIndex=0;
  const {status,bookingNo,clientName,packageName,packageIcon,dateText,amount,amountText,sample}=bookingCardModel(booking,packageById,packageByName);
  if(sample){card.classList.add('mf-visitor-sample-card');card.setAttribute('aria-label','حجز تجريبي للعرض فقط');}bookingCardTemporal(card,booking,today);
  const amountRow=amount>0?`<div class="booking-meta booking-meta--amount"><i class="fa-solid fa-wallet"></i><span>${escapeHtml(amountText)}</span></div>`:`<div class="booking-meta booking-meta--empty" aria-hidden="true"></div>`;
  card.innerHTML=`
    <button class="booking-card__action" type="button" aria-label="فتح المعاينة"><i class="fa-solid fa-chevron-left"></i></button>
    <div class="booking-card__main">
      <div class="booking-card__row booking-card__row--number"><span class="booking-id-icon" aria-hidden="true">#</span><span>#${escapeHtml(bookingNo)}</span></div>
      <div class="booking-card__row booking-card__row--client"><i class="fa-solid fa-user"></i><span>${escapeHtml(clientName)}</span></div>
      <div class="booking-card__row"><i class="fa-solid ${escapeHtml(packageIcon)}" aria-hidden="true"></i><span>${escapeHtml(packageName)}</span></div>
    </div>
    <div class="booking-card__meta">
      <div class="booking-meta"><i class="fa-solid fa-calendar-days"></i><span>${escapeHtml(dateText)}</span></div>
      ${amountRow}
      <div class="booking-meta booking-meta--status"><i class="fa-solid ${status.icon}"></i><span class="booking-meta__status-text ${status.className}">${status.label}</span></div>

    </div>`;
  return card;
}

/* ---------- full-screen smart window manager ---------- */

// إدارة الحجز والدفعات والفواتير وإدارة البيانات
// الربط بمعرّف الباقة يحمي الحجز من تغيّر اسم الباقة بعد التحرير.
function renderPackageChips(selected="", selectedId="", providedPackages=null){
  const box=$("#packageChips");
  // selectedId is supplied as an ID; keep the selected hidden package visible during edits.
  const packages=providedPackages||allPackages();
  const byId=selectedId?packages.find(p=>p.id===selectedId):null;
  const chosen=byId||(!selectedId&&selected?packages.find(p=>p.name===selected):null);
  const nextMarkup=packages.filter(p=>p.status!=="hidden"||p.id===chosen?.id).map(p=>`<button type="button" class="smart-chip ${p.id===chosen?.id?"is-active":""}" aria-pressed="${p.id===chosen?.id}" data-package-id="${escapeHtml(p.id)}" data-package-name="${escapeHtml(p.name)}" style="--package-accent:${/^#[0-9a-f]{6}$/i.test(String(p.color||''))?p.color:'#C4014D'}"><i class="fa-solid ${p.icon||"fa-star"}"></i><span>${escapeHtml(p.name)}</span></button>`).join("");
  if(box.innerHTML!==nextMarkup)box.innerHTML=nextMarkup;
  $("#eventType").value=chosen?.name||"";
  return chosen||null;
}
function setTemporaryDuration(hours=0){
  const value=[12,24,48].includes(Number(hours))?Number(hours):0;
  const input=$("#bookingTemporaryHours"); if(input) input.value=value?String(value):"";
  $$("#temporaryDurationChips [data-hours]").forEach(b=>{const selected=value>0&&Number(b.dataset.hours)===value;b.classList.toggle("is-active",selected);b.setAttribute("aria-pressed",String(selected));});
}
function syncTemporaryDurationVisibility(){
  const pending=$("#bookingStatus")?.value==="pending"; const wrap=$("#temporaryDurationWrap"); if(wrap) wrap.hidden=!pending;
}
function temporaryRemainingText(booking){
  if(booking?.status!=="pending") return "";
  if(booking.depositPending)return `بانتظار استكمال العربون: ${numberText(Math.max(0,Number(booking.depositRequired||0)-Number(booking.paid||0)))} ${currencyLabel(booking)}`;
  if(!booking.temporaryExpiresAt)return "مؤقت دون تاريخ انتهاء";
  const ms=Math.max(0,Number(booking.temporaryExpiresAt)-Date.now()), hours=Math.ceil(ms/3600000);
  return ms<=0?"انتهت مدة المؤقت":`متبقي ${en(hours)} ساعة للمؤقت`;
}
function renderStatusChips(selected=""){
  const allowed=["confirmed","pending"],normalized=allowed.includes(selected)?selected:"";
  const statusMarkup=allowed.map(key=>{const v=STATUS[key];return `<button type="button" aria-pressed="${key===normalized}" class="booking-kind-chip ${key===normalized?"is-active":""}" data-status="${key}"><i class="fa-solid ${v.icon}"></i><span>${key==="confirmed"?"مؤكد":"مؤقت"}</span></button>`;}).join("");
  const statusContainer=$("#statusChips");
  if(statusContainer.innerHTML!==statusMarkup)statusContainer.innerHTML=statusMarkup;
  $("#bookingStatus").value=normalized;
  syncTemporaryDurationVisibility();
}
function updateDateMeta(){
  const value=$("#bookingDate").value;
  if(!value){$("#dateWeekday").textContent="—";$("#dateHijri").textContent="—";$("#dateTags").innerHTML="";return;}
  const d=parseIso(value); $("#dateWeekday").textContent=""; $("#dateHijri").textContent=WEEKDAY_AR[d.getDay()]+" "+formatHijriDate(value);
  const diff=daysFromToday(value), currentId=$("#bookingId").value; const available=activeBookingsOnDate(value,currentId).length===0; const special=getSpecialDay(value);
  const tags=[],ui=appSettings().bookingUi||{};
  if(ui.showDaysRemaining!==false&&diff>=0) tags.push(`<span class="smart-tag"><i class="fa-solid fa-clock"></i>${diff===0?"اليوم":`متبقي ${en(diff)} يوم`}</span>`);
  if(isSeasonDate(value)) tags.push(`<span class="smart-tag smart-tag--season"><i class="fa-solid fa-star"></i>${escapeHtml(appSettings().season.name||"موسم")}</span>`);
  if(ui.showAvailability!==false)tags.push(`<span class="smart-tag ${available?"smart-tag--available":"smart-tag--busy"}"><i class="fa-solid ${available?"fa-circle-check":"fa-circle-info"}"></i>${available?"لا توجد حجوزات":"يوجد حجوزات — يمكنك المتابعة"}</span>`);
  if(special) tags.push(`<span class="smart-tag smart-tag--special"><i class="fa-solid fa-star"></i>${escapeHtml(special.label)}</span>`);
  $("#dateTags").innerHTML=tags.join("");
}
function updateRemaining(){
  const bookingSettings=appSettings(); const uiSettings=bookingSettings.bookingUi||{};
  const amount=Number($("#bookingAmount").value||0), paid=Number($("#bookingPaid").value||0), remaining=Math.max(0,amount-paid);
  const overpaid=paid>amount,excess=paid-amount;const warning=document.getElementById("bookingOverpaidWarning");if(warning){warning.hidden=!overpaid;warning.textContent=overpaid?`تحذير: المدفوع يتجاوز قيمة الحجز بمبلغ ${numberText(excess)}. راجع الإجمالي أو المدفوع. لن يسمح النظام بحفظ الحجز بهذه القيم.`:"";}
  const remainingField=$("#bookingRemaining");const remainingValue=numberText(remaining);
  if(remainingField.value!==remainingValue)remainingField.value=remainingValue;
  const code=bookingSettings.preferences?.currency||"YER";
  const amountDigits=toEnglishDigits($("#bookingAmount")?.value||"").replace(/\D/g,"").length;
  const paidDigits=toEnglishDigits($("#bookingPaid")?.value||"").replace(/\D/g,"").length;
  for(const [id,v] of [["bookingAmountWords",amount],["bookingPaidWords",paid],["bookingRemainingWords",remaining]]){
    const e=$("#"+id);if(!e)continue;
    // لا نظهر كتابة المبلغ حتى يكتب المستخدم رقمين على الأقل في الحقل نفسه.
    const enough=id==="bookingAmountWords"?amountDigits>=2:id==="bookingPaidWords"?paidDigits>=2:amountDigits>=2;
    const displayWords=enough&&uiSettings.showAmountWords!==false;
    if(e.hidden===displayWords)e.hidden=!displayWords;
    const nextWords=displayWords?amountWords(v,code):"";
    if(e.textContent!==nextWords)e.textContent=nextWords;
  }
  const pct=amount>0?Math.min(100,(paid/amount)*100):0;
  const meter=$("#remainingMeter"),meterWidth=`${pct}%`;
  if(meter.style.width!==meterWidth)meter.style.width=meterWidth;
}
// مصدر موحّد للباقة الحالية؛ لا نستخدم أول باقة كخيار افتراضي.
let ozBookingAmountMode="auto";

// RC216 Stage 4 — private creation-only binding; the build capability is OFF.
let mfCreationDraft=null,mfCreationDetailsMinor=0,mfCreationSelectionSignature='';
function mfCreationDispose(){mfCreationDraft?.dispose();mfCreationDraft=null;mfCreationDetailsMinor=0;mfCreationSelectionSignature='';}
function mfCreationContext(){
 const s=window.OzanScope?.read?.(),settings=appSettings(),policy=window.MyfntBookingDetailsFeatures;
 const allowed=f=>!!s?.companyId&&policy?.allows?.(f,s.companyId)===true;
 const minor=v=>window.MyfntLocal.toMinor(v),adjustments=ozDraftAdjustments||[];
 const increase=minor(adjustments.filter(x=>x.kind==='add').reduce((n,x)=>n+Number(x.value||0),0));
 const discount=minor(adjustments.filter(x=>x.kind==='discount').reduce((n,x)=>n+Number(x.value||0),0));
 const amount=minor(Number($('#bookingAmount').value||0)),base=amount-mfCreationDetailsMinor-increase+discount;
 if(!Number.isSafeInteger(base)||base<0)throw Error('قيمة الحجز الأساسية لا يمكن أن تكون سالبة. راجع الإجمالي.');
 return {owner:JSON.stringify([s?.companyId,s?.userId,s?.sessionId]),date:$('#bookingDate').value,currency:settings.preferences?.currency||'YER',base,increase,discount,visible:window.MyfntLocal?.creationDetailsReady?.()===true&&!$('#bookingId').value&&settings.bookingUi?.showDetailsRow===true&&allowed('details'),products:allowed('products')&&settings.catalogUi?.products!==false,addons:allowed('addons')&&settings.catalogUi?.addons!==false};
}
function mfCreationMount(existing,visitor){
 mfCreationDispose();if(existing||visitor||window.MyfntLocal?.creationDetailsReady?.()!==true||appSettings().bookingUi?.showDetailsRow!==true)return;
 const factory=window.MyfntBookingCreationDraft,anchor=$('#packageChips')?.closest('.field');if(!anchor||!factory||!window.MyfntCatalogEditorRuntime?.openCreationDraft)return;
 const ctx=mfCreationContext();if(!ctx.visible||!ctx.products&&!ctx.addons)return;
 const adapter=factory({document,...window.MyfntCatalogLocalWrite});
 mfCreationDraft=adapter.mount({anchor,context:mfCreationContext,openEditor:options=>{
  if(ozBookingSubmitBusy)return;void window.MyfntCatalogEditorRuntime.openCreationDraft(options).catch(e=>ozWarn(e.message||'تعذر فتح التفاصيل'));
 },onChange:r=>{
  if(ozBookingSubmitBusy)throw Error('الحجز قيد الحفظ.');
  if(!Number.isSafeInteger(r.agreed_total_minor)||r.agreed_total_minor%100!==0)throw Error('نموذج الحجز الحالي يتطلب إجماليًا بوحدة نقدية كاملة. عدّل السعر أو الكمية دون تقريب تلقائي.');
  mfCreationDetailsMinor=r.total_minor;mfCreationSelectionSignature=JSON.stringify(r.rows);
  $('#bookingAmount').value=String(r.agreed_total_minor/100);updateRemaining();mfBookingUpdateSaveState();
 },onInvalid:e=>{void ozWarn(e.message||'راجع بيانات الحجز');},format:v=>{const n=BigInt(v);return numberText(Number(n/100n))+(n%100n?'.'+String(n%100n).padStart(2,'0'):'');}});
}
function mfCreationCommitDraft(){
 if(!mfCreationDraft)return null;
 const c=mfCreationContext(),s=mfCreationDraft.snapshot();
 if(!s.rows.length)return null;
 if(!c.visible||!c.products&&!c.addons||s.total_minor!==mfCreationDetailsMinor||s.agreed_total_minor!==window.MyfntLocal.toMinor(Number($('#bookingAmount').value||0)))throw Error('تغيرت إعدادات التفاصيل أو القيمة. راجع التفاصيل قبل الحفظ.');
 return {rows:s.rows,date:c.date,currency:c.currency,base_minor:c.base,owner:c.owner};
}
// End private creation binding.
document.addEventListener('myfnt:window-layer-changed',()=>{if(mfCreationDraft&&!state.windowStack.includes('bookingWindow'))mfCreationDispose();});

function selectedBookingPackage(){
  const id=$("#packageChips .smart-chip.is-active")?.dataset.packageId;
  return id?packageById(id):null;
}
function packagePriceForDate(packageOrName,date){
  const p=typeof packageOrName==="object"?packageOrName:allPackages().find(x=>x.id===packageOrName)||allPackages().find(x=>x.name===packageOrName);
  if(!p)return null;
  const price=Number(p.price),season=Number(p.seasonPrice);
  if(!Number.isFinite(price)||price<0||!Number.isFinite(season)||season<0)return null;
  // القيم القديمة تجعل 0 في سعر الموسم علامة على عدم تخصيص سعر مستقل.
  return isSeasonDate(date)&&season>0?season:price;
}
function selectedPackageFinancials(){
  const p=selectedBookingPackage(),date=$("#bookingDate")?.value||"";
  if(!p)return {package:null,price:null,deposit:null,currency:appSettings().preferences?.currency||"YER",pendingDate:false};
  const deposit=Number(p.deposit);
  const pendingDate=!date&&Number(p.seasonPrice)>0&&Number(p.seasonPrice)!==Number(p.price);
  return {package:p,price:pendingDate?null:packagePriceForDate(p,date),deposit:Number.isFinite(deposit)&&deposit>=0?deposit:null,
    currency:appSettings().preferences?.currency||"YER",pendingDate,season:Boolean(date&&isSeasonDate(date)&&Number(p.seasonPrice)>0)};
}
function bookingAdjustmentDelta(){
  const existing=bookingById($("#bookingId")?.value);
  return [...(existing?.adjustments||[]),...ozDraftAdjustments].reduce((sum,a)=>sum+(a.kind==="discount"?-1:1)*Number(a.value||0),0);
}
// Fixed-price authority: the booking form never silently changes a contracted price.
// The same policy is rechecked on submit, so synthetic input or calculator events
// cannot bypass the rule. A zero-priced package is always freely priced.
function fixedPackagePriceBasis(pkg=selectedBookingPackage(), previous=bookingById($("#bookingId")?.value)){
  if(!pkg)return 0;
  if(previous?.packageId===pkg.id && previous.pricingSnapshot?.listPrice!=null)
    return Number(previous.pricingSnapshot.listPrice)||0;
  return Number(packagePriceForDate(pkg,$("#bookingDate")?.value)||0);
}
function isFixedBookingPrice(){
  return appSettings().bookingUi?.allowManualPackagePrice===false && fixedPackagePriceBasis()>0;
}
function updateBookingPricePolicy(){
  const el=$("#bookingAmount");if(!el)return;
  const locked=isFixedBookingPrice();
  el.readOnly=locked;
  el.dataset.fixedPrice=locked?'true':'false';
  el.setAttribute('aria-haspopup',locked?'dialog':'false');
  el.title=locked?'السعر ثابت: اضغط لاختيار إضافة مبلغ أو خصم مبلغ':'';
}
function showFixedPriceDialog(){
  if(!isFixedBookingPrice())return;
  const dialog=$("#myfntFixedPriceDialog");if(!dialog)return;
  dialog.hidden=false;
  dialog.querySelector('[data-fixed-price-action="add"]')?.focus({preventScroll:true});
}
function closeFixedPriceDialog(){const dialog=$("#myfntFixedPriceDialog");if(dialog)dialog.hidden=true;}
function validateFixedPackagePrice(previous,pkg,proposed){
  if(!pkg||appSettings().bookingUi?.allowManualPackagePrice!==false)return '';
  const basis=fixedPackagePriceBasis(pkg,previous);
  if(!Number.isSafeInteger(basis)||basis<=0)return '';
  const samePackage=previous?.packageId===pkg.id;
  const changes=samePackage?ozDraftAdjustments:
    [...(previous?.adjustments||[]),...ozDraftAdjustments];
  const delta=changes.reduce((n,a)=>n+(a.kind==='discount'?-1:1)*Number(a.value||0),0);
  const expected=(samePackage?Number(previous.amount):basis)+delta+(!previous?mfCreationDetailsMinor/100:0);
  if(!Number.isSafeInteger(expected)||expected<0)return 'قيمة التعديل غير صالحة، راجع مبالغ الإضافة والخصم.';
  return Number(proposed)===expected?'':'سعر الباقة ثابت. يجب استعمال إضافة مبلغ أو خصم مبلغ مع السبب بدل تغيير الإجمالي يدويًا.';
}
// يعرض السعر والعربون المرتبطين بمعرّف الباقة، ويُحدّث الإجمالي عند تبديل الباقة أو التاريخ.
function syncSelectedPackagePricing(cause="package"){
  const {package:p,price}=selectedPackageFinancials();
  const amount=$("#bookingAmount");
  if(!p){if(!$("#bookingId")?.value&&ozBookingAmountMode==="auto")amount.value=mfCreationDetailsMinor?String(mfCreationDetailsMinor/100+bookingAdjustmentDelta()):"";updateRemaining();updateBookingPricePolicy();mfBookingUpdateSaveState();return;}
  const isNew=!$("#bookingId")?.value;
  const changePackage=cause==="package";
  // Never change an existing contract when a package price, season or date changes.
  const existing=isNew?null:bookingById($("#bookingId")?.value);
  if(existing && existing.packageId===p.id){
    updateRemaining();updateBookingPricePolicy();mfBookingUpdateSaveState();return;
  }
  const shouldApply=(isNew||changePackage)&&(changePackage||cause==='date'||cause==='admin')&&(changePackage||ozBookingAmountMode==='auto');
  if(shouldApply){
    if(price===null){if(isNew&&ozBookingAmountMode==="auto")amount.value=mfCreationDetailsMinor?String(mfCreationDetailsMinor/100+bookingAdjustmentDelta()):"";}
    else{
      // التعديلات المسجلة على حجز قديم تحفظ قيمتها دون نسخها مرتين.
      const adjusted=price+(!isNew?bookingAdjustmentDelta():ozDraftAdjustments.reduce((s,a)=>s+(a.kind==="discount"?-1:1)*Number(a.value||0),0))+(!isNew?0:mfCreationDetailsMinor/100);
      if(adjusted>=0)amount.value=String(adjusted);
    }
    ozBookingAmountMode="auto";
  }
  // لا تعبّئ المدفوع آليًا مهما كانت الباقة أو حالة إلزام العربون.
  
  updateRemaining();
  updateBookingPricePolicy();
  if(typeof mfBookingUpdateSaveState==='function')mfBookingUpdateSaveState();
}
function requiredFieldConfig(){ return { ...(appSettings().bookingUi?.requiredFields||{}), name:true, date:true }; }
function applyBookingUiSettings(){
  const ui=appSettings().bookingUi||{};
  document.body.classList.toggle("calendar-pinned",Boolean(ui.calendarPinned));
  document.body.classList.toggle("calendar-collapsed",window.MyfntCalendarFoldState?.current?.() ?? Boolean(ui.calendarCollapsed));
  const req=requiredFieldConfig();
  window.MyfntBookingIdentity?.applySettings?.();window.MyfntBookingPhone?.applySettings?.();
  const map={name:"customerName",phone:"customerPhone",date:"bookingDate",amount:"bookingAmount",paid:"bookingPaid",notes:"bookingNotes",address:"bookingAddress"};
  for(const [key,id] of Object.entries(map)){ const el=$("#"+id); if(el) el.required=Boolean(req[key]); }
  const addressField=$("#bookingAddressField");
  if(addressField){const show=ui.showAddress===true;addressField.hidden=!show;const input=document.getElementById("bookingAddress");if(input)input.required=show&&Boolean(req.address);}
  const visible={showHijri:'#dateHijri',showClockButton:'#dateTimeToggle',showTodayButton:'#dateTodayBtn',showNearestButton:'#dateNextAvailableBtn'};
  for(const [key,selector] of Object.entries(visible)){
    const el=$(selector);if(!el)continue;
    const keepTime=key==='showClockButton'&&!$('#bookingTimePanel')?.hidden;
    el.hidden=ui[key]===false&&!keepTime;
  }
  const dateControl=$('#bookingForm .date-control');
  if(dateControl){const count=[...dateControl.querySelectorAll(':scope > .mini-icon-btn')].filter(button=>!button.hidden).length;
    if(dateControl.style.getPropertyValue('--mf-visible-date-actions')!==String(count))dateControl.style.setProperty('--mf-visible-date-actions',String(count));
  }
  const labels=$('#dateHijri')?.closest('.date-summary');if(labels)labels.classList.toggle('mf-hijri-disabled',ui.showHijri===false);
  const notes=$('#bookingNotes')?.closest('.field');if(notes)notes.hidden=ui.showNotes===false&&!req.notes&&!$('#bookingNotes')?.value;
  for(const id of ['bookingAmountWords','bookingPaidWords','bookingRemainingWords']){
    const el=$('#'+id);if(el&&ui.showAmountWords===false)el.hidden=true;
  }

  const packageLabel=$("#packageFieldLabel"); if(packageLabel) packageLabel.classList.toggle("is-required",Boolean(req.package));
  $$('[data-required-indicator]').forEach(el=>{ const key=el.dataset.requiredIndicator; el.hidden=!req[key]; });
}
// RC40: راقب تغييرات نموذج الإعدادات من مصدرها، بما فيها أزرار الشرائح التي لا تطلق change تلقائيًا.
let bookingUiBaseline=null;
let bookingUiSaving=false;
function bookingUiSignature(){
  const form=document.getElementById('bookingUiSettingsForm');if(!form)return '';
  const inputs=[...form.querySelectorAll('input,select,textarea')]
    .filter(x=>!x.disabled&&x.type!=='submit'&&x.type!=='button')
    .map(x=>[x.id||x.name,x.type==='checkbox'?x.checked:x.value]);
  const chips=[...form.querySelectorAll('[data-required-field],[data-booking-visible]')]
    .map(x=>[x.dataset.requiredField||x.dataset.bookingVisible,x.getAttribute('aria-pressed')]);
  return JSON.stringify([inputs,chips]);
}
function updateBookingUiSaveButton(){
  const form=document.getElementById('bookingUiSettingsForm'),button=form?.querySelector('[type="submit"]');
  if(!button)return;
  // لا نعطل الحفظ لمجرد حالة قديمة من التحقق؛ يمكن ضغط الزر وتوضيح عدم وجود تغييرات.
  button.disabled=bookingUiSaving;
  button.setAttribute('aria-busy',String(bookingUiSaving));
  button.dataset.hasChanges=String(bookingUiBaseline===null||bookingUiSignature()!==bookingUiBaseline);
}
const bookingUiForm=document.getElementById('bookingUiSettingsForm');
if(bookingUiForm){
  bookingUiForm.addEventListener('input',updateBookingUiSaveButton);
  bookingUiForm.addEventListener('change',updateBookingUiSaveButton);
  bookingUiForm.addEventListener('click',event=>{
    if(event.target.closest('[data-required-field],[data-booking-visible]')){
      // اختيار الشرائح يتم لاحقًا في المستند؛ نقرأ الحالة بعد اكتمال حدث النقر.
      queueMicrotask(updateBookingUiSaveButton);
    }
  });
  // رصد الحالة الفعلية بدلاً من الاعتماد على أحداث قد لا تطلقها مكونات Choice.
  const chipObserver=new MutationObserver(records=>{
    if(records.some(x=>x.attributeName==='aria-pressed'))updateBookingUiSaveButton();
  });
  chipObserver.observe(bookingUiForm,{subtree:true,attributes:true,attributeFilter:['aria-pressed']});
}
function fillBookingUiSettings(){
  const ui=appSettings().bookingUi||{}; const req=requiredFieldConfig();
  const pin=$("#calendarPinnedSetting"); if(pin) pin.checked=Boolean(ui.calendarPinned);
  const nameWords=$("#customerNameWordsSetting");if(nameWords)nameWords.value=String(ui.customerNameWords||0);
  const deposit=$("#requireExactDepositSetting");if(deposit)deposit.checked=Boolean(ui.requireExactDeposit);
  const address=$("#showBookingAddressSetting");if(address)address.checked=Boolean(ui.showAddress);
  const overpay=$("#allowBookingOverpaymentSetting");if(overpay){overpay.checked=false;overpay.disabled=true;overpay.title="السياسة المالية للخادم لا تسمح بتجاوز إجمالي الحجز";}
  const overReceipt=$("#allowReceiptOverRemainingSetting");if(overReceipt){overReceipt.checked=false;overReceipt.disabled=true;overReceipt.title="السياسة المالية للخادم لا تسمح بتجاوز المتبقي";}
  const manual=$("#allowManualPackagePriceSetting");if(manual)manual.checked=ui.allowManualPackagePrice!==false;
  $$('[data-required-field]').forEach(el=>window.MyfntChoice?.set?.(el,Boolean(req[el.dataset.requiredField])));
  $$('[data-booking-visible]').forEach(el=>window.MyfntChoice?.set?.(el,['showIdentity','showDetailsRow'].includes(el.dataset.bookingVisible)?ui[el.dataset.bookingVisible]===true:ui[el.dataset.bookingVisible]!==false));
  const detailsSetting=$('[data-booking-visible="showDetailsRow"]');if(detailsSetting){const permitted=window.MyfntLocal?.creationDetailsReady?.()===true&&window.MyfntBookingDetailsFeatures?.allows?.('details',window.OzanScope?.read?.()?.companyId)===true;detailsSetting.hidden=!permitted;detailsSetting.disabled=!permitted;}  bookingUiBaseline=bookingUiSignature();updateBookingUiSaveButton();
}
async function saveBookingUiSettings(event){
  event.preventDefault();
  if(bookingUiSaving)return;
  if(bookingUiBaseline!==null&&bookingUiSignature()===bookingUiBaseline){
    showToast('لا توجد تغييرات جديدة في إعدادات الحجز','info');return;
  }
  bookingUiSaving=true;updateBookingUiSaveButton();
  const requiredFields={}; $$('[data-required-field]').forEach(el=>requiredFields[el.dataset.requiredField]=window.MyfntChoice?.pressed?.(el)===true);requiredFields.name=true;requiredFields.date=true;
  const visible={};$$('[data-booking-visible]').forEach(el=>{if(el.dataset.bookingVisible==='showDetailsRow'&&el.disabled)return;visible[el.dataset.bookingVisible]=window.MyfntChoice?.pressed?.(el)===true;});
  if(requiredFields.address)$('#showBookingAddressSetting').checked=true;
  if(requiredFields.notes)visible.showNotes=true;
  if(requiredFields.identityNumber)visible.showIdentity=true;
  try{const repo=settingsRepository();if(!repo?.mutateDurable)throw Error('مخزن إعدادات الشركة غير متاح');await repo.mutateDurable(cfg=>{cfg.bookingUi={ ...(cfg.bookingUi||{}), ...visible, calendarPinned:Boolean($("#calendarPinnedSetting")?.checked), customerNameWords:Number($("#customerNameWordsSetting")?.value||0), requireExactDeposit:Boolean($("#requireExactDepositSetting")?.checked), allowBookingOverpayment:Boolean($("#allowBookingOverpaymentSetting")?.checked), allowReceiptOverRemaining:Boolean($("#allowReceiptOverRemainingSetting")?.checked), allowManualPackagePrice:Boolean($("#allowManualPackagePriceSetting")?.checked), showAddress:Boolean($("#showBookingAddressSetting")?.checked), requiredFields };delete cfg.bookingUi.showIdentityHint;delete cfg.bookingUi.showPhoneHint;delete cfg.bookingUi.showDepositHint;});applyBookingUiSettings();updateBookingPricePolicy();bookingUiBaseline=bookingUiSignature();updateBookingUiSaveButton();showToast("تم حفظ إعدادات الحجز والتقويم");closeWindow('bookingUiSettingsWindow');}catch(err){console.error('[booking-ui settings durable save]',err);showToast('تعذر تثبيت إعدادات الحجز؛ تم التراجع','warning');}finally{bookingUiSaving=false;updateBookingUiSaveButton();}
}
function validateRequiredBookingFields(booking){
  const req=requiredFieldConfig();
  if(req.name&&!booking.name) return "اسم العميل حقل إجباري";
  if(req.phone&&!booking.phone) return "رقم الهاتف حقل إجباري";
  if(req.date&&!booking.date) return "التاريخ حقل إجباري";
  if(req.package&&!booking.type) return "الباقة حقل إجباري";
  if(req.amount&&!(Number(booking.amount)>0)) return "المبلغ حقل إجباري ويجب أن يكون أكبر من 0";
  if(req.paid&&!String($("#bookingPaid")?.value||"").trim()) return "المدفوع حقل إجباري";
  if(req.notes&&!booking.notes) return "الملاحظات حقل إجباري";
  if(req.address&&!booking.address) return "عنوان المناسبة حقل إجباري";
  if(req.identityNumber&&!booking.identityNumber) return "رقم البطاقة أو الجواز حقل إجباري";
  return "";
}
// Quiet customer entry: only decide about duplicates when saving.
function showBookingCustomerHint(){};
function linkBookingCustomer(id){
  const c=window.MyfntCustomers.byId(id);if(!c)return false;
  $('#bookingCustomerId').value=c.id;$('#customerName').value=c.name;$('#customerPhone').value=window.MyfntPhone?.display?.(c.phone)||c.phone||'';
  // Do not focus another field, reset chips, reprice or rebuild the booking form.
  // A chosen package and event type must survive linking an existing customer.
  return true;
}
function chooseExistingBookingCustomer(matches){
 const overlay=$('#bookingCustomerDecision'),list=$('#bookingCustomerDecisionList'),cancel=$('#bookingCustomerDecisionCancel'),create=$('#bookingCustomerDecisionCreate');
 if(!overlay||!list)return Promise.resolve({action:'cancel'});
 list.innerHTML=matches.slice(0,12).map(c=>`<button type="button" data-existing-customer="${escapeHtml(c.id)}"><span class="mf-decision-avatar"><i class="fa-solid fa-user"></i></span><span class="mf-decision-main"><strong>${escapeHtml(c.name)}</strong><small>#${escapeHtml(c.customerNo)} · ${escapeHtml(window.MyfntPhone?.display?.(c.phone)||c.phone||'بدون هاتف')}</small></span><i class="fa-solid fa-chevron-left"></i></button>`).join('');
 overlay.hidden=false;
 return new Promise(resolve=>{
   const previous=document.activeElement;
   const finish=answer=>{overlay.hidden=true;list.removeEventListener('click',pick);cancel.removeEventListener('click',cancelled);create?.removeEventListener('click',separate);overlay.removeEventListener('click',outside);document.removeEventListener('keydown',keys,true);if(previous?.isConnected)previous.focus({preventScroll:true});resolve(answer);};
   const pick=e=>{const b=e.target.closest('[data-existing-customer]');if(b)finish({action:'link',id:b.dataset.existingCustomer});};
   const separate=()=>finish({action:'create'});
   const cancelled=()=>finish({action:'cancel'});const outside=e=>{if(e.target===overlay)finish({action:'cancel'});};
   const keys=e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();finish({action:'cancel'});} if(e.key==='Tab'){
     const nodes=[...overlay.querySelectorAll('button:not([disabled])')];if(!nodes.length)return;
     const first=nodes[0],last=nodes.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
     else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
   }};
   list.addEventListener('click',pick);cancel.addEventListener('click',cancelled);create?.addEventListener('click',separate);overlay.addEventListener('click',outside);document.addEventListener('keydown',keys,true);list.querySelector('button')?.focus({preventScroll:true});
 });
}
function setBookingSaving(saving){
 const windowEl=$('#bookingWindow'), overlay=$('#bookingBusyOverlay'),body=windowEl?.querySelector('.window__body');
 if(windowEl)windowEl.classList.toggle('mf-form-saving',saving);
 if(overlay)overlay.hidden=!saving;
 if(body)body.setAttribute('aria-busy',String(saving));
}
let mfBookingOpenSerial=0;
const mfBookingOpenSamples=[];
window.MyfntBookingOpenPerformance=Object.freeze({
  snapshot:()=>mfBookingOpenSamples.map(sample=>({...sample})),
  clear:()=>{mfBookingOpenSamples.length=0;}
});
async function openBookingForm(existing=null){
 const mfStarted=performance.now(),mfSerial=++mfBookingOpenSerial;
 // RC82: التحرير يعتمد على العلاقة الدائمة، لا نسخة تقويم مختصرة قد تحمل UUID العميل الداخلي.
 if(existing&&!window.MyfntVisitorTrial?.isActive?.()&&window.MyfntQuery?.ensureBooking){
   try{
     const saved=await window.MyfntQuery.ensureBooking(String(existing.id));
     if(mfSerial!==mfBookingOpenSerial)return;
     if(!saved||!saved.customerId||!(Array.isArray(state.customers)?state.customers:[]).some(customer=>String(customer?.id)===String(saved.customerId)))
       throw Error('تعذر التحقق من ملف عميل الحجز من قاعدة البيانات.');
     existing=saved;
   }catch(error){
     if(mfSerial===mfBookingOpenSerial)await ozWarn((error?.message||'تعذر قراءة الحجز الدائم')+' لم يتم فتح التعديل حفاظًا على السندات.');
     return;
   }
 }
 if(mfSerial!==mfBookingOpenSerial)return;
 const mfStages={};let mfCheckpoint=mfStarted;
 const mfMark=label=>{const now=performance.now();mfStages[label]=+(now-mfCheckpoint).toFixed(1);mfCheckpoint=now;};
 const visitor=Boolean(window.MyfntVisitorTrial?.isActive?.());
 if(!window.OzanScope?.read?.()?.companyId){window.MyfntVisitorTrial?.show?.();return;}
 if(visitor&&existing){showToast('تعديل الحجوزات غير متاح في وضع الزائر','warning');return;}
 if(!visitor&&(window.MyfntAccess?.requireWrite?.()||window.OzanGate?.require?.('إضافة الحجوزات وإدارتها')||window.OzanPermissions?.denied('bookings.write')))return;
  mfBookingFormReady=false; // RC49: لا تفحص الحفظ قبل اكتمال إعداد الحقول.
  ozBookingOpenedContract=existing?{id:String(existing.id),fingerprint:bookingContractFingerprint(existing)}:null;
  mfCreationDispose();setBookingSaving(false);ozDraftAdjustments=[];ozBookingAmountMode=existing?"manual":"auto";
  $("#bookingForm").reset(); $("#bookingTimeFrom").value=existing?.timeFrom||"09:00";$("#bookingTimeTo").value=existing?.timeTo||"21:00";setBookingTimeVisible(Boolean(existing?.hasTime)); $("#bookingId").value=existing?.id||""; $('#bookingCustomerId').value=existing?.customerId||''; $("#customerName").value=existing?.name||""; $("#customerPhone").value=window.MyfntPhone?.display?.(existing?.phone)||existing?.phone||""; $("#bookingAddress").value=existing?.address||""; if(window.MyfntBookingIdentity)window.MyfntBookingIdentity.restore(existing);window.MyfntBookingPhone?.restore?.(existing?.phone||"");applyBookingUiSettings();
  // إضافة من خلية التقويم تحتفظ بتاريخ اختاره المستخدم صراحة؛ زر الإضافة العادي يبدأ بلا تاريخ.
  $("#bookingDate").value=existing?.date||(state.hasExplicitDateSelection?state.selectedDate:""); syncDateDisplay($("#bookingDate"));
  mfMark("fieldsAndSettingsMs");
  const availablePackages=allPackages();
  const old=existing?.packageId?availablePackages.find(p=>p.id===existing.packageId):null;
  const visitorPackage=visitor?(availablePackages.find(p=>p.status!=="hidden"&&p.status!=="inactive"&&p.status!=="archived")||availablePackages[0]):null;
  renderPackageChips(visitorPackage?.name||old?.name||existing?.type||"",visitorPackage?.id||old?.id||"",availablePackages);renderStatusChips(existing?.status||"confirmed");
  const guestPackageRow=document.getElementById('packageChips')?.closest('.field');
  if(guestPackageRow)guestPackageRow.hidden=Boolean(visitor);
  // RC49: visitor package selected in the single render call above.
  // مدة المؤقت تصبح خيارًا فقط بعد اختيار «مؤقت»؛ لا اختيار افتراضي ظاهر.
  setTemporaryDuration(existing?.status==="pending"?(existing.temporaryHours||48):0);
  $("#bookingAmount").value=visitor?(existing?.amount??0):(existing?.amount??""); $("#bookingPaid").value=visitor?0:(existing?.paid??"");
  // Once a booking exists, all payment changes must go through audited receipts.
  $("#bookingPaid").readOnly=Boolean(existing)||visitor; $("#bookingPaid").title=existing?'المدفوع رصيد محسوب؛ استخدم سند قبض أو صرف لتعديله':'';
  // Never edit the paid checkpoint directly. Route adjustments through receipts.
  let paymentAction=document.getElementById('bookingPaymentReceiptAction');
  if(!paymentAction){
    paymentAction=document.createElement('button');paymentAction.type='button';
    paymentAction.id='bookingPaymentReceiptAction';paymentAction.className='mf-btn mf-btn--outline';
    paymentAction.style.cssText='display:block;max-width:100%;margin-top:8px;min-height:40px';
    $("#bookingPaid").insertAdjacentElement('afterend',paymentAction);
  }
  paymentAction.hidden=!existing;
  paymentAction.textContent='تغيير المدفوع عبر سند قبض / صرف';
  if(!paymentAction.dataset.mfReceiptHandlerBound){
   paymentAction.dataset.mfReceiptHandlerBound='1';
   paymentAction.addEventListener('click',async()=>{
    const bookingId=String($("#bookingId")?.value||'');
    const current=bookingById(bookingId);
    if(!current){await ozWarn('لم يتم العثور على الحجز المحفوظ؛ أعد فتحه.');return;}
    if(!await ozConfirm('سيُغلق نموذج التعديل دون حفظ التغييرات غير المعتمدة، ثم تُفتح نافذة السندات. هل تريد المتابعة؟',{title:'تعديل المدفوع بسند',confirmLabel:'فتح السند'}))return;
    closeWindow('bookingWindow',{skipHistory:true});
    state.activeBookingId=bookingId;
    openReceipt({useActive:true});
   });
  }
  $("#bookingNotes").value=existing?.notes||""; renderDraftAdjustments(existing?.adjustments||[]);
  $("#formEyebrow").textContent=existing?"تعديل الحجز":"حجز جديد"; $("#formTitle").textContent=existing?existing.name:"إضافة حجز";
  // RC44: show the booking window before noncritical availability/date tags.
  mfMark("chipsAndFieldsMs");
  const mfPrepared=performance.now();
  syncSelectedPackagePricing("open");
  mfCreationMount(existing,visitor);
  mfMark("pricingMs");
  openWindow("bookingWindow");
  mfMark("windowLayersMs");
  mfBookingResetSaveState();
  mfMark("saveStateMs");
  const mfOpened=performance.now();
  const mfSample={at:new Date().toISOString(),kind:existing?'edit':'create',
    prepareMs:+(mfPrepared-mfStarted).toFixed(1),showMs:+(mfOpened-mfPrepared).toFixed(1),firstPaintMs:null,dateMetaMs:0,stages:mfStages};
  mfBookingOpenSamples.push(mfSample);
  if(mfBookingOpenSamples.length>30)mfBookingOpenSamples.shift();
  requestAnimationFrame(()=>requestAnimationFrame(()=>{if(mfSerial===mfBookingOpenSerial&&document.getElementById('bookingWindow')?.classList.contains('is-open'))mfSample.firstPaintMs=+(performance.now()-mfStarted).toFixed(1);}));
  requestAnimationFrame(()=>setTimeout(()=>{
    if(mfSerial!==mfBookingOpenSerial||!document.getElementById('bookingWindow')?.classList.contains('is-open'))return;
    const t=performance.now();updateDateMeta();mfSample.dateMetaMs=+(performance.now()-t).toFixed(1);
  },0));
  // Never steal focus mid-typing on touch devices: the old 120ms timeout could
  // send the next field's text back to the customer's name and corrupt entries.
  if(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches){
    requestAnimationFrame(()=>{if($('#bookingWindow')?.classList.contains('is-open')&&document.activeElement===document.body)$('#customerName')?.focus({preventScroll:true});});
  }
}
// حاجز حفظ على مستوى الدالة، يمنع إرسال العملية مرتين أثناء نافذة التأكيد.
let ozBookingSubmitBusy=false;
// RC38: حارس حفظ الحجز المركزي — يحافظ على مسارات المعاملة المالية الأصلية.
// لا توجد عمليات كتابة أو مؤقتات متكررة: الحساب محلي فقط عند تغيير حقول النموذج.
let mfBookingInitialSignature='',mfBookingFormReady=false;
const mfBookingEditableIds=['customerName','customerPhone','bookingDate','bookingAmount','bookingPaid','bookingNotes','bookingAddress','bookingIdentityNumber','bookingIdentityKind','bookingTimeFrom','bookingTimeTo','bookingStatus','bookingTemporaryHours'];
function mfBookingFormSignature(){
 const values=mfBookingEditableIds.map(id=>document.getElementById(id)?.value??'');
 const packageId=selectedBookingPackage()?.id||'';
 const timeVisible=!document.getElementById('bookingTimePanel')?.hidden;
 const adjustments=ozDraftAdjustments.map(row=>[row.kind,Number(row.value||0),row.reason||'']);
 return JSON.stringify([values,packageId,timeVisible,adjustments,mfCreationSelectionSignature]);
}
let mfBookingIssueField="";
function mfBookingFormIssue(){
 mfBookingIssueField="";const issue=(field,message)=>{mfBookingIssueField=field;return message;};
 const v=id=>String(document.getElementById(id)?.value||'').trim();
 const name=v('customerName');
 if(name.length<2)return issue('customerName','أدخل اسم العميل من حرفين على الأقل');
 const words=Number(appSettings().bookingUi?.customerNameWords||0);
 if(words>0&&words<=4&&name.split(/\s+/).filter(Boolean).length!==words)return issue('customerName','راجع عدد كلمات اسم العميل');
 if(!validBookingIsoDate(v('bookingDate')))return issue('bookingDate','حدد تاريخ المناسبة الصحيح');
 const phone=v('customerPhone'),phoneCheck=window.MyfntBookingPhone?.validate?.(phone);
 if(phoneCheck&&!phoneCheck.ok)return issue('customerPhone',phoneCheck.message||'صحح رقم الهاتف');
 if(!phone&&requiredFieldConfig().phone)return issue('customerPhone','أدخل رقم الهاتف');
 const a=v('bookingAmount'),p=v('bookingPaid'),amount=Number(a||0),paid=Number(p||0);
 if(a!==''&&(!Number.isSafeInteger(amount)||amount<0))return issue('bookingAmount','صحح إجمالي الحجز');
 if(p!==''&&(!Number.isSafeInteger(paid)||paid<0))return issue('bookingPaid','صحح المدفوع');
 if(a===''&&requiredFieldConfig().amount)return issue('bookingAmount','أدخل إجمالي الحجز');
 if(p===''&&requiredFieldConfig().paid)return issue('bookingPaid','أدخل المدفوع');
 if(a!==''&&p!==''&&paid>amount)return issue('bookingPaid','المدفوع يتجاوز إجمالي الحجز');
 const req=requiredFieldConfig();
 if(req.package&&!window.MyfntVisitorTrial?.isActive?.()&&!selectedBookingPackage())return issue('packageChips','اختر الباقة');
 if(req.notes&&!v('bookingNotes'))return issue('bookingNotes','أدخل الملاحظات');
 if(req.address&&!v('bookingAddress'))return issue('bookingAddress','أدخل عنوان المناسبة');
 if(req.identityNumber&&!v('bookingIdentityNumber'))return issue('bookingIdentityNumber','أدخل رقم الهوية');
 if(!document.getElementById('bookingTimePanel')?.hidden&&v('bookingTimeTo')<=v('bookingTimeFrom'))return issue('bookingTimeTo','راجع ساعات المناسبة');
 return '';
}
function mfReportBookingIssue(message){if(!window.MyfntFieldFeedback?.report(mfBookingIssueField,message))showToast(message,'warning');}
function mfBookingUpdateSaveState(){
 const form=document.getElementById('bookingForm'),button=form?.querySelector('button[type="submit"]');
 if(!button||!mfBookingFormReady)return;
 const issue=mfBookingFormIssue();
 const changed=mfBookingFormSignature()!==mfBookingInitialSignature;
 // RC39: نمنع الحفظ المنطقي دون تعطيل النقر؛ حتى يمكن عرض سبب النقص للمستخدم.
 // التعطيل الأصلي يستخدم أثناء الكتابة الدائمة فقط لمنع تكرار المعاملة.
 button.disabled=Boolean(ozBookingSubmitBusy);
 const blocked=Boolean(issue||!changed);
 button.classList.toggle('mf-save-needs-attention',blocked&&!ozBookingSubmitBusy);
 button.title=issue||(!changed?'لم تُدخل تغييرات للحفظ':'');
 button.setAttribute('aria-disabled',String(button.disabled||blocked));
 // تنبيه لا يضيف سطرًا ولا يحرّك حقول النموذج عند كتابة قيمة غير صالحة.
 const focused=document.activeElement;
 if(focused?.closest?.('#bookingForm')&&focused.matches('input,textarea,select')&&focused.type!=='hidden'){
   const invalid=Boolean(focused.value.trim()&&!focused.validity.valid);
   if(invalid)focused.setAttribute('aria-invalid','true');else if(!focused.classList.contains('mf-input-invalid'))focused.removeAttribute('aria-invalid');
 }
}
function mfBookingResetSaveState(){
 mfBookingFormReady=true;
 mfBookingInitialSignature=mfBookingFormSignature();
 mfBookingUpdateSaveState();
}
function mfBookingWatchFields(){
 const form=document.getElementById('bookingForm');if(!form||form.dataset.mfSaveGuard)return;
 form.dataset.mfSaveGuard='1';
 // RC39: زر الحفظ الظاهر قابل للنقر حتى لو كانت البيانات ناقصة؛ لا نبدأ Submit غير صالح.
 // طابور التوست يمنع تصادم رسائل التحقق؛ لا نحتاج Toast عند كل تعديل.
 form.addEventListener('click',event=>{
   const btn=event.target.closest('button[type="submit"]');
   if(!btn||!form.contains(btn)||!mfBookingFormReady||ozBookingSubmitBusy)return;
   const issue=mfBookingFormIssue(),changed=mfBookingFormSignature()!==mfBookingInitialSignature;
   if(!issue&&changed)return;
   event.preventDefault();event.stopPropagation();
   if(issue)mfReportBookingIssue(issue);else showToast('لم تُجرِ أي تغيير جديد للحفظ','warning');
 },true);
 form.addEventListener('input',mfBookingUpdateSaveState);
 form.addEventListener('change',mfBookingUpdateSaveState);
 form.addEventListener('focusout',mfBookingUpdateSaveState);
 form.addEventListener('click',event=>{
   if(event.target.closest('button,.smart-chip,.booking-kind-chip'))queueMicrotask(mfBookingUpdateSaveState);
 });
 document.addEventListener('click',event=>{
   if(document.getElementById('bookingWindow')?.classList.contains('is-open')&&
      event.target.closest('#packageChips,#statusChips,#bookingTimePanel,#bookingAdjustmentsSummary'))
     queueMicrotask(mfBookingUpdateSaveState);
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mfBookingWatchFields,{once:true});else mfBookingWatchFields();

async function submitBooking(event){
  event.preventDefault();
  const visitor=Boolean(window.MyfntVisitorTrial?.isActive?.());
  if(!visitor&&window.MyfntAccess?.requireWrite?.())return;
  if(visitor&&!window.OzanScope?.read?.()?.companyId){await ozWarn('يلزم تهيئة مساحة الزائر المحلية أولًا');return;}
  if(window.MyfntFinance?.isRecoveryBlocked?.()){
    await ozWarn('توجد معاملة مالية غير مكتملة. أعد فتح التطبيق لاسترجاعها قبل إنشاء أو تعديل أي حجز، ولا تحذف بيانات المتصفح.');
    return;
  }
  if(ozBookingSubmitBusy)return;
  const submit=event.submitter;if(submit?.disabled)return;
  if(mfBookingFormReady){const issue=mfBookingFormIssue();if(issue){mfReportBookingIssue(issue);return;}if(mfBookingFormSignature()===mfBookingInitialSignature){showToast('لم تُجرِ أي تغيير جديد للحفظ','warning');return;}}
  ozBookingSubmitBusy=true;
  mfBookingUpdateSaveState();
  try{
  const customerNameInput=$("#customerName");
  if(customerNameInput)customerNameInput.value=normalizeBookingCustomerName(customerNameInput.value);
  const id=$("#bookingId").value||uid("b"), previous=bookingById(id);
  if(visitor&&previous){await ozWarn('يمكن للزائر إضافة حجز جديد فقط');return;}
  if(bookingFormIsStale(id,previous)){
    await ozWarn('تغيّر الحجز بعد فتح نافذة التعديل، ربما من نافذة أخرى أو نتيجة دفعة جديدة. أعد فتح الحجز لمراجعة أحدث البيانات قبل الحفظ.');
    return;
  }

  if(!previous&&window.MyfntVisitorTrial?.canCreate&&!window.MyfntVisitorTrial.canCreate('bookings'))return;
  if(!previous){const gate=window.MyfntFeatureGate?.checkCount?.('bookings_limit',allBookings().length,{message:'تم بلوغ عدد الحجوزات المسموح في خطتك'});if(gate&&!gate.ok){await ozWarn(gate.message);return;}}
  const phoneCheck=window.MyfntBookingPhone?.validate?.($("#customerPhone").value);
  if(phoneCheck&&!phoneCheck.ok){window.MyfntFieldFeedback.report('customerPhone',phoneCheck.message);return;}
  const canonicalPhone=phoneCheck?.number ? phoneCheck.number.replace(/\D/g,"") : normalizePhone($("#customerPhone").value.trim());
  const pkg=visitor?(allPackages().find(p=>p.status!=='hidden'&&p.status!=='inactive'&&p.status!=='archived')||allPackages()[0]||null):selectedBookingPackage(),status=$("#bookingStatus").value;
  if(visitor&&!pkg){await ozWarn('تعذر إعداد باقة الحجز الداخلية لمساحة الزائر');return;}
  if(visitor&&Number($("#bookingPaid").value||0)!==0){await ozWarn('المدفوع والسندات غير متاحين في وضع الزائر');return;}
  if(previous && !pkg){await ozWarn('لا يمكن تعديل الحجز دون اختيار الباقة الأصلية أو بديل واضح');return;}
  let creationDetails=null;try{creationDetails=previous?null:mfCreationCommitDraft();}catch(e){await ozWarn(e.message||'راجع تفاصيل الحجز قبل الحفظ');return;}
  const fixedPriceError=validateFixedPackagePrice(previous,pkg,Number($("#bookingAmount")?.value||0));
  if(fixedPriceError){await ozWarn(fixedPriceError);showFixedPriceDialog();return;}
  if(previous && pkg?.id!==previous.packageId && !await ozConfirm('تغيير الباقة يعني عقدًا جديدًا لهذا الحجز بسعر وعربون مختلفين. هذا الاستثناء يغيّر الحجز الحالي فقط، ولا يغيّر بقية الحجوزات. هل تؤكد؟',{title:'تغيير الباقة المتعاقد عليها',danger:true,confirmLabel:'تأكيد الاستثناء'}))return;
  // Avoid a noisy inline duplicate warning. Present the relevant records only after Save.
  // In Lazy Domain mode the canonical directory is not fully resident in RAM, so
  // prime exact (name + phone) matches from IndexedDB before the synchronous chooser runs.
  if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.customerMatches){try{const remoteMatches=await window.MyfntQuery.customerMatches($('#customerName').value,canonicalPhone);for(const c of remoteMatches){const i=state.customers.findIndex(x=>String(x.id)===String(c.id));if(i<0)state.customers.push(c);else Object.assign(state.customers[i],c);}}catch(error){console.warn('[lazy customer duplicate check]',error);await ozWarn('تعذر التحقق من دليل العملاء المحلي قبل الحفظ. حاول مرة أخرى.');return;}}
  const knownCustomer=window.MyfntCustomers.byId($('#bookingCustomerId').value||previous?.customerId||'');
  if(previous&&!knownCustomer){await ozWarn('ملف عميل الحجز الأصلي غير محمّل. افتح الحجز مجددًا للتحقق من علاقته قبل التعديل.');return;}
  const unchangedBookingContact=Boolean(previous&&window.MyfntCustomers.nameKey(previous.name)===window.MyfntCustomers.nameKey($('#customerName').value)
    &&window.MyfntCustomers.phoneKey(previous.phone)===window.MyfntCustomers.phoneKey(canonicalPhone));
  const originalContact=unchangedBookingContact||Boolean(knownCustomer&&window.MyfntCustomers.nameKey(knownCustomer.name)===window.MyfntCustomers.nameKey($('#customerName').value)
    &&window.MyfntCustomers.phoneKey(knownCustomer.phone)===window.MyfntCustomers.phoneKey(canonicalPhone));
  const duplicates=originalContact?[]:window.MyfntCustomers.conflicts($('#customerName').value,canonicalPhone,knownCustomer?.id||'');
  let allowDuplicate=false;
  if(duplicates.length){
    const decision=await chooseExistingBookingCustomer(duplicates);
    if(decision.action==='cancel')return;
    if(decision.action==='link'){
      if(!linkBookingCustomer(decision.id)){await ozWarn('ملف العميل لم يعد موجودًا؛ حاول مجددًا.');return;}
    }else if(decision.action==='create'){
      // A separate customer gets a fresh customer ID and display number even if
      // their name AND phone are identical to an existing customer's.
      if(previous){await ozWarn('للحفاظ على سندات الحجز القديم، أنشئ حجزًا جديدًا لعميل مستقل بدل تبديل هوية حجز قائم.');return;}
      $('#bookingCustomerId').value='';allowDuplicate=true;
    }
  }
  let allocatedCustomerNo='';if(!($('#bookingCustomerId').value||previous?.customerId)&&window.MyfntLocal?.nextDisplaySequence){try{allocatedCustomerNo=await window.MyfntLocal.nextDisplaySequence('customer');}catch(error){await ozWarn(error.message||'تعذر حجز رقم العميل');return;}}
  // إذا لم يعدّل المستخدم بيانات الاتصال، فلا نعيد كتابة ملف العميل باسم لقطة حجز تاريخية.
  const customerInputName=unchangedBookingContact&&knownCustomer?knownCustomer.name:$('#customerName').value;
  const customerInputPhone=unchangedBookingContact&&knownCustomer?knownCustomer.phone:canonicalPhone;
  let prepared;try{prepared=window.MyfntCustomers.prepare(customerInputName,customerInputPhone,{selectedId:$('#bookingCustomerId').value,existingId:previous?.customerId,allowDuplicate,customerNo:allocatedCustomerNo});}
  catch(err){await ozWarn(err.message);return;}
  if(prepared.isNew){const gate=window.MyfntFeatureGate?.checkCount?.('clients_limit',window.MyfntCustomers.all?.().length??state.customers.length,{message:'تم بلوغ عدد العملاء المسموح في خطتك'});if(gate&&!gate.ok){await ozWarn(gate.message);return;}}
  const currentActor=window.OzanScope?.read?.(),currentActorName=window.OzanAuth?.data?.users?.find(u=>u.id===currentActor?.userId)?.name||'المستخدم المحلي';
  let allocatedBookingNo=previous?.bookingNo||'';if(!allocatedBookingNo&&window.MyfntLocal?.nextDisplaySequence){try{allocatedBookingNo=await window.MyfntLocal.nextDisplaySequence('booking');}catch(error){await ozWarn(error.message||'تعذر حجز رقم الحجز');return;}}
  const booking={ id, bookingNo:allocatedBookingNo||nextBookingNumber(), name:$("#customerName").value.trim(), phone:canonicalPhone, address:$("#bookingAddress").value.trim(), identityType:document.getElementById("bookingIdentityKind")?.value||"card", identityNumber:(document.getElementById("bookingIdentityNumber")?.value||"").trim(), date:$("#bookingDate").value, hasTime:!$("#bookingTimePanel").hidden, timeFrom:$("#bookingTimeFrom").value||"09:00", timeTo:$("#bookingTimeTo").value||"21:00", type:pkg?.name||"", packageId:pkg?.id||"", currency:appSettings().preferences?.currency||"YER", status, amount:Number($("#bookingAmount").value||0), paid:previous?Number(previous.paid):Number($("#bookingPaid").value||0), notes:$("#bookingNotes").value.trim(), adjustments:[...(previous?.adjustments||[]),...ozDraftAdjustments], annualRepeat:previous?Boolean(previous.annualRepeat):true,temporaryHours:Number($("#bookingTemporaryHours").value||24), temporaryExpiresAt:0, depositPending:false, depositRequired:0, depositPackageId:"", createdById:previous?.createdById||currentActor?.userId||'local', createdBy:previous?.createdBy||currentActorName, updatedById:currentActor?.userId||'local', updatedBy:currentActorName, createdAt:previous?.createdAt||Date.now(), updatedAt:Date.now(), syncStatus:'pending',
      customerId:prepared.customer.id,
      pricingSnapshot:(previous&&previous.packageId===pkg?.id)?(previous.pricingSnapshot||{packageId:previous.packageId,packageName:previous.type,listPrice:previous.amount,depositRequired:Number(previous.depositRequired||0),currency:previous.currency,source:'legacy-agreed-booking',effectiveAt:previous.createdAt}):{packageId:pkg?.id||'',packageName:pkg?.name||'',packageVersion:Number(pkg?.version)||1,listPrice:Number(pkg?packagePriceForDate(pkg,$("#bookingDate").value):0),depositRequired:Number(pkg?.deposit||0),currency:appSettings().preferences?.currency||'YER',source:'catalogue-at-create',effectiveAt:Date.now()}
    };
  // لقطة اسم العميل على هذا الحجز مستقلة عن الاسم الحالي في ملف العميل المشترك.
  booking.name=unchangedBookingContact?previous.name:prepared.customer.name;
  booking.phone=unchangedBookingContact?previous.phone:prepared.customer.phone;
  const beforeHistory=previous?JSON.parse(JSON.stringify(previous)):null;
  // Never silently reinterpret an already agreed financial amount in another currency.
  if(previous && (previous.currency||'YER')!==booking.currency){
    await ozWarn('عملة هذا الحجز مختلفة عن عملة الشركة الحالية. لا يمكن تعديل القيم المالية أو تحويل العملة تلقائيًا؛ راجع إعدادات الشركة وسجل الحجز.');
    return;
  }
  const requiredError=validateRequiredBookingFields(booking); if(requiredError){const fields={'اسم العميل':'customerName','رقم الهاتف':'customerPhone','التاريخ':'bookingDate','الباقة':'packageChips','المبلغ':'bookingAmount','المدفوع':'bookingPaid','الملاحظات':'bookingNotes','عنوان المناسبة':'bookingAddress','رقم البطاقة':'bookingIdentityNumber'};const key=Object.keys(fields).find(k=>requiredError.startsWith(k));if(!key||!window.MyfntFieldFeedback.report(fields[key],requiredError))await ozWarn(requiredError);return;}
  if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.bookingsMonthView){try{const [yy,mm]=booking.date.split('-').map(Number),sameDay=(await window.MyfntQuery.bookingsMonthView(yy,mm)).filter(x=>x.date===booking.date);for(const row of sameDay){const i=state.bookings.findIndex(x=>String(x.id)===String(row.id));if(i<0)state.bookings.push(row);else Object.assign(state.bookings[i],row);}}catch(error){console.warn('[lazy date validation]',error);await ozWarn('تعذر التحقق من حجوزات هذا التاريخ داخل قاعدة البيانات. حاول مرة أخرى.');return;}}
  const error=validateBookingDraft(booking,previous); if(error){const field=error.startsWith('اسم العميل')?'customerName':error.startsWith('اختر تاريخ')?'bookingDate':error.startsWith('رقم الهاتف')?'customerPhone':error.startsWith('أدخل مبلغ')?(!Number.isSafeInteger(booking.amount)||booking.amount<0?'bookingAmount':'bookingPaid'):error.startsWith('المدفوع')?'bookingPaid':error.startsWith('يجب أن يكون وقت')?'bookingTimeTo':error.startsWith('الباقة')?'packageChips':'';if(!field||!window.MyfntFieldFeedback.report(field,error))await ozWarn(error);return;}
  // «إلزام العربون» يعني دفع الحد الأدنى للتأكيد؛ دفع أكثر منه صحيح.
  const mandatory=!visitor&&Boolean(appSettings().bookingUi?.requireExactDeposit);
  if(mandatory){
    if(!pkg){window.MyfntFieldFeedback.report('packageChips','اختر الباقة أولًا لتحديد حد العربون الأدنى');return;}
    const requiredDeposit=(previous&&previous.packageId===pkg.id)?Number(previous.pricingSnapshot?.depositRequired??previous.depositRequired??pkg.deposit):Number(pkg.deposit);
    if(!Number.isSafeInteger(requiredDeposit)||requiredDeposit<0){await ozWarn(`عربون «${pkg.name}» غير صالح؛ صححه من إدارة الباقات`);return;}
    if(requiredDeposit>booking.amount){await ozWarn(`عربون «${pkg.name}» (${numberText(requiredDeposit)} ${currencyLabel(booking)}) أكبر من إجمالي الحجز (${numberText(booking.amount)} ${currencyLabel(booking)}). راجع سعر الباقة أو العربون.`);return;}
    // الباقة والحد المطلوب يتجمدان للحجوزات المؤقتة الموجودة حتى استكمال العربون.
    const sameDeposit=Boolean(previous?.depositPending && previous.packageId===pkg.id);
    const depositDue=sameDeposit?Number(previous.depositRequired):requiredDeposit;
    const unchangedPending=Boolean(sameDeposit&&previous.status==="pending"&&booking.status==="pending"&&Number(previous.paid)===booking.paid);
    if(depositDue>0 && booking.paid<depositDue){
      if(!unchangedPending){
        const choice=await ozAskDepositShortfall({packageName:pkg.name,required:depositDue,paid:booking.paid,currency:currencyLabel(booking)});
        if(choice!=="temporary"){
          if(choice==="edit"){$("#bookingPaid").focus();if($("#bookingPaid").value)$("#bookingPaid").select?.();}
          return;
        }
      }
      booking.status="pending";booking.depositPending=true;booking.depositRequired=depositDue;booking.depositPackageId=pkg.id;
      booking.temporaryHours=0;booking.temporaryExpiresAt=0; // حتى الوفاء بالعربون، لا مؤقت 24 ساعة مخفي.
    } else if(sameDeposit && status==='confirmed') {
      booking.status='confirmed';
    } else if(sameDeposit && status==='pending') {
      booking.status='pending';booking.depositPending=false;
    }
  }else if(previous?.depositPending&&booking.status==="pending"){
    booking.depositPending=true;booking.depositRequired=Number(previous.depositRequired)||0;booking.depositPackageId=previous.depositPackageId||previous.packageId;
    if(booking.paid>=booking.depositRequired){booking.status=status;booking.depositPending=false;}
  }
  if(Number(booking.pricingSnapshot?.depositRequired)===0){booking.depositPending=false;booking.depositRequired=0;}
  if(booking.status==="pending"&&!booking.depositPending){
    if(![12,24,48].includes(Number($("#bookingTemporaryHours").value))){window.MyfntFieldFeedback.report('temporaryDurationChips','اختر مدة الحجز المؤقت: 12 أو 24 أو 48 ساعة');return;}
    const changed=!previous||previous.status!=="pending"||Number(previous.temporaryHours)!==booking.temporaryHours||previous.depositPending;
    booking.temporaryExpiresAt=changed?Date.now()+booking.temporaryHours*3600000:Number(previous.temporaryExpiresAt||Date.now()+booking.temporaryHours*3600000);
  }
  // No-op: absolutely no database write, audit, outbox or notification.
  if(previous&&bookingContractFingerprint(previous)===bookingContractFingerprint(booking)){
    showToast('لا توجد تغييرات جديدة لحفظ الحجز');
    return;
  }
  const others=filterBookings(b=>b.id!==booking.id&&b.date===booking.date&&!["cancelled","archived"].includes(b.status)&&b.packageId!==booking.packageId);
  if(others.length){const detail=others.slice(0,3).map(b=>`• ${b.name}${b.hasTime?' — '+bookingTimeLabel(b):''}`).join('\n');if(!await ozConfirm(`يوجد ${others.length} حجز في هذا اليوم:\n${detail}\n\nهل تريد متابعة إضافة الحجز؟`,{title:"تنبيه بتكرار تاريخ المناسبة",confirmLabel:"متابعة الحجز"}))return;}
  setBookingSaving(true);
  if(submit){submit.disabled=true;submit.classList.add("is-busy");submit.setAttribute("aria-busy","true");submit.dataset.originalHtml=submit.innerHTML;submit.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> جارٍ حفظ الحجز...';}
  try{
    // Save immediately: browser paint is not a dependency of an IndexedDB commit.
    if(!navigator.onLine)booking.offlineQueued=true;
    const unchangedCustomer=window.MyfntCustomers.byId(prepared.customer.id);
    // Check the canonical customer record, NOT a historical name/phone snapshot on this booking.
    // A booking may intentionally preserve the contact as it was at signing.
    const sameContact=Boolean(unchangedCustomer&&window.MyfntCustomers.nameKey(unchangedCustomer.name)===window.MyfntCustomers.nameKey(prepared.customer.name)
      &&window.MyfntCustomers.phoneKey(unchangedCustomer.phone)===window.MyfntCustomers.phoneKey(prepared.customer.phone));
    const conflictAtCommit=sameContact?[]:window.MyfntCustomers.conflicts(prepared.customer.name,prepared.customer.phone,prepared.customer.id);
    if(conflictAtCommit.length&&!prepared.allowDuplicate){await ozWarn('يوجد عميل بنفس الاسم والهاتف؛ أعد اختيار ملف العميل أو إنشاء ملف مستقل.');return;}
    if(prepared.allowDuplicate&&conflictAtCommit.some(c=>!duplicates.some(approved=>approved.id===c.id))){await ozWarn('تغيّر دليل العملاء أثناء تأكيد العميل؛ أعد محاولة الحفظ.');return;}
    if(previous&&prepared.customer.id!==previous.customerId&&paymentsForBooking(previous.id).length>0){
      await ozWarn('لا يمكن تغيير ملف عميل حجز لديه سندات مالية. أنشئ حجزًا جديدًا حفاظًا على ارتباط السندات.');return;
    }
    if(!prepared.isNew&&!window.MyfntCustomers.byId(prepared.customer.id)){await ozWarn('ملف العميل المحدد لم يعد موجودًا؛ أعد اختيار العميل.');return;}
    // Customer chooser and optional confirmation are asynchronous; guard a second time.
    if(bookingFormIsStale(id,bookingById(id))){
      await ozWarn('حدث تعديل على الحجز أثناء انتظار التأكيد. لم تُكتب بياناتك؛ افتح الحجز مجددًا للمراجعة.');
      return;
    }
    // Revalidate after asynchronous duplicate/customer confirmations. A stale
    // form must never attach a different selection to the original booking.
    if(creationDetails){try{const fresh=mfCreationCommitDraft();if(JSON.stringify(fresh)!==JSON.stringify(creationDetails)||booking.date!==fresh.date||booking.currency!==fresh.currency||window.MyfntLocal.toMinor(booking.amount)!==window.MyfntLocal.toMinor(Number($('#bookingAmount').value||0)))throw Error('تغيرت تفاصيل الحجز أثناء التأكيد.');}catch(e){await ozWarn(e.message||'راجع التفاصيل');return;}}
    const i=bookingRepository()?.indexOf?.(id)??allBookings().findIndex(b=>b.id===id),beforeSave=i>=0?allBookings()[i]:null;
    const bookingAuditEvent=createBookingHistoryEvent(i>=0?'update':'create',i>=0?'تعديل بيانات الحجز':'إنشاء الحجز',
      beforeHistory?{before:beforeHistory,after:booking}:{after:booking});
    let initialReceipt=null;
    if(!previous&&booking.paid>0){
      const txGate=window.MyfntFeatureGate?.checkCount?.('transactions_limit',allPayments().filter(r=>r?.status!=='voided').length,{message:'تم بلوغ عدد الحركات المالية المسموح في خطتك'});if(txGate&&!txGate.ok){await ozWarn(txGate.message);return;}
      // The customer record is committed alongside booking, receipt and audit.
      try{
        if(!window.MyfntFinance?.commitBookingCustomer)throw Error('وحدة معاملات العميل غير محمّلة؛ لم يُحفظ الحجز.');
        const actor=window.OzanScope?.read?.();
        initialReceipt={id:uid('r'),receiptNo:(window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('receipt'):window.MyfntFinance.nextReceiptNumber()),movementNo:(window.MyfntLocal?.nextDisplaySequence?await window.MyfntLocal.nextDisplaySequence('movement'):window.MyfntFinance.nextMovementNumber()),bookingId:booking.id,customerId:booking.customerId,
          direction:'in',amount:booking.paid,date:isoDate(new Date()),method:'cash',reference:'',tag:'',
          note:'دفعة أولية عند إنشاء الحجز',source:'initial',status:'active',createdAt:Date.now(),
          createdById:actor?.userId||'local',createdBy:window.OzanAuth?.data?.users?.find(u=>u.id===actor?.userId)?.name||'المستخدم المحلي'};
        await window.MyfntFinance.commitBookingCustomer(booking,prepared.customer,initialReceipt,{allowCustomerDuplicate:prepared.allowDuplicate,auditEvent:bookingAuditEvent,creationDetails});
      }catch(error){setBookingSaving(false);await ozWarn(error.message||'تعذر حفظ الحجز والعربون بصورة متسقة. راجع مساحة التخزين.');return;}
    }else{
      try{await window.MyfntFinance.commitBookingCustomer(booking,prepared.customer,null,{allowCustomerDuplicate:prepared.allowDuplicate,auditEvent:bookingAuditEvent,creationDetails});}
      catch(error){setBookingSaving(false);await ozWarn(error.message||'تعذر حفظ العميل والحجز معًا؛ لم يعتمد التعديل.');return;}
    }
    markBookingPending(booking);recordBookingHistoryEvent(booking.id,bookingAuditEvent); // سند العربون الأولي يظهر مرة واحدة عبر payments؛ لا ننشئ حدثًا محليًا ثانيًا.
    for(const change of ozDraftAdjustments)recordBookingHistory(booking.id,change.kind==="add"?"amount-add":"amount-discount",`${change.kind==="add"?"إضافة":"خصم"} ${numberText(change.value)} ${currencyLabel(booking)} — ${change.reason}`,change);
    // commitBookingCustomer() already committed booking/customer/payment atomically to IndexedDB.
    mfCreationDispose();ozDraftAdjustments=[];renderDraftAdjustments();
    state.selectedDate=booking.date;state.hasExplicitDateSelection=false;state.viewDate=startOfMonth(parseIso(booking.date));state.viewFilter="date";
    // Hide the saving state before the booking window starts its close animation.
    // This prevents the busy layer and success window from being visible together.
    setBookingSaving(false);closeWindow("bookingWindow",{skipHistory:true});
    // RC90: قاعدة البيانات اعتُمدت بالفعل؛ دع إغلاق النموذج يرسم إطارًا سلسًا،
    // ثم حدّث التقويم والبطاقات والتنبيهات مرة واحدة دون احتجاز نقرة الحفظ.
    window.MyfntRenderScheduler.request("calendar","filters","bookings","notifications");
    requestAnimationFrame(()=>checkUpcomingReminders());
    if(i>=0){ if(state.activeBookingId===id&&state.windowStack.includes("previewWindow"))openPreview(booking);showToast("تم تحديث الحجز");window.OzanSounds?.play("save"); }
    else{ window.OzanSounds?.play("booking");await new Promise(resolve=>setTimeout(resolve,240));openSuccessWindow(booking); }
    // Fires for both a newly created booking and the first successful edit, not for failed validation/storage.
    document.dispatchEvent(new CustomEvent('ozan:booking-saved',{
      detail:{id:booking.id,kind:i>=0?'update':'create',awaitCommittedCommunication:Boolean(creationDetails),customerId:prepared.customer?.id||booking.customerId||'',customerCreated:Boolean(i<0&&prepared.isNew),paymentId:initialReceipt?.id||'',userId:window.OzanScope?.read()?.userId||null,userName:currentActorName,companyId:window.OzanScope?.read()?.companyId||null}
    }));
  } finally { setBookingSaving(false);if(submit){submit.disabled=false;submit.classList.remove("is-busy");submit.removeAttribute("aria-busy");if(submit.dataset.originalHtml){submit.innerHTML=submit.dataset.originalHtml;delete submit.dataset.originalHtml;}} }
  }catch(error){
    console.error('[Myfnt booking save]',error);
    const message=String(error?.message||'تعذر حفظ الحجز محليًا');
    await ozWarn(message+' — لم يتم اعتماد الحفظ. لا تمسح بيانات المتصفح.');
  }finally{ozBookingSubmitBusy=false;mfBookingUpdateSaveState();}
}
function findNextAvailable(startValue){
  const d=parseIso(startValue||isoDate(new Date()));
  for(let i=0;i<365;i++){ const v=isoDate(d); if(activeBookingsOnDate(v,$("#bookingId").value).length===0) return v; d.setDate(d.getDate()+1); }
  return startValue;
}

function previewContactActions(normalizedPhone){
  const p=String(normalizedPhone||""); if(!p) return "";
  return `<span class="preview-contact-actions" aria-label="إجراءات الهاتف"><a href="tel:${escapeHtml(p)}" title="اتصال" aria-label="اتصال"><i class="fa-solid fa-phone"></i></a><a href="sms:${escapeHtml(p)}" title="رسالة نصية" aria-label="رسالة نصية"><i class="fa-solid fa-message"></i></a><a href="https://api.whatsapp.com/send?phone=${encodeURIComponent(p)}" target="_blank" rel="noopener" title="واتساب" aria-label="واتساب"><i class="fa-solid fa-comments"></i></a></span>`;
}
function bookingPhonePreviewModel(value){
  const normalized=window.MyfntPhone?.digits?.(value)||normalizePhone(value||"");
  if(!normalized) return Object.freeze({normalized:"",display:"",actions:""});
  const display=window.MyfntPhone?.display?.(normalized)||normalized;
  return Object.freeze({normalized,display,actions:previewContactActions(normalized)});
}
// Canonical sync status comes from IndexedDB, never an optimistic UI label.
async function refreshBookingSyncPreview(booking,element){
  const local=window.MyfntLocal;
  if(!element)return;if(!local){element.querySelector('[data-booking-sync-label]').textContent='محلي فقط';element.querySelector('[data-booking-sync-detail]').textContent='محرك المزامنة غير متصل.';return;}
  try{
    const [canonicalId,commands,issues]=await Promise.all([
      local.uuidFor('bookings',booking.id),local.queue({includeTerminal:true}),local.conflicts({status:'open'})
    ]);
    if(!element.isConnected||String(state.activeBookingId)!==String(booking.id))return;
    const same=r=>r.entity_type==='bookings'&&[canonicalId,String(booking.id)].includes(String(r.entity_id||r.legacy_id||''));
    const conflicts=issues.filter(same),related=commands.filter(same).sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||'')));
    const item=related.find(x=>['conflict','failed','pending','sending'].includes(x.status));
    let label='محلي فقط — الخادم غير متصل',detail='البيانات محفوظة على هذا الجهاز. لم يثبت اعتمادها على Laravel.';
    if(Number(booking.serverVersion||0)>0&&String(booking.syncStatus||'')==='synced'){label='متزامن مع الخادم';detail='آخر إصدار مؤكد على الخادم: '+Number(booking.serverVersion);}
    if(item){label=({pending:'بانتظار الإرسال',sending:'جارٍ الإرسال',failed:'فشل الإرسال',conflict:'تعارض مزامنة'})[item.status];detail=item.last_error||'يمكن مراجعة حالة الإرسال من مركز المزامنة.';}
    if(conflicts.length){label='تعارض يحتاج مراجعة';detail=conflicts.map(x=>x.error||'اختلاف بين نسختي الحجز').join(' | ').slice(0,420);}
    element.querySelector('[data-booking-sync-label]').textContent=label;
    element.querySelector('[data-booking-sync-detail]').textContent=detail;
    const action=element.querySelector('[data-booking-sync-action]');
    action.hidden=!(conflicts.length||item?.status==='failed'||item?.status==='conflict');
  }catch(err){if(element.isConnected){element.querySelector('[data-booking-sync-label]').textContent='تعذر التحقق من حالة المزامنة';element.querySelector('[data-booking-sync-detail]').textContent=String(err.message||err).slice(0,240);}}
}
// RC110: Use company reminder policy, not a fixed always-visible unpaid alert.
// A configured 10-day window wins over a 5-day window; explicit empty rules
// mean the user disabled in-app reminders and suppress this preview action.
function bookingUnpaidPreviewWindowDays(){
 const cfg=appSettings(),rules=cfg.alertTemplates;
 if(Array.isArray(rules)){
  const days=rules.filter(r=>r&&r.enabled!==false&&r.direction!=='after'&&(!r.channels||r.channels.includes('inApp')))
    .map(r=>Number(r.unit==='hours'?Number(r.value)/24:r.unit==='minutes'?Number(r.value)/1440:r.value))
    .filter(v=>Number.isInteger(v)&&(v===10||v===5));
  return days.length?Math.max(...days):0;
 }
 const days=(Array.isArray(cfg.reminders)?cfg.reminders:[]).map(Number).filter(v=>v===10||v===5);
 return days.length?Math.max(...days):0;
}
function syncCancelledPreviewActions(booking){
 const cancelled=String(booking?.status||'')==='cancelled';
 const ids=['previewConfirmBtn','previewTrashBtn','previewEditBtn','previewReceiptBtn','previewJpgBtn','previewInvoiceBtn'];
 for(const id of ids){const button=document.getElementById(id);if(!button)continue;
   if(cancelled){button.hidden=true;button.disabled=true;button.setAttribute('aria-hidden','true');}
   else if(id!=='previewConfirmBtn'){button.hidden=false;button.disabled=false;button.removeAttribute('aria-hidden');}
 }
 const restore=document.getElementById('previewRestoreBtn');
 if(restore){restore.hidden=!cancelled;restore.disabled=!cancelled;restore.setAttribute('aria-hidden',String(!cancelled));}
 const ics=document.getElementById('ozExportIcs');if(ics)ics.hidden=cancelled;
}
function openPreview(booking){
  if(!booking) return;
  state.activeBookingId=booking.id;
  renderBookingHistory(booking.id);
  const title=$("#previewTitle"); if(title) title.textContent=booking.isVisitorSample?"معاينة حجز تجريبي":"معاينة الحجز";
  const status=STATUS[booking.status]||STATUS.confirmed;
  const remain=remainingFor(booking), diff=daysFromToday(booking.date), season=isSeasonDate(booking.date);
  const contact=bookingPhonePreviewModel(booking.phone);
  const rows=[
    ["hash","رقم الحجز",`<span class="mf-booking-no-inline">#${escapeHtml(bookingNumberFor(booking))}<small class="mf-booking-version" title="إصدار الحجز التجاري المؤكد في Laravel"><i class="fa-solid ${Number(booking.serverVersion||0)>0?'fa-cloud-arrow-up':'fa-clock'}" aria-hidden="true"></i> ${Number(booking.serverVersion||0)>0?'إصدار '+Number(booking.serverVersion):'بانتظار اعتماد الخادم'}</small></span>`,true,true],
    ["id-card","رقم العميل",`#${escapeHtml(window.MyfntCustomers?.byId(booking.customerId)?.customerNo||"—")}`,false],
    contact.normalized?["phone","الهاتف",`<span class="preview-phone-line"><b dir="ltr">${escapeHtml(contact.display)}</b>${contact.actions}</span>`,true]:null,
    booking.address?["fa-location-dot","عنوان المناسبة",booking.address]:null,
    String(booking.identityNumber||" ").trim()?["fa-id-card",booking.identityType==="passport"?"رقم جواز السفر":"رقم البطاقة الشخصية",String(booking.identityNumber).trim()]:null,
    booking.hasTime?["fa-clock","وقت المناسبة",bookingTimeLabel(booking)]:null,
    ["fa-clock","الأيام المتبقية",diff===0?"اليوم":diff>0?`${en(diff)} يوم`:`منذ ${en(Math.abs(diff))} يوم`],
    ["fa-star","الموسم",season?(appSettings().season.name||"موسم"):"غير موسم"],
    Number(booking.amount)>0?["fa-money-bill-wave","الإجمالي",`${numberText(booking.amount)} ${currencyLabel(booking)}`]:null,
    Number(booking.paid)>0?["fa-wallet","المدفوع",`${numberText(booking.paid)} ${currencyLabel(booking)}`]:null,
    Number(booking.amount)>0?["fa-coins","المتبقي",`${numberText(remain)} ${currencyLabel(booking)}`]:null,
    [status.icon,"الحالة",status.label],
    ["fa-message","التأكيد اليدوي",(booking.manualMessageAttempts||[]).length?`تم فتح تطبيق الإرسال (${en(booking.manualMessageAttempts.length)} مرة)` : "لم يُفتح تطبيق الإرسال"],
    booking.status==="pending"?["fa-hourglass-half",booking.depositPending?"استكمال العربون":"مدة المؤقت",temporaryRemainingText(booking)]:null,
    ["fa-clock-rotate-left","آخر تعديل",formatAuditTimestamp(booking.updatedAt)],
    ["fa-user-pen","إنشاء بواسطة",booking.createdBy||"المستخدم المحلي"],
    booking.notes?["fa-note-sticky","ملاحظات",booking.notes,false,false,true]:null
  ].filter(Boolean);
  // اسم الحقل في سطر مستقل فوق القيمة، والأيقونة مع الاسم في الصف نفسه.
  const details=rows.map(r=>`<div class="preview-row oz-preview-row ${r[5]?"preview-row--full":""}"><span class="oz-preview-row__label">${r[4]?`<i class="fa-solid fa-hashtag"></i>`:`<i class="fa-solid ${r[0]==="phone"?"fa-phone":r[0]}"></i>`}<span>${escapeHtml(r[1])}</span></span><strong>${r[3]?r[2]:escapeHtml(en(r[2]))}</strong></div>`).join("");
  const review=[];
  if(!['cancelled','archived'].includes(booking.status)&&!contact.normalized)review.push('<button type="button" class="oz-preview-tip" data-oz-tip="phone"><i class="fa-solid fa-phone-slash"></i> لا يوجد رقم هاتف — أضف رقم التواصل <i class="fa-solid fa-chevron-left"></i></button>');
  if(!['cancelled','archived'].includes(booking.status)&&Number(booking.amount||0)<=0)review.push('<button type="button" class="oz-preview-tip" data-oz-tip="amount"><i class="fa-solid fa-coins"></i> لم يُحدد مبلغ الحجز — أضف المبلغ <i class="fa-solid fa-chevron-left"></i></button>');
  else if(remain>0&&['pending','confirmed'].includes(booking.status)&&diff>=0&&diff<=bookingUnpaidPreviewWindowDays()&&bookingUnpaidPreviewWindowDays()>0)review.push('<button type="button" class="oz-preview-tip" data-oz-tip="receipt"><i class="fa-solid fa-wallet"></i> مبلغ غير مسدد — إضافة دفعة <i class="fa-solid fa-chevron-left"></i></button>');
  const expiredBadge=diff<0?'<span class="oz-preview-ended"><i class="fa-solid fa-calendar-check"></i> مناسبة سابقة</span>':'';
  const adjustmentNote=(booking.adjustments||[]).map(x=>`<div class="oz-adjustment-line"><i class="fa-solid ${x.kind==="discount"?"fa-tag":"fa-circle-plus"}"></i><span>${x.kind==="discount"?"سبب الخصم":"سبب الإضافة"}: ${escapeHtml(x.reason||"غير محدد")}</span><b>${x.kind==="discount"?"−":"+"}${numberText(x.value)} ${currencyLabel(booking)}</b></div>`).join("");
  $("#previewContent").dataset.myfntBookingId=String(booking.id);
  $("#previewContent").innerHTML=`<div class="preview-date-hero preview-date-hero--clean"><strong>${escapeHtml(formatAppDate(booking.date))}</strong>${expiredBadge}<span class="preview-date-hero__hijri"><i class="fa-solid fa-moon"></i>${escapeHtml(formatHijriDate(booking.date))}</span><div class="preview-hero-person"><i class="fa-solid fa-user"></i><div><b>${escapeHtml(booking.name||"بدون اسم")}</b><small>${escapeHtml(booking.type||"بدون باقة")}</small></div></div></div><div class="preview-grid preview-grid--pairs">${details}</div>${adjustmentNote?`<section class="oz-adjustment-reasons"><h3><i class="fa-solid fa-receipt"></i> تفاصيل الخصم والإضافة</h3>${adjustmentNote}</section>`:""}${review.length?`<div class="oz-preview-tips">${review.join("")}</div>`:""}`;
  // The preview only describes verified sync evidence. Never repair financial conflicts automatically.
  window.MyfntSyncBadges?.schedule?.();
  syncPreviewConfirmButton(booking);
  syncCancelledPreviewActions(booking);
  if(state.windowStack.at(-1)==="notificationsWindow"||state.windowStack.at(-1)==="searchWindow")switchWindow("previewWindow");else openWindow("previewWindow");
  window.MyfntCatalogRuntime?.showPreview?.(booking);
  window.MyfntCatalogEditorRuntime?.preview?.(booking);
}
// RC109: synchronous button reconciliation, including a deposit confirmation that
// happens in the financial modal before a full preview re-render is possible.
function syncPreviewConfirmButton(booking){
 const btn=$("#previewConfirmBtn");if(!btn)return;
 const isPending=Boolean(booking&&booking.status==='pending');
 btn.hidden=!isPending;btn.disabled=!isPending;
 btn.setAttribute('aria-hidden',String(!isPending));
 btn.closest('.window-actions')?.classList.toggle('has-confirm',isPending);
}
document.addEventListener('myfnt:finance-changed',event=>{
 const id=String(event?.detail?.bookingId||'');
 if(id&&id===String(state.activeBookingId||'')){
  const row=bookingById(id);
  if(row){const current={...row,status:String(event.detail.bookingStatus||row.status)};syncPreviewConfirmButton(current);syncCancelledPreviewActions(current);}
 }
});
let ozBookingConfirmBusy=false;
async function confirmActiveBooking(){
  if(ozBookingConfirmBusy)return;
  const b=bookingById(state.activeBookingId);if(!b||b.status!=='pending')return;
  if(window.MyfntAccess?.requireWrite?.()||window.OzanPermissions?.denied?.('bookings.write'))return;
  if(appSettings().bookingUi?.requireExactDeposit&&b.depositPending&&Number(b.paid)<Number(b.depositRequired)){
    await ozWarn(`لا يمكن تأكيد هذا الحجز قبل استكمال العربون. المتبقي ${numberText(Number(b.depositRequired)-Number(b.paid))} ${currencyLabel(b)}. أضف دفعة أو عدّل الحجز أولًا.`);
    return;
  }
  ozBookingConfirmBusy=true;
  const before=structuredClone(b),cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey();
  try{
    b.status='confirmed';b.depositPending=false;b.temporaryExpiresAt=0;b.updatedAt=Date.now();
    const event=createBookingHistoryEvent('confirm','تأكيد الحجز',{before,after:b});
    try{
      if(!window.MyfntLocal?.updateBookingStatus)throw Error('قاعدة بيانات الحجوزات غير جاهزة');
      await window.MyfntLocal.updateBookingStatus(b.id,b.status,{expectedStatus:before.status,auditEvent:event});
    }catch(error){
      for(const key of Object.keys(b))if(!Object.hasOwn(before,key))delete b[key];Object.assign(b,before);
      await ozWarn('تعذر تأكيد الحجز في التخزين المحلي؛ لم يُعتمد التغيير. '+(error?.message||''));
      return;
    }
    syncPreviewConfirmButton(b);
    try{saveBookings({dates:[before.date,b.date],owner:cacheOwner});}catch(error){console.warn('[booking confirm cache]',error);}
    try{recordBookingHistoryEvent(b.id,event);}catch(error){console.warn('[booking confirm history]',error);}
    try{window.MyfntRenderScheduler.request("calendar","bookings","notifications");openPreview(b);}catch(error){console.error('[booking confirm repaint]',error);}
    showToast('تم تأكيد الحجز');
  }finally{ozBookingConfirmBusy=false;}
}
function askCancellationSettlement(booking){
 return new Promise(resolve=>{
  const paid=Math.max(0,Number(booking?.paid||0));
  let overlay=document.getElementById('bookingCancelSettlement');
  if(!overlay){overlay=document.createElement('div');overlay.id='bookingCancelSettlement';overlay.className='mf-cancel-settlement';overlay.hidden=true;overlay.innerHTML=`<div class="mf-cancel-settlement__card" role="dialog" aria-modal="true" aria-labelledby="cancelSettleTitle"><div class="mf-cancel-settlement__icon"><i class="fa-solid fa-triangle-exclamation"></i></div><h3 id="cancelSettleTitle">إلغاء الحجز والتعامل مع الدفعات</h3><p class="mf-cancel-settlement__intro"></p><div class="mf-cancel-settlement__options"><button type="button" data-cancel-settle="refund" class="mf-cancel-choice mf-cancel-choice--refund"><i class="fa-solid fa-money-bill-transfer"></i><span><strong>تسجيل حركة صرف</strong><small>إرجاع إجمالي المبلغ المقبوض وتصفير رصيد الحجز</small></span></button><button type="button" data-cancel-settle="keep" class="mf-cancel-choice"><i class="fa-solid fa-hand-holding-dollar"></i><span><strong>إلغاء بدون حركة صرف</strong><small>استخدم هذا الخيار إذا كان العربون أو المبلغ المدفوع غير مسترد</small></span></button></div><button type="button" class="secondary-btn mf-cancel-settlement__close" data-cancel-settle="abort">تراجع</button></div>`;document.body.appendChild(overlay);}
  const intro=overlay.querySelector('.mf-cancel-settlement__intro'),refund=overlay.querySelector('[data-cancel-settle="refund"]');
  if(intro)intro.innerHTML=paid>0?`إجمالي الرصيد المقبوض المرتبط بالحجز حاليًا <b>${numberText(paid)} ${escapeHtml(currencyLabel(booking))}</b>. اختر كيف تريد معالجة هذا الرصيد قبل نقل الحجز إلى المهملات.`:'لا توجد دفعات صافية مرتبطة بهذا الحجز. يمكنك إلغاء الحجز بدون إنشاء حركة صرف.';
  if(refund){refund.disabled=paid<=0;refund.classList.toggle('is-disabled',paid<=0);}
  overlay.hidden=false;document.body.classList.add('has-system-dialog');
  const finish=value=>{overlay.hidden=true;document.body.classList.remove('has-system-dialog');overlay.removeEventListener('click',click);document.removeEventListener('keydown',key,true);resolve(value);};
  const click=e=>{const b=e.target.closest('[data-cancel-settle]');if(b&&!b.disabled)finish(b.dataset.cancelSettle);else if(e.target===overlay)finish('abort');};
  const key=e=>{if(e.key==='Escape'){e.preventDefault();finish('abort');}};
  overlay.addEventListener('click',click);document.addEventListener('keydown',key,true);
 });
}
let ozBookingCancellationBusy=false;
async function trashActiveBooking(){
  if(ozBookingCancellationBusy)return;
  const id=state.activeBookingId;if(!id)return;const b=bookingById(id);if(!b||!['pending','confirmed'].includes(b.status))return;
  if(window.MyfntAccess?.requireWrite?.()||window.OzanPermissions?.denied?.('bookings.write'))return;
  ozBookingCancellationBusy=true;
  try{
    const decision=await askCancellationSettlement(b);if(decision==='abort')return;
    const cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey(),before=structuredClone(b),after={...before,status:'cancelled',paid:decision==='refund'?0:before.paid,
      cancellationSettlement:decision,cancellationReason:decision==='keep'?'اختار مسؤول الحجز عدم رد المبلغ المدفوع عند الإلغاء':'',updatedAt:Date.now()};
    const label=decision==='refund'?'إلغاء الحجز ورد المدفوع في معاملة واحدة':'إلغاء الحجز دون حركة صرف · اختيار المسؤول الاحتفاظ بالمبلغ';
    const event=createBookingHistoryEvent('cancel',label,{before,after});
    try{
      if(decision==='refund'&&Number(b.paid)>0){
        if(typeof window.MyfntFinance?.cancelBookingWithRefund!=='function')throw Error('محرك الصرف والإلغاء الذري غير متوفر.');
        await window.MyfntFinance.cancelBookingWithRefund(b,event);
      }else{
        b.status='cancelled';b.updatedAt=Date.now();b.cancellationSettlement='keep';b.cancellationReason='اختار مسؤول الحجز عدم رد المبلغ المدفوع عند الإلغاء';
        if(!window.MyfntLocal?.updateBookingStatus)throw Error('مخزن الحجوزات غير جاهز');
        await window.MyfntLocal.updateBookingStatus(b.id,b.status,{expectedStatus:before.status,auditEvent:event});
      }
    }catch(error){
      // في حالة رد العربون، وحدة المالية تسترجع RAM؛ هذا الإسناد يؤكد التراجع أيضًا لمسار الإلغاء دون صرف.
      for(const key of Object.keys(b))if(!Object.hasOwn(before,key))delete b[key];Object.assign(b,before);
      await ozWarn('تعذر اعتماد الإلغاء أو الصرف؛ لم تُعتمد أي حركة جديدة. '+(error?.message||''));return;
    }
    try{saveBookings({dates:[before.date,b.date],owner:cacheOwner});}catch(shadowError){console.warn('[booking cancel cache refresh]',shadowError);}
    try{recordBookingHistoryEvent(b.id,event);}catch(error){console.warn('[booking cancel history]',error);}
    try{closeWindow('previewWindow');window.MyfntRenderScheduler.request('calendar','bookings','notifications');}catch(error){console.error('[booking cancel repaint]',error);}
    showToast(decision==='refund'?'تم صرف المدفوع وإلغاء الحجز معًا':'تم إلغاء الحجز دون صرف');
  }finally{ozBookingCancellationBusy=false;}
}
async function openBookingPhoneField(booking){
 if(!booking)return;await openBookingForm(booking);
 if(String($("#bookingId")?.value||'')!==String(booking.id)||!$('#bookingWindow')?.classList.contains('is-open'))return;
 const phone=$("#customerPhone");if(!phone)return;
 requestAnimationFrame(()=>setTimeout(()=>{
  phone.scrollIntoView({behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?"auto":"smooth",block:"center"});
  phone.focus({preventScroll:true});if(phone.value)phone.select();
 },190));
}
function editActiveBooking(){ const b=bookingById(state.activeBookingId); if(!b)return;
 if(['cancelled','archived'].includes(b.status)){showToast('الحجز ملغى؛ استعد الحجز أولًا قبل تعديله','warning');return;}
 openBookingForm(b);
}
// Deep links for actionable notifications: open the exact field without saving
// or silently selecting a package or overriding a fixed company price.
async function openBookingAttentionField(booking,action){
 if(!booking)return;
 if(['cancelled','archived'].includes(booking.status)){openPreview(booking);showToast('استعد الحجز أولًا قبل إجراء تعديل','warning');return;}
 if(action==='phone')return openBookingPhoneField(booking);
 if(action==='receipt'){openPreview(booking);openReceipt();return;}
 await openBookingForm(booking);
 if(String($('#bookingId')?.value||'')!==String(booking.id)||!$('#bookingWindow')?.classList.contains('is-open'))return;
 requestAnimationFrame(()=>setTimeout(()=>{
  if(action==='package'){
   const chip=document.querySelector('#packageChips .smart-chip:not([disabled])');
   const target=chip||document.getElementById('packageChips');
   target?.scrollIntoView?.({behavior:'smooth',block:'center'});target?.focus?.({preventScroll:true});
  }else if(action==='amount'){
   const amount=document.getElementById('bookingAmount');
   amount?.scrollIntoView?.({behavior:'smooth',block:'center'});
   if(typeof isFixedBookingPrice==='function'&&isFixedBookingPrice())showFixedPriceDialog();
   else {amount?.focus?.({preventScroll:true});amount?.select?.();}
  }
 },190));
}
function activeReceiptBooking(){return bookingById($("#receiptBookingId").value);}
function renderReceiptBookingSummary(b){
 const sum=$("#receiptBookingSummary"),history=$("#receiptPaymentHistory");
 if(!b){sum.textContent="اختر حجزًا من البحث أولًا";history.replaceChildren();return;}
 const eventDate=String(b.date||'');
 const parsedEvent=/^\d{4}-\d{2}-\d{2}$/.test(eventDate)?new Date(`${eventDate}T12:00:00`):null;
 const validEvent=parsedEvent&&!Number.isNaN(parsedEvent.getTime());
 const dayName=validEvent?new Intl.DateTimeFormat('ar-YE-u-nu-latn',{weekday:'long'}).format(parsedEvent):'';
 const today=new Date();
 const dayDifference=validEvent?Math.round((Date.UTC(parsedEvent.getFullYear(),parsedEvent.getMonth(),parsedEvent.getDate())-Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()))/86400000):null;
 const relativeDay=dayDifference===null?'':dayDifference===0?'اليوم':dayDifference===1?'غدًا':dayDifference===-1?'أمس':dayDifference>0?`بعد ${dayDifference} يوم`:`منذ ${Math.abs(dayDifference)} يوم`;
 const pkg=packageById(b.packageId);
 const packageIcon=/^fa-[a-z0-9-]+$/.test(pkg?.icon||'')?pkg.icon:'fa-box-open';
 const eventDescription=[b.type||pkg?.name||'مناسبة',eventDate,dayName,relativeDay].filter(Boolean).join(' · ');
 const customerPhone=b.phone?`<small class="oz-receipt-customer-phone" dir="ltr"><i class="fa-solid fa-phone" aria-hidden="true"></i> ${escapeHtml(String(b.phone))}</small>`:'';
 sum.innerHTML=`<strong><i class="fa-solid fa-circle-user"></i> ${escapeHtml(b.name)} · #${escapeHtml(String(bookingNumberFor(b)))}</strong>${customerPhone}<div class="mf-receipt-event-row"><span><i class="fa-solid fa-calendar-day" aria-hidden="true"></i> ${escapeHtml(eventDate)} ${escapeHtml(dayName)}</span><span><i class="fa-solid ${escapeHtml(packageIcon)}" aria-hidden="true"></i> ${escapeHtml(b.type||pkg?.name||"مناسبة")}</span>${relativeDay?`<span>${escapeHtml(relativeDay)}</span>`:""}</div><div class="oz-receipt-stats"><span><small>إجمالي الحجز</small><b>${numberText(b.amount)} ${currencyLabel(b)}</b></span><span><small>المدفوع</small><b>${numberText(b.paid)} ${currencyLabel(b)}</b></span><span><small>المتبقي</small><b>${numberText(remainingFor(b))} ${currencyLabel(b)}</b></span></div>`;
 const insurance=window.MyfntSecurityDepositPolicy?.liability(paymentsForBooking(b.id,{activeOnly:true}),b.id);
 if(insurance?.held>0){const extra=document.createElement('p');extra.className='mf-form-help';extra.textContent=`تأمين محتجز (خارج مدفوع الحجز): ${numberText(insurance.outstanding)} ${currencyLabel(b)} · المقبوض ${numberText(insurance.held)} · المسوّى ${numberText(insurance.refunded+insurance.forfeited)}`;sum.appendChild(extra);}
 const records=paymentsForBooking(b.id,{activeOnly:true}).sort((a,b)=>Number(b.createdAt||0)-Number(a.createdAt||0));
 history.innerHTML=`<strong>سجل الدفعات (${en(records.length)})</strong>${Number(b.paid)>records.reduce((n,r)=>n+window.MyfntSecurityDepositPolicy.bookingDelta(r),0)?`<div>الدفعة عند الحجز: ${numberText(Number(b.paid)-records.reduce((n,r)=>n+window.MyfntSecurityDepositPolicy.bookingDelta(r),0))}</div>`:""}${records.map(r=>`<div>${escapeHtml(r.date||"—")} · ${numberText(r.amount)} ${currencyLabel(b)} ${r.note?`· ${escapeHtml(r.note)}`:""}</div>`).join("")||"<small>لا توجد سندات إضافية</small>"}`;
}
function chooseReceiptBooking(id){
 const b=bookingById(id);if(!b)return;
 clearTimeout(window.__ozReceiptSearchTimer);
 $("#receiptBookingId").value=b.id;$("#receiptBookingSearch").value=`${b.name} · #${bookingNumberFor(b)}`;$("#receiptSuccessNote").hidden=true;
 $("#receiptBookingResults").hidden=true;$("#receiptBookingSearch").setAttribute("aria-expanded","false");
 $("#receiptAmount").value="";$("#receiptAmountWords").textContent="أدخل المبلغ";$("#receiptNote").value=`دفعة على الحجز${b.hasTime?" — "+bookingTimeLabel(b):""}`;
 const related=$("#receiptAdjustmentSummary");if(related){const lines=(b.adjustments||[]).map(x=>`<div class="oz-draft-adjustment"><span>${x.kind==="discount"?"خصم":"إضافة"}: ${escapeHtml(x.reason)}</span><b>${numberText(x.value)} ${currencyLabel(b)}</b></div>`).join("");related.innerHTML=lines;related.hidden=!lines;}
 renderReceiptBookingSummary(b);
 updateReceiptDirectionUI();
}
function searchReceiptBookings(query=""){
 const selected=$('#receiptBookingId')?.value;
 if(selected)return; // A delayed search must never re-open after the booking was chosen.

 const host=$("#receiptBookingResults");if(!host)return;
 const q=normalizeSearch(query.trim());const matches=[];for(const b of allBookings()){if(b.status==='cancelled')continue;if(!q||normalizeSearch([b.name,b.phone,b.date,String(bookingNumberFor(b)),b.type].join(' ')).includes(q)){matches.push(b);if(matches.length>=10)break;}}
 host.innerHTML=matches.map(b=>`<button type="button" data-receipt-booking="${escapeHtml(b.id)}"><strong>${escapeHtml(b.name)}</strong><small>#${escapeHtml(String(bookingNumberFor(b)))} · ${escapeHtml(b.date)} · متبقي ${numberText(remainingFor(b))} ${currencyLabel(b)}</small></button>`).join("")||"<div>لا توجد حجوزات مطابقة</div>";
 host.hidden=false;$("#receiptBookingSearch").setAttribute("aria-expanded","true");
}
function openReceipt({useActive=true}={}){
 clearTimeout(window.__ozReceiptSearchTimer);
 $("#receiptForm").reset();const receiptNote=$("#receiptNote");if(receiptNote){receiptNote.required=false;receiptNote.placeholder="ملاحظات الحركة (اختياري)";}$("#receiptSuccessNote").hidden=true;$("#receiptAmountWords").textContent="أدخل المبلغ";$("#receiptDate").value=isoDate(new Date());syncDateDisplay($("#receiptDate"));const receiptDateMeta=document.getElementById('receiptDateMeta');if(receiptDateMeta)receiptDateMeta.textContent='يُحفظ بتاريخ اليوم تلقائيًا: '+formatDateLabel($("#receiptDate").value);
 $("#receiptBookingId").value="";$("#receiptBookingSearch").value="";$("#receiptBookingResults").hidden=true;
 const b=useActive?bookingById(state.activeBookingId):null;if(b)chooseReceiptBooking(b.id);else renderReceiptBookingSummary(null);
 const kind=document.getElementById('receiptDirection');if(kind)kind.value='in';document.querySelectorAll('#receiptDirectionChips .mf-choice').forEach(c=>{const on=c.dataset.receiptDirection==='in';c.classList.toggle('is-active',on);c.setAttribute('aria-pressed',String(on));});const method=document.getElementById('receiptMethod');if(method){method.value='cash';method.dispatchEvent(new Event('change',{bubbles:true}));}document.getElementById('receiptTag').value='';document.querySelectorAll('#receiptTagChips .mf-choice').forEach(c=>{c.classList.remove('is-active');c.setAttribute('aria-pressed','false');});
 openWindow("receiptWindow");
 updateReceiptDirectionUI();
 // Focus only when no booking was selected; avoid scrolling the background form.
 if(!b){requestAnimationFrame(()=>requestAnimationFrame(()=>{
  const win=document.getElementById('receiptWindow');const input=document.getElementById('receiptBookingSearch');
  if(win&&input&&win.classList.contains('is-open'))input.focus({preventScroll:true});
 }));}
}
function updateReceiptDirectionUI(){
 const b=activeReceiptBooking(),out=$('#receiptDirection')?.value==='out';
 const hint=$('#receiptDirectionHint'),amount=$('#receiptAmount'),label=$('#receiptDateLabel'),submit=$('#receiptSubmitBtn'),hero=$('#receiptActionTitle');
 const selectedTag=$('#receiptTag')?.value||'',special=['تأمين','غرامة'].includes(selectedTag),max=b?(out?Number(b.paid||0):special?null:Math.max(0,remainingFor(b))):null;
 if(special&&out){$('#receiptDirection').value='in';return updateReceiptDirectionUI();}
 if(hint)hint.textContent=!selectedTag?'اختر وسم الحركة أولًا؛ الوسم إلزامي لتحديد أثر السند المحاسبي.':b&&!out&&!special&&remainingFor(b)<=0?'رصيد الحجز مكتمل (المتبقي صفر). لا يمكن إنشاء دفعة حجز جديدة؛ اختر وسم «تأمين» أو «غرامة» فقط إذا كانت حركة مستقلة حقيقية.':b&&special?(selectedTag==='تأمين'?'التأمين ضمان مستقل، لا يخصم من متبقي الحجز؛ تتم تسويته لاحقًا من سجل الدفعات.':'الغرامة تُسجل كإيراد مستقل عن قيمة الحجز ولا تغير المدفوع منه.') :b?`${out?'الصرف لا يتجاوز المدفوع سابقًا':'القبض لا يتجاوز المتبقي'} · المتاح: ${numberText(max)} ${currencyLabel(b)} · يُنشأ رقم السند تلقائيًا.`:'اختر الحجز لعرض الحد المتاح قبل تسجيل الحركة.';
 if(amount){if(max!==null)amount.max=String(max);else amount.removeAttribute('max');amount.placeholder=max!==null?numberText(max):'0';}
 if(label)label.innerHTML=`<i class="fa-solid fa-calendar-check" aria-hidden="true"></i> ${out?'تاريخ الصرف *':'تاريخ القبض *'}`;
 if(submit&&!submit.disabled)submit.innerHTML=`<i class="fa-solid fa-${out?'arrow-up-right-dots':'floppy-disk'}"></i> ${out?'حفظ سند الصرف':'حفظ سند القبض'}`;
 if(hero)hero.textContent=out?'إنشاء سند صرف':'إنشاء سند قبض';
}
function paymentReceiptText(b,amount,kind='in',receipt=null){
 const tag=String(receipt?.tag||'').trim(),special=tag==='تأمين'||tag==='غرامة';
 const action=tag==='تأمين'?'تأكيد استلام تأمين ضمان مستقل عن قيمة الحجز':tag==='غرامة'?'تأكيد استلام غرامة مستقلة عن قيمة الحجز':kind==='out'?'تأكيد صرف مبلغ':'تأكيد استلام دفعة';
 return en(`${appSettings().company.name||'مايفنت'}\n${action}\nالعميل: ${b.name}\nرقم الحجز: #${bookingNumberFor(b)}\nالمبلغ: ${numberText(amount)} ${currencyLabel(b)}\nالمتبقي من قيمة الحجز: ${numberText(remainingFor(b))} ${currencyLabel(b)}${special?'\nهذا المبلغ لا يخفض متبقي الحجز.':''}`);
}
function showReceiptSuccess(b,amount,kind='in',receipt=null){
 const host=$('#receiptSuccessNote');if(!host)return;
 const tag=String(receipt?.tag||'').trim(),securityTag=tag==='تأمين'||tag==='غرامة';
 const label=tag==='تأمين'?'تأمين ضمان':tag==='غرامة'?'غرامة':kind==='out'?'مبلغ مصروف':'دفعة حجز';
 host.innerHTML=`<strong>تم تسجيل ${label} بقيمة ${numberText(amount)} ${currencyLabel(b)}</strong><span>${securityTag?'لا يُحتسب المبلغ ضمن مدفوع الحجز · ':''}المتبقي من قيمة الحجز: ${numberText(remainingFor(b))} ${currencyLabel(b)}</span><div><button type="button" id="receiptImageAction"><i class="fa-solid fa-image"></i> معاينة وتنزيل صورة</button><button type="button" id="receiptSmsAction" ${!b.phone?'disabled':''}>رسالة نصية</button><button type="button" id="receiptWhatsappAction" ${!b.phone?'disabled':''}>واتساب</button></div><small>يفتح تطبيق المراسلة مع رسالة جاهزة؛ لا يمكن التأكد من وصولها.</small>`;
 host.hidden=false;
 const send=channel=>{const phone=normalizePhone(b.phone||'');if(!phone)return;markBookingMessageOpened(b,channel);const msg=encodeURIComponent(paymentReceiptText(b,amount,kind,receipt));if(channel==='sms')location.href=`sms:${phone}?body=${msg}`;else window.open(`https://api.whatsapp.com/send?phone=${encodeURIComponent(phone)}&text=${msg}`,'_blank','noopener');};
 $('#receiptImageAction').onclick=()=>window.MyfntReceiptImage?.open(receipt?.id);$('#receiptSmsAction').onclick=()=>send('sms');$('#receiptWhatsappAction').onclick=()=>send('whatsapp');
 const saved=$('#receiptSavedWindow');if(saved){
  $('#receiptSavedTitle').textContent=`تم حفظ سند ${tag==='تأمين'?'التأمين':tag==='غرامة'?'الغرامة':kind==='out'?'الصرف':'القبض'} #${receipt?.receiptNo||'—'}`;
  $('#receiptSavedSubtitle').textContent=`${b.name} · ${numberText(amount)} ${currencyLabel(b)} · ${securityTag?'لا يدخل في مدفوع الحجز · ':''}المتبقي ${numberText(remainingFor(b))} ${currencyLabel(b)}`;
  $('#receiptSavedPreview').onclick=()=>window.MyfntReceiptImage?.open(receipt?.id);
  $('#receiptSavedSms').disabled=!normalizePhone(b.phone||'');$('#receiptSavedWhatsApp').disabled=!normalizePhone(b.phone||'');
  $('#receiptSavedSms').onclick=()=>send('sms');$('#receiptSavedWhatsApp').onclick=()=>send('whatsapp');
  closeWindow('receiptWindow',{skipHistory:true});openWindow('receiptSavedWindow');
 }
}
async function submitReceipt(event){
  event.preventDefault();if(window.MyfntVisitorTrial?.isActive?.())return showToast('السندات غير متاحة للزائر','warning');if(window.MyfntAccess?.requireWrite?.())return;if(window.OzanPermissions?.denied('payments.write'))return;
  const b=activeReceiptBooking();if(!b)return window.MyfntFieldFeedback.report('receiptBookingSearch','اختر الحجز أولًا');
  if(window.MyfntVisitorTrial?.canCreate&&!window.MyfntVisitorTrial.canCreate('payments'))return;
  const txGate=window.MyfntFeatureGate?.checkCount?.('transactions_limit',allPayments().filter(r=>r?.status!=='voided').length,{message:'تم بلوغ عدد الحركات المالية المسموح في خطتك'});if(txGate&&!txGate.ok)return showToast(txGate.message,'warning');
  const selectedReceiptTag=String($('#receiptTag')?.value||'').trim();if(!selectedReceiptTag){return window.MyfntFieldFeedback.report('receiptTagChips','اختر وسم السند أولًا: عربون أو دفعة أو تأمين أو غرامة أو غيرها.');}
  const amount=Number($("#receiptAmount").value||0),date=isoDate(new Date()),kind=$("#receiptDirection")?.value||'in',method=$("#receiptMethod")?.value||'cash';
  if(!Number.isSafeInteger(amount)||amount<=0)return window.MyfntFieldFeedback.report('receiptAmount','أدخل مبلغًا صحيحًا أكبر من الصفر');
  if(kind==='in'&&!['تأمين','غرامة'].includes(selectedReceiptTag)&&remainingFor(b)<=0)return ozWarn('المتبقي من الحجز صفر؛ لا يمكن إضافة سند قبض جديد على قيمته. إذا كانت العملية تأمينًا أو غرامة مستقلة فاختر وسمها، وإلا راجع سندات الحجز.');
  if(kind==='in'&&!['تأمين','غرامة'].includes(selectedReceiptTag)&&amount>remainingFor(b))return window.MyfntFieldFeedback.report('receiptAmount','الدفعة تتجاوز المبلغ المتبقي؛ راجع المبلغ المتبقي');
  if(kind==='out'&&amount>Number(b.paid||0))return window.MyfntFieldFeedback.report('receiptAmount','المبلغ المصروف يتجاوز المدفوع السابق لهذا الحجز');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return showToast('تعذر احتساب تاريخ الحركة تلقائيًا','warning');
  const btn=$('#receiptSubmitBtn');if(btn?.disabled)return;
  const busyOverlay=$('#receiptBusyOverlay'),receiptWindow=$('#receiptWindow');
  if(busyOverlay)busyOverlay.hidden=false;
  receiptWindow?.classList.add('mf-form-saving');
  if(btn){btn.disabled=true;btn.setAttribute('aria-busy','true');btn.dataset.saving='1';btn.innerHTML='<i class="fa-solid fa-circle-notch fa-spin"></i> جاري حفظ السند…';}
  try{
    // Financial storage must not wait for animation frames in suspended WebViews.
    const {completedDeposit,receipt}=await window.MyfntFinance.postPayment(b,amount,date,$('#receiptNote').value.trim(),{direction:kind,method,reference:$('#receiptReference').value.trim(),tag:selectedReceiptTag});
    renderReceiptBookingSummary(b);$("#receiptAmount").value='';$("#receiptAmountWords").textContent="أدخل المبلغ";showReceiptSuccess(b,amount,kind,receipt);
    window.OzanSounds?.play('save');
    showToast(completedDeposit?'تم استكمال العربون وتأكيد الحجز':kind==='out'?'تم حفظ سند الصرف وسجل التدقيق':'تم حفظ سند القبض مع سجل التدقيق');
  }catch(err){ozWarn(err.message||'تعذر حفظ الدفعة');}
  finally{if(busyOverlay)busyOverlay.hidden=true;receiptWindow?.classList.remove('mf-form-saving');if(btn){btn.disabled=false;btn.removeAttribute('aria-busy');delete btn.dataset.saving;}updateReceiptDirectionUI();}
}
// الضغط على JPG والفاتورة يفتحان نفس المعاينة؛ زر JPG يصدر نفس HTML المرئي.
function downloadBookingJpg(){openInvoice();}
async function exportInvoiceJpg(){
 const booking=bookingById(state.activeBookingId);
 if(!booking){showToast('اختر حجزًا أولًا','warning');return;}
 const button=document.getElementById('invoiceJpgBtn');if(button?.disabled)return;
 if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
 try{
  const owner=bookingReadOwner(),id=String(booking.id);
  if(typeof window.OzanInvoiceCanvas?.download!=='function')await window.MyfntInvoiceLoader.load();
  if(bookingReadOwner()!==owner||String(state.activeBookingId)!==id)throw Error('تغير الحساب أو الحجز أثناء تجهيز الصورة');
  const current=bookingById(id);if(!current)throw Error('الحجز لم يعد متاحًا');
  const projection=await myfntInvoiceCatalog(current);const valid=()=>bookingReadOwner()===owner&&String(state.activeBookingId)===id;await window.OzanInvoiceCanvas.download(current,allPayments(),appSettings().company,downloadBlob,projection,valid);
 }
 catch(error){console.warn('[invoice-canvas]',error.message);showToast('تعذر تنزيل الصورة؛ يمكنك طباعة الفاتورة PDF','warning');}
 finally{if(button){button.disabled=false;button.removeAttribute('aria-busy');}}
}

const bookingSearchCache=new WeakMap();
function bookingSearchText(b){
 const fields=[b.bookingNo,bookingNumberFor(b),b.name,b.phone,b.type,b.date,b.notes];
 const key=fields.join('\u001f');const old=bookingSearchCache.get(b);
 if(old?.key===key)return old.value;
 const value=normalizeSearch([...fields,formatDateLabel(b.date)].join(' '));
 bookingSearchCache.set(b,{key,value});return value;
}
// RC152-F: the in-memory fallback needs only one page plus evidence of more.
function localBookingSearchPage(list,q,offset){
 if(!Number.isSafeInteger(offset)||offset<0){const rows=list.filter(b=>bookingSearchText(b).includes(q));return {rows:rows.slice(offset,offset+30),next:rows.length>offset+30?offset+30:null};}
 const rows=[];let matched=0;
 for(const b of list){if(!bookingSearchText(b).includes(q))continue;if(matched++<offset)continue;if(rows.length===30)return {rows,next:offset+30};rows.push(b);}
 return {rows,next:null};
}
let bookingSearchToken=0,bookingSearchAbort=null,bookingSearchPage=null;
function bookingSearchOwner(){return bookingReadOwner();}
function cancelBookingSearch(){clearTimeout(state.searchTimer);++bookingSearchToken;bookingSearchAbort?.abort();bookingSearchAbort=null;bookingSearchPage=null;$('#searchResults')?.removeAttribute('aria-busy');}
function bookingSearchCurrent(token,owner){return token===bookingSearchToken&&owner===bookingSearchOwner()&&state.windowStack.includes('searchWindow');}
function scheduleBookingSearch(query){cancelBookingSearch();const box=$('#searchResults');if(box)box.innerHTML=normalizeSearch(query)?'<div class="search-empty"><i class="fa-solid fa-circle-notch fa-spin"></i> جاري البحث في قاعدة البيانات…</div>':'<div class="search-empty">ابدأ بكتابة الاسم أو الهاتف أو المناسبة أو التاريخ.</div>';state.searchTimer=setTimeout(()=>searchBookings(query),140);}
function openBookingSearch(){openWindow('searchWindow');if(state.windowStack.at(-1)!=='searchWindow')return;const input=$('#searchInput');if(input)input.value='';const clear=$('#ozSearchClear');if(clear)clear.hidden=true;searchBookings('');const token=bookingSearchToken;requestAnimationFrame(()=>{if(token===bookingSearchToken&&state.windowStack.at(-1)==='searchWindow')input?.focus({preventScroll:true});});}
async function searchBookings(query,{more=false}={}){
  const box=$('#searchResults'),q=normalizeSearch(query);if(!box||!state.windowStack.includes('searchWindow'))return;
  const owner=bookingSearchOwner();let previous=more?bookingSearchPage:null;
  if(more&&(!previous||previous.q!==q||previous.owner!==owner||previous.next==null||previous.busy))return;
  if(!more)cancelBookingSearch();else previous.busy=true;
  const token=++bookingSearchToken,controller=new AbortController();bookingSearchAbort=controller;
  const current=()=>bookingSearchCurrent(token,owner);
  if(!q){box.innerHTML='<div class="search-empty">ابدأ بكتابة الاسم أو الهاتف أو المناسبة أو التاريخ.</div>';bookingSearchAbort=null;return;}
  const oldMore=box.querySelector('[data-search-more]');if(oldMore)oldMore.disabled=true;
  if(!more)box.innerHTML='<div class="search-empty"><i class="fa-solid fa-circle-notch fa-spin"></i> جاري البحث في قاعدة البيانات…</div>';
  box.setAttribute('aria-busy','true');
  try{
    let page;
    if(window.MyfntDomainRuntime?.lazy){
      if(!window.MyfntQuery?.searchBookingPage)throw Error('محرك البحث المحلي غير جاهز');
      page=await window.MyfntQuery.searchBookingPage(q,{limit:30,after:previous?.next??null,signal:controller.signal});
    }else{
      const offset=Number(previous?.next||0);
      page=localBookingSearchPage(allBookings(),q,offset);
    }
    if(!current())return;
    const fragment=document.createDocumentFragment(),packages=allPackages(),byId=new Map(packages.map(p=>[String(p.id),p])),byName=new Map(packages.map(p=>[String(p.name),p]));
    const seen=new Set(previous?.seen||[]);for(const b of page.rows){if(seen.has(String(b.id)))continue;seen.add(String(b.id));fragment.appendChild(createBookingCard(b,byId,byName));}
    if(!more)box.replaceChildren();else oldMore?.remove();
    box.appendChild(fragment);
    bookingSearchPage={q,owner,next:page.next,seen,busy:false};
    if(page.next!=null){const button=document.createElement('button');button.type='button';button.className='load-more';button.dataset.searchMore='1';button.textContent='عرض المزيد من النتائج';box.appendChild(button);}
    else if(!seen.size)box.innerHTML='<div class="search-empty">لا توجد نتائج مطابقة.</div>';
  }catch(error){if(!current())return;console.warn('[booking search]',error);if(more&&oldMore){oldMore.disabled=false;showToast('تعذر استكمال البحث المحلي، أعد المحاولة','warning');}else box.innerHTML='<div class="search-empty">تعذر البحث في قاعدة البيانات المحلية. أعد المحاولة.</div>';}
  finally{if(current()){box.removeAttribute('aria-busy');bookingSearchAbort=null;if(bookingSearchPage)bookingSearchPage.busy=false;}else if(token===bookingSearchToken&&owner!==bookingSearchOwner()){cancelBookingSearch();box.replaceChildren();}}
}
async function fullExportDataset(){if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.exportLegacyDataset)return window.MyfntQuery.exportLegacyDataset();return {bookings:allBookings(),customers:(window.MyfntRepositories?.customers?.snapshot?.()||[]),receipts:(window.MyfntRepositories?.payments?.snapshot?.()||[])};}
async function exportJson(){try{const data=await fullExportDataset(),blob=new Blob([JSON.stringify({version:APP_VERSION,owner:window.OzanScope?.owner()||null,exportedAt:new Date().toISOString(),bookings:data.bookings,customers:data.customers,packages:(packageRepository()?.snapshot?.()||[]),receipts:data.receipts,specialDays:(specialRepository()?.snapshot?.()||[]),settings:(settingsRepository()?.snapshot?.()||{})},null,2)],{type:"application/json"});downloadBlob(blob,`ozan-bookings-${isoDate(new Date())}.json`);showToast("تم تجهيز JSON من قاعدة البيانات المحلية");}catch(error){showToast(error.message||'تعذر تجهيز JSON','warning');}}
async function exportCsv(){try{const data=await fullExportDataset(),rows=[["bookingNo","id","name","phone","address","date","type","status","amount","paid","remaining","adjustments"],...data.bookings.map(b=>[bookingNumberFor(b),b.id,b.name,b.phone,b.address||"",b.date,b.type,b.status,b.amount,b.paid,remainingFor(b),JSON.stringify(b.adjustments||[])])];const csv="\uFEFF"+rows.map(r=>r.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\n");downloadBlob(new Blob([csv],{type:"text/csv;charset=utf-8"}),`ozan-bookings-${isoDate(new Date())}.csv`);showToast("تم تجهيز CSV من قاعدة البيانات المحلية");}catch(error){showToast(error.message||'تعذر تجهيز CSV','warning');}}
function downloadBlob(blob,name){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500);}
async function importData(file){
 try{
  if(!window.MyfntAccess?.isActive?.())throw Error('يشترط اشتراك نشط لاستيراد النسخ الاحتياطية');
  const owner=window.OzanScope?.owner();if(!owner)throw Error('سجّل الدخول أولًا');
  const parsed=JSON.parse(await file.text());if(!parsed||Array.isArray(parsed)||!parsed.owner||parsed.owner.companyId!==owner.companyId||parsed.owner.userId!==owner.userId)throw Error('النسخة لا تخص حساب الشركة الحالي أو لا تحتوي على معرف مالك مثبت');
  if(!Array.isArray(parsed.bookings))throw Error('لا يوجد جدول حجوزات');
  const clean=dedupeBookings(parsed.bookings),ids=new Set(clean.map(b=>b.id));
  if(clean.length!==parsed.bookings.length)throw Error('تكرار أو تلف في سجلات الحجز');
  if(parsed.receipts&&!Array.isArray(parsed.receipts))throw Error('جدول سندات غير صالح');
  if((parsed.receipts||[]).some(r=>!r.id||!ids.has(r.bookingId)||!Number.isSafeInteger(Number(r.amount))||Number(r.amount)<0))throw Error('سند بلا حجز صالح أو بمبلغ خاطئ');
  // v2.9.2's old full/secure exports accidentally replaced canonical customers
  // with {name,phone} contacts. Rebuild from stable booking.customerId instead.
  const legacyContacts=Array.isArray(parsed.customers)&&parsed.customers.length>0&&
    parsed.customers.every(c=>c&&typeof c.name==='string'&&!c.id);
  if(!await ozConfirm(`ستستبدل جميع البيانات المحلية للحساب الحالي (${en(clean.length)} حجزًا). ${legacyContacts?'تحتوي النسخة القديمة على أسماء فقط؛ ستُسترجع معرفات العملاء من الحجوزات دون دمج تلقائي. ':''}نزّل نسخة احتياطية أولًا. هل توافق؟`,{title:'استيراد محصور بمالك الشركة',confirmLabel:'استبدال البيانات',danger:true}))return;
  if(legacyContacts)parsed.customers=undefined;
  if(parsed.customers!==undefined){
   if(!Array.isArray(parsed.customers)||parsed.customers.some(c=>!c||typeof c.id!=='string'||!c.id||typeof c.name!=='string'||!c.name.trim()))throw Error('دليل العملاء في النسخة غير صالح');
   const customerIds=new Set(),customerNos=new Set();
   for(const c of parsed.customers){
    if(!window.MyfntSequences?.valid?.(c.customerNo)||customerIds.has(c.id)||customerNos.has(String(c.customerNo)))throw Error('يوجد معرّف أو رقم عميل مكرر في النسخة');
    customerIds.add(c.id);customerNos.add(String(c.customerNo));
   }
  }
  if(parsed.customers){
   const link=new Map(clean.map(b=>[b.id,b.customerId]));
   if(clean.some(b=>!parsed.customers.some(c=>c.id===b.customerId)))throw Error('بعض الحجوزات لا ترتبط بعميل موجود في النسخة');
   if((parsed.receipts||[]).some(r=>r.customerId && r.customerId!==link.get(r.bookingId)))throw Error('سند مرتبط بعميل لا يطابق عميل الحجز');
  }
  const old={bookings:allBookings(),customers:(window.MyfntRepositories?.customers?.snapshot?.()||[]),packages:(packageRepository()?.snapshot?.()||[]),receipts:(window.MyfntRepositories?.payments?.snapshot?.()||[]),specialDays:(specialRepository()?.snapshot?.()||[]),settings:(settingsRepository()?.snapshot?.()||{})};
  bookingRepository()?.replaceLocal?.(clean.map(b=>({...b,...owner})),{persist:false});window.MyfntRepositories?.customers?.replaceLocal?.(Array.isArray(parsed.customers)?parsed.customers:[],{persist:false});if(Array.isArray(parsed.packages))packageRepository()?.replaceLocal?.(normalizePackages(parsed.packages),{persist:false});
  if(Array.isArray(parsed.receipts)){const rows=parsed.receipts.map(r=>({...r,...owner}));paymentRepository()?.replaceLocal?.(rows,{persist:false});}if(Array.isArray(parsed.specialDays)){specialRepository()?.replaceLocal?.(parsed.specialDays,{persist:false});}
  if(parsed.settings)settingsRepository()?.mutate?.(cfg=>Object.assign(cfg,parsed.settings),{persist:false,sync:false,profileEvent:false});
  if(!parsed.customers)window.MyfntCustomers.migrate(allBookings(),allPayments(),{ignoreSaved:true});
  else{const bookingCustomer=new Map(allBookings().map(b=>[b.id,b.customerId]));for(const r of allPayments()){const expected=bookingCustomer.get(r.bookingId);if(expected)r.customerId=expected;}}
  window.MyfntSequences?.audit?.();
  try{await window.MyfntOffline?.acceptRestoredData?.();}
  catch(error){bookingRepository()?.replaceLocal?.(old.bookings,{persist:false});window.MyfntRepositories?.customers?.replaceLocal?.(old.customers,{persist:false});packageRepository()?.replaceLocal?.(old.packages,{persist:false});paymentRepository()?.replaceLocal?.(old.receipts,{persist:false});specialRepository()?.replaceLocal?.(old.specialDays,{persist:false});settingsRepository()?.mutate?.(cfg=>{Object.keys(cfg).forEach(k=>delete cfg[k]);Object.assign(cfg,old.settings);},{persist:false,sync:false,profileEvent:false});throw Error('فشل تثبيت النسخة داخل IndexedDB؛ أُعيدت الواجهة إلى البيانات السابقة. '+(error?.message||''));}
  // Legacy shadows are compatibility hints only; a quota failure here must not undo a successful canonical import.
  try{window.MyfntCustomers.save();saveBookings();savePackages();saveReceipts();saveSettings({sync:false});saveSpecialDays();}catch(error){console.warn('[import legacy shadows]',error);}
  window.MyfntFinance?.reload?.();renderAll();showToast('تم الاستيراد وتثبيت البيانات في قاعدة IndexedDB للحساب الحالي');
 }catch(e){showToast(e.message||'ملف غير صالح','warning');}
}

/* ---------- administration ---------- */
function renderPackagesAdmin(){ if(window.OzanAdvanced?.renderPackages)return window.OzanAdvanced.renderPackages(); }
function renderSeasonPricing(){
  $("#seasonPricingList").innerHTML=allPackages().map(p=>`<label class="admin-price-row"><span>${escapeHtml(p.name)} <small>غير الموسم: ${en(p.price||0)} · العربون: ${en(p.deposit||0)}</small></span><input class="english-number" type="number" inputmode="numeric" min="0" step="1" enterkeyhint="done" autocomplete="off" dir="ltr" data-myfnt-money="season-price" aria-label="سعر الموسم للباقة ${escapeHtml(p.name)}" data-season-price="${p.id}" value="${en(p.seasonPrice||0)}" placeholder="سعر الموسم"></label>`).join("");
  document.querySelectorAll('#seasonPricingList [data-season-price]').forEach(input=>window.MyfntMoneyCalculator?.decorate?.(input));
}
function renderSpecialDays(){
  if(window.OzanAdvanced?.renderSpecialDays)return window.OzanAdvanced.renderSpecialDays();
  const days=allSpecialDays();$("#specialDaysList").innerHTML=days.length?[...days].sort((a,b)=>String(a.date||a.from||'').localeCompare(String(b.date||b.from||''))).map(x=>`<div class="admin-row"><div><strong>${escapeHtml(x.label)}</strong><span>${formatDateLabel(x.date)}</span></div><button class="mini-icon-btn" data-delete-special="${x.id}"><i class="fa-solid fa-trash"></i></button></div>`).join(""):'<div class="search-empty">لا توجد أيام مميزة.</div>';
}
function renderReminders(){ if(window.OzanAdvanced?.renderAlerts)return window.OzanAdvanced.renderAlerts(); $("#reminderGrid").innerHTML=appSettings().reminders.map((v,i)=>`<label class="reminder-item"><span>التنبيه ${en(i+1)}</span><div><input class="english-number" type="number" min="0" max="365" data-reminder-index="${i}" value="${en(v)}"><small>يوم قبل</small></div></label>`).join(""); }
function renderSeasonForm(){ const s=appSettings().season; $("#seasonEnabled").checked=!!s.enabled; $("#seasonName").value=s.name||"موسم"; $("#seasonStart").value=s.start||""; $("#seasonEnd").value=s.end||""; syncDateDisplay($("#seasonStart")); syncDateDisplay($("#seasonEnd")); }
function renderAdminBookings(){
  if(window.OzanAdvanced?.renderAdmin)return window.OzanAdvanced.renderAdmin();
  const total=allBookings().length, upcoming=filterBookings(b=>b.date>=isoDate(new Date())&&!["cancelled","archived"].includes(b.status)).length, confirmed=filterBookings(b=>b.status==="confirmed").length;
  $("#adminSummary").innerHTML=`<div><strong>${en(total)}</strong><span>كل الحجوزات</span></div><div><strong>${en(upcoming)}</strong><span>القادمة</span></div><div><strong>${en(confirmed)}</strong><span>المؤكدة</span></div>`;
  $("#adminBookingsList").innerHTML=allBookings().slice(0,100).map(b=>`<div class="admin-row"><div><strong>${escapeHtml(b.name)}</strong><span>${formatDateLabel(b.date)} · ${escapeHtml(b.type)}</span></div><span class="status-badge ${STATUS[b.status]?.className||""}">${STATUS[b.status]?.label||"—"}</span></div>`).join("");
}
function renderTrashWindow(){
  const list=$("#trashList"); if(!list) return;
  const items=filterBookings(b=>b.status==="cancelled").sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(!items.length){list.innerHTML='<div class="trash-empty"><i class="fa-solid fa-trash"></i><strong>سلة المهملات فارغة</strong><span>الحجوزات المحذوفة ستظهر هنا للاستعادة.</span></div>';return;}
  list.innerHTML=items.map(b=>`<article class="trash-card"><div class="trash-card__info"><strong>#${bookingNumberFor(b)} · ${escapeHtml(b.name)}</strong><span>${escapeHtml(formatAppDate(b.date))} · ${escapeHtml(b.type||"مناسبة")}</span></div><div class="trash-card__actions"><button type="button" data-restore-booking="${escapeHtml(b.id)}"><i class="fa-solid fa-arrows-rotate"></i>استعادة</button><button class="is-danger" type="button" data-delete-booking="${escapeHtml(b.id)}"><i class="fa-solid fa-trash"></i>أرشفة وإخفاء</button></div></article>`).join("");
}
// RC85: الاستعادة من المهملات انتقال حالة موثق ومحفوظ، لا تعديل RAM يظهر ثم يضيع عند التحديث.
async function restoreBookingFromTrash(id){
 const b=bookingById(id);if(!b||b.status!=='cancelled')return;
 if(window.MyfntAccess?.requireWrite?.()||window.OzanPermissions?.denied?.('bookings.write'))return;
 const before=structuredClone(b),cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey();
 b.status='confirmed';b.updatedAt=Date.now();
 const event=createBookingHistoryEvent('restore','استعادة الحجز من المهملات',{before,after:b});
 try{await window.MyfntLocal.updateBookingStatus(b.id,b.status,{expectedStatus:before.status,auditEvent:event});}
 catch(error){for(const key of Object.keys(b))if(!Object.hasOwn(before,key))delete b[key];Object.assign(b,before);await ozWarn('تعذرت استعادة الحجز: '+(error?.message||''));return;}
 try{saveBookings({dates:[before.date,b.date],owner:cacheOwner});recordBookingHistoryEvent(b.id,event);}catch(error){console.warn('[booking restore cache]',error);}
 renderTrashWindow();window.MyfntRenderScheduler.request("calendar","bookings","notifications");showToast('تمت استعادة الحجز وتسجيلها');
}
// أرشفة محلية محافظة: الاحتفاظ بنسخة دائمة وسجل تدقيق قبل إزالة الحجز من الواجهة القديمة.
async function permanentlyDeleteBooking(id){
 const b=bookingById(id);
 if(!b||!await ozConfirm("إخفاء الحجز من الواجهة مع حفظ نسخة مؤرشفة منه وسجل التدقيق المحلي؟ لا يمكن إخفاء حجز له دفعات مالية.",{title:"تحذير الأرشفة",confirmLabel:"أرشفة وإخفاء",danger:true}))return;
 if(paymentsForBooking(id).length){await ozWarn('هذا الحجز مرتبط بسندات مالية تاريخية. لا يمكن الحذف النهائي؛ اتركه في المهملات للأرشفة.');return;}
 const cacheOwner=window.MyfntBookingCacheRevisions?.ownerKey(),archiveDate=b.date;
 try{await window.MyfntLocal?.archiveBooking?.(id,'أرشفة بعد حذف من سلة المهملات');}catch(err){await ozWarn('تعذر حفظ نسخة الأرشيف المحلية، لم يُحذف الحجز: '+err.message);return;}
 bookingRepository()?.removeLocal?.(id);
 if(paymentRepository()?.byBooking?.(id)?.length===0){/* no related payment rows to remove */}
 // لا يُحذف أثر حجز آخر ولا باقة مشتركة.
 if(typeof ozHistory!=="undefined"&&ozHistory&&Object.hasOwn(ozHistory,id)){
  delete ozHistory[id];safeStorage.set(OZ_HISTORY_KEY,JSON.stringify(ozHistory));
 }
 // RC30: archiving must never erase notification read receipts or reminder
 // delivery markers. They suppress regeneration if old sync data reappears.
 state.syncAudit.pending=(state.syncAudit.pending||[]).filter(x=>x.id!==id);
 state.syncAudit.simulated=(state.syncAudit.simulated||[]).filter(x=>x.id!==id);
 saveSyncAudit();saveBookings({dates:[archiveDate],owner:cacheOwner});saveReceipts();
 if(state.activeBookingId===id)state.activeBookingId=null;
 renderTrashWindow();window.MyfntRenderScheduler.request("calendar","bookings","notifications");showToast("أُرشف الحجز وأُخفي من الواجهة مع الاحتفاظ بنسخة مراجعة محلية","warning");
}
// تُطبق التعديلات أولاً على نموذج الحجز؛ لا تحفظ فعلياً حتى الضغط على «حفظ الحجز».
let ozAdjustmentMode="add";
let ozDraftAdjustments=[];
let ozEditingDraftIndex=-1;
// عرض أسباب التعديل فوق حقل المتبقي، مع إظهار التعديلات السابقة والمسودة.
function renderDraftAdjustments(previous=[]){
 const host=$("#bookingAdjustmentsSummary");if(!host)return;
 const saved=Array.isArray(previous)?previous:bookingById($("#bookingId")?.value)?.adjustments||[];
 const all=[...saved,...ozDraftAdjustments];host.hidden=!all.length;
 const nextMarkup=all.map((x,i)=>`<div class="oz-draft-adjustment"><i class="fa-solid ${x.kind==="discount"?"fa-tag":"fa-circle-plus"}"></i><span>${x.kind==="discount"?"خصم":"إضافة"}: ${escapeHtml(x.reason||"بدون سبب")}</span><b>${x.kind==="discount"?"−":"+"}${numberText(x.value)}</b>${i>=saved.length?`<button type="button" data-adjust-edit="${i-saved.length}" aria-label="تعديل">تعديل</button><button type="button" data-adjust-delete="${i-saved.length}" aria-label="حذف">حذف</button>`:""}</div>`).join("");
 if(host.innerHTML!==nextMarkup)host.innerHTML=nextMarkup;
}
document.addEventListener('click',e=>{
 const del=e.target.closest('[data-adjust-delete]'),edit=e.target.closest('[data-adjust-edit]');
 if(!del&&!edit)return;
 const index=Number((del||edit).dataset[del?'adjustDelete':'adjustEdit']);
 const item=ozDraftAdjustments[index];if(!item)return;
 if(del){const amount=$('#bookingAmount');amount.value=String(Number(amount.value||0)+(item.kind==='discount'?1:-1)*Number(item.value));ozDraftAdjustments.splice(index,1);renderDraftAdjustments();updateRemaining();mfBookingUpdateSaveState();return;}
 // عند التحرير نعيد المبلغ إلى الحالة السابقة ثم نفتح النافذة لكتابة التعديل.
 const amount=$('#bookingAmount');amount.value=String(Number(amount.value||0)+(item.kind==='discount'?1:-1)*Number(item.value));
 ozDraftAdjustments.splice(index,1);renderDraftAdjustments();updateRemaining();mfBookingUpdateSaveState();
 quickAdjustBookingAmount(item.kind);$('#adjustmentValue').value=item.value;$('#adjustmentReason').value=item.reason;updateAdjustmentPreview();
});
function quickAdjustBookingAmount(mode){
 const requested=mode==="discount"?"discount":"add";
 const selected=packageById($("#packageChips .smart-chip.is-active")?.dataset.packageId||bookingById($("#bookingId")?.value)?.packageId||"");
 if(requested==="discount"&&selected?.allowDiscount===false){ozWarn(`الباقة «${selected.name}» لا تسمح بخصم مبلغ`).catch?.(()=>{});return;}
 ozAdjustmentMode=requested;ozEditingDraftIndex=-1;
 $("#amountAdjustmentTitle").textContent=ozAdjustmentMode==="add"?"إضافة مبلغ":"خصم مبلغ";
 $("#adjustmentValue").value="";$("#adjustmentReason").value="";
 updateAdjustmentPreview();openWindow("amountAdjustmentWindow");
 setTimeout(()=>$("#adjustmentValue")?.focus(),160);
}
function updateAdjustmentPreview(){
 const current=Number($("#bookingAmount")?.value||0),v=Number($("#adjustmentValue")?.value||0);
 const after=ozAdjustmentMode==="add"?current+v:current-v;
 const currency=bookingById($("#bookingId")?.value)?.currency||appSettings().preferences?.currency||"YER";
 $("#adjustmentCurrent").textContent=`القيمة الحالية: ${numberText(current)} ${CURRENCIES[currency]||CURRENCIES.YER}`;
 $("#adjustmentPreview").textContent=after<0?"لا يمكن أن يتجاوز الخصم قيمة المناسبة":`القيمة بعد التعديل: ${numberText(after)} — ${amountWords(after,currency)}`;
}
async function submitAdjustment(e){
 e.preventDefault();const value=Number($("#adjustmentValue").value),reason=$("#adjustmentReason").value.trim(),amount=$("#bookingAmount"),current=Number(amount.value||0);
 if(!Number.isSafeInteger(value)||value<=0){await ozWarn("أدخل مبلغًا صحيحًا أكبر من صفر");return;}
 if(!reason){await ozWarn("اذكر سبب التعديل");return;}
 if(ozAdjustmentMode==="discount"){
   const selected=packageById($("#packageChips .smart-chip.is-active")?.dataset.packageId||bookingById($("#bookingId")?.value)?.packageId||"");
   if(selected?.allowDiscount===false){await ozWarn(`الباقة «${selected.name}» لا تسمح بخصم مبلغ`);return;}
   if(value>current){await ozWarn("لا يمكن أن يتجاوز الخصم سعر المناسبة");return;}
 }
 const next=ozAdjustmentMode==="add"?current+value:current-value;
 if(next<Number($("#bookingPaid").value||0)){await ozWarn("القيمة الجديدة لا يمكن أن تقل عن المدفوع");return;}
 amount.value=String(next);
 if(ozEditingDraftIndex>=0)ozDraftAdjustments.splice(ozEditingDraftIndex,1);
 ozDraftAdjustments.push({kind:ozAdjustmentMode,value,reason,at:Date.now()});ozEditingDraftIndex=-1;
 closeWindow("amountAdjustmentWindow");updateRemaining();renderDraftAdjustments();showToast("تم تحديث قيمة النموذج، احفظ الحجز لاعتماد التعديل");
}


function prepareAdminWindow(id){ if(id==="packagesWindow")renderPackagesAdmin(); if(id==="seasonPricingWindow")renderSeasonPricing(); if(id==="specialDaysWindow")renderSpecialDays(); if(id==="remindersWindow")renderReminders(); if(id==="bookingsAdminWindow")renderAdminBookings(); if(id==="companySettingsWindow")fillCompanyForm(); if(id==="syncWindow")renderSyncWindow(); if(id==="bookingUiSettingsWindow")fillBookingUiSettings(); if(id==="trashWindow")renderTrashWindow(); }


// RC208: shared invoice identity, offline Code 128-B (not an authentication token).
function myfntPrintOperator(){const s=window.OzanScope?.read?.();return String(window.OzanAuth?.data?.users?.find(u=>u.id===s?.userId&&u.companyId===s?.companyId)?.name||'—');}
function myfntPrintDate(){try{return new Intl.DateTimeFormat('ar-YE-u-nu-latn',{dateStyle:'medium',timeStyle:'short'}).format(new Date());}catch{return new Date().toLocaleString();}}
function myfntInvoiceDate(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return '—';try{return new Intl.DateTimeFormat('ar-YE',{weekday:'long'}).format(new Date(value+'T12:00:00'))+' \u2066'+value+'\u2069';}catch{return value;}}
function myfntBarcode(ref,kind='B'){
 const raw=String(ref||'');if(!/^[\x20-\x7e]{1,64}$/.test(raw))return null;
 const value=kind+':'+raw,patterns=["212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222","123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321","232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121","313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224","111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111","111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113","114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112"];
 const codes=[104,...Array.from(value,c=>c.charCodeAt(0)-32)];codes.push(codes.reduce((n,c,i)=>n+c*(i||1),0)%103,106);
 let x=10;const bars=[];for(const code of codes){for(const [i,w] of Array.from(patterns[code],Number).entries()){if(i%2===0)bars.push([x,w]);x+=w;}}return {value,bars,width:x+10};
}
// Shared Code 128 payload: booking number and event date, no customer data.
function myfntBookingBarcodeRef(b){const number=String(bookingNumberFor(b)||b.id||'').trim();const date=String(b.date||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return '';return number+'|'+date;}
function myfntBarcodeSvg(ref,kind='B'){if(!ref)return '';const b=myfntBarcode(ref,kind);if(!b)return '';return `<svg class="mf-invoice-barcode" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.width} 48" role="img" aria-label="${escapeHtml(b.value)}" shape-rendering="crispEdges"><rect width="${b.width}" height="48" fill="white"/><g fill="#171717">${b.bars.map(([x,w])=>`<rect x="${x}" y="0" width="${w}" height="48"/>`).join('')}</g></svg><small class="mf-barcode-ref" dir="ltr">${escapeHtml(b.value)}</small>`;}
function myfntBarcodeCanvas(ctx,ref,kind,x,y,width,height){const b=myfntBarcode(ref,kind);if(!b)return '';const unit=width/b.width;if(unit<0.55)return '';const left=x+(width-b.width*unit)/2;ctx.save();ctx.fillStyle='#fff';ctx.fillRect(x,y,width,height);ctx.fillStyle='#171717';for(const [pos,w] of b.bars)ctx.fillRect(left+pos*unit,y,w*unit,height);ctx.restore();return b.value;}

// سند الحجز: صفوف اختيارية وشروط مستقلّة وآمنة عند عرضها أو طباعتها.
function myfntInvoiceStatus(b){return b.status==='pending'?(b.depositPending?'مؤقت — بانتظار استكمال العربون':'مؤقت'):(b.status==='confirmed'?'':(STATUS[b.status]||{}).label||'');}
function myfntInvoiceDuration(b){if(b.status!=='pending')return '';return [Number(b.temporaryHours)>0?numberText(b.temporaryHours)+' ساعة':'',temporaryRemainingText(b),Number(b.temporaryExpiresAt)>0?'ينتهي في '+new Date(Number(b.temporaryExpiresAt)).toLocaleString('ar-YE-u-nu-latn'):''].filter(Boolean).join(' · ');}
async function myfntInvoiceCatalog(b){const owner=bookingReadOwner(),id=String(b.id),scope=window.OzanScope?.read?.();const enabled=window.MyfntBookingDetailsFeatures?.allows?.('invoice',scope?.companyId)===true;const p=await window.MyfntCatalogRuntime?.showInvoice?.(b);if(owner!==bookingReadOwner()||String(state.activeBookingId)!==id)throw Error('تغير الحساب أو الحجز');if(enabled&&(!p||!Array.isArray(p.rows)))throw Error('تعذر قراءة تفاصيل الفاتورة؛ أعد المحاولة');return p||null;}
const MYFNT_INVOICE_ICONS={"user": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-2a8 8 0 0 1 16 0v2", "phone": "M4 3h4l2 5-3 2a15 15 0 0 0 7 7l2-3 5 2v4C12 23 1 12 4 3Z", "id": "M3 5h18v14H3zM7 10h4m-4 5h4m4-5h3m-3 5h3", "calendar": "M3 6h18v15H3zM7 3v6m10-6v6M3 11h18", "clock": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 4v5l4 2", "pin": "M12 22s7-8 7-13a7 7 0 0 0-14 0c0 5 7 13 7 13Zm0-10a3 3 0 1 0 0-6 3 3 0 0 0 0 6", "box": "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10", "wallet": "M3 5h18v14H3zM14 10h7v5h-7z", "check": "M4 12l5 5L20 6", "info": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 8v6m0-10v1"};
function myfntInvoiceIcon(k){return `<svg class="mf-inv-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MYFNT_INVOICE_ICONS[k]||MYFNT_INVOICE_ICONS.info}"/></svg>`;}
function openInvoice(){
  const b=bookingById(state.activeBookingId);if(!b)return;
  const c=appSettings().company||{},fmt=n=>numberText(Number(n||0))+' '+currencyLabel(b);
  const safe=v=>escapeHtml(String(v??''));
  const row=(label,value,{always=false}={})=>{
    const text=String(value??'').trim();
    if(!always&&(!text||text==='—'))return '';
    return `<div class="invoice-detail"><span>${myfntInvoiceIcon(({"عنوان المناسبة":"pin","وقت المناسبة":"clock","نوع الحجز":"check","مدة الحجز المؤقت":"clock","العربون المطلوب":"wallet","الناقص من العربون":"wallet"})[label])}${safe(label)}</span><b>${safe(text)}</b></div>`;
  };
  const logo='<div class="invoice-logo invoice-logo--fallback">م</div>';
  const conditions=String(c.terms||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const htmlTerms=conditions.length?`<div class="invoice-section-title">شروط الحجز</div><ol class="invoice-terms">${conditions.map(t=>`<li>${safe(t)}</li>`).join('')}</ol>`:'';
  const phones=[c.phone,c.phone2].filter(Boolean).map(v=>window.MyfntPhone?.display?.(v)||v).join(' · ');
  const barcodeRef=myfntBookingBarcodeRef(b);
  const pkg=packageById(b.packageId)||{};const issued=myfntInvoiceDate(isoDate(new Date())); const issueTime=new Intl.DateTimeFormat("ar-YE-u-nu-latn",{hour:"2-digit",minute:"2-digit"}).format(new Date());
  const identity=String(b.identityNumber||'').trim();const identityLabel=b.identityType==='passport'?'رقم الجواز / ':'رقم الهوية / ';
  const finance=(label,value,words=false)=>`<div class="mf-inv-fin-cell"><small>${myfntInvoiceIcon("wallet")}${safe(label)}</small><strong dir="ltr">${safe(numberText(Number(value||0)))}</strong>${words?`<span>${safe(amountWords(value,b.currency))}</span>`:''}</div>`;
  document.getElementById('invoiceContent').innerHTML=`<div class="invoice-heading mf-inv-head">${logo}<div class="mf-inv-company"><h2>${safe(c.name||'مايفنت')}</h2>${c.description?`<p>${safe(c.description)}</p>`:''}${c.addresses?`<small>${safe(c.addresses)}</small>`:''}</div><div class="mf-inv-doc"><strong>فاتورة حجز</strong><span>رقم / ${safe(bookingNumberFor(b))}</span><small>${myfntInvoiceIcon("calendar")}${safe(issued)}</small><small>${myfntInvoiceIcon("clock")}${safe(issueTime)}</small></div></div>
    <div class="mf-inv-client${identity?'':' mf-inv-no-id'}"><div><span>${myfntInvoiceIcon("user")}السيد / </span><b>${safe(b.name||'—')}</b></div><div><span>${myfntInvoiceIcon("phone")}جوال / </span><b dir="ltr">${safe(b.phone||'—')}</b></div>${identity?`<div><span>${myfntInvoiceIcon("id")}${safe(identityLabel)}</span><b dir="ltr">${safe(identity)}</b></div>`:''}</div>
    <div class="mf-inv-event"><div><small>${myfntInvoiceIcon("calendar")}تاريخ المناسبة</small><b>${safe(myfntInvoiceDate(b.date))}</b><span>الموافق ${safe(b.date?formatHijriDate(b.date):'—')}</span></div><div class="mf-inv-package"><small>الباقة</small><b>${myfntInvoiceIcon("box")} ${safe(pkg.name||b.type||'—')}</b></div></div>
    <div class="invoice-details mf-inv-meta">${row('عنوان المناسبة',b.address)}${b.hasTime?row('وقت المناسبة',bookingTimeLabel(b)):''}${row('نوع الحجز',myfntInvoiceStatus(b))+row('مدة الحجز المؤقت',myfntInvoiceDuration(b))}${b.depositPending?row('العربون المطلوب',fmt(b.depositRequired))+row('الناقص من العربون',fmt(Math.max(0,Number(b.depositRequired)-Number(b.paid)))):''}</div>


    <div class="mf-inv-fin"><div class="mf-inv-fin-cell"><small>${myfntInvoiceIcon("wallet")}العملة</small><strong>${safe(currencyLabel(b))}</strong></div>${finance('إجمالي قيمة الحجز',b.amount,true)}${finance('المدفوع',b.paid)}${finance('المتبقي',remainingFor(b))}</div>
    ${b.notes?.trim()?`<div class="invoice-section-title">ملاحظات المناسبة</div><p class="invoice-notes">${safe(b.notes)}</p>`:''}
    ${htmlTerms}
    <div class="invoice-footer mf-inv-footer"><div class="mf-inv-contact"><strong>${safe(c.name||'مايفنت')}</strong>${phones?`<span>للتواصل / <b dir="ltr">${safe(phones)}</b></span>`:''}<span>المستخدم / ${safe(myfntPrintOperator())}</span><span>تاريخ الطباعة / <b data-mf-print-date>${safe(myfntPrintDate())}</b></span></div><div class="mf-inv-code">${myfntBarcodeSvg(barcodeRef)}</div><small class="mf-inv-disclaimer">مستند إلكتروني من مايفنت — الباركود مرجع للحجز وليس إثباتًا للدفع.</small></div>`;
  openWindow('invoiceWindow');
  window.MyfntCatalogRuntime?.showInvoice?.(b);
  // RC91: عاين السند فورًا، ثم حمّل شعار الشركة من مخزن الوسائط دون تأخير فتح النافذة.
  // مرجع media:company-logo ليس رابط صورة؛ لا ندخله مباشرة في src.
  refreshCompanyLogoDisplays();
}

// تصدير الفاتورة: فتح مستند طباعة مستقل بنفس HTML وCSS الخاصين بالمعاينة.
// يمكن للمستخدم اختيار «حفظ كملف PDF» من نافذة الطباعة في Chrome أو Safari.
async function printInvoicePreview(){
  const sheet=document.getElementById("invoiceContent");
  if(!sheet?.innerHTML?.trim()){showToast("اعرض الفاتورة أولاً","warning");return;}
  const booking=bookingById(state.activeBookingId);
  const number=booking?bookingNumberFor(booking):"مايفنت";
  const popup=window.open("","_blank");
  if(!popup){showToast("اسمح بالنوافذ المنبثقة لطباعة الفاتورة","warning");return;}
  const safeTitle=escapeHtml(`فاتورة الحجز ${number}`);
  try{if(booking)await myfntInvoiceCatalog(booking);}catch(error){popup.close();showToast(error.message,'warning');return;}
  const copy=sheet.cloneNode(true),sc=window.OzanScope?.read?.();
  try{const url=await window.MyfntMedia?.companyLogoPrintUrl?.(appSettings().company);
   const active=window.OzanScope?.read?.();if(!active||active.companyId!==sc?.companyId||active.userId!==sc?.userId||active.sessionId!==sc?.sessionId){popup.close();return;}
   const target=copy.querySelector('.invoice-heading .invoice-logo');
   if(target&&url){const img=document.createElement('img');img.className='invoice-logo';img.alt='شعار الشركة';img.src=url;target.replaceWith(img);}
   else if(target?.tagName==='IMG'){const fallback=document.createElement('div');fallback.className='invoice-logo invoice-logo--fallback';fallback.textContent='م';target.replaceWith(fallback);}
  }catch(error){const target=copy.querySelector('.invoice-heading img.invoice-logo');if(target){const fallback=document.createElement('div');fallback.className='invoice-logo invoice-logo--fallback';fallback.textContent='م';target.replaceWith(fallback);}}
  if(popup.closed)return;
  const safeMarkup=copy.innerHTML;
  // لا نستخدم نافذة التطبيق كاملة: ملف الطباعة مستقل، مما يمنع إخفاء الفاتورة بسبب قواعد طباعة الواجهة.
  popup.document.open();
  popup.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><base href="${escapeHtml(document.baseURI)}"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Almarai:wght@300;400;700;800&display=swap"><style>${document.getElementById('myfnt-local-fonts')?.textContent||''}${window.MyfntInvoicePrintCss||''}</style></head><body><div class="print-tools"><button type="button" onclick="window.print()">حفظ PDF / طباعة</button></div><article class="invoice-sheet">${safeMarkup}</article></body></html>`);
  popup.document.close();
  const stamp=()=>{const el=popup.document.querySelector('[data-mf-print-date]');if(el)el.textContent=myfntPrintDate();};popup.addEventListener('beforeprint',stamp);stamp();
  // لا نغلق المستند آليًا: يظل المستخدم قادرًا على حفظ PDF أو معاينة الطباعة مجددًا.
  const fitPage=()=>{const article=popup.document.querySelector('.invoice-sheet');if(!article)return;article.classList.remove('mf-inv-single-page');const old=article.style.minHeight;article.style.minHeight='0';const previousWidth=article.style.width;article.style.width='186mm';const fits=article.scrollHeight<=Math.floor(273*96/25.4)-4;article.style.minHeight=old;article.style.width=previousWidth;article.classList.toggle('mf-inv-single-page',fits);};popup.addEventListener('beforeprint',fitPage);fitPage();popup.document.fonts?.ready?.then(fitPage).catch(()=>{});
  popup.focus();
}

/* Core Choice: booking settings chips */
document.addEventListener('click',e=>{const btn=e.target.closest('[data-required-field],[data-booking-visible]');if(!btn||btn.disabled)return;e.preventDefault();e.stopPropagation();window.MyfntChoice?.toggle?.(btn);},{passive:false});

// Read-only calculator suggestion; does not create a payment or change booking data.
window.MyfntBookingDepositSuggestion = function(id){
  const selected = selectedBookingPackage();
  const pkg = id ? allPackages().find(p => String(p.id)===String(id)) : selected;
  if(!pkg || (selected && String(pkg.id)!==String(selected.id))) return null;
  return {deposit: Number(pkg.deposit)||0};
};
