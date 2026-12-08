/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تهيئة التطبيق وربط الأقسام والبحث والتدفقات المشتركة.
 * الدوال الأساسية الموجودة: `packageRepository`، `bookingRepository`، `paymentRepository`، `customerRepository`، `allPackagesRepo`.
 * نقطة التكامل: `__ozReceiptSearchTimer`، `MyfntStartupPerformance`.
 * آلية العمل والأداء: ينسق القراءة من المستودعات مع الواجهة؛ كثرة استدعاءات إعادة الرسم تؤثر في بدء التشغيل.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
// OZAN V1.9.3 — ملف التشغيل
// ربط الأزرار والأحداث
function packageRepository(){return window.MyfntRepositories?.packages||null;}
function bookingRepository(){return window.MyfntRepositories?.bookings||null;}
function paymentRepository(){return window.MyfntRepositories?.payments||null;}
function customerRepository(){return window.MyfntRepositories?.customers||null;}
function allPackagesRepo(){return packageRepository()?.all?.()||[];}
function allBookingsRepo(){return bookingRepository()?.all?.()||[];}
function settingsRepository(){return window.MyfntRepositories?.settings||null;}
const MYFNT_INSTALL_DELAY_MS=40000;
const MYFNT_INSTALL_ELIGIBLE_AT=Date.now()+MYFNT_INSTALL_DELAY_MS;
let myfntInstallVisibilityTimer=0;
function bindEvents(){
  const on=(selector,event,handler,options)=>{const el=$(selector);if(el)el.addEventListener(event,handler,options);};
  on("#menuBtn","click",()=>{const started=performance.now();const phases=openWindow("menuWindow",{prepare:()=>{safeRun("menu info",refreshOzanMenu);refreshSidebarInstallButton();}});if(!phases||state.windowStack.at(-1)!=="menuWindow")return;myfntMeasureMenu(started,phases);});
  // الأدوات الجديدة: تربط بعد تحميل ملف assets/js/enhancements.js
  bindEnhancementEvents();
  initCalendarTools();
  initExitDialog();
  initDayBookings();
  initOzanInfoPages();
  on("#drawerBackdrop","click",()=>closeWindow("menuWindow"));
  on("#searchBtn","click",openBookingSearch);
  let navSyncLockTimer=0;
  on("#refreshBtn","click",()=>{
    const btn=$("#refreshBtn");if(!btn||btn.disabled||state.refreshBusy)return;
    btn.disabled=true;btn.setAttribute('aria-disabled','true');btn.title='يمكن إعادة التحديث بعد 20 ثانية';
    clearTimeout(navSyncLockTimer);
    navSyncLockTimer=setTimeout(()=>{btn.disabled=false;btn.removeAttribute('aria-disabled');btn.title='';},20000);
    // Local refresh remains local when Laravel transport is disabled.
    performRefresh();
  });
  on("#appCompanyName","click",()=>window.MyfntUnifiedDiagnostics?.open?.());
  on("#notificationBtn","click",openNotifications);
  on("#soundToggle","click",()=>{const enabled=window.OzanSounds?.toggle();updateSoundButton();ozPreferences.sounds=Boolean(enabled);safeStorage.set(OZ_PREF_KEY,JSON.stringify(ozPreferences));if(enabled)window.OzanSounds?.play("save");});
  on("#themeBtn","click",toggleTheme);
  const quickHost=$("#myfntQuickActions"),quickToggle=$("#addBtn");
  let cancelFab=()=>{};
  const closeQuick=()=>{if(quickHost)quickHost.hidden=true;quickToggle?.setAttribute('aria-expanded','false');document.body.classList.remove('mf-quick-visible');cancelFab();};
  const openQuick=()=>{if(document.body.classList.contains('has-window')||window.MyfntMotion?.active())return;cancelFab();if(quickHost)quickHost.hidden=false;quickToggle?.setAttribute('aria-expanded','true');document.body.classList.add('mf-quick-visible');};
  window.MyfntQuickSurface=Object.freeze({close:closeQuick});
  let suppressQuickClick=false;
  on("#addBtn","click",()=>{if(suppressQuickClick){suppressQuickClick=false;return;}if(quickHost?.hidden)openQuick();else closeQuick();});
  if(quickToggle){
    const storageKey='myfnt-fab-bottom-v1',defaultBottom=70;
    let bottom=defaultBottom,viewportHeight=window.innerHeight,scrollTimer=0,holdTimer=0,dragFrame=0,pendingBottom=null;
    let startY=0,startBottom=0,dragBottom=0,active=false,pointerId=null;
    const clamp=n=>Math.max(28,Math.min(Math.max(28,viewportHeight-315),n));
    const place=n=>{bottom=clamp(n);document.documentElement.style.setProperty('--mf-fab-bottom',bottom+'px');};
    const flush=()=>{if(dragFrame)cancelAnimationFrame(dragFrame);dragFrame=0;if(pendingBottom===null)return;const next=clamp(pendingBottom);pendingBottom=null;if(active){dragBottom=next;quickToggle.style.transform=`translateY(${startBottom-next}px)`;}else place(next);};
    const schedule=n=>{pendingBottom=n;if(!dragFrame)dragFrame=requestAnimationFrame(flush);};
    const clearDrag=()=>{clearTimeout(holdTimer);holdTimer=0;if(dragFrame)cancelAnimationFrame(dragFrame);dragFrame=0;pendingBottom=null;const id=pointerId;pointerId=null;active=false;quickToggle.classList.remove('mf-fab-moving');quickToggle.style.removeProperty('transform');if(id!==null)try{quickToggle.releasePointerCapture(id);}catch(_){}};
    cancelFab=()=>{if(active){suppressQuickClick=true;setTimeout(()=>{suppressQuickClick=false;},350);}clearDrag();clearTimeout(scrollTimer);quickToggle.classList.remove('mf-fab-scroll-hidden');};
    let stored=null;try{stored=localStorage.getItem(storageKey);}catch(_){}place(stored!==null&&Number.isFinite(Number(stored))?Number(stored):defaultBottom);
    document.addEventListener('scroll',e=>{
      if(active||document.body.classList.contains('has-window')||window.MyfntMotion?.active()||!quickHost?.hidden)return;
      if(!(e.target===document||e.target===document.documentElement||e.target===document.body||e.target.closest?.('.bookings-list,.page,.app')))return;
      if(!quickToggle.classList.contains('mf-fab-scroll-hidden'))quickToggle.classList.add('mf-fab-scroll-hidden');
      clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>quickToggle.classList.remove('mf-fab-scroll-hidden'),220);
    },{passive:true,capture:true});
    quickToggle.addEventListener('pointerdown',e=>{
      if(e.button!==0||pointerId!==null||document.body.classList.contains('has-window')||window.MyfntMotion?.active()||!quickHost?.hidden)return;
      startY=e.clientY;startBottom=dragBottom=bottom;pointerId=e.pointerId;
      try{quickToggle.setPointerCapture(e.pointerId);}catch(_){}
      holdTimer=setTimeout(()=>{if(pointerId!==e.pointerId)return;active=true;quickToggle.classList.remove('mf-fab-scroll-hidden');quickToggle.classList.add('mf-fab-moving');},500);
    });
    quickToggle.addEventListener('pointermove',e=>{
      if(pointerId!==e.pointerId)return;const difference=e.clientY-startY;
      if(!active){if(Math.abs(difference)>9){clearTimeout(holdTimer);holdTimer=0;}return;}schedule(startBottom-difference);
    });
    quickToggle.addEventListener('pointerup',e=>{
      if(pointerId!==e.pointerId)return;if(active){flush();place(dragBottom);try{localStorage.setItem(storageKey,String(bottom));}catch(_){}suppressQuickClick=true;setTimeout(()=>{suppressQuickClick=false;},350);}clearDrag();
    });
    for(const event of ['pointercancel','lostpointercapture'])quickToggle.addEventListener(event,e=>{if(pointerId===e.pointerId)cancelFab();});
    window.addEventListener('resize',()=>{const next=window.innerHeight;if(next===viewportHeight)return;viewportHeight=next;if(pointerId!==null)cancelFab();if(!document.body.classList.contains('has-window'))schedule(bottom);});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)closeQuick();});
  }
  on("#myfntQuickBackdrop","click",closeQuick);
  on("#myfntQuickActions","click",e=>{const action=e.target.closest('[data-quick-action]')?.dataset.quickAction;if(!action)return;closeQuick();
    if(action==='month'){openWindow('monthPickerWindow',{prepare:renderMonthPicker});}
    else if(action==='booking')openBookingForm();
    else if(action==='receipt')openReceipt({useActive:false});
    else if(action==='search'){openBookingSearch();}
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!quickHost?.hidden){closeQuick();e.stopPropagation();}});
  on("#emptyAddBtn","click",()=>openBookingForm()); on("#packageSettingsShortcut","click",()=>{closeWindow("bookingWindow",{skipHistory:true});renderPackagesAdmin();openWindow("packagesWindow");});
  on("#bookingFilters","click",e=>{const chip=e.target.closest(".filter-chip[data-view]");if(chip)setViewFilter(chip.dataset.view);});
  on("#bookingList","click",async e=>{if(e.target.closest('[data-action="retry-month"]')){void window.MyfntMonthData?.refresh?.({force:true});return;}const add=e.target.closest('[data-action="add-available"]');if(add){openBookingForm();return;}const more=e.target.closest('[data-action="load-more"]');if(more){state.renderLimit+=40;renderBookings();return;}const card=e.target.closest(".booking-card");if(!card)return;let booking=bookingRepository()?.get?.(card.dataset.id)||window.MyfntMonthData?.byId?.(card.dataset.id);if(!booking&&window.MyfntQuery?.ensureBooking){try{booking=await window.MyfntQuery.ensureBooking(card.dataset.id);}catch(error){showToast(error.message||"تعذر تحميل الحجز","warning");}}if(booking)openPreview(booking);});
  on("#searchResults","click",async e=>{if(e.target.closest('[data-search-more]')){searchBookings($('#searchInput')?.value||'',{more:true});return;}const card=e.target.closest(".booking-card");if(!card)return;const token=bookingSearchToken,owner=bookingSearchOwner();let booking=bookingRepository()?.get?.(card.dataset.id)||window.MyfntMonthData?.byId?.(card.dataset.id);if(!booking&&window.MyfntQuery?.ensureBooking){try{booking=await window.MyfntQuery.ensureBooking(card.dataset.id);}catch(error){if(bookingSearchCurrent(token,owner))showToast(error.message||"تعذر تحميل الحجز","warning");}}if(booking&&bookingSearchCurrent(token,owner)&&state.windowStack.at(-1)==='searchWindow')openPreview(booking);});
  on("#searchInput","input",e=>{const q=e.target.value;const clear=$("#ozSearchClear");if(clear)clear.hidden=!q.length;scheduleBookingSearch(q);});
  on("#ozSearchClear","click",()=>{const input=$("#searchInput");if(!input)return;input.value="";$("#ozSearchClear").hidden=true;searchBookings("");input.focus();});
  const hideSearchDate=()=>{const sheet=$("#ozSearchCalendarPreview");if(sheet)sheet.hidden=true;$("#ozSearchCalendar")?.setAttribute("aria-expanded","false");};
  on("#ozSearchCalendar","click",()=>{const sheet=$("#ozSearchCalendarPreview");if(!sheet)return;sheet.hidden=!sheet.hidden;$("#ozSearchCalendar")?.setAttribute("aria-expanded",String(!sheet.hidden));});
  on("#ozSearchCalendarClose","click",hideSearchDate);
  on('#notificationDeleteAllBtn','click',async()=>{
   const entries=notificationItems();
   if(!entries.length)return showToast('صندوق الإشعارات فارغ');
   const approved=await ozConfirm('حذف الإشعارات المعروضة من صندوقك؟ لن تُحذف الحجوزات أو السندات.',{title:'حذف كل الإشعارات',danger:true});
   if(!approved)return;
   const count=window.MyfntNotificationDismissals?.dismiss?.(entries)||0;
   const saved=await window.MyfntNotificationDismissals?.flush?.();
   if(saved===true){
    window.MyfntNotificationCenter?.pruneDismissed?.();
    // Android/Chrome notification drawer and delivery cache are not the app inbox.
    // Close only matching notifications once the IndexedDB dismiss receipt has committed.
    Promise.resolve(window.MyfntBrowserInbox?.dismiss?.(entries)).catch(error=>console.debug('[notification OS cleanup]',error));
   }
   const adminIds=entries.filter(n=>n.type==='admin.announcement').map(n=>n.target?.id).filter(Boolean);
   if(adminIds.length){const outcome=await window.MyfntAdminAnnouncements?.dismiss?.(adminIds);
    if(outcome?.accepted!==adminIds.length)showToast('تعذر تأكيد حذف بعض إعلانات الإدارة من الخادم؛ ستبقى مخفية على هذا الجهاز','warning');}
   renderNotifications();renderNotificationBadge();
   showToast(saved===false?'تعذر تأكيد حفظ الحذف في قاعدة الجهاز؛ تحقق من التخزين':`تم إخفاء ${en(count)} إشعار دون حذف أي حجز أو سند`,saved===false?'warning':'success');
  });
  document.addEventListener('myfnt:announcements-updated',()=>{state._notificationCache=null;renderNotificationBadge();if($('#notificationsWindow')?.classList.contains('is-open'))renderNotifications();});
  on("#notificationReadAllBtn","click",async()=>{const changed=markAllNotificationsRead(notificationItems());
   await window.MyfntAdminAnnouncements?.markAllRead?.();
   const durable=await window.MyfntNotificationReceipts?.flush?.();
   renderNotifications();renderNotificationBadge();
   if(durable===false)showToast('تم تحديث القراءة محليًا لكن لم يُؤكد حفظها في قاعدة الجهاز؛ تحقق من جاهزية التخزين','warning');
   else showToast(changed?`تم حفظ قراءة ${en(changed)} إشعار`:"كل الإشعارات مقروءة بالفعل");
  });
  on("#notificationsSummary","click",e=>{const btn=e.target.closest("[data-notification-filter]");if(btn)setNotificationInboxFilter(btn.dataset.notificationFilter);});
  on("#notificationsList","click",async e=>{
  if(e.target.closest('[data-notification-load-more]')){loadMoreNotifications();return;}
  const target=e.target.closest("[data-smart-action]");let card=e.target.closest("[data-notification-id]");if(!card)return;
  const n=notificationItems().find(n=>n.id===card.dataset.notificationId);if(n){
   if(n.type==='admin.announcement')window.MyfntAdminAnnouncements?.markRead?.(n.target?.id).catch(console.warn);
   const wasUnread=!notificationIsRead(n);
   if(wasUnread&&target?.dataset.smartAction!=="snooze"){markNotificationRead(n);
    window.MyfntNotificationReceipts?.flush?.().then(ok=>{if(ok===false)console.warn('[Myfnt notifications] read not durably confirmed');}).catch(console.warn);
    const clickedId=card.dataset.notificationId;
    renderNotifications();renderNotificationBadge();
    // The read card moves into the read group immediately. Keep its action target.
    card=[...document.querySelectorAll('#notificationsList [data-notification-id]')].find(el=>el.dataset.notificationId===clickedId)||card;
   }
  }
  const smart=n?.target||null;
  const notificationScope=window.OzanScope?.read?.();
  // Payment previews can hydrate their own record; never wait for a booking before opening one.
  let booking=bookingRepository()?.get?.(card.dataset.bookingId);
  if(smart?.kind!=='payment'&&!booking&&card.dataset.bookingId&&window.MyfntQuery?.ensureBooking){try{booking=await window.MyfntQuery.ensureBooking(card.dataset.bookingId);}catch(error){console.warn('[notification booking hydrate]',error);}}
  renderNotificationBadge();
  if(!target&&smart?.kind==='payment'&&smart.id){if(await window.MyfntFinance?.openPaymentRecord?.(smart.id)){closeWindow('notificationsWindow',{skipHistory:true});}else{showToast('لم يُعثر على السند في بيانات الشركة الحالية؛ تحقق من حالة المزامنة','warning');}renderNotifications();return;}
  if(!target&&smart?.kind==='customer'&&smart.id){closeWindow('notificationsWindow',{skipHistory:true});window.MyfntFinance?.openCustomerRecord?.(smart.id);renderNotifications();return;}
  if(!target&&smart?.kind==='messages'){closeWindow('notificationsWindow',{skipHistory:true});openWindow('myfntMessagesWindow');document.dispatchEvent(new Event('myfnt:open-messages'));renderNotifications();return;}
  const action=target?.dataset.smartAction||"preview";
  if(action==="snooze"){const menu=card.querySelector('.notification-card__snooze');if(menu)menu.hidden=!menu.hidden;return;}
  if(action.startsWith("snooze-")){const mode=action==="snooze-hour"?"hour":action==="snooze-evening"?"evening":"tomorrow";if(n&&window.MyfntNotificationCenter?.snooze?.(n,mode)){renderNotifications();renderNotificationBadge();showToast(mode==="hour"?"تم تأجيل التنبيه ساعة":mode==="evening"?"تم تأجيل التنبيه إلى المساء":"تم تأجيل التنبيه إلى الغد");}return;}
  if(action==="payment"&&smart?.id){if(await window.MyfntFinance?.openPaymentRecord?.(smart.id)){closeWindow('notificationsWindow',{skipHistory:true});}else{showToast('لم يُعثر على السند في بيانات الشركة الحالية؛ تحقق من حالة المزامنة','warning');}renderNotifications();return;}
  if(action==="customer"&&smart?.id){closeWindow('notificationsWindow',{skipHistory:true});window.MyfntFinance?.openCustomerRecord?.(smart.id);renderNotifications();return;}
  if(action==="messages"){closeWindow('notificationsWindow',{skipHistory:true});openWindow('myfntMessagesWindow');document.dispatchEvent(new Event('myfnt:open-messages'));renderNotifications();return;}
  if(!booking){renderNotifications();return;}
  if(action==='receipt-remaining'){
    const current=window.OzanScope?.read?.();
    if(!notificationScope?.companyId||current?.companyId!==notificationScope.companyId||current?.userId!==notificationScope.userId||current?.sessionId!==notificationScope.sessionId)return;
    if(window.MyfntVisitorTrial?.isActive?.()||window.MyfntAccess?.requireWrite?.()||window.OzanPermissions?.denied('payments.write'))return;
    const live=bookingById(booking.id)||booking;
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    const today=`${parts.year}-${parts.month}-${parts.day}`,due=remainingFor(live);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(live.date||''))||live.date>=today||!['active','confirmed','completed'].includes(live.status)||!Number.isSafeInteger(due)||due<=0){showToast('لا يوجد متبقٍ صالح للقبض أو أن الحجز لم ينتهِ بعد','warning');return;}
    openReceipt({useActive:false});chooseReceiptBooking(live.id);
    if(String($('#receiptBookingId').value)!==String(live.id))return;
    $('#receiptTagChips [data-receipt-tag="دفعة"]')?.click();
    $('#receiptAmount').value=String(due);$('#receiptAmount').dispatchEvent(new Event('input',{bubbles:true}));
    $('#receiptNote').value='دفعة من المتبقي بعد موعد المناسبة';
    updateReceiptDirectionUI();return;
  }
  if(['phone','receipt','amount','package'].includes(action))await openBookingAttentionField(booking,action);
  else if(action==="sms"||action==="whatsapp"){
    if(!String(booking.phone||'').trim()){openBookingPhoneField(booking);return;}
    const message=window.OzanReminderMessage?.(booking,n?.stage||'past',n?.date||booking.date)||bookingShareText(booking);
    const digits=window.MyfntPhone?.digits?.(booking.phone)||String(booking.phone||'').replace(/\D/g,'');
    if(action==='whatsapp')window.open('https://api.whatsapp.com/send?phone='+encodeURIComponent(digits)+'&text='+encodeURIComponent(message),'_blank','noopener,noreferrer');
    else window.location.href='sms:'+digits+'?body='+encodeURIComponent(message);
    showToast('تم فتح تطبيق المراسلة؛ تحقق من الإرسال داخله');
  }
  else openPreview(booking);
 });
  on("#packageChips","click",e=>{const c=e.target.closest(".smart-chip");if(!c||c.classList.contains("is-active"))return;
    $$("#packageChips .smart-chip").forEach(x=>{const active=x===c;x.classList.toggle("is-active",active);x.setAttribute("aria-pressed",String(active));});
    $("#eventType").value=selectedBookingPackage()?.name||"";
    ozBookingAmountMode="auto";syncSelectedPackagePricing("package");
  });
  on("#statusChips","click",e=>{const c=e.target.closest(".booking-kind-chip[data-status]");if(!c)return;$$("#statusChips .booking-kind-chip[data-status]").forEach(x=>{const active=x===c;x.classList.toggle("is-active",active);x.setAttribute("aria-pressed",String(active));});$("#bookingStatus").value=c.dataset.status;syncTemporaryDurationVisibility();if(c.dataset.status==="pending"&&!Number($("#bookingTemporaryHours").value))setTemporaryDuration(48);});
  on("#temporaryDurationChips","click",e=>{const c=e.target.closest("[data-hours]");if(c)setTemporaryDuration(Number(c.dataset.hours));});
  on("#dateTimeToggle","click",()=>setBookingTimeVisible($("#bookingTimePanel").hidden));
  on("#bookingTimeFrom","change",updateBookingTimeSummary);on("#bookingTimeTo","change",updateBookingTimeSummary);
  const bookingDateChanged=()=>{syncDateDisplay($("#bookingDate"));updateDateMeta();syncSelectedPackagePricing("date");};
  on("#bookingDate","change",bookingDateChanged);
  on("#dateTodayBtn","click",()=>{$("#bookingDate").value=isoDate(new Date());bookingDateChanged();});
  // A date-selection preview is advisory: real availability is validated again on save.
  function ensureNearestDateDialog(){
    let sheet=document.getElementById('myfntNearestDatesWindow');
    if(sheet)return sheet;
    sheet=document.createElement('section');sheet.className='window mf-nearest-window';
    sheet.id='myfntNearestDatesWindow';sheet.setAttribute('aria-hidden','true');
    sheet.setAttribute('role','dialog');sheet.setAttribute('aria-labelledby','mfNearestTitle');
    sheet.innerHTML=`<header class="window__header"><button type="button" class="icon-btn" data-window-close aria-label="إغلاق"><i class="fa-solid fa-xmark"></i></button><div><span class="window__eyebrow">مقترحات متاحة</span><h2 id="mfNearestTitle">أقرب يوم متوفر</h2></div><span class="window__spacer" aria-hidden="true"></span></header><div class="window__body mf-nearest-body"><div class="mf-nearest-selected" id="mfNearestSelected"></div><div class="mf-nearest-month-nav"><button type="button" class="secondary-btn" data-nearest-month="-1" aria-label="الشهر السابق"><i class="fa-solid fa-chevron-right"></i> السابق</button><strong id="mfNearestMonth"></strong><button type="button" class="secondary-btn" data-nearest-month="1" aria-label="الشهر التالي">التالي <i class="fa-solid fa-chevron-left"></i></button></div><div id="mfNearestDates" class="mf-nearest-grid" role="group" aria-label="أيام مقترحة"></div><p class="mf-nearest-note"><i class="fa-solid fa-circle-info"></i> النتائج من الحجوزات المحلية؛ يخضع الموعد للتحقق مجددًا عند حفظ الحجز والمزامنة مع الخادم.</p></div>`;
    document.body.append(sheet);
    let shown=new Date();
    const today=()=>isoDate(new Date());
    function localAvailable(day){
      const packageId=selectedBookingPackage()?.id||'';
      const pkg=packageId?allPackagesRepo().find(p=>String(p.id)===String(packageId)):null;
      if(pkg?.allowDoubleBooking===true)return true;
      const bookingId=$('#bookingId')?.value||'';
      return !allBookingsRepo().some(b=>String(b.id)!==String(bookingId)&&b.date===day&&
        !['cancelled','archived','deleted'].includes(b.status)&&!b.deletedAt&&!b.trashedAt&&
        (!packageId||String(b.packageId)===String(packageId)));
    }
    function renderNearest(){
      const monthLabel=sheet.querySelector('#mfNearestMonth'),list=sheet.querySelector('#mfNearestDates');
      const selected=$('#bookingDate')?.value||today();
      const chosen=sheet.querySelector('#mfNearestSelected');
      chosen.textContent=`التاريخ الحالي: ${selected} — ${selectedBookingPackage()?.name||'اختر الباقة لتحديد التوافر بدقة'}`;
      monthLabel.textContent=new Intl.DateTimeFormat('ar-YE-u-nu-latn',{month:'long',year:'numeric'}).format(shown);
      list.replaceChildren();
      const count=new Date(shown.getFullYear(),shown.getMonth()+1,0).getDate();
      let found=0;
      for(let i=1;i<=count;i++){
        const day=new Date(shown.getFullYear(),shown.getMonth(),i);
        const date=isoDate(day);
        if(date<today()||!localAvailable(date))continue;
        const chip=document.createElement('button');chip.type='button';chip.className='mf-nearest-chip';
        chip.dataset.nearestDate=date;chip.textContent=new Intl.DateTimeFormat('ar-YE-u-nu-latn',{weekday:'long'}).format(day)+' '+i;
        chip.setAttribute('aria-label',`اختيار ${date}`);list.append(chip);found++;
      }
      if(!found){const note=document.createElement('p');note.className='mf-nearest-empty';note.textContent='لا توجد أيام مرشحة في هذا الشهر؛ انتقل إلى الشهر التالي.';list.append(note);}
    }
    sheet.addEventListener('click',e=>{
      const nav=e.target.closest('[data-nearest-month]');
      if(nav){const offset=Number(nav.dataset.nearestMonth);shown=new Date(shown.getFullYear(),shown.getMonth()+offset,1);renderNearest();return;}
      const chip=e.target.closest('[data-nearest-date]');
      if(chip){const input=$('#bookingDate');if(input){input.value=chip.dataset.nearestDate;input.dispatchEvent(new Event('change',{bubbles:true}));}closeWindow('myfntNearestDatesWindow');}
    });
    sheet.showFor=function(date){shown=new Date(date.getFullYear(),date.getMonth(),1);renderNearest();};
    return sheet;
  }
  on('#dateNextAvailableBtn','click',()=>{
    const input=$('#bookingDate'),valid=/^\d{4}-\d{2}-\d{2}$/.test(input?.value||'');
    const from=valid?new Date(input.value+'T12:00:00'):new Date();
    const sheet=ensureNearestDateDialog();sheet.showFor(from);openWindow('myfntNearestDatesWindow');
  });
  // RC38: رسائل التحقق والتوست تستخدم مسارًا واحدًا، ولا تتنافس نافذتان عائمتان على الشاشة.
  // دليل محلي تجريبي: لا يمثل قاعات حقيقية ولا يتطلب اتصالًا بالشبكة.
  const placeCities=['صنعاء','عدن','تعز','إب','الحديدة','ذمار','المكلا','سيئون','عمران','صعدة','مأرب','البيضاء','حجة','المحويت','عتق','يريم','زبيد','لحج','أبين','الضالع'];
  let placeTab='cities';
  function renderPlaceChoices(){
    const host=document.getElementById('mfPlaceResults');if(!host)return;
    const query=String(document.getElementById('mfPlaceSearch')?.value||'').trim();
    const rows=placeTab==='cities'?placeCities:Array.from({length:100},(_,i)=>`${i%2?'شاليه':'قاعة'} تجريبية ${i+1} — ${placeCities[i%placeCities.length]}`);
    host.replaceChildren();for(const label of rows.filter(x=>x.includes(query))){const button=document.createElement('button');button.type='button';button.className='mf-place-choice';button.textContent=label;button.dataset.placeValue=label;button.setAttribute('role','option');host.append(button);}
    if(!host.childElementCount)host.textContent='لا توجد نتائج مطابقة';
  }
  on('#mfAddressChoose','click',()=>{placeTab='cities';document.getElementById('mfPlaceSearch').value='';document.querySelectorAll('[data-place-tab]').forEach(b=>{b.classList.toggle('is-active',b.dataset.placeTab==='cities');b.setAttribute('aria-selected',String(b.dataset.placeTab==='cities'));});renderPlaceChoices();openWindow('mfAddressPickerWindow');});
  on('#mfPlaceSearch','input',renderPlaceChoices);
  on('#mfAddressCurrent','click',()=>{
    if(!navigator.geolocation){showToast('تحديد الموقع غير مدعوم في هذا المتصفح','warning');return;}
    navigator.geolocation.getCurrentPosition(pos=>{
      const {latitude,longitude}=pos.coords;
      document.getElementById('bookingAddress').value=`موقعي: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
      showToast('تم تحديد الإحداثيات؛ يمكنك إضافة وصف العنوان');
    },()=>showToast('تعذر تحديد الموقع. اسمح بالإذن أو أدخل العنوان يدويًا','warning'),{enableHighAccuracy:false,timeout:10000,maximumAge:60000});
  });
  document.addEventListener('click',e=>{
    const tab=e.target.closest('[data-place-tab]');if(tab){placeTab=tab.dataset.placeTab;document.querySelectorAll('[data-place-tab]').forEach(b=>{b.classList.toggle('is-active',b===tab);b.setAttribute('aria-selected',String(b===tab));});renderPlaceChoices();return;}
    const choice=e.target.closest('[data-place-value]');if(choice){document.getElementById('bookingAddress').value=choice.dataset.placeValue;closeWindow('mfAddressPickerWindow');}
  });
  on("#bookingAmount","click",()=>{if(isFixedBookingPrice())showFixedPriceDialog();});
  on("#bookingAmount","keydown",e=>{if(isFixedBookingPrice()&&(e.key==='Enter'||e.key===' ')){e.preventDefault();showFixedPriceDialog();}});
  on('#myfntFixedPriceDialog','click',e=>{
    const action=e.target.closest('[data-fixed-price-action]')?.dataset.fixedPriceAction;
    if(!action)return;
    closeFixedPriceDialog();
    if(action==='add'||action==='discount')quickAdjustBookingAmount(action);
  });
  on('#myfntFixedPriceDialog','keydown',e=>{if(e.key==='Escape'){e.stopPropagation();closeFixedPriceDialog();}});
    on("#bookingAmount","input",e=>{normalizeNumericInput(e.target);ozBookingAmountMode="manual";updateRemaining();});
  let paidRenderFrame=0;
  on("#bookingPaid","input",e=>{
    normalizeNumericInput(e.target);
    // Only one visual calculation per animation frame; never re-create or refocus the input.
    if(paidRenderFrame)cancelAnimationFrame(paidRenderFrame);
    paidRenderFrame=requestAnimationFrame(()=>{
      paidRenderFrame=0;
      updateRemaining();
    });
  });
  on("#customerPhone","input",e=>{normalizeNumericInput(e.target);if(!$('#bookingId').value)$('#bookingCustomerId').value='';});
  on('#customerName','input',()=>{if(!$('#bookingId').value)$('#bookingCustomerId').value='';});
  // Duplicate customers are handled on submit only; no inline match suggestions.
  on("#bookingSettingsBtn","click",()=>{prepareAdminWindow('bookingUiSettingsWindow');openWindow('bookingUiSettingsWindow');});
  on("#bookingForm","submit",submitBooking); on("#receiptForm","submit",submitReceipt);
  // Keep the receipt note natural-height, avoiding form jumps when the keyboard opens.
  const receiptNoteEl=document.getElementById('receiptNote');
  const sizeReceiptNote=()=>{if(!receiptNoteEl)return;receiptNoteEl.style.height='auto';receiptNoteEl.style.height=Math.min(126,Math.max(44,receiptNoteEl.scrollHeight))+'px';receiptNoteEl.style.overflowY=receiptNoteEl.scrollHeight>126?'auto':'hidden';};
  receiptNoteEl?.addEventListener('input',sizeReceiptNote,{passive:true});sizeReceiptNote();
  // iOS Safari and Android: the receipt remains tied to the visible viewport,
  // and only its own scrollable body scrolls around the active keyboard field.
  const receiptPane=document.getElementById('receiptWindow'),receiptScroll=receiptPane?.querySelector('.window__body');
  const receiptViewport=window.visualViewport;
  let receiptKeyboardRaf=0;
  const adjustReceiptViewport=()=>{if(receiptPane?.classList.contains('mf-layer-exit'))return;if(!receiptPane?.classList.contains('is-open')){receiptPane?.style.removeProperty('--mf-receipt-viewport');return;}
    const height=receiptViewport?.height||window.innerHeight;
    if(Number.isFinite(height)&&height>150)receiptPane.style.setProperty('--mf-receipt-viewport',Math.round(height)+'px');
    const active=document.activeElement;
    if(!active||!receiptPane.contains(active)||!active.matches('input,textarea,select'))return;
    cancelAnimationFrame(receiptKeyboardRaf);receiptKeyboardRaf=requestAnimationFrame(()=>{
      if(!receiptScroll||!receiptPane.classList.contains('is-open'))return;
      const field=active.getBoundingClientRect(),box=receiptScroll.getBoundingClientRect();
      const lower=Math.min(box.bottom,(receiptViewport?.height||innerHeight)+ (receiptViewport?.offsetTop||0))-12;
      if(field.bottom>lower)receiptScroll.scrollTop+=field.bottom-lower+12;
      else if(field.top<box.top+8)receiptScroll.scrollTop-=box.top+8-field.top;
    });
  };
  receiptPane?.addEventListener('focusin',()=>{adjustReceiptViewport();setTimeout(adjustReceiptViewport,250);},{passive:true});
  receiptPane?.addEventListener('focusout',()=>setTimeout(adjustReceiptViewport,180),{passive:true});
  receiptViewport?.addEventListener('resize',adjustReceiptViewport,{passive:true});
  receiptViewport?.addEventListener('scroll',adjustReceiptViewport,{passive:true});
  window.addEventListener('resize',adjustReceiptViewport,{passive:true});
  on("#receiptBookingSearch","input",e=>{$("#receiptBookingId").value="";$("#receiptSuccessNote").hidden=true;renderReceiptBookingSummary(null);updateReceiptDirectionUI();clearTimeout(window.__ozReceiptSearchTimer);const query=e.target.value;const host=$("#receiptBookingResults");if(host&&query.trim().length>0){host.hidden=false;host.innerHTML='<div class="mf-search-skeleton" aria-busy="true" aria-live="polite"><span></span><span></span><span></span></div>';$("#receiptBookingSearch").setAttribute("aria-expanded","true");}window.__ozReceiptSearchTimer=setTimeout(()=>searchReceiptBookings(query),110);});
  on("#receiptBookingSearch","focus",e=>searchReceiptBookings(e.target.value));
  on("#receiptBookingResults","click",e=>{const btn=e.target.closest("[data-receipt-booking]");if(btn)chooseReceiptBooking(btn.dataset.receiptBooking);});
  document.addEventListener('pointerdown',e=>{if(e.target.closest('#receiptBookingSearch,#receiptBookingResults'))return;const host=document.getElementById('receiptBookingResults'),input=document.getElementById('receiptBookingSearch');if(host&&!host.hidden){clearTimeout(window.__ozReceiptSearchTimer);host.hidden=true;input?.setAttribute('aria-expanded','false');}}, {passive:true});
  on('#receiptDirection','change',updateReceiptDirectionUI);
  on('#receiptAmount','input',()=>{const a=Number($('#receiptAmount').value);const b=activeReceiptBooking();$('#receiptAmountWords').textContent=Number.isSafeInteger(a)&&a>0?amountWords(a,b?.currency||state.settings?.preferences?.currency||'YER'):'أدخل المبلغ';});
  on('#receiptMethodChips','click',e=>{const chip=e.target.closest('[data-receipt-method]');if(!chip)return;const method=$('#receiptMethod');if(!method)return;method.value=chip.dataset.receiptMethod;method.dispatchEvent(new Event('change',{bubbles:true}));});
  on('#receiptMethod','change',()=>{const value=$('#receiptMethod')?.value;$$('#receiptMethodChips [data-receipt-method]').forEach(chip=>{const active=chip.dataset.receiptMethod===value;chip.classList.toggle('is-active',active);chip.setAttribute('aria-pressed',String(active));});});
  on('#receiptDirectionChips','click',e=>{const chip=e.target.closest('[data-receipt-direction]');if(!chip)return;$('#receiptDirection').value=chip.dataset.receiptDirection;$$('#receiptDirectionChips .mf-choice').forEach(c=>{const selected=c===chip;c.classList.toggle('is-active',selected);c.setAttribute('aria-pressed',String(selected));});updateReceiptDirectionUI();});
  on('#receiptTagChips','click',e=>{const chip=e.target.closest('[data-receipt-tag]');if(!chip)return;
    const tag=chip.dataset.receiptTag,note=$('#receiptNote'),oldTag=$('#receiptTag')?.value;
    $('#receiptTag').value=tag;
    $$('#receiptTagChips .mf-choice').forEach(c=>{const selected=c===chip;c.classList.toggle('is-active',selected);c.setAttribute('aria-pressed',String(selected));});
    if(note){const automatic=/^دفعة على الحجز(?:\s*—.*)?$/.test(note.value.trim());
      if(tag==='غرامة'){if(automatic||note.value==='تأمين ضمان مستقل عن مدفوع الحجز')note.value='';note.required=true;note.placeholder='اذكر سبب الغرامة (إلزامي، 6 أحرف على الأقل)';}
      else {note.required=false;note.placeholder=tag==='تأمين'?'بيان التأمين أو شروط إعادته':'ملاحظات الحركة (اختياري)';
        if(tag==='تأمين'&&automatic)note.value='تأمين ضمان مستقل عن مدفوع الحجز';
        else if(oldTag==='تأمين'&&note.value==='تأمين ضمان مستقل عن مدفوع الحجز')note.value='';}
    }
    updateReceiptDirectionUI();
  });
  on('#receiptDraftPreviewBtn','click',()=>window.MyfntReceiptImage?.openDraft());
  on('#receiptBookingSearch','keydown',e=>{if(e.key==='Escape'){clearTimeout(window.__ozReceiptSearchTimer);$('#receiptBookingResults').hidden=true;$('#receiptBookingSearch').setAttribute('aria-expanded','false');}if(e.key==='Enter'&&$('#receiptBookingResults')?.hidden===false){const first=$('#receiptBookingResults [data-receipt-booking]');if(first){e.preventDefault();chooseReceiptBooking(first.dataset.receiptBooking);}}});
  on("#remainingAddBtn","click",()=>quickAdjustBookingAmount("add"));
  on("#remainingDiscountBtn","click",()=>quickAdjustBookingAmount("discount"));
  on("#amountAdjustmentForm","submit",submitAdjustment);on("#adjustmentValue","input",updateAdjustmentPreview);
  on("#trashList","click",e=>{const restore=e.target.closest("[data-restore-booking]");if(restore){restoreBookingFromTrash(restore.dataset.restoreBooking);return;}const del=e.target.closest("[data-delete-booking]");if(del)permanentlyDeleteBooking(del.dataset.deleteBooking);});
  on("#previewContent","click",e=>{const btn=e.target.closest("[data-oz-tip]");if(!btn)return;const booking=bookingRepository()?.get?.(state.activeBookingId);if(!booking)return;const action=btn.dataset.ozTip;if(action==="receipt")openReceipt();else if(action==="phone")openBookingPhoneField(booking);else openBookingForm(booking);});
  on("#previewConfirmBtn","click",confirmActiveBooking);
  on("#previewRestoreBtn","click",async()=>{const id=String(state.activeBookingId||'');if(!id)return;
    await restoreBookingFromTrash(id);const current=bookingById(id);if(current?.status!=='cancelled')openPreview(current);
  });
  on("#previewTrashBtn","click",trashActiveBooking); on("#previewEditBtn","click",editActiveBooking); on("#previewReceiptBtn","click",openReceipt); on("#previewJpgBtn","click",openInvoice);on("#previewInvoiceBtn","click",openInvoice);
  // تفويض مركزي: يشمل النوافذ المنشأة ديناميكيًا مثل نافذة أقرب يوم متوفر.
  document.addEventListener('click',e=>{
    const button=e.target.closest('[data-window-close]');
    if(!button)return;
    const win=button.closest('.window');if(!win)return;
    e.preventDefault();e.stopPropagation();closeWindow(win.id);
  },true);
  document.addEventListener("keydown",e=>{if(e.key==="Escape")closeWindow();});
  $$('[data-open-admin]').forEach(b=>b.addEventListener("click",()=>{const id=b.dataset.openAdmin;if(id==='syncWindow')window.MyfntUnifiedDiagnostics?.open?.();else{prepareAdminWindow(id);openWindow(id);}}));
  on("#packagesList","click",async e=>{const b=e.target.closest("[data-delete-package]");if(!b)return;const id=b.dataset.deletePackage,p=packageRepository()?.get?.(id)||allPackagesRepo().find(x=>x.id===id);if(!p)return;if(p.builtIn){showToast("الباقات الافتراضية لا تقبل الحذف","warning");return;}if(allBookingsRepo().some(x=>x.packageId===id)){showToast("لا يمكن حذف باقة مرتبطة بحجوزات؛ أخفها بدلاً من ذلك","warning");return;}try{await window.MyfntOffline?.remove?.("booking_packages",id,{operation:"delete",reason:"حذف باقة إضافية"});}catch{return;}packageRepository()?.removeLocal?.(id);renderPackagesAdmin();});
  document.addEventListener('ozan:packages-updated',event=>{
    if(document.getElementById('seasonPricingWindow')?.classList.contains('is-open'))renderSeasonPricing();
    const chip=document.querySelector('#packageChips .is-active');
    if(document.getElementById('packageChips')){
      // لا نفرض أي خيار بعد تحديث قائمة الباقات. في الحجز القديم، حافظ على معرّف الباقة.
      const pkg=renderPackageChips(chip?.dataset.packageName||'',chip?.dataset.packageId||'');
      if(document.getElementById('bookingWindow')?.classList.contains('is-open')){
        syncSelectedPackagePricing('admin');
      }
    }
    // Hydration has already rendered bookings; package controls still refresh above.
    if(!event?.detail?.bookingsAlreadyRendered&&typeof renderBookings==='function')renderBookings();
  });
  on("#seasonPricingForm","submit",async e=>{
    e.preventDefault();const form=e.currentTarget,button=form?.querySelector('[type="submit"]');
    if(form?.dataset.mfSaving==='1')return;
    if(form)form.dataset.mfSaving='1';if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
    try{
      const inputs=[...$$('[data-season-price]')];
      for(const inp of inputs){
        const val=String(inp.value||'').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0));
        if(!/^[0-9]+$/.test(val)||!Number.isSafeInteger(Number(val))){
          inp.setCustomValidity('سعر الموسم أرقام صحيحة فقط');inp.reportValidity();inp.focus();return;
        }
        inp.value=val;inp.setCustomValidity('');
      }
      if(!await ozConfirm("تعديل سعر الموسم سيُعتمد للحجوزات الجديدة فقط، ولن يغيّر العقود السابقة. هل تؤكد؟",{title:"اعتماد تسعير الموسم",danger:true}))return;
      try{
        for(const inp of inputs){const pkg=packageRepository()?.get?.(inp.dataset.seasonPrice);
          if(pkg)await packageRepository()?.mutateDurable?.(pkg.id,item=>{item.seasonPrice=Number(inp.value);});}
        closeWindow('seasonPricingWindow',{skipHistory:true});showToast('تم حفظ تسعيرات الموسم');
      }catch(error){console.error('[season-pricing durable save]',error);showToast('تعذر تثبيت تسعيرات الموسم؛ راجع القيم','warning');}
    }finally{if(form)delete form.dataset.mfSaving;if(button){button.disabled=false;button.removeAttribute('aria-busy');}}
  });

  on("#resetBtn","click",async ()=>{if(!await ozConfirm("حذف بيانات الحجوزات والسندات من هذا الجهاز؟",{title:"تحذير حذف البيانات",danger:true,confirmLabel:"حذف البيانات"}))return;try{if(!window.MyfntLocal?.resetOperationalData)throw Error('بوابة الحذف الدائم غير جاهزة');await window.MyfntRepositories?.flush?.();await window.MyfntLocal.resetOperationalData();bookingRepository()?.replaceLocal?.([],{persist:false});paymentRepository()?.replaceLocal?.([],{persist:false});customerRepository()?.replaceLocal?.([],{persist:false});window.MyfntCustomers.save();state.syncAudit.pending=[];state.syncAudit.simulated=[];saveSyncAudit();saveBookings();saveReceipts();ozHistory={};safeStorage.remove(OZ_HISTORY_KEY);safeStorage.remove(OZ_REMINDER_SENT_KEY);closeAllWindows({immediate:true});renderAll();showToast("تمت إعادة الضبط وحذف البيانات الدائمة");}catch(err){console.error('[operational reset]',err);showToast('تعذر إكمال الحذف الدائم؛ لم يتم مسح الواجهة لحماية البيانات','warning');}});
  on("#successPreviewDownloadBtn","click",()=>{const b=bookingRepository()?.get?.(state.lastCreatedBookingId);if(b){state.activeBookingId=b.id;openInvoice();}});
  on("#successSmsBtn","click",()=>openSmsForBooking(bookingRepository()?.get?.(state.lastCreatedBookingId)));
  on("#successWhatsappBtn","click",()=>openWhatsappForBooking(bookingRepository()?.get?.(state.lastCreatedBookingId)));
  for(const id of ['#companySeasonStart','#companySeasonEnd'])on(id,'change',updateCompanySeasonHijri);
  on("#companyForm","submit",async e=>{
    e.preventDefault();if(window.MyfntPrimaryDevice&&!window.MyfntPrimaryDevice.isPrimary()){showToast("إعدادات الشركة متاحة للجهاز الرئيسي فقط","warning");return;}const name=$("#companyName").value.trim();if(!name){showToast("اسم الشركة مطلوب","warning");return;}
    const from=$('#companySeasonStart').value,to=$('#companySeasonEnd').value;
    if($('#companySeasonEnabled').checked&&(!from||!to)){ozWarn('حدد تاريخ بداية الموسم ونهايته لتفعيله.');return;}
    try{const repo=settingsRepository();if(!repo?.mutateDurable)throw Error('مخزن الشركة غير متاح');await repo.mutateDurable(settings=>{const c=settings.company;c.name=name;c.phone=normalizePhone($("#companyPhone1").value);c.phone2=normalizePhone($("#companyPhone2").value);c.description=$("#companyDescription").value.trim();c.addresses=$("#companyAddresses").value.trim()||"الجمهورية اليمنية صنعاء";c.terms=$("#companyTerms").value.trim();c.receiptNotes=$("#companyReceiptNotes").value.trim();settings.season={enabled:$('#companySeasonEnabled').checked,name:$('#companySeasonName').value.trim()||'موسم',start:from||settings.season?.start||'',end:to||settings.season?.end||''};const prefsBox=document.getElementById('ozPrefsForm');const pref=name=>prefsBox?.querySelector('[name="'+name+'"]')?.value||'';settings.preferences=settings.preferences||{};for(const [key,valid,fallback] of [['calendar',['gregorian','hijri'],'gregorian'],['language',['ar','en'],'ar'],['syncMode',['manual','automatic'],'manual'],['alertIntensity',['low','medium','high'],'medium'],['bookingDisplay',['dots','icon','name','price'],'dots'],['messageDispatch',['manual','automatic'],'manual']]){const value=pref(key);settings.preferences[key]=valid.includes(value)?value:fallback;}const hour=pref('backupHour');settings.preferences.backupHour=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hour)?hour:'03:00';},{companyIdentity:true});}catch(err){console.error('[company settings durable save]',err);showToast(String(err?.message||'').includes('تعارض ملكية الشركة')?'تعارض في مالك الشركة محليًا؛ لم تُعدّل البيانات. تحقق من الحساب الذي أنشأ الشركة.':'تعذر تثبيت إعدادات الشركة؛ تم التراجع','warning');return;}
    // Synchronize the demo session display only after the atomic IndexedDB commit.
    try{
      const scope=window.OzanScope?.read?.(),auth=window.OzanAuth?.data;
      const companyRow=auth?.companies?.find?.(item=>item.id===scope?.companyId);
      if(companyRow){companyRow.name=name;localStorage.setItem('ozan.auth.demo.v1',JSON.stringify(auth));}
    }catch(error){console.warn('[company display shadow]',error);}
    window.MyfntAlertScheduler?.reschedule?.();
    renderCalendar();renderAppIdentity();showToast('حُفظت إعدادات الشركة والموسم والنظام');closeWindow('companySettingsWindow');
  });
  // Native time picker only on a direct user gesture; Safari falls back to native focus.
  document.addEventListener('click',e=>{
    const input=e.target.closest?.('input[type="time"]');
    if(!input||input.disabled||input.readOnly)return;
    try{input.showPicker?.();}catch(_){/* browser handles ordinary focus */}
  });
  on("#bookingUiSettingsForm","submit",saveBookingUiSettings);
  // RC6: Keep the logo durable on the device and separately acknowledge the server upload.
  // Never call local-save a successful cloud upload. Pending state is tenant-scoped IndexedDB UI meta.
  let companyLogoCloudBusy=false,companyLogoUploadPromise=null;
  const logoStatus=document.getElementById('companyLogoUploadStatus'),logoProgress=document.getElementById('companyLogoUploadProgress'),logoMessage=document.getElementById('companyLogoUploadText');
  function updateLogoProgress(phase,percent=0){if(!logoStatus||!logoProgress||!logoMessage)return;logoStatus.hidden=false;logoProgress.value=Math.max(0,Math.min(100,Number(percent)||0));logoMessage.textContent=phase==='compress'?'جارٍ ضغط وتجهيز الشعار...':phase==='upload'?'جارٍ رفع الشعار إلى الخادم: '+logoProgress.value+'%':phase==='done'?'تم رفع الشعار وحفظه على الخادم':phase==='queued'?'حُفظ محليًا، وسيُرفع عند توفر الاتصال':phase==='invalid'?'رفض الخادم الصورة؛ اختر شعارًا آخر بالمواصفات المطلوبة':'تعذر رفع الشعار؛ ستُعاد المحاولة تلقائيًا';}

  async function uploadPendingCompanyLogoOnce(){
    if(companyLogoCloudBusy||!navigator.onLine)return {ok:false,reason:'offline-or-busy'};
    const scope=window.OzanScope?.read?.();
    if(!scope?.companyId||!scope?.userId||window.MyfntPrimaryDevice?.isPrimary?.()===false)return {ok:false,reason:'scope-or-primary'};
    const media=window.MyfntMedia;
    const sameScope=()=>{const current=window.OzanScope?.read?.();return current?.companyId===scope.companyId&&current?.userId===scope.userId&&current?.sessionId===scope.sessionId;};
    if(!media?.companyLogoRecord||!media?.updateCompanyLogoStatus)return {ok:false,reason:'storage-not-ready'};
    const pending=await media.companyLogoRecord(scope);
    if(!pending||pending.cloudStatus!=='pending')return {ok:true,reason:'nothing-pending'};
    if(Number(pending.nextAttemptAt||0)>Date.now())return {ok:false,reason:'rate-limit-backoff'};
    const blob=pending.blob;
    if(!(blob instanceof Blob))return {ok:false,reason:'local-logo-missing'};
    const token=await window.MyfntServerSession?.token?.();
    if(!token||!sameScope())return {ok:false,reason:'server-session-missing'};
    companyLogoCloudBusy=true;
    try{
      const body=new FormData();body.append('logo',blob,blob.type==='image/webp'?'company-logo.webp':blob.type==='image/png'?'company-logo.png':'company-logo.jpg');
      updateLogoProgress('upload',0);
      const response=await media.sendFormWithProgress('/api/v1/company/logo',token,body,pct=>{if(sameScope())updateLogoProgress('upload',pct);});
      if(!sameScope())return {ok:false,reason:'scope-changed'};
      const result=response.body||{};
      if(!response.ok||result.ok===false||!/^\/api\/v1\/branding\/[A-Za-z0-9]{48}$/.test(String(result.logo_url||''))){
        const permanent=[400,413,415,422].includes(response.status),sec=Number(response.retryAfter);
        const ms=response.status===429&&Number.isFinite(sec)&&sec>0?Math.min(sec*1000,3600000):120000;
        if(await media.updateCompanyLogoStatus(scope,pending.mediaId,{cloudStatus:permanent?'failed':'pending',nextAttemptAt:Date.now()+ms,lastHttpStatus:response.status}))updateLogoProgress(permanent?'invalid':'queued');
        return {ok:false,reason:'http-'+response.status};
      }
      // A late response for an older image never acknowledges a replacement image.
      if(!await media.updateCompanyLogoStatus(scope,pending.mediaId,{cloudStatus:'uploaded',serverUrl:String(result.logo_url),syncedAt:new Date().toISOString(),nextAttemptAt:0}))return {ok:false,reason:'newer-local-logo'};
      updateLogoProgress('done',100);return {ok:true,reason:'uploaded'};
    }catch(error){if(sameScope()){await media.updateCompanyLogoStatus(scope,pending.mediaId,{cloudStatus:'pending',nextAttemptAt:Date.now()+30000}).catch(()=>{});updateLogoProgress('error',0);}return {ok:false,reason:'network'};}
    finally{companyLogoCloudBusy=false;}
  }
  function uploadPendingCompanyLogo(){
    if(!companyLogoUploadPromise){
      const company=window.OzanScope?.read?.()?.companyId;
      const work=company&&navigator.locks?.request?navigator.locks.request('myfnt-company-logo:'+company,{ifAvailable:true},lock=>lock&&window.OzanScope?.read?.()?.companyId===company?uploadPendingCompanyLogoOnce():{ok:false,reason:'upload-busy'}):uploadPendingCompanyLogoOnce();
      companyLogoUploadPromise=Promise.resolve(work).finally(()=>{companyLogoUploadPromise=null;});
    }
    return companyLogoUploadPromise; // one request even when several lifecycle events fire
  }
  function retryPendingCompanyLogo(){uploadPendingCompanyLogo().catch(e=>console.warn('[company logo cloud] pending',String(e?.message||e)));}
  window.addEventListener('online',retryPendingCompanyLogo);
  document.addEventListener('ozan:auth-changed',retryPendingCompanyLogo);
  document.addEventListener('myfnt:media-ready',retryPendingCompanyLogo);
  // Run once after session bootstrap has had a chance to establish the authenticated scope.
  setTimeout(retryPendingCompanyLogo,3500);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')retryPendingCompanyLogo();});
  setInterval(retryPendingCompanyLogo,60000); // Retry only when nextAttemptAt has elapsed
  on("#companyLogo","change",async e=>{
    const file=e.target.files?.[0];if(!file)return;
    if(!/^image\/(png|jpeg|webp|avif)$/i.test(file.type||'')||file.size>10*1024*1024){showToast('اختر صورة PNG أو JPG أو WebP أو AVIF بحجم لا يتجاوز 10MB','warning');e.target.value='';return;}
    const scope=window.OzanScope?.read?.();
    if(!scope?.companyId||!scope?.userId||window.MyfntPrimaryDevice?.isPrimary?.()===false){e.target.value='';showToast('تعديل الشعار متاح للجهاز الرئيسي','warning');return;}
    try{
      updateLogoProgress('compress');
      const blob=await window.MyfntMedia?.compressImage?.(file,{maxEdge:480,quality:.80});
      if(!(blob instanceof Blob))throw Error('تعذر ضغط الشعار');
      const url=await window.MyfntMedia.saveCompanyLogo(blob,scope);
      if(!url)throw Error('تعذر حفظ الشعار في IndexedDB أو تغيرت الجلسة');
      if(state?.settings?.company)state.settings.company.logo='media:company-logo';
      const uploaded=await uploadPendingCompanyLogo();
      if(!uploaded.ok&&uploaded.reason!=='http-400'&&uploaded.reason!=='http-413'&&uploaded.reason!=='http-415'&&uploaded.reason!=='http-422')updateLogoProgress('queued');
      showToast(uploaded.ok&&uploaded.reason==='uploaded'?'حُفظ الشعار محليًا وعلى الخادم':/^http-(400|413|415|422)$/.test(uploaded.reason||'')?'حُفظ الشعار محليًا لكن الخادم رفضه؛ اختر صورة أخرى':'حُفظ الشعار محليًا، وسيعاد رفعه عند الاتصال بالخادم',uploaded.ok?'success':'warning');
    }catch(err){console.warn('[company-logo]',err);updateLogoProgress('error');showToast('تعذر معالجة الشعار','warning');}
    finally{e.target.value='';}
  });
  // UI feedback only. Never infer a successful sync from an empty queue alone.
  function syncFeedback({online,connection={},outcome={},before=null,after=null}){
    const n=Number.isInteger(after?.total)&&after.total>=0?after.total:null;
    const counts=after?.byStatus||{},scopeChanged=outcome.reason==='scope-changed'||outcome.code==='SYNC_WORKSPACE_CHANGED'||outcome.code==='SESSION_CHANGED';
    const suffix=n===null?' · تعذر قراءة حالة الطابور.':n>0?` · ${n} عملية غير مكتملة الاعتماد.`:' · لا توجد عمليات محلية معلقة.';
    const reply=(message,type='warning',withCount=true)=>({message:message+(withCount?suffix:''),type});
    if(scopeChanged)return reply('تغيرت جلسة العمل؛ أعد المحاولة.','warning',false);
    if(!online||outcome.reason==='offline')return reply('لا يوجد اتصال بالإنترنت.');
    const r=outcome.result||{},catalog=r.catalog||outcome.catalog||{},pull=r.pull||outcome.pull||{},push=r.push||{};
    const code=String(outcome.code||catalog.code||catalog.blocked||'').toUpperCase(),reason=outcome.reason||'';
    const status=Number(outcome.httpStatus||0),backoff=['network-backoff','connectivity-backoff'].includes(reason);
    if(reason==='session-unverified'||['LOGIN_REQUIRED','UNAUTHENTICATED'].includes(code)||status===401)return reply('تعذر التحقق من الجلسة مع الخادم.');
    if(reason==='sync-disabled'||code==='TRANSPORT_DISABLED'||r.disabled||pull.disabled||push.disabled)return reply('المزامنة غير متاحة حاليًا؛ تحقق من إعدادات الحساب.');
    if(status===429||code==='RATE_LIMITED'||(backoff&&connection.state==='rate-limited'))return reply('الخادم يحد من الطلبات؛ ستُراعى مهلة إعادة المحاولة.');
    if(status===403)return reply('الخادم لم يسمح بإجراء المزامنة؛ راجع الصلاحيات.');
    if(status>=500||(backoff&&connection.state==='server-unavailable'))return reply('خادم المزامنة غير متاح مؤقتًا.');
    if(code==='REQUEST_TIMEOUT'||code==='REQUEST_ABORTED'||code==='ETIMEDOUT'||status===408)return reply('انتهت مهلة استجابة الخادم؛ لم يكتمل التحقق.');
    if(code==='NETWORK_ERROR'||code==='FAILED_TO_FETCH')return reply('تعذر الوصول إلى الخادم رغم توفر اتصال بالشبكة.');
    if(backoff)return reply(connection.state==='unverified'?'لم يتم التحقق من الوصول إلى الخادم؛ إعادة المحاولة مؤجلة.':'إعادة المحاولة مؤجلة حسب مهلة المزامنة.');
    if(reason==='bootstrap-incomplete'||reason==='bootstrap-error')return reply('لم يكتمل تجهيز بيانات الحساب المحلية.');
    if(!outcome.ok&&connection.state==='writes-disabled')return reply('الخادم لا يسمح بالكتابة حاليًا.');
    if(catalog.pending||catalog.blocked)return reply('لم تكتمل مزامنة المنتجات والإضافات وتفاصيل الحجوزات.');
    const conflicts=Number(counts.conflict||0)+Number(counts.review_held||0);
    if(conflicts>0||Number(pull.conflictCount||0)>0)return reply('توجد تعارضات أو عمليات تحتاج مراجعة في مركز صحة النظام.');
    if(Number(counts.failed||0)>0)return reply('توجد عمليات لم يعتمدها الخادم بعد؛ راجع أسباب الفشل في مركز صحة النظام.');
    if(pull.hasMore||catalog.hasMore)return reply('استلام تحديثات الخادم لم يكتمل بعد.','info');
    if(n>0)return reply('لم يكتمل اعتماد جميع العمليات المحلية بعد.','warning');
    if(!outcome.ok)return reply(connection.state==='weak'?'الاتصال بالخادم بطيء؛ لم يكتمل التحقق.':'لم تكتمل دورة المزامنة؛ راجع مركز صحة النظام.');
    if(n===null)return reply('انتهت دورة المزامنة، لكن تعذر التحقق من الطابور.');
    if(connection.state==='writes-disabled')return reply('اكتملت دورة القراءة؛ الكتابة على الخادم متوقفة.');
    const received=Number(pull.pulled||0)+Number(catalog.pulled||0);
    if(received>0)return reply(`تم استلام ${received} تغيير من الخادم؛ لا توجد عمليات محلية معلقة.`,'success',false);
    if(before?.total>0||Number(push.processed||0)>0||Number(catalog.pushed||0)>0)return reply('انتهت دورة المزامنة؛ لا توجد عمليات محلية معلقة.','success',false);
    if(before?.total===0)return reply('لا توجد عمليات محلية للإرسال أو تحديثات جديدة في هذه الدورة.','success',false);
    return reply('اكتملت دورة المزامنة؛ لا توجد عمليات محلية معلقة.','success',false);
  }
  on("#manualSyncBtn","click",async e=>{
    const btn=e?.currentTarget||document.getElementById('manualSyncBtn');if(!btn||btn.disabled)return;
    btn.disabled=true;btn.setAttribute('aria-busy','true');const label=btn.querySelector('span');const original=label?.textContent||'';
    const getScope=()=>{const x=window.OzanScope?.read?.();return x?.companyId&&x?.userId&&x?.sessionId?JSON.stringify([x.companyId,x.userId,x.sessionId]):null;};
    const scope=getScope(),same=()=>scope!==null&&scope===getScope();
    const count=async()=>{try{return same()?await window.MyfntLocal?.queueStateCounts?.()||null:null;}catch{return null;}};
    if(label)label.textContent='جارٍ التحقق والإرسال...';
    try{
      const before=await count();let outcome={reason:'session-unverified'};
      if(same()&&navigator.onLine!==false&&window.MyfntAutoSync?.resume){try{outcome=await window.MyfntAutoSync.resume()||{};}catch(err){outcome={code:err?.code||(err?.name==='AbortError'?'REQUEST_TIMEOUT':err?.name==='TypeError'?'NETWORK_ERROR':''),httpStatus:Number(err?.status||0)};}}
      else if(navigator.onLine===false)outcome={reason:'offline'};
      const after=await count();if(scope!==null&&!same())outcome={reason:'scope-changed'};
      const feedback=syncFeedback({online:navigator.onLine!==false,connection:window.MyfntConnectivity?.status?.()||{},outcome,before,after:same()?after:null});
      window.showToast?.(feedback.message,feedback.type==='info'?'warning':feedback.type);
    }finally{if(label)label.textContent=original;btn.disabled=false;btn.removeAttribute('aria-busy');window.MyfntOffline?.display?.().catch?.(()=>{});if(typeof renderSyncWindow==='function')renderSyncWindow();}
  });
  on("#invoicePrintBtn","click",printInvoicePreview);
  on("#invoiceJpgBtn","click",exportInvoiceJpg);
  on("#installAction","click",triggerInstall);
  on("#sidebarInstallBtn","click",()=>{closeWindow("menuWindow",{skipHistory:true});queueMicrotask(triggerInstall);});
  on("#installGuideClose","click",hideInstallGuide);
  on("#installGuideDone","click",hideInstallGuide);
  on("#installGuide","click",e=>{if(e.target.id==="installGuide")hideInstallGuide();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#installGuide")?.hidden)hideInstallGuide();});
  on("#installClose","click",()=>{safeStorage.set("ozan.install.dismissUntil",String(Date.now()+24*3600000));$("#installBanner").hidden=true;});
  window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();safeStorage.remove("ozan.install.confirmed");installPromptEvent=e;refreshInstallSurfaces();});
  window.addEventListener("appinstalled",()=>{installPromptEvent=null;safeStorage.set("ozan.install.confirmed","1");refreshInstallSurfaces();});
  window.matchMedia?.("(display-mode: standalone)")?.addEventListener?.("change",refreshInstallSurfaces);
  refreshInstallSurfaces();
  clearInterval(myfntInstallVisibilityTimer);
  const installReady=()=>refreshInstallSurfaces();
  if(window.MyfntUiState?.scheduleWhenClear){window.MyfntUiState.scheduleWhenClear({key:'install-banner',delayMs:MYFNT_INSTALL_DELAY_MS,excludeIds:['installBanner'],callback:installReady,pollMs:500});}
  else myfntInstallVisibilityTimer=window.setTimeout(installReady,MYFNT_INSTALL_DELAY_MS);
  initSelectAllInputs();
  window.addEventListener("online",renderConnectionStatus); window.addEventListener("offline",renderConnectionStatus);
}


// التثبيت والتهيئة النهائية للتطبيق
function browserInstallInfo(){
  const ua=navigator.userAgent||"";
  const ios=/iPhone|iPad|iPod/i.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
  const mac=/Macintosh/i.test(ua)&&!ios;
  const safari=/Safari/i.test(ua)&&!/CriOS|Chrome|Chromium|FxiOS|Firefox|EdgiOS|Edg\//i.test(ua);
  const chrome=/Chrome|CriOS/i.test(ua)&&!/Edg|OPR|SamsungBrowser/i.test(ua);
  const samsung=/SamsungBrowser/i.test(ua);
  const firefox=/Firefox|FxiOS/i.test(ua);
  const standalone=window.matchMedia?.("(display-mode: standalone)")?.matches||navigator.standalone===true;
  if(standalone)return {installed:true}; // display mode is authoritative; no storage I/O during drawer open
  if(ios&&safari)return {name:"Safari على iPhone/iPad",instructions:"من Safari أضف مايفنت إلى الشاشة الرئيسية، وفعّل «فتح كتطبيق ويب» إذا كان الخيار متاحًا.",steps:["افتح mayf.fun مباشرة في Safari، وليس داخل تطبيق آخر، واضغط المشاركة (مربع وسهم للأعلى).","اختر «إضافة إلى الشاشة الرئيسية». إذا لم يظهر الخيار، انزل لأسفل القائمة، واضغط «تعديل الإجراءات»، ثم أضفه.","فعّل «فتح كتطبيق ويب» (Open as Web App) إن ظهر، ثم اضغط «إضافة».","افتح مايفنت من أيقونة الشاشة الرئيسية. إن ظهر داخل Safari، راجع خيار «فتح كتطبيق ويب» في شاشة الإضافة إن كان متوفرًا."]};
  if(ios)return {name:"متصفح iPhone/iPad",instructions:"للتثبيت الموثوق افتح الصفحة في Safari ثم شاركها إلى الشاشة الرئيسية.",steps:["انسخ رابط الصفحة وافتحه في Safari.","اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».","اضغط «إضافة» وافتح التطبيق من الشاشة الرئيسية."]};
  if(mac&&safari)return {name:"Safari على macOS",instructions:"من قائمة ملف اختر «إضافة إلى Dock» إذا كان مدعومًا.",steps:["افتح الموقع عبر Safari على macOS Sonoma أو أحدث.","اختر «ملف» ثم «إضافة إلى Dock»، إن كان الخيار متاحًا.","أكّد الاسم واضغط «إضافة»."]};
  if(samsung)return {name:"Samsung Internet",instructions:"من قائمة المتصفح اختر «إضافة صفحة إلى» ثم الشاشة الرئيسية.",steps:["افتح قائمة Samsung Internet.","اختر «إضافة صفحة إلى» ثم «الشاشة الرئيسية» أو «تثبيت التطبيق» إذا ظهر.","أكّد الإضافة."]};
  if(chrome)return {name:"Google Chrome",instructions:"من قائمة ⋮ اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».",steps:["افتح قائمة ⋮ في Chrome.","اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية» إن كان الخيار متاحًا.","أكّد التثبيت؛ يجب أن يكون الموقع على HTTPS."]};
  if(firefox)return {name:"Firefox",instructions:"تحقق من قائمة المتصفح؛ يتفاوت دعم تثبيت التطبيقات حسب النظام.",steps:["افتح قائمة المتصفح.","ابحث عن «إضافة إلى الشاشة الرئيسية» إذا كانت متاحة.","إن لم تجد الخيار، افتح الرابط في Safari على iPhone أو Chrome على Android."]};
  return {name:"المتصفح الحالي",instructions:"من قائمة المتصفح اختر تثبيت التطبيق أو إضافته للشاشة الرئيسية إذا توفر الخيار.",steps:["افتح قائمة المتصفح.","ابحث عن «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».","إن لم يظهر، جرّب Chrome على Android أو Safari على أجهزة Apple."]};
}
function refreshSidebarInstallButton(){
  const btn=$("#sidebarInstallBtn");if(!btn)return;
  const installed=Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches||navigator.standalone===true);
  if(btn.hidden!==installed)btn.hidden=installed;
  const hidden=String(installed);if(btn.getAttribute('aria-hidden')!==hidden)btn.setAttribute('aria-hidden',hidden);
  if(!installed){
    const label=btn.querySelector('.sidebar-install-label');
    const sub=btn.querySelector('.sidebar-install-sub');
    const labelText=installPromptEvent?'تثبيت مايفنت الآن':'تثبيت مايفنت',subText=installPromptEvent?'جاهز للتثبيت على جهازك':'وصول أسرع من الشاشة الرئيسية';
    if(label&&label.textContent!==labelText)label.textContent=labelText;
    if(sub&&sub.textContent!==subText)sub.textContent=subText;
  }
}
function refreshInstallSurfaces(){refreshSidebarInstallButton();refreshInstallBanner();}
function refreshInstallBanner(){
  const bar=$("#installBanner");if(!bar)return;
  const info=browserInstallInfo();
  const tooEarly=Date.now()<MYFNT_INSTALL_ELIGIBLE_AT;
  const blocked=window.MyfntUiState?.blockingSurfaceOpen?.(['installBanner'])??Boolean(document.querySelector('.window.is-open'));
  if(info.installed||tooEarly||blocked||Date.now()<Number(safeStorage.get("ozan.install.dismissUntil")||0)){bar.hidden=true;return;}
  $("#installTitle").textContent=`ثبّت ${settingsRepository()?.get?.("company.name")||"مايفنت"}`;
  $("#installInstructions").textContent=info.instructions;
  $("#installAction").textContent=installPromptEvent?"تثبيت الآن":"طريقة التثبيت";
  bar.hidden=false;
}
function showInstallGuide(){
  const info=browserInstallInfo();
  if(info.installed){refreshInstallSurfaces();return;}
  $("#installGuideTitle").textContent=`تثبيت ${settingsRepository()?.get?.("company.name")||"مايفنت"}`;
  $("#installGuideIntro").textContent=`${info.name}: ${info.instructions}`;
  const list=$("#installGuideSteps");list.replaceChildren();
  (info.steps||[]).forEach(step=>{const li=document.createElement("li");li.textContent=step;list.append(li);});
  const diag=$("#installDiagnostics");
  if(diag){const secure=window.isSecureContext,manifest=Boolean(document.querySelector('link[rel="manifest"]'));
   const worker="serviceWorker" in navigator;
   diag.textContent=`فحص التثبيت: HTTPS ${secure?"✓":"✕"} · رابط ملف التعريف ${manifest?"✓":"✕"} · عامل الخدمة ${worker?"✓":"✕"}\nجاري التحقق من ملف التعريف الفعلي...`;
   fetch(document.querySelector('link[rel="manifest"]')?.href||"manifest.json",{cache:"no-store"}).then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const m=await r.json();if(!m.icons?.length||!m.name)throw Error("بيانات التثبيت ناقصة");return m;}).then(()=>{if(!diag.isConnected)return;diag.textContent=`فحص التثبيت: HTTPS ${secure?"✓":"✕"} · ملف التعريف ✓ · عامل الخدمة ${worker?"✓":"✕"}\n${installPromptEvent?"يمكن عرض نافذة تثبيت Chrome الآن.":"افتح قائمة ⋮ في Chrome وابحث عن تثبيت التطبيق إذا لم تظهر المطالبة."}`;}).catch(err=>{if(diag.isConnected)diag.textContent=`ملف التثبيت غير متاح: ${err.message}. تأكد من رفع manifest.json في مجلد التطبيق.`;});
  }
  $("#installGuideFoot").textContent=location.protocol==="https:"||location.hostname==="localhost"?"لا يستطيع الموقع إجبار iOS على التثبيت أو تغيير «فتح كتطبيق ويب». احتفظ ببياناتك المحلية ولا تمسحها عند إعادة التثبيت.":"يلزم اتصال HTTPS لتثبيت التطبيق على الأجهزة الأخرى.";
  $("#installGuide").hidden=false;
  $("#installGuideClose")?.focus();
}
function hideInstallGuide(){$("#installGuide").hidden=true;$("#installAction")?.focus();}
let myfntInstallPromptBusy=false;
async function triggerInstall(){
  if(browserInstallInfo().installed){window.showToast?.('مايفنت يعمل كتطبيق مثبت بالفعل. تحديث الإصدار عملية منفصلة.','success');return;}
  if(myfntInstallPromptBusy)return;
  myfntInstallPromptBusy=true;
  try{
  if(installPromptEvent){
    const event=installPromptEvent;installPromptEvent=null;
    try{await event.prompt();const choice=await event.userChoice;if(choice?.outcome!=="accepted")showInstallGuide();else window.showToast?.("تم قبول طلب التثبيت. افتح التطبيق من أيقونته بعد إضافته.","success");}
    catch(e){console.warn("[PWA:prompt]",e);showInstallGuide();}
    refreshInstallSurfaces();return;
  }
  showInstallGuide();
  }finally{myfntInstallPromptBusy=false;}
}

// تحسينات الوصول: تسمية الأزرار الديناميكية ومزامنة حالة زر الأصوات.
function updateSoundButton(){
  const btn=$("#soundToggle"),enabled=window.OzanSounds?.enabled();if(!btn)return;
  btn.setAttribute("aria-pressed",String(Boolean(enabled)));
  btn.setAttribute("aria-label",enabled?"كتم أصوات التطبيق":"تفعيل أصوات التطبيق");
  btn.title=enabled?"كتم الأصوات":"تفعيل الأصوات";
  // زر الصوت الآن داخل القائمة الجانبية؛ حافظ على الأيقونة والوصف وسهم التنقل.
  btn.querySelector("i:first-child")?.setAttribute("class",`fa-solid ${enabled?"fa-volume-high":"fa-volume-xmark"}`);
  const label=btn.querySelector(".sound-toggle-label");
  if(label)label.textContent=enabled?"كتم الأصوات":"تفعيل الأصوات";
}
function enhanceAccessibleControls(root=document){
  // MutationObserver may deliver a node that has already been removed. Do not
  // assume parentElement exists, and include the root itself in the scan.
  if(!root || typeof root.querySelectorAll !== "function")return;
  const setAttribute=(el,key,value)=>{if(el.getAttribute(key)!==value)el.setAttribute(key,value);};
  const selector='button:not([aria-label]),.window,[data-window-close]';
  const elements=[...root.querySelectorAll(selector)];
  if(root.nodeType===1&&root.matches(selector))elements.unshift(root);
  // Label dialogs first, then buttons, then close controls. One subtree query, same semantics.
  elements.filter(el=>el.matches("button:not([aria-label])")).forEach(btn=>{
    const label=btn.textContent?.replace(/\s+/g," ").trim()||btn.getAttribute("title")||"";
    const purpose=btn.hasAttribute("data-delete-package")?"حذف الباقة":
      btn.hasAttribute("data-delete-special")?"حذف اليوم المميز":
      btn.hasAttribute("data-delete-booking")?"حذف الحجز نهائياً":
      btn.hasAttribute("data-restore-booking")?"استعادة الحجز":label;
    if(purpose)btn.setAttribute("aria-label",purpose);
  });
  elements.filter(el=>el.classList.contains('window')).forEach(win=>{
    setAttribute(win,"role","dialog");
    // UI navigation owns aria-modal on already-open dialogs.
    if(!win.hasAttribute("aria-modal"))win.setAttribute("aria-modal",String(win.classList.contains("is-open")));
    if(!win.getAttribute("aria-label"))win.setAttribute("aria-label",win.querySelector("h2")?.textContent?.trim()||"نافذة التطبيق");
    // Close controls are handled once by the pass below, including nested dialogs.
  });
  // Also label close buttons injected individually inside an existing dialog.
  elements.filter(el=>el.hasAttribute('data-window-close')).forEach(btn=>{
    const win=btn.closest(".window");
    if(win)setAttribute(btn,"aria-label",`إغلاق ${win.getAttribute("aria-label")||win.querySelector("h2")?.textContent?.trim()||"نافذة التطبيق"}`);
  });
}
// RC160: a parent added in the same frame covers all added descendants.
function enhanceAccessibleRoots(added){
  // MyfntDomLifecycle already supplies minimal connected roots. Do not repeat ancestry walks or a preflight subtree query.
  for(const node of added)if(node.isConnected)enhanceAccessibleControls(node);
}
// افتح كل زيارة على بداية الرئيسية حتى عندما يعيد المتصفح وضع التمرير السابق.
if('scrollRestoration' in history)history.scrollRestoration='manual';
function resetHomeScroll(){
  if(state.windowStack.length)return;
  window.scrollTo({top:0,left:0,behavior:'instant'});
  document.scrollingElement?.scrollTo({top:0,left:0,behavior:'instant'});
  const list=document.getElementById('bookingList');if(list)list.scrollTop=0;
}
window.addEventListener('pageshow',()=>{state.timelinePositioned=true;requestAnimationFrame(resetHomeScroll);});
const myfntStartupMetrics={};
window.MyfntStartupPerformance=Object.freeze({snapshot:()=>({...myfntStartupMetrics})});
function init(){
  const bootStarted=performance.now();
  myfntStartupMetrics.startedAt=Date.now();
  runtimeIntegrityCheck();
  // Recover a half-written initial deposit BEFORE any load-time migration/snapshot.
  const financePreflight=safeRun("finance-recover",()=>window.MyfntFinance?.recoverBeforeLoad?.());
  const financeBlocked=!financePreflight||Boolean(financePreflight.blocked);
  safeRun("load-state",()=>loadState({readOnly:financeBlocked}));
  // Clean-build Step 21B: remove obsolete full-domain localStorage copies.
  safeRun('remove-obsolete-domain-storage',()=>{
    [STORAGE_KEY,RECEIPTS_KEY,'ozan.customers.directory.v1','ozan.finance.audit.v1','ozan.finance.journal.v1','ozan.finance.customers.v1','ozan.hydration.journal.v1'].forEach(key=>safeStorage.remove(key));
  });
  if(!financeBlocked)safeRun('customer-migration',()=>{const bookingsBefore=bookingRepository()?.snapshot?.()||[],receiptsBefore=paymentRepository()?.snapshot?.()||[];try{const result=window.MyfntCustomers.migrate(allBookingsRepo(),paymentRepository()?.all?.()||[]);if(result.changed)window.MyfntFinance.commitCustomerMigration();if(result.duplicates.length)console.warn('[Myfnt legacy customers] pre-existing duplicate records for manual review:',result.duplicates.length);}catch(error){bookingRepository()?.replaceLocal?.(bookingsBefore,{persist:false});paymentRepository()?.replaceLocal?.(receiptsBefore,{persist:false});window.MyfntCustomers.invalidate();throw error;}});
  safeRun("finance-init",()=>window.MyfntFinance?.init?.());
  if(!financeBlocked)safeRun("sequential-reference-migration",()=>{
    const result=window.MyfntSequences?.audit?.();if(!result?.changed)return;
    saveBookings();window.MyfntCustomers?.save?.();saveReceipts();
    try{window.MyfntOffline?.reconcile?.({reason:'repair',enqueue:false});}catch(e){console.warn('[sequence reconcile]',e);}
  });
  if(!financeBlocked)safeRun("offline-init",()=>window.MyfntOffline?.init?.());
  else safeRun("finance-recovery-warning",()=>ozWarn('تعذر استرجاع معاملة مالية غير مكتملة. أوقفنا تعديل الحجوزات والسندات والترحيل الآلي. لا تحذف بيانات المتصفح؛ وفّر مساحة التخزين ثم أعد فتح التطبيق.'));
  safeRun("alerts-init",()=>window.MyfntAlertScheduler?.init?.());
  safeRun("access-init",()=>window.MyfntAccess?.init?.());
  initOzanNavigation();
  loadEnhancements();
  $$('input[type="date"], input[type="number"]').forEach(el=>el.lang="en");
  enhanceDateInputs(document);
  ["#companyPhone1","#companyPhone2"].forEach(id=>$(id)?.addEventListener("input",e=>normalizeNumericInput(e.target)));
  applyBookingUiSettings();
  initCalendarCore();
  // لا تضع التمرير تلقائيا على حجز اليوم عند بداية التشغيل.
  state.timelinePositioned=true;
  safeRun("render-shell",()=>{renderAppIdentity();renderConnectionStatus();renderFilterState();if(!window.MyfntStartupGate?.active?.())renderBookings();renderNotificationBadge();});
  safeRun("bind-events",bindEvents);
  myfntStartupMetrics.shellAndBindingsMs=Math.round((performance.now()-bootStarted)*10)/10;
  safeRun("advanced-init",()=>window.OzanAdvanced?.init?.());
  updateSoundButton();enhanceAccessibleControls();
  // RC170: shared minimal DOM roots; no second frame queue holding detached nodes.
  window.MyfntDomLifecycle.subscribe('accessibility',enhanceAccessibleRoots);
  // RC33: one startup coordinator. Never hydrate an empty/guest scope while
  // the verified IndexedDB credential is still being restored by Laravel auth.
  // Startup auth/scope events are folded into this single first hydration.
  let bootPending=true,hydrationFlight=null;
  const scopeKey=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.userId?`${s.userId}:${s.companyId}`:'';};
  const hydrateCurrentWorkspace=reason=>{
    const key=scopeKey();
    if(!key)return Promise.resolve({skipped:true,reason:'no-verified-workspace'});
    if(hydrationFlight){
      if(hydrationFlight.key===key)return hydrationFlight.promise;
      // Tenant changed while loading: do not start a second overlapping hydration.
      return hydrationFlight.promise.catch(()=>null).then(()=>hydrateCurrentWorkspace(reason));
    }
    const started=performance.now();
    const promise=Promise.resolve().then(()=>{
      if(!window.MyfntHydration?.hydrate)throw Error('MYFNT_HYDRATION_MISSING');
      return window.MyfntHydration.hydrate({reason});
    }).finally(()=>{
      myfntStartupMetrics.hydrationMs=Math.round((performance.now()-started)*10)/10;
      if(hydrationFlight?.promise===promise)hydrationFlight=null;
    });
    hydrationFlight={key,promise};
    return promise;
  };
  document.addEventListener('myfnt:startup-ready',event=>{
    myfntStartupMetrics.firstUsableMs=Math.round((performance.now()-bootStarted)*10)/10;
    myfntStartupMetrics.firstUsableKind=event.detail?.kind||'unknown';
  },{once:true});
  (async()=>{
    const authStarted=performance.now();
    window.MyfntStartupGate?.phase?.('auth-restore');
    const boot=await window.MyfntAuthBoot?.ready;
    myfntStartupMetrics.authRestoreMs=Math.round((performance.now()-authStarted)*10)/10;
    if(!scopeKey()){
      bootPending=false;
      // The auth module owns the rejection decision; this only reveals its UI.
      if(boot?.ok===false)window.MyfntStartupGate?.authPending?.();
      return {skipped:true,reason:'authentication-not-ready'};
    }
    const dbStarted=performance.now(),initialScope=scopeKey();
    let result;
    try{
      window.MyfntStartupGate?.phase?.('open-local-db');
      await window.MyfntLocal?.open?.();
      myfntStartupMetrics.localDbReadyMs=Math.round((performance.now()-dbStarted)*10)/10;
      result=await hydrateCurrentWorkspace('startup-indexeddb');
    }catch(error){
      if(!['InvalidStateError','TransactionInactiveError','AbortError'].includes(error?.name)||scopeKey()!==initialScope)throw error;
      window.MyfntStartupGate?.capture?.(error);
      window.MyfntStartupGate?.phase?.('reopen-local-db');
      await window.MyfntLocal.reopenForStartup();
      if(scopeKey()!==initialScope)throw Error('WORKSPACE_CHANGED_DURING_STARTUP_RETRY');
      result=await hydrateCurrentWorkspace('startup-retry-indexeddb');
    }
    bootPending=false;
    if(result?.changed===false&&window.MyfntStartupGate?.active?.())
      window.MyfntStartupGate.failed('تعذر تحميل بيانات مساحة الشركة. لم يتم حذف أي سجلات.');
    return result;
  })().catch(error=>{
    bootPending=false;
    window.MyfntStartupGate?.failed?.('تعذر فتح التخزين المحلي أو تجهيز بيانات النشاط. لم يتم حذف أي بيانات.',error);
    console.error('[startup IndexedDB]',error);
    window.showToast?.('تعذر تجهيز بيانات الحساب المحفوظة. لا تمسح بيانات المتصفح.','warning');
  });
  const onWorkspaceEvent=reason=>{
    if(bootPending)return; // initial auth events belong to the boot coordinator
    // Distinct post-boot auth/scope events coalesce in the same microtask.
    if(!scopeKey())return;
    queueMicrotask(()=>hydrateCurrentWorkspace(reason).catch(error=>{
      window.MyfntStartupGate?.failed?.('تعذر تحديث بيانات الحساب. لم تُحذف أي بيانات.',error);
      console.error('[auth hydration]',error);
    }));
  };
  document.addEventListener('ozan:auth-changed',()=>onWorkspaceEvent('auth-changed'));
  document.addEventListener('ozan:scope-changed',()=>onWorkspaceEvent('scope-changed'));
  safeRun("service-worker",registerServiceWorker);
  safeRun("install-banner",refreshInstallBanner);
  safeRun("core-self-test",runCoreSelfTest);
  requestAnimationFrame(()=>requestAnimationFrame(resetHomeScroll));
}
document.addEventListener("DOMContentLoaded",init);

// OZAN 2.1.0: تحديد النص كله عند لمس الحقول المعبأة، مع لوحة مفاتيح رقمية للأرقام.
// date/time/file/password/hidden/readonly ليست حقول تحرير نصي ولا نعبث بها.
function initSelectAllInputs(){
  const allowed=new Set(["text","tel","email","search","url","number","textarea"]);
  const valid=el=>el&&el.matches?.("input,textarea")&&!el.disabled&&!el.readOnly&&allowed.has(el.tagName==="TEXTAREA"?"textarea":el.type);
  const restore=el=>{
    if(el?.dataset?.ozOriginalType==="number"){
      delete el.dataset.ozOriginalType;
      el.type="number";
    }
  };
  document.addEventListener("focusin",event=>{
    const el=event.target;if(!valid(el))return;
    if(el.type==="number"&&el.value.trim()&&!el.dataset.myfntNumberKind){
      // HTML input[type=number] لا يدعم select()/setSelectionRange في متصفحات عديدة.
      el.dataset.ozOriginalType="number";
      if(!el.hasAttribute("inputmode"))el.inputMode=el.step&&el.step!=="1"?"decimal":"numeric";
      el.type="text";
    }
    if(el.value)try{el.select();}catch{}
  });
  // عند اللمسة الثانية، أزل التحديد الكامل للسماح بوضع المؤشر داخل القيمة.
  document.addEventListener("pointerdown",event=>{
    const el=event.target;if(!valid(el)||document.activeElement!==el||!el.value)return;
    const full=el.selectionStart===0&&el.selectionEnd===el.value.length;
    if(full){
      el.dataset.ozSecondPointer="1";
      el.addEventListener("pointerup",()=>{
        if(el.dataset.ozSecondPointer==="1"){
          delete el.dataset.ozSecondPointer;
          requestAnimationFrame(()=>{
            if(document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length)
              try{el.setSelectionRange(el.value.length,el.value.length);}catch{}
          });
        }
      },{once:true});
    }
  },true);
  // التحديد عند الدخول الأول فقط، والنقرة التالية تسمح بوضع المؤشر والتعديل الطبيعي.
  // focusin سبق أن حدّد النص؛ إعادة select عند click كانت تمنع المستخدم من تحرير جزء منه.

  document.addEventListener("focusout",event=>restore(event.target));
  document.addEventListener("keydown",event=>{if(event.key==="Enter")restore(event.target);},true);
}
