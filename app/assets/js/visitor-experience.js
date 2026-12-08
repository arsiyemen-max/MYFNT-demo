/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: وضع الزائر والحجوزات التجريبية وتجربة التسجيل.
 * الدوال الأساسية الموجودة: `readData`، `writeData`، `session`، `currentCompany`، `isTrial`.
 * نقطة التكامل: `openBookingForm`، `MyfntVisitorTrial`.
 * آلية العمل والأداء: افصل نماذج العرض عن السندات الحقيقية والتخزين الدائم.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
'use strict';
(()=>{
 const STORE='ozan.auth.demo.v1',SESSION='ozan.auth.session.v1',PENDING='myfnt.visitor.pending-setup.v1',DISMISS='myfnt.visitor.dismissed-at.v3';
 const LIMITS={bookings:5,payments:0};
 const q=s=>document.querySelector(s),qs=(s,r=document)=>Array.from(r.querySelectorAll(s));
 const html=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const state={step:1,type:'',name:'',selected:new Set(),featured:'',seasonPrice:'',offSeasonPrice:'',deposit:''};
 function readData(){try{return JSON.parse(localStorage.getItem(STORE)||'{}')}catch{return {}}}
 function writeData(x){localStorage.setItem(STORE,JSON.stringify(x));}
 function session(){return window.OzanScope?.read?.()||null;}
 function currentCompany(){const s=session(),d=window.OzanAuth?.data||readData();return s&&d?.companies?.find?.(c=>c.id===s.companyId)||null;}
 function isTrial(){return Boolean(currentCompany()?.isVisitorTrial);}
 function repoCount(name){try{return window.MyfntRepositories?.[name]?.all?.()?.length||0}catch{return 0}}
 function usage(domain){return repoCount(domain==='payments'?'payments':'bookings');}
 function limit(domain){return LIMITS[domain]||5;}
 function remaining(domain){return Math.max(0,limit(domain)-usage(domain));}
 let visitorRows=null,visitorEpoch=0,visitorSource='offline-defaults',visitorLoading=false;
 function visitorTypes(){return visitorRows||window.MyfntActivityCatalog?.visitor()||window.MyfntVisitorActivityCatalog||[];}
 function typeDef(){return visitorTypes().find(x=>x.id===state.type)||null;}
 function packages(){return typeDef()?.packages||[];}
 function ensureOverlay(){let root=q('#mfVisitorOverlay');if(root)return root;root=document.createElement('section');root.id='mfVisitorOverlay';root.className='mf-visitor-overlay';root.hidden=true;document.body.append(root);return root;}
 function stepTitle(){return state.step===1?['fa-calendar-days','اختر نوع نشاطك التجاري','سنجهّز تجربة تقويم وحجوزات افتراضية تلقائيًا.']:['fa-pen-to-square','اسم النشاط (اختياري)','يمكنك البدء مباشرة، وستظل بقية الإعدادات جاهزة افتراضيًا.'];}
 function render(){
  const root=ensureOverlay(),meta=stepTitle(),types=visitorTypes();
  root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-labelledby','mfVisitorTitle');root.dir='rtl';root.dataset.step=String(state.step);
  root.innerHTML=`<div class="mf-visitor-stage"><header class="mf-v-top"><div class="mf-v-top__step"><span class="mf-v-stepnum">${state.step}</span><div><strong>تجربة مايفنت</strong><small>الخطوة ${state.step} من 2</small></div></div><button class="mf-v-close" type="button" id="mfVisitorClose" aria-label="إغلاق">×</button></header><main class="mf-v-body" tabindex="0"><div class="mf-v-title"><i class="fa-solid ${meta[0]}"></i><h2 id="mfVisitorTitle" tabindex="-1">${meta[1]}</h2><p>${meta[2]}</p></div>${state.step===1?`<div class="mf-v-activity-chips" id="mfVisitorActivities" role="group" aria-label="أنواع الأنشطة التجارية">${types.map(x=>`<button class="mf-v-activity-chip ${state.type===x.id?'is-selected':''}" type="button" data-v-type="${html(x.id)}" aria-pressed="${state.type===x.id?'true':'false'}"><i class="fa-solid ${html(x.icon||'fa-store')}" aria-hidden="true"></i><span>${html(x.label)}</span></button>`).join('')}</div><div class="mf-v-note mf-v-note--quiet" role="status">${visitorLoading?'جارٍ التحقق من كتالوج الخادم…':types.length+' نشاطًا'} · ${visitorSource==='server'?'كتالوج الخادم':visitorSource==='cache'?'آخر كتالوج محفوظ':'قائمة التجربة دون اتصال'}</div><div class="mf-v-note mf-v-note--quiet">تستطيع تجربة التقويم وإضافة خمسة حجوزات دون سندات أو صلاحيات إدارية.</div>`:`<div class="mf-v-inputbox"><label for="mfVisitorBusinessName">اسم نشاطك التجريبي</label><input id="mfVisitorBusinessName" maxlength="80" autocomplete="organization" value="${html(state.name)}" placeholder="نشاطي التجريبي"></div><div class="mf-v-note mf-v-note--quiet">لا يلزم إعداد باقات أو أسعار. سننشئ الإعداد الافتراضي لاستخدام الحجز فقط.</div>`}</main><footer class="mf-v-actions">${state.step>1?'<button class="mf-v-secondary" type="button" id="mfVisitorBack">السابق</button>':'<button class="mf-v-secondary" type="button" id="mfVisitorLater">لاحقًا</button>'}<button class="mf-v-primary" type="button" id="mfVisitorNext" ${visitorLoading&&state.step===1?'disabled':''}>${state.step===2?'بدء التجربة':'التالي'}</button></footer></div>`;
  q('#mfVisitorClose')?.addEventListener('click',dismiss);q('#mfVisitorLater')?.addEventListener('click',dismiss);q('#mfVisitorBack')?.addEventListener('click',()=>{state.step=1;render();focusTitle();});q('#mfVisitorNext')?.addEventListener('click',next);
  qs('[data-v-type]',root).forEach(b=>b.addEventListener('click',()=>{state.type=b.dataset.vType;window.MyfntFieldFeedback?.clear?.(q('#mfVisitorActivities'));qs('[data-v-type]',root).forEach(chip=>{const yes=chip===b;chip.classList.toggle('is-selected',yes);chip.setAttribute('aria-pressed',String(yes));});}));
  q('#mfVisitorBusinessName')?.addEventListener('input',e=>state.name=e.target.value);
  root.onkeydown=e=>{if(e.key==='Escape'&&!visitorStepBusy){e.preventDefault();dismiss();return;}if(e.key!=='Tab')return;const nodes=qs('button:not([disabled]),input:not([disabled])',root).filter(el=>el.getClientRects().length);if(!nodes.length)return;if(e.shiftKey&&(document.activeElement===nodes[0]||!nodes.includes(document.activeElement))){e.preventDefault();nodes.at(-1).focus();}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0].focus();}};
 }
 let previousFocus=null;
 function focusTitle(){q('#mfVisitorTitle')?.focus({preventScroll:true});}
 function dismiss(){visitorEpoch++;visitorRows=null;visitorLoading=false;window.MyfntFieldFeedback?.clear?.();localStorage.setItem(DISMISS,String(Date.now()));const r=q('#mfVisitorOverlay');if(r)r.hidden=true;if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});}
 function show(){if(!window.MYFNT_PREVIEW&&!window.OzanScope?.read?.()&&window.MyfntUiState?.blockingSurfaceOpen?.(['mfVisitorOverlay']))return false;previousFocus=document.activeElement;const r=ensureOverlay(),catalog=window.MyfntActivityCatalog;visitorRows=catalog?.visitor()||window.MyfntVisitorActivityCatalog||[];visitorSource=catalog?.source()||'offline-defaults';visitorLoading=Boolean(catalog)&&navigator.onLine!==false;if(!typeDef()){state.type='';state.step=1;}const epoch=++visitorEpoch;render();r.hidden=false;focusTitle();catalog?.refresh().then(ok=>{if(epoch!==visitorEpoch||r.hidden||state.step!==1||visitorStepBusy)return;visitorLoading=false;if(ok){visitorRows=catalog.visitor();visitorSource=catalog.source();if(!typeDef())state.type='';render();focusTitle();}else{const next=q('#mfVisitorNext');if(next)next.disabled=false;}}).catch(()=>{if(epoch===visitorEpoch){visitorLoading=false;const next=q('#mfVisitorNext');if(next)next.disabled=false;}});return true;}
 function valid(){if(state.step===1&&!typeDef()){window.MyfntFieldFeedback.report(q('#mfVisitorActivities'),'اختر نوع نشاطك التجاري أولًا');return false;}return true;}
 let visitorStepBusy=false;
 async function next(){if(visitorStepBusy||visitorLoading&&state.step===1||!valid())return;visitorStepBusy=true;const b=q('#mfVisitorNext');if(b){b.disabled=true;b.setAttribute('aria-busy','true');}try{if(state.step===1){state.step=2;render();focusTitle();}else await finish();}catch(e){console.error('[Myfnt visitor setup]',e);showToast('تعذرت تهيئة التجربة. تحقق من مساحة التخزين وحاول مجددًا.','warning');}finally{visitorStepBusy=false;const x=q('#mfVisitorNext');if(x){x.disabled=false;x.removeAttribute('aria-busy');}}}
 function makeId(p){return `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;}
 async function finish(){if(session())throw Error("يوجد حساب مفتوح بالفعل");if(session())throw Error('تغيرت الجلسة أثناء التهيئة');const activity=typeDef();if(!activity)throw Error('قالب النشاط غير متاح');const active=activity.packages.findIndex(p=>p.active===true);const onboardingPackages=window.MyfntOnboardingPackages.build(activity,[active>=0?active:0]);const preset=onboardingPackages.map(p=>({name:p.name,icon:/^fa-[a-z0-9-]{1,60}$/.test(p.icon)?p.icon:'fa-star'}));onboardingPackages.forEach((p,i)=>p.icon=preset[i].icon);const selected=[preset[0].name];const label=state.name.trim()||'نشاطي التجريبي';const data=readData();data.users=Array.isArray(data.users)?data.users:[];data.companies=Array.isArray(data.companies)?data.companies:[];const existingSession=window.OzanScope?.read?.();const existingCompany=data.companies.find(c=>c.id===existingSession?.companyId&&c.isVisitorTrial);if(existingCompany){const r=q('#mfVisitorOverlay');if(r)r.hidden=true;showToast('تجربة الزائر محفوظة بالفعل');return;}const companyId=makeId('visitor-company'),userId=makeId('visitor-user'),now=new Date().toISOString();data.users.push({id:userId,name:label,phone:'+967000000000',companyId,provider:'visitor-trial',status:'trial',createdAt:now,updatedAt:now,isDemo:true,isVisitorTrial:true});data.companies.push({id:companyId,userId,name:label,type:state.type,activityLabel:activity.label,onboardingPackages,plan:'BASIC',status:'visitor-trial',createdAt:now,updatedAt:now,planStartedAt:now,planExpiresAt:new Date(Date.now()+30*86400000).toISOString(),isVisitorTrial:true,visitorPresetVersion:2,pendingApproval:true});writeData(data);localStorage.setItem(SESSION,JSON.stringify({userId,companyId,phone:'+967000000000',token:makeId('token'),sessionId:makeId('sess'),deviceId:localStorage.getItem('myfnt.device.id.v1')||makeId('device'),deviceName:'تجربة الزائر',createdAt:Date.now(),lastSeenAt:Date.now(),expires:Date.now()+7*86400000,demo:true}));localStorage.setItem(PENDING,JSON.stringify({companyId,type:state.type,name:label,selected,packagePreset:preset,featured:selected[0]||'',seasonPrice:0,price:0,deposit:0}));const r=q('#mfVisitorOverlay');if(r)r.hidden=true;showToast('أصبحت تجربة التقويم وإضافة الحجوزات جاهزة');location.reload();}
 let pendingAttempts=0,pendingBusy=false;
 async function applyPending(){
  if(pendingBusy)return;
  const raw=localStorage.getItem(PENDING);if(!raw)return;
  let p;try{p=JSON.parse(raw);}catch{return;}
  pendingBusy=true;
  try{
   await window.MyfntAuthBoot?.ready;
   const sess=session(),company=currentCompany();
   if(sess?.demo!==true||!company?.isVisitorTrial||String(sess.companyId)!==String(p.companyId)||String(company.id)!==String(p.companyId))return;
   if([1,2].includes(company.visitorPresetVersion)){
    if(!window.MyfntLocal?.seedVisitorPackages)throw Error('مخزن الباقات غير جاهز');
    if(p.type!==company.type)throw Error('اختلاف نشاط الزائر');
    await window.MyfntLocal.seedVisitorPackages({companyId:sess.companyId,userId:sess.userId,preset:p.packagePreset});
    if(session()?.sessionId!==sess.sessionId)return;
    await window.MyfntHydration?.hydrate?.({reason:'visitor-packages-seeded'});
   }
   // Existing trial workspaces (including old pending markers) are not rewritten.
   if(session()?.sessionId!==sess.sessionId||localStorage.getItem(PENDING)!==raw)return;
   localStorage.removeItem(PENDING);
   if(sessionStorage.getItem('myfnt.visitor.open-booking-after-setup.v1')==='1'){sessionStorage.removeItem('myfnt.visitor.open-booking-after-setup.v1');setTimeout(()=>{if(typeof window.openBookingForm==='function')window.openBookingForm();else document.getElementById('addBookingBtn')?.click();},400);}
  }catch(error){console.warn('[Myfnt visitor packages]',error);if(++pendingAttempts<12)setTimeout(applyPending,800);}
  finally{pendingBusy=false;}
 }
 function showExpired(domain){let root=q('#mfVisitorExpiredOverlay');if(!root){root=document.createElement('section');root.id='mfVisitorExpiredOverlay';root.className='mf-visitor-overlay';document.body.append(root)}root.innerHTML=`<div class="mf-v-expired"><div class="mf-v-expired__body"><div class="mf-v-expired__icon"><i class="fa-solid fa-crown"></i></div><h2>انتهت تجربة الزائر</h2><p>لقد وصلت للحد التجريبي في ${domain==='payments'?'السندات':'الحجوزات'}. أنشئ حسابًا حقيقيًا الآن حتى تواصل العمل وتُرسل طلب الاشتراك للمراجعة.</p><div class="mf-v-usage"><div><strong>${usage('bookings')} / 5</strong><small>الحجوزات</small></div><div><strong>غير متاح</strong><small>السندات</small></div></div><div class="mf-v-benefits"><span><i class="fa-solid fa-check"></i> حفظ مستمر لبيانات شركتك</span><span><i class="fa-solid fa-check"></i> مزامنة وخطط اشتراك حقيقية</span><span><i class="fa-solid fa-check"></i> مراجعة واعتماد من الإدارة</span></div></div><div class="mf-v-actions"><button class="mf-v-secondary" id="mfExpiredClose" type="button">إغلاق</button><button class="mf-v-primary" id="mfExpiredSignup" type="button">إنشاء حساب حقيقي</button></div></div>`;root.hidden=false;q('#mfExpiredClose')?.addEventListener('click',()=>root.hidden=true);q('#mfExpiredSignup')?.addEventListener('click',()=>{root.hidden=true;window.OzanAuth?.open?.()});}
 function canCreate(domain){if(!isTrial())return true;if(domain==='payments'){showToast('السندات غير متاحة للزائر','warning');return false;}if(usage(domain)>=limit(domain)){showExpired(domain);return false}if(remaining(domain)===1)showToast('تبقت لك عملية واحدة فقط في التجربة','warning');return true;}
 async function maybePrompt(){
  const boot=await window.MyfntAuthBoot?.ready;
  if(session()||boot?.savedCredential)return;
  const last=Number(localStorage.getItem(DISMISS)||0);if(last&&Date.now()-last<12*3600000)return;
  const launch=()=>{if(session())return;if(!show())setTimeout(launch,500);};
  if(window.MYFNT_PREVIEW){setTimeout(launch,250);return;}if(window.MyfntUiState?.scheduleWhenClear){window.MyfntUiState.scheduleWhenClear({key:'visitor-trial',delayMs:3000,excludeIds:['mfVisitorOverlay'],callback:launch,pollMs:500});return;}
  setTimeout(launch,3000);
 }
 function initVisitorExperience(){maybePrompt().catch(e=>console.warn('[visitor boot]',e));setTimeout(applyPending,450);}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initVisitorExperience,{once:true});else initVisitorExperience();
 window.MyfntVisitorTrial={isActive:isTrial,usage,limit,remaining,canCreate,show,showExpired};

 // Visitor UI is intentionally narrow; this does not replace server authorization.
 document.addEventListener('click',event=>{
   if(!isTrial())return;
   const node=event.target.closest('button,a,[role="button"]');if(!node)return;
   const id=node.id||'';
   const allowed=['addBookingBtn','menuBtn','monthPrev','monthNext','monthTitle','calendarCollapseBtn','calendarToggleBtn'];
   if(id&&allowed.includes(id))return;
   if(node.closest('#calendarGrid,#bookingWindow,#monthPickerWindow,#dayBookingsWindow,#availableDatesWindow,#ozGuestGate'))return;
   const forbidden=node.closest('[data-window-target],[data-open-window],#openBackupCenter,#notificationBtn,#searchBtn,#receiptBtn,#packagesBtn');
   if(forbidden){event.preventDefault();event.stopImmediatePropagation();showToast('الزائر يستطيع تصفح التقويم وإضافة حجز فقط','warning');}
 },true);
})();
