/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: شاشات فحص الجاهزية وخيارات الربط المستقبلية.
 * الدوال الأساسية الموجودة: `openBundle`، `renderDraftState`، `createDraft`، `accessStatus`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: تشخيص أو تهيئة؛ لا يعني تفعيل خادم إنتاجي.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — guarded local UX; no fake remote purchases, OAuth, or cross-device sync. */
'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const scope=()=>window.OzanScope?.read?.();
 const toast=(text,type='info')=>window.showToast?.(text,type);
 const draftKey=()=>{const s=scope();return s?.companyId&&s.userId?`myfnt.message-bundle-drafts.v1.${encodeURIComponent(s.companyId)}.${encodeURIComponent(s.userId)}`:'';};
 function openBundle(){if(!scope()){window.OzanAuth?.open?.();return;}window.closeWindow?.('myfntMessagesWindow',{skipHistory:true});window.openWindow?.('myfntMessageBundlesWindow');renderDraftState();}
 function renderDraftState(){const host=$('mfBundleDraftState'),key=draftKey();if(!host)return;try{const rows=JSON.parse(localStorage.getItem(key)||'[]');
  host.replaceChildren();const list=Array.isArray(rows)?rows:[];
  if(!list.length){host.textContent='لا توجد طلبات على هذا الجهاز. السعر ورصيد الرسائل لا يتغيران بإنشاء المسودة.';return;}
  const info=document.createElement('p');info.textContent='آخر '+Math.min(list.length,10)+' مسودات محلية (ليست طلبات مرسلة للإدارة):';host.append(info);
  for(const item of list.slice(0,10)){const p=document.createElement('p');p.textContent=`${item.quantity} رسالة · ${new Date(item.createdAt).toLocaleString('ar-YE-u-nu-latn')} · ${item.status==='draft_not_submitted'?'غير مرسل':'مسودة'}${item.contactMethod?' · '+item.contactMethod:''}`;host.append(p);}
 }catch{host.textContent='تعذر قراءة المسودات المحلية.';}}
 let draftBusy=false;
 async function createDraft(){if(draftBusy)return;draftBusy=true;try{
  const key=draftKey();if(!key)return toast('سجّل الدخول أولًا','warning');const quantity=Number(document.querySelector('input[name="mfBundleSize"]:checked')?.value||0);
  if(![100,500,1000].includes(quantity))return toast('حدد كمية معتمدة','warning');
  const note=String($('mfBundleNotes')?.value||'').trim().slice(0,300),contact=String($('mfBundleContact')?.value||'').trim();
  if(!['whatsapp','sms','other'].includes(contact))return toast('اختر طريقة التواصل لعرض السعر','warning');
  const confirmed=await window.ozConfirm?.(`هذا إعداد مسودة لطلب سعر ${quantity} رسالة فقط. لن يتم خصم مبلغ أو زيادة الرصيد أو إرسال الطلب للإدارة. هل تريد حفظ المسودة؟`,{title:'تأكيد مسودة باقة رسائل',confirmLabel:'حفظ مسودة'});if(!confirmed)return;
  let rows=[];try{const old=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(old))rows=old.slice(0,9);}catch{}
  if(rows.some(x=>x.quantity===quantity&&x.contactMethod===contact&&x.note===note&&Date.now()-Date.parse(x.createdAt)<300000))return toast('هذه المسودة محفوظة بالفعل؛ يمكنك نسخها من العرض السابق','warning');
  const item={id:crypto.randomUUID(),quantity,note,contactMethod:contact,companyId:String(scope().companyId),createdAt:new Date().toISOString(),status:'draft_not_submitted'};
  try{localStorage.setItem(key,JSON.stringify([item,...rows]));}catch{return toast('تعذر حفظ المسودة على هذا الجهاز','warning');}
  renderDraftState();const message=`طلب عرض سعر باقة رسائل مايفنت\nالكمية: ${quantity} رسالة\nطريقة التواصل المفضلة: ${contact}\nمعرف الشركة: ${item.companyId}\n${note?'ملاحظات: '+note+'\n':''}مسودة طلب سعر فقط، لم تُرسل ولم يتم الدفع.`;
  try{await navigator.clipboard.writeText(message);toast('حُفظت المسودة ونُسخ نصها؛ أرسله للدعم بنفسك');}catch{toast('حُفظت المسودة محليًا دون إرسال؛ يمكنك نسخ تفاصيلها يدويًا','warning');}
 }finally{draftBusy=false;}}
 const labels={company_pending:['بانتظار مراجعة الشركة','حساب الشركة لم يحصل بعد على موافقة الإدارة. يمكنك مراجعة بياناتك وتنزيل نسخة، لكن لا تُقبل تغييرات جديدة.'],company_blocked:['تم تقييد الشركة','هناك قيد على الشركة من الخادم. تواصل مع الإدارة لمراجعة السبب، ولا تُحذف البيانات المحلية.'],admin_blocked:['الوصول مقيّد من الإدارة','أوقف الخادم الوصول إلى الحساب. لم تُحذف الحجوزات أو سندات الجهاز، ويمكن الاحتفاظ بنسخة احتياطية.'],session_revoked:['انتهت صلاحية الجلسة','يجب تسجيل الدخول مجددًا لأن الخادم رفض الجلسة الحالية.'],plan_expired:['العودة إلى BASIC','انتهت مدة الخطة السابقة. أصبحت خطة BASIC فعّالة مع حدودها للعمليات الجديدة، وبقيت جميع الحجوزات والسندات والإعدادات دون حذف.']};
 let lastSeen='';function accessStatus(state){if(!state||!['verified','denied'].includes(state.serverStatus))return;const code=labels[state.accessStatus]?state.accessStatus:(state.planStatus==='expired'&&window.MyfntPlans?.subscriptionStatus?.().downgraded?'plan_expired':'');if(!code){lastSeen='';return;}const current=scope()?.companyId||'';const key=current+':'+code;if(key===lastSeen)return;lastSeen=key;const [heading,desc]=labels[code];$('mfAccessHeading').textContent=heading;$('mfAccessDescription').textContent=desc;window.openWindow?.('myfntAccessStatusWindow');}
 $('mfMessageBundlesLink')?.addEventListener('click',openBundle);
 $('mfBundleCreateDraft')?.addEventListener('click',()=>createDraft().catch(e=>toast(e.message||'تعذر إنشاء المسودة','warning')));
 $('mfAccessReadOnly')?.addEventListener('click',()=>window.closeWindow?.('myfntAccessStatusWindow'));
 $('mfAccessBackup')?.addEventListener('click',()=>{window.closeWindow?.('myfntAccessStatusWindow',{skipHistory:true});const b=$('myfntSqliteLauncher');if(b&&!b.disabled&&!b.hidden)b.click();else toast('افتح مركز النسخ بعد تسجيل الدخول','warning');});
 document.addEventListener('myfnt:access-status',e=>accessStatus(e.detail));
 document.addEventListener('ozan:scope-changed',()=>{lastSeen='';renderDraftState();});
})();
