/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: حالة التطبيق العامة والقيم المبدئية وأساس التخزين.
 * الدوال الأساسية الموجودة: `activityDefaultPackages`، `normalizePackages`، `show`، `markStale`، `announce`.
 * نقطة التكامل: `MyfntFoundationStoragePolicy`، `MyfntTabGuard`، `__myfntBookingsRevision`.
 * آلية العمل والأداء: يستدعى مبكرًا؛ لا تُنشأ فيه عمليات ثقيلة عند كل فتح نافذة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
// OZAN V1.9.1 — assets/js/core.js
// النواة: إعدادات التطبيق وحالته والتخزين المحلي وأساسيات المزامنة
"use strict";

// RC170: one child-list observer, one minimal connected root set per delivery.
// Subscribers own their selector; no retained DOM references between deliveries.
window.MyfntDomLifecycle=(()=>{
  const listeners=new Map();let observer=null;
  function subscribe(key,callback){
    if(typeof callback!=='function')throw new TypeError('DOM lifecycle callback required');
    listeners.set(key,callback);
    if(!observer){
      observer=new MutationObserver(records=>{
        const added=new Set();
        for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1&&node.isConnected)added.add(node);
        const roots=[...added].filter(node=>{for(let p=node.parentElement;p;p=p.parentElement)if(added.has(p))return false;return true;});
        if(!roots.length)return;
        for(const [key,fn] of [...listeners]){
          if(listeners.get(key)!==fn)continue;
          try{fn(roots);}catch(error){console.error('[Myfnt DOM lifecycle]',key,error);}
        }
      });
      observer.observe(document.documentElement,{childList:true,subtree:true});
    }
    return ()=>{if(listeners.get(key)!==callback)return;listeners.delete(key);if(!listeners.size){observer.disconnect();observer=null;}};
  }
  return Object.freeze({subscribe});
})();

const APP_VERSION = String(document.querySelector('meta[name="ozan-app-version"]')?.content || 'unknown');
const MF_DEFAULTS = window.MyfntDefaults || {};
// One-time fresh foundation for a user who explicitly opted out of preserving previous data.
// Runs BEFORE auth.js seeds the three demo fixtures and BEFORE domain stores are loaded.
// This is not a recurring cache wipe: the marker is set once for foundation v17.
/* Non-destructive foundation policy: app updates must never clear customer data.
 * Legacy localStorage keys remain readable; any future migration must be explicit,
 * versioned, transactional, and preserve a recoverable backup.
 */
window.MyfntFoundationStoragePolicy = Object.freeze({ version: 1, destructiveCleanup: false });

const STORAGE_KEY = "ozan.bookings.v1";
const SETTINGS_KEY = "ozan.settings.v2";
const PACKAGES_KEY = "ozan.packages.v1";
const RECEIPTS_KEY = "ozan.receipts.v1";
const SPECIAL_DAYS_KEY = "ozan.special-days.v1";
const NOTIFICATION_READ_KEY = "ozan.notifications.read.v1";
const SYNC_AUDIT_KEY = "ozan.sync-audit.v1";
let installPromptEvent = null;

const WEEKDAY_AR = ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const MONTH_AR = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
const STATUS = {
  confirmed: { label: "مؤكد", className: "status-badge--confirmed", icon: "fa-circle-check" },
  pending: { label: "مؤقت", className: "status-badge--pending", icon: "fa-clock" },
  cancelled: { label: "ملغي", className: "status-badge--cancelled", icon: "fa-circle-xmark" },
  completed: { label: "مكتمل", className: "status-badge--completed", icon: "fa-circle-check" },
  archived: { label: "مؤرشف", className: "status-badge--archived", icon: "fa-box-archive" }
};

