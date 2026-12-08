/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: سياسة التأمين والغرامة والاسترجاع واحتساب المدفوع.
 * الدوال الأساسية الموجودة: `liability`، `check`، `outstandingHolds`، `nextDayNine`.
 * نقطة التكامل: `MyfntSecurityDepositPolicy`.
 * آلية العمل والأداء: payments مصدر الحقيقة؛ الرصيد المشتق لا يشمل التأمين والغرامة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — single local policy for refundable security deposits and fines.
   This module describes the local ledger semantics; Laravel must implement the same constraints atomically. */
'use strict';
(()=>{
 const tags=Object.freeze({hold:'تأمين',fine:'غرامة',refund:'رد تأمين',forfeit:'تسوية تأمين'});
 const kind=r=>{
   const code=String(r?.tag_code||r?.tagCode||'').trim();
   const known={booking_payment:'booking',security_deposit:'hold',fine:'fine',security_refund:'refund',security_forfeit:'forfeit'};
   if(code)return known[code]||'unknown';
   return Object.entries(tags).find(([,value])=>value===String(r?.tag||'').trim())?.[0]||'booking';
 };
 const requireKnown=r=>{const result=kind(r);if(result==='unknown')throw Error('تصنيف الحركة المالية غير معروف؛ تمت حماية الرصيد من احتساب حركة غير مصنفة.');return result;};
 const tagCodes=Object.freeze({booking:'booking_payment',hold:'security_deposit',fine:'fine',refund:'security_refund',forfeit:'security_forfeit'});
 const tagCode=r=>tagCodes[requireKnown(r)];
 const tagLabel=code=>({security_deposit:tags.hold,fine:tags.fine,security_refund:tags.refund,security_forfeit:tags.forfeit})[String(code||'')]||'';
 const active=r=>r&&r.status!=='voided'&&r.status!=='reversed';
 const amount=r=>Number(r?.amount||0);
 const sign=r=>r?.direction==='out'?-1:1;
 const validAmount=value=>Number.isSafeInteger(Number(value))&&Number(value)>0;
 // Only ordinary booking receipts change the booked balance; a deposit is a liability,
 // a fine is separately earned revenue, and settlement is either cash out or internal reclassification.
 const bookingDelta=r=>requireKnown(r)==='booking'?sign(r)*amount(r):0;
 const cashDelta=r=>requireKnown(r)==='forfeit'?0:sign(r)*amount(r);
 // Query and UI share the same accounting classification; IndexedDB stores minor units.
 const minorAmount=r=>Number(r?.amount_minor||0);
 const cashDeltaMinor=r=>requireKnown(r)==='forfeit'?0:sign(r)*minorAmount(r);
 const bookingDeltaMinor=r=>requireKnown(r)==='booking'?sign(r)*minorAmount(r):0;
 // RC175: exact pure inputs for bookingDeltaMinor. Change together with the policy.
 const bookingLedgerInputs=r=>[String(r?.tag_code||r?.tagCode||'').trim(),String(r?.tag||'').trim(),sign(r),minorAmount(r)];
 const sumBookingPaid=(rows,bookingId,{minor=false}={})=>{
   let total=0;for(const r of rows||[]){if(!active(r)||String(minor?(r.booking_id??r.booking_legacy_id??r.bookingId??''):(r.bookingId??r.booking_legacy_id??r.booking_id??''))!==String(bookingId))continue;
     total+=minor?bookingDeltaMinor(r):bookingDelta(r);
     if(!Number.isSafeInteger(total))throw Error('مجموع المدفوع تجاوز حدود الدقة الآمنة.');
   }return total;
 };
 function liability(payments,bookingId){
   let held=0,refunded=0,forfeited=0;
   for(const r of payments||[]){if(!active(r)||String(r.bookingId)!==String(bookingId))continue;
     const k=requireKnown(r);if(k==='hold')held+=amount(r);else if(k==='refund')refunded+=amount(r);else if(k==='forfeit')forfeited+=amount(r);
   }
   return {held,refunded,forfeited,outstanding:held-refunded-forfeited};
 }
 function check(payments,bookingId){
   const total=liability(payments,bookingId);
   if(!Object.values(total).every(Number.isSafeInteger)||total.outstanding<0)
     throw Error('تسوية التأمين تتجاوز المبلغ المحتجز أو بيانات التأمين غير متسقة؛ لا يمكن اعتماد الحركة.');
   for(const r of payments||[]){if(!active(r)||String(r.bookingId)!==String(bookingId))continue;
     const k=requireKnown(r);if(k==='booking')continue;
     if(!validAmount(amount(r))||(k==='hold'||k==='fine'||k==='forfeit'?r.direction!=='in':r.direction!=='out')
        ||(k==='forfeit'&&r.method!=='voucher'))throw Error('حركة تأمين أو غرامة تحتوي نوعًا أو مبلغًا أو طريقة غير صحيحة.');
   }
   return total;
 }
 function outstandingHolds(payments,bookingId){
   const current=(payments||[]).filter(r=>active(r)&&String(r.bookingId)===String(bookingId));
   const total=liability(current,bookingId);
   let applied=total.refunded+total.forfeited;
   return current.filter(r=>kind(r)==='hold').sort((a,b)=>Number(a.createdAt||0)-Number(b.createdAt||0)||String(a.id).localeCompare(String(b.id)))
     .map(r=>{const used=Math.min(amount(r),applied);applied-=used;return {receipt:r,remaining:amount(r)-used};}).filter(x=>x.remaining>0);
 }
 function nextDayNine(date){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date||'')))return '';
   const d=new Date(`${date}T00:00:00.000Z`);if(Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==date)return '';
   d.setUTCDate(d.getUTCDate()+1);
   return `${d.toISOString().slice(0,10)}T09:00:00+03:00`;
 }
 window.MyfntSecurityDepositPolicy=Object.freeze({tags,tagCodes,tagCode,tagLabel,kind,requireKnown,sumBookingPaid,bookingDelta,cashDelta,cashDeltaMinor,bookingDeltaMinor,bookingLedgerInputs,liability,check,outstandingHolds,nextDayNine,validAmount});
})();
