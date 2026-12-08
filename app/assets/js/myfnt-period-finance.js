/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تجميع المالية حسب الفترة المحددة.
 * الدوال الأساسية الموجودة: `summarize`.
 * نقطة التكامل: `MyfntPeriodFinance`.
 * آلية العمل والأداء: ينبغي أن يعتمد التصفية على جميع سندات الفترة لا على ما يظهر في القائمة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — read-only accounting classification for period reports.
 * Payment dates define the period; values are integer minor units; do not infer profits.
 */
'use strict';
(()=>{
 function createAccumulator({from,to}={}){
  const byCurrency=new Map();let ignored=0,used=0;
  function add(r){
   if(!r||r.date<from||r.date>to||['voided','reversed'].includes(r.status))return;
   const amount=Number(r.amount_minor),cur=String(r.currency||'');
   if(!Number.isSafeInteger(amount)||amount<=0||!/^[A-Z]{3}$/.test(cur)||!['in','out'].includes(r.direction)){ignored++;return;}
   const k=window.MyfntSecurityDepositPolicy?.kind?.(r)||'booking';
   const expected=k==='hold'||k==='fine'||k==='forfeit'?'in':k==='refund'?'out':null;
   if((expected&&r.direction!==expected)||(k==='forfeit'&&r.payment_method&&r.payment_method!=='voucher')){ignored++;return;}
   // A forfeit is only a liability-to-revenue transfer, NOT a cash receipt.
   const delta=window.MyfntSecurityDepositPolicy?.cashDeltaMinor?.(r)??(k==='forfeit'?0:(r.direction==='out'?-amount:amount));
   if(!Number.isSafeInteger(delta)){ignored++;return;}
   const s=byCurrency.get(cur)||{currency:cur,in:0,out:0,net:0,bookingReceipts:0,securityHeld:0,securityRefunded:0,securityConverted:0,fines:0,transactions:0,weeks:Array.from({length:5},()=>({in:0,out:0}))};
   const week=Math.max(0,Math.min(4,Math.floor((Number(r.date.slice(8))-1)/7)));
   if(delta>0){s.in+=delta;s.weeks[week].in+=delta;}
   if(delta<0){s.out+=-delta;s.weeks[week].out+=-delta;}
   s.net+=delta;s.transactions++;
   if(k==='booking'&&r.direction==='in')s.bookingReceipts+=amount;
   else if(k==='hold')s.securityHeld+=amount;
   else if(k==='refund')s.securityRefunded+=amount;
   else if(k==='forfeit')s.securityConverted+=amount;
   else if(k==='fine')s.fines+=amount;
   // RC152-E: verify every accumulator without per-row temporary arrays.
   if(!Number.isSafeInteger(s.in)||!Number.isSafeInteger(s.out)||!Number.isSafeInteger(s.net)||
      !Number.isSafeInteger(s.bookingReceipts)||!Number.isSafeInteger(s.securityHeld)||
      !Number.isSafeInteger(s.securityRefunded)||!Number.isSafeInteger(s.securityConverted)||!Number.isSafeInteger(s.fines))
     throw Error('أرصدة السندات تجاوزت الحدود الحسابية المسموحة');
   for(const w of s.weeks)if(!Number.isSafeInteger(w.in)||!Number.isSafeInteger(w.out))
     throw Error('أرصدة السندات تجاوزت الحدود الحسابية المسموحة');
   byCurrency.set(cur,s);used++;
  }
  function finish(){
  // Independent invariant over the aggregate: no settlement creates a new cash receipt.
  for(const v of byCurrency.values())if(v.in-v.out!==v.net)throw Error('اختلاف صافي حركة الصندوق عن المقبوض والمنصرف');
  return {byCurrency,used,ignored};
  }
  return {add,finish};
 }
 function summarize(rows,options){const accumulator=createAccumulator(options);for(const r of rows||[])accumulator.add(r);return accumulator.finish();}
 window.MyfntPeriodFinance=Object.freeze({summarize,createAccumulator});
})();
