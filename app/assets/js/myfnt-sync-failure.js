/* MYFNT RC15 — error taxonomy. One interpretation for queue, notices, health and diagnostics. */
(function(root,factory){'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.MyfntSyncFailure=Object.freeze(api);})(typeof window!=='undefined'?window:null,function(){
 'use strict';
 const titles=Object.freeze({customers:'العملاء',bookings:'الحجوزات',payments:'الحركات والسندات',booking_audit:'سجلات الحجوزات',payment_audit:'سجلات الحركات',company_settings:'إعدادات الشركة',booking_packages:'الباقات',booking_types:'أنواع الحجوزات',company_cashboxes:'الصناديق',alert_rules:'قواعد التنبيه',calendar_blocks:'الأيام المميزة',sms_templates:'قوالب الرسائل',sms_approvals:'اعتماد الرسائل',products:'الأصناف',addons:'الإضافات',booking_items:'تفاصيل الحجوزات'});
 const map=Object.freeze({
  CATALOG_EPOCH_MISMATCH:['جيل الكتالوج مختلف','راجع جيل المزامنة مع الإدارة. لا تصفر المؤشر.','catalog'],
  CATALOG_HISTORY_MISSING:['سجل الكتالوج يحتاج استعادة','اترك محرك الكتالوج يتحقق من اللقطة ويحمي المسودات.','catalog'],
  CATALOG_PRODUCT_DATE_OCCUPIED:['الصنف غير متاح في الموعد','راجع الموعد أو الصنف من تفاصيل الحجز.','catalog'],
  CATALOG_REFERENCE_INACTIVE:['مرجع الكتالوج محذوف أو معطل','راجع المرجع التاريخي والمعاملة كاملة؛ لا تحذف السند أو التفاصيل تلقائيًا.','catalog'],
  CATALOG_REFERENCE_NOT_FOUND:['مرجع الكتالوج غير متاح','راجع الصنف أو الإضافة والحجز المرتبط دون حذف الأدلة.','catalog'],
  CATALOG_PENDING_UNCERTAIN:['عملية كتالوج غير محسومة','افتح مراجعة مزامنة الكتالوج؛ لا تستخدم تسوية السندات.','catalog'],

  ACK_NUMBER_OCCUPIED:['السند معتمد — ينتظر تثبيت الرقم','سيُثبت الإقرار نفسه تلقائيًا عند تحرير الرقم؛ لا تُعد إصدار السند.','identity'],
  ACK_NUMBER_REVIEW_REQUIRED:['رقم السند يحتاج مراجعة','العملية وإقرارها محفوظان؛ راجع الرقم دون تغيير المبلغ.','identity'],
  ACK_LOCAL_COMMIT_FAILED:['تعذر تثبيت إقرار الخادم محليًا','سيعيد النظام تثبيت الإقرار دون تكرار السند.','database'],
  LOCAL_STORAGE_UNAVAILABLE:['التخزين المحلي غير متاح مؤقتًا','أعد فتح التطبيق دون مسح بيانات الموقع.','database'],
  PULL_BUSINESS_NUMBER_COLLISION:['رقم تجاري متكرر — تم عزل السجل','حُفظ التغيير المتعارض في قائمة المراجعة، وتستمر مزامنة بقية البيانات تلقائيًا؛ لا يُغير UUID أو رصيد مالي.', 'identity'],
  PULL_DEPENDENCY_DEFERRED:['سجل تابع مؤجل مؤقتًا','تحديث الحجز أو السند ينتظر مرجعه المتعارض فقط، وتبقى بقية التغييرات مستمرة.', 'dependency'],
  BUSINESS_NUMBER_ALLOCATION_EXHAUSTED:['تعذر تخصيص رقم تجاري','وصل نظام الترقيم إلى حد حماية؛ لم تُحذف أي بيانات. راجع مسؤول النظام.', 'identity'],
  INVALID_BUSINESS_NUMBER:['رقم العميل أو الحجز غير صالح','تحقق من الرقم المعروض؛ لا تغيّر UUID أو روابط السندات.', 'validation'],
  DB_CONSTRAINT:['رفضت قاعدة البيانات رقمًا أو علاقة مكررة','البيانات المحلية محفوظة. راجع رقم العميل أو الحجز والروابط، ولا تحذف الفهرس الفريد.', 'database'],
  PACKAGE_DATE_OCCUPIED:['الموعد محجوز بالفعل لهذه الباقة','سبق اعتماد حجز آخر في هذا اليوم لباقتك التي تمنع التكرار. لم يُحذف الحجز المحلي؛ راجع اليوم أو الباقة قبل إعادة الإرسال.','calendar'],
  AUDIT_PARENT_NOT_FOUND:['سجل التعديل ينتظر السند الأصلي','لم يعتمد Laravel السند أو الحجز المرتبط. راجع العملية الأصلية أولًا ولا تنشئ سندًا بديلًا.','dependency'],
  INVALID_PAYMENT_CLASSIFICATION:['تصنيف مالي غير معروف','راجع نوع السند وأكواد التصنيف قبل إعادة الاعتماد.','finance'],
  PAYMENT_CLASSIFICATION_MISMATCH:['تعارض في تصنيف السند','راجع تصنيف السند في السجل ولا تعدل الرصيد يدويًا.','finance'],
  INVALID_PAYMENT_DIRECTION:['اتجاه الحركة غير مطابق لنوعها','راجع نوع القبض أو الصرف.','finance'],
  INVALID_SECURITY_SETTLEMENT_METHOD:['طريقة تسوية التأمين غير صحيحة','تسوية التأمين الداخلية ليست قبضًا نقديًا جديدًا.','finance'],
  SECURITY_SETTLEMENT_EXCEEDS_AVAILABLE:['تسوية التأمين تتجاوز المحتجز','راجع التأمين المحتجز والحركات المعتمدة قبل التسوية.','finance'],
  INVALID_BOOKING_BALANCE:['الرصيد لا يسمح بهذه الحركة','يقارن Laravel إجمالي الحجز بالسندات المعتمدة. راجع الحجز والدفعات؛ لا تعدّل الأرصدة يدويًا.','finance'],
  REFUND_REQUIRED_BEFORE_CANCELLATION:['الإلغاء يحتاج تسوية المدفوعات','اختر قرارًا محاسبيًا موثقًا عبر الخادم قبل الإلغاء.','finance'],
  SMS_PHONE_REQUIRED:['رسالة دون هاتف صحيح','صحح رقم المستلم قبل المزامنة، أو راجع السجل غير المرسل؛ لن يرسل النظام تلقائيًا.','adoption'],
  CUSTOMER_NOT_FOUND:['العميل غير موجود على الخادم','يلزم إقرار مزامنة العميل المرتبط أولًا. تحقق من معرّفه والشركة.','dependency'],
  BOOKING_NOT_FOUND:['الحجز غير موجود على الخادم','يلزم إقرار مزامنة الحجز المرتبط قبل السند أو سجل التعديل.','dependency'],
  PACKAGE_NOT_FOUND:['الباقة غير موجودة على الخادم','تحقق من أن الباقة تخص الشركة وتم اعتمادها قبل الحجز.','dependency'],
  INVALID_CASHBOX:['الصندوق غير صالح','تأكد أن الصندوق مرتبط بالشركة وأن عملته تطابق الحركة.','finance'],
  VERSION_CONFLICT:['تعارض إصدار السجل','هناك إصدار أحدث على الخادم؛ راجع الفرق قبل اختيار النسخة المعتمدة.','conflict'],
  CONFLICT:['تعارض بين النسختين','النسخة المحلية محفوظة. راجع اختلاف الإصدار قبل المصالحة.','conflict'],
  OP_ID_REUSED:['معرف العملية مستخدم سابقًا','لا تعيد إصدار معرف العملية نفسه بمحتوى مختلف.','identity'],
  INVALID_COMMAND:['أمر المزامنة غير صالح','تحقق من UUID والبيانات المطلوبة للإرسال.','validation'],
  INVALID_OPERATION_OR_TENANT:['العملية أو الشركة غير متطابقة','تأكد من الجلسة وهوية الشركة قبل إعادة المحاولة.','identity'],
  COMPANY_MISMATCH:['هوية الشركة غير متطابقة','لا تُنقل بيانات شركة إلى أخرى تلقائيًا.','identity'],
  PROFILE_VERSION_CONFLICT:['إعدادات الشركة تغيرت على الخادم','قارن التعديل المحلي مع الإصدار الحالي قبل الحفظ.','conflict'],
  PRIMARY_DEVICE_REQUIRED:['الجهاز غير رئيسي','هذه العملية تحتاج الجهاز الرئيسي المعتمد في Laravel.','permission'],
  PERMISSION_DENIED:['ليس لديك إذن لهذه العملية','تحقق من الجلسة وصلاحية الجهاز.','permission'],
  SYNC_NOT_ENABLED:['المزامنة معطلة على الخادم','افحص أعلام المزامنة للشركة والخادم.','configuration'],
  COMPANY_SYNC_DISABLED:['مزامنة الشركة معطلة','افحص إعداد sync_mode في الشركة.','configuration'],
  ADOPTION_VERSION_CONFLICT:['تعارض في اعتماد سجل محلي','راجع إصدار السجل المحلي والسجل الموجود على الخادم.','conflict'],
  ADOPTION_SERVER_RECORD_CHANGED:['تغير سجل أثناء الاعتماد','يجب إعادة قراءة النسخة الخادمية قبل الاعتماد.','conflict'],
  EXISTING_SERVER_ROW_REQUIRES_RECONCILIATION:['السجل موجود على الخادم بقيم مختلفة','قارن الطرفين؛ لا تستبدل السجل بلا مراجعة.','conflict'],
  ADOPTION_FINGERPRINT_MISMATCH:['بصمة الاعتماد غير صحيحة','تحقق من تجزئة البيانات الأصلية قبل إعادة الاعتماد.','identity'],
  ADOPTION_DB_CONSTRAINT:['تعارض قيد في قاعدة البيانات','تحقق من العلاقات والمفاتيح الفريدة دون حذف سجلات.','database'],
  API_ERROR:['فشل طلب الخادم','اطلع على حالة HTTP ورمز الاستجابة قبل إعادة الطلب.','network'],
  ADOPTION_API_ERROR:['تعذر اعتماد البيانات المحلية','افحص رد Laravel وسبب رفض الدفعة؛ النسخة المحلية محفوظة.','adoption'],
  TRANSPORT_DISABLED:['موصل المزامنة غير متاح','تحقق من اتصال Laravel والجلسة الموثقة.','network'],
  ADOPTION_API_UNAVAILABLE:['واجهة الاعتماد غير متاحة','تحقق من مسار الاعتماد في Laravel.', 'network'],
  ADOPTION_FAILED:['فشل اعتماد سجل محلي','راجع سبب رفض الدفعة على Laravel؛ لا تستبدل السجل.', 'adoption'],
  ADOPTION_SERVER_ERROR:['خطأ داخلي في خدمة اعتماد البيانات','تم إيقاف إعادة المحاولة المتكررة؛ راجع سجل Laravel باستخدام معرف الحادثة، مع بقاء البيانات المحلية محفوظة.','server'],
  ADOPTION_DB_UNAVAILABLE:['تعذر اتصال اعتماد البيانات بقاعدة MySQL','أعد المحاولة بعد عودة الخدمة، لا تحذف السجلات.', 'network'],
  ADOPTION_COUNT_MISMATCH:['أعداد الاعتماد لا تتطابق','راجع الجداول ودفعات الاعتماد قبل الإغلاق.', 'adoption'],
  MISSING_ACK:['لم يؤكد الخادم عملية المزامنة','ستعاد محاولة الإقرار بنفس معرف العملية.', 'network'],
  NETWORK_ERROR:['انقطع اتصال الخادم','سيعاد الإرسال تلقائيًا مع الاحتفاظ برقم العملية نفسه.','network'],
  REQUEST_TIMEOUT:['انتهت مهلة الاتصال','قد يكون الخادم نفذ العملية؛ يجب إعادة طلب الإقرار بنفس op_id.','network']
 });
 const safe=s=>String(s??'').replace(/[\r\n\t]+/g,' ').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').replace(/\b(?:password|access_token|api_key|secret|authorization)\s*[:=]\s*\S+/gi,'[redacted]').slice(0,160);
 function describe(value={}){
  const v=typeof value==='string'?{code:value}:value||{};
  const code=safe(v.code||v.last_error_code||v.error_code||v.error?.code||(/^[A-Z][A-Z0-9_]+$/.test(String(v.last_error||''))?v.last_error:'UNKNOWN'));
  const m=map[code],http=Number(v.http_status??v.last_http_status??v.status??0);
  const category=m?.[2]==='conflict'?'conflict':http===409?'conflict':http===401?'authentication':http===403?'permission':http===429?'rate-limit':http===408||http>=500?'network':m?.[2]||(http===422?'validation':'unknown');
  const title=m?.[0]||(http===429?'طلبات كثيرة مؤقتًا':http>=500?'خطأ خادمي مؤقت':'تعذرت مزامنة السجل');
  const baseSolution=m?.[1]||(http===429?'انتظر مهلة الخادم ثم ستُعاد المحاولة.':http>=500||http===0?'تحقق من الاتصال وسيعاد الطلب بنفس المعرف.':'راجع سبب الرفض داخل السجل.');
  const diffFields=Array.isArray(v.diffFields||v.last_diff_fields)?(v.diffFields||v.last_diff_fields).map(x=>safe(x)).filter(Boolean).slice(0,12):[];
  const solution=diffFields.length?baseSolution+' الحقول المختلفة: '+diffFields.join('، '):baseSolution;
  return {code,title,solution,category,table:safe(v.entity_type||v.table||''),tableLabel:titles[v.entity_type||v.table]||safe(v.entity_type||v.table||'بيانات أخرى'),httpStatus:http||null,
    retryable:v.retryable!==false,temporary:v.retryable!==false&&(['network','rate-limit'].includes(category)||http===408),detail:m?m[0]:(safe(v.last_error||v.message||v.error)||title),dependency:(v.dependency||v.last_dependency)&&typeof (v.dependency||v.last_dependency)==='object'?{entity_type:safe((v.dependency||v.last_dependency).entity_type),entity_id:safe((v.dependency||v.last_dependency).entity_id)}:null};
 }
 function summary(rows){const groups={};for(const row of rows||[]){const type=String(row.entity_type||'other'),g=groups[type]||(groups[type]={label:titles[type]||type,total:0,pending:0,sending:0,failed:0,conflict:0,review_held:0,lastIssue:null});g.total++;if(Object.hasOwn(g,row.status))g[row.status]++;if(['failed','conflict','review_held'].includes(row.status))g.lastIssue=describe(row);}return groups;}
 return {describe,summary,titles};
});
