/* MYFNT 2.17.59: Verified Smart Safe PWA Update.
 * No IndexedDB writes/deletes. Updates are prepared by the Service Worker and
 * activate only when the current tab is idle. Offline queue is never cleared.
 * There is no forced reload while a dialog/form or a sync is in progress.
 */
(()=>{'use strict';
 if(!('serviceWorker' in navigator)||!/^https?:$/.test(location.protocol))return;
 const SW=navigator.serviceWorker;
 let reg=null, waiting=null, hasController=!!SW.controller, refreshing=false, checkPending=null;
 const observedRegistrations=new WeakSet(), observedWorkers=new WeakSet(), announcedWorkers=new WeakSet();
 let activationCheck=false;
 let lastInteraction=Date.now(), activated=false, autoTimer=null, activationTimer=null, activationAccepted=false;
 let initiatedThisTab=false, dismissedWorker=null;
 const scheduleRetry=()=>{if(autoTimer!==null)return;autoTimer=setTimeout(()=>{autoTimer=null;presentReady();requestActivation(false);},QUIET_MS+2000);};
 const QUIET_MS=20000, POLL_MS=30*60*1000;
 const note=(kind,detail={})=>{
  try{document.dispatchEvent(new CustomEvent('myfnt:pwa-'+kind,{detail}));}catch(_){}
 };
 const diag=(msg,extra)=>window.MyfntUnifiedDiagnostics?.record?.('pwa-update',msg,extra||{});
 const setDirty=event=>{
   if(event.isTrusted)lastInteraction=Date.now();
 };
 document.addEventListener('input',setDirty,true);
 document.addEventListener('change',setDirty,true);
 document.addEventListener('pointerdown',e=>{if(e.isTrusted)lastInteraction=Date.now();},true);
 document.addEventListener('keydown',e=>{if(e.isTrusted)lastInteraction=Date.now();},true);
 let banner=null;
 const ensureBanner=()=>{
  if(banner)return banner;
  const style=document.createElement('style');
  style.textContent=`#myfntSafeUpdate{position:fixed;bottom:max(14px,env(safe-area-inset-bottom));left:12px;right:12px;z-index:2147483000;direction:rtl;background:#20232c;color:#fff;border:1px solid #525663;border-radius:18px;box-shadow:0 16px 48px #0006;padding:14px;display:none;align-items:center;gap:10px;flex-wrap:wrap;font:inherit}#myfntSafeUpdate button{cursor:pointer;border:0;border-radius:9px;padding:11px 16px;min-height:44px;font:inherit;font-weight:700;background:#fff;color:#222;transition:opacity .15s,transform .15s}#myfntSafeUpdate button:disabled{opacity:.55;cursor:wait}#myfntSafeUpdate button:active{transform:scale(.98)}#myfntSafeUpdate .mf-dismiss{background:#383b45;color:#fff}#myfntSafeUpdate [data-message]{flex:1;min-width:170px;font-size:13px;line-height:1.6}`;
  document.head.append(style);
  banner=document.createElement('section');banner.id='myfntSafeUpdate';banner.setAttribute('role','status');
  const msg=document.createElement('span');msg.dataset.message='';msg.textContent='تم تنزيل تحديث مايفنت. يمكن تطبيقه عند الانتهاء من العمل الحالي.';
  const apply=document.createElement('button');apply.type='button';apply.innerHTML='<span aria-hidden="true">↻</span> تحديث الآن';apply.setAttribute('aria-label','تثبيت تحديث مايفنت بعد حفظ العمل');
  apply.addEventListener('click',()=>requestActivation(true));
  const later=document.createElement('button');later.type='button';later.textContent='لاحقًا';later.className='mf-dismiss';later.addEventListener('click',()=>{dismissedWorker=waiting;banner.style.display='none';note('deferred',{reason:'user'});});
  banner.append(msg,apply,later);(document.body||document.documentElement).append(banner);
  return banner;
 };
 const show=(message)=>{const element=ensureBanner();element.querySelector('[data-message]').textContent=message||'يتوفر تحديث جديد لمايفنت، وسيتم تثبيته عند نقطة آمنة.';element.style.display='flex';};
 // Reuse the central surface gate, including the application's .is-open windows.
 const presentReady=()=>{
   if(!waiting||waiting.state!=='installed'||activated||refreshing||dismissedWorker===waiting)return;
   if(!window.OzanScope?.read?.()||document.visibilityState!=='visible'||openDialog()||activeEditing())return;
   show('تم تنزيل تحديث مايفنت. يمكنك تحديث التطبيق الآن بعد حفظ عملك.');
 };
 // Only an actively editing modal prevents update; closed historic input never does.
 const openDialog=()=>window.MyfntUiState?.isClear?.()===false||[...document.querySelectorAll('dialog[open], [aria-modal="true"], .modal.show, .modal.active, .dialog.open, .window.active')].some(el=>{
  if(el.id==='myfntSafeUpdate'||el.closest('#myfntSafeUpdate')||el.hidden||el.closest('[hidden]'))return false;
  const cs=getComputedStyle(el),rect=el.getBoundingClientRect();
  return cs.display!=='none'&&cs.visibility!=='hidden'&&rect.width>0&&rect.height>0&&el.getAttribute('aria-hidden')!=='true';
 });
 const activeEditing=()=>{
  const e=document.activeElement;
  if(!e||!e.matches?.('input,textarea,select,[contenteditable="true"]'))return false;
  if(e.disabled||e.readOnly)return false;
  const r=e.getBoundingClientRect(),c=getComputedStyle(e);
  return r.width>0&&r.height>0&&c.visibility!=='hidden';
 };
 const syncBusy=()=>{
  try{return window.MyfntAutoSync?.status?.()?.busy===true;}catch(_){return true;}
 };
 const safe=async(manual)=>{
  if(!navigator.onLine || !window.OzanScope?.read?.() || document.visibilityState!=='visible' || openDialog() || syncBusy())return false;
  // Unknown outstanding local writes are not assumed safe if the local layer is absent.
  if(!window.MyfntLocal?.queue)return false;
  try{
    // The pending queue is retained through a compatible UI-only update.
    // But an in-flight write must finish before any document reload.
    const q=await window.MyfntLocal.queue({includeTerminal:false});
    if(!Array.isArray(q)||q.some(x=>x?.status==='sending'))return false;
  }catch(_){return false;}
  if(!manual && Date.now()-lastInteraction<QUIET_MS)return false;
  if(activeEditing())return false;
  return true;
 };
 const requestActivation=async(manual=false)=>{
  if(manual && !waiting && !activated && !refreshing){await check({manual:true});}
  if(!waiting || activated || activationCheck || refreshing){if(manual&&!activated&&!refreshing)window.showToast?.('لا يوجد تحديث جاهز للتثبيت بعد','warning');return;}
  const target=waiting;
  activationCheck=true;
  try{
  if(waiting.state !== 'installed'){
    show('التحديث لم يكتمل تنزيله بعد؛ سيظهر زر التثبيت بعد تجهيز الملفات.');
    return;
  }
  if(!await safe(manual)){
   if(!manual){presentReady();scheduleRetry();return;}
   show(openDialog()?'يوجد نموذج مفتوح. احفظه أو أغلقه ثم اضغط «تحديث الآن» مجددًا.':syncBusy()?'جارٍ حفظ أو مزامنة البيانات؛ حاول مجددًا بعد انتهاء العملية.':'يمكن تثبيت التحديث بعد الخروج من حقل الإدخال أو الاتصال بالإنترنت.');
   note('deferred',{reason:'editing-or-sync'});return;
  }
  // The waiting worker may have changed during the asynchronous queue check.
  if(waiting!==target || target.state!=='installed' || reg?.waiting!==target)return;
  // A currently open second tab is guarded against inside the waiting worker.
  activated=true;
  initiatedThisTab=true;
  activationAccepted=false;
  diag('طلب تفعيل إصدار جاهز',{manual});
  if(manual && dismissedWorker!==target)show('جارٍ تطبيق التحديث… سيُعاد فتح الصفحة بعد تأكيد Service Worker.');
  const applyButton=ensureBanner().querySelector('button:not(.mf-dismiss)');
  if(applyButton)applyButton.disabled=true;
  try{sessionStorage.setItem('myfnt.update.pending.v1',JSON.stringify({from:String(document.querySelector('meta[name="ozan-app-version"]')?.content||''),at:Date.now()}));}catch(_){}
  try{target.postMessage({type:'MYFNT_ACTIVATE_READY'});}
  catch(error){
    activated=false;
    initiatedThisTab=false;
    if(applyButton)applyButton.disabled=false;
    show('تعذر طلب التفعيل؛ أعد محاولة التحديث بعد التحقق من اتصالك.');
    diag('فشل إرسال طلب تفعيل Service Worker',{error:String(error?.message||error).slice(0,100)});
    return;
  }
  // No invented success: retry becomes available when the worker never takes control.
  clearTimeout(activationTimer);
  activationTimer=setTimeout(()=>{
    if(refreshing)return;
    activated=false;
    initiatedThisTab=false;
    if(applyButton)applyButton.disabled=false;
    if(manual)show(activationAccepted?'تم قبول التحديث لكن المتصفح لم يبدّل العامل بعد؛ حاول مجددًا.':'لم يؤكد المتصفح التحديث؛ يمكنك إعادة المحاولة دون فقد البيانات.');
    diag('انتهت مهلة تفعيل Service Worker',{accepted:activationAccepted});if(!manual&&waiting)scheduleRetry();
  },20000);
  }finally{activationCheck=false;}
 };
 const found=worker=>{
  if(!worker)return;
  const ready=()=>{
   if(worker.state==='redundant'||worker.state==='activated'){
    if(waiting===worker){waiting=null;clearTimeout(autoTimer);autoTimer=null;if(!activated&&!refreshing&&banner)banner.style.display='none';}
    return;
   }
   if(worker.state!=='installed'||reg?.waiting!==worker)return;
   waiting=worker;
   if(activated||refreshing||announcedWorkers.has(worker))return;
   announcedWorkers.add(worker);
   note('ready');diag('تم تنزيل الإصدار وجاهز للتفعيل');
   presentReady();scheduleRetry();
  };
  if(!observedWorkers.has(worker)){observedWorkers.add(worker);worker.addEventListener('statechange',ready);}
  ready();
 };
 const observeRegistration=current=>{
  if(reg!==current){reg=current;waiting=null;clearTimeout(autoTimer);autoTimer=null;}
  if(!current)return;
  if(!observedRegistrations.has(current)){
   observedRegistrations.add(current);
   current.addEventListener('updatefound',()=>{if(reg===current)found(current.installing);});
  }
  if(current.installing)found(current.installing);
  if(current.waiting)found(current.waiting);
 };
 const check=({manual=false}={})=>{
  if(manual){dismissedWorker=null;presentReady();}
  if(!navigator.onLine)return Promise.resolve({status:"offline"});
  if(checkPending)return checkPending;
  checkPending=(async()=>{
   try{
    let current=await SW.getRegistration('./');
    if(current?.scope!==new URL('./',location.href).href)current=null;
    // لا نستعمل كائن تسجيل قديمًا ولا نحذف التسجيل أو الكاش أو بيانات المستخدم.
    if(!current&&typeof registerServiceWorker==='function')current=await registerServiceWorker();
    observeRegistration(current||null);
    if(!current){diag('لا يوجد تسجيل Service Worker نشط');return {status:'unavailable'};}
    // Do not start a second download while a worker is being prepared or activated.
    if(current.installing||current.waiting||activated||refreshing){presentReady();return {status:current.waiting?'ready':'pending'};}
    await current.update();
    if(current.waiting&&reg===current)found(current.waiting);
    presentReady();
    return {status:current.waiting?"ready":current.installing||activated||refreshing?"pending":"checked"};
   }catch(error){diag('تعذر فحص التحديث',{error:String(error?.message||error).slice(0,240),name:String(error?.name||'')});return {status:'error'};}
  })().finally(()=>{checkPending=null;});
  return checkPending;
 };
 SW.addEventListener('message',event=>{
  if(event.data?.type==='MYFNT_UPDATE_ACTIVATION_ACCEPTED'){
   activationAccepted=true;
   diag('أكد Service Worker قبول التفعيل');
  }
  if(event.data?.type==='MYFNT_UPDATE_DEFERRED'){
   activated=false;
   initiatedThisTab=false;
   clearTimeout(activationTimer);
   const applyButton=ensureBanner().querySelector('button:not(.mf-dismiss)');
   if(applyButton)applyButton.disabled=false;
   show(event.data.reason==='invalid-client'?'تعذر التحقق من نافذة التطبيق التي طلبت التحديث؛ أعد فتح الصفحة وحاول مجددًا.':'تعذر تفعيل التحديث؛ تحقق من حالة المتصفح ثم أعد المحاولة.');
   note('deferred',{reason:event.data.reason||'activation-failed'});
  }
 });
 SW.addEventListener('controllerchange',()=>{
  hasController=!!SW.controller;
  if(hasController&&banner)banner.style.display='none';
  if(!hasController){diag('فقدت الصفحة متحكم Service Worker؛ لن تتم إعادة التحميل');return;}
  // A worker update affects every tab. Only the tab which explicitly requested
  // activation may reload; never interrupt a booking or payment in another tab.
  if(!initiatedThisTab || !activated){
   diag('تغير Service Worker دون إعادة تحميل هذه النافذة', {initiatedThisTab:false});
   note('controller-changed',{reload:false});
   return;
  }
  if(refreshing)return;
  clearTimeout(activationTimer);
  // A form may open between the click and activation: check again at takeover.
  Promise.resolve(safe(true)).then(ok=>{
   if(!ok){
    activated=false;initiatedThisTab=false;
    diag('تأجيل إعادة التحميل لحماية عمل مفتوح');
    show('تم تفعيل التحديث، لكن يوجد عمل جارٍ. احفظ عملك ثم أعد فتح مايفنت لتطبيق الواجهة الجديدة.');
    const button=ensureBanner().querySelector('button:not(.mf-dismiss)');if(button)button.disabled=true;
    note('deferred',{reason:'work-in-progress-after-activation'});
    return;
   }
   if(refreshing)return;
   refreshing=true;
   note('activated');
   location.reload();
  }).catch(error=>diag('تعذر التحقق من أمان إعادة التحميل',{error:String(error?.message||error)}));
 });
 // Warm the original Google stylesheet after normal rendering and after takeover.
 // A font failure must never delay login, IndexedDB or the update lifecycle.
 let fontWarmTimer=null,lastFontWarm=0;
 const warmFonts=()=>{
  clearTimeout(fontWarmTimer);
  if(!navigator.onLine||!SW.controller||document.visibilityState!=='visible'||Date.now()-lastFontWarm<60000)return;
  fontWarmTimer=setTimeout(()=>{
   if(!navigator.onLine||!SW.controller||document.visibilityState!=='visible')return;
   try{SW.controller.postMessage({type:'MYFNT_WARM_ALMARAI'});lastFontWarm=Date.now();}catch(_){}
  },3500);
 };
 SW.addEventListener('controllerchange',()=>{lastFontWarm=0;warmFonts();});
 window.addEventListener('online',warmFonts);
 document.addEventListener('visibilitychange',warmFonts);
 const init=async()=>{
  try{
   const current=await SW.getRegistration('./');
   observeRegistration(current?.scope===new URL('./',location.href).href?current:null);
   // Defer network I/O until initial app rendering settles.
   setTimeout(check,8000);
   warmFonts();
   setInterval(check,POLL_MS);
   window.addEventListener('online',()=>setTimeout(check,1500));
   document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){
     check();if(waiting)setTimeout(()=>requestActivation(false),QUIET_MS+2000);
   }});
   window.addEventListener('pageshow',()=>setTimeout(check,1300));
   const storagePersistence=()=>{try{if(navigator.storage?.persisted&&navigator.storage?.persist)navigator.storage.persisted().then(v=>v||navigator.storage.persist()).catch(()=>{});}catch{}};
   document.addEventListener('myfnt:startup-ready',storagePersistence,{once:true});if(window.OzanScope?.read?.())storagePersistence();
   document.addEventListener('myfnt:auto-sync-complete',()=>{if(waiting){presentReady();scheduleRetry();}});
   document.addEventListener('myfnt:startup-ready',()=>{if(waiting){presentReady();scheduleRetry();}});
   window.MyfntPwaUpdate=Object.freeze({check,requestActivation,status:()=>({waiting:!!waiting,dialogOpen:openDialog(),activated,refreshing,version:String(document.querySelector('meta[name="ozan-app-version"]')?.content||'unknown')})});
  }catch(error){diag('فشل تهيئة اكتشاف تحديث PWA',{error:String(error?.message||error).slice(0,120)});}
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
