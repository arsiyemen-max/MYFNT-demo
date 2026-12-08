/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إعدادات التنبيهات وأذونات المتصفح.
 * الدوال الأساسية الموجودة: `read`، `status`، `save`، `permission`، `test`.
 * نقطة التكامل: `MyfntAlarmSettings`.
 * آلية العمل والأداء: لا تطلب الإذن أو تعيد الجدولة بلا إجراء مناسب.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* MYFNT Fix64 alarm preferences and permission status; no fake background scheduling. */
'use strict';
(()=>{
 const key='myfnt.alarms.preferences.v1',el=id=>document.getElementById(id);
 const defaults={level:'medium',lead:30,snooze:5};
 function read(){try{return {...defaults,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{return {...defaults}}}
 function status(message=''){
  const n=el('mfAlarmState');if(!n)return;
  const support=('Notification' in window)&&window.isSecureContext;
  const permission=support?Notification.permission:'غير مدعوم';
  const native=window.MyfntNative?.androidCapabilities?.()||{};
  n.textContent=`إذن المتصفح: ${permission} | جسر التطبيق الأصلي: ${native.native?'متصل':'غير متصل'} | جدولة المنبه: ${native.alarm?'متاحة (تحتاج أذونات)':'غير متاحة'}. ${message}`;
 }
 function save(){const data={level:el('mfAlarmLevel').value,lead:Number(el('mfAlarmLead').value),snooze:Number(el('mfAlarmSnooze').value)};localStorage.setItem(key,JSON.stringify(data));status('حُفظت التفضيلات على هذا الجهاز؛ لا تعني جدولة منبّه في الخلفية.');}
 async function permission(){const native=window.MyfntNativeBridge;if(typeof native?.requestNotificationPermission==='function'){try{const result=await native.requestNotificationPermission();return status(result.granted?'إذن إشعارات Android مسموح.':'لم يُسمح بإشعارات Android؛ يمكن تفعيله يدويًا من إعدادات التطبيق.')}catch(e){return status('تعذر طلب إذن Android: '+String(e.message||e))}}if(!window.isSecureContext||!('Notification'in window))return status('يتطلب إذن المتصفح HTTPS ودعم الإشعارات.');try{const result=await Notification.requestPermission();status(result==='denied'?'الإذن مرفوض. فعّله يدويًا من إعدادات الموقع في المتصفح.':result==='granted'?'تم منح إذن إشعارات المتصفح.':'لم يتم منح الإذن.')}catch(e){status('تعذر عرض نافذة الإذن؛ افتح إعدادات المتصفح.')}}
 let alarmTestRunning=false;
 async function test(){
  if(alarmTestRunning)return;
  if(!('Notification'in window)||Notification.permission!=='granted')return status('اسمح بالإشعارات أولًا.');
  alarmTestRunning=true;const testButton=el('mfAlarmTest');if(testButton)testButton.disabled=true;
  try{const reg=await navigator.serviceWorker?.ready;if(reg?.showNotification)await reg.showNotification('مايفنت — اختبار تنبيه',{body:'اختبار محلي للإشعارات، ليس منبهًا مجدولًا أو إشعار Firebase.',icon:'./assets/images/icon-192.png',tag:'myfnt-alarm-test'});else new Notification('مايفنت — اختبار تنبيه',{body:'اختبار أثناء فتح التطبيق'});status('تم طلب عرض الإشعار؛ ظهور الصوت والنافذة يتبع إعدادات النظام.');}
  catch(e){status('تعذر عرض الإشعار: '+String(e.message||e))}
  finally{alarmTestRunning=false;if(testButton)testButton.disabled=false;}
 }
 async function androidSettings(){
  const bridge=window.MyfntNativeBridge;
  if(typeof bridge?.openNotificationSettings==='function'){try{await bridge.openNotificationSettings();return status('فتحت إعدادات Android؛ راجع الإذن ثم عُد إلى التطبيق.')}catch(e){return status('تعذر فتح الإعدادات: '+String(e.message||e))}}
  status('PWA: افتح إعدادات الهاتف ← التطبيقات ← Chrome أو Myfnt ← الإشعارات؛ ومن فئات الإشعارات اختر الصوت والاهتزاز. الإذن الدقيق وملء الشاشة يحتاجان تطبيق Android أصليًا مؤهلًا.');
 }
 document.addEventListener('DOMContentLoaded',()=>{
  const level=el('mfAlarmLevel');if(!level)return;const x=read();level.value=['low','medium','high'].includes(x.level)?x.level:'medium';
  el('mfAlarmLead').value=String([0,5,15,30,60,1440].includes(x.lead)?x.lead:30);
  el('mfAlarmSnooze').value=String([5,10,15,30].includes(x.snooze)?x.snooze:5);
  [level,el('mfAlarmLead'),el('mfAlarmSnooze')].forEach(node=>node.addEventListener('change',save));
  el('mfAlarmPermission').addEventListener('click',permission);el('mfAlarmTest').addEventListener('click',test);el('mfAlarmAndroidSettings').addEventListener('click',androidSettings);status();
 });
 window.MyfntAlarmSettings=Object.freeze({read});
})();
