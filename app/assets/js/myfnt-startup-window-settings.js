/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إعداد النافذة التي تُفتح تلقائيًا مع تشغيل التطبيق.
 * الدوال الأساسية الموجودة: `read`، `mount`، `startup`، `retry`، `tryOpen`.
 * نقطة التكامل: `__myfntStartupWindowDone`.
 * آلية العمل والأداء: لا تفتح نوافذ متداخلة أو تعيد المحاولة بلا حد.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt RC32: per-device startup surface; no mutation of company settings. */
(()=>{'use strict';
 const KEY='myfnt.ui.startup-window.v1';
 const valid=new Set(['none','month','insights']);
 function read(){try{const v=localStorage.getItem(KEY)||'none';return valid.has(v)?v:'none';}catch(_){return 'none';}}
 function mount(){
  const form=document.getElementById('bookingUiSettingsForm');if(!form||document.getElementById('myfntStartupWindowSetting'))return;
  const wrap=document.createElement('div');wrap.className='settings-card mf-startup-window-card';
  wrap.innerHTML='<label for="myfntStartupWindowSetting" class="field"><span class="field__label"><i class="fa-solid fa-window-maximize" aria-hidden="true"></i> النافذة التلقائية عند الفتح</span><select id="myfntStartupWindowSetting"><option value="none">بدون</option><option value="month">الانتقال إلى شهر</option><option value="insights">التحليل المتقدم</option></select><small class="field__hint">تفتح النافذة المختارة مرة واحدة عند تشغيل التطبيق، بعد جاهزية الواجهة.</small></label>';
  form.insertBefore(wrap,form.firstElementChild);const select=wrap.querySelector('select');select.value=read();select.addEventListener('change',()=>{try{localStorage.setItem(KEY,select.value);}catch(_){}});
 }
 // RC36: لا تفتح نافذة المراجعة بالعرض وحده؛ مسارها الرسمي يقرأ IndexedDB ويرسم المحتوى.
 // جاهزية الشركة تُتحقق بعد اكتمال MyfntHydration. لا نضع علامة «تم» عند فشل الفتح.
 function startup(){
  if(window.__myfntStartupWindowDone)return;
  const choice=read();
  if(choice==='none'){window.__myfntStartupWindowDone=true;return;}
  const id=choice==='month'?'monthPickerWindow':'myfntInsightsWindow';
  let tries=0;
  const currentCompany=()=>String(window.OzanScope?.read?.()?.companyId||'');
  function retry(delay=350){if(tries>=100||window.__myfntStartupWindowDone)return;window.MyfntUiState?.scheduleWhenClear?.({key:'startup-window',delayMs:delay,callback:tryOpen});}
  function tryOpen(){
   if(window.__myfntStartupWindowDone)return;
   ++tries;
   const company=currentCompany();
   if(!company)return; // auth/hydration events will schedule again
   if(!document.getElementById(id)||typeof openWindow!=='function')return retry();
   // القراءة قبل اكتمال تهيئة مساحة الشركة قد تُظهر إحصاءات صفرية كاذبة.
   if(choice==='insights'&&(window.MyfntStartupGate?.active?.()||!window.MyfntSmartInsights?.open))return retry();
   if(document.hidden||document.querySelector('.window.is-open')||window.MyfntUiState?.blockingSurfaceOpen?.())return retry();
   if(choice==='month'){
    if(typeof renderMonthPicker==='function')renderMonthPicker();
    openWindow(id);
    if(document.getElementById(id)?.classList.contains('is-open'))window.__myfntStartupWindowDone=true;
    else retry();
    return;
   }
   // MyfntSmartInsights.open يفتح النافذة ثم يستدعي load لقراءة الحجوزات والدفعات.
   try{
    if(window.MyfntSmartInsights.open(false))window.__myfntStartupWindowDone=true;
    else retry();
   }catch(error){console.warn('[RC36 startup insights]',error);retry();}
  }
  // عند وصول بيانات IndexedDB نعيد المحاولة فورًا، ولا نعتمد على زمن ثابت فقط.
  document.addEventListener('myfnt:hydrated',event=>{
   if(!window.__myfntStartupWindowDone){tries=0;retry(100);}
  });
  document.addEventListener('ozan:auth-changed',()=>{if(!window.__myfntStartupWindowDone){tries=0;retry(400);}});
  retry(900);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{mount();startup();},{once:true});else {mount();startup();}
})();