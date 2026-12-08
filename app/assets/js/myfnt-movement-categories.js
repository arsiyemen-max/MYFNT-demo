/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تصنيف الحركات المالية إلى أنواعها المحاسبية.
 * الدوال الأساسية الموجودة: واجهات ودوال داخلية/تعبيرات سهمية بحسب الوحدة.
 * نقطة التكامل: `MyfntMovementCategories`.
 * آلية العمل والأداء: يؤثر التصنيف على الإحصائيات والرصيد؛ افصل دفعة الحجز عن التأمين والغرامة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45: reporting categories derived from canonical finance policy.
 * This categorizes existing booked movements. It does not invent standalone expenses.
 */
'use strict';
(()=>{
 const LABELS=Object.freeze({booking_deposit:'عربون حجز',booking_installment:'دفعة حجز',booking_other:'مقبوض حجز',booking_refund:'صرف مرتبط بحجز',security_hold:'تأمين محتجز',security_refund:'رد تأمين',security_forfeit:'تحويل تأمين لإيراد',fine:'غرامة'});
 const classify=r=>{
  const k=window.MyfntSecurityDepositPolicy?.kind?.(r)||'booking';
  if(k==='hold')return 'security_hold';if(k==='refund')return 'security_refund';if(k==='forfeit')return 'security_forfeit';if(k==='fine')return 'fine';
  if(r?.direction==='out')return 'booking_refund';
  if(String(r?.tag||'').trim()==='عربون')return 'booking_deposit';
  if(String(r?.tag||'').trim()==='دفعة')return 'booking_installment';
  return 'booking_other';
 };
 const displayTag=r=>{
  const canonical=window.MyfntSecurityDepositPolicy?.tagLabel?.(r?.tag_code)||'';
  if(canonical)return canonical;
  return String(r?.tag||'').trim().slice(0,70);
 };
 const tone=r=>{
  const kind=window.MyfntSecurityDepositPolicy?.kind?.(r)||'booking';
  if(kind==='hold')return 'hold';
  if(kind==='refund')return 'out';
  if(kind==='forfeit')return 'neutral';
  if(kind==='fine')return 'fine';
  return r?.direction==='out'?'out':'in';
 };
 const categories=Object.entries(LABELS).map(([value,label])=>({value,label}));
 window.MyfntMovementCategories=Object.freeze({labels:LABELS,classify,categories,displayTag,tone,label:r=>LABELS[classify(r)]});
})();
