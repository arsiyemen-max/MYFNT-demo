/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إجراءات الصندوق والجرد والحماية من العمليات غير الصحيحة.
 * الدوال الأساسية الموجودة: `calc`، `identity`، `read`، `record`، `assertDayOpen`.
 * نقطة التكامل: `MyfntCashboxControls`.
 * آلية العمل والأداء: أرصدة الصندوق تعتمد السندات والقيود؛ لا تستخدم النص المعروض مصدرًا للحقيقة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — one cashbox, immutable opening and cash-count evidence.
 * A cash count is NOT a posted receipt, expense or automatic ledger adjustment.
 * Local only until Laravel implements authenticated, idempotent cashbox-control commands.
 */
'use strict';
(()=>{
 const NAME='cashbox_controls',CURRENCIES=['YER','SAR','USD'];
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
 const money=(minor)=>{if(!Number.isSafeInteger(minor))throw Error('المبلغ تجاوز الدقة المالية');return new Intl.NumberFormat('ar-YE-u-nu-latn',{maximumFractionDigits:2}).format(minor/100);};
 const toMinor=value=>{const n=Number(value);if(!Number.isFinite(n)||n<0||Math.abs(n*100-Math.round(n*100))>1e-7||!Number.isSafeInteger(Math.round(n*100)))throw Error('المبلغ غير صالح؛ أدخل قيمة موجبة بدقة خانتين عشريتين');return Math.round(n*100);};
 const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
 const validDay=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00Z');return !Number.isNaN(+d)&&d.toISOString().slice(0,10)===value;};
 const validPayment=r=>r.status!=='voided'&&r.status!=='reversed'&&r.payment_method==='cash';
 // مصدر وحيد لحساب أثر الحركة النقدية: الغياب أو التصنيف المجهول يوقف الجرد.
 const delta=r=>{const policy=window.MyfntSecurityDepositPolicy;if(!policy?.cashDeltaMinor)throw Error('محرك السياسة المالية غير محمل');return policy.cashDeltaMinor(r);};
 const activeCloses=rows=>rows.filter(x=>x.kind==='close'&&!rows.some(y=>y.kind==='reopen'&&y.close_id===x.id));
 const payDate=r=>String(r.posted_at||'').slice(0,10);
 function calc(rows,events,currency,asOf=today()){
  const opening=events.find(x=>x.kind==='opening'&&x.currency===currency&&x.effective_date<=asOf);
  const start=opening?.effective_date||'0000-01-01';let movement=0,count=0;
  for(const r of rows){if(r.currency!==currency||!validPayment(r)||payDate(r)<start||payDate(r)>asOf)continue;const n=delta(r);
   if(!Number.isSafeInteger(n)||!Number.isSafeInteger(movement+n))throw Error('حركة نقدية غير سليمة؛ أوقف الجرد وراجع السندات');movement+=n;if(n)count++;
  }
  const base=opening?.amount_minor||0,expected=base+movement;
  if(!Number.isSafeInteger(expected))throw Error('رصيد النقد تجاوز المدى المسموح');
  return {opening:opening||null,base,movement,expected,count,asOf,currency};
 }
 const once=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||Error('تعذر قراءة البيانات'));});
 async function identity(){const scope=window.OzanScope?.owner?.();if(!scope?.companyId||!scope.userId)throw Error('يجب تسجيل الدخول إلى الشركة أولًا');const db=await window.MyfntLocal?.open?.();if(!db||!db.objectStoreNames.contains(NAME))throw Error('سجل جرد الصندوق غير جاهز؛ أعد فتح التطبيق');const companyId=await window.MyfntLocal.uuidFor('companies',scope.companyId);return {db,companyId,scope};}
 async function read(){const {db,companyId}=await identity();const tx=db.transaction(['payments',NAME],'readonly');const [payments,events]=await Promise.all([once(tx.objectStore('payments').index('company_id').getAll(companyId)),once(tx.objectStore(NAME).index('company_id').getAll(companyId))]);return {payments,events:events.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))),companyId};}
 let pending=false;
 async function record({kind,currency,amount,effectiveDate,reason}){
  if(pending)throw Error('هناك عملية جرد قيد الحفظ؛ انتظر حتى تنتهي');
  if(window.MyfntAccess?.isActive?.()===false||window.OzanPermissions?.can?.('payments.write')===false)throw Error('لا توجد صلاحية لتسجيل الجرد');
  if(!['opening','count','close','reopen'].includes(kind)||!CURRENCIES.includes(currency)||!validDay(effectiveDate))throw Error('بيانات الجرد غير صحيحة');
  if((kind==='count'||kind==='close')&&effectiveDate!==today())throw Error('الجرد الفعلي يسجل بتاريخ اليوم فقط');
  if(kind==='opening'&&effectiveDate>today())throw Error('تاريخ الرصيد الافتتاحي يجب ألا يكون في المستقبل');
  const minor=kind==='reopen'?0:toMinor(amount),memo=String(reason||'').trim().slice(0,350);
  if(kind==='reopen'&&memo.length<10)throw Error('إعادة فتح اليوم تتطلب سببًا موثقًا من 10 أحرف على الأقل');
  if(memo&&memo.length<6)throw Error('البيان يجب ألا يقل عن 6 أحرف');
  pending=true;
  try{
   const {db,companyId,scope}=await identity();
   return await new Promise((resolve,reject)=>{
    const tx=db.transaction(['payments',NAME],'readwrite'),payments=tx.objectStore('payments'),events=tx.objectStore(NAME);
    let saved=null,fail=null,paymentRows=null,controlRows=null;
    const rejectTransaction=e=>{fail=e;try{tx.abort();}catch{}};
    const run=()=>{
     if(!paymentRows||!controlRows)return;
     const applicable=controlRows.filter(x=>x.currency===currency);
     if(kind==='close'&&applicable.some(x=>x.kind==='close'&&x.effective_date===effectiveDate))return rejectTransaction(Error('هذا اليوم مغلق بالفعل لهذه العملة؛ لا يمكن تكرار الإغلاق'));
     if(kind==='reopen'){
      const closes=activeCloses(applicable).sort((a,b)=>String(b.effective_date).localeCompare(String(a.effective_date)));
      const target=closes[0];
      if(!target||target.effective_date!==effectiveDate)return rejectTransaction(Error('اختر تاريخ أحدث إغلاق نشط لهذه العملة؛ لا توجد فترة مغلقة بهذا التاريخ'));
      if(applicable.some(x=>x.kind==='reopen'&&x.close_id===target.id))return rejectTransaction(Error('تمت إعادة فتح هذا الإغلاق سابقًا'));
      const now=new Date().toISOString();saved={id:crypto.randomUUID(),company_id:companyId,kind,currency,effective_date:effectiveDate,amount_minor:0,expected_minor:null,difference_minor:null,reason:memo,close_id:target.id,actor_id:String(scope.userId),actor_name:String(window.OzanAuth?.data?.users?.find(u=>u.id===scope.userId)?.name||'مستخدم'),created_at:now,source:'offline_local',server_status:'not_connected'};
      events.put(saved);return;
     }
     if(kind==='opening'){
      if(applicable.length)return rejectTransaction(Error('يوجد سجل جرد أو رصيد سابق لهذه العملة؛ لا يمكن إضافة افتتاحية بأثر رجعي'));
      if(paymentRows.some(r=>r.currency===currency&&validPayment(r)&&payDate(r)>=effectiveDate&&delta(r)!==0))return rejectTransaction(Error('توجد سندات نقدية في يوم الرصيد الافتتاحي أو بعده؛ اختر تاريخًا لاحقًا حتى لا يُحتسب النقد مرتين'));
     }
     let expected=null,difference=null;
     if(kind==='count'||kind==='close'){
      try{expected=calc(paymentRows,applicable,currency,effectiveDate).expected;difference=minor-expected;
       if(difference!==0&&memo.length<6)return rejectTransaction(Error('يوجد فرق بين الجرد والدفتر؛ اكتب سببًا واضحًا من 6 أحرف على الأقل'));
      }catch(e){return rejectTransaction(e);}
     }
     const now=new Date().toISOString(),id=crypto.randomUUID();saved={id,company_id:companyId,kind,currency,effective_date:effectiveDate,amount_minor:minor,expected_minor:expected,difference_minor:difference,reason:memo,actor_id:String(scope.userId),actor_name:String(window.OzanAuth?.data?.users?.find(u=>u.id===scope.userId)?.name||'مستخدم'),created_at:now,source:'offline_local',server_status:'not_connected'};
     events.put(saved);
    };
    payments.index('company_id').getAll(companyId).onsuccess=e=>{paymentRows=e.target.result||[];run();};
    events.index('company_id').getAll(companyId).onsuccess=e=>{controlRows=e.target.result||[];run();};
    tx.oncomplete=()=>resolve(saved);
    tx.onabort=()=>reject(fail||tx.error||Error('تعذر حفظ سجل الجرد'));tx.onerror=()=>{};
   });
  }finally{pending=false;}
 }
 async function assertDayOpen({date,currency,method='cash'}={}){
  if(method!=='cash')return true;
  const day=String(date||'').slice(0,10);
  if(!validDay(day)||!CURRENCIES.includes(currency))throw Error('تعذر التحقق من فترة الصندوق: بيانات الحركة غير مكتملة');
  const {db,companyId}=await identity();
  const tx=db.transaction(NAME,'readonly');
  const rows=await once(tx.objectStore(NAME).index('company_id').getAll(companyId));
  const close=activeCloses(rows).filter(x=>x.currency===currency&&validDay(x.effective_date)&&x.effective_date>=day).sort((a,b)=>String(b.effective_date).localeCompare(String(a.effective_date)))[0];
  if(close)throw Error('فترة الصندوق مغلقة حتى '+close.effective_date+' لهذه العملة؛ لا يمكن تعديل سند نقدي قديم أو إلغاؤه دون إجراء إعادة فتح موثق.');
  return true;
 }
 const form=()=>$('myfntCashboxControlForm');
 async function repaint(){const host=$('myfntCashboxSummary');if(!host)return;host.textContent='جاري فحص الصندوق...';try{
   const {payments,events}=await read(),currency=form()?.elements.currency.value||'YER',s=calc(payments,events,currency);
   const recent=events.filter(x=>x.currency===currency).slice(0,10);
   const difference=recent.find(x=>x.kind==='count')?.difference_minor;
   host.innerHTML=`<div class="mf-cash-control-metrics"><div><small>الرصيد النقدي المحسوب</small><strong>${money(s.expected)} ${currency}</strong></div><div><small>الرصيد الافتتاحي</small><strong>${s.opening?money(s.base):'غير محدد'}</strong></div><div><small>السندات النقدية الداخلة في الحساب</small><strong>${s.count}</strong></div></div><p class="mf-cash-control-help">${s.opening?'تُحسب السندات النقدية ابتداءً من '+esc(s.opening.effective_date):'دون رصيد افتتاحي: هذا مجموع حركات النقد المسجلة، وقد لا يمثل النقد الفعلي.'} · سندات «سند» والتحويلات الداخلية لا تدخل في الجرد النقدي.</p><h4>آخر سجلات الجرد</h4>${recent.map(x=>`<div class="mf-cash-control-item"><span>${x.kind==='opening'?'رصيد افتتاحي':x.kind==='close'?'إغلاق يومي':x.kind==='reopen'?'إعادة فتح موثقة':'جرد فعلي'} · ${esc(x.effective_date)}</span><strong>${money(x.amount_minor)} ${currency}</strong>${x.kind==='count'?`<small>الفرق: ${money(x.difference_minor||0)} · ${esc(x.reason||'مطابق')}</small>`:''}</div>`).join('')||'<p>لا توجد سجلات سابقة لهذه العملة.</p>'}`;
   const kind=form()?.elements.kind.value;if(kind==='opening'&&s.opening){const msg=$('myfntCashboxInputHint');if(msg)msg.textContent='الرصيد الافتتاحي موجود ولا يُستبدل. اختر جرد فعلي لمقارنة النقد.';}
   const diff=$('myfntCashboxLastDifference');if(diff)diff.textContent=difference==null?'لم يُسجل جرد بعد':`آخر فرق جرد: ${money(difference)} ${currency}`;
  }catch(e){host.textContent=e.message||'تعذر قراءة سجل الصندوق';}
 }
 function openPanel(){if(!form())return;form().reset();form().elements.effectiveDate.value=today();const code=window.state?.settings?.preferences?.currency||'YER';form().elements.currency.value=CURRENCIES.includes(code)?code:'YER';window.openWindow?.('myfntCashboxControlWindow');repaint();}
 function init(){const f=form();if(!f)return;
   document.getElementById('myfntPaymentsContent')?.addEventListener('click',e=>{if(e.target.closest('[data-myfnt-cashbox-control]'))openPanel();});
   f.elements.kind.addEventListener('change',()=>{const reopen=f.elements.kind.value==='reopen';f.elements.amount.required=!reopen;f.elements.amount.disabled=reopen;f.elements.reason.required=reopen;const label=$('myfntCashboxAmountLabel');if(label)label.textContent=f.elements.kind.value==='opening'?'الرصيد النقدي الافتتاحي':f.elements.kind.value==='close'?'النقد الفعلي عند إغلاق اليوم':f.elements.kind.value==='reopen'?'لا يُسجل مبلغ في إعادة الفتح':'النقد الموجود فعليًا عند الجرد';repaint();});
   f.elements.currency.addEventListener('change',repaint);
   f.addEventListener('submit',async e=>{e.preventDefault();const btn=f.querySelector('[type=submit]');if(btn.disabled)return;btn.disabled=true;try{
     const row=await record({kind:f.elements.kind.value,currency:f.elements.currency.value,amount:f.elements.amount.value,effectiveDate:f.elements.effectiveDate.value,reason:f.elements.reason.value});
     if(window.showToast)window.showToast(row.kind==='opening'?'تم تسجيل الرصيد الافتتاحي مرة واحدة':row.kind==='close'?'تم توثيق إغلاق اليوم دون تغيير رصيد السندات':row.kind==='reopen'?'تم تسجيل إعادة فتح اليوم مع السبب دون حذف الإغلاق السابق':'تم تسجيل الجرد دون إنشاء حركة مالية');f.elements.amount.value='';f.elements.reason.value='';await repaint();
   }catch(err){if(window.showToast)window.showToast(err.message,'warning');else alert(err.message);}finally{btn.disabled=false;}});
 }
 window.MyfntCashboxControls=Object.freeze({init,read,record,calc,toMinor,validDay,activeCloses,assertDayOpen,repaint});
 document.readyState==='loading'?document.addEventListener('DOMContentLoaded',init,{once:true}):init();
})();
