/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: اختيار نوع لوحة المفاتيح المناسبة للحقول.
 * الدوال الأساسية الموجودة: `apply`.
 * نقطة التكامل: `MyfntFieldKeyboards`.
 * آلية العمل والأداء: يضبط خصائص الإدخال بدون فتح لوحة المفاتيح قسرًا.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — input-method hints only; never rewrite typed values or numeric types. */
'use strict';
(()=>{
 const pick=element=>{
  if(!element?.matches?.('input,textarea'))return null;
  const t=(element.type||'text').toLowerCase();
  if(['date','datetime-local','time','month','week','file','hidden','checkbox','radio','button','submit','color','range'].includes(t))return null;
  const token=[element.id,element.name].filter(Boolean).join(' ').toLowerCase();
  if(t==='password')return null;
  if(t==='email'||/email|mailaddress/.test(token))return 'email';
  if(t==='tel'||/(^|[^a-z])(phone|telephone|mobile|whatsapp|sms)([^a-z]|$)/.test(token))return 'tel';
  if(/identity|passport/.test(token))return document.getElementById('bookingIdentityKind')?.value==='passport'?'text':'numeric';
  if(element.id==='searchInput'||element.getAttribute('role')==='searchbox'||element.closest('.oz-search-box'))return 'text';
  if(t==='search'||/search|query/.test(token))return 'search';
  if(/otp|verificationcode|pin_code/.test(token))return 'numeric';
  // Preserve the numeric contract when legacy select-all temporarily uses text,
  // and for catalog controls that stay native number throughout editing.
  if(element.dataset.myfntNumberKind)return element.dataset.myfntNumberKind==='limit'?'numeric':'decimal';
  if(t==='number'||element.dataset.ozOriginalType==='number')return element.step==='any'||(element.step&&Number(element.step)%1!==0)?'decimal':'numeric';
  if(element.hasAttribute('data-ozpkg-digits')&&['numeric','decimal'].includes(element.inputMode))return element.inputMode;
  if(/(^|[^a-z])(amount|price|deposit|balance|total|paid|qty|quantity|reminderdays)([^a-z]|$)/.test(token))return 'decimal';
  return 'text';
 };
 function apply(element){const mode=pick(element);if(!mode)return;
  // Native date/time keyboards remain the browser's responsibility.
  element.inputMode=mode;
  if(mode==='search')element.enterKeyHint='search';
  if(mode==='tel'){element.autocomplete=element.autocomplete==='off'?'off':'tel-national';element.spellcheck=false;}
  if(mode==='numeric'||mode==='decimal')element.spellcheck=false;
 }
 // Do not coerce text fields or native date/time widgets. Only digit-bearing fields
 // that already use a number/tel input mode are normalized as the user types.
 const latinDigits=value=>String(value).replace(/[٠-٩۰-۹]/g,d=>{
  const n=d.charCodeAt(0);return String(n>=0x660&&n<=0x669?n-0x660:n-0x6f0);
 });
 function normalizeDigitsInput(event){
  const el=event.target;
  if(!el?.matches?.('input,textarea')||event.isComposing)return;
  const mode=pick(el);
  if(!['numeric','decimal','tel'].includes(mode))return;
  if(!/[٠-٩۰-۹٫]/.test(String(el.value||'')))return;
  const original=String(el.value),digits=latinDigits(original),latin=mode==='decimal'?digits.replace(/٫/g,'.'):digits;
  if(latin===original)return;
  let start=null,end=null;
  try{start=el.selectionStart;end=el.selectionEnd;}catch{}
  el.value=latin;
  if(start!==null&&end!==null){try{el.setSelectionRange(start,end);}catch{}}
 }
 document.addEventListener('input',normalizeDigitsInput,true);
 document.addEventListener('focusin',e=>apply(e.target),true);

 window.MyfntFieldKeyboards=Object.freeze({pick,apply});
})();
