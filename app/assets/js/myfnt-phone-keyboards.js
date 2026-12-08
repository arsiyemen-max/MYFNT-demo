/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تطبيع مدخلات الهاتف ولوحة الأرقام.
 * الدوال الأساسية الموجودة: `normalize`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: معالجة خفيفة أثناء الكتابة؛ لا تغير رقم الهاتف المخزن دون تحقق.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* RC31: canonical telephone keyboard hints across native and dynamically rendered forms. */
(()=>{'use strict';
 const likelyPhone=el=>{
  if(!(el instanceof HTMLInputElement))return false;
  // RC39: مربع البحث ليس رقم هاتف حتى إن تضمن النص التوضيحي كلمة «الهاتف».
  if(el.id==='searchInput'||el.matches('[role=searchbox]')||el.closest('.oz-search-box'))return false;
  const type=(el.getAttribute('type')||'text').toLowerCase();
  if(['hidden','search','password','number','date','time','checkbox','radio'].includes(type))return false;
  const tokens=[el.id,el.name,el.getAttribute('autocomplete'),el.dataset.field,el.getAttribute('aria-label'),el.getAttribute('placeholder'),el.closest('label')?.textContent?.slice(0,80)].join(' ').toLowerCase();
  return type==='tel'||/(?:phone|mobile|telephone|whatsapp|sms.?number|هاتف|جوال|رقم الهاتف|رقم الرسائل|رقم جديد|مستلم|phone_number|recipient_number|sender_number|message_number)/i.test(tokens);
 };
 function normalize(root){
  const nodes=root instanceof HTMLInputElement?[root]:root?.querySelectorAll?.('input')||[];
  for(const input of nodes){if(!likelyPhone(input))continue;
   if(input.type!=='tel')input.type='tel';
   if(input.getAttribute('inputmode')!=='tel')input.setAttribute('inputmode','tel');
   if(input.getAttribute('dir')!=='ltr')input.setAttribute('dir','ltr');
   if(!input.hasAttribute('enterkeyhint'))input.setAttribute('enterkeyhint','done');
  }
 }
 const start=()=>{normalize(document);window.MyfntDomLifecycle.subscribe('phone-keyboards',roots=>{for(const root of roots)normalize(root);});};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();