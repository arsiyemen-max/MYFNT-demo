/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: واجهات مستودعات الحجز والعميل والإعدادات والسندات.
 * الدوال الأساسية الموجودة: `flush`، `authority`، `audit`.
 * نقطة التكامل: `MyfntRepositories`.
 * آلية العمل والأداء: حالة الذاكرة طبقة عرض/وصول؛ لا تجعلها بديلًا للسجل الدائم عند التحقق المالي.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.0 Step 22B — Repository Authority Cleanup.
   IndexedDB/Query is canonical. state is a synchronous UI compatibility cache only. */
'use strict';
(()=>{
 const clone=value=>typeof structuredClone==='function'?structuredClone(value):JSON.parse(JSON.stringify(value));
 const byId=(list,id)=>list.find(x=>String(x?.id)===String(id))||null;
 // Stage 04: deterministic comparison for serializable entity records (ignores object key ordering).
 const stableValue=value=>{if(Array.isArray(value))return value.map(stableValue);if(value&&typeof value==='object'){const result={};for(const key of Object.keys(value).sort())result[key]=stableValue(value[key]);return result;}return value;};
 const unchanged=(before,after)=>JSON.stringify(stableValue(before))===JSON.stringify(stableValue(after));
 let metricsStartedAt=Date.now();
 const metrics={legacyCacheReads:0,durableReads:0,durableWrites:0,writeFailures:0};
 const pendingWrites=new Set();
 const writeErrors=[];
 const MAX_WRITE_ERRORS=20;
 const durableEntityLocks=new Set();
 const exclusive=async(key,task)=>{if(durableEntityLocks.has(key))throw Error('تجري عملية حفظ أخرى لهذا السجل؛ انتظر اكتمالها.');durableEntityLocks.add(key);try{return await task();}finally{durableEntityLocks.delete(key);}};
 const trackCache=value=>{metrics.legacyCacheReads++;return value;};
 const trackWrite=promise=>{if(!promise||typeof promise.then!=='function')return promise;metrics.durableWrites++;pendingWrites.add(promise);promise.catch(error=>{metrics.writeFailures++;writeErrors.push({at:new Date().toISOString(),message:String(error?.message||error)});if(writeErrors.length>MAX_WRITE_ERRORS)writeErrors.shift();}).finally(()=>pendingWrites.delete(promise));return promise;};
 const durableRecord=(entity,id,operation='update',payload=null)=>trackWrite(Promise.resolve(window.MyfntOffline?.record?.(entity,id,operation,payload)));
 const durableRemove=(entity,id,options)=>trackWrite(Promise.resolve(window.MyfntOffline?.remove?.(entity,id,options)));
 const query=()=>window.MyfntQuery;
 const shadow=(fn,...args)=>{try{if(typeof fn!=='function')return true;const ok=fn(...args);if(ok===false)console.warn('[Myfnt shadow cache] compatibility write skipped; IndexedDB remains authoritative');return ok!==false;}catch(error){console.warn('[Myfnt shadow cache]',error);return false;}};
 const rollbackObject=(target,before)=>{Object.keys(target).forEach(k=>delete target[k]);Object.assign(target,before);};
 const entityRepo=(key,entity)=>Object.freeze({
  all:()=>trackCache(state[key]),
  allCache:()=>state[key],
  snapshot:()=>clone(trackCache(state[key])),
  get:id=>trackCache(byId(state[key],id)),
  getCache:id=>byId(state[key],id),
  exists:id=>Boolean(trackCache(byId(state[key],id))),
  filter:predicate=>trackCache(state[key].filter(predicate)),
  find:predicate=>trackCache(state[key].find(predicate)||null),
  record:(id,operation='update',payload=null)=>durableRecord(entity,id,operation,payload||byId(state[key],id)),
  remove:(id,options)=>durableRemove(entity,id,options)
 });
 // Stage 03: opt-in durable mutations. Legacy synchronous methods remain untouched until callers migrate.
 const mutateEntityDurable=async({key,entity,id,mutator,persist,operation='update'})=>exclusive(entity+':'+id,async()=>{
  const item=byId(state[key],id);if(!item)return null;
  if(typeof mutator!=='function')throw Error('دالة التعديل مطلوبة');
  const before=clone(item),draft=clone(before);
  await mutator(draft);
  if(String(draft.id)!==String(id))throw Error('لا يمكن تغيير معرف السجل أثناء التعديل');
  if(unchanged(before,draft))return item;
  if(typeof window.MyfntOffline?.record!=='function')throw Error('طبقة التخزين الدائم غير جاهزة؛ لم يتم اعتماد التعديل');
  await durableRecord(entity,id,operation,clone(draft));
  rollbackObject(item,draft); // Publish only after durable commit succeeds.
  if(typeof persist==='function')shadow(persist);
  return item;
 });
 const baseBookings=entityRepo('bookings','bookings');
 const baseCustomers=entityRepo('customers','customers');
 const basePayments=entityRepo('receipts','payments');
 const customers=Object.freeze({
  ...baseCustomers,
  indexOf:id=>state.customers.findIndex(x=>String(x?.id)===String(id)),
  mutateDurable:(id,mutator,options={})=>mutateEntityDurable({key:'customers',entity:'customers',id,mutator,persist:options.persist===false?null:()=>window.MyfntCustomers?.save?.(),operation:options.operation||'update'}),
  mutate(id,mutator,{persist=true,sync=true,operation='update'}={}){
   const item=byId(state.customers,id);
   if(!item)return null;
   const before=clone(item);
   mutator?.(item);
   if(persist&&window.MyfntCustomers?.save?.()===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);throw Error('تعذر حفظ العميل محليًا');}
   if(sync)durableRecord('customers',item.id,operation,item);
   return item;
  },
  removeLocal(id,{persist=true}={}){
   const index=state.customers.findIndex(x=>String(x?.id)===String(id));
   if(index<0)return null;
   const [removed]=state.customers.splice(index,1);
   if(persist&&window.MyfntCustomers?.save?.()===false){state.customers.splice(index,0,removed);throw Error('تعذر حفظ حذف العميل محليًا');}
   return removed;
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const previous=state.customers;state.customers=Array.isArray(list)?list:[];
   if(persist&&window.MyfntCustomers?.save?.()===false){state.customers=previous;throw Error('تعذر حفظ دليل العملاء محليًا');}
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});
   return state.customers;
  }
 });
 const payments=Object.freeze({
  ...basePayments,
  indexOf:id=>state.receipts.findIndex(x=>String(x?.id)===String(id)),
  byBooking:bookingId=>state.receipts.filter(x=>String(x?.bookingId)===String(bookingId)),
  activeByBooking:bookingId=>state.receipts.filter(x=>String(x?.bookingId)===String(bookingId)&&x?.status!=='voided'),
  transaction(...args){
   if(!window.MyfntFinance?.transaction)throw Error('وحدة المعاملات المالية غير جاهزة');
   return window.MyfntFinance.transaction(...args);
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const previous=state.receipts;state.receipts=Array.isArray(list)?list:[];
   if(persist&&typeof saveReceipts==='function'&&saveReceipts()===false){state.receipts=previous;throw Error('تعذر حفظ قائمة السندات محليًا');}
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});
   return state.receipts;
  }
 });
 const bookings=Object.freeze({
  ...baseBookings,
  indexOf:id=>state.bookings.findIndex(x=>String(x?.id)===String(id)),
  mutateDurable:(id,mutator,options={})=>mutateEntityDurable({key:'bookings',entity:'bookings',id,mutator,persist:options.persist===false?null:(typeof saveBookings==='function'?saveBookings:null),operation:options.operation||'update'}),
  mutate(id,mutator,{persist=true,sync=true,pending=true,operation='update'}={}){
   const item=byId(state.bookings,id);
   if(!item)return null;
   const before=clone(item);
   mutator?.(item);
   if(persist&&typeof saveBookings==='function'&&saveBookings()===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);throw Error('تعذر حفظ الحجز محليًا');}
   if(pending&&typeof markBookingPending==='function')markBookingPending(item);
   if(sync)durableRecord('bookings',item.id,operation,item);
   return item;
  },
  removeLocal(id,{persist=true}={}){
   const index=state.bookings.findIndex(x=>String(x?.id)===String(id));
   if(index<0)return null;
   const [removed]=state.bookings.splice(index,1);
   if(persist&&typeof saveBookings==='function'&&saveBookings()===false){state.bookings.splice(index,0,removed);throw Error('تعذر حفظ حذف الحجز محليًا');}
   return removed;
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const previous=state.bookings;state.bookings=Array.isArray(list)?list:[];
   if(persist&&typeof saveBookings==='function'&&saveBookings()===false){state.bookings=previous;throw Error('تعذر حفظ قائمة الحجوزات محليًا');}
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});
   return state.bookings;
  }
 });
 const basePackages=entityRepo('packages','booking_packages');
 const packages=Object.freeze({
  ...basePackages,
  indexOf:id=>state.packages.findIndex(x=>String(x?.id)===String(id)),
  mutate(id,mutator,{persist=true,sync=true,operation='update'}={}){
   const item=byId(state.packages,id);if(!item)return null;const before=clone(item);mutator?.(item);
   if(persist&&typeof savePackages==='function'&&savePackages()===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);throw Error('تعذر حفظ الباقة محليًا');}
   if(sync)durableRecord('booking_packages',item.id,operation,item);
   return item;
  },
  async mutateDurable(id,mutator,{persist=true,operation='update'}={}){
   return exclusive('package:'+id,async()=>{
    const item=byId(state.packages,id);if(!item)return null;
    const before=clone(item),draft=clone(before);
    if(typeof mutator!=='function')throw Error('دالة التعديل مطلوبة');
    await mutator(draft);
    if(String(draft.id)!==String(id))throw Error('لا يمكن تغيير معرف الباقة أثناء التعديل');
    if(unchanged(before,draft))return item;
    if(typeof window.MyfntOffline?.record!=='function')throw Error('طبقة التخزين الدائم غير جاهزة');
    const receipt=await durableRecord('booking_packages',id,operation,clone(draft));
    // رقم الباقة يُصدره IndexedDB، وليس النموذج ولا رقم نسخة التطبيق.
    if(!Number.isSafeInteger(receipt?.packageVersion)||receipt.packageVersion<1)throw Error('تعذر تأكيد رقم إصدار الباقة المحفوظ');
    draft.version=receipt.packageVersion;
    draft.localVersion=receipt.localVersion;
    rollbackObject(item,draft);
    if(persist)shadow(typeof savePackages==='function'?savePackages:null);
    return item;
   });
  },
  add(item,{persist=true,sync=true}={}){
   if(!item?.id)throw Error('معرف الباقة مطلوب');
   // RC92: قيد إنشاء باقة جديدة في المستودع المشترك، مع السماح بتعديل الباقات الموجودة.
   const quota=window.MyfntFeatureGate?.checkCount?.('packages_limit',state.packages.length,{delta:1});
   if(quota&&!quota.ok)throw Error('بلغت الحد المسموح للباقات في خطتك الحالية');
   state.packages.push(item);
   if(persist&&typeof savePackages==='function'&&savePackages()===false){state.packages.pop();throw Error('تعذر حفظ الباقة محليًا');}
   if(sync)durableRecord('booking_packages',item.id,'create',item);return item;
  },
  async addDurable(item,{persist=true}={}){
   if(!item?.id)throw Error('معرف السجل مطلوب');
   return exclusive('package:'+item.id,async()=>{
    if(byId(state.packages,item.id))throw Error('معرف السجل موجود بالفعل');
    // العدد لا يستهلك مرتين عند الفشل لأننا نتحقق قبل الالتزام الذري.
    const quota=window.MyfntFeatureGate?.checkCount?.('packages_limit',state.packages.length,{delta:1});
    if(quota&&!quota.ok)throw Error('بلغت الحد المسموح للباقات في خطتك الحالية');
    if(typeof window.MyfntOffline?.record!=='function')throw Error('التخزين الدائم غير جاهز');
    const draft=clone(item);
    const receipt=await durableRecord('booking_packages',item.id,'create',draft);
    if(!Number.isSafeInteger(receipt?.packageVersion)||receipt.packageVersion<1)throw Error('لم يثبت رقم إصدار الباقة الجديدة');
    draft.version=receipt.packageVersion;draft.localVersion=receipt.localVersion;
    state.packages.push(draft);
    if(persist)shadow(typeof savePackages==='function'?savePackages:null);
    return draft;
   });
  },
  removeLocal(id,{persist=true}={}){
   const i=state.packages.findIndex(x=>String(x?.id)===String(id));if(i<0)return null;const [removed]=state.packages.splice(i,1);
   if(persist)shadow(typeof savePackages==='function'?savePackages:null);
   return removed;
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const previous=state.packages;state.packages=Array.isArray(list)?list:[];
   if(persist)shadow(typeof savePackages==='function'?savePackages:null);
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});return state.packages;
  }
 });
 const settings=Object.freeze({
  all:()=>state.settings,
  snapshot:()=>clone(state.settings),
  get(path=''){if(!path)return state.settings;return String(path).split('.').reduce((v,k)=>v?.[k],state.settings);},
  mutate(mutator,{persist=true,sync=false,profileEvent=true}={}){
   // The synchronous legacy mutation must never claim durable persistence.
   // Call mutateDurable and await it for edits that should survive a restart.
   if(persist)throw Error('حفظ إعدادات الشركة يتطلب mutateDurable() وانتظار اكتمال IndexedDB');
   if(window.MyfntPrimaryDevice&&!window.MyfntPrimaryDevice.isPrimary())throw Error('تعديل إعدادات الشركة متاح من الجهاز الرئيسي فقط');
   mutator?.(state.settings);
   if(profileEvent)queueMicrotask(()=>document.dispatchEvent(new Event('ozan:profile-updated')));
   return state.settings;
  },
  async mutateDurable(mutator,{persist=true,profileEvent=true,companyIdentity=false}={}){
   return exclusive('settings',async()=>{
    const scope=window.OzanScope?.read?.();
    const companyId=scope?.companyId;
    if(!companyId)throw Error('تعذر تحديد الشركة؛ سجّل الدخول قبل حفظ الإعدادات.');
    // Read-only or unchanged settings are NOT restricted writes. This must be checked
    // before the primary-device gate, otherwise sync/restore on secondary devices
    // throws even when the settings payload is identical.
    const before=clone(state.settings);
    const draft=clone(before);
    if(typeof mutator==='function')await mutator(draft);
    if(unchanged(before,draft))return state.settings;
    // Recheck authoritative primary status only for a real mutation.
    if(window.MyfntPrimaryDevice&&!window.MyfntPrimaryDevice.isPrimary())throw Error('تعديل إعدادات الشركة متاح من الجهاز الرئيسي فقط');
    if(typeof window.MyfntOffline?.record!=='function')throw Error('طبقة حفظ إعدادات الشركة غير جاهزة');
    if(companyIdentity){
     const userId=scope?.userId;
     if(typeof window.MyfntLocal?.commitCompanyProfile!=='function'||typeof window.MyfntLocal?.ensureWorkspaceIdentity!=='function')throw Error('حفظ الشركة الذري غير جاهز');
     await window.MyfntLocal.ensureWorkspaceIdentity({companyId,userId});
     const saved=await window.MyfntLocal.commitCompanyProfile({companyId,userId,profile:clone(draft)});
     if(saved?.changed)queueMicrotask(()=>document.dispatchEvent(new CustomEvent('myfnt:company-profile-pending',{detail:{companyId}}))); 
    }else{
     await durableRecord('company_settings',companyId,'update',clone(draft));
    }
    // Preserve the settings object identity for UI components retaining references.
    Object.keys(state.settings).forEach(k=>delete state.settings[k]);
    Object.assign(state.settings,draft);
    // Legacy shadow is best-effort and must not undo a successful IndexedDB transaction.
    if(persist){
     try{shadow(typeof saveSettings==='function'?saveSettings:null,{sync:false,profileEvent});}
     catch(e){console.warn('[settings] durable write succeeded but UI shadow failed',e);if(profileEvent)queueMicrotask(()=>document.dispatchEvent(new Event('ozan:profile-updated')));}
    }else if(profileEvent)queueMicrotask(()=>document.dispatchEvent(new Event('ozan:profile-updated')));
    return state.settings;
   });
  },
  mutateLocal(mutator,options={}){return this.mutate(mutator,{...options,persist:false,sync:false});}
 });
 const baseSpecialDays=entityRepo('specialDays','calendar_blocks');
 const specialDays=Object.freeze({
  ...baseSpecialDays,
  indexOf:id=>state.specialDays.findIndex(x=>String(x?.id)===String(id)),
  add(item,{persist=true,sync=true}={}){
   if(!item?.id)throw Error('معرف اليوم المميز مطلوب');state.specialDays.push(item);
   if(persist&&typeof saveSpecialDays==='function'&&saveSpecialDays()===false){state.specialDays.pop();throw Error('تعذر حفظ اليوم المميز محليًا');}
   if(sync)durableRecord('calendar_blocks',item.id,'create',item);return item;
  },
  async addDurable(item,{persist=true}={}){
   if(!item?.id)throw Error('معرف السجل مطلوب');
   return exclusive('calendar_blocks:'+item.id,async()=>{
    if(byId(state.specialDays,item.id))throw Error('معرف السجل موجود بالفعل');
    if(typeof window.MyfntOffline?.record!=='function')throw Error('التخزين الدائم غير جاهز');
    const draft=clone(item);
    const receipt=await durableRecord('calendar_blocks',item.id,'create',draft);
    draft.localVersion=receipt?.localVersion||1;
    state.specialDays.push(draft);
    if(persist)shadow(typeof saveSpecialDays==='function'?saveSpecialDays:null);
    return draft;
   });
  },
  mutate(id,mutator,{persist=true,sync=true,operation='update'}={}){
   const item=byId(state.specialDays,id);if(!item)return null;const before=clone(item);mutator?.(item);
   if(persist&&typeof saveSpecialDays==='function'&&saveSpecialDays()===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);throw Error('تعذر حفظ اليوم المميز محليًا');}
   if(sync)durableRecord('calendar_blocks',item.id,operation,item);return item;
  },
  async mutateDurable(id,mutator,{persist=true,operation='update'}={}){
   return exclusive('calendar_blocks:'+id,async()=>{
    const item=byId(state.specialDays,id);if(!item)return null;
    if(typeof mutator!=='function')throw Error('دالة التعديل مطلوبة');
    const before=clone(item),draft=clone(before);await mutator(draft);
    if(String(draft.id)!==String(id))throw Error('لا يمكن تغيير معرف اليوم المميز');
    if(unchanged(before,draft))return item;
    if(typeof window.MyfntOffline?.record!=='function')throw Error('طبقة التخزين الدائم غير جاهزة');
    const receipt=await durableRecord('calendar_blocks',id,operation,clone(draft));
    draft.localVersion=receipt?.localVersion||Number(before.localVersion||1);
    rollbackObject(item,draft);
    if(persist)shadow(typeof saveSpecialDays==='function'?saveSpecialDays:null);
    return item;
   });
  },
  removeLocal(id,{persist=true}={}){
   const i=state.specialDays.findIndex(x=>String(x?.id)===String(id));if(i<0)return null;const [removed]=state.specialDays.splice(i,1);
   if(persist)shadow(typeof saveSpecialDays==='function'?saveSpecialDays:null);
   return removed;
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const previous=state.specialDays;state.specialDays=Array.isArray(list)?list:[];
   if(persist)shadow(typeof saveSpecialDays==='function'?saveSpecialDays:null);
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});return state.specialDays;
  }
 });
 const alerts=Object.freeze({
  all:()=>Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[],
  snapshot:()=>clone(Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[]),
  get:id=>byId(Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[],id),
  exists:id=>Boolean(byId(Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[],id)),
  add(item,{persist=true,sync=true}={}){
   if(!item?.id)throw Error('معرف قاعدة التنبيه مطلوب');const list=Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:(state.settings.alertTemplates=[]);list.push(item);
   if(persist&&typeof saveSettings==='function'&&saveSettings({sync:false,profileEvent:false})===false){list.pop();throw Error('تعذر حفظ قاعدة التنبيه محليًا');}
   if(sync)durableRecord('alert_rules',item.id,'create',item);return item;
  },
  async addDurable(item,{persist=true}={}){
   if(!item?.id)throw Error('معرف قاعدة التنبيه مطلوب');
   return exclusive('alert_rules:'+item.id,async()=>{
    const list=Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[];
    if(byId(list,item.id))throw Error('قاعدة التنبيه موجودة بالفعل');
    if(typeof window.MyfntOffline?.record!=='function')throw Error('التخزين الدائم غير جاهز');
    const draft=clone(item);
    await durableRecord('alert_rules',item.id,'create',draft);
    if(!Array.isArray(state.settings.alertTemplates))state.settings.alertTemplates=[];
    state.settings.alertTemplates.push(draft);
    if(persist)shadow(typeof saveSettings==='function'?saveSettings:null,{sync:false,profileEvent:false});
    return draft;
   });
  },
  mutate(id,mutator,{persist=true,sync=true}={}){
   const list=Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[];const item=byId(list,id);if(!item)return null;const before=clone(item);mutator?.(item);
   if(persist&&typeof saveSettings==='function'&&saveSettings({sync:false,profileEvent:false})===false){Object.keys(item).forEach(k=>delete item[k]);Object.assign(item,before);throw Error('تعذر حفظ قاعدة التنبيه محليًا');}
   if(sync)durableRecord('alert_rules',item.id,'update',item);return item;
  },
  async mutateDurable(id,mutator,{persist=true}={}){
   return exclusive('alert_rules:'+id,async()=>{
    const list=Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[];
    const item=byId(list,id);if(!item)return null;
    if(typeof mutator!=='function')throw Error('دالة التعديل مطلوبة');
    const before=clone(item),draft=clone(before);await mutator(draft);
    if(String(draft.id)!==String(id))throw Error('لا يمكن تغيير معرف قاعدة التنبيه');
    if(unchanged(before,draft))return item;
    if(typeof window.MyfntOffline?.record!=='function')throw Error('طبقة التخزين الدائم غير جاهزة');
    await durableRecord('alert_rules',id,'update',clone(draft));
    rollbackObject(item,draft);
    if(persist)shadow(typeof saveSettings==='function'?saveSettings:null,{sync:false,profileEvent:false});
    return item;
   });
  },
  removeLocal(id,{persist=true}={}){
   const list=Array.isArray(state.settings.alertTemplates)?state.settings.alertTemplates:[];const i=list.findIndex(x=>String(x?.id)===String(id));if(i<0)return null;const [removed]=list.splice(i,1);
   if(persist)shadow(typeof saveSettings==='function'?saveSettings:null,{sync:false,profileEvent:false});
   return removed;
  },
  replaceLocal(list,{persist=true,reconcile=false}={}){
   const before=state.settings.alertTemplates;state.settings.alertTemplates=Array.isArray(list)?list:[];
   if(persist)shadow(typeof saveSettings==='function'?saveSettings:null,{sync:false,profileEvent:false});
   if(reconcile)window.MyfntOffline?.reconcile?.({reason:'seed',enqueue:false});return state.settings.alertTemplates;
  }
 });
 const durable=Object.freeze({
  bookings:Object.freeze({get:async id=>{metrics.durableReads++;return (await query()?.bookingContext?.(id))?.booking||null;},search:async(term,opts)=>{metrics.durableReads++;return query()?.searchBookings?.(term,opts)||[];},month:async(date,opts)=>{metrics.durableReads++;return query()?.bookingsMonthView?.(date,opts)||[];}}),
  customers:Object.freeze({get:async id=>{metrics.durableReads++;return (await query()?.customerContext?.(id))?.customer||null;},matches:async(term,opts)=>{metrics.durableReads++;return query()?.customerMatches?.(term,opts)||[];},page:async opts=>{metrics.durableReads++;return query()?.customerPage?.(opts)||{items:[],total:0};}}),
  payments:Object.freeze({byBooking:async(id,opts)=>{metrics.durableReads++;return query()?.paymentsByBooking?.(id,opts)||[];},page:async opts=>{metrics.durableReads++;return query()?.paymentPage?.(opts)||{items:[],total:0};},stats:async()=>{metrics.durableReads++;return query()?.paymentStats?.()||null;}})
 });
 async function flush(){const results=await Promise.allSettled([...pendingWrites]);return {pending:pendingWrites.size,...metrics,settled:results.length,rejected:results.filter(r=>r.status==='rejected').length,ok:results.every(r=>r.status==='fulfilled')&&pendingWrites.size===0,errors:writeErrors.slice(-5)};}
 function authority(){return {version:2,domain:'indexeddb',query:'MyfntQuery',uiCache:'state',legacySyncReads:'compatibility-only',writes:'MyfntOffline -> MyfntLocal',apiReadyBoundary:'repository durable namespace + flush'};}
 function audit(){return {healthy:Boolean(window.MyfntLocal&&window.MyfntQuery&&window.MyfntOffline),authority:authority(),metrics:{...metrics,pendingWrites:pendingWrites.size},metricScope:{since:new Date(metricsStartedAt).toISOString(),legacyCacheReads:'counted UI compatibility accesses; not database requests',durableReads:'repository durable wrapper calls only; direct MyfntQuery/IndexedDB calls excluded',durableWrites:'repository wrapper promises only'},capabilities:{durableBookings:Boolean(query()?.bookingContext),durableCustomers:Boolean(query()?.customerContext),durablePayments:Boolean(query()?.paymentPage),flush:true,durableMutationBookings:true,durableMutationCustomers:true},recentWriteErrors:writeErrors.slice(-5)};}
 window.MyfntRepositories=Object.freeze({bookings,customers,packages,payments,settings,specialDays,alerts,durable,flush,authority,audit,resetMetrics:()=>{metricsStartedAt=Date.now();for(const k of Object.keys(metrics))metrics[k]=0;writeErrors.length=0;}});
})();
