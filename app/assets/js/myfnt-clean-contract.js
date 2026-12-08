/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تكييف بيانات التطبيق مع عقد البيانات الموحد.
 * الدوال الأساسية الموجودة: `adaptSnapshot`، `exportFromLocal`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: تحويل البيانات يجب أن يحافظ على المعرّفات والعلاقات.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* نظام مايفنت — طبقة تحويل البيانات المحلية إلى عقد Laravel النظيف.
 * قاعدة IndexedDB V16 تعيد تأسيس الجداول المعتمدة فقط؛ لا توجد جداول قديمة للترحيل.
 * الواجهة لا ترسل بيانات خادمية فعلية حتى يتوفر API موثق ومختبر.
 */
'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.MyfntCleanContract=Object.freeze(api);})(typeof window!=='undefined'?window:null,function(){
 const VERSION='myfnt-clean-laravel13-v1';
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 const n=(v,name)=>{const x=Number(v??0);if(!Number.isSafeInteger(x))throw Error('مبلغ غير صالح: '+name);return x;};
 const copy=x=>JSON.parse(JSON.stringify(x));
 const required=(v,name)=>{if(typeof v!=='string'||!v.trim())throw Error('حقل ناقص في عقد Laravel: '+name);return v;};
 const tenant=(row,company)=>{if(row.company_id!==company)throw Error('رفض سجل تابع لشركة مختلفة');if(!uuid.test(String(row.id||'')))throw Error('معرّف سجل غير متوافق');};
 function adaptSnapshot(snapshot){
  if(!snapshot||!snapshot.tables||!snapshot.company_id)throw Error('ملف المصدر المحلي غير مكتمل');
  const src=snapshot.tables,company=required(snapshot.company_id,'company_id');
  // V3: booking pricing and identity fields exist directly in bookings.
  const out={bookings:[],financial_movements:[],customers:[],packages:[],cashbox_events:[]};
  const counts={bookings:0,financial_movements:0,customers:0,packages:0,cashbox_events:0};
  for(const row of src.bookings||[]){tenant(row,company);const d=row;
   const name=d.customer_name_snapshot||row.customer_name_snapshot||'';
   const total=n(d.agreed_total_minor??row.amount_minor,'total_minor');
   if(total<0)throw Error('إجمالي الحجز سالب');
   out.bookings.push({id:row.id,company_id:company,customer_id:required(row.customer_id,'customer_id'),package_id:d.package_id||null,
    booking_no:required(String(row.booking_no||''),'booking_no'),event_date:required(row.event_date,'event_date'),starts_at:row.starts_at||null,ends_at:row.ends_at||null,
    status:row.status||'active',confirmation:row.confirmation||'confirmed',package_name_snapshot:d.package_name_snapshot||row.package_name_snapshot||null,
    package_price_minor:n(d.package_price_minor_snapshot??d.amount_minor??0,'package_price_minor'),required_deposit_minor:n(d.deposit_minor_snapshot??0,'required_deposit_minor'),
    total_minor:total,currency:d.currency||row.currency||'YER',customer_name_snapshot:name,customer_phone_snapshot:d.customer_phone_snapshot||row.customer_phone_snapshot||null,
    identity_json:d.identity_number?{type:d.identity_type||'card',number:d.identity_number}:null,
    extra_json:{legacy_snapshot_unverified:!!d.legacy_snapshot_unverified,discount_minor:n(d.discount_minor??0,'discount_minor'),surcharge_minor:n(d.surcharge_minor??0,'surcharge_minor'),address_snapshot:d.address_snapshot||'',adjustment_reason:d.adjustment_reason||''},
    notes:d.description||row.notes||'',version:Math.max(1,Number(row.server_version)||1),created_at:row.created_at||row.local_created_at||snapshot.exported_at,
    updated_at:row.updated_at||row.local_updated_at||snapshot.exported_at,deleted_at:row.deleted_at||null});counts.bookings++;
  }
  for(const row of src.payments||[]){tenant(row,company);const amount=n(row.amount_minor,'amount_minor');if(amount<0)throw Error('حركة مالية سالبة');
   out.financial_movements.push({id:row.id,company_id:company,booking_id:row.booking_id||null,customer_id:row.customer_id||null,
    movement_no:required(String(row.movement_no||row.receipt_no||''),'movement_no'),receipt_no:row.receipt_no||null,direction:row.direction||'in',
    tag_code:row.tag_code||'booking_payment',tag_label:row.tag||'حركة مالية',payment_method:row.payment_method||'cash',amount_minor:amount,currency:row.currency||'YER',
    reference_no:row.external_reference||null,memo:row.memo||'',status:row.status==='reversed'?'voided':'posted',posted_at:row.posted_at||snapshot.exported_at,
    version:Math.max(1,Number(row.server_version)||1),operation_id:row.operation_id||row.id,created_at:row.created_at||row.posted_at||snapshot.exported_at,
    updated_at:row.updated_at||row.posted_at||snapshot.exported_at});counts.financial_movements++;
  }
  // سجل الجرد والافتتاح والإغلاق مصدر محاسبي مستقل، وليس رصيدًا مشتقًا.
  // لا نحول إلا أحداث الشركة الحالية، ونحتفظ بمراجع الإغلاق الأصلية لمنع التلاعب.
  const validKinds=new Set(['opening','count','close','reopen']);
  for(const row of src.cashbox_controls||[]){
   tenant(row,company);
   const kind=required(row.kind,'cashbox.kind');if(!validKinds.has(kind))throw Error('نوع حدث صندوق غير مدعوم');
   const amount=n(row.amount_minor,'cashbox.amount_minor');
   const expected=row.expected_minor==null?null:n(row.expected_minor,'cashbox.expected_minor');
   const difference=row.difference_minor==null?null:n(row.difference_minor,'cashbox.difference_minor');
   const day=required(row.effective_date,'cashbox.effective_date');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('تاريخ حدث الصندوق غير صالح');
   const closeId=row.close_id||null;
   if(kind==='reopen'&&!closeId)throw Error('إعادة فتح الصندوق يجب أن ترتبط بإغلاق معتمد');
   out.cashbox_events.push({id:row.id,company_id:company,operation_id:row.operation_id||row.id,kind,
    currency:required(row.currency,'cashbox.currency'),effective_date:day,amount_minor:amount,
    expected_minor:expected,difference_minor:difference,close_id:closeId,reason:row.reason||null,
    created_at:row.created_at||snapshot.exported_at});counts.cashbox_events++;
  }
  const cashEventIds=new Set(out.cashbox_events.map(r=>r.id));
  for(const event of out.cashbox_events){if(event.kind==='reopen'&&!cashEventIds.has(event.close_id))
   throw Error('إعادة فتح الصندوق مرتبطة بإغلاق خارج النسخة الحالية');}
  for(const row of src.customers||[]){tenant(row,company);out.customers.push({id:row.id,company_id:company,customer_no:row.customer_no||null,name:required(row.name,'customer.name'),
   phone_e164:row.phone_e164||null,address:row.address||null,notes:row.notes||null,status:row.status||'active',version:Math.max(1,Number(row.server_version)||1),
   created_at:row.created_at||snapshot.exported_at,updated_at:row.updated_at||snapshot.exported_at});counts.customers++;
  }
  for(const row of src.booking_packages||[]){tenant(row,company);out.packages.push({id:row.id,company_id:company,name:required(row.name,'package.name'),icon:row.icon||null,color:row.color||null,
   normal_price_minor:n(row.regular_price_minor||0,'normal_price_minor'),season_price_minor:n(row.season_price_minor||0,'season_price_minor'),deposit_minor:n(row.default_deposit_minor||0,'deposit_minor'),
   status:row.status||'active',version:Math.max(1,Number(row.version)||1),created_at:row.created_at||snapshot.exported_at,updated_at:row.updated_at||snapshot.exported_at});counts.packages++;
  }
  const unique=(rows,k)=>{const seen=new Set();for(const r of rows){const value=r.company_id+'|'+r[k];if(seen.has(value))throw Error('تكرار غير صالح في '+k);seen.add(value);}};
  unique(out.bookings,'booking_no');unique(out.financial_movements,'movement_no');unique(out.cashbox_events,'operation_id');
  // Export only the canonical tables allowed by this Laravel contract.
  return {schema:VERSION,company_id:company,generated_at:new Date().toISOString(),counts,tables:out,export_only:true};
 }
 async function exportFromLocal(){if(!globalThis.MyfntLocal?.exportRows)throw Error('مخزن البيانات المحلي غير جاهز');return adaptSnapshot(await globalThis.MyfntLocal.exportRows());}
 return {VERSION,adaptSnapshot,exportFromLocal};
});
