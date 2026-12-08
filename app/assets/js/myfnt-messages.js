/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: قوالب الرسائل وجدولتها وتسجيل إرسالها.
 * الدوال الأساسية الموجودة: `withMutationLock`، `ensureLoaded`، `persist`، `scheduledEpoch`، `canSend`.
 * نقطة التكامل: `MyfntMessages`.
 * آلية العمل والأداء: يجب منع الإرسال المكرر والاعتماد على القناة المحددة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.6 — approval-safe, quiet-hours-aware SMS outbox + message log. */
'use strict';
(()=>{
 const PAGE_SIZE=25;
 let page=1,query='',statusFilter='all',rowsCache=[],loaded=false,loading=null,flushing=false,searchTimer=null,loadedKey='',loadGeneration=0;
 const currentScope=()=>({...window.OzanScope?.read?.()});
 const scopeMatches=s=>{const a=currentScope();return Boolean(s?.companyId&&s?.userId&&s.companyId===a.companyId&&s.userId===a.userId&&String(s.sessionId||'')===String(a.sessionId||''));};
 const workspaceKey=()=>{const s=window.OzanScope?.read?.();return s?.companyId&&s?.userId?`${s.userId}:${s.companyId}`:''};
 const inFlight=new Set();
 const mutationInFlight=new Set();
 let serverSmsStatus=null,serverSmsStatusScope='';
 // RC35: when a previously blocked SMS is reviewed on Laravel, reconcile the
 // LOCAL view from MySQL. Read-only GET; never resend or adjust wallet balance.
 async function reconcileAcceptedFromServer(scope,session=currentScope()){
  await ensureLoaded();if(!scopeMatches(session))return;
  if(scope!==workspaceKey()||!scopeMatches(session))return;
  const blocked=rowsCache.filter(x=>!x.historical_import&&['blocked','sending'].includes(x.status)&&backgroundChannel(x.channel)==='sms'&&(x.serverMessageId||x.idempotencyKey));
  if(!blocked.length)return;
  // Query exact server IDs first: a message older than page 1 must not remain
  // blocked forever after the gateway's durable acceptance evidence is found.
  // Limit each query to avoid unbounded API or database load.
  const ids=[...new Set(blocked.map(x=>String(x.serverMessageId||'')).filter(x=>/^[0-9a-f-]{36}$/i.test(x)))];
  const records=[];
  for(let i=0;i<ids.length;i+=25){
   if(scope!==workspaceKey()||!scopeMatches(session))return;
   const qs=ids.slice(i,i+25).map(id=>'ids%5B%5D='+encodeURIComponent(id)).join('&');
   const result=await window.OzanApi.request('/sms/messages?'+qs,{method:'GET'});
   if(!result?.ok||scope!==workspaceKey()||!scopeMatches(session))return;
   if(Array.isArray(result.messages?.data))records.push(...result.messages.data);
  }
  // Legacy local rows may only have idempotency_key; use the latest bounded
  // server page as a fallback without guessing a server message identity.
  if(blocked.some(x=>!x.serverMessageId)){
   const result=await window.OzanApi.request('/sms/messages',{method:'GET'});
   if(!result?.ok||scope!==workspaceKey()||!scopeMatches(session))return;
   if(Array.isArray(result.messages?.data))records.push(...result.messages.data);
  }
  const byId=new Map(records.map(x=>[String(x.id),x]));
  for(const row of blocked){
   if(scope!==workspaceKey()||!scopeMatches(session))return;
   const item=row.serverMessageId?byId.get(String(row.serverMessageId)):
    records.find(x=>x.idempotency_key===row.idempotencyKey&&String(x.body)===String(row.message));
   if(!item||!['accepted','sent','delivered'].includes(item.status)||item.idempotency_key&&item.idempotency_key!==row.idempotencyKey||item.body!=null&&String(item.body)!==String(row.message))continue;
   // Provider acceptance is NOT handset delivery; do not resend or debit.
   const next={...row,status:'sent',serverMessageId:item.id,providerId:item.provider_id||'',
    deliveryStatus:item.status,dispatchUncertain:false,sentAt:item.sent_at||row.sentAt||item.updated_at||'',error:'',updatedAt:new Date().toISOString()};
   try{await persist(next,session,row);}catch(e){if(String(e?.message||e).includes('SMS_STALE_WRITE'))continue;throw e;}
   document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...next}}}));
  }
  renderIfOpen();
 }
 async function refreshServerSmsStatus(){const scope=workspaceKey(),session=currentScope();if(!scope||!navigator.onLine||!window.OzanApi?.request)return null;const result=await window.OzanApi.request('/sms/status',{method:'GET'});if(workspaceKey()!==scope||!scopeMatches(session))return null;if(result.ok){serverSmsStatus=result;serverSmsStatusScope=scope;renderIfOpen();try{await reconcileAcceptedFromServer(scope,session);}catch(_){/* لا تمنع ظهور الرصيد عند فشل القراءة */}}return result;}

 async function withMutationLock(id,fn){const key=workspaceKey()+":"+String(id);if(mutationInFlight.has(key))throw Error("هذه الرسالة قيد المعالجة بالفعل، انتظر اكتمال العملية");mutationInFlight.add(key);try{return await fn();}finally{mutationInFlight.delete(key);}}
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const repo=name=>window.MyfntRepositories?.[name];
 const all=()=>loaded&&loadedKey===workspaceKey()?rowsCache.slice():[];
 const sortRows=()=>rowsCache.sort((a,b)=>String(b.createdAt||b.created_at||'').localeCompare(String(a.createdAt||a.created_at||'')));
 const upsertCache=row=>{const i=rowsCache.findIndex(x=>x.id===row.id);if(i>=0)rowsCache[i]=row;else rowsCache.push(row);sortRows();return row;};
 async function ensureLoaded(){const key=workspaceKey();if(!key)throw Error('يجب تسجيل الدخول لقراءة سجل الرسائل');if(loadedKey!==key){rowsCache=[];loaded=false;loadedKey=key;loading=null;}if(loaded)return rowsCache;if(loading)return loading;if(typeof window.MyfntLocal?.listSmsMessages!=='function')throw Error('مستودع الرسائل غير متاح');const generation=loadGeneration,scope=currentScope();const task=window.MyfntLocal.listSmsMessages().then(records=>{if(generation!==loadGeneration||workspaceKey()!==key||!scopeMatches(scope))return [];if(!Array.isArray(records))throw Error('استجابة سجل الرسائل غير صالحة');rowsCache=records;sortRows();loaded=true;return rowsCache;}).finally(()=>{if(loading===task)loading=null;});loading=task;return task;}
 async function persist(row,expectedScope=currentScope(),expected=rowsCache.find(x=>x.id===row.id)||null){const key=workspaceKey();if(!scopeMatches(expectedScope))throw Error('SMS_SCOPE_CHANGED');if(!key||key!==loadedKey)throw Error('تغير حساب الشركة؛ أعِد فتح سجل الرسائل');if(typeof window.MyfntLocal?.saveSmsMessage!=='function')throw Error('تعذر الوصول إلى تخزين الرسائل');try{await window.MyfntLocal.saveSmsMessage(row,{expected,scope:expectedScope});}catch(e){if(/SMS_STALE_WRITE|SMS_TERMINAL_STATE|SMS_HISTORY_IMMUTABLE/.test(String(e?.message||e))&&scopeMatches(expectedScope)){loadGeneration++;loaded=false;loading=null;rowsCache=[];}throw e;}if(workspaceKey()!==key||!scopeMatches(expectedScope))throw Error('تغير حساب الشركة أثناء الحفظ؛ أعد تحميل البيانات');upsertCache(row);return row;}
 const normalizePhone=p=>window.MyfntPhone?.digits?.(p)||String(p||'').replace(/\D/g,'');
 const displayPhone=p=>window.MyfntPhone?.display?.(p)||String(p||'');
 const receiptFor=row=>row?.receiptId?repo('payments')?.get?.(row.receiptId):null;
 const tagFor=row=>String(row?.tag||'').trim()||window.MyfntMovementCategories?.displayTag?.(receiptFor(row))||window.MyfntSecurityDepositPolicy?.tagLabel?.(row?.tagCode)||'';
 const tagToneFor=row=>window.MyfntMovementCategories?.tone?.(receiptFor(row)||{tag:row?.tag,tag_code:row?.tagCode,direction:row?.direction})||'neutral';
 const quotaLimit=v=>v===null||v===undefined||v===-1?Infinity:Number(v);
 const currentPlan=()=>window.MyfntPlans?.companyCode?.()||'ULTRA';
 const staggerSeconds=()=>Math.max(5,Number(window.MyfntCommunicationPolicy?.policy?.().staggerSeconds||12));
 function scheduledEpoch({urgent=false,ordinal=0}={}){const fn=window.MyfntCommunicationPolicy?.nextDeliverySlot;if(typeof fn==='function')return Number(fn({urgent,ordinal,now:Date.now()}))||Date.now();return Date.now()+Math.max(0,ordinal)*staggerSeconds()*1000;}
 function canSend(){const plans=window.MyfntPlans,code=currentPlan(),annual=quotaLimit(plans?.limit?.('sms_annual_limit',code)),monthly=quotaLimit(plans?.limit?.('sms_monthly_limit',code)),now=new Date(),sent=all().filter(x=>x.status==='sent'),usedAnnual=sent.filter(x=>new Date(x.sentAt||x.createdAt).getFullYear()===now.getFullYear()).length,usedMonthly=sent.filter(x=>{const d=new Date(x.sentAt||x.createdAt);return d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()}).length;if(Number.isFinite(monthly)&&monthly>=0&&usedMonthly>=monthly)return {ok:false,reason:'تم استهلاك رصيد SMS الشهري للخطة'};if(Number.isFinite(annual)&&annual>=0&&usedAnnual>=annual)return {ok:false,reason:'تم استهلاك رصيد SMS السنوي للخطة'};return {ok:true};}
 function canReserve(deliveryAt){const plans=window.MyfntPlans,code=currentPlan(),annual=quotaLimit(plans?.limit?.('sms_annual_limit',code)),monthly=quotaLimit(plans?.limit?.('sms_monthly_limit',code)),when=new Date(deliveryAt||Date.now()),active=all().filter(x=>!['failed','blocked','cancelled','imported_local'].includes(x.status));const usedAnnual=active.filter(x=>{const d=new Date(x.sentAt||x.scheduledAt||x.createdAt);return d.getFullYear()===when.getFullYear()}).length,usedMonthly=active.filter(x=>{const d=new Date(x.sentAt||x.scheduledAt||x.createdAt);return d.getFullYear()===when.getFullYear()&&d.getMonth()===when.getMonth()}).length;if(Number.isFinite(monthly)&&monthly>=0&&usedMonthly>=monthly)return {ok:false,reason:'لا يمكن حجز رسالة جديدة: بلغ حد SMS الشهري للخطة'};if(Number.isFinite(annual)&&annual>=0&&usedAnnual>=annual)return {ok:false,reason:'لا يمكن حجز رسالة جديدة: بلغ حد SMS السنوي للخطة'};return {ok:true};}
 const templateBooking=b=>`تم تأكيد حجزك رقم ${b.bookingNo||b.id} بتاريخ ${b.date||''}. ${window.OzanAuth?.data?.companies?.find?.(c=>c.id===window.OzanScope?.read?.()?.companyId)?.name||'Myfnt'}`.slice(0,160);
 const templatePayment=(b,r)=>{const label=window.MyfntMovementCategories?.displayTag?.(r)||'دفعة';const separate=(window.MyfntSecurityDepositPolicy?.kind?.(r)||'booking')!=='booking';return `تم تسجيل ${label} بمبلغ ${Number(r.amount||0).toLocaleString('en-US')} للحجز رقم ${b.bookingNo||b.id}.${separate?' حركة مستقلة عن مدفوع الحجز.':` المتبقي ${Math.max(0,Number(b.amount||0)-Number(b.paid||0)).toLocaleString('en-US')}.`}`.slice(0,160);};
 async function mirror(row){return persist(row);}
 // Channel guard: old rows without a channel are SMS. No fallback from WhatsApp API to SMS.
 async function transport(row,scope){if(!scopeMatches(scope))throw Error('SMS_SCOPE_CHANGED');const channel=String(row.channel??'sms').trim().toLowerCase();if(channel!=='sms')return {status:'blocked',error:'قناة الإرسال الخلفي غير مفعلة؛ لم يُرسل الطلب ولم يُخصم رصيد SMS'};const when=Date.parse(row.scheduledAt||'');if(Number.isFinite(when)&&Date.now()<when)return {status:'scheduled',error:`مجدولة في ${formatDate(row.scheduledAt)}`};if(!navigator.onLine)return {status:'queued',error:'بانتظار عودة الإنترنت'};if(row.consentConfirmed!==true)return {status:'blocked',error:'يلزم تأكيد موافقة المستلم قبل الإرسال من خادم Laravel'};
  if(!window.OzanApi?.request)return {status:'queued',error:'Laravel API غير جاهز'};
  if(!String(row.idempotencyKey||'').trim())return {status:'blocked',error:'مفتاح منع تكرار الرسالة مفقود'};
  if(scope.demo!==true&&window.MyfntPrimaryDevice?.isPrimary?.()!==true)return {status:'blocked',error:'إرسال SMS متاح للجهاز الرئيسي المعتمد فقط'};
  // لا تحول الرقم اليمني المحلي (9 أرقام) إلى دولة خاطئة مثل +777...؛ PHP هو مصدر حقيقة E.164.
  const raw=normalizePhone(row.phone);const localYemen=/^(?:7\d{8}|07\d{8}|9677\d{8})$/.test(raw);
  const internationalPrefix=/^00[1-9]\d{7,14}$/.test(raw);
  const phone=localYemen||internationalPrefix?raw:(/^[1-9]\d{7,14}$/.test(raw)?'+'+raw:'');
  if(!phone)return {status:'failed',error:'رقم هاتف المستلم غير صالح وفق صيغة E.164'};
  const out=await window.OzanApi.request('/sms/messages',{body:{phone_e164:phone,body:row.message,idempotency_key:row.idempotencyKey,consent_confirmed:true}});
  if(out.ok&&(out.delivery_status==='sent'||out.delivery_status==='accepted'||out.delivery_status==='delivered'))return {status:'sent',providerId:out.provider_id||'',serverMessageId:out.message_id||'',smsUnits:Number(out.sms_units)||undefined,sentAt:new Date().toISOString(),error:''};
   if(out.code==='INSUFFICIENT_SMS_BALANCE'||out.code==='COMPANY_WALLET_NOT_FOUND')return {status:'blocked',error:'رصيد رسائل الشركة غير كافٍ؛ اطلب إضافة رصيد من لوحة الإدارة، ثم أعد المحاولة يدويًا'};
   if(out.code==='SMS_PROVIDER_NOT_CONFIGURED')return {status:'blocked',error:'بوابة SMS المركزية غير مفعلة أو بياناتها غير مكتملة في لوحة الإدارة'};
   if(out.code==='SMS_INVALID_PHONE'||out.code==='HTTP_422'&&out.errors?.phone_e164)return {status:'failed',error:'رقم المستلم غير صالح؛ راجع رقم العميل قبل إعادة الطلب'};
   if(out.code==='SMS_PROVIDER_REJECTED')return {status:'failed',serverMessageId:out.message_id||'',error:'رفضت بوابة ARSI الطلب؛ راجع سجل البوابة في لوحة الإدارة قبل أي محاولة جديدة'};
   if(out.code==='SMS_IDEMPOTENCY_MISMATCH')return {status:'blocked',error:'مفتاح الإرسال مستخدم لمحتوى مختلف؛ راجع السجل ولا تُكرر الإرسال'};
  if(out.code==='SMS_PROVIDER_UNCONFIRMED'||out.delivery_status==='provider_unconfirmed')return {status:'blocked',dispatchUncertain:true,serverMessageId:out.message_id||'',error:'نتيجة البوابة غير مؤكدة؛ يلزم مراجعة الخادم، لا تعِد الإرسال تلقائيًا'};
  if(out.code==='NETWORK_ERROR'||out.code==='REQUEST_TIMEOUT')return {status:'blocked',dispatchUncertain:true,error:'نتيجة الشبكة غير مؤكدة؛ تحقق من سجل Laravel قبل إعادة المحاولة'};
  if(out.status===401)return {status:'blocked',error:'انتهت الجلسة؛ سجل الدخول مجددًا'};
  return {status:'failed',error:out.message||out.code||'رفض خادم Laravel طلب الإرسال'};}
 function backgroundChannel(value){const channel=String(value??'sms').trim().toLowerCase();if(!['sms','whatsapp_api'].includes(channel))throw Error('قناة الرسالة الخلفية غير صالحة');return channel;}
 async function createRequest({channel='sms',kind='custom',eventCode='',booking=null,receipt=null,recipient=null,message='',idempotencyKey,target=null,requiresApproval=true,scheduledAt='',urgent=false,immediate=false,ruleId='',ruleApprovalId=''}){
  const session=currentScope();channel=backgroundChannel(channel);await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');const phone=normalizePhone(recipient?.phone||booking?.phone||'');if(!phone)return null;let rows=all();const existing=rows.find(x=>x.idempotencyKey===idempotencyKey);if(existing){if(backgroundChannel(existing.channel)!==channel)throw Error('مفتاح الرسالة مرتبط بقناة أخرى');return existing;}
  // WhatsApp is retained only as a pending draft; until the provider is wired,
  // never approve it into the SMS dispatch queue or reserve SMS units.
  if(channel!=='sms')requiresApproval=true;
  const delivery=scheduledAt||new Date(scheduledEpoch({urgent})).toISOString(),future=Date.parse(delivery)>Date.now()+1000,reserve={ok:true},approvalRequired=requiresApproval!==false; // الرصيد الحقيقي تتحقق منه sms_wallets لدى Laravel؛ حساب الخطة المحلي للعرض فقط
  let row={id:crypto.randomUUID(),idempotencyKey,channel,kind,eventCode:eventCode||kind,bookingId:booking?.id||target?.bookingId||'',bookingNo:booking?.bookingNo||'',receiptId:receipt?.id||target?.id||'',receiptNo:receipt?.receiptNo||'',tag:window.MyfntMovementCategories?.displayTag?.(receipt)||'',tagCode:receipt?.tag_code||'',phone,clientName:recipient?.name||booking?.name||'',recipientKind:recipient?.kind||'client',recipientUserId:recipient?.userId||'',recipientRole:recipient?.role||'',message:String(message||'').slice(0,640),status:reserve.ok?(approvalRequired?'approval_required':future?'scheduled':'queued'):'blocked',requiresApproval:approvalRequired,approvalStatus:approvalRequired?'pending':'not_required',approvedAt:'',approvedBy:'',ruleId:String(ruleId||''),ruleApprovalId:String(ruleApprovalId||''),target:target||null,urgent:!!urgent,immediate:!!immediate,scheduledAt:delivery,attempts:0,plan:currentPlan(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),error:reserve.ok?(approvalRequired?'بانتظار الموافقة على الإرسال':future?'مجدولة حتى يحين وقتها':(!navigator.onLine?'بانتظار عودة الإنترنت':'بانتظار الإرسال')):reserve.reason};
  await persist(row,session,null);renderIfOpen();document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...row}}}));if(!approvalRequired&&immediate&&reserve.ok&&!future&&navigator.onLine)row=await attempt(row.id,{silent:true})||row;return row;
 }
 async function create({kind,booking,receipt=null,message,idempotencyKey}){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');if(!booking?.phone)return null;let rows=all();const existing=rows.find(x=>x.idempotencyKey===idempotencyKey);if(existing)return existing;let row={id:crypto.randomUUID(),idempotencyKey,kind,bookingId:booking.id,bookingNo:booking.bookingNo||'',receiptId:receipt?.id||'',receiptNo:receipt?.receiptNo||'',tag:window.MyfntMovementCategories?.displayTag?.(receipt)||'',tagCode:receipt?.tag_code||'',phone:normalizePhone(booking.phone),clientName:booking.name||'',message,status:'created',attempts:0,plan:currentPlan(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),error:''};await persist(row,session,null);row=await attempt(row.id,{silent:true})||row;renderIfOpen();document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...row}}}));return row;}
 async function attempt(id,{silent=false}={}){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))return null;let i=rowsCache.findIndex(x=>x.id===id);if(i<0)return null;const original=rowsCache[i];let row={...original};if(row.dispatchUncertain===true||/نتيجة.*غير مؤكدة/.test(String(row.error||''))||row.historical_import===true||['sent','sending','cancelled','imported_local'].includes(row.status)||row.serverMessageId||inFlight.has(id)){if(!silent)window.showToast?.('لا يمكن إعادة إرسال رسالة مرسلة أو قيد الإرسال أو ملغاة','warning');return row;}inFlight.add(id);try{if(row.requiresApproval===true&&!row.approvedAt){row={...row,status:'approval_required',approvalStatus:'pending',error:'بانتظار الموافقة على الإرسال',updatedAt:new Date().toISOString()};await persist(row,session,original);renderIfOpen();if(!silent)window.showToast?.('هذه الرسالة تحتاج موافقة قبل الإرسال','warning');return row;}const quietFn=window.MyfntCommunicationPolicy?.nextAllowedEpoch;if(!row.approvedForImmediateSend&&typeof quietFn==='function'){const allowed=Number(quietFn({urgent:!!row.urgent,now:Date.now()}));if(Number.isFinite(allowed)&&allowed>Date.now()+1000){row={...row,status:'scheduled',scheduledAt:new Date(allowed).toISOString(),error:`مؤجلة بسبب ساعات الهدوء حتى ${formatDate(allowed)}`,updatedAt:new Date().toISOString()};await persist(row,session,original);renderIfOpen();return row;}}const when=Date.parse(row.scheduledAt||'');if(Number.isFinite(when)&&Date.now()<when){if(!silent)window.showToast?.(`الرسالة مجدولة في ${formatDate(row.scheduledAt)}`,'warning');return row;}if(!navigator.onLine){row={...row,status:'queued',error:'بانتظار عودة الإنترنت',updatedAt:new Date().toISOString()};await persist(row,session,original);renderIfOpen();return row;}if(!window.OzanApi?.request){row={...row,status:'queued',error:'بانتظار ربط Laravel API',updatedAt:new Date().toISOString()};await persist(row,session,original);renderIfOpen();return row;}row.attempts=Number(row.attempts||0)+1;row.updatedAt=new Date().toISOString();row.status='sending';row.error='';await persist(row,session,original);const claimed={...row};renderIfOpen();if(!scopeMatches(session)||loadedKey!==workspaceKey())throw Error('تغير حساب الشركة أثناء محاولة إرسال الرسالة');let out;try{out=await transport(row,session);}catch(error){out={status:'blocked',dispatchUncertain:true,error:'نتيجة الإرسال غير مؤكدة ('+String(error?.message||'خطأ اتصال')+'). تحقق من الخادم قبل إعادة الإرسال'};}
  if(!scopeMatches(session))return null;row={...row,...out,updatedAt:new Date().toISOString()};await persist(row,session,claimed);renderIfOpen();if(!silent)window.showToast?.(row.status==='sent'?'قبلت البوابة طلب الإرسال وتم احتسابه':row.error||'لم يتم الإرسال',row.status==='sent'?'success':'warning');document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...row}}}));return row;}finally{inFlight.delete(id);}}
 async function approve(id,options={}){return withMutationLock(id,()=>approveUnlocked(id,options));}
 async function approveUnlocked(id,{actorId='',consentConfirmed=false,sendNow=false}={}){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');
  if(window.OzanScope?.read?.()?.demo!==true && window.MyfntPrimaryDevice?.isPrimary?.()!==true)throw Error('اعتماد وإرسال SMS متاح للجهاز الرئيسي المعتمد فقط');const row=rowsCache.find(x=>x.id===id);if(!row)return null;if(row.historical_import===true||['sent','sending','cancelled','imported_local'].includes(row.status))return row;if(backgroundChannel(row.channel)!=='sms')throw Error('قناة الإرسال الخلفي غير مفعلة بعد؛ لم تُعتمد الرسالة للإرسال');if(row.dispatchUncertain===true||row.serverMessageId||/نتيجة.*غير مؤكدة/.test(String(row.error||'')))throw Error('نتيجة الإرسال غير مؤكدة؛ راجع سجل الخادم قبل أي محاولة');if(row.consentConfirmed===true&&row.approvedAt){
   if(sendNow&&row.status==='scheduled'){
    const next={...row,approvedForImmediateSend:true,scheduledAt:new Date().toISOString(),status:'queued',updatedAt:new Date().toISOString()};
    await persist(next,session,row);return navigator.onLine?await attempt(next.id,{silent:true}):next;
   }
   return row.status==='queued'&&navigator.onLine?await attempt(row.id,{silent:true}):row;
  }
  if(row.serverMessageId||(/نتيجة.*غير مؤكدة/.test(String(row.error||''))))throw Error('نتيجة الإرسال غير مؤكدة؛ راجع سجل الخادم قبل أي محاولة');
  if(consentConfirmed!==true)throw Error('يجب تأكيد موافقة المستلم صراحةً قبل إرسال SMS');
  // A human approval in the messages tab means SEND NOW, not approve and wait for the
  // old automatic schedule. This does not override consent or server wallet/provider guards.
  const now=new Date().toISOString(),next={...row,approvalStatus:'approved',approvedAt:now,
   consentConfirmed:true,approvedBy:String(actorId||window.OzanScope?.read?.()?.userId||''),
   approvedForImmediateSend:true,scheduledAt:now,status:'queued',
   error:navigator.onLine?'تم الاعتماد؛ جارٍ الإرسال':'تم الاعتماد محليًا؛ ينتظر الإنترنت والتطبيق المفتوح',updatedAt:now};
  await persist(next,session,row);renderIfOpen();document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...next}}}));
  if(navigator.onLine)return await attempt(next.id,{silent:true})||next;return next;}
 async function approveWhere({ruleApprovalId='',bookingId='',ruleId='',consentConfirmed=false}={}){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');const matches=all().filter(r=>(!ruleApprovalId||String(r.ruleApprovalId||'')===String(ruleApprovalId))&&(!bookingId||String(r.bookingId||'')===String(bookingId))&&(!ruleId||String(r.ruleId||'')===String(ruleId))&&r.requiresApproval===true&&!r.approvedAt);const out=[];for(const row of matches){if(!scopeMatches(session))break;out.push(await approve(row.id,{consentConfirmed}));}return out;}

 async function cancelMessage(id){return withMutationLock(id,()=>cancelMessageUnlocked(id));}
 async function cancelMessageUnlocked(id){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');const row=rowsCache.find(r=>r.id===id);if(!row)throw Error('لم يتم العثور على الرسالة');if(row.dispatchUncertain===true||row.serverMessageId||/نتيجة.*غير مؤكدة/.test(String(row.error||''))||row.historical_import===true||!['approval_required','scheduled','queued','created','failed','blocked'].includes(row.status)||inFlight.has(id))throw Error('لا يمكن إلغاء رسالة تم إرسالها أو يجري إرسالها');const stamp=new Date().toISOString(),next={...row,status:'cancelled',cancelledAt:stamp,cancelReason:'user_cancelled',error:'أُلغي طلب الإرسال يدويًا، وتم الاحتفاظ بالسجل للمراجعة',updatedAt:stamp};await persist(next,session,row);renderIfOpen();document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...next}}}));return next;}
 async function cancelPendingForBooking(bookingId,{ruleOnly=true,reason='booking_changed'}={}){const session=currentScope();await ensureLoaded();if(!scopeMatches(session))throw Error('SMS_SCOPE_CHANGED');const active=new Set(['approval_required','scheduled','queued','created']);const rows=all().filter(r=>String(r.bookingId||'')===String(bookingId||'')&&active.has(String(r.status||''))&&(!ruleOnly||String(r.ruleId||'')));const out=[];for(const row of rows){const next={...row,status:'cancelled',cancelledAt:new Date().toISOString(),cancelReason:String(reason||'booking_changed'),error:reason==='booking_cancelled'?'ألغيت لأن الحجز ألغي':'ألغيت لأن بيانات الحجز أو موعده تغيرت',updatedAt:new Date().toISOString()};await persist(next,session,row);out.push(next);document.dispatchEvent(new CustomEvent('myfnt:messages-changed',{detail:{row:{...next}}}));}renderIfOpen();return out;}
 async function flushQueue({reason='auto'}={}){if(flushing)return;flushing=true;const session=currentScope();try{await ensureLoaded();if(!scopeMatches(session)||!navigator.onLine)return;const now=Date.now(),due=all().filter(r=>['queued','scheduled','created'].includes(r.status)&&!(r.requiresApproval===true&&!r.approvedAt)&&(!Date.parse(r.scheduledAt||'')||Date.parse(r.scheduledAt)<=now)).sort((a,b)=>Date.parse(a.scheduledAt||a.createdAt||0)-Date.parse(b.scheduledAt||b.createdAt||0));for(const row of due){if(!navigator.onLine||!scopeMatches(session))break;await attempt(row.id,{silent:true});}}finally{flushing=false;renderIfOpen();}}
 function scheduleFlush(reason='auto'){if(!window.OzanScope?.read?.())return;setTimeout(()=>{if(window.OzanScope?.read?.())flushQueue({reason}).catch(e=>console.warn('[sms flush]',e));},120);}
 const stateLabel=s=>({sent:'ناجحة',failed:'فاشلة',queued:'انتظار',scheduled:'مجدولة',created:'جديدة',sending:'جارٍ الإرسال',blocked:'محجوبة',approval_required:'تحتاج موافقة',cancelled:'ملغاة',imported_local:'سجل تاريخي'})[s]||s;
 const stateIcon=s=>s==='sent'?'fa-circle-check':s==='failed'?'fa-circle-xmark':s==='blocked'?'fa-lock':s==='approval_required'?'fa-shield-halved':s==='cancelled'?'fa-ban':s==='sending'?'fa-spinner fa-spin':s==='scheduled'?'fa-calendar-clock':'fa-clock';
 const formatDate=v=>{try{return new Date(v).toLocaleString('ar-YE-u-nu-latn',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}catch{return '—'}};
 function filtered(){const q=query.trim().toLowerCase();return all().filter(r=>statusFilter==='all'||r.status===statusFilter).filter(r=>!q||[r.phone,r.clientName,r.bookingNo,r.receiptNo,tagFor(r),r.message,stateLabel(r.status)].some(v=>String(v||'').toLowerCase().includes(q)));}
 function render(){
  const host=document.getElementById('myfntMessagesList');if(!host)return;if(!loaded||loadedKey!==workspaceKey()){ensureLoaded().then(render).catch(err=>{host.textContent=err.message||'تعذر تحميل سجل الرسائل';});host.innerHTML='<div class="mf-msg-empty"><i class="fa-solid fa-spinner fa-spin"></i><strong>جارٍ تحميل سجل الرسائل</strong></div>';return;}
  const rows=all(),counts={sent:0,failed:0,queued:0,scheduled:0,blocked:0,sending:0,approval_required:0};rows.forEach(x=>counts[x.status]=(counts[x.status]||0)+1);
  const summary=document.getElementById('myfntMessagesSummary');
  const plan=window.MyfntCommunicationPolicy?.quota?.()||{},code=plan.code||currentPlan(),monthly=Number.isFinite(plan.monthly)&&plan.monthly>=0?plan.monthly:null,annual=Number.isFinite(plan.annual)&&plan.annual>=0?plan.annual:null,used=Number(plan.usedMonthly||0),remaining=monthly===null?'حسب الخطة':Math.max(0,monthly-used);
  const usage=document.getElementById('mfMessagePlanUsage');if(usage){usage.innerHTML=`<div><strong>خطة ${esc(code)}</strong><span>المُرسل هذا الشهر: ${used} · المتبقي: ${remaining}${monthly===null?'':` من ${monthly}`} · السنوي: ${Number(plan.usedAnnual||0)}${annual===null?'':` / ${annual}`}</span></div><button type="button" data-msg-open-plan><i class="fa-solid fa-crown"></i> الخطط وطلب رسائل</button><button type="button" data-msg-request-quantity><i class="fa-solid fa-plus"></i> طلب كمية رسائل</button>`;
   const access=window.MyfntAccess?.getState?.();if(access?.serverStatus==='verified'&&access.smsWalletBalance!==null){const balance=document.createElement('small');balance.className='mf-sms-server-state';balance.textContent=`الرصيد الفعلي لدى الخادم: ${Number(access.smsWalletBalance).toLocaleString('en-US')} رسالة؛ بيانات الخطة أعلاه إرشادية`;usage.appendChild(balance);}
   const source=serverSmsStatusScope===workspaceKey()?serverSmsStatus:null;
   if(source){const reason=({SMS_PROVIDER_NOT_CONFIGURED:'بوابة ARSI غير مفعلة في الإدارة',COMPANY_WALLET_NOT_FOUND:'لا توجد محفظة SMS لهذه الشركة',INSUFFICIENT_SMS_BALANCE:'الرصيد غير كافٍ',PRIMARY_DEVICE_REQUIRED:'الإرسال من الجهاز الرئيسي فقط',COMPANY_NOT_APPROVED:'الشركة غير نشطة للإرسال'})[source.reason]||'جاهز للإرسال';
    const box=document.createElement('small');box.className='mf-sms-server-state';box.textContent=`رصيد SMS الخادمي: ${source.balance===null?'غير موجود':source.balance} · ${reason} · مصدر الإرسال: بوابة الإدارة المركزية`;usage.appendChild(box);}
  }
  if(summary)summary.innerHTML=`<span class="is-total"><i class="fa-solid fa-table-list"></i><b>${rows.length}</b><small>كل الرسائل</small></span><span class="is-success"><i class="fa-solid fa-circle-check"></i><b>${counts.sent||0}</b><small>ناجحة</small></span><span class="is-danger"><i class="fa-solid fa-circle-xmark"></i><b>${counts.failed||0}</b><small>فاشلة</small></span><span class="is-wait"><i class="fa-solid fa-clock-rotate-left"></i><b>${(counts.queued||0)+(counts.scheduled||0)+(counts.created||0)+(counts.sending||0)}</b><small>قيد الانتظار</small></span><span class="is-wait"><i class="fa-solid fa-shield-halved"></i><b>${counts.approval_required||0}</b><small>تحتاج موافقة</small></span>`;
  const list=filtered(),pages=Math.max(1,Math.ceil(list.length/PAGE_SIZE));page=Math.min(Math.max(1,page),pages);const start=(page-1)*PAGE_SIZE,shown=list.slice(start,start+PAGE_SIZE);
  // Keep toolbar and its input permanently attached during search.
  let toolbar=host.querySelector(':scope > .mf-msg-toolbar');
  if(!toolbar){
    toolbar=document.createElement('div');
    toolbar.className='mf-msg-toolbar';
    toolbar.innerHTML=`<label><i class="fa-solid fa-magnifying-glass"></i><input id="mfMsgSearch" type="search" inputmode="search" autocomplete="off" placeholder="بحث بالرقم، العميل، الحجز أو النص"></label><select id="mfMsgStatus"><option value="all">كل الحالات</option>${['sent','failed','scheduled','queued','approval_required','blocked','cancelled','sending','imported_local'].map(s=>`<option value="${s}">${stateLabel(s)}</option>`).join('')}</select>`;
    host.replaceChildren(toolbar);
    toolbar.querySelector('#mfMsgSearch').value=query;
    toolbar.querySelector('#mfMsgStatus').value=statusFilter;
    toolbar.querySelector('#mfMsgSearch').addEventListener('input',e=>{
      query=e.target.value;page=1;
      clearTimeout(searchTimer);
      searchTimer=setTimeout(()=>render(),180);
    });
    toolbar.querySelector('#mfMsgStatus').addEventListener('change',e=>{statusFilter=e.target.value;page=1;clearTimeout(searchTimer);render()});
  }
  const newMarkupHost=document.createElement('div');
  newMarkupHost.innerHTML=`<div class="mf-msg-sheet-wrap"><table class="mf-msg-sheet"><thead><tr><th>#</th><th>الرقم</th><th>المستلم</th><th>النوع</th><th>الحجز/السند</th><th>الرسالة</th><th>الحالة</th><th>المحاولات</th><th>التاريخ</th><th>الإجراءات</th></tr></thead><tbody>${shown.length?shown.map((r,i)=>`<tr><td class="mf-msg-rowno">${start+i+1}</td><td dir="ltr">${esc(displayPhone(r.phone)||'—')}</td><td>${esc(r.clientName||'—')}<small>${esc(r.recipientRole||r.recipientKind||'')}</small></td><td>${esc(r.eventCode||r.kind||'—')}</td><td>${r.bookingNo?'#'+esc(r.bookingNo):'—'}${r.receiptNo?`<small>سند #${esc(r.receiptNo)}</small>`:''}${tagFor(r)?`<small class="mf-ledger-tag is-${esc(tagToneFor(r))}" aria-label="وسم الحركة"><i class="fa-solid fa-tag"></i> ${esc(tagFor(r))}</small>`:''}</td><td class="mf-msg-text" title="${esc(r.message)}">${esc(r.message)}</td><td><span class="mf-msg-sheet-state is-${esc(r.status)}"><i class="fa-solid ${stateIcon(r.status)}"></i>${stateLabel(r.status)}</span>${r.error?`<small class="mf-msg-error" title="${esc(r.error)}">${esc(r.error)}</small>`:''}</td><td>${Number(r.attempts||0)}</td><td>${esc(formatDate(r.createdAt))}${r.scheduledAt?`<small>إرسال: ${esc(formatDate(r.scheduledAt))}</small>`:''}</td><td><div class="mf-msg-actions"><button type="button" class="mini-icon-btn" data-msg-preview="${esc(r.id)}" title="معاينة الرسالة" aria-label="معاينة الرسالة"><i class="fa-solid fa-eye"></i><span class="mf-msg-action-label">معاينة</span></button>${(r.status==='approval_required'||(r.status==='blocked'&&String(r.error||'').includes('موافقة المستلم')))?`<button type="button" class="mini-icon-btn" data-msg-approve="${esc(r.id)}" title="اعتماد الرسالة" aria-label="اعتماد الرسالة"><i class="fa-solid fa-shield-halved"></i><span class="mf-msg-action-label">اعتماد</span></button>`:''}${r.status==='scheduled'&&r.approvedAt?`<button type="button" class="mini-icon-btn" data-msg-send-now="${esc(r.id)}" title="إرسال الآن" aria-label="إرسال الرسالة المعتمدة الآن"><i class="fa-solid fa-paper-plane"></i><span class="mf-msg-action-label">إرسال الآن</span></button>`:''}${['failed','blocked'].includes(r.status)?`<button type="button" class="mini-icon-btn" data-msg-retry="${esc(r.id)}" title="إعادة المحاولة" aria-label="إعادة المحاولة"><i class="fa-solid fa-rotate-right"></i><span class="mf-msg-action-label">إعادة</span></button>`:''}${['approval_required','scheduled','queued','created','failed','blocked'].includes(r.status)?`<button type="button" class="mini-icon-btn mf-msg-cancel" data-msg-cancel="${esc(r.id)}" title="إلغاء طلب الإرسال" aria-label="إلغاء طلب الإرسال"><i class="fa-solid fa-ban"></i><span class="mf-msg-action-label">إلغاء</span></button>`:''}</div></td></tr>`).join(''):`<tr><td colspan="10"><div class="mf-msg-empty"><i class="fa-solid fa-comment-sms"></i><strong>لا توجد نتائج</strong><small>غيّر البحث أو الفلتر، أو ستظهر الرسائل الجديدة هنا تلقائيًا.</small></div></td></tr>`}</tbody></table></div><div class="mf-msg-pager"><span>عرض ${shown.length?start+1:0}–${start+shown.length} من ${list.length} · 25 سجل لكل صفحة</span><div><button type="button" data-msg-page="prev" ${page<=1?'disabled':''}><i class="fa-solid fa-chevron-right"></i></button><b>صفحة ${page} / ${pages}</b><button type="button" data-msg-page="next" ${page>=pages?'disabled':''}><i class="fa-solid fa-chevron-left"></i></button></div></div>`;
  // Replace result nodes only; never detach the focused search input.
  for(const child of Array.from(host.children)){if(child!==toolbar)child.remove();}
  while(newMarkupHost.firstChild)host.appendChild(newMarkupHost.firstChild);

 }
 function renderIfOpen(){if(document.getElementById('myfntMessagesWindow')?.classList.contains('is-open'))render()}
 // Unicode code points match PHP mb_strlen(...,'UTF-8') for SMS wallet billing.
 const smsLength=text=>Array.from(String(text||'')).length;
 const smsUnits=text=>Math.max(1,Math.ceil(smsLength(text)/59));
 function preview(id){const row=rowsCache.find(r=>r.id===id);if(!row)return;const body=document.getElementById('mfMsgPreviewBody');if(!body)return;const lines=[['الحالة',stateLabel(row.status)],['وسم الحركة',tagFor(row)||'—'],['القناة',row.channel||'SMS'],['المستلم',row.clientName||'—'],['الرقم',displayPhone(row.phone)||'—'],['المناسبة / السند',[row.bookingNo&&`حجز #${row.bookingNo}`,row.receiptNo&&`سند #${row.receiptNo}`].filter(Boolean).join(' · ')||'—'],['إنشاء الطلب',formatDate(row.createdAt)],['الموعد',row.scheduledAt?formatDate(row.scheduledAt):'—'],['الإرسال',row.sentAt?formatDate(row.sentAt):'لم يؤكد'],['عدد الحروف',smsLength(row.message)],['وحدات الرصيد (كل 59 حرفًا)',Number.isSafeInteger(Number(row.smsUnits))&&Number(row.smsUnits)>0?Number(row.smsUnits):smsUnits(row.message)],['عدد المحاولات',Number(row.attempts||0)],['السبب',row.error||'—']];body.innerHTML=`<div class="mf-msg-preview-meta">${lines.map(([k,v])=>`<div><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join('')}</div><section class="mf-msg-preview-text"><strong>نص الرسالة</strong><p dir="auto">${esc(row.message||'—')}</p></section>`;window.openWindow?.('myfntMessagePreviewWindow');}
 document.getElementById('myfntMessagesList')?.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.msgPreview){preview(b.dataset.msgPreview);return;}if(b.dataset.msgApprove){if(!window.confirm('أؤكد أن المستلم وافق على استقبال هذه الرسالة النصية وأنني أجيز إرسالها الآن.'))return;
 b.disabled=true;approve(b.dataset.msgApprove,{consentConfirmed:true}).then(row=>{if(row)window.showToast?.(row.status==='sent'?'قبلت بوابة SMS الرسالة وتم احتسابها':row.status==='queued'?'تم الاعتماد؛ ينتظر الإرسال عند توفر الإنترنت':row.error||'تم الاعتماد ولم تؤكد البوابة الإرسال',row.status==='sent'?'success':'warning')}).catch(err=>window.showToast?.(err.message||'تعذر اعتماد الرسالة','warning')).finally(()=>{b.disabled=false});return;}if(b.dataset.msgSendNow){if(!window.confirm('هل تريد إرسال هذه الرسالة التي سبق اعتمادها الآن بدل الموعد المجدول؟'))return;
 b.disabled=true;approve(b.dataset.msgSendNow,{consentConfirmed:true,sendNow:true}).then(row=>window.showToast?.(row?.status==='sent'?'قبلت البوابة الرسالة':row?.error||'تم تحويلها لطابور الإرسال',row?.status==='sent'?'success':'warning')).catch(err=>window.showToast?.(err.message||'فشل إرسال الرسالة','warning')).finally(()=>{b.disabled=false});return;}if(b.dataset.msgCancel){if(!window.confirm('إلغاء طلب إرسال هذه الرسالة؟ سيبقى سجلها للمراجعة ولن تُرسل.'))return;b.disabled=true;cancelMessage(b.dataset.msgCancel).then(()=>window.showToast?.('تم إلغاء طلب الإرسال مع حفظ السجل','success')).catch(err=>window.showToast?.(err.message,'warning')).finally(()=>{b.disabled=false});return;}if(b.dataset.msgRetry){b.disabled=true;attempt(b.dataset.msgRetry).catch(err=>window.showToast?.(err.message||'تعذرت إعادة المحاولة','warning')).finally(()=>{b.disabled=false});return;}if(b.dataset.msgPage){page+=b.dataset.msgPage==='next'?1:-1;render();document.querySelector('#myfntMessagesWindow .window__body')?.scrollTo?.({top:0,behavior:'smooth'});}});
 document.getElementById('mfMessagePlanUsage')?.addEventListener('click',async e=>{
  if(!e.target.closest('[data-msg-request-quantity]'))return;
  if(window.OzanApi?.config?.mode!=='laravel'||!navigator.onLine)return window.showToast?.('يجب الاتصال بالخادم لإرسال الطلب','warning');
  const raw=window.prompt('كم رسالة تريد طلبها؟ (1 إلى 100000)');if(raw===null)return;
  const number=Number(String(raw).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))));
  if(!Number.isSafeInteger(number)||number<1||number>100000)return window.showToast?.('أدخل عددًا صحيحًا من 1 إلى 100000','warning');
  const ok=await window.ozConfirm?.(`إرسال طلب ${number} رسالة إلى الإدارة للمراجعة؟ لن يضاف الرصيد قبل الموافقة.`,{title:'طلب رسائل إضافية',confirmLabel:'إرسال الطلب'});
  if(!ok)return;
  const key='myfnt:bundle-request:v1:'+String(workspaceKey()),idempotencyKey=localStorage.getItem(key)||crypto.randomUUID();
  try{localStorage.setItem(key,idempotencyKey);const out=await window.OzanApi.request('/message-bundle-requests',{body:{quantity:number,bundle_code:'CUSTOM_QUANTITY',idempotency_key:idempotencyKey}});
   if(!out?.ok)throw Error(out?.code||'لم يعتمد الخادم الطلب');localStorage.removeItem(key);
   window.showToast?.('وصل طلب الرسائل إلى الإدارة وهو قيد المراجعة');
  }catch(error){window.showToast?.('لم يتأكد استلام الطلب؛ سيتم الحفاظ على معرفه لمنع التكرار: '+String(error.message||error),'warning');}
 });
 document.getElementById('mfMessagePlanUsage')?.addEventListener('click',e=>{if(!e.target.closest('[data-msg-open-plan]'))return;window.closeWindow?.('myfntMessagesWindow',{skipHistory:true});const planLink=document.querySelector('[data-oz-prod-open="ozPlanWindow"]');if(planLink)planLink.click();else window.openWindow?.('ozPlanWindow');window.showToast?.('عرض الخطط المتاحة؛ طلب رصيد رسائل إضافي يحتاج موافقة الإدارة','info');});
 document.getElementById('mfMessageSettingsLink')?.addEventListener('click',()=>{window.closeWindow?.('myfntMessagesWindow',{skipHistory:true});window.openWindow?.('communicationPolicyWindow');document.dispatchEvent(new Event('myfnt:open-communication-settings'));});

 document.addEventListener('ozan:booking-saved',e=>{if(window.MyfntCommunicationPolicy)return;if(e.detail?.awaitCommittedCommunication===true||e.detail?.kind!=='create'||window.MyfntDefaults?.messaging?.autoBooking===false)return;const b=repo('bookings')?.get?.(e.detail.id);if(b)create({kind:'booking',booking:b,message:templateBooking(b),idempotencyKey:`booking:${b.id}:created`});});
 document.addEventListener('myfnt:finance-changed',e=>{if(window.MyfntCommunicationPolicy)return;if(window.MyfntDefaults?.messaging?.autoPayment===false)return;setTimeout(()=>{const b=repo('bookings')?.get?.(e.detail?.bookingId);if(!b)return;const rec=(repo('payments')?.byBooking?.(b.id)||[]).filter(r=>r.status!=='voided').sort((a,z)=>Number(z.createdAt||0)-Number(a.createdAt||0))[0];if(rec)create({kind:'payment',booking:b,receipt:rec,message:templatePayment(b,rec),idempotencyKey:`payment:${rec.id}`});},0)});
 document.addEventListener('myfnt:open-messages',()=>{ensureLoaded().then(render).catch(err=>window.showToast?.(err.message,'warning'));refreshServerSmsStatus().catch(()=>{});});
 for(const event of ['ozan:auth-changed','ozan:scope-changed'])document.addEventListener(event,()=>{loadGeneration++;serverSmsStatus=null;serverSmsStatusScope='';rowsCache=[];loaded=false;loadedKey='';loading=null;page=1;query='';if(document.getElementById('myfntMessagesWindow')?.classList.contains('is-open'))render();});
 window.addEventListener('online',()=>scheduleFlush('online'));
 document.addEventListener('myfnt:bootstrap-complete',()=>{loadGeneration++;rowsCache=[];loaded=false;loading=null;if(document.getElementById('myfntMessagesWindow')?.classList.contains('is-open'))render();});
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scheduleFlush('visible')});
 setInterval(()=>{if(document.visibilityState==='visible'&&navigator.onLine)scheduleFlush('timer')},30000);
 const boot=()=>{if(!window.OzanScope?.read?.())return;ensureLoaded().then(()=>scheduleFlush('boot')).catch(e=>console.warn('[messages boot]',e));};
 (document.readyState==='loading'?document.addEventListener('DOMContentLoaded',boot,{once:true}):boot());
 window.MyfntMessages=Object.freeze({all,render,refreshServerSmsStatus,attempt,approve,approveWhere,cancelMessage,cancelPendingForBooking,flushQueue,create,createRequest,canSend,canReserve,ready:ensureLoaded,counts:()=>{const r=all();return {total:r.length,sent:r.filter(x=>x.status==='sent').length,failed:r.filter(x=>x.status==='failed').length,queued:r.filter(x=>['queued','scheduled','created','sending','approval_required'].includes(x.status)).length}}});
})();
