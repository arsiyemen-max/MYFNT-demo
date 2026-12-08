/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: عرض حالات تقدم العمليات الطويلة.
 * الدوال الأساسية الموجودة: `start`، `reason`.
 * نقطة التكامل: `MyfntTaskUI`.
 * آلية العمل والأداء: إغلاق المؤشر مطلوب عند نجاح وفشل العملية لمنع التعليق.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
"use strict";
(()=>{
 const active=new WeakSet();
 function start(btn,message){
  if(!btn||active.has(btn))return null;
  active.add(btn);const wasDisabled=btn.disabled;btn.disabled=true;btn.setAttribute('aria-busy','true');
  const host=btn.closest('form')||btn.parentElement||document.body;
  const status=document.createElement('div');status.className='mf-task-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const description=document.createElement('span');description.textContent=message||'جاري معالجة الطلب…';
  const track=document.createElement('div');track.className='mf-task-track';const bar=document.createElement('span');track.append(bar);status.append(description,track);btn.insertAdjacentElement('afterend',status);
  return {step(text){description.textContent=text;},done(text,error=false){track.remove();description.textContent=text||'اكتملت العملية';status.classList.toggle('mf-task-error',error);btn.disabled=wasDisabled;btn.removeAttribute('aria-busy');active.delete(btn);if(!error)setTimeout(()=>status.remove(),5500);}};
 }
 function reason(error,fallback){const msg=String(error?.message||error||'').trim();return msg&&msg!=='[object Object]'?msg:(fallback||'تعذّر تنفيذ الطلب؛ تحقق من البيانات والصلاحيات والمساحة المتاحة ثم أعد المحاولة.');}
 window.MyfntTaskUI=Object.freeze({start,reason});
})();
