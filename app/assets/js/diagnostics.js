/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: جمع أخطاء التشغيل وعرض تشخيص IndexedDB.
 * الدوال الأساسية الموجودة: `now`، `safeString`، `esc`، `updateBadge`، `push`.
 * نقطة التكامل: `OzanDiagnostics`، `MyfntIndexedDbCheck`.
 * آلية العمل والأداء: جمع المعلومات عند الطلب أفضل من المراقبة الثقيلة المستمرة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* OZAN 1.9.8 — تشخيص سريع: معاينة فورية ثم فحوص متوازية بمهلة لكل مورد. */
(function(){
'use strict';
const VERSION=String(document.querySelector('meta[name=\"ozan-app-version\"]')?.content||'unknown'),MAX_LOGS=300,logs=[],startedAt=Date.now(),seen=new Map();
const originalConsole={error:console.error.bind(console),warn:console.warn.bind(console),log:console.log.bind(console)};
const resourcesToCheck=['assets/css/myfnt-all.css','service-worker.js','manifest.json','assets/images/icon-192.png','assets/images/icon-512.png','assets/images/screenshot-mobile.webp'];
let latestReport=null,activeAudit=null,renderToken=0,updateScheduled=false;
function now(){return new Date().toISOString()}
function safeString(v){try{return v instanceof Error?`${v.name}: ${v.message}\n${v.stack||''}`:typeof v==='string'?v:JSON.stringify(v,null,2)}catch{return String(v)}}
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function updateBadge(){const el=document.getElementById('diagnosticsBtn');if(!el)return;const count=logs.filter(x=>x.level==='error').length;el.dataset.errorCount=String(count);el.classList.toggle('has-errors',count>0)}
function push(entry){
 const item={time:now(),level:'error',type:'runtime',message:'',source:'',line:null,column:null,stack:'',...entry};
 const fp=[item.level,item.type,item.message,item.source,item.line,item.column].join('|'),t=Date.now();
 if(t-(seen.get(fp)||0)<5000)return;seen.set(fp,t);if(seen.size>500)for(const [key,time] of seen)if(t-time>5000)seen.delete(key);
 logs.push(item);if(logs.length>MAX_LOGS)logs.shift();updateBadge();
 if(!document.getElementById('diagnosticsPanel')?.hidden&&!updateScheduled){
  updateScheduled=true;requestAnimationFrame(()=>{updateScheduled=false;renderInstant()});
 }
}
console.error=function(...args){push({level:'error',type:'console.error',message:args.map(safeString).join(' ')});originalConsole.error(...args)};
console.warn=function(...args){push({level:'warn',type:'console.warn',message:args.map(safeString).join(' ')});originalConsole.warn(...args)};
window.addEventListener('error',e=>{
 if(e.target&&e.target!==window){push({type:'resource',message:`فشل تحميل ${e.target.tagName||'RESOURCE'}`,source:e.target.src||e.target.href||''});return}
 push({type:'window.error',message:e.message||'خطأ JavaScript',source:e.filename||'',line:e.lineno||null,column:e.colno||null,stack:e.error?.stack||''});
},true);
window.addEventListener('unhandledrejection',e=>push({type:'unhandledrejection',message:e.reason?.message||safeString(e.reason),stack:e.reason?.stack||''}));
// A localStorage probe does not prove that booking or logo IndexedDB works.
async function indexedDbWriteReadCheck(database,store){
 const name=database==='main'?'myfnt-local-3.1':'myfnt-media-v1';
 let db=null;
 try{
  // Use the established connection so diagnostics never cause a parallel upgrade.
  db=database==='main'?await window.MyfntLocal?.open?.():null;
  if(!db&&database==='media'){
   // The media module owns its connection; it must be used rather than upgrading here.
   const media=window.MyfntMedia;
   if(!media?.diagnosticWriteRead)throw Error('فحص مخزن الصور غير متوفر');
   return await media.diagnosticWriteRead();
  }
  if(!db)throw Error('محرك قاعدة البيانات غير متوفر');
  const key='__myfnt_health_probe__';
  const result=await new Promise((resolve,reject)=>{
   const tx=db.transaction(store,'readwrite'),s=tx.objectStore(store);
   s.put({id:key,workspace:'__diagnostics__',updated_at:Date.now()});
   const req=s.get(key);let matched=false;
   req.onsuccess=()=>{matched=req.result?.id===key;s.delete(key);};
   tx.oncomplete=()=>matched?resolve(true):reject(Error('لم تنجح قراءة سجل الاختبار'));
   tx.onerror=()=>reject(tx.error||Error('فشل اختبار الكتابة'));
   tx.onabort=()=>reject(tx.error||Error('أُلغي اختبار الكتابة'));
  });
  return {ok:result,db:name};
 }catch(e){return {ok:false,db:name,error:String(e?.message||e)};}
}
function storageCheck(){try{const k='__ozan_diag__';localStorage.setItem(k,'1');localStorage.removeItem(k);return {ok:true}}catch(e){return {ok:false,error:e.message}}}
function runtimeCheck(){const grid=document.getElementById('calendarGrid');return {calendarGlobal:!!window.OzanCalendar,calendarCells:grid?.querySelectorAll('.calendar-day').length||0,calendarReady:grid?.dataset?.calendarReady||'',watchdog:document.documentElement.dataset.calendarWatchdog||'',online:navigator.onLine,visibility:document.visibilityState,serviceWorker:'serviceWorker' in navigator,serviceWorkerControlled:!!navigator.serviceWorker?.controller}}
function domCheck(){return ['calendarGrid','monthTitle','bookingList','bookingFilters','menuBtn','searchBtn','notificationBtn','availableDatesList','availableMonthLabel'].map(id=>({id,ok:!!document.getElementById(id)}))}
function availabilityCheck(){
 try{
  if(typeof getAvailableMonthData!=='function')return {ok:false,detail:'محرك الأيام المتاحة لم يُحمّل'};
  const d=new Date(),data=getAvailableMonthData(d,[],d),number=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(),expected=number-d.getDate()+1;
  const ok=data.days.length===expected&&data.year===d.getFullYear()&&data.month===d.getMonth();
  return {ok,detail:`${data.days.length} / ${expected} يوم متوقع لهذا الشهر دون حجوزات`};
 }catch(e){return {ok:false,detail:String(e)}}
}
function snapshot(){
 const runtime=runtimeCheck(),dom=domCheck(),availability=availabilityCheck();
 return {generatedAt:now(),version:VERSION,url:location.href,userAgent:navigator.userAgent,uptimeMs:Date.now()-startedAt,runtime,storage:storageCheck(),dom,availability,
 checks:[{name:'تقويم من 42 خلية',ok:runtime.calendarCells===42},{name:'جسر التقويم',ok:runtime.calendarGlobal},{name:'محرك التواريخ المتاحة',ok:availability.ok,detail:availability.detail},{name:'HTTPS',ok:window.isSecureContext}],errors:logs.slice().reverse()};
}
async function resourceCheck(path){
 // AbortController يحمي المركز من موارد لا تنتهي استجابتها.
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
 try{const r=await fetch(path+(path.includes('?')?'&':'?')+'diag='+Date.now(),{cache:'no-store',signal:controller.signal});return {ok:r.ok,status:r.status}}
 catch(e){return {ok:false,error:e.name==='AbortError'?'انتهت مهلة الفحص (8 ثوانٍ)':e.message}}
 finally{clearTimeout(timer)}
}
// Bounded read-only domain audit: no repairs, deletes, or stored identity details.
async function financeRelationsAudit(){
 const result={ok:false,checkedBookings:0,checkedPayments:0,issues:[],truncated:false,limitPerStore:10000};
 try{
  const db=await window.MyfntLocal?.open?.();if(!db)throw Error('IndexedDB غير جاهز');
  const tables=['bookings','payments','customers'];
  const values=await new Promise((resolve,reject)=>{
   const tx=db.transaction(tables,'readonly'),out={};
   for(const table of tables){
    const req=tx.objectStore(table).getAll(undefined,result.limitPerStore+1);
    req.onsuccess=()=>{out[table]=req.result||[];};
    req.onerror=()=>reject(req.error||Error('تعذرت قراءة '+table));
   }
   tx.oncomplete=()=>resolve(out);
   tx.onabort=()=>reject(tx.error||Error('فشل قراءة العلاقات المالية'));
   tx.onerror=()=>reject(tx.error||Error('فشل استعلام العلاقات'));
  });
  const issue=(code,table,id,detail)=>{if(result.issues.length<60)result.issues.push({code,table,id:String(id||'').slice(0,100),detail});};
  for(const table of tables){if(values[table].length>result.limitPerStore){result.truncated=true;values[table].length=result.limitPerStore;}}
  const bookings=new Map(values.bookings.map(b=>[String(b.id),b]));
  const customers=new Map(values.customers.map(c=>[String(c.id),c]));
  result.checkedBookings=values.bookings.length;result.checkedPayments=values.payments.length;
  for(const b of values.bookings){
   if(!b.customer_id)continue;
   const c=customers.get(String(b.customer_id));
   if(!c)issue('BOOKING_CUSTOMER_MISSING','bookings',b.id,'لا يوجد سجل عميل مطابق');
   else if(String(c.company_id)!==String(b.company_id))issue('BOOKING_CUSTOMER_TENANT','bookings',b.id,'العميل مرتبط بشركة مختلفة');
  }
  for(const p of values.payments){
   if(!p.booking_id)continue;
   const b=bookings.get(String(p.booking_id));
   if(!b){issue('PAYMENT_BOOKING_MISSING','payments',p.id,'السند يشير إلى حجز غير موجود محليًا');continue;}
   if(String(b.company_id)!==String(p.company_id))issue('PAYMENT_BOOKING_TENANT','payments',p.id,'شركة السند لا تطابق شركة الحجز');
   if(p.customer_id&&b.customer_id&&String(p.customer_id)!==String(b.customer_id))issue('PAYMENT_CUSTOMER_MISMATCH','payments',p.id,'عميل السند لا يطابق عميل الحجز');
  }
  result.ok=result.issues.length===0&&!result.truncated;
  result.status=result.truncated?'incomplete':result.ok?'passed':'issues_found';
 }catch(e){result.error=String(e?.message||e);result.status='failed';}
 return result;
}
// These are historical observations, not proof of current server reachability.
function classifyNetworkHistory(entries){
 const known=e=>e.level==='warn'&&e.type==='console.warn'&&(/^(?:\[presence heartbeat network\] AbortError|\[admin announcements\] AbortError|\[MYFNT automatic sync\] (?:network-or-sync|change-probe) (?:SYNC_PENDING|REQUEST_TIMEOUT|NETWORK_ERROR)|\[Myfnt access\] plan check unavailable)/.test(e.message||''));
 const groups=[];for(const e of entries.filter(known).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time))){const t=Date.parse(e.time);if(!Number.isFinite(t))continue;const last=groups.at(-1);if(last&&t-Date.parse(last.firstAt)<=10000){last.lastAt=e.time;last.count++;}else groups.push({firstAt:e.time,lastAt:e.time,count:1});}
 return {historicalOnly:true,groups,classifiedCount:groups.reduce((n,g)=>n+g.count,0),otherCount:entries.length-groups.reduce((n,g)=>n+g.count,0)};
}
function inspectStaffTemplates(rules,policy){return policy.inspectRuleTemplates(rules);}
async function requestPersistence(storage){
 if(typeof storage?.persist==='function')return await storage.persist()?'granted':'not-granted';
 if(typeof storage?.persisted==='function'&&await storage.persisted())return 'granted';
 return 'unsupported';
}
async function runAudit(progress){
 const report={...snapshot(),resources:{},pwa:{secureContext:window.isSecureContext,standalone:window.matchMedia?.('(display-mode: standalone)')?.matches||navigator.standalone===true,notificationSupported:'Notification' in window,notificationPermission:typeof Notification==='undefined'?'unsupported':Notification.permission}};
 progress?.(report,0,resourcesToCheck.length);
 // Verify the durable stores, not only localStorage; show both failures in the exported audit.
 report.indexedDb={};
 const [main,media]=await Promise.all([indexedDbWriteReadCheck('main','outbox'),indexedDbWriteReadCheck('media')]);
 report.indexedDb.main=main;report.indexedDb.media=media;
 report.checks.push({name:'IndexedDB كتابة/قراءة الحسابات والحجوزات',ok:main.ok,detail:main.error||main.db});
 report.checks.push({name:'IndexedDB كتابة/قراءة الصور والشعار',ok:media.ok,detail:media.error||media.db});
 progress?.(report,0,resourcesToCheck.length);
 // تشغيل الفحوص بالتوازي بدل 16 طلباً متتالياً.
 const ordinaryResources=resourcesToCheck.filter(path=>path!=='manifest.json');
 for(let offset=0;offset<ordinaryResources.length;offset+=4){
  await Promise.all(ordinaryResources.slice(offset,offset+4).map(async path=>{
   report.resources[path]=await resourceCheck(path);
   progress?.(report,Object.keys(report.resources).length,resourcesToCheck.length);
  }));
 }
 if('serviceWorker' in navigator){try{const reg=await navigator.serviceWorker.getRegistration();report.serviceWorker={supported:true,registered:!!reg,controller:!!navigator.serviceWorker.controller,scope:reg?.scope||''}}catch(e){report.serviceWorker={supported:true,error:e.message}}}
 else report.serviceWorker={supported:false};
 // تحقق فعلي من حالة HTTP ونوع المحتوى؛ لا تحاول تحليل صفحة الخطأ HTML كأنها Manifest.
 const manifestAbort=new AbortController(),manifestTimer=setTimeout(()=>manifestAbort.abort(),8000);
 try{
  const response=await fetch(document.querySelector('link[rel=manifest]')?.href||'manifest.json',{cache:'no-store',signal:manifestAbort.signal});
  report.resources['manifest.json']={ok:response.ok,status:response.status};
  const raw=await response.text();
  if(!response.ok)throw Error('HTTP '+response.status+' — لم يتم العثور على manifest.json في مجلد التطبيق');
  let m;try{m=JSON.parse(raw)}catch{throw Error('الخادم أعاد محتوى غير صالح بصيغة JSON؛ تحقق من إعدادات الاستضافة وإعادة التوجيه')}
  const path=new URL(m.start_url||'./',location.href);
  const icons=Array.isArray(m.icons)?m.icons:[];
  const valid=Boolean(m.name&&(m.display==='standalone'||m.display==='minimal-ui')&&path.origin===location.origin&&icons.some(x=>x.sizes?.includes('192x192'))&&icons.some(x=>x.sizes?.includes('512x512')));
  report.pwa.manifest={ok:valid,status:response.status,name:m.name,display:m.display,startUrl:m.start_url,iconCount:icons.length,error:valid?'':'حقول ملف التثبيت أو الأيقونات المطلوبة غير مكتملة'};
 }catch(e){report.pwa.manifest={ok:false,error:e.message};if(!report.resources['manifest.json'])report.resources['manifest.json']={ok:false,error:e.name==='AbortError'?'انتهت مهلة الفحص (8 ثوانٍ)':e.message};}finally{clearTimeout(manifestTimer);progress?.(report,Object.keys(report.resources).length,resourcesToCheck.length);}

 report.checks.push({name:'نظام الأيقونات المتجهية',ok:!!window.OzanIcons&&window.OzanIcons.iconCount()>0,detail:window.OzanIcons?'أيقونات SVG مستقلة عن الخطوط':'ملف assets/js/ozan-icons.js غير محمّل'});
 report.checks.push({name:'Manifest صالح',ok:!!report.pwa.manifest.ok,detail:report.pwa.manifest.error||'صالح'},{name:'Service Worker مسجل',ok:!!report.serviceWorker.registered});

 try{report.financeRelations=await financeRelationsAudit();report.checks.push({name:'العلاقات المالية: حجوزات / سندات / عملاء',ok:report.financeRelations.ok,detail:report.financeRelations.ok?`${report.financeRelations.checkedBookings} حجز · ${report.financeRelations.checkedPayments} سند · العلاقات سليمة`:`${report.financeRelations.issues.length} مشكلة · ${report.financeRelations.status}${report.financeRelations.truncated?' · الفحص جزئي':''}`});}catch(e){report.financeRelations={ok:false,error:String(e)};report.checks.push({name:'العلاقات المالية',ok:false,detail:String(e)});}
 try{report.storageHealth=await window.MyfntLocal?.storageHealth?.();const mb=(Number(report.storageHealth?.profile?.totalBytes||0)/1048576).toFixed(2);report.checks.push({name:'Storage Health',ok:!!report.storageHealth?.healthy,detail:report.storageHealth?.healthy?`${mb} MB · ${report.storageHealth?.profile?.totalRecords||0} سجل`:`${(report.storageHealth?.warnings||[]).join(', ')||'يحتاج مراجعة'} · ${mb} MB`});}catch(e){report.storageHealth={healthy:false,error:e.message};report.checks.push({name:'Storage Health',ok:false,detail:e.message});}
 try{report.identityAudit=report.storageHealth?.identity||await window.MyfntLocal?.identityAudit?.();report.checks.push({name:'Identity Audit',ok:!!report.identityAudit?.healthy,detail:report.identityAudit?.healthy?'UUID والعلاقات سليمة':`${report.identityAudit?.issues?.length||0} مشكلة هوية/علاقة`});}catch(e){report.identityAudit={healthy:false,error:e.message};report.checks.push({name:'Identity Audit',ok:false,detail:e.message});}
 const persistent=report.storageHealth?.browserStorage?.persisted;report.storagePersistence={status:persistent===true?'granted':persistent===false?'not-granted':'unknown',supported:typeof navigator.storage?.persist==='function'};report.checks.push({name:'استمرار تخزين البيانات',ok:true,severity:persistent===true?'info':'notice',detail:persistent===true?'أولوية التخزين الدائم مفعلة':persistent===false?'لم يمنح المتصفح الإذن؛ اطلبه من زر حماية التخزين':'حالة الإذن غير معروفة'});
 try{const q=await window.MyfntLocal?.queue?.()||[];report.syncQueueByTable=window.MyfntSyncFailure?.summary?.(q)||{};const n=q.filter(x=>['failed','conflict','review_held'].includes(x.status)).length;report.checks.push({name:'المزامنة: أسباب الفشل والتعارض بحسب الجداول',ok:n===0,detail:n?`${n} عملية تحتاج معالجة · راجع syncQueueByTable`:'لا توجد عمليات فاشلة أو متعارضة'});}catch(e){report.syncQueueByTable={error:String(e?.message||e)};}
 try{const {top,...audit}=await window.MyfntLocal.catalogAudit();report.catalogAudit=audit;report.checks.push({name:'علاقات الأصناف والإضافات وتفاصيل الحجوزات (قراءة فقط)',ok:audit.ok,detail:`${audit.counts.products} صنف · ${audit.counts.addons} إضافة · ${audit.checkedItems}/${audit.counts.booking_items} تفاصيل مفحوصة${audit.truncated?' · فحص جزئي':''}`});}catch(e){report.catalogAudit={ok:false,error:String(e?.message||e)};report.checks.push({name:'علاقات الكتالوج',ok:false,detail:'تعذر الفحص'});}
 try{report.repositoryAuthority=window.MyfntRepositories?.audit?.()||null;report.checks.push({name:'Repository Authority',ok:!!report.repositoryAuthority?.healthy,detail:report.repositoryAuthority?.healthy?'IndexedDB/Query هو المصدر الرسمي':'Repository Authority غير جاهز'});}catch(e){report.repositoryAuthority={healthy:false,error:e.message};report.checks.push({name:'Repository Authority',ok:false,detail:e.message});}
 try{const b=window.MyfntBackup;report.backupEngine={loaded:!!b,filename:b?.filename?.('2026-10-03')||'',excluded:b?.excludedStores||[]};report.checks.push({name:'Backup .db Engine',ok:!!b&&String(report.backupEngine.filename).endsWith('.db')&&report.backupEngine.excluded.includes('sync_queue')&&report.backupEngine.excluded.includes('users'),detail:b?'MYFNTDB1 · GZIP/SHA-256 · يستبعد Queue والحسابات الحساسة':'محرك النسخ غير محمل'});}catch(e){report.backupEngine={loaded:false,error:e.message};report.checks.push({name:'Backup .db Engine',ok:false,detail:e.message});}
 try{const rules=window.MyfntRepositories?.alerts?.snapshot?.()||window.MyfntRepositories?.alerts?.all?.();const d=report.alertTemplates=inspectStaffTemplates(rules,window.MyfntCommunicationPolicy);report.checks.push({name:'التنبيهات والقوالب',ok:d.ok,detail:d.detail});}catch(e){report.alertTemplates={error:e.message};report.checks.push({name:'التنبيهات والقوالب',ok:false,detail:e.message});}
 try{const active=window.OzanScope?.read?.();const media=window.MyfntMedia;
  const marker=active?.companyId?await media?.companyLogoRecord?.(active):null;
  const stored=await media?.descriptor?.('company-logo');
  report.companyLogoAudit={localStored:!!stored,localSize:Number(stored?.size||0),uploadStatus:marker?.cloudStatus||'unknown',serverUrlPresent:!!marker?.serverUrl,workspaceVerified:!!active?.serverVerified};
  report.checks.push({name:'الشعار المحلي والخادمي',ok:!!media,detail:!media?'مستودع الصور غير متاح':`محلي: ${stored?'موجود':'غير موجود'} · حالة رفع الخادم: ${marker?.cloudStatus||'غير معروفة'}`});
 }catch(e){report.companyLogoAudit={error:String(e?.message||e)};report.checks.push({name:'الشعار المحلي والخادمي',ok:false,detail:String(e?.message||e)});}
 try{report.tomorrowReminders=window.MyfntAlertScheduler?.diagnoseTomorrow?.()||{unavailable:true};
  const d=report.tomorrowReminders;
  const detail=d.unavailable?'محرك التذكيرات غير جاهز':`${d.bookingsTomorrow} حجز للغد، ${d.dueNow} تذكير مستحق، ${d.notYetScheduled} ينتظر الوقت، ${d.disabledRule+d.disabledPolicy+d.wrongRecipientOrChannel} غير مفعّل`;
  report.checks.push({name:'تشخيص تذكيرات الغد (قراءة فقط)',ok:!d.unavailable,detail});
 }catch(e){report.tomorrowReminders={error:String(e?.message||e)};report.checks.push({name:'تشخيص تذكيرات الغد',ok:false,detail:String(e?.message||e)});}
 try{report.bootstrap=await window.MyfntBootstrap?.status?.();report.checks.push({name:'Bootstrap Progress Contract',ok:Boolean(report.bootstrap&&Number.isFinite(Number(report.bootstrap.processed))&&Number.isFinite(Number(report.bootstrap.total))),detail:report.bootstrap?`${report.bootstrap.processed}/${report.bootstrap.total} · ${report.bootstrap.phase}`:'غير جاهز'});}catch(e){report.bootstrap={error:e.message};report.checks.push({name:'Bootstrap Progress Contract',ok:false,detail:e.message});}
 try{report.regression=await window.MyfntRegressionTests?.run?.();report.checks.push({name:'Regression '+String(report.regression?.version||''),ok:!!report.regression?.healthy,detail:report.regression?`${report.regression.passed}/${report.regression.total} اختبارات ناجحة`:'وحدة الاختبار غير محملة'});}catch(e){report.regression={healthy:false,error:e.message};report.checks.push({name:'Regression',ok:false,detail:e.message});}
 report.errors=logs.slice().reverse();report.networkHistory=classifyNetworkHistory(report.errors);latestReport=report;progress?.(report,resourcesToCheck.length,resourcesToCheck.length);return report;
}
function ensurePanel(){
 let el=document.getElementById('diagnosticsPanel');if(el)return el;
 el=document.createElement('section');el.id='diagnosticsPanel';el.className='diagnostics-panel';el.hidden=true;
 el.innerHTML='<header class="diagnostics-head"><button class="icon-btn" id="diagCloseBtn" aria-label="إغلاق التشخيص"><i class="fa-solid fa-xmark"></i></button><div><span>نظام التشخيص</span><h2>مركز الأخطاء والفحص</h2></div><button class="primary-btn" id="diagRefreshBtn"><i class="fa-solid fa-stethoscope"></i> فحص الآن</button></header><div class="diagnostics-body"><div id="diagSummary"></div><div class="diagnostics-actions"><button id="diagCopyBtn" class="secondary-btn">نسخ التقرير</button><button id="diagDownloadBtn" class="secondary-btn">تنزيل JSON</button><button id="diagPrintBtn" class="primary-btn">طباعة</button><button id="diagShareSupportBtn" class="secondary-btn">مشاركة أخطاء مختصرة مع الدعم</button><button id="diagPersistBtn" class="secondary-btn">حماية التخزين</button><button id="diagClearBtn" class="danger-btn">مسح السجل</button></div><div id="diagChecks"></div><div id="diagErrors"></div></div>';
 document.body.appendChild(el);
 el.querySelector('#diagCloseBtn').onclick=()=>el.hidden=true;
 el.querySelector('#diagRefreshBtn').onclick=renderPanel;
 el.querySelector('#diagPersistBtn').onclick=async()=>{const btn=el.querySelector('#diagPersistBtn');if(btn.disabled)return;btn.disabled=true;try{const status=await requestPersistence(navigator.storage);btn.textContent=status==='granted'?'التخزين محمي بالأولوية':'حماية التخزين';window.showToast?.(status==='granted'?'مُنحت أولوية التخزين؛ لا تمنع المسح اليدوي':status==='unsupported'?'المتصفح لا يدعم طلب الإذن':'المتصفح لم يمنح الإذن؛ احتفظ بنسخة احتياطية',status==='granted'?'success':'warning');if(activeAudit)await activeAudit.catch(()=>{});if(!el.hidden)await renderPanel();}catch(e){window.showToast?.('تعذر طلب إذن التخزين','warning');}finally{btn.disabled=false;}};
 el.querySelector('#diagClearBtn').onclick=()=>{logs.length=0;seen.clear();renderInstant();updateBadge()};
 el.querySelector('#diagCopyBtn').onclick=async()=>{const r=latestReport||snapshot();try{await navigator.clipboard.writeText(JSON.stringify(r,null,2))}catch(e){console.warn('تعذر النسخ',e)}};
 el.querySelector('#diagDownloadBtn').onclick=()=>{const r=latestReport||snapshot(),blob=new Blob([JSON.stringify(r,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`ozan-diagnostics-${Date.now()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)};
 el.querySelector('#diagShareSupportBtn').onclick=async()=>{
  const button=el.querySelector('#diagShareSupportBtn');if(button.disabled)return;
  const report=latestReport||snapshot();
  // Share minimal diagnostic categories and counts; never upload raw stack traces,
  // local records, company identifiers, credentials, phone numbers or URLs.
  const grouped={};for(const item of (report.errors||[])){
   const type=String(item.type||'unknown').replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,55);
   grouped[type]=(grouped[type]||0)+1;
  }
  const body=['إصدار التطبيق: '+String(report.version||'غير معروف').slice(0,30),
   'عدد الأخطاء: '+(report.errors||[]).length,
   'أنواع الأخطاء وأعدادها: '+JSON.stringify(grouped),
   'الفحوص غير الناجحة: '+(report.checks||[]).filter(x=>!x.ok).map(x=>String(x.name||'').slice(0,60)).join('، '),
   'هذا تقرير مختصر لا يتضمن سجلات الأعمال أو تفاصيل العملاء.'].join('\n').slice(0,4500);
  if(!confirm('سيُرسل ملخص للأخطاء وأنواعها وإصدار التطبيق إلى بريد دعم الشركة داخل لوحة الإدارة، دون أسماء العملاء أو نصوص السجلات. هل تؤكد؟'))return;
  button.disabled=true;const old=button.textContent;button.textContent='جارٍ إرسال البلاغ…';button.setAttribute('aria-busy','true');
  try{if(!window.OzanApi?.request)throw Error('لا توجد واجهة اتصال مع الخادم');
   const response=await window.OzanApi.request('/support/tickets',{method:'POST',body:{subject:'بلاغ تشخيص MYFNT — '+String(report.version||'unknown').slice(0,30),body,idempotency_key:crypto.randomUUID()}});
   if(!response?.ok||!response?.ticket_id)throw Error(response?.message||response?.code||'لم يصل تأكيد الاستلام');
   window.showToast?.('تم استلام بلاغ التشخيص في بريد الدعم','success');
  }catch(error){window.showToast?.('لم يُرسل التقرير: '+String(error?.message||error).slice(0,100),'warning');}
  finally{button.disabled=false;button.textContent=old;button.removeAttribute('aria-busy');}
 };
 el.querySelector('#diagPrintBtn').onclick=()=>window.print();return el;
}
function renderInstant(){
 const panel=document.getElementById('diagnosticsPanel');if(!panel||panel.hidden)return;
 const r=snapshot(),fatal=r.errors.filter(x=>x.level==='error').length,warns=r.errors.filter(x=>x.level==='warn').length;
 panel.querySelector('#diagSummary').innerHTML=`<div class="diag-summary-grid"><div><b>${fatal}</b><span>أخطاء</span></div><div><b>${warns}</b><span>تحذيرات</span></div><div><b>${r.runtime.calendarCells}</b><span>خلايا التقويم</span></div><div><b>${r.runtime.online?'ONLINE':'OFFLINE'}</b><span>الشبكة</span></div></div>`;
 panel.querySelector('#diagErrors').innerHTML='<h3>سجل الأخطاء المباشر</h3>'+(r.errors.length?r.errors.map(x=>`<article class="diag-error diag-error--${x.level}"><header><b>${x.level==='warn'?'تحذير':'خطأ'} · ${esc(x.type)}</b><time>${esc(x.time)}</time></header><p>${esc(x.message)}</p>${x.source?`<small>${esc(x.source)}</small>`:''}${x.stack?`<pre>${esc(x.stack)}</pre>`:''}</article>`).join(''):'<div class="diag-empty">لا توجد أخطاء مسجلة حتى الآن.</div>');
}
function renderProgress(r,done,total){
 const panel=document.getElementById('diagnosticsPanel');if(!panel||panel.hidden)return;
 const checks=r.checks.map(c=>`<div class="diag-check ${c.ok?'is-ok':'is-bad'}"><span>${esc(c.name)}</span><b>${c.ok?esc(c.detail||'سليم'):esc(c.detail||'يحتاج إصلاح')}</b></div>`).join('');
 const resources=Object.entries(r.resources||{}).map(([name,res])=>`<div class="diag-check ${res.ok?'is-ok':'is-bad'}"><span>${esc(name)}</span><b>${res.ok?'سليم':esc(res.error||'HTTP '+res.status)}</b></div>`).join('');
 panel.querySelector('#diagChecks').innerHTML=`<h3>فحص المكونات والموارد: ${done}/${total}</h3><div class="diag-checks">${checks}${resources}</div>`;
}
function renderPanel(){
 if(activeAudit)return activeAudit;
 const token=++renderToken;ensurePanel();renderInstant();
 // النتيجة الأولية تعرض قبل أي fetch، ثم تُحدّث بشكل تدريجي.
 const r=snapshot();renderProgress(r,0,resourcesToCheck.length);
 activeAudit=runAudit((result,done,total)=>{if(token===renderToken)renderProgress(result,done,total)}).finally(()=>{activeAudit=null;});
 return activeAudit;
}
function openPanel(){const el=ensurePanel();el.hidden=false;renderPanel()}
document.addEventListener('click',e=>{if(e.target.closest('#diagnosticsBtn')){e.preventDefault();openPanel()}},true);
window.addEventListener('load',()=>{
 const r=snapshot();if(r.runtime.calendarCells!==42)push({type:'health.calendar',message:`عدد خلايا التقويم: ${r.runtime.calendarCells}`});
 for(const d of r.dom)if(!d.ok)push({type:'health.dom',message:`عنصر مفقود: #${d.id}`});updateBadge();
});
window.OzanDiagnostics={push,runAudit,open:openPanel,version:VERSION,getLogs:()=>logs.slice(),snapshot};
window.MyfntIndexedDbCheck=indexedDbWriteReadCheck;
})();
