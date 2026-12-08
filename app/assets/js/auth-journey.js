/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تجربة التسجيل والضيف وتقدم خطوات التهيئة.
 * الدوال الأساسية الموجودة: `guestPrompt`، `dataForSession`، `progress`، `closeProgress`، `refresh`.
 * نقطة التكامل: `OzanGate`، `OzanJourney`.
 * آلية العمل والأداء: تحديثات واجهة مؤقتة؛ افصلها عن تحميل بيانات الحجوزات الثقيلة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* OZAN v2.1.4 · account-specific onboarding, delayed hints, visitor discovery */
'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const allowGuest=new Set(['menuWindow','monthPickerWindow','availableDatesWindow','dayBookingsWindow','previewWindow','ozInfoWindow']);
 const TOUR_IDLE_MS=Number(window.MyfntDefaults?.helpDelayMs||80000),TICK_MS=1000;
 function guestPrompt(feature=''){
  const panel=$('ozGuestGate');if(!panel)return;
  if($('ozGuestHint'))$('ozGuestHint').textContent=`يمكنك تصفح التقويم والبحث دون تسجيل. لاستخدام ${feature||'هذه الميزة'} وحفظ بياناتك في مساحة خاصة، سجل الدخول أو أنشئ حسابًا.`;
  panel.hidden=false;
 }
 const logged=()=>Boolean(window.OzanScope?.read());
 window.OzanGate={
  require(feature){if(logged())return false;guestPrompt(feature);return true;},
  blockedWindow(id){if(window.MyfntVisitorTrial?.isActive?.()){if(allowGuest.has(id)||id==='bookingWindow')return false;guestPrompt('هذه الميزة');return true;}if(id==='bookingWindow'&&!logged()){window.MyfntVisitorTrial?.show?.();return true;}if(logged()||allowGuest.has(id))return false;guestPrompt($(id)?.getAttribute('aria-label')||'الميزات المتقدمة');return true;}
 };
 function dataForSession(){
  const s=window.OzanScope?.read(),auth=window.OzanAuth;if(!s||!auth)return null;
  const u=auth.data.users.find(x=>x.id===s.userId),c=auth.data.companies.find(x=>x.id===s.companyId);
  return u&&c?{s,u,c}:null;
 }
 const completionKey=companyId=>'ozan.onboarding-first-booking.v214.'+encodeURIComponent(companyId);
 const packageReviewedKey=companyId=>'ozan.packages-reviewed.v1.'+encodeURIComponent(companyId);
 function progress(){
  const current=dataForSession();if(!current||typeof state==='undefined')return null;
  const {s,c,u}=current,settings=window.MyfntRepositories?.settings?.all?.()||{},profile=settings.company||{},prefs=settings.preferences||{},packages=window.MyfntRepositories?.packages?.all?.()||[];
  const active=packages.filter(p=>p.status==='active'||p.status!=='hidden'&&p.status!=='archived'&&p.status!=='inactive');
  const validPrice=p=>Number(p.price||0)>0||Number(p.seasonPrice||0)>0;
  const logoPresent=Boolean(String(profile.logo||'').trim());
  const fields=[
   {key:'name',title:'اسم النشاط التجاري',hint:'أدخل الاسم الذي يظهر في الحجز والسند',done:!!String(profile.name||c.name||'').trim()&&!['مايفنت','ماي بوك برو للمناسبات'].includes(String(profile.name||'').trim()),target:'companySettingsWindow',icon:'fa-building'},
   {key:'phone',title:'هاتف النشاط',hint:'أضف رقم التواصل الذي سيظهر في بيانات نشاطك',done:/\d{6,}/.test(String(profile.phone||'').replace(/\D/g,'')),target:'companySettingsWindow',icon:'fa-phone'},
   {key:'logo',title:'شعار النشاط',hint:'أضف شعار النشاط للسندات والعقود',done:logoPresent,target:'companySettingsWindow',icon:'fa-image'},
   {key:'currency',title:'العملة الرئيسية',hint:'حدد العملة التي تستخدمها الباقات والسندات',done:['YER','SAR','USD'].includes(String(prefs.currency||c.currency||'')),target:'companySettingsWindow',icon:'fa-coins'},
   {key:'packages',title:'تسعير الباقات المختارة',hint:active.length?`أدخل سعرًا لعدد ${active.filter(p=>!validPrice(p)).length} من الباقات النشطة`:'اختر باقات النشاط',done:active.length>0&&active.every(validPrice),target:'packagesWindow',icon:'fa-tags'}
  ];
  const missing=fields.filter(item=>!item.done);
  return {items:fields,missing,company:c,percent:Math.round((fields.length-missing.length)*100/fields.length)};
 }
 function closeProgress(){if($('ozSetupProgress'))$('ozSetupProgress').hidden=true;}
 // Initial onboarding is only meaningful once the durable snapshot is committed
 // and the local profile/packages have actually been published into the UI.
 let bootOwner='',bootRead=null,bootReadFailed=false,projection=null,observedPending=false,successUntil=0,successTimer=0;
 const bootKey=s=>s?.companyId&&s?.userId&&s.demo!==true?JSON.stringify([s.companyId,s.userId,s.sessionId||'']):'';
 function switchBootOwner(key){if(key===bootOwner)return;bootOwner=key;bootRead=null;bootReadFailed=false;projection=null;observedPending=false;successUntil=0;clearTimeout(successTimer);successTimer=0;}
 function updateText(id,text){const node=$(id);if(node&&node.textContent!==text)node.textContent=text;}
 function bootstrapPill(title,detail,percent=null,success=false){
  const pill=$('ozBootstrapPill'),ring=$('ozBootstrapRing');if(!pill||!ring)return;
  updateText('ozBootstrapTitle',title);updateText('ozBootstrapSmall',detail);
  const value=success?'✓':percent==null?'…':percent+'٪';if(ring.textContent!==value)ring.textContent=value;
  ring.style.setProperty('--oz-progress',(success?100:percent??0)+'%');pill.hidden=false;
 }
 function bootAllowsSetup(){
  const s=window.OzanScope?.read?.(),key=bootKey(s);switchBootOwner(key);
  const badge=$('ozBootstrapPill');if(!key){if(badge)badge.hidden=true;return true;}
  const engine=window.MyfntBootstrap,view=engine?.presentation?.();
  if(!view?.known){
   if(!bootRead&&!bootReadFailed&&engine?.load){const captured=key;const job=Promise.resolve().then(()=>engine.load());bootRead=job;
    job.then(()=>{if(bootRead===job&&bootOwner===captured){bootRead=null;if(!engine.presentation?.().known)bootReadFailed=true;refresh();}},()=>{if(bootRead===job&&bootOwner===captured){bootRead=null;bootReadFailed=true;refresh();}});}
   // Do not flash a loading or onboarding card on an already prepared device
   // merely because its persisted readiness marker has not been read yet.
   if(badge)badge.hidden=true;return false;
  }
  bootReadFailed=false;
  const coreReady=view.configReady&&view.workingReady;
  if(!coreReady){projection=null;observedPending=true;}
  if(view.catalog?.phase==='downloading'&&!view.catalog.ready)observedPending=true;
  const projected=Boolean(view.projectionKey&&projection===view.projectionKey);
  if(!view.ready||view.running||!projected){
   if(successUntil){successUntil=0;clearTimeout(successTimer);successTimer=0;}
   if(!coreReady||observedPending||view.running){
    const pages=view.phase==='unified-recovery'?view.unifiedPages:null;
    const cat=view.catalog;const n=Number(pages?.pages??(cat?.phase==='downloading'?cat.pages:view.processed)),d=Number(pages?.total??(cat?.phase==='downloading'?cat.pageCount:view.total));
    const hasProgress=Number.isFinite(n)&&Number.isFinite(d)&&d>0&&n>=0&&n<=d;
    const pct=hasProgress?Math.min(99,Math.round(n/d*100)):null;
    if(navigator.onLine===false||view.pausedReason==='offline')bootstrapPill('تحميل اللقطات متوقف مؤقتًا','سيستأنف تلقائيًا عند عودة الاتصال',pct);
    else if(view.status==='error'||view.status==='paused'||cat?.phase==='pending')bootstrapPill('بانتظار استكمال التهيئة','البيانات المحلية محفوظة',pct);
    else if(coreReady&&(!projected||view.running)&&view.ready)bootstrapPill('جارٍ تجهيز البيانات','التحقق والاعتماد المحلي');
    else if(pages&&hasProgress&&n===d)bootstrapPill('جارٍ التحقق من اللقطة','اكتملت الصفحات · الاعتماد المحلي',99);
    else if(coreReady&&cat?.phase==='downloading')bootstrapPill('جارٍ تحميل الكتالوج',hasProgress?`${n} / ${d} صفحة`:'جارٍ تنزيل الأصناف والتفاصيل',pct);
    else bootstrapPill('جارٍ تحميل اللقطات',hasProgress?`${n} / ${d} ${pages?'صفحة':'سجل'}`:'جارٍ تجهيز بيانات الشركة',pct);
   }else if(badge)badge.hidden=true;
   return false;
  }
  if(observedPending){observedPending=false;successUntil=Date.now()+4000;const captured=key;clearTimeout(successTimer);successTimer=setTimeout(()=>{if(bootOwner===captured)refresh();},4100);}
  if(successUntil>Date.now()){bootstrapPill('تم اكتمال تحميل البيانات','بيانات الشركة جاهزة للاستخدام',100,true);return false;}
  successUntil=0;if(badge)badge.hidden=true;return true;
 }
 function refresh(){
  const pill=$('ozProgressPill');if(!pill)return;
  document.body.classList.toggle('oz-is-logged',!!dataForSession());
  if(!bootAllowsSetup()){pill.hidden=true;closeProgress();return false;}
  const p=progress();
  pill.hidden=!p||!p.missing.length;
  if(!p){closeProgress();return true;}
  pill.dataset.percent=String(p.percent);pill.setAttribute('aria-label',`اكتمال ملف النشاط ${p.percent} بالمئة`);
  if(!p.missing.length){closeProgress();return true;}
  $('ozProgressRing').textContent=p.percent+'٪';$('ozProgressRing').style.setProperty('--oz-progress',p.percent+'%');
  $('ozProgressSmall').textContent='التالي: '+p.missing[0].title;
  const list=$('ozProgressChecklist');
  list.innerHTML=p.missing.map((item,index)=>`<button class="oz-progress-task" data-progress-target="${item.target}" data-progress-key="${item.key}" type="button"><span class="oz-task-icon"><i class="fa-solid ${item.icon}"></i></span><span class="oz-task-label"><strong>${index+1}. ${item.title}</strong><small>${item.hint}</small></span><span>←</span></button>`).join('');
  const title=$('ozSetupProgressTitle');if(title)title.textContent=`أكمل ملف نشاطك · ${p.percent}٪`;
  const note=$('ozProgressMissingNote');if(note)note.textContent=`بقي ${p.missing.length} ${p.missing.length===1?'إعداد':'إعدادات'} فقط. الإعدادات التي أكملتها لن تُطلب منك مرة أخرى.`;
  return true;
 }
 function openProgress(){
  if(window.OzanGate.require('تخصيص نشاطك'))return;
  if(!refresh()||!progress()?.missing.length)return;$('ozSetupProgress').hidden=false;
 }
 $('ozProgressPill')?.addEventListener('click',openProgress);
 $('ozProgressClose')?.addEventListener('click',closeProgress);
 $('ozProgressLater')?.addEventListener('click',closeProgress);
 $('ozSetupProgress')?.addEventListener('click',e=>{if(e.target===$('ozSetupProgress'))closeProgress();});
 const quick=()=>$('ozQuickSetup');
 function quickClose(){if(quick())quick().hidden=true;}
 function quickBase({title,caption,icon='fa-wand-magic-sparkles',step='خطوة سريعة',body=''}){
  if(!quick())return;
  $('ozQuickSetupTitle').textContent=title;$('ozQuickSetupCaption').textContent=caption;$('ozQuickStep').textContent=step;
  $('ozQuickIcon').innerHTML=`<i class="fa-solid ${icon}"></i>`;$('ozQuickSetupBody').innerHTML=body;quick().hidden=false;
  requestAnimationFrame(()=>quick().querySelector('.oz-quick-card')?.classList.add('is-ready'));
 }
 function openPackagesQuick(){
  const s=window.OzanScope?.read();const list=(window.MyfntRepositories?.packages?.all?.()||[]).filter(p=>p.status!=='hidden');
  const first=list[0];
  quickBase({title:'باقات نشاطك جاهزة',caption:list.length?`جهزنا لك ${list.length} باقات مناسبة لنوع نشاطك. ابدأ بالخيار الأول ثم عدّل الأسماء والأسعار وقتما تريد.`:'يمكنك إنشاء أول باقة لنشاطك الآن.',icon:'fa-box-open',step:'الباقات',body:first?`<div class="oz-quick-package-preview"><span class="oz-quick-package-icon"><i class="fa-solid ${first.icon||'fa-calendar-check'}"></i></span><div><small>الخيار الافتراضي الأول</small><strong>${first.name||'الباقة الأولى'}</strong><span>${list.length>1?`+ ${list.length-1} باقات إضافية جاهزة`: 'جاهزة للتسمية والتسعير'}</span></div><i class="fa-solid fa-check"></i></div><button type="button" class="oz-quick-primary" id="ozAcceptPackages"><i class="fa-solid fa-sparkles"></i> اعتماد الباقات الافتراضية</button>`:`<button type="button" class="oz-quick-primary" id="ozOpenPackagesDirect"><i class="fa-solid fa-plus"></i> إنشاء الباقات</button>`});
 }
 function showQuickDone(kind){
  const title=kind==='packages'?'اكتملت الخطوات الأساسية':'تم اعتماد العملة';
  const caption=kind==='packages'?'يمكنك بدء استخدام مايفنت الآن، أو إكمال تسمية وتسعير الباقات قبل أول حجز.':'تم حفظ العملة بنجاح ويمكنك متابعة تجهيز نشاطك.';
  quickBase({title,caption,icon:'fa-circle-check',step:'تم بنجاح',body:kind==='packages'?`<div class="oz-quick-finish-actions"><button type="button" class="oz-quick-primary" id="ozExploreSystem"><i class="fa-solid fa-compass"></i> استكشاف النظام</button><button type="button" class="oz-quick-secondary" id="ozFinishPackages"><i class="fa-solid fa-tags"></i> إكمال تسمية وتسعير الباقات</button></div>`:`<button type="button" class="oz-quick-primary" id="ozQuickContinue"><i class="fa-solid fa-arrow-left"></i> متابعة الخطوات</button>`});
 }
 $('ozProgressChecklist')?.addEventListener('click',e=>{
  const row=e.target.closest('[data-progress-target]');if(!row||!bootAllowsSetup())return;
  const id=row.dataset.progressTarget;closeProgress();
  if(id==='companySettingsWindow'&&typeof fillCompanyForm==='function'){fillCompanyForm();openWindow(id);const field={name:'companyName',phone:'companyPhone1',logo:'companyLogo',currency:'ozPrefsForm'}[row.dataset.progressKey];if(field){setTimeout(()=>{const input=$(field);if(input&&!input.matches('[type=file]'))input.focus({preventScroll:true});input?.closest('.field,.company-logo-field')?.scrollIntoView({behavior:'smooth',block:'center'});},160);}return;}
  if(id==='packagesWindow'){if(typeof renderPackagesAdmin==='function')renderPackagesAdmin();openWindow(id);return;}
  openWindow(id);
 });
 $('ozQuickClose')?.addEventListener('click',quickClose);quick()?.addEventListener('click',e=>{if(e.target===quick())quickClose();});
 $('ozQuickSetupBody')?.addEventListener('click',e=>{
  if(e.target.closest('#ozAcceptPackages')){refresh();quick()?.querySelector('.oz-quick-card')?.classList.add('is-complete');setTimeout(()=>showQuickDone('packages'),360);return;}
  if(e.target.closest('#ozOpenPackagesDirect')||e.target.closest('#ozFinishPackages')){quickClose();if(typeof renderPackagesAdmin==='function')renderPackagesAdmin();openWindow('packagesWindow');return;}
  if(e.target.closest('#ozExploreSystem')){quickClose();closeProgress();setTimeout(()=>showTour({force:true,restart:true}),280);return;}
  if(e.target.closest('#ozQuickContinue')){quickClose();refresh();setTimeout(openProgress,220);}
 });
 $('ozGuestClose')?.addEventListener('click',()=>{$('ozGuestGate').hidden=true;});
 $('ozGuestContinue')?.addEventListener('click',()=>{$('ozGuestGate').hidden=true;});
 $('ozGuestGate')?.addEventListener('click',e=>{if(e.target===$('ozGuestGate'))$('ozGuestGate').hidden=true;});
 $('ozGuestLogin')?.addEventListener('click',()=>{$('ozGuestGate').hidden=true;window.OzanAuth?.open?.();});
 document.addEventListener('ozan:packages-updated',refresh);
 document.addEventListener('ozan:profile-updated',refresh);
 document.addEventListener('ozan:booking-saved',e=>{
  const s=window.OzanScope?.read();
  if(!s||e.detail?.companyId!==s.companyId||e.detail?.userId!==s.userId)return;
  try{localStorage.setItem(completionKey(s.companyId),'1');}catch(error){console.warn('[OZAN] تعذر تثبيت حالة إعداد النشاط',error);}
  refresh();
 });
 $('ozPrefsForm')?.addEventListener('submit',()=>{
  const s=window.OzanScope?.read();if(s)localStorage.setItem('ozan.currency-chosen.'+s.companyId,'1');queueMicrotask(refresh);
 });
 $('companyForm')?.addEventListener('submit',()=>queueMicrotask(refresh));
 $('companyLogo')?.addEventListener('change',()=>setTimeout(refresh,400));
 document.addEventListener('myfnt:media-ready',refresh);
 document.addEventListener('ozan:workspace-ready',refresh);
 for(const event of ['ozan:auth-changed','ozan:scope-changed','myfnt:server-reverified','myfnt:bootstrap-progress','myfnt:bootstrap-working-ready','myfnt:bootstrap-complete','myfnt:bootstrap-presentation','myfnt:catalog-bootstrap-progress','myfnt:startup-ready'])document.addEventListener(event,()=>{bootReadFailed=false;refresh();});
 document.addEventListener('myfnt:hydrated',event=>{
  const key=bootKey(window.OzanScope?.read?.());switchBootOwner(key);
  // The hydration event carries the marker actually read with the published rows.
  // A stale or empty startup projection cannot unlock a newly committed snapshot.
  projection=key?event.detail?.bootstrapProjection||null:null;refresh();
 });
 window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
 window.addEventListener('pageshow',()=>{bootReadFailed=false;refresh();});

 const coachSteps=Object.freeze([
  {title:'الإجراءات السريعة',hint:'اضغط زر «سريع» لعرض أربعة اختصارات دون مغادرة التقويم.',selector:'#addBtn',event:'click'},
  {title:'إنشاء حجز',hint:'جرّب «إنشاء حجز» من الفقاعات. يمكنك الخروج من النموذج دون حفظ أي شيء.',selector:'[data-quick-action="booking"]',event:'click'},
  {title:'اسم العميل',hint:'المس حقل الاسم لتجربة موضع الإدخال؛ المس وحده لا ينشئ عميلًا.',selector:'#customerName',event:'focusin',surface:'booking'},
  {title:'رقم الهاتف',hint:'المس رقم الهاتف؛ مفتاح الدولة وزر جهات الاتصال متاحان عند دعم المتصفح.',selector:'#customerPhone',event:'focusin',surface:'booking'},
  {title:'نوع الهوية',hint:'جرّب اختيار «جواز». الهوية اختيارية ما لم تحدد إعدادات نشاطك غير ذلك.',selector:'[data-id-kind="passport"]',event:'click',surface:'booking'},
  {title:'مسح الوثيقة',hint:'رمز الكاميرا يقرأ شفرة الهوية عند دعم جهازك. لا تطلب الجولة إذن الكاميرا ولا تحفظ صورة الوثيقة.',selector:'#mfIdentityCamera',surface:'booking'},
  {title:'تاريخ المناسبة',hint:'اضغط التاريخ لتجربة منتقي التاريخ؛ لن يُحفظ شيء قبل الضغط على حفظ الحجز.',selector:'#bookingDate',event:'focusin',surface:'booking'},
  {title:'الباقة',hint:'اختر باقة الحدث من الشرائح؛ لكل باقة سعرها ولون حدودها الخاص.',selector:'#packageChips',surface:'booking'},
  {title:'أقرب يوم متاح',hint:'أيقونة العدسة في صف التاريخ تعرض الأيام المرشحة المتاحة للشهر؛ لا يُحجز اليوم إلا بعد الحفظ.',selector:'#dateNextAvailableBtn',surface:'booking'},
  {title:'تحديد الساعة',hint:'رمز الساعة يعرض ساعات بداية المناسبة ونهايتها إن احتجت تحديدهما.',selector:'#dateTimeToggle',surface:'booking'},
  {title:'السعر والعربون',hint:'المس قيمة الحجز. عند وجود سعر باقة ثابت، استخدم الإضافة أو الخصم بدل التغيير المباشر.',selector:'#bookingAmount',event:'focusin',surface:'booking'},
  {title:'المدفوع',hint:'المس حقل المدفوع؛ إنه مختلف عن إجمالي الحجز، وتظهر له حاسبة عند توفرها.',selector:'#bookingPaid',event:'focusin',surface:'booking'},
  {title:'تعديل قيمة الحجز',hint:'استخدم زر إضافة مبلغ أو الخصم عند منع تعديل سعر الباقة الثابت يدويًا.',selector:'#remainingAddBtn',surface:'booking'},
  {title:'تخصيص النموذج',hint:'زر التخصيص يسمح بإظهار حقول مثل الهوية والعنوان والتلميحات، ولا يحذف بيانات الحجز القديمة.',selector:'#bookingSettingsBtn',surface:'booking'},
  {title:'ملاحظات الحجز',hint:'المس الملاحظات. لا تتطلب هذه الجولة إدخال بيانات خاصة أو الضغط على حفظ.',selector:'#bookingNotes',event:'focusin',surface:'booking'},
  {title:'العودة للتقويم',hint:'أغلق نموذج الحجز من زر × لتستكمل التعرف على التقويم.',selector:'#bookingWindow [data-window-close]',event:'click',surface:'booking'},
  {title:'الشهر الحالي',hint:'اضغط اسم الشهر للعودة إلى الشهر الحالي.',selector:'#todayBtn',event:'click'},
  {title:'السحب بين الأشهر',hint:'اسحب التقويم يمينًا أو يسارًا، أو استخدم سهمي «التالي» و«السابق».',selector:'#calendarGrid',event:'swipe',alt:'#nextMonthBtn,#prevMonthBtn'},
  {title:'مشاركة الأيام المتاحة',hint:'من هذا الزر تشارك الأيام المتاحة. لا تفتحه الآن إذا لم تكن ترغب في مشاركة معلومات.',selector:'#availableDatesBtn'},
  {title:'الانتقال إلى شهر',hint:'هذا الزر يفتح اختيار الشهر والسنة مباشرة.',selector:'#monthPickerBtn'},
  {title:'خلايا التقويم',hint:'لمسة على اليوم تعرض حجوزاته، والضغط المطول يفتح الحجز لذلك اليوم.',selector:'.calendar-day, #calendarGrid'},
  {title:'تحديث البيانات',hint:'اضغط زر التحديث لتجربة تحديث الواجهة المحلية. لا تضغط مرتين خلال مهلة الحماية.',selector:'#refreshBtn',event:'click'},
  {title:'الإشعارات',hint:'افتح الجرس لمراجعة التنبيهات غير المقروءة، ثم أغلق النافذة لاستكمال الجولة.',selector:'#notificationBtn',event:'click'},
  {title:'البحث',hint:'افتح البحث المنبثق عن عميل أو هاتف أو رقم حجز؛ لا يحتاج إدخال معلومات خاصة أثناء الجولة.',selector:'#searchBtn',event:'click'},
  {title:'القائمة الجانبية',hint:'افتح القائمة للوصول إلى المراجعة الذكية والإعدادات. اكتملت الجولة ويمكن إعادتها لاحقًا.',selector:'#menuBtn',event:'click'}
 ]);
 const calendarResume=coachSteps.findIndex(s=>s.title==='الشهر الحالي');
 const bookingEnd=coachSteps.findIndex(s=>s.title==='العودة للتقويم');
 let tip=0,activeMs=0,lastTick=performance.now(),tourForced=false,bookingTourMode=false,swipeStart=null,tourProgressBusy=false;
 const tourKey=()=>{const scope=window.OzanScope?.read?.();return 'myfnt.coach.v2151.'+(scope?.companyId||'guest')+':'+(scope?.userId||'guest');};
 const bookingTourKey=()=>tourKey()+':booking-form';
 const tourCompletedHere=new Set();
 const tourSeen=key=>{if(tourCompletedHere.has(key))return true;try{return localStorage.getItem(key)==='1';}catch{return false;}};
 const inForeground=()=>document.visibilityState==='visible'&&document.hasFocus();
 function bookingOpen(){return Boolean($('bookingWindow')?.classList.contains('is-open'));}
 function blockedTour(){
  const view=window.MyfntBootstrap?.presentation?.();
  if(bootKey(window.OzanScope?.read?.())&&(!$('ozBootstrapPill')?.hidden||!view?.ready||view.running||!view.projectionKey||projection!==view.projectionKey))return true;
  if(window.MyfntUiState?.blockingSurfaceOpen?.(['ozTourHint','bookingWindow']))return true;
  const overlays=['ozAuth','ozSetupWelcome','ozLocalSync','ozGuestGate','ozAuthAccount','ozSetupProgress','ozCountryDialog','ozPrivacyDialog'];
  return overlays.some(id=>$(id)&&!$(id).hidden)||Boolean(document.querySelector('.window.is-open:not(#bookingWindow)'));
 }
 function announce(){document.dispatchEvent(new CustomEvent('myfnt:coach-step',{detail:{step:coachSteps[tip],index:tip,open:Boolean($('ozTourHint')&&!$('ozTourHint').hidden)}}));}
 function closeTour(done=false){
  if($('ozTourHint'))$('ozTourHint').hidden=true;
  if(done){const key=bookingTourMode?bookingTourKey():tourKey();tourCompletedHere.add(key);try{localStorage.setItem(key,'1');}catch{}}
  tourForced=false;bookingTourMode=false;announce();
 }
 function showTour(options={}){
  const force=options===true||Boolean(options?.force);
  if(!$('ozTourHint')||!$('ozTourText')||!$('ozTourNext'))return false;
  if(force){if(options?.restart)tip=0;tourForced=true;}
  if(!force&&!tourForced&&(activeMs<TOUR_IDLE_MS||tourSeen(tourKey())))return false;
  if(!inForeground()||blockedTour()){if(!$('ozTourHint').hidden){$('ozTourHint').hidden=true;announce();}return false;}
  const step=coachSteps[tip],needsBooking=step.surface==='booking';
  if(needsBooking&&!bookingOpen())return false;
  if(!needsBooking&&bookingOpen())return false;
  $('ozTourHint').hidden=false;
  $('ozTourText').textContent=`${step.title}: ${step.hint}`;
  const count=$('ozTourCount');if(count)count.textContent=bookingTourMode?`${tip-1} من ${bookingEnd-1} · دليل نموذج الحجز`:`${tip+1} من ${coachSteps.length}`;
  const progress=$('ozTourProgress');if(progress){progress.style.width=bookingTourMode?`${(tip-1)/(bookingEnd-1)*100}%`:`${(tip+1)/coachSteps.length*100}%`;}
  $('ozTourNext').textContent=step.event?'تخطي الخطوة':'التالي';
  $('ozTourNext').setAttribute('aria-label',step.event?'تخطي هذه التجربة والانتقال للتالية':'التالي');
  announce();return true;
 }
 function advance(){
  if($('ozTourHint')?.hidden||tourProgressBusy)return;
  tourProgressBusy=true;
  const past=coachSteps[tip];
  if(++tip>=coachSteps.length||(bookingTourMode&&tip>bookingEnd)){closeTour(true);tourProgressBusy=false;return;}
  // Skipping the booking-entry step must not leave users stuck on invisible fields.
  setTimeout(()=>{
   if(bookingTourMode&&!bookingOpen()){closeTour(false);tourProgressBusy=false;return;}
   if(!bookingTourMode&&tip>=2&&tip<=bookingEnd&&!bookingOpen())tip=calendarResume;
   if(tip===calendarResume&&bookingOpen()&&past?.surface==='booking'){closeTour(true);tourProgressBusy=false;return;}
   tourProgressBusy=false;showTour({force:true});
  },140);
 }
 $('ozTourNext')?.addEventListener('click',advance);
 $('ozTourSkip')?.addEventListener('click',()=>closeTour(true));
 $('ozReplayTour')?.addEventListener('click',()=>{
  if(typeof closeWindow==='function')closeWindow('menuWindow',{skipHistory:true});
  queueMicrotask(()=>showTour({force:true,restart:true}));
 });
 // Capture actual user interaction; scripted focus during rendering never advances the tour.
 let userPointerAt=0;
 document.addEventListener('pointerdown',()=>{userPointerAt=Date.now();},true);
 document.addEventListener('keydown',e=>{if(e.key==='Tab'||e.key==='Enter')userPointerAt=Date.now();},true);
 function matchesStep(target,selector){try{return Boolean(target?.closest?.(selector));}catch{return false;}}
 document.addEventListener('click',e=>{
  const step=coachSteps[tip];if($('ozTourHint')?.hidden||step.event!=='click')return;
  if(matchesStep(e.target,step.selector)||(step.alt&&matchesStep(e.target,step.alt)))advance();
 },true);
 document.addEventListener('focusin',e=>{
  const step=coachSteps[tip];if($('ozTourHint')?.hidden||step.event!=='focusin')return;
  if(Date.now()-userPointerAt<1100&&matchesStep(e.target,step.selector))advance();
 },true);
 document.addEventListener('touchstart',e=>{
  if(coachSteps[tip]?.event==='swipe'&&matchesStep(e.target,'#calendarGrid'))swipeStart={x:e.touches[0]?.clientX||0,y:e.touches[0]?.clientY||0};
 },{passive:true,capture:true});
 document.addEventListener('touchend',e=>{
  if(!swipeStart||coachSteps[tip]?.event!=='swipe')return;
  const x=e.changedTouches[0]?.clientX||0,y=e.changedTouches[0]?.clientY||0;
  if(Math.abs(x-swipeStart.x)>52&&Math.abs(x-swipeStart.x)>Math.abs(y-swipeStart.y))advance();
  swipeStart=null;
 },{passive:true,capture:true});
 document.addEventListener('click',e=>{
  // The user may dismiss the booking form while touring an input; never trap them.
  if(matchesStep(e.target,'#bookingWindow [data-window-close]')&&tip>=2&&tip<bookingEnd){if(bookingTourMode){closeTour(false);}else{tip=calendarResume;setTimeout(()=>showTour({force:true}),160);}}
 },false);
 function tick(){
  const now=performance.now(),blocked=blockedTour();
  if(inForeground()&&!blocked)activeMs+=Math.min(Math.max(now-lastTick,0),2000);
  lastTick=now;
  if(blocked){if(!$('ozTourHint')?.hidden){$('ozTourHint').hidden=true;announce();}return;}
  if(tourForced){if($('ozTourHint')?.hidden)showTour({force:true});return;}
  if(activeMs>=TOUR_IDLE_MS&&$('ozTourHint')?.hidden)showTour();
 }
 document.addEventListener('visibilitychange',()=>{lastTick=performance.now();if(!document.hidden&&tourForced)showTour({force:true});});
 window.addEventListener('focus',()=>{lastTick=performance.now();if(tourForced)showTour({force:true});});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeProgress();$('ozGuestGate').hidden=true;if(!$('ozTourHint')?.hidden)closeTour(false);}});
 window.OzanJourney={refresh,openProgress,showTour,checklist:()=>bootAllowsSetup()?progress():null,usageSeconds:()=>Math.floor(activeMs/1000)};
 function initJourney(){
  // First booking opening has its own short, sequential walkthrough; do not
  // silently bypass booking fields because the calendar tour has not started.
  const booking=$('bookingWindow');
  if(booking){let previous=bookingOpen();new MutationObserver(()=>{
   const isOpen=bookingOpen();if(isOpen&&!previous&&!tourForced&&!tourSeen(bookingTourKey())){
    requestAnimationFrame(()=>{if(!bookingOpen()||tourForced||tourSeen(bookingTourKey()))return;
     bookingTourMode=true;tip=2;showTour({force:true});});
   }else if(!isOpen&&previous&&bookingTourMode){closeTour(false);}
   previous=isOpen;
  }).observe(booking,{attributes:true,attributeFilter:['class']});}
  refresh();lastTick=performance.now();setInterval(tick,TICK_MS);
  const firstTour=()=>{if(!tourSeen(tourKey()))showTour();};
  if(window.MyfntUiState?.scheduleWhenClear)window.MyfntUiState.scheduleWhenClear({key:'guided-tour',delayMs:TOUR_IDLE_MS,excludeIds:['ozTourHint'],callback:()=>{activeMs=TOUR_IDLE_MS;firstTour();},pollMs:500});
  else setTimeout(()=>{activeMs=TOUR_IDLE_MS;firstTour();},TOUR_IDLE_MS);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initJourney,{once:true});else initJourney();
})();
