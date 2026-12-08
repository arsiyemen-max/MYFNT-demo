/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: توليد وتسوية أرقام السجلات والتسلسل.
 * الدوال الأساسية الموجودة: `audit`.
 * نقطة التكامل: `MyfntSequences`.
 * آلية العمل والأداء: حافظ على عدم التكرار وخاصة عند وجود جهازين أو إعادة المحاولة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt — display reference allocation inspection.
 * Never rewrite issued booking, customer or receipt numbers during startup,
 * import or backup restore. Only MyfntLocal.nextDisplaySequence allocates new
 * durable numbers; this lightweight API is for inspection/legacy UI fallback.
 */
'use strict';
(()=>{
 const asciiDigits=value=>String(value??'').trim().replace(/[٠-٩]/g,d=>'0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)])
   .replace(/[۰-۹]/g,d=>'0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)]);
 const positive=value=>{const s=asciiDigits(value);if(!/^[0-9]+$/.test(s))return 0;const n=Number(s);return Number.isSafeInteger(n)&&n>0?n:0;};
 const reference=value=>{const s=asciiDigits(value);if(/^[0-9]+$/.test(s))return positive(s)?String(positive(s)):null;return /^(?:D[1-9][0-9]{0,17}-[1-9][0-9]{0,14}|[1-9][0-9]*-[0-9a-zA-Z-]{1,60})$/.test(s)&&!/^[D]\d+-0+$/.test(s)?s:null;};
 const nextFor=(list,field)=>{let max=0;for(const item of Array.isArray(list)?list:[])max=Math.max(max,positive(item?.[field]));
   if(!Number.isSafeInteger(max+1))throw Error('نفدت أرقام السجلات الآمنة؛ يرجى فحص الترقيم');return String(max+1);};
 const bookings=()=>window.MyfntRepositories?.bookings?.all?.()||window.state?.bookings||[];
 const customers=()=>window.MyfntRepositories?.customers?.all?.()||window.state?.customers||[];
 const payments=()=>window.MyfntRepositories?.payments?.all?.()||window.state?.receipts||[];
 const inspect=(list,field)=>{const seen=new Map(),issues=[];
   for(const item of Array.isArray(list)?list:[]){const original=item?.[field],number=reference(original),id=String(item?.id??'');
     if(!number){issues.push({kind:'invalid-reference',field,id,original:String(original??'')});continue;}
     const key=String(number),prior=seen.get(key);
     if(prior&&prior!==id)issues.push({kind:'duplicate-reference',field,id,otherId:prior,number:key});else seen.set(key,id);
   }
   return issues;
 };
 function audit(){
   // Only report collisions; issued booking and receipt numbers are immutable.
   const lists={bookings:bookings(),customers:customers(),payments:payments()};
   const issues=[...inspect(lists.bookings,'bookingNo'),...inspect(lists.customers,'customerNo'),
     ...inspect(lists.payments,'receiptNo'),...inspect(lists.payments,'movementNo')];
   if(issues.length)console.warn('[Myfnt reference audit] اكتشفت أرقامًا تحتاج مراجعة، لم تتغير السجلات',issues);
   return {changed:false,readOnly:true,bookings:lists.bookings.length,
    customers:lists.customers.length,receipts:lists.payments.length,issues};
 }

 const api={valid:value=>reference(value)!==null,
  // UI fallback only; authoritative allocation happens in IndexedDB.
  nextBooking:()=>nextFor(bookings(),'bookingNo'),
  nextCustomer:()=>nextFor(customers(),'customerNo'),
  nextReceipt:()=>nextFor(payments(),'receiptNo'),
  nextMovement:()=>nextFor(payments(),'movementNo'),audit};
 window.MyfntSequences=Object.freeze(api);
})();
