/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: التحقق من صحة لقطة رصيد الصندوق.
 * الدوال الأساسية الموجودة: `validate`.
 * نقطة التكامل: `MyfntCashboxSnapshotVerifier`.
 * آلية العمل والأداء: التدقيق مكلف عند كثرة الحركات؛ استخدمه عند المراجعة اللازمة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt — canonical read-only financial snapshot preflight.
 * Used for BOTH export and restore. Never repairs, deletes or renumbers a ledger row.
 * The server must repeat these checks transactionally when Laravel is connected.
 */
'use strict';
(()=>{
 const safe=Number.isSafeInteger;
 const validDay=value=>{
  const v=String(value||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const date=new Date(v+'T00:00:00.000Z');return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===v;
 };
 const active=p=>!['voided','reversed'].includes(p.status);
 const policy=()=>window.MyfntSecurityDepositPolicy;
 // لا توجد صيغة حساب احتياطية: غياب محرك التصنيف يمنع تصدير/استعادة الأرصدة.
 const cashDelta=p=>policy().cashDeltaMinor(p);
 const bookingDelta=p=>policy().bookingDeltaMinor(p);
 const id=x=>String(x??'');
 const owner=x=>id(x?.company_id||'');
 const fail=message=>{throw Error(message+'؛ أُوقف تصدير/استعادة النسخة لحماية البيانات');};
 function validate(tables,{historicalAuditMode='strict'}={}){
  // سجل المراجعة إثبات تاريخي؛ فقدان الحجز لا يساوي فقدان السند.
  // التسامح محدود بالنسخة الشاملة التي تحفظ السجل كما هو وتبلغ عن النقص،
  // بينما تبقى فحوص الدمج والمالية صارمة افتراضيًا.
  if(!['strict','preserve'].includes(historicalAuditMode))fail('سياسة مراجعة غير مدعومة');
  const auditWarnings=[];
  if(!policy()?.cashDeltaMinor||!policy()?.bookingDeltaMinor)fail('محرك تصنيف الحركات المالية غير محمل');
  const customers=tables?.customers,bookings=tables?.bookings,payments=tables?.payments,controls=tables?.cashbox_controls;
  if(![customers,bookings,payments,controls].every(Array.isArray))fail('النسخة لا تتضمن جداول العملاء والحجوزات والسندات والجرد كاملة');
  const byId=(rows,table)=>{const ids=new Map();for(const r of rows){if(!r||!id(r.id)||ids.has(id(r.id)))fail('معرّف فارغ أو مكرر في '+table);ids.set(id(r.id),r);}return ids;};
  const customerMap=byId(customers,'customers'),bookingMap=byId(bookings,'bookings'),paymentMap=byId(payments,'payments'),controlMap=byId(controls,'cashbox_controls');
  const tenantIds=new Set([...customers,...bookings,...payments,...controls].map(owner).filter(Boolean));
  if(tenantIds.size>1)fail('النسخة تحتوي بيانات أكثر من شركة واحدة');
  const sameCompany=(a,b)=>!owner(a)||!owner(b)||owner(a)===owner(b);
  const hasCustomer=r=>customerMap.has(id(r.customer_id))&&sameCompany(r,customerMap.get(id(r.customer_id)));
  const hasBooking=r=>bookingMap.has(id(r.booking_id))&&sameCompany(r,bookingMap.get(id(r.booking_id)));
  for(const b of bookings){
   if(b.customer_id&&!hasCustomer(b))fail('حجز مرتبط بعميل غير موجود أو من شركة أخرى: '+b.id);
   if(b.paid_minor!=null&&(!safe(b.paid_minor)||b.paid_minor<0))fail('إجمالي مدفوع الحجز خارج الدقة: '+b.id);
  }
  const bookingPaid=new Map();
  for(const p of payments){
   if(!safe(p.amount_minor)||p.amount_minor<0||!['in','out'].includes(p.direction)||!['YER','SAR','USD'].includes(p.currency))fail('سند بمبلغ أو عملة أو اتجاه غير صالح: '+p.id);
   if(p.booking_id&&!hasBooking(p))fail('سند مرتبط بحجز غير موجود أو تابع لشركة أخرى: '+p.id);
   if(p.customer_id&&!hasCustomer(p))fail('سند مرتبط بعميل غير موجود أو تابع لشركة أخرى: '+p.id);
   const b=p.booking_id?bookingMap.get(id(p.booking_id)):null;
   if(b?.customer_id&&p.customer_id&&id(b.customer_id)!==id(p.customer_id))fail('عميل السند مختلف عن عميل الحجز: '+p.id);
   if(p.payment_method==='cash'&&active(p)&&(!validDay(id(p.posted_at).slice(0,10))||!safe(cashDelta(p))))fail('حركة نقدية بتاريخ أو مبلغ غير صالح: '+p.id);
   if(b&&active(p)){
    const n=bookingDelta(p),total=(bookingPaid.get(id(b.id))||0)+n;
    if(!safe(n)||!safe(total))fail('قيمة مدفوع الحجز غير آمنة: '+b.id);
    bookingPaid.set(id(b.id),total);
   }
  }
  for(const b of bookings){
   if(b.paid_minor!=null&&b.paid_minor!==(bookingPaid.get(id(b.id))||0))fail('مدفوع الحجز لا يساوي مجموع سنداته الفعالة: '+b.id);
  }
  for(const [table,field,ref] of [['payment_audit','payment_id',paymentMap],['booking_audit','booking_id',bookingMap]]){
   const entries=tables?.[table];if(entries!=null&&!Array.isArray(entries))fail('جدول المراجعات غير صالح: '+table);
   for(const row of entries||[]){
    if(!row[field])continue;
    const parent=ref.get(id(row[field]));
    // اختلاف الشركة، ولو وجد الأب، يبقى خطأ قاتلًا لا يمكن إخفاؤه كأثر تاريخي.
    if(parent&&!sameCompany(row,parent))fail('مراجعة مرتبطة بشركة أخرى: '+table+' '+row.id);
    if(!parent){
     if(historicalAuditMode!=='preserve')
      fail('مراجعة تشير لسجل مفقود: '+table+' '+row.id);
     // لا نخترع حجزًا ولا نحذف المراجعة، ونرفض مراجعة مجهولة المصدر/الوقت.
     if(!owner(row)||!id(row.id)||!String(row.action||'').trim()||!String(row.happened_at||'').trim())
      fail('مراجعة تاريخية ناقصة الهوية أو الزمن: '+row.id);
     // Preserve the evidence in backups; NEVER infer the payment exists.
     // Financial restoration/reconciliation must be blocked pending review.
     auditWarnings.push({table,auditId:id(row.id),parentId:id(row[field]),action:String(row.action),at:String(row.happened_at),requiresFinancialReview:table==='payment_audit'});
    }
   }
  }
  const openingByCurrency=new Map(),closeById=new Map(),closedDays=new Set(),reopened=new Set();
  for(const c of controls){
   if(!['opening','count','close','reopen'].includes(c.kind)||!['YER','SAR','USD'].includes(c.currency)||!validDay(c.effective_date)||!safe(c.amount_minor)||c.amount_minor<0)fail('سجل جرد غير صالح: '+c.id);
   if(c.kind==='opening'){
    if(openingByCurrency.has(c.currency)||c.expected_minor!=null||c.difference_minor!=null)fail('رصيد افتتاحي مكرر أو غير صالح: '+c.currency);
    openingByCurrency.set(c.currency,c);
   }else if(c.kind==='reopen'){
    if(c.amount_minor!==0||c.expected_minor!=null||c.difference_minor!=null||!c.close_id||reopened.has(id(c.close_id))||id(c.reason).trim().length<10)fail('إعادة فتح غير صحيحة: '+c.id);
    reopened.add(id(c.close_id));
   }else{
    if(!safe(c.expected_minor)||!safe(c.difference_minor)||!safe(c.amount_minor-c.expected_minor)||c.amount_minor-c.expected_minor!==c.difference_minor)fail('فرق الجرد غير متطابق: '+c.id);
    if(c.kind==='close'){
     const key=c.currency+'|'+c.effective_date;
     if(closedDays.has(key))fail('تكرر إغلاق اليوم والعملة: '+key);
     closedDays.add(key);closeById.set(id(c.id),c);
    }
   }
  }
  for(const c of controls.filter(x=>x.kind==='reopen')){
   const close=closeById.get(id(c.close_id));
   if(!close||close.currency!==c.currency||close.effective_date!==c.effective_date||!sameCompany(close,c)||(close.created_at&&c.created_at&&id(c.created_at)<id(close.created_at)))fail('إعادة فتح دون إغلاق أصلي مطابق: '+c.id);
  }
  for(const c of controls.filter(x=>x.kind==='close'&&!reopened.has(id(x.id)))){
   const opening=openingByCurrency.get(c.currency);
   if(opening&&opening.effective_date>c.effective_date)fail('افتتاح الصندوق أحدث من الإغلاق: '+c.id);
   const start=opening?.effective_date||'0000-01-01';let total=opening?.amount_minor||0;
   for(const p of payments){
    if(p.currency!==c.currency||p.payment_method!=='cash'||!active(p)||!sameCompany(p,c))continue;
    const day=id(p.posted_at).slice(0,10);if(day<start||day>c.effective_date)continue;
    const delta=cashDelta(p);if(!safe(delta)||!safe(total+delta))fail('حركة نقدية تتجاوز الدقة: '+p.id);
    total+=delta;
   }
   if(total!==c.expected_minor)fail('إغلاق الصندوق غير مطابق لمجموع النقد بتاريخ '+c.effective_date+' '+c.currency);
  }
  return historicalAuditMode==='preserve'?{valid:true,auditWarnings}:true;
 }
 window.MyfntCashboxSnapshotVerifier=Object.freeze({validate});
})();
