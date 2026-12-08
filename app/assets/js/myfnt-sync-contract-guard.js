/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: التحقق من عقد المزامنة واعترافات الخادم.
 * الدوال الأساسية الموجودة: `prepare`، `validateAcknowledgements`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: يرفض النتائج غير المتوافقة بدل تطبيق تغييرات غير موثوقة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* نظام مايفنت: حارس عقد مزامنة Laravel 13 (لا ينفذ اتصالاً بالخادم).
 * لا يرسل أي بيانات ولا ينشئ Sync Queue. يمنع الطلب غير السليم قبل الشبكة.
 */
'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.MyfntSyncGuard=Object.freeze(api);})(typeof window!=='undefined'?window:null,function(){
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 const TYPES=new Set(['company_settings','booking_packages','booking_types','customers','bookings','payments','calendar_blocks','alert_rules','sms_approvals','booking_audit','payment_audit','sms_templates']);
 const OPERATIONS=new Set(['upsert','archive','create','correct','reverse','approve','delete']);
 const ACTIONS=Object.freeze({payments:['create','correct','reverse'],bookings:['upsert','archive','delete'],sms_approvals:['approve'],booking_audit:['upsert'],payment_audit:['upsert']});
 const fail=(code,message)=>{const e=Error(message);e.code=code;e.retryable=false;throw e;};
 function prepare(commands,{companyId,strict=true}={}){
  if(!Array.isArray(commands)||!commands.length||commands.length>100)fail('INVALID_BATCH','المزامنة تقبل من 1 إلى 100 عملية في الدفعة.');
  const seen=new Set(),output=[];
  for(const cmd of commands){
   if(!cmd||typeof cmd!=='object')fail('INVALID_COMMAND','عملية المزامنة غير صالحة.');
   const id=String(cmd.op_id||cmd.id||''),entityId=String(cmd.entity_id||''),type=String(cmd.entity_type||''),operation=String(cmd.operation||'').toLowerCase();
   if(!UUID.test(id)||!UUID.test(entityId))fail('INVALID_ID','معرّف العملية أو السجل ليس UUID صالحًا.');
   if(seen.has(id))fail('DUPLICATE_OP_ID','معرّف عملية مكرر داخل الدفعة.');seen.add(id);
   if(!TYPES.has(type))fail('UNSUPPORTED_ENTITY','نوع الكيان غير متوافق مع العقد النظيف.');
   if(!OPERATIONS.has(operation)||!(ACTIONS[type]||['upsert','delete']).includes(operation))fail('INVALID_OPERATION','العملية غير متاحة لهذا الكيان.');
   if(type==='payments'&&operation==='delete')fail('FINANCIAL_DELETE_DENIED','الحركات المالية لا تُحذف؛ استخدم الإلغاء المحاسبي.');
   const version=Number(cmd.base_version??0);
   if(!Number.isSafeInteger(version)||version<0)fail('INVALID_VERSION','إصدار السجل السابق غير صالح.');
   if(!cmd.payload||typeof cmd.payload!=='object'||Array.isArray(cmd.payload))fail('INVALID_PAYLOAD','بيانات العملية غير صالحة.');
   const payload=cmd.payload;
   if(payload.id&&String(payload.id).toLowerCase()!==entityId.toLowerCase())fail('ENTITY_ID_MISMATCH','معرّف السجل لا يطابق البيانات.');
   if(companyId&&payload.company_id&&String(payload.company_id)!==String(companyId))fail('COMPANY_MISMATCH','رفض إرسال بيانات شركة أخرى.');
   if(strict&&type==='payments'&&operation==='create'){
    if(!Number.isSafeInteger(payload.amount_minor)||payload.amount_minor<=0)fail('INVALID_AMOUNT','مبلغ الحركة يجب أن يكون عددًا صحيحًا موجبًا بوحدة العملة الصغرى.');
    if(!['in','out'].includes(payload.direction))fail('INVALID_DIRECTION','اتجاه الحركة غير صالح.');
   }
   if(strict&&type==='bookings'&&['upsert','archive'].includes(operation)){
    if(!String(payload.booking_no||'').trim()||!UUID.test(String(payload.customer_id||'')))fail('INVALID_BOOKING_IDENTITY','بيانات رقم الحجز أو العميل ناقصة.');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.event_date||'')))fail('INVALID_BOOKING_DATE','تاريخ الحجز غير صالح.');
    if(!Number.isSafeInteger(payload.amount_minor)||payload.amount_minor<0||
       !Number.isSafeInteger(payload.agreed_total_minor)||payload.agreed_total_minor!==payload.amount_minor)
       fail('INVALID_BOOKING_AMOUNT','مبلغ الحجز غير مكتمل أو لا يطابق الإجمالي المتفق عليه.');
    if(!['YER','SAR','USD'].includes(payload.currency))fail('INVALID_BOOKING_CURRENCY','عملة الحجز غير معتمدة.');
    for(const key of ['package_price_minor_snapshot','deposit_minor_snapshot','discount_minor','surcharge_minor'])
     if(!Number.isSafeInteger(payload[key])||payload[key]<0)fail('INVALID_BOOKING_PRICING','بيانات تسعير الحجز غير مكتملة: '+key);
    if(payload.package_id!=null&&!UUID.test(String(payload.package_id)))fail('INVALID_PACKAGE_ID','معرّف الباقة غير صالح.');
   }
   output.push({op_id:id,entity_type:type,entity_id:entityId,operation,base_version:version,payload});
  }
  return output;
 }
 // Opt-in preflight only. Not used by the production sender until mixed pull/recovery is ready.
 function prepareCreationDetails(commands,{companyId,pricing}={}){
  if(!Array.isArray(commands)||commands.length>105||!UUID.test(companyId||'')||typeof pricing?.calculate!=='function')fail('V2_INVALID_CREATION_GROUP','معاملة تفاصيل الحجز غير جاهزة.');
  const core=prepare(commands.filter(c=>c?.entity_type!=='booking_items'),{companyId,strict:true});
  const itemCommands=commands.filter(c=>c?.entity_type==='booking_items');
  const types=core.map(c=>c.entity_type),b=core.find(c=>c.entity_type==='bookings'),p=core.find(c=>c.entity_type==='payments'),a=core.find(c=>c.entity_type==='booking_audit'),pa=core.find(c=>c.entity_type==='payment_audit'),customer=core.find(c=>c.entity_type==='customers');
  if(!itemCommands.length||itemCommands.length>100||core.length>5||new Set(types).size!==types.length||types.some(t=>!['customers','bookings','payments','booking_audit','payment_audit'].includes(t))||!b||b.base_version!==0||b.operation!=='upsert'||!a||a.base_version!==0||a.operation!=='upsert'||a.payload.booking_id!==b.entity_id||a.payload.action!=='create'||!!p!==!!pa||customer&&(customer.operation!=='upsert'||customer.entity_id!==b.payload.customer_id)||p&&(p.base_version!==0||p.operation!=='create'||p.payload.booking_id!==b.entity_id||p.payload.customer_id!==b.payload.customer_id||p.payload.direction!=='in'||p.payload.tag_code!=='booking_payment'||pa.base_version!==0||pa.operation!=='upsert'||pa.payload.payment_id!==p.entity_id||pa.payload.action!=='create'))fail('V2_INVALID_CREATION_GROUP','ترابط الحجز والسند والتدقيق غير صالح.');
  const ops=new Set(core.map(c=>c.op_id.toLowerCase())),ids=new Set(),items=[];
  for(const c of itemCommands){const id=c.entity_id,op=c.op_id,q=c.payload;if(!UUID.test(id||'')||id!==id.toLowerCase()||!UUID.test(op||'')||op!==op.toLowerCase()||ops.has(op)||ids.has(id)||c.base_version!==0||c.operation!=='upsert'||!q||q.id!==id||q.company_id!==companyId||q.booking_id!==b.entity_id)fail('V2_INVALID_CREATION_ITEM','تفاصيل الحجز غير مرتبطة بالمعاملة.');ops.add(op);ids.add(id);items.push({op_id:op,entity_type:'booking_items',entity_id:id,operation:'upsert',base_version:0,payload:{...q}});}
  const x=b.payload,paid=p?.payload.amount_minor??0;
  const calculated=pricing.calculate(x.creation_base_minor,x.surcharge_minor,x.discount_minor,items.map(c=>c.payload),x.currency);
  if((x.company_id!=null&&x.company_id!==companyId)||calculated.agreed_total_minor!==x.agreed_total_minor||(Object.hasOwn(x,'paid_minor')&&x.paid_minor!==paid)||paid>x.agreed_total_minor||p&&p.payload.currency!==x.currency)fail('V2_CREATION_FINANCIAL_MISMATCH','إجمالي الحجز أو الدفعة لا يطابق التفاصيل.');
  return [...core,...items];
 }
 function prepareDetailEdit(commands,{companyId}={}){
  const bad=()=>fail('V2_INVALID_DETAIL_EDIT_GROUP','عقد تعديل التفاصيل غير صالح.');
  if(!Array.isArray(commands)||commands.length<3||commands.length>102||!UUID.test(companyId||''))bad();
  const core=prepare(commands.filter(c=>c?.entity_type!=='booking_items'),{companyId,strict:false}),b=core.find(c=>c.entity_type==='bookings'),a=core.find(c=>c.entity_type==='booking_audit');
  if(core.length!==2||!b||!a||b.operation!=='upsert'||b.base_version<1||a.operation!=='upsert'||a.base_version!==0)bad();
  const x=b.payload,y=a.payload,amount=n=>Number.isSafeInteger(n)&&n>=0;
  if(Object.keys(x).sort().join('|')!=='agreed_total_minor|amount_minor|company_id|detail_edit_intent|id'||x.id!==b.entity_id||x.company_id!==companyId||x.detail_edit_intent!==1||!amount(x.amount_minor)||x.amount_minor!==x.agreed_total_minor||y.id!==a.entity_id||y.company_id!==companyId||y.booking_id!==b.entity_id||y.action!=='details_edit'||y.pricing_baseline!=='preserve_current_agreement'||!amount(y.previous_total_minor)||y.new_total_minor!==x.agreed_total_minor||y.details_delta_minor!==y.new_total_minor-y.previous_total_minor||typeof y.reason!=='string'||!y.reason.trim()||Array.from(y.reason).length>1000)bad();
  const ops=new Set(core.map(c=>c.op_id.toLowerCase())),ids=new Set(),items=[];
  for(const c of commands.filter(c=>c?.entity_type==='booking_items')){const id=c.entity_id,op=c.op_id,q=c.payload,v=c.base_version;
   if(!UUID.test(id||'')||id!==id.toLowerCase()||!UUID.test(op||'')||op!==op.toLowerCase()||ops.has(op)||ids.has(id)||!Number.isSafeInteger(v)||v<0||!['upsert','delete'].includes(c.operation)||c.operation==='delete'&&v===0||!q||q.id!==id||q.company_id!==companyId||q.booking_id!==b.entity_id)bad();
   if(c.operation==='delete'&&Object.keys(q).sort().join('|')!=='booking_id|company_id|id')bad();
   if(c.operation==='upsert'&&(!['product','addon'].includes(q.item_type)||!UUID.test((q.item_type==='product'?q.product_id:q.addon_id)||'')||!amount(q.total_minor)||!amount(q.unit_price_minor)))bad();
   ops.add(op);ids.add(id);items.push({op_id:op,entity_type:'booking_items',entity_id:id,operation:c.operation,base_version:v,payload:q});
  }
  if(!items.length||items.length>100)bad();return [b,...items,a];
 }
 function validateAcknowledgements(commands,results){
  if(!Array.isArray(results))fail('MISSING_RESULTS','لم يُرجع الخادم قائمة نتائج.');
  const wanted=new Set(commands.map(x=>x.op_id)),seen=new Set();
  for(const row of results){
   const id=String(row?.op_id||row?.id||'');
   if(!wanted.has(id))fail('UNEXPECTED_ACK','استجابة لعملية غير مطلوبة.');
   if(seen.has(id))fail('DUPLICATE_ACK','تكرار نتيجة عملية في استجابة الخادم.');
   seen.add(id);
   const status=String(row?.status||'').toLowerCase();
   if(!['synced','failed','conflict'].includes(status))fail('INVALID_ACK_STATUS','استجابة الخادم لا تتضمن حالة مزامنة موثوقة.');
   if(status==='synced'){
    if(!UUID.test(String(row?.entity_id||''))||String(row.entity_id).toLowerCase()!==String(commands.find(c=>c.op_id===id)?.entity_id||'').toLowerCase())
     fail('INVALID_ACK_IDENTITY','الخادم لم يؤكد معرّف السجل الصحيح.');
    const version=Number(row?.server_version);
    if(!Number.isSafeInteger(version)||version<1)fail('INVALID_ACK_VERSION','الخادم لم يؤكد رقم إصدار صحيحًا.');
   }
  }
  // غياب نتيجة عملية يعالجها محرك المزامنة كفشل قابل لإعادة المحاولة، لا كنجاح.
  return {requested:wanted.size,responded:seen.size,missing:[...wanted].filter(x=>!seen.has(x))};
 }
 return Object.freeze({prepare,prepareCreationDetails,prepareDetailEdit,validateAcknowledgements,MAX_COMMANDS:100,TYPES:[...TYPES],ACTIONS});
});
