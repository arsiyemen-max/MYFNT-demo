/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: قواعد اكتشاف تعارض الحجز والسند.
 * الدوال الأساسية الموجودة: `bookingConflict`، `paymentConflict`.
 * نقطة التكامل: `MyfntConflictPolicy`.
 * آلية العمل والأداء: يستخدم ضمن المزامنة؛ التعارض يحتاج قرارًا صريحًا لا استبدالًا صامتًا.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt sync conflict policy v1: deterministic client-side assessment ONLY.
 * The Laravel server must enforce uniqueness, base_version and op_id transactionally. */
'use strict';
(()=>{
 const active=b=>b&&b.status!=='cancelled'&&b.status!=='deleted'&&b.status!=='voided';
 const key=x=>[String(x?.companyId||''),String(x?.packageId||''),String(x?.date||'')].join('|');
 function bookingConflict(a,b,{exclusive=true}={}){
  if(!a||!b||!a.companyId||!b.companyId||!a.packageId||!b.packageId||!a.date||!b.date)return {kind:'insufficient_data',action:'manual_review'};
  if(String(a.id||'')&&String(a.id||'')===String(b.id||'')){
   if(Number.isInteger(a.baseVersion)&&Number.isInteger(b.baseVersion)&&a.baseVersion!==b.baseVersion)return {kind:'version_conflict',action:'manual_review'};
   return {kind:'same_record',action:'merge_by_version'};
  }
  if(!active(a)||!active(b)||!exclusive||key(a)!==key(b))return {kind:'no_slot_conflict',action:'allow_if_server_validates'};
  return {kind:'exclusive_slot_conflict',action:'manual_review'};
 }
 function paymentConflict(a,b){
  if(!a||!b||!a.companyId||!b.companyId)return {kind:'insufficient_data',action:'manual_review'};
  if(String(a.companyId)!==String(b.companyId))return {kind:'different_company',action:'allow_if_server_validates'};
  const opA=String(a.opId||a.idempotencyKey||''),opB=String(b.opId||b.idempotencyKey||'');
  if(opA&&opA===opB)return {kind:'same_operation',action:'deduplicate'};
  if(a.id&&b.id&&String(a.id)===String(b.id))return {kind:'record_collision',action:'manual_review'};
  // Equal amount is not proof of duplicate payment: two separate receipts may be legitimate.
  if(String(a.bookingId||'')===String(b.bookingId||'')&&Number(a.amount)===Number(b.amount))return {kind:'equal_amount_distinct_operations',action:'manual_review'};
  return {kind:'different_payments',action:'allow_if_server_validates'};
 }
 window.MyfntConflictPolicy=Object.freeze({bookingConflict,paymentConflict});
})();
