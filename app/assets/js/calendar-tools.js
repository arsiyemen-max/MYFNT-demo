/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: أدوات اختيار الأيام وإظهار التوفر في التقويم.
 * الدوال الأساسية الموجودة: `availabilityMonthDate`، `getAvailableMonthData`، `buildAvailableDatesText`، `syncAvailableDatesMonth`، `moveAvailabilityMonth`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: قلل عمليات حساب الشهر وإعادة بناء الأيام مع كل تفاعل.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
"use strict";
/* OZAN 1.9.7 — محرك موحد للتواريخ المتاحة.
   مصدر بيانات الدومين عبر BookingRepository؛ فتح النافذة يبدأ بالشهر الحالي،
   والتنقل من داخلها مستقل، وأي تغيير لشهر التقويم يُحدّثها تلقائياً. */
let ozAvailableDatesText="";
let ozAvailabilityMonth=null;
const ozAvailabilityStatus=new Set(["confirmed","pending","completed"]);

// تحويل التاريخ إلى أول يوم من الشهر دون التأثر بوقت الجهاز.
function availabilityMonthDate(value){
 const d=value instanceof Date?value:new Date();
 return Number.isFinite(d.getTime())?new Date(d.getFullYear(),d.getMonth(),1):new Date(new Date().getFullYear(),new Date().getMonth(),1);
}
// تُحسب الأيام بناء على البيانات الفعلية، مع استبعاد الملغى والمحذوف،
// وعدم احتساب أيام الشهر السابق حتى إن ظهرت ضمن شبكة التقويم.
function getAvailableMonthData(monthDate,bookings=window.MyfntRepositories?.bookings?.all?.()||[],todayDate=new Date()){
 const shown=availabilityMonthDate(monthDate),year=shown.getFullYear(),month=shown.getMonth();
 const today=isoDate(todayDate),busy=new Set();
 for(const b of Array.isArray(bookings)?bookings:[]){
  if(!b||typeof b.date!=="string"||!/^(\d{4})-(\d{2})-(\d{2})$/.test(b.date))continue;
  if(b.status==="cancelled"||b.status==="archived"||b.status==="deleted"||b.deletedAt||b.trashedAt||b.isDeleted)continue;
  // أي حالة غير ملغاة تحفظ انشغال اليوم، بما فيها الحالات القديمة المحتملة.
  busy.add(b.date);
 }
 const days=[],past=[],booked=[];
 for(let day=1,total=new Date(year,month+1,0).getDate();day<=total;day++){
  const date=new Date(year,month,day),iso=isoDate(date);
  if(iso<today){past.push(iso);continue;}
  if(busy.has(iso)){booked.push(iso);continue;}
  days.push({iso,label:`${WEEKDAY_AR[date.getDay()]} ${en(day)} ${MONTH_AR[month]} ${en(year)}`});
 }
 return {year,month,heading:`${MONTH_AR[month]} (${en(String(month+1).padStart(2,"0"))}) ${en(year)}`,days,pastCount:past.length,bookedCount:booked.length,
  total:new Date(year,month+1,0).getDate(),today};
}
let availabilityFlight=null,availabilityToken=0;
function availabilityOwner(){const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);}
function availabilityRevision(month){const from=isoDate(month),to=isoDate(new Date(month.getFullYear(),month.getMonth()+1,0));return window.MyfntBookingCacheRevisions?.markers(from,to)??Number(window.__myfntBookingsRevision||0);}
function buildAvailableDatesText(){
 const month=availabilityMonthDate(ozAvailabilityMonth||new Date()),owner=availabilityOwner(),revision=availabilityRevision(month),key=JSON.stringify([owner,isoDate(month),revision]);
 if(availabilityFlight?.key===key)return availabilityFlight.promise;
 availabilityFlight?.controller.abort();const controller=new AbortController(),token=++availabilityToken;
 const current=()=>token===availabilityToken&&owner===availabilityOwner()&&isoDate(month)===isoDate(availabilityMonthDate(ozAvailabilityMonth||new Date()))&&revision===availabilityRevision(month);
 ozAvailableDatesText='';
 const host=$("#availableDatesList"),label=$("#availableMonthLabel");if(label)label.textContent=getAvailableMonthData(month,[]).heading;
 if(host)host.textContent='جاري التحقق من التواريخ المحلية…';
 const promise=(async()=>{
  await Promise.resolve();
  try{
   const session=window.OzanScope?.read?.();let rows;
   if(session?.companyId&&session?.userId){
    if(!window.MyfntQuery?.bookingsCalendarRange)throw Error('AVAILABILITY_QUERY_UNAVAILABLE');
    const from=isoDate(month),to=isoDate(new Date(month.getFullYear(),month.getMonth()+1,0));
    rows=window.MyfntCalendarData?.verifiedRange?.(from,to)??await window.MyfntQuery.bookingsCalendarRange({from,to,signal:controller.signal});
    if(!Array.isArray(rows))throw Error('AVAILABILITY_INVALID_RESULT');
   }else rows=window.MyfntRepositories?.bookings?.all?.()||[];
   if(!current())return null;
   return paintAvailableDates(getAvailableMonthData(month,rows));
  }catch(error){if(current()&&error?.name!=='AbortError'&&host)host.textContent='تعذر التحقق من التواريخ المحلية. حاول مرة أخرى.';return null;}
  finally{if(availabilityFlight?.token===token)availabilityFlight=null;}
 })();
 availabilityFlight={key,token,controller,promise};return promise;
}
function paintAvailableDates(data){
 const host=$("#availableDatesList"),label=$("#availableMonthLabel");
 if(label)label.textContent=data.heading;
 const company=window.MyfntRepositories?.settings?.get?.("company.name")||"مايفنت";
 const reason=data.pastCount===data.total?"هذا الشهر مضى بالكامل؛ انتقل إلى شهر قادم.":
  data.bookedCount?"لا توجد أيام خالية قادمة في هذا الشهر؛ اختر شهراً آخر.":"لا توجد أيام قادمة في هذا الشهر.";
 ozAvailableDatesText=`${company} — التواريخ المتاحة في ${data.heading}\n${data.days.length?data.days.map(d=>`• ${d.label}`).join("\n"):reason}\nملاحظة: التوافر قابل للتغيير.`;
 if(!host)return data;
 host.innerHTML=`<div class="oz-available-heading"><i class="fa-solid fa-calendar-check" aria-hidden="true"></i> ${escapeHtml(data.heading)} · ${en(data.days.length)} يوم متاح</div><div class="oz-available-dates">${data.days.map(d=>`<div class="oz-available-day"><i class="fa-solid fa-calendar-day" aria-hidden="true"></i><span>${escapeHtml(d.label)}</span></div>`).join("")||`<div class="oz-available-empty"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>${reason}</span><button type="button" id="availableJumpBtn" class="secondary-btn"><i class="fa-solid fa-calendar-days" aria-hidden="true"></i> اختيار شهر آخر</button></div>`}</div>`;
 return data;
}
function syncAvailableDatesMonth(month,{force=false}={}){
 ozAvailabilityMonth=availabilityMonthDate(month);
 // النافذة المفتوحة تتبع التقويم في نفس اللحظة. لا داعي لرسم نافذة مغلقة.
 if(force||$("#availableDatesWindow")?.classList.contains("is-open"))buildAvailableDatesText();
}
function moveAvailabilityMonth(delta){
 const d=ozAvailabilityMonth||new Date();
 syncAvailableDatesMonth(new Date(d.getFullYear(),d.getMonth()+delta,1),{force:true});
}
async function copyAvailableDates(){
 if(!await buildAvailableDatesText())return showToast("تعذر التحقق من التواريخ المحلية","warning");
 try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(ozAvailableDatesText);
 else{const t=document.createElement("textarea");t.value=ozAvailableDatesText;t.style.position="fixed";t.style.opacity="0";document.body.appendChild(t);t.select();if(!document.execCommand("copy"))throw Error("COPY_UNAVAILABLE");t.remove();}
 showToast("تم نسخ تواريخ الشهر المعروض");}
 catch(e){showToast("تعذر النسخ؛ يمكنك استخدام زر المشاركة","warning");}
}
async function shareAvailableDates(){
 if(!await buildAvailableDatesText())return showToast("تعذر التحقق من التواريخ المحلية","warning");
 try{if(navigator.share)await navigator.share({title:"التواريخ المتاحة",text:ozAvailableDatesText});else await copyAvailableDates();}
 catch(e){if(e.name!=="AbortError")showToast("تعذرت المشاركة، استخدم النسخ","warning");}
}
function renderMonthPicker(){
  const host=$("#monthPickerGrid"), now=new Date(), cur=state.viewDate;
  if(!host)return;
  const months=MONTH_AR;
  let fmt=null;try{fmt=new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn',{month:'long',timeZone:'Asia/Riyadh'});}catch(_){}
  function hijriMonths(year,month){
    try{if(!fmt)return ['',''];
      const first=new Date(Date.UTC(year,month,1,12)),last=new Date(Date.UTC(year,month+1,0,12));
      return [fmt.format(first),fmt.format(last)];
    }catch(_){return ['',''];}
  }
  host.innerHTML=[now.getFullYear(),now.getFullYear()+1].map(year=>`<section class="mf-month-year"><h3 class="mf-month-year-title">${en(year)}</h3><div class="oz-month-grid">${months.map((name,m)=>{
    const [startH,endH]=hijriMonths(year,m);
    return `<button type="button" class="oz-month-option mf-month-option ${cur.getFullYear()===year&&cur.getMonth()===m?'is-current':''}" data-year="${year}" data-month="${m}" aria-label="الانتقال إلى ${name} ${year}"><strong class="mf-month-label">${escapeHtml(name)}</strong><span class="mf-month-number-row"><small class="mf-month-hijri">${escapeHtml(startH)}</small><b class="mf-month-number">${en(String(m+1))}</b><small class="mf-month-hijri">${escapeHtml(endH)}</small></span></button>`;
  }).join('')}</div></section>`).join('');
}
function initCalendarTools(){
 document.addEventListener("myfnt:hydrated",()=>{if($("#availableDatesWindow")?.classList.contains("is-open"))void buildAvailableDatesText();});
 $("#availablePrevMonth")?.addEventListener("click",()=>moveAvailabilityMonth(-1));
 $("#availableNextMonth")?.addEventListener("click",()=>moveAvailabilityMonth(1));
 $("#availableDatesBtn")?.addEventListener("click",()=>{
   // عند كل فتح ابدأ بالشهر الحالي، حتى بعد التصفح اليدوي السابق.
   syncAvailableDatesMonth(state.viewDate||new Date(),{force:true});openWindow("availableDatesWindow");
 });
 $("#availableDatesList")?.addEventListener("click",e=>{if(e.target.closest("#availableJumpBtn")){renderMonthPicker();switchWindow("monthPickerWindow");}});
 $("#monthPickerBtn")?.addEventListener("click",()=>{renderMonthPicker();openWindow("monthPickerWindow");});
 $("#copyAvailableDates")?.addEventListener("click",copyAvailableDates);
 $("#shareAvailableDates")?.addEventListener("click",shareAvailableDates);
 $("#monthPickerGrid")?.addEventListener("click",event=>{
  const btn=event.target.closest("[data-year][data-month]");if(!btn)return;
  const year=Number(btn.dataset.year),month=Number(btn.dataset.month);
  if(!Number.isInteger(year)||!Number.isInteger(month)||month<0||month>11)return;
  state.viewDate=new Date(year,month,1);state.selectedDate="";state.hasExplicitDateSelection=false;
  state.viewFilter="all";state.renderLimit=40;state.timelinePositioned=false;
  renderCalendar();renderFilterState();renderBookings();syncAvailableDatesMonth(state.viewDate);closeWindow("monthPickerWindow");
  showToast(`تم الانتقال إلى ${MONTH_AR[month]} ${en(year)}`);
 });
}
// نافذة يوم محدد: الحجوزات الفعلية وزر إضافة حجز آخر في الأسفل.
function openDayBookings(value){
 const heading=$("#dayBookingsTitle"),host=$("#dayBookingsList");if(!heading||!host)return;
 heading.textContent=formatDateLabel(value);host.replaceChildren();
 const records=(window.MyfntMonthData?.forDate?.(value)||[]).filter(b=>!["cancelled","archived"].includes(b.status)&&!b.deletedAt);
 const group=document.createDocumentFragment();records.forEach(b=>group.appendChild(createBookingCard(b)));
 host.appendChild(group);$("#dayBookingsAdd").dataset.date=value;openWindow("dayBookingsWindow");
 window.MyfntCatalogRuntime?.showDay?.(value);
}
function initDayBookings(){
 $("#dayBookingsList")?.addEventListener("click",e=>{
  const card=e.target.closest(".booking-card[data-id]");if(!card)return;
  const b=window.MyfntRepositories?.bookings?.get?.(card.dataset.id);if(b)openPreview(b);
 });
 $("#dayBookingsAdd")?.addEventListener("click",e=>{state.selectedDate=e.currentTarget.dataset.date;state.hasExplicitDateSelection=true;openBookingForm();});
}