// Fallback catalogue when no company activity is known yet. Signed-in workspaces use their activity catalogue.
const DEFAULT_PACKAGES = [
 {id:"p1",name:"العرض الأول",icon:"fa-star",price:0,seasonPrice:0,deposit:0,status:"active",builtIn:true,allowDoubleBooking:false,allowDiscount:true},
 {id:"p2",name:"العرض الثاني",icon:"fa-crown",price:0,seasonPrice:0,deposit:0,status:"active",builtIn:true,allowDoubleBooking:false,allowDiscount:true},
 {id:"p3",name:"العرض الثالث",icon:"fa-gem",price:0,seasonPrice:0,deposit:0,status:"active",builtIn:true,allowDoubleBooking:false,allowDiscount:true},
 {id:"p4",name:"العرض الرابع",icon:"fa-gift",price:0,seasonPrice:0,deposit:0,status:"active",builtIn:true,allowDoubleBooking:false,allowDiscount:true},
 {id:"p5",name:"العرض الخامس",icon:"fa-calendar-days",price:0,seasonPrice:0,deposit:0,status:"active",builtIn:true,allowDoubleBooking:false,allowDiscount:true}
];
function activityDefaultPackages(){
 try{
  const scope=window.OzanScope?.read?.(),raw=JSON.parse(localStorage.getItem('ozan.auth.demo.v1')||'null');
  const company=raw?.companies?.find(c=>c.id===scope?.companyId),activity=window.OzanAuthData?.businessTypes?.find(t=>t.id===company?.type);
  if(company?.isVisitorTrial===true&&company.visitorPresetVersion===2&&Array.isArray(company.onboardingPackages)&&company.onboardingPackages.length===5)return company.onboardingPackages.map(p=>({...p}));
  if(!activity?.packages?.length)return DEFAULT_PACKAGES;
  // The immutable signup choice is the authority for the five startup slots.
  if(Array.isArray(company.onboardingPackages)&&company.onboardingPackages.length===5)
   return company.onboardingPackages.map(p=>({...p}));
  const chosen=Array.isArray(company?.selectedPackages)?company.selectedPackages:[0,1,2,3,4];
  return window.MyfntOnboardingPackages?.build?.(activity,chosen)||DEFAULT_PACKAGES;
 }catch{return DEFAULT_PACKAGES;}
}
function normalizePackages(list,{authoritative=false}={}){
 const source=Array.isArray(list)?list:[];
 // RC10: server workspace hydration is authoritative. Never supplement it with
 // visitor/demo defaults or replace hidden packages when the company has fewer
 // than five rows. Persisted tenant rows are never deleted by this function.
 if(authoritative){
  const seen=new Map(),slotIds=new Map(),out=[];
  for(const item of source){
   if(!item||typeof item.id!=="string"||!item.id)continue;
   const id=item.id,slot=/^p[1-5]$/.test(id)?id:null;
   if(seen.has(id)){
    if(JSON.stringify(seen.get(id))!==JSON.stringify(item))throw Error('تعارض هوية باقة في بيانات الشركة؛ تم إيقاف العرض قبل الدمج');
    continue;
   }
   if(slot&&slotIds.has(slot)&&slotIds.get(slot)!==id)throw Error('تعارض معرف باقة تأسيسية؛ راجع المزامنة قبل الحفظ');
   if(slot)slotIds.set(slot,id);
   seen.set(id,item);
   out.push({...item,status:item.status==="hidden"?"hidden":"active",builtIn:Boolean(slot||item.builtIn||item.built_in||item.is_builtin||item.payload?.built_in),
    deposit:Number(item.deposit||0),allowDoubleBooking:Boolean(item.allowDoubleBooking),allowDiscount:item.allowDiscount!==false});
  }
  return out;
 }
 const defaults=activityDefaultPackages();
 const existing=new Map(source.filter(x=>x&&typeof x.id==="string"&&x.id).map(x=>[x.id,x]));
 const base=defaults.map(d=>({...d,...existing.get(d.id),id:d.id,builtIn:true,status:existing.get(d.id)?.status==="hidden"?"hidden":"active",allowDoubleBooking:Boolean(existing.get(d.id)?.allowDoubleBooking??d.allowDoubleBooking),allowDiscount:(existing.get(d.id)?.allowDiscount??d.allowDiscount)!==false}));
 const defaultIds=new Set(defaults.map(d=>d.id));
 const custom=source.filter(x=>x&&typeof x.id==="string"&&!defaultIds.has(x.id));
 return [...base,...custom.map(x=>({...x,builtIn:Boolean(x.builtIn),status:x.status==="hidden"?"hidden":"active",deposit:Number(x.deposit||0),allowDoubleBooking:Boolean(x.allowDoubleBooking),allowDiscount:x.allowDiscount!==false}))];
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// V2.9.3: another live tab changes the same account: freeze editing instead of
// silently overwriting its bookings, customer directory or financial journal.
// This protects against ordinary background-tab edits, NOT simultaneous cross-device writes.
const MyfntTabGuard=(()=>{
 const tracked=new Set(['ozan.bookings.v1','ozan.receipts.v1','ozan.customers.directory.v1',
  'ozan.finance.audit.v1','ozan.finance.journal.v1','ozan.finance.customers.v1',
  'ozan.packages.v1','ozan.settings.v2','ozan.special-days.v1']);
 let stale=false;
 const protectedKey=key=>tracked.has(key);
 const tabId=crypto?.randomUUID?.()||('tab-'+Math.random().toString(36).slice(2));
 const workspace=()=>String(window.OzanScope?.read?.()?.companyId||'');
 const SIGNAL='myfnt.tab-signal.v1';
 const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('myfnt-domain-v1'):null;
 function show(){
  if(document.getElementById('myfntStaleTab'))return;
  const root=document.createElement('div');root.id='myfntStaleTab';
  root.setAttribute('role','alertdialog');root.setAttribute('aria-modal','true');
  root.setAttribute('aria-label','تم تحديث البيانات في تبويب آخر');
  root.style.cssText='position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;padding:20px;background:rgba(18,19,30,.88);direction:rtl;font-family:inherit';
  const panel=document.createElement('div');panel.style.cssText='max-width:420px;width:100%;padding:28px;border-radius:20px;background:#fff;color:#27222a;box-shadow:0 10px 35px #0005;text-align:center';
  const title=document.createElement('h2');title.textContent='البيانات تغيّرت في نافذة أخرى';
  const msg=document.createElement('p');msg.textContent='أوقفنا التعديلات في هذه النافذة حتى لا تُستبدل الحجوزات أو السندات ببيانات قديمة. أعد تحميل التطبيق لمتابعة العمل بأحدث البيانات.';
  const btn=document.createElement('button');btn.type='button';btn.textContent='إعادة تحميل البيانات';
  btn.style.cssText='padding:12px 20px;border:none;border-radius:12px;color:white;background:#C4014D;font:inherit;cursor:pointer';
  btn.addEventListener('click',()=>window.location.reload());panel.append(title,msg,btn);root.append(panel);document.body.append(root);btn.focus();
 }
 function markStale(){
  if(stale)return;stale=true;
  if(document.body)show();else document.addEventListener('DOMContentLoaded',show,{once:true});
 }
 window.addEventListener('storage',event=>{
  if(!event.key || event.key==='ozan.auth.session.v1')return;
  if(event.key===SIGNAL){try{const msg=JSON.parse(event.newValue||'null');if(msg?.sender!==tabId&&msg?.workspace===workspace())markStale();}catch{}return;}
  const key=[...tracked].find(k=>event.key===window.OzanScope?.scopedKey(k));
  if(key)markStale();
 });
 if(channel)channel.addEventListener('message',event=>{const msg=event.data||{};if(msg.sender===tabId||!msg.workspace||msg.workspace!==workspace())return;markStale();});
 function announce(kind='indexeddb-write'){const ws=workspace();if(!ws||stale)return;const msg={sender:tabId,workspace:ws,kind,at:Date.now()};try{channel?.postMessage(msg);}catch{}try{localStorage.setItem(SIGNAL,JSON.stringify(msg));}catch{}}
 return Object.freeze({isStale:()=>stale,protectedKey,announce,markStale});
})();
window.MyfntTabGuard=MyfntTabGuard;

// A memory-only write is never reported as durable. A failed booking/receipt save must roll back.
const safeStorage = {
  memory: new Map(),
  known: new Map(),
  get(key) {
    const scoped=window.OzanScope?.scopedKey(key)||key;
    if(this.memory.has(scoped))return this.memory.get(scoped);
    if(this.known.has(scoped))return this.known.get(scoped);
    try { const value=localStorage.getItem(scoped);this.known.set(scoped,value);return value; } catch { return null; }
  },
  set(key, value) {
    if(MyfntTabGuard.isStale()&&MyfntTabGuard.protectedKey(key))return false;
    const scoped=window.OzanScope?.scopedKey(key)||key;
    if(this.known.has(scoped)&&this.known.get(scoped)===value&&!this.memory.has(scoped))return true;
    try { localStorage.setItem(scoped,value);this.memory.delete(scoped);this.known.set(scoped,value);return true; }
    catch(error) { this.memory.set(scoped,value);this.known.delete(scoped);console.error('[OZAN storage] write failed; data is NOT durable',error?.name||'unknown');return false; }
  },
  remove(key) {
    if(MyfntTabGuard.isStale()&&MyfntTabGuard.protectedKey(key))return false;
    const scoped=window.OzanScope?.scopedKey(key)||key;this.memory.delete(scoped);this.known.delete(scoped);
    try { localStorage.removeItem(scoped);return true; } catch { return false; }
  },
  invalidate(scopedKey){if(scopedKey)this.known.delete(scopedKey);else this.known.clear();}
};
window.addEventListener('storage',event=>{if(event.key)safeStorage.invalidate(event.key);else safeStorage.invalidate();});

const state = {
  viewDate: startOfMonth(new Date()),
  selectedDate: "",
  bookings: [],
  customers: [],
  packages: [],
  receipts: [],
  specialDays: [],
  settings: {
    theme: MF_DEFAULTS.theme || "light",
    season: structuredClone(MF_DEFAULTS.season || { enabled: true, name: "موسم", start: `${new Date().getFullYear()}-03-10`, end: `${new Date().getFullYear()}-09-30` }),
    reminders: [...(MF_DEFAULTS.reminderDays || [10, 7, 3, 1, 0])],
    company: { name: "مايفنت", logo: "", description: "", phone: "", phone2: "", addresses: MF_DEFAULTS.defaultAddress || "الجمهورية اليمنية صنعاء", terms: "", receiptNotes: "", notifyTime: MF_DEFAULTS.notifyTime || "09:00", sms: "", whatsapp: "" },
    sync: { lastAt: 0, mode: "local", endpoint: MF_DEFAULTS.apiEndpoint || "/api/v1" },
    preferences:{currency:MF_DEFAULTS.currency||"YER",calendar:MF_DEFAULTS.calendar||"gregorian",language:MF_DEFAULTS.language||"ar",syncMode:MF_DEFAULTS.syncMode||"automatic",backupHour:"03:00"},
    alertTemplates:null,
    bookingUi: { calendarPinned: true, calendarCollapsed: false, customerNameWords: 0, requireExactDeposit: false, allowBookingOverpayment: false, allowReceiptOverRemaining: false, allowManualPackagePrice: true, showAddress: false, requiredFields: { name: true, phone: false, date: true, package: false, amount: false, paid: false, notes: false, address: false, identityNumber: false }, showHijri: true, showDaysRemaining: true, showAvailability: true, showAmountWords: true, showClockButton: true, showTodayButton: true, showNearestButton: true, showNotes: true, showIdentity: false, showIdentityCamera: true, showPhoneCountry: true, showContactPicker: true }
  },
  viewFilter: "all",
  renderLimit: 40,
  searchTimer: null,
  swipeStart: null,
  isSwiping: false,
  activeBookingId: null,
  windowStack: [],
  notificationRead: new Set(),
  notificationDismissed: new Set(),
  notificationReadAt: {},
  suppressCalendarClickUntil: 0,
  lastCreatedBookingId: null,
  refreshBusy: false,
  timelinePositioned: false,
  hasExplicitDateSelection: false,
  transitionToken: 0, syncAudit: { lastAt:0, simulated:[], pending:[] }
};

/* ---------- English digits everywhere ---------- */
function toEnglishDigits(value = "") {
  return String(value)
    .replace(/[٠-٩]/g, d => "0123456789"["٠١٢٣٤٥٦٧٨٩".indexOf(d)])
    .replace(/[۰-۹]/g, d => "0123456789"["۰۱۲۳۴۵۶۷۸۹".indexOf(d)]);
}
function en(value = "") { return toEnglishDigits(value); }
const mfNumberFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
function numberText(value) {
  return mfNumberFormatter.format(Number(value || 0));
}
function normalizeNumericInput(input) {
  const next = toEnglishDigits(input.value);
  if (next !== input.value) input.value = next;
}

function startOfMonth(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
function parseIso(value) {
  const [y,m,d] = String(value).split("-").map(Number);
  return new Date(y, m-1, d);
}
function uid(prefix="id") { return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`; }
function escapeHtml(value="") {
  return String(value).replace(/[&<>'"]/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[ch]));
}
function formatAppDate(value, options={}) {
  if(!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return "—";
  const d=parseIso(value); if(Number.isNaN(d.getTime())) return "—";
  const cfg={weekday:true,monthName:true,monthNumber:true,year:true,...options};
  const parts=[];
  if(cfg.weekday) parts.push(WEEKDAY_AR[d.getDay()]);
  parts.push(en(d.getDate()));
  if(cfg.monthName) parts.push(MONTH_AR[d.getMonth()]);
  if(cfg.monthNumber) parts.push(`(${en(d.getMonth()+1)})`);
  if(cfg.year) parts.push(en(d.getFullYear()));
  return parts.join(" ");
}
function formatDateLabel(value) { return formatAppDate(value); }
function formatGregorianDate(value) { return formatAppDate(value,{weekday:false}); }
// RC228: a date-only value is not an instant. Preserve its parsed local calendar day
// while reusing UTC formatters across timezone changes. No user data is retained.
let mfHijriLongFormatter=null,mfHijriMonthFormatter=null;
function formatHijriDate(value) {
  try {
    const local=parseIso(value),d=new Date(0);
    d.setUTCFullYear(local.getFullYear(),local.getMonth(),local.getDate());
    if(!mfHijriLongFormatter)mfHijriLongFormatter=new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
    if(!mfHijriMonthFormatter)mfHijriMonthFormatter=new Intl.DateTimeFormat("en-US-u-ca-islamic-umalqura",{month:"numeric",timeZone:"UTC"});
    const longParts=mfHijriLongFormatter.formatToParts(d);
    const pick=t=>longParts.find(x=>x.type===t)?.value||"";
    const monthNo=mfHijriMonthFormatter.format(d);
    return `${en(pick("day"))} ${pick("month")} (${en(monthNo)}) ${en(pick("year"))} هـ`.replace(/\s+/g," ").trim();
  } catch { return "التاريخ الهجري غير متاح"; }
}

function daysFromToday(value) {
  const a = parseIso(isoDate(new Date()));
  const b = parseIso(value);
  return Math.round((b-a)/86400000);
}
function formatAuditTimestamp(value){
  const d=new Date(Number(value||0)); if(Number.isNaN(d.getTime())) return "—";
  return `${WEEKDAY_AR[d.getDay()]} ${en(d.getDate())} ${MONTH_AR[d.getMonth()]} (${en(d.getMonth()+1)}) ${en(d.getFullYear())} · ${en(String(d.getHours()).padStart(2,"0"))}:${en(String(d.getMinutes()).padStart(2,"0"))}`;
}

function bookingWord(count) {
  if (count === 0) return "0 حجوزات";
  if (count === 1) return "حجز واحد";
  if (count === 2) return "حجزان";
  if (count >= 3 && count <= 10) return `${en(count)} حجوزات`;
  return `${en(count)} حجز`;
}
function normalizeSearch(value="") {
  return toEnglishDigits(value).toLowerCase().replace(/[أإآ]/g,"ا").replace(/ى/g,"ي").replace(/ة/g,"ه").replace(/[ًٌٍَُِّْـ]/g,"").replace(/\s+/g," ").trim();
}
// الموسم سنوي: نأخذ الشهر واليوم فقط، ويعمل حتى مع مواسم تعبر نهاية السنة.
function isSeasonDate(value) {
  const s=state.settings.season;
  if(!s?.enabled || !/^\d{4}-\d{2}-\d{2}$/.test(value||"") || !s.start || !s.end)return false;
  const day=value.slice(5),start=String(s.start).slice(5),end=String(s.end).slice(5);
  return start<=end ? day>=start&&day<=end : day>=start||day<=end;
}
function activeBookingsOnDate(value, ignoreId="") {
  return (window.MyfntRepositories?.bookings?.all?.()||state.bookings).filter(b => b.date === value && b.id !== ignoreId && !["cancelled","archived","deleted"].includes(b.status)&&!b.deletedAt&&!b.trashedAt&&!b.isDeleted);
}
function getSpecialDay(value) {
 const days=window.MyfntRepositories?.specialDays?.all?.()||state.specialDays;
 return days.find(x=>x.date===value||
  (x.kind==="range"&&value>=x.from&&value<=x.to)||
  (x.kind==="weekday"&&(!x.from||value>=x.from)&&(!x.to||value<=x.to)&&Array.isArray(x.weekdays)&&x.weekdays.includes(parseIso(value).getDay())))||null;
}
const CURRENCIES={YER:"ريال يمني",SAR:"ريال سعودي",USD:"دولار أمريكي"};
// RC93: عملة العملية المحفوظة مقدّمة على العملة الرئيسية للشركة؛ لا تحويل ضمني للمبالغ.
function currencyLabel(b){const code=(typeof b==='string'?b:b?.currency)||state.settings?.preferences?.currency||'YER';return CURRENCIES[code]||code;}
function remainingFor(booking) { return Math.max(0, Number(booking.amount || 0) - Number(booking.paid || 0)); }
// تحويل المبالغ الصحيحة إلى كلمات عربية، مع فصل اسم العملة عن الحساب المالي.
function amountWords(value, currency="YER") {
 const n=Number(value);if(!Number.isFinite(n)||n<0)return "—";
 const singular={YER:"ريال يمني",SAR:"ريال سعودي",USD:"دولار أمريكي"}[currency]||"ريال يمني";
 const ones=["","واحد","اثنان","ثلاثة","أربعة","خمسة","ستة","سبعة","ثمانية","تسعة"];
 const tens=["","عشرة","عشرون","ثلاثون","أربعون","خمسون","ستون","سبعون","ثمانون","تسعون"];
 const teens=["عشرة","أحد عشر","اثنا عشر","ثلاثة عشر","أربعة عشر","خمسة عشر","ستة عشر","سبعة عشر","ثمانية عشر","تسعة عشر"];
 const hundreds=["","مائة","مائتان","ثلاثمائة","أربعمائة","خمسمائة","ستمائة","سبعمائة","ثمانمائة","تسعمائة"];
 const and=arr=>arr.filter(Boolean).join(" و");
 function belowThousand(x){const h=Math.floor(x/100),r=x%100;
  const tail=r<10?ones[r]:r<20?teens[r-10]:and([ones[r%10],tens[Math.floor(r/10)]]);
  return and([hundreds[h],tail]);
 }
 function whole(x){if(x===0)return "صفر";const groups=[];
  for(const [div,single,dual,plural] of [[1000000000,"مليار","ملياران","مليارات"],[1000000,"مليون","مليونان","ملايين"],[1000,"ألف","ألفان","آلاف"]]){
   const part=Math.floor(x/div);x%=div;if(!part)continue;
   groups.push(part===1?single:part===2?dual:part<=10?belowThousand(part)+" "+plural:belowThousand(part)+" "+single);
  }
  if(x)groups.push(belowThousand(x));return and(groups);
 }
 // لا نحذف الأجزاء الكسرية بصمت: نعبر عنها بفلسين/سنتين عند وجودها.
 const cents=Math.round(n*100);const units=Math.floor(cents/100),fraction=cents%100;
 if(units>999999999999)return numberText(n)+" "+singular;
 const fractionName=currency==="USD"?"سنت":currency==="SAR"?"هللة":"فلس";
 return whole(units)+" "+singular+(fraction?" و"+whole(fraction)+" "+fractionName:"");
}
function bookingDeposit(b){if(b?.pricingSnapshot && Number.isSafeInteger(Number(b.pricingSnapshot.depositRequired)))return Number(b.pricingSnapshot.depositRequired);if(Number.isSafeInteger(Number(b?.depositRequired))&&Number(b.depositRequired)>0)return Number(b.depositRequired);const p=state.packages.find(p=>p.id===b?.packageId)||state.packages.find(p=>p.name===b?.type);return p?Number(p.deposit||0):null;}

function isValidBookingNumber(value){
  return window.MyfntSequences?.valid?.(value)??/^[1-9]\d*$/.test(String(value||''));
}
function allocateBookingNumber(){
  return window.MyfntSequences?.nextBooking?.()||String(Math.max(0,...(window.MyfntRepositories?.bookings?.all?.()||state.bookings).map(b=>Number(b.bookingNo)||0))+1);
}
function ensureBookingNumbers(list=[]){
  // Inspection only. Never rewrite an issued reference during hydration.
  return {list:list.map(b=>({...b})),changed:false};
}
function nextBookingNumber(){return allocateBookingNumber();}
function bookingNumberFor(booking){const number=String(booking?.bookingNo||'').trim();return number||'—';}

function normalizeBooking(raw) {
  if (!raw || typeof raw !== "object" || !raw.id || !raw.name || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date || "")) return null;
  let status = raw.status === "tentative" ? "pending" : raw.status;
  if (!STATUS[status]) status = "confirmed";
  return {
    id: String(raw.id), bookingNo: raw.bookingNo ? toEnglishDigits(String(raw.bookingNo)) : "", name: String(raw.name||"").trim(), phone: toEnglishDigits(String(raw.phone||"").trim()), address: String(raw.address||"").trim().slice(0,300),
    date: raw.date, type: String(raw.type||"مناسبة خاصة"), packageId: String(raw.packageId||""), status,
    identityType: raw.identityType==="passport"?"passport":"card", identityNumber:String(raw.identityNumber||"").trim().slice(0,40),
    hasTime:Boolean(raw.hasTime),timeFrom:String(raw.timeFrom||"09:00"),timeTo:String(raw.timeTo||"21:00"),annualRepeat:Boolean(raw.annualRepeat),currency:CURRENCIES[String(raw.currency||"YER")]?String(raw.currency||"YER"):"YER",externalCalendarUid:String(raw.externalCalendarUid||""),
    amount: Number(raw.amount||0), paid: Number(raw.paid||0), notes: String(raw.notes||""), customerId:String(raw.customerId||""), pricingSnapshot:raw.pricingSnapshot&&typeof raw.pricingSnapshot==="object"?{...raw.pricingSnapshot}:null,
    adjustments:Array.isArray(raw.adjustments)?raw.adjustments.filter(x=>x&&["add","discount"].includes(x.kind)&&Number.isFinite(Number(x.value))&&Number(x.value)>0).slice(-100).map(x=>({kind:x.kind,value:Number(x.value),reason:String(x.reason||"").slice(0,200),at:Number(x.at||0)})):[],
    temporaryHours: [12,24,48].includes(Number(raw.temporaryHours)) ? Number(raw.temporaryHours) : 24,
    temporaryExpiresAt: Number(raw.temporaryExpiresAt||0),
    depositPending:status==="pending"&&Boolean(raw.depositPending),depositRequired:Number.isFinite(Number(raw.depositRequired))&&Number(raw.depositRequired)>=0?Number(raw.depositRequired):0,depositPackageId:String(raw.depositPackageId||""),
    userId:String(raw.userId||""), companyId:String(raw.companyId||""),
    createdById:String(raw.createdById||""), createdBy: String(raw.createdBy||"المستخدم المحلي"), updatedById:String(raw.updatedById||raw.createdById||""),updatedBy:String(raw.updatedBy||raw.createdBy||"المستخدم المحلي"), createdAt: Number(raw.createdAt||Date.now()), updatedAt: Number(raw.updatedAt||raw.createdAt||Date.now()),
    serverVersion: Number(raw.serverVersion||0), syncStatus:String(raw.syncStatus||((Number(raw.serverVersion||0)>0)?'synced':'local'))
  };
}


function dedupeBookings(list=[]){
  const byId=new Map();
  for(const raw of list){ const b=normalizeBooking(raw); if(!b)continue; const prev=byId.get(b.id); if(!prev||b.updatedAt>=prev.updatedAt)byId.set(b.id,b); }
  // Different IDs are distinct transactions, even if all visible fields happen to match.
  return [...byId.values()].sort((a,b)=>a.createdAt-b.createdAt);
}
const OZ_DEFAULT_SETTINGS=JSON.parse(JSON.stringify(state.settings));
function loadState({readOnly=false}={}) {
  state.settings=JSON.parse(JSON.stringify(OZ_DEFAULT_SETTINGS));
  state.syncAudit={lastAt:0,simulated:[],pending:[]};
  // Step 21B fresh-start: domain arrays are hydrated from IndexedDB after shell startup.
  state.bookings = [];
  const serverWorkspace=window.OzanApi?.config?.mode==='laravel'||window.OzanAuth?.authMode==='laravel';
  if(serverWorkspace)state.packages=[]; // durable hydrate only; never synthesize p1-p5
  else try { const x = JSON.parse(safeStorage.get(PACKAGES_KEY)||"[]"); state.packages = normalizePackages(x); } catch { state.packages = normalizePackages([]); }
  // Freeze the current interpretation of legacy bookings once. No historical catalogue prices
  // can be reconstructed if the old file did not record them. Preserve the agreed booking amount.
  let migratedHistoricalPricing=false;
  for(const b of state.bookings){
    if(b.pricingSnapshot)continue;
    const p=state.packages.find(x=>x.id===b.packageId)||state.packages.find(x=>x.name===b.type);
    b.pricingSnapshot={packageId:b.packageId,packageName:b.type,listPrice:b.amount,
      depositRequired:b.depositPending?b.depositRequired:(b.depositRequired>0?b.depositRequired:Number(p?.deposit||0)),
      currency:b.currency,source:'legacy-migration-current-reference-unverified',effectiveAt:Date.now()};
    migratedHistoricalPricing=true;
  }
  if(migratedHistoricalPricing&&!readOnly)saveBookings();
  state.receipts = []; // hydrated from IndexedDB
  try { const x = JSON.parse(safeStorage.get(SPECIAL_DAYS_KEY)||"[]"); state.specialDays = Array.isArray(x) ? x : []; } catch { state.specialDays = []; }
  try {
    const x = JSON.parse(safeStorage.get(SETTINGS_KEY)||"{}");
    state.settings = {
      theme: x.theme === "dark" ? "dark" : "light",
      season: (x.season?.start&&x.season?.end)
        ? { ...state.settings.season, ...x.season }
        : { ...state.settings.season, ...x.season, enabled:true, start:state.settings.season.start, end:state.settings.season.end },
      reminders: Array.isArray(x.reminders) && x.reminders.length >= 1 ? x.reminders.map(Number) : state.settings.reminders,
      company: { ...state.settings.company, ...(x.company||{}) },
      sync: { ...state.settings.sync, ...(x.sync||{}) },
      preferences:{...state.settings.preferences,...(x.preferences||{})},
      alertTemplates:Array.isArray(x.alertTemplates)?x.alertTemplates:state.settings.alertTemplates,
      bookingUi: {
        ...state.settings.bookingUi,
        ...(x.bookingUi||{}),
        requiredFields: { ...state.settings.bookingUi.requiredFields, ...(x.bookingUi?.requiredFields||{}) }
      }
    };
  } catch {}
  // تغيير اسم القالب القديم فقط؛ لا نمسّ أسماء المؤسسات التي اختارها المستخدم.
  if(!state.settings.company.name || state.settings.company.name==='ماي بوك برو للمناسبات')
    state.settings.company.name='مايفنت';
  // The old unscoped LocalStorage mirror is deliberately NOT restored: it may
  // belong to a different user. hydrate() restores the workspace's durable data.
  state.notificationRead=new Set();
  state.notificationReadAt={};
  for(const id of state.notificationRead) if(!state.notificationReadAt[id])state.notificationReadAt[id]={at:Date.now()};
  // Defer writing the per-workspace read mirror until IndexedDB hydration finishes.
 // Restoring LocalStorage is only the fast initial view: merge IndexedDB receipts asynchronously.
 // The fast LocalStorage mirror is not authoritative. Do not render transient
 // "new" notifications before the durable workspace receipts have hydrated.
 state._notificationReceiptsHydrating=true;
 queueMicrotask(()=>MyfntNotificationReceipts.hydrate());
  try { const log=JSON.parse(safeStorage.get(SYNC_AUDIT_KEY)||"null"); if(log&&typeof log==="object")state.syncAudit={...state.syncAudit,...log}; } catch {}
  // RC111: الثيم تفضيل للجهاز، وليس تعديلًا لإعدادات الشركة يحتاج صلاحية الجهاز الرئيسي.
  const localAppearance=(()=>{try{return localStorage.getItem('myfnt:theme:device:v1')||window.__myfntDeviceTheme||null;}catch(_){return window.__myfntDeviceTheme||null;}})();
  document.documentElement.dataset.theme = ['dark','light'].includes(localAppearance)?localAppearance:state.settings.theme;
}
// V2.10.3 Step 21B: checkpoint only after a durable write, coalescing customer/booking/receipt
// changes in one quiet-time IndexedDB emergency snapshot. Existing full mirror
// remains a fallback if the offline module is not yet loaded.
function scheduleLocalCheckpoint(){
 // One persistence gateway for legacy durable writes. MyfntOffline owns the
 // emergency checkpoint and delegates normalization to MyfntLocal.
 if(window.MyfntOffline?.requestCheckpoint)window.MyfntOffline.requestCheckpoint();
 else if(window.MyfntOffline?.scheduleSnapshot)window.MyfntOffline.scheduleSnapshot();
 else window.MyfntOffline?.requestCheckpoint?.();
}
// RC153-D: bounded scoped cache revisions. RC156 tracks only observed scopes.
// A forgotten scope is registered at the current global revision, never an old epoch.
const MyfntBookingCacheRevisions=(()=>{
  let observed=-1,owner='',months=new Map(),ranges=new Map();
  const raw=()=>Number(window.__myfntBookingsRevision||0);
  const ownerKey=()=>{const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId||'',s?.userId||'',s?.sessionId||'']);};
  function reset(revision,key){observed=revision;owner=key;months.clear();ranges.clear();}
  function sync(){const revision=raw(),key=ownerKey();if(revision!==observed||key!==owner)reset(revision,key);}
  const validDate=d=>typeof d==='string'&&/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d);
  function touch(map,key,make){const entry=map.get(key)||make();map.delete(key);map.set(key,entry);while(map.size>128)map.delete(map.keys().next().value);return entry.revision;}
  function month(key){sync();return touch(months,key,()=>({revision:raw()}));}
  function markers(from,to){sync();if(!validDate(from)||!validDate(to)||from>to)return raw();return touch(ranges,`${from}:${to}`,()=>({from,to,revision:raw(),born:raw(),dirty:new Map()}));}
  // Only use a delta if every mutation since the verified snapshot is known.
  function markerChanges(from,to,since){
    sync();const range=ranges.get(`${from}:${to}`);
    if(!range||since<range.born||since>=range.revision)return null;
    const dates=[...range.dirty].filter(([,rev])=>rev>since).map(([day])=>day).sort();
    return dates.length?dates:null;
  }
  function invalidate({dates,markers:affectsMarkers=true,owner:expectedOwner}={}){
    sync();const revision=raw()+1;window.__myfntBookingsRevision=revision;
    if((expectedOwner!==undefined&&expectedOwner!==owner)||!Array.isArray(dates)||!dates.length||dates.some(d=>!validDate(d))){reset(revision,owner);return revision;}
    observed=revision;
    const unique=new Set(dates);
    for(const day of unique){const entry=months.get(day.slice(0,7));if(entry)entry.revision=revision;}
    if(affectsMarkers)for(const range of ranges.values()){
      for(const day of unique)if(day>=range.from&&day<=range.to){range.revision=revision;range.dirty.set(day,revision);}
      if(range.dirty.size>64){range.born=revision;range.dirty.clear();}
    }
    return revision;
  }
  return Object.freeze({month,markers,markerChanges,invalidate,ownerKey});
})();
window.MyfntBookingCacheRevisions=MyfntBookingCacheRevisions;
// ChangeSet: one rule for booking creation, removal, status and field changes.
// Unknown dependencies deliberately request the conservative fence.
const MyfntChangeSet=Object.freeze({
 booking(before,after,owner=MyfntBookingCacheRevisions.ownerKey()){
   const keys=new Set([...Object.keys(before||{}),...Object.keys(after||{})]);
   const fields=[...keys].filter(k=>JSON.stringify(before?.[k])!==JSON.stringify(after?.[k]));
   const dates=[before?.date,after?.date].filter(Boolean);
   return {fields,dates,markers:!before||!after||fields.some(k=>['date','status','confirmation'].includes(k)),owner};
 },
 invalidateBooking(before,after,{owner,unknown=false}={}){
   const change=this.booking(before,after,owner);if(unknown)MyfntBookingCacheRevisions.invalidate();else if(change.fields.length)MyfntBookingCacheRevisions.invalidate(change);return change;
 }
});
window.MyfntChangeSet=MyfntChangeSet;
function saveBookings(changeScope){
  // Step 21B: never serialize the full booking array to localStorage.
  // Specific booking commits are durable before UI success; bulk legacy callers
  // fall back to an idle IndexedDB reconcile.
  MyfntBookingCacheRevisions.invalidate(changeScope);
  window.MyfntOffline?.requestCheckpoint?.();
  if(typeof buildAvailableDatesText==="function"&&document.getElementById("availableDatesWindow")?.classList.contains("is-open"))queueMicrotask(buildAvailableDatesText);
  return true;
}
function markBookingPending(booking){
  if(!booking)return;
  booking.syncStatus='pending';
  const list=Array.isArray(state.syncAudit.pending)?state.syncAudit.pending:[];
  state.syncAudit.pending=[...list.filter(x=>x.id!==booking.id),{id:booking.id,name:booking.name,date:booking.date,at:Date.now()}].slice(-300);
  saveSyncAudit();
}
function saveSyncAudit(){safeStorage.set(SYNC_AUDIT_KEY,JSON.stringify(state.syncAudit));}
function savePackages(){
 // 2.14.18: compatibility shadow only. IndexedDB booking_packages is authoritative.
 const saved=safeStorage.set(PACKAGES_KEY, JSON.stringify(state.packages));
 if(saved===false)console.warn('[Myfnt legacy shadow] packages LocalStorage write failed; IndexedDB remains authoritative');
 queueMicrotask(()=>{document.dispatchEvent(new CustomEvent('ozan:packages-updated'));document.dispatchEvent(new Event('ozan:profile-updated'));});
 return saved;
}
function saveReceipts(){
  // Payments are persisted atomically through MyfntLocal.recordOne/commitBookingAggregate.
  window.MyfntOffline?.requestCheckpoint?.();
  return true;
}
function saveSpecialDays(){ const saved=safeStorage.set(SPECIAL_DAYS_KEY, JSON.stringify(state.specialDays));if(saved===false)console.warn('[Myfnt legacy shadow] specialDays LocalStorage write failed; IndexedDB remains authoritative');return saved; }
function saveSettings({sync=false,profileEvent=true}={}){ const persisted=JSON.parse(JSON.stringify(state.settings));if(String(persisted?.company?.logo||'').startsWith('blob:'))persisted.company.logo='';const saved=safeStorage.set(SETTINGS_KEY, JSON.stringify(persisted));if(saved===false)console.warn('[Myfnt legacy shadow] settings LocalStorage write failed; IndexedDB remains authoritative');if(sync)console.warn('[Myfnt authority] saveSettings(sync=true) is deprecated; use settingsRepository().mutateDurable()');if(profileEvent)queueMicrotask(()=>document.dispatchEvent(new Event('ozan:profile-updated')));return saved; }
const NOTIFICATION_READ_AT_KEY="ozan.notifications.read-at.v1";
// RC30: reading and removing from the inbox are different operations. A durable
// read receipt is an irrevocable suppression marker for that *same event*.
// Never erase it after 24h: computed reminders can be regenerated on every scan.
const NOTIFICATION_READ_RETENTION_MS = 24*60*60*1000;
function notificationReceiptKeys(n){
 if(!n||typeof n!=='object')return [];
 const ids=[];
 if(typeof n.id==='string'&&n.id&&n.id.length<=256)ids.push(n.id);
 if(typeof n.dedupeKey==='string'&&n.dedupeKey){
  const alias='dedupe:'+n.dedupeKey;
  if(alias.length<=256&&!ids.includes(alias))ids.push(alias);
 }
 return ids;
}
function notificationIsRead(n){return !!n?.read_at||notificationReceiptKeys(n).some(k=>state.notificationRead.has(k));}
function notificationExpiredAfterRead(n,at=Date.now()){
 const serverRead=typeof n?.read_at==='number'?n.read_at:Date.parse(n?.read_at||'');
 if(Number.isFinite(serverRead)&&serverRead>0&&at-serverRead>=NOTIFICATION_READ_RETENTION_MS)return true;
 return notificationReceiptKeys(n).some(k=>{
  if(!state.notificationRead.has(k))return false;
  const t=Number(state.notificationReadAt?.[k]?.at||0);
  return Number.isFinite(t)&&t>0&&at-t>=NOTIFICATION_READ_RETENTION_MS;
 });
}
let notificationExpiryTimer=0;
function scheduleNotificationExpiry(){
 clearTimeout(notificationExpiryTimer);notificationExpiryTimer=0;
 const now=Date.now();let next=Infinity;
 for(const key of state.notificationRead){
  const t=Number(state.notificationReadAt?.[key]?.at||0);
  if(Number.isFinite(t)&&t>0&&t+NOTIFICATION_READ_RETENTION_MS>now)next=Math.min(next,t+NOTIFICATION_READ_RETENTION_MS);
 }
 if(Number.isFinite(next))notificationExpiryTimer=setTimeout(()=>runNotificationExpiry({forceStore:true}),Math.min(2147483647,Math.max(40,next-now+40)));
}
function runNotificationExpiry({forceStore=false}={}){
 // Do not delete receipts. Only remove aged read inbox entries/snapshots.
 const now=Date.now();let changed=false;
 for(const [id,meta] of Object.entries(state.notificationReadAt||{})){
  if(meta?.snapshot&&state.notificationRead.has(id)&&notificationExpiredAfterRead({id},now)){
   delete meta.snapshot;changed=true;
  }
 }
 state._notificationCache=null;
 try{window.MyfntNotificationCenter?.pruneExpiredReads?.();window.MyfntNotificationCenter?.sweepReadStore?.({force:forceStore});window.MyfntAdminAnnouncements?.pruneExpired?.();}catch(e){console.warn('[notification expiry cleanup]',e);}
 try{renderNotificationBadge?.();if(document.getElementById('notificationsWindow')?.classList.contains('is-open'))renderNotifications?.();}catch(e){console.warn('[notification expiry redraw]',e);}
 if(changed)saveNotificationRead({durable:false});
 scheduleNotificationExpiry();
}
window.addEventListener('pageshow',()=>runNotificationExpiry());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')runNotificationExpiry();});
window.MyfntNotificationReadPolicy=Object.freeze({isRead:notificationIsRead,isExpired:notificationExpiredAfterRead,sweep:runNotificationExpiry});
// إيصال القراءة محفوظ دائمًا، بينما يختفي محتوى الإشعار بعد 24 ساعة من القراءة حتى لو بقي السبب قائمًا.
// RC25: إيصالات القراءة تخص مساحة الشركة والمستخدم، وIndexedDB هو الحفظ الدائم.
// تُدمج إيصالات القراءة القديمة، ولا تُحذف العلامات لمجرد إعادة إنشاء ملخص ذكي.
const MyfntNotificationReceipts=(()=>{
 const KEY='notification-read-receipts-v1';
 let writeChain=Promise.resolve(),lastWrite=Promise.resolve(true);
 let hydrationSerial=0;
 let activeWorkspace=null;
 const identity=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.userId?`${s.companyId}:${s.userId}`:'';};
 // LocalStorage was previously shared by every user/company. Only use per-identity
 // mirrors after login; IndexedDB remains authoritative and workspace-isolated.
 const mirrorKey=(name,ws)=>ws?`${name}.scope.${encodeURIComponent(ws)}`:null;
 const loadMirror=ws=>{
  try{
   const ids=JSON.parse(safeStorage.get(mirrorKey(NOTIFICATION_READ_KEY,ws))||'[]');
   const times=JSON.parse(safeStorage.get(mirrorKey(NOTIFICATION_READ_AT_KEY,ws))||'{}');
   state.notificationRead=new Set(Array.isArray(ids)?ids.filter(x=>typeof x==='string'&&x.length<=256):[]);
   // Read receipts must never retain notification bodies/titles/snapshots in memory.
   state.notificationReadAt={};
   if(times&&typeof times==='object'&&!Array.isArray(times))for(const [id,meta] of Object.entries(times)){
    if(typeof id==='string'&&id.length<=256){const at=Number(meta?.at||0);if(Number.isFinite(at)&&at>0)state.notificationReadAt[id]={at};}
   }
  }catch{state.notificationRead=new Set();state.notificationReadAt={};}
  state.notificationDismissed=new Set();state._notificationCache=null;
 };
 window.MyfntNotificationReceiptMirrorKey=mirrorKey;
 const merge=(data)=>{
  if(!data||typeof data!=='object'||!Array.isArray(data.ids))return false;
  let changed=false;
  for(const id of data.dismissedIds||[]){if(typeof id==='string'&&id.length<=256&&id&&!state.notificationDismissed.has(id)){state.notificationDismissed.add(id);changed=true;}}
  for(const id of data.ids){if(typeof id!=='string'||!id||id.length>256)continue;
   if(!state.notificationRead.has(id)){state.notificationRead.add(id);changed=true;}
   const at=Number(data.readAt?.[id]||0),old=Number(state.notificationReadAt?.[id]?.at||0);
   if(at>0&&(!old||at<old)){state.notificationReadAt[id]={at};changed=true;}
  }
  if(changed)state._notificationCache=null;
  return changed;
 };
 async function hydrate(){
  const ws=identity(),serial=++hydrationSerial;
  state._notificationReceiptsHydrating=true;
  // On login/account switch, discard the previous account's memory before any
  // asynchronous IndexedDB read. Never import the old unscoped LocalStorage key.
  if(activeWorkspace!==ws){activeWorkspace=ws;loadMirror(ws);}
  try{
   if(!ws||!window.MyfntLocal?.getUiMeta)return false;
   const stored=await window.MyfntLocal.getUiMeta(KEY);
   if(identity()!==ws||serial!==hydrationSerial)return false;
   const changed=merge(stored);
   if(changed)saveNotificationRead({durable:false});
   return true;
  }catch(e){console.warn('[notification read hydrate]',e);return false;}
  finally{
   if(serial===hydrationSerial){
    state._notificationReceiptsHydrating=false;
    state._notificationCache=null;
    runNotificationExpiry();
   }
  }
 }
 function persist(){
  const ws=identity();
  if(!ws||!window.MyfntLocal?.getUiMeta||!window.MyfntLocal?.mergeNotificationReceipts){
   // The legacy mirror remains available while signing in; never promise durable confirmation.
   return Promise.resolve(false);
  }
  const task=async()=>{
   if(identity()!==ws)return false;
   const ids=[...state.notificationRead].filter(id=>typeof id==='string'&&id.length<=256);
   const readAt=Object.fromEntries(ids.map(id=>[id,Number(state.notificationReadAt[id]?.at||Date.now())]));
   const saved=await window.MyfntLocal.mergeNotificationReceipts({schema:2,ids,readAt,dismissedIds:[...state.notificationDismissed]},ws);
   if(identity()!==ws)return false;
   merge(saved);
   try{localStorage.setItem(mirrorKey('myfnt.notification.receipts.changed',ws),String(Date.now())+':'+Math.random());}catch{}
   saveNotificationRead({durable:false});
   return true;
  };
  lastWrite=writeChain=writeChain.catch(()=>false).then(task).catch(error=>{
   console.error('[notification read IndexedDB]',error);return false;
  });
  return lastWrite;
 }
 window.addEventListener('storage',e=>{const ws=identity();if(ws&&e.key===mirrorKey('myfnt.notification.receipts.changed',ws))hydrate();});
 return Object.freeze({hydrate,persist,flush:()=>lastWrite});
})();
window.MyfntNotificationReceipts=MyfntNotificationReceipts;
document.addEventListener('ozan:auth-changed',()=>{state._notificationReceiptsHydrating=true;state._notificationCache=null;queueMicrotask(()=>window.MyfntNotificationReceipts?.hydrate?.());});
// RC30: every read is stored under the original event ID and its stable dedupe key.
// Reading again never resets the 24-hour expiry clock.
function markNotificationRead(notification){
 if(!notification?.id)return false;
 const keys=notificationReceiptKeys(notification),now=Date.now();
 for(const key of keys){
  state.notificationRead.add(key);
  if(!state.notificationReadAt[key])state.notificationReadAt[key]={at:now};
 }
 // Only minimal timestamp/identity metadata is retained; never a copy of the notification. 
 state._notificationCache=null;
 const saved=saveNotificationRead();scheduleNotificationExpiry();return saved;
}
// RC64: dismissal is separate from read. Keep stable IDs in IndexedDB so computed
// reminders cannot resurrect when the workspace is reopened. This is local per workspace;
// remote admin announcements additionally require a server-side dismiss receipt.
function dismissNotifications(notifications){
 const items=(Array.isArray(notifications)?notifications:[]).filter(n=>n&&n.id);
 let changed=0;
 for(const n of items){
  const keys=notificationReceiptKeys(n);
  if(keys.some(k=>!state.notificationDismissed.has(k)))changed++;
  for(const key of keys)state.notificationDismissed.add(key);
 }
 if(changed){state._notificationCache=null;MyfntNotificationReceipts.persist();}
 return changed;
}
function notificationIsDismissed(n){return notificationReceiptKeys(n).some(k=>state.notificationDismissed.has(k));}
window.MyfntNotificationDismissals=Object.freeze({dismiss:dismissNotifications,isDismissed:notificationIsDismissed,flush:()=>MyfntNotificationReceipts.flush()});
function markAllNotificationsRead(notifications){
 const now=Date.now();let changed=0;
 for(const n of notifications||[]){
  if(!n?.id||n.resolved||notificationIsRead(n))continue;
  for(const key of notificationReceiptKeys(n)){
   state.notificationRead.add(key);
   if(!state.notificationReadAt[key])state.notificationReadAt[key]={at:now};
  }
  // No per-notification snapshot: titles, body and related customer data are transient. 
  changed++;
 }
 if(changed){state._notificationCache=null;saveNotificationRead();scheduleNotificationExpiry();}
 return changed;
}
function saveNotificationRead({durable=true}={}){
 // RC21: لا نقص آخر 1000 إشعار؛ نحفظ المعرفات كلها حتى لا تعود غير مقروءة عند التحديث.
 // لا نخزن snapshot كاملة لكل إشعار (قد تتسبب في امتلاء LocalStorage وفشل الحفظ).
 const ids=[...state.notificationRead].filter(id=>typeof id==='string'&&id.length<=256);
 const kept={};for(const id of ids){const at=Number(state.notificationReadAt?.[id]?.at||Date.now());kept[id]={at:Number.isFinite(at)?at:Date.now()};}
 const current=window.OzanScope?.read?.();
 const ws=current?.companyId&&current?.userId?`${current.companyId}:${current.userId}`:'';
 const makeKey=window.MyfntNotificationReceiptMirrorKey;
 const savedIds=!!ws&&typeof makeKey==='function'&&safeStorage.set(makeKey(NOTIFICATION_READ_KEY,ws),JSON.stringify(ids));
 const savedTimes=!!ws&&typeof makeKey==='function'&&safeStorage.set(makeKey(NOTIFICATION_READ_AT_KEY,ws),JSON.stringify(kept));
 if(durable)MyfntNotificationReceipts.persist();
 if(!ws)return false;
 if(!savedIds||!savedTimes){
  console.warn('[Myfnt notifications] legacy storage mirror failed; IndexedDB receipt write is primary');
  if(!durable||!window.MyfntLocal?.setUiMeta)try{window.showToast?.('تعذر حفظ حالة قراءة الإشعارات؛ تحقق من مساحة التخزين','warning');}catch{}
  return false;
 }
 return true;
}


function normalizePhone(value="") {
  let digits = toEnglishDigits(value).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 9 && digits.startsWith("7")) digits = "967" + digits;
  return digits;
}
function displayPhone(value="") { const d=normalizePhone(value); return d.startsWith("967")&&d.length===12?d.slice(3):d; }
function phoneE164(value="") { const d=normalizePhone(value); return d?`+${d}`:""; }
function validPhone(value="") { const d=normalizePhone(value); return !d || /^\d{7,15}$/.test(d); }
window.MyfntPhone=Object.freeze({normalize:normalizePhone,digits:normalizePhone,display:displayPhone,e164:phoneE164});
function renderAppIdentity(){
 const title=state.settings.company?.name?.trim()||'مايفنت';
 const el=$('#appCompanyName');
 if(el){
   let label=[...el.childNodes].find(node=>node.nodeType===3);
   if(!label){label=document.createTextNode('');el.prepend(label);}
   label.nodeValue=title+' ';
   if(!el.querySelector('i')){const icon=document.createElement('i');icon.className='fa-solid fa-cloud-arrow-up';icon.setAttribute('aria-hidden','true');el.append(icon);}
 }
 document.title=title;
}
function renderConnectionStatus(){
  const online=navigator.onLine;
  const o=$("#onlineStatus"), sy=$("#syncStatus");
  if(o){o.classList.toggle("is-offline",!online);o.innerHTML=`<i class="fa-solid ${online?"fa-wifi":"fa-circle-xmark"}"></i> ${online?"متصل":"بدون إنترنت"}`;}
  if(sy){const last=Number(state.settings.sync?.lastAt||0),mode=String(state.settings.sync?.mode||'');const label=state.refreshBusy?(window.MyfntSync?.enabled?.()?"جاري المزامنة":"جاري التحديث"):last?(mode==='server'?"مزامن مع الخادم":"بيانات محلية محدثة"):"بيانات محلية";sy.innerHTML=`<i class="fa-solid fa-cloud"></i> ${label}`;}
}
async function performRefresh({returnHome=false}={}){
  if(state.refreshBusy)return;
  state.refreshBusy=true;document.body.classList.add("oz-sync-loading");
  const btn=$("#refreshBtn");btn?.classList.add("is-loading");btn?.setAttribute("aria-busy","true");renderConnectionStatus();
  try{
    if(!navigator.onLine){showToast("لا يوجد اتصال: بياناتك محفوظة محليًا وستتم المزامنة عند عودة الإنترنت","warning");}
    else if(window.MyfntSync?.enabled?.()){
      // Refresh is never Bootstrap/Reimport: push pending local operations as one batch, then pull after the saved cursor.
      const outcome=await window.MyfntAutoSync.cycle('manual-refresh');
      if(!outcome?.ok){showToast(outcome?.reason==='network-backoff'?'المزامنة تنتظر انتهاء مهلة الاتصال؛ بياناتك محفوظة.':'لم يكتمل اعتماد المزامنة؛ بياناتك محفوظة محليًا.','warning');return false;}
      const result=outcome.result;
      const conflicts=Number(result?.pull?.conflictCount||0)+(result?.push?.results||[]).filter(x=>x?.status==='conflict').length;
      const at=Date.now();state.syncAudit.lastAt=at;saveSyncAudit();state.settings.sync.lastAt=at;state.settings.sync.mode='server';
      await window.MyfntRepositories?.settings?.mutateDurable?.(cfg=>{cfg.sync={...(cfg.sync||{}),lastAt:at,mode:'server'};},{profileEvent:false});
      window.MyfntOffline?.display?.();
      if(conflicts)showToast('توجد بيانات تحتاج مراجعة في مركز المزامنة','warning');
    }else{
      // Static/mock fallback: refresh local UI only. Never drain the production sync queue.
      const response=await window.OzanApi.sync({bookings:state.bookings.length,updatedAt:Date.now()});
      if(!response?.ok)throw new Error("SYNC_MOCK_FAILED");
      const pending=state.syncAudit.pending||[];state.syncAudit.simulated=[...pending].reverse().slice(0,50);
      state.syncAudit.lastAt=Date.now();saveSyncAudit();state.settings.sync.lastAt=state.syncAudit.lastAt;state.settings.sync.mode="mock";
      window.MyfntOffline?.display?.();showToast(`تم تحديث العرض المحلي. ${pending.length} عملية تنتظر ربط Laravel؛ لم تُرسل البيانات إلى الإنترنت.`);
    }
    if(state.settings.bookingUi?.calendarCollapsed)setCalendarCollapsed(false);
    const now=new Date();state.viewDate=startOfMonth(now);state.selectedDate="";state.hasExplicitDateSelection=false;state.viewFilter="all";state.renderLimit=40;state.timelinePositioned=true;
    renderAll();renderSyncWindow();if(typeof syncAvailableDatesMonth==="function")syncAvailableDatesMonth(state.viewDate);window.OzanCalendar?.syncCollapsedState?.();window.OzanSounds?.play(navigator.onLine?"sync":"warning");
    if(returnHome)closeAllWindows();
    requestAnimationFrame(()=>{if(document.body.classList.contains("calendar-pinned"))$("#bookingList")?.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});else{window.scrollTo({top:0,behavior:"smooth"});document.scrollingElement?.scrollTo({top:0,behavior:"smooth"});}});
    return navigator.onLine;
  }catch(error){console.error("[MYFNT:refresh]",error);showToast(error?.message||"تعذرت المزامنة؛ بقيت البيانات المحلية محفوظة","warning");return false;}
  finally{state.refreshBusy=false;document.body.classList.remove("oz-sync-loading");btn?.classList.remove("is-loading");btn?.removeAttribute("aria-busy");renderConnectionStatus();}
}
