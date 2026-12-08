/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إدارة الجلسات والأجهزة والإعدادات التشغيلية.
 * الدوال الأساسية الموجودة: `denied`، `ensureCurrentSession`، `renderTeam`، `renameCurrentSession`، `activityContext`.
 * نقطة التكامل: `OzanPermissions`، `MyfntPrimaryDevice`، `OzanProductionTools`.
 * آلية العمل والأداء: تحقق من الجهاز الرئيسي قبل تغييرات الإعدادات الحساسة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* OZAN 2.2.3: functional offline team preview, scoped by company; NOT an authorization boundary. */
'use strict';
(()=>{
 const el=id=>document.getElementById(id),session=()=>window.OzanScope?.read(),auth=()=>window.OzanAuth;
 const html=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const CAPS=[['bookings.read','عرض الحجوزات','fa-calendar-days'],['bookings.write','إضافة وتعديل الحجوزات','fa-calendar-plus'],['payments.write','قبض الدفعات والسندات','fa-file-invoice-dollar'],['packages.write','تعديل الباقات والأسعار','fa-tags'],['settings.write','إعدادات النظام والتقويم','fa-gears'],['team.read','عرض الجلسات','fa-laptop-mobile'],['team.write','إدارة الجلسات','fa-mobile-screen-button'],['exports.read','تصدير البيانات','fa-file-export'],['support.write','بريد الدعم','fa-envelope-open-text'],['messages.approve','الموافقة على رسائل SMS القصوى','fa-shield-halved']];
 const ROLES={owner:CAPS.map(x=>x[0])};
 const workspace=()=>{const s=session();return s?'ozan.tools.v221.'+encodeURIComponent(s.companyId):'';};
 const read=()=>{try{return JSON.parse(localStorage.getItem(workspace())||'{}')}catch{return {}}};
 const save=x=>{localStorage.setItem(workspace(),JSON.stringify(x));};
 const current=()=>{const s=session(),data=auth()?.data;return s&&data?{s,user:data.users.find(u=>u.id===s.userId),company:data.companies.find(c=>c.id===s.companyId)}:null;};
 // Step21L: one principal account, multiple device sessions. Legacy role/permission helpers
 // remain as compatibility shims for older modules, but no longer divide access by role.
 const owner=()=>Boolean(current()?.user);
 const permissions=()=>current()?.user?CAPS.map(a=>a[0]):[];
 const can=cap=>Boolean(current()?.user)&&CAPS.some(a=>a[0]===cap)&&(!(['settings.write','packages.write','team.write'].includes(cap))||window.MyfntPrimaryDevice?.isPrimary?.()===true);
 function denied(cap){if(can(cap))return false;showToast(!owner()?'سجّل الدخول لتنفيذ هذا الإجراء':'هذا الإجراء يتطلب الجهاز الرئيسي لإدارة إعدادات الشركة','warning');return true;}
 window.OzanPermissions={caps:CAPS,roles:ROLES,can,owner,permissions,denied};
 const logged=()=>{if(!session()){auth()?.open?.();return false;}return true;};
 const DEVICE_ID_KEY='myfnt.device.id.v1',DEVICE_NAME_KEY='myfnt.device.name.v1',SESSION_STORE='ozan.auth.session.v1';
 const randomId=()=>crypto?.randomUUID?.()||('sess-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
 const deviceId=()=>{let id=localStorage.getItem(DEVICE_ID_KEY);if(!id){id=randomId();try{localStorage.setItem(DEVICE_ID_KEY,id);}catch{}}return id;};
 const inferredDeviceName=()=>{const platform=navigator.userAgentData?.platform||navigator.platform||'';const mobile=navigator.userAgentData?.mobile||/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent||'');if(/android/i.test(platform+navigator.userAgent))return 'هاتف Android';if(/iphone|ipad/i.test(platform+navigator.userAgent))return 'iPhone / iPad';if(/win/i.test(platform))return 'كمبيوتر Windows';if(/mac/i.test(platform))return 'جهاز Mac';return mobile?'هاتف هذا الجهاز':'هذا الكمبيوتر';};
 const knownDeviceName=()=>String(localStorage.getItem(DEVICE_NAME_KEY)||'').trim()||inferredDeviceName();
 // Stage 10: local-only primary device preference. Laravel must enforce this on every write.
 const primaryKey=()=>{const s=session();return s?'myfnt.primary-device.v1.'+encodeURIComponent(s.companyId):'';};
 // Stage 11: local-only UX guard. Never treat this record as a server authorization token.
 const primaryInfo=()=>{const key=primaryKey();if(!key)return null;try{const value=localStorage.getItem(key);if(!value)return null;const item=JSON.parse(value),s=session();return item&&typeof item==='object'&&typeof item.deviceId==='string'&&item.deviceId.length>0&&item.companyId===s?.companyId?item:null}catch{return null}};
 const primaryAssignmentPresent=()=>{const key=primaryKey();try{return !!key&&localStorage.getItem(key)!==null}catch{return true}};
 const localSessionMatches=()=>{const s=session();return !!s&&!!s.userId&&!!s.companyId&&(!s.deviceId||s.deviceId===deviceId());};
 const isServerSession=()=>Boolean(session()&&session().demo!==true);
 // جلسات Laravel: لا نعتمد معرف المتصفح القديم أو علامة localStorage لتحديد الجهاز الرئيسي.
 const primaryStatus=()=>{
  const s=session();
  if(isServerSession())return {...window.MyfntServerSession?.primaryStatus?.(s),primaryDeviceName:''};
  const p=primaryInfo();const valid=localSessionMatches();
  return {deviceId:deviceId(),primaryDeviceId:p?.deviceId||'',assigned:primaryAssignmentPresent(),
   isPrimary:Boolean(valid&&p&&p.deviceId===deviceId()),primaryDeviceName:p?.name||'',
   enforcement:'demo-local',serverVerified:false};
 };
 const isPrimary=()=>primaryStatus().isPrimary===true;
 // إسناد محلي للتجربة القديمة فقط؛ جلسات Laravel تستخدم POST موثقًا بكلمة المرور.
 const assignPrimary=()=>{const s=session();if(!s||s.demo!==true||!localSessionMatches()||!current()?.user)return false;const existing=primaryInfo();if(primaryAssignmentPresent()&&(!existing||existing.deviceId!==deviceId()))return false;const entry={deviceId:deviceId(),name:knownDeviceName(),assignedAt:existing?.assignedAt||new Date().toISOString(),companyId:s.companyId,schemaVersion:2};try{localStorage.setItem(primaryKey(),JSON.stringify(entry));document.dispatchEvent(new Event('myfnt:primary-device-changed'));return true}catch{return false}};
 window.MyfntPrimaryDevice=Object.freeze({isPrimary,status:primaryStatus,assign:assignPrimary,deviceId});
 const sessionsKey=()=>{const s=session();return s?`myfnt.sessions.v1.${encodeURIComponent(s.userId)}.${encodeURIComponent(s.companyId)}`:'';};
 const readSessions=()=>{try{const rows=JSON.parse(localStorage.getItem(sessionsKey())||'[]');return Array.isArray(rows)?rows:[]}catch{return []}};
 const saveSessions=rows=>{const key=sessionsKey();if(!key)return;try{localStorage.setItem(key,JSON.stringify(rows.slice(0,40)));}catch{}};
 function ensureCurrentSession(){const s=session();if(!s)return null;if(isServerSession())return {id:s.sessionId,deviceId:s.deviceId,name:s.deviceName||knownDeviceName(),current:true};let changed=false;if(!s.sessionId){s.sessionId=randomId();changed=true;}if(!s.deviceId){s.deviceId=deviceId();changed=true;}if(!s.deviceName){s.deviceName=knownDeviceName();changed=true;}if(!s.createdAt){s.createdAt=Date.now();changed=true;}s.lastSeenAt=Date.now();if(changed)try{localStorage.setItem(SESSION_STORE,JSON.stringify(s));}catch{}
  const rows=readSessions(),i=rows.findIndex(x=>x.id===s.sessionId),row={id:s.sessionId,deviceId:s.deviceId,name:s.deviceName||knownDeviceName(),createdAt:Number(s.createdAt||Date.now()),lastSeenAt:Date.now(),browser:navigator.userAgentData?.brands?.map(x=>x.brand).join(', ')||(/Chrome/i.test(navigator.userAgent)?'Chrome':/Safari/i.test(navigator.userAgent)?'Safari':'المتصفح'),platform:navigator.userAgentData?.platform||navigator.platform||'',current:true};
  rows.forEach(x=>x.current=false);if(i>=0)rows[i]={...rows[i],...row};else rows.unshift(row);rows.sort((a,b)=>Number(b.lastSeenAt||0)-Number(a.lastSeenAt||0));saveSessions(rows);return row;
 }
 const fmtSeen=t=>{const n=Number(t||0);if(!n)return 'غير معروف';const d=Math.max(0,Date.now()-n);if(d<60000)return 'الآن';if(d<3600000)return `منذ ${Math.max(1,Math.floor(d/60000))} د`;if(d<86400000)return `منذ ${Math.max(1,Math.floor(d/3600000))} س`;return new Date(n).toLocaleDateString('ar-YE-u-nu-latn',{year:'numeric',month:'short',day:'numeric'});};
 let teamLoad=0;
 const sessionScope=()=>{const v=session();return `${v?.companyId||''}|${v?.userId||''}|${v?.sessionId||''}`;};
 const sessionDate=v=>{if(!v)return 'غير متاح';const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString('ar-YE-u-nu-latn',{timeZone:'Asia/Aden',dateStyle:'medium',timeStyle:'short'}):'غير متاح';};
 function serverSessionCard(x,manage){
  const I=window.MyfntDeviceIcons,field=(k,v,icon='')=>`<div><small>${k}</small><b>${icon}${html(v||'غير متاح')}</b></div>`;
  return `<article class="oz-member-card mf-server-session ${x.current?'is-current':''}"><div class="mf-session-title"><strong>${html(x.device_name||'جلسة')}</strong><small>${x.primary?'رئيسي · ':''}${x.current?'هذه الجلسة · ':''}${x.active?'صالحة':'منتهية / ملغاة'}</small></div><div class="mf-session-grid">${field('تسجيل الجلسة',sessionDate(x.created_at))}${field('آخر ظهور',sessionDate(x.last_seen_at))}${field('المتصفح',[x.browser_name,x.browser_version].filter(Boolean).join(' '),I?.icon(x.browser_name))}${field('النظام',[x.os_name,x.os_version].filter(Boolean).join(' '),I?.icon(x.os_name))}${field('نوع الجهاز',({mobile:'هاتف',tablet:'لوحي',desktop:'كمبيوتر'})[x.device_kind]||x.device_kind,I?.icon(x.device_kind))}${field('الدولة / المدينة (تقديري)',[x.country_name||x.country_code,x.city].filter(Boolean).join(' · '),I?.flag(x.country_code))}${field('القارة',x.continent||x.continent_code,I?.icon('globe'))}${field('مصدر الدخول',x.entry_source?I?.sourceName(x.entry_source):'غير مسجل',I?.icon(x.entry_source))}${field('معرف المتصفح',x.visitor_ref?x.visitor_ref.slice(0,12):null)}${field('سلاسل الترقيم',(x.series||[]).join('، '))}</div>${manage&&x.can_revoke?`<button type="button" class="oz-prod-quiet mf-revoke-open">حذف الجلسة</button><form class="mf-revoke-session" data-session-id="${html(x.id)}" hidden autocomplete="off"><p>سيتم إلغاء دخول الجهاز؛ لن تحذف بياناته المحلية أو السندات. تأكد من رفع أعماله أولًا.</p><label>كلمة مرور حسابك<input type="password" autocomplete="current-password" required maxlength="128"></label><div class="oz-form-actions"><button type="submit" class="oz-prod-primary">تأكيد حذف الجلسة</button><button type="button" class="oz-prod-quiet mf-revoke-cancel">إلغاء</button></div><small role="status"></small></form>`:''}</article>`;
 }
 async function loadServerSessions(page=1){
  const host=el('ozTeamDrafts');if(!host)return;const key=sessionScope(),id=++teamLoad;host.textContent='جارٍ جلب الجلسات من الخادم…';
  try{const r=await window.OzanApi.request('/sessions?page='+page,{method:'GET'});if(id!==teamLoad||key!==sessionScope())return;
   const current=session();if(!r?.ok||r.company_id!==current?.companyId||r.current_session_id!==current?.sessionId||!Array.isArray(r.sessions))throw Error('تعذر التحقق من جلسات الشركة.');
   host.innerHTML=`<p class="oz-prod-muted">${r.can_manage?'الجلسات الصالحة للشركة على الخادم':'جلستك الحالية فقط؛ إدارة بقية الجلسات من الجهاز الرئيسي.'}</p><p class="oz-prod-muted">الموقع تقدير IP وليس GPS. معلومات الجهاز هي آخر معلومات متاحة، والمصدر من أول نبض للجلسة. معرف المتصفح عشوائي خاص بالموقع؛ قد يتغير عند حذف الكوكيز.</p>`+(r.usage?`<p class="oz-prod-muted">الأجهزة: ${Number(r.usage.devices)} / ${r.usage.limits?.devices??'غير محدود'} · الجلسات: ${Number(r.usage.sessions)} / ${r.usage.limits?.sessions??'غير محدود'}</p>`:'')+r.sessions.filter(x=>x.current||x.active===true).map(x=>serverSessionCard(x,r.can_manage===true)).join('')+`<div class="oz-form-actions">${page>1?`<button type="button" data-team-page="${page-1}">السابق</button>`:''}${r.next_page?`<button type="button" data-team-page="${Number(r.next_page)}">التالي</button>`:''}</div>`;
  }catch(e){if(id===teamLoad&&key===sessionScope())host.textContent='تعذر جلب الجلسات المعتمدة. تحقق من الاتصال ثم اضغط تحديث.';}
 }
 for(const event of ['ozan:auth-changed','ozan:scope-changed','myfnt:primary-device-changed'])document.addEventListener(event,()=>{++teamLoad;const host=el('ozTeamDrafts');if(host)host.textContent='';if(el('ozTeamWindow')?.classList.contains('is-open')&&session())renderTeam();});
 el('ozTeamDrafts')?.addEventListener('click',e=>{const p=e.target.closest('[data-team-page]');if(p){loadServerSessions(Number(p.dataset.teamPage));return;}const card=e.target.closest('.mf-server-session'),form=card?.querySelector('.mf-revoke-session');if(!form)return;if(e.target.closest('.mf-revoke-open')){form.hidden=false;form.querySelector('input')?.focus();}if(e.target.closest('.mf-revoke-cancel')){form.reset();form.hidden=true;}});
 el('ozTeamDrafts')?.addEventListener('submit',async e=>{const form=e.target.closest('.mf-revoke-session');if(!form)return;e.preventDefault();if(!isPrimary()||form.dataset.busy)return;const key=sessionScope(),input=form.querySelector('input'),status=form.querySelector('[role=status]'),button=form.querySelector('[type=submit]');form.dataset.busy='1';button.disabled=true;let password=input.value;input.value='';
  try{const r=await window.OzanApi.request('/sessions/'+encodeURIComponent(form.dataset.sessionId)+'/revoke',{method:'POST',body:{password}});if(key!==sessionScope())return;if(!r?.ok){status.textContent=r?.code==='REAUTH_REQUIRED'?'كلمة المرور غير صحيحة.':'لم يؤكد الخادم حذف الجلسة؛ حاول مجددًا.';return;}form.reset();await loadServerSessions();showToast('تم إلغاء الجلسة على الخادم','success');}catch(e){status.textContent='تعذر إلغاء الجلسة.';}finally{password='';delete form.dataset.busy;button.disabled=false;}});
 function renderTeam(){const cur=ensureCurrentSession(),rows=readSessions();const badge=el('myfntPrimaryDeviceStatus'),btn=el('myfntAssignPrimaryDevice');
  const info=primaryStatus();
  if(badge)badge.textContent=info.isPrimary?(isServerSession()?'هذا الجهاز هو الرئيسي المعتمد في Laravel':'هذا الجهاز هو الرئيسي محليًا — معاينة المطورين'):
   info.serverVerified?(info.assigned?'الجهاز الرئيسي محفوظ على الخادم؛ يمكنك نقله هنا بكلمة المرور.':'لا يوجد جهاز رئيسي معتمد بعد.'):
   isServerSession()?'جارٍ التحقق من صلاحية الجهاز مع Laravel…':
   info.assigned?'الجهاز الرئيسي المحلي: '+info.primaryDeviceName:'لم يتم تعيين جهاز رئيسي محليًا';
  if(btn){btn.hidden=info.isPrimary;btn.disabled=isServerSession()&&!info.serverVerified;
   btn.innerHTML='<i class="fa-solid fa-mobile-screen-button"></i> '+(isServerSession()?'نقل الجهاز الرئيسي إلى هذه الجلسة':'تعيين هذا الجهاز رئيسيًا');}
  if(info.isPrimary&&el('myfntPrimaryTransferForm'))el('myfntPrimaryTransferForm').hidden=true;
  const input=el('ozDeviceSessionName');if(input&&cur)input.value=cur.name||knownDeviceName();const host=el('ozTeamDrafts');if(!host)return;if(isServerSession()){loadServerSessions();return;}++teamLoad;host.innerHTML=rows.length?rows.map(x=>`<article class="oz-member-card ${x.current?'is-current':''}"><span class="oz-member-avatar"><i class="fa-solid ${x.current?'fa-mobile-screen-button':'fa-display'}"></i></span><div><strong>${html(x.name||'جهاز بدون اسم')} ${x.current?'<em class="mf-session-current">هذه الجلسة</em>':''}</strong><small>${html([x.platform,x.browser].filter(Boolean).join(' · ')||'جهاز معروف')}</small><small>آخر نشاط: ${html(fmtSeen(x.lastSeenAt))}</small></div></article>`).join(''):'<p class="oz-prod-muted">لا توجد جلسات مسجلة محليًا بعد.</p>';}
 function renameCurrentSession(name){const s=session();if(!s)return false;name=String(name||'').trim().replace(/\s+/g,' ');if(name.length<2||name.length>50)return false;s.sessionId=s.sessionId||randomId();s.deviceId=s.deviceId||deviceId();s.deviceName=name;s.lastSeenAt=Date.now();try{localStorage.setItem(DEVICE_NAME_KEY,name);localStorage.setItem(SESSION_STORE,JSON.stringify(s));}catch{return false;}const rows=readSessions(),i=rows.findIndex(x=>x.id===s.sessionId),row={id:s.sessionId,deviceId:s.deviceId,name,createdAt:Number(s.createdAt||Date.now()),lastSeenAt:Date.now(),browser:navigator.userAgentData?.brands?.map(x=>x.brand).join(', ')||'',platform:navigator.userAgentData?.platform||navigator.platform||'',current:true};rows.forEach(x=>x.current=false);if(i>=0)rows[i]={...rows[i],...row};else rows.unshift(row);saveSessions(rows);
  if(isServerSession())try{localStorage.setItem('myfnt.session.rename.pending.v1.'+encodeURIComponent(s.companyId),name);}catch{}
  return true;}
 let sessionRenameInFlight=null;
 async function syncPendingSessionName(){
  const s=session();if(!s||s.demo===true)return true;
  const key='myfnt.session.rename.pending.v1.'+encodeURIComponent(s.companyId);
  let name='';try{name=String(localStorage.getItem(key)||'').trim();}catch{}
  if(!name)return true;
  if(!navigator.onLine||!window.OzanApi?.request)return false;
  if(sessionRenameInFlight)return sessionRenameInFlight;
  const task=(async()=>{try{
   const result=await window.OzanApi.request('/sessions/current/name',{method:'POST',body:{name}});
   if(result?.ok){if(localStorage.getItem(key)===name)localStorage.removeItem(key);return true;}
   return false;
  }catch{return false;}})();sessionRenameInFlight=task;
  try{return await task;}finally{if(sessionRenameInFlight===task)sessionRenameInFlight=null;}
 }
 function activityContext(){const x=current(),t=window.OzanAuthData?.businessTypes?.find(v=>v.id===x?.company?.type);return x?.company?.activityLabel?{...t,label:x.company.activityLabel}:t||{label:'نشاطك',description:'إدارة حجوزات ودفعات نشاطك باحتراف.'};}
 // RC92: لا نخترع سنة اشتراك جديدة إذا اختفت قيمة الانتهاء من السجل؛ التاريخ يحدده مصدر الاشتراك فقط.
 function ensureSubscriptionDates(){return current()?.company||null;}
 const formatSubDate=v=>v?new Date(v).toLocaleDateString('ar-YE-u-nu-latn',{year:'numeric',month:'long',day:'numeric'}):'—';
 function planDescription(p,activity){return `${p.tagline||p.features_note||`${p.name_ar} مناسبة لـ${activity.label}.`}`;}
 const planLimit=v=>v===-1||v==null?'غير محدود':Number(v).toLocaleString('en-US');
 const planYes=v=>v===true?'<i class="fa-solid fa-circle-check"></i> متاح':'<i class="fa-solid fa-circle-xmark"></i> غير متاح';
 // يوضح وصف الميزة الفرق بين استحقاق الباقة وتفعيل مزود خارجي حقيقي.
 const planIntegration=v=>v===true?'<i class="fa-solid fa-circle-info"></i> ضمن الخطة · غير مربوط':'<i class="fa-solid fa-circle-xmark"></i> غير متاح';
 const bytesLabel=v=>v==null?'غير محدود':Number(v)<=0?'غير متاح':Number(v)>=1073741824?`${(Number(v)/1073741824).toLocaleString('en-US',{maximumFractionDigits:1})} GB`:`${Math.round(Number(v)/1048576).toLocaleString('en-US')} MB`;
 function planDetails(p){const rows=[
  ['fa-calendar-check','عدد الحجوزات',planLimit(p.bookings_limit)],
  ['fa-user-group','عدد مستخدمي الشركة',planLimit(p.users_limit)],
  ['fa-message','عدد الرسائل الشهرية',planLimit(p.sms_monthly_limit)],
  ['fa-comments','عدد الرسائل السنوية',planLimit(p.sms_yearly_limit)],
  ['fa-mobile-screen-button','عدد أرقام الرسائل',planLimit(p.message_numbers_limit)],
  ['fa-tags','عدد الباقات',planLimit(p.packages_limit)],
  ['fa-calendar-days','مزامنة Google Calendar',planIntegration(p.google_calendar_sync)],
  ['fa-hard-drive','مزامنة Google Drive',planIntegration(p.google_drive_sync)],
  ['fa-cloud','المزامنة مع Cloud',planIntegration(p.cloud_sync)],
  ['fa-link','عدد حسابات التكامل',planLimit(p.integration_accounts_limit)],
  ['fa-database','نسخة احتياطية مخصصة',planYes(p.manual_backup)],
  ['fa-clock-rotate-left','نسخة احتياطية يومية',planIntegration(p.daily_backup)],
  ['fa-database','مساحة النسخ الاحتياطية',bytesLabel(p.backup_storage_bytes)],
  ['fa-layer-group','عدد النسخ المحفوظة',planLimit(p.backup_retention_limit)],
  ['fa-trash','الاستعادة من المهملات',planYes(p.trash_restore)],
  ['fa-calendar-day','مدة الاحتفاظ بالمهملات',p.trash_retention_days==null?'غير محدود':`${Number(p.trash_retention_days).toLocaleString('en-US')} يوم`],
  ['fa-file-excel','تصدير الحجوزات إلى Excel',planYes(p.bookings_excel_export)],
  ['fa-file-export','تصديرات شهرية',planLimit(p.exports_monthly_limit)],
  ['fa-receipt','تنزيل سند الحجز',planYes(p.booking_receipt_download)],
  ['fa-file-invoice-dollar','تنزيل سند القبض',planYes(p.payment_receipt_download)],
  ['fa-paper-plane','إرسال تلقائي بدون موافقة',planIntegration(p.auto_message_send)],
  ['fa-comment-sms','بوابة SMS مخصصة',planIntegration(p.custom_sms_gateway)],
  ['fa-comment-sms','مركز رسائل متقدم',planYes(p.advanced_message_center)],
  ['fa-building','إعدادات شركة متقدمة',planYes(p.advanced_company_settings)],
  ['fa-calendar-week','تخصيص التقويم المتقدم',planYes(p.calendar_customization)],
  ['fa-sliders','تخصيص فورم الحجز',planYes(p.booking_form_customization)]
 ];return rows.map(([icon,label,value])=>`<span class="mf-plan-detail"><i class="fa-solid ${icon}"></i><small>${html(label)}</small><b>${value}</b></span>`).join('');}
 function renderPlan(){const d=read(),x=current();if(!x)return;const company=ensureSubscriptionDates(),activity=activityContext(),bookings=(window.MyfntRepositories?.bookings?.all?.()||[]),payments=(window.MyfntRepositories?.payments?.all?.()||[]),members=readSessions().length;
  const registry=window.MyfntPlans,subscription=registry?.subscriptionStatus?.()||{},currentCode=subscription.effectiveCode||registry?.defaultCode?.()||'BASIC',plans=registry?.all?.()||[];
  if(!plans.length){el('ozPlanContent').innerHTML='<div class="oz-prod-panel"><h3><i class="fa-solid fa-spinner fa-spin"></i> جارٍ تحميل الخطط...</h3></div>';registry?.ready?.().then(renderPlan).catch(()=>{});return;}
  const limit=v=>v===-1||v==null?'∞':Number(v).toLocaleString('en-US'),price=(v,c='YER')=>v==null?'غير محدد':`${Number(v).toLocaleString('en-US')} ${c==='YER'?'ر.ي':c}`;
  const planIcon={BASIC:'fa-seedling',PLUS:'fa-bolt',ULTRA:'fa-crown'};
  const request=serverUpgradeRequests.find(r=>['pending','cancel_requested'].includes(r.status));
  const active=plans.find(p=>p.code===currentCode)||plans.find(p=>p.code===registry?.defaultCode?.())||plans[0];
  const verifiedAccess=window.MyfntAccess?.getState?.()||{};
  const verified=verifiedAccess.serverStatus==='verified';
  const serverStart=verified?verifiedAccess.planStartsAt:null;
  const serverEnd=verified?verifiedAccess.planExpiresAt:null;
  const serverSms=verified?verifiedAccess.smsWalletBalance:null;
  const cards=plans.map(p=>{const current=p.code===currentCode;return `<article class="mf-plan-card ${current?'is-current':''} ${p.code==='ULTRA'?'is-ultra':''} ${request?'is-locked':''}" data-plan-card="${html(p.code)}"><div class="mf-plan-card__top"><span class="mf-plan-icon"><i class="fa-solid ${planIcon[p.code]||'fa-layer-group'}"></i></span><div><div class="mf-plan-card__head"><span class="mf-plan-code">${html(p.code)}</span>${current?'<b><i class="fa-solid fa-circle-check"></i> الحالية</b>':''}${p.code==='ULTRA'?'<em class="mf-plan-best">كل الميزات</em>':''}</div><h3>${html(p.name_ar)} <small>${html(p.name_en)}</small></h3></div></div><p class="mf-plan-note">${html(planDescription(p,activity))}</p><div class="mf-plan-prices"><span><small>شهري</small><b>${price(p.monthly_price,p.currency)}</b></span><span><small>سنوي</small><b>${price(p.annual_price,p.currency)}</b></span></div><div class="mf-plan-feature-grid"><span><i class="fa-solid fa-calendar-check"></i><small>الحجوزات</small><b>${limit(p.bookings_limit)}</b></span><span><i class="fa-solid fa-user-group"></i><small>المستخدمون</small><b>${limit(p.users_limit)}</b></span><span><i class="fa-solid fa-message"></i><small>SMS شهري</small><b>${limit(p.sms_monthly_limit)}</b></span><span><i class="fa-solid fa-mobile-screen"></i><small>أرقام الرسائل</small><b>${limit(p.message_numbers_limit)}</b></span><span><i class="fa-solid fa-tags"></i><small>الباقات</small><b>${limit(p.packages_limit)}</b></span><span><i class="fa-solid fa-database"></i><small>النسخ</small><b>${limit(p.backup_retention_limit)}</b></span></div><button type="button" class="mf-plan-more" data-plan-more="${html(p.code)}" aria-expanded="false"><i class="fa-solid fa-chevron-down"></i><span>عرض المزيد</span></button><div class="mf-plan-details" data-plan-details="${html(p.code)}" hidden>${planDetails(p)}</div>${!current&&!request?`<button type="button" class="mf-plan-upgrade" data-plan-upgrade="${html(p.code)}"><i class="fa-solid fa-arrow-up-right-dots"></i> اختيار الخطة</button>`:''}${request?'<div class="mf-plan-lock"><i class="fa-solid fa-lock"></i> الاختيار مغلق أثناء مراجعة طلب الترقية</div>':''}</article>`}).join('');
  el('ozPlanContent').innerHTML=`<div class="oz-plan-hero"><div><span>${html(activity.label)} · اشتراك شركتك</span><h3><i class="fa-solid ${planIcon[active?.code]||'fa-crown'}"></i> ${html(active?.code||'ULTRA')} — ${html(active?.name_ar||'الترا')}</h3><p>${html(planDescription(active,activity))}</p>${subscription.downgraded?'<p class="mf-plan-expired-note"><i class="fa-solid fa-circle-info"></i> انتهت مدة الخطة السابقة. تم الرجوع تلقائيًا إلى BASIC دون حذف الحجوزات أو السندات. القيود تطبق على العمليات الجديدة فقط.</p>':''}</div><div class="oz-plan-mini"><span><b>${bookings.length}</b> حجز</span><span><b>${payments.length}</b> سند</span><span><b>${members}</b> جلسة</span></div></div><div class="mf-sub-dates"><span><i class="fa-solid fa-server"></i><small>مصدر بيانات الاشتراك</small><b>${verified?'الخادم · تم التحقق':'بيانات محلية · بانتظار التحقق'}</b></span><span><i class="fa-solid fa-message"></i><small>رصيد الرسائل الخادمي</small><b>${serverSms===null?'غير متاح':Number(serverSms).toLocaleString('en-US')}</b></span><span><i class="fa-solid fa-calendar-plus"></i><small>بداية الاشتراك</small><b>${html(formatSubDate(serverStart||company?.planStartedAt))}</b></span><span><i class="fa-solid fa-calendar-xmark"></i><small>انتهاء الاشتراك</small><b>${html(formatSubDate(serverEnd||subscription.expiresAt||company?.planExpiresAt))}</b></span></div>${request?`<div class="mf-upgrade-pending ${request.status==='cancel_requested'?'is-cancel-requested':''}"><i class="fa-solid ${request.status==='cancel_requested'?'fa-ban':'fa-hourglass-half'}"></i><div><strong>${request.status==='cancel_requested'?'طلب إلغاء الترقية قيد المراجعة':(request.deliveryStatus==='local_only'?'طلب ترقية محفوظ على الجهاز':'طلب تغيير الخطة قيد المراجعة')}</strong><small>${html(request.planCode)} · ${html(request.cycle==='annual'?'سنوي':'شهري')} · ${request.total===null||request.total===undefined?'بانتظار التسعير':Number(request.total).toLocaleString('en-US')} ${html(request.quotedCurrency||'')} · ${html(request.paymentLabel)}${request.paymentAccount?' · '+html(request.paymentAccount):''}</small>${request.notes?`<small class="mf-upgrade-pending__note">${html(request.notes)}</small>`:''}${request.deliveryStatus==='local_only'?'<small class="mf-upgrade-pending__note">محفوظ محليًا · لم يُرسل إلى الإدارة</small>':''}<small class="mf-upgrade-cancel-note">وصل الطلب إلى Laravel وينتظر مراجعة الإدارة.</small></div></div>`:''}<div class="mf-plan-grid">${cards}</div>`;
  el('ozPlanRenew').hidden=true;el('ozPlanRenew').disabled=true;}
 let serverUpgradeRequests=[];
 async function refreshServerUpgradeRequests(){
  const result=await window.OzanApi?.request?.('/subscription/upgrade-requests',{method:'GET'});
  if(result?.ok&&Array.isArray(result.requests)){
   serverUpgradeRequests=result.requests.map(x=>({id:x.id,planCode:x.plan_code,status:x.status==='pending_review'?'pending':x.status,
     deliveryStatus:'server_pending',notes:x.note||'',paymentLabel:x.payment_method_code||'من الخادم',
     cycle:x.billing_cycle||'',total:x.quoted_amount_minor,quotedCurrency:x.quoted_currency||'',createdAt:x.created_at}));
  }
  return serverUpgradeRequests;
 }
 let serverUpgradeMethods=[];
 const upgradeMethods=()=>serverUpgradeMethods;
 async function loadUpgradeMethods(currency){
  const res=await window.OzanApi?.request?.('/billing/payment-methods',{method:'GET',auth:true});
  if(!res?.ok||!Array.isArray(res.methods))throw Error('تعذر الحصول على وسائل الدفع المعتمدة من الخادم');
  serverUpgradeMethods=res.methods.filter(m=>m.enabled&&m.currency===currency).map(m=>({id:m.code,account:m.account||'',accountLabel:m.name_ar,
   name_ar:m.name_ar,instructions:m.instructions||'',currency:m.currency}));
  const field=document.querySelector('#ozUpgradeForm .mf-upgrade-pay');
  if(field)field.innerHTML='<legend class="sr-only">طريقة الدفع</legend>'+serverUpgradeMethods.map(m=>
   `<button type="button" class="mf-upgrade-pay-choice" data-upgrade-payment="${html(m.id)}" aria-pressed="false"><span><i class="fa-solid fa-wallet"></i><b>${html(m.name_ar)}</b><small>${html(m.currency)}</small></span></button>`).join('');
  if(!serverUpgradeMethods.length)throw Error('لم تُفعّل الإدارة أي وسيلة دفع للترقية');
 }

 function upgradeMethod(id){return upgradeMethods().find(x=>x.id===id)||null;}
 function renderUpgradeAccounts(){for(const method of upgradeMethods()){const node=document.querySelector(`[data-pay-account-short="${method.id}"]`);if(node)node.textContent=method.account||'غير محدد';}updateUpgradeAccount();}
 function updateUpgradeAccount(){const id=el('ozUpgradePayment')?.value||'',method=upgradeMethod(id),number=el('ozUpgradeAccountNumber'),label=el('ozUpgradeAccountLabel'),copy=el('ozUpgradeCopyAccount');if(label)label.textContent=method?.accountLabel||'رقم الحساب';if(number)number.textContent=method?.account|| (id?'رقم الحساب غير محدد':'اختر طريقة الدفع');if(copy){copy.disabled=!method?.account;copy.dataset.copyValue=method?.account||'';}const box=el('ozUpgradeAccountBox');if(box){let help=el('ozUpgradeInstructions');if(!help){help=document.createElement('p');help.id='ozUpgradeInstructions';help.className='oz-prod-muted';box.appendChild(help);}help.textContent=method?.instructions||'';}}
 async function openUpgrade(planCode){const registry=window.MyfntPlans,p=registry?.get?.(planCode),activity=activityContext(),d=read();if(!p||!owner())return;if(serverUpgradeRequests.some(r=>r.status==='pending'))return showToast('يوجد طلب ترقية ينتظر مراجعة الإدارة','warning');el('ozUpgradePlanCode').value=p.code;el('ozUpgradeTitle').textContent=`الترقية إلى ${p.name_ar} — ${p.code}`;el('ozUpgradeDescription').textContent=planDescription(p,activity);el('ozUpgradeMonthlyPrice').textContent=(p.monthly_price==null?'غير محدد':Number(p.monthly_price).toLocaleString('en-US')+' '+p.currency);el('ozUpgradeAnnualPrice').textContent=(p.annual_price==null?'غير محدد':Number(p.annual_price).toLocaleString('en-US')+' '+p.currency);const cycle=el('ozUpgradeCycle');if(cycle)cycle.value='annual';document.querySelectorAll('[data-upgrade-cycle]').forEach(btn=>window.MyfntChoice?.set?.(btn,btn.dataset.upgradeCycle==='annual'));const payment=el('ozUpgradePayment');if(payment)payment.value='';document.querySelectorAll('[data-upgrade-payment]').forEach(btn=>window.MyfntChoice?.set?.(btn,false));if(el('ozUpgradeNotes'))el('ozUpgradeNotes').value='';if(el('ozUpgradePaidConfirm'))el('ozUpgradePaidConfirm').checked=false;if(el('ozUpgradeProof'))el('ozUpgradeProof').value='';if(el('ozUpgradeProofName'))el('ozUpgradeProofName').textContent='لم يتم اختيار صورة';renderUpgradeAccounts();updateUpgradeTotal();openWindow('ozUpgradeWindow');
  try{await loadUpgradeMethods(p.currency);renderUpgradeAccounts();}
  catch(e){serverUpgradeMethods=[];const group=document.querySelector('#ozUpgradeForm .mf-upgrade-pay');if(group)group.textContent=e.message;
   showToast(e.message,'warning');}
 }
 function updateUpgradeTotal(){const p=window.MyfntPlans?.get?.(el('ozUpgradePlanCode')?.value),annual=(el('ozUpgradeCycle')?.value||'annual')==='annual',total=Number(annual?p?.annual_price:p?.monthly_price||0);el('ozUpgradeTotal').textContent=(annual?p?.annual_price:p?.monthly_price)==null?'غير محدد':total.toLocaleString('en-US')+' '+p.currency;if(el('ozUpgradeCycleLabel'))el('ozUpgradeCycleLabel').textContent=annual?'سنوي':'شهري';}
 // RC95: خيوط المراسلة المحلية تظهر بوضوح كمسودات؛ رد الإدارة لا يتاح إلا عبر API موثَّق.
 let remoteSupportTickets=[];
 async function refreshSupportInbox(){
  if(!window.OzanApi?.request||!await window.MyfntServerSession?.token?.())return;
  try{const response=await window.OzanApi.request('/support/tickets',{method:'GET'});
   if(!response?.ok)throw Error(response?.message||'تعذر قراءة بريد الدعم من الخادم');
   remoteSupportTickets=Array.isArray(response.tickets?.data)?response.tickets.data:[];renderSupport();
  }catch(error){showToast('بريد الخادم غير متاح حاليًا: '+String(error?.message||error).slice(0,90),'warning');}
 }
 function renderLocalSupport(){const host=el('ozSupportDrafts');if(!host)return;const tickets=read().tickets||[];
  host.innerHTML=tickets.length?tickets.slice().reverse().map(t=>`<article class="oz-prod-row mf-support-draft"><div><strong>${html(t.subject)}</strong><small>${html(t.body)}</small><small>${html(new Date(t.date).toLocaleString('ar-YE-u-nu-latn'))} · ${t.status==='draft_local'?'مسودة محلية':'مسودة قديمة'} · لم تُرسل للإدارة</small>${(t.followups||[]).map(x=>`<div class="mf-support-followup"><small>متابعة محلية · ${html(x.date||'')}</small><p>${html(x.body)}</p></div>`).join('')}<div class="mf-support-actions"><button type="button" data-support-send="${html(t.id)}">إرسال إلى الإدارة</button><button type="button" data-support-copy="${html(t.id)}">نسخ الرسالة</button><button type="button" data-support-follow="${html(t.id)}">إضافة متابعة</button></div><form class="mf-support-compose" data-support-compose="${html(t.id)}" hidden><label>نص المتابعة المحلية<textarea name="followup" required minlength="5" maxlength="1000" rows="3" placeholder="اكتب متابعة للمسودة؛ لا تُرسل تلقائيًا"></textarea></label><button type="submit">حفظ المتابعة</button></form></div></article>`).join(''):'<p class="oz-prod-muted">لا توجد مسودات حاليًا. لن يصل أي طلب للإدارة قبل ربط API.</p>';}
 // Server-confirmed inbox is separate from local drafts; never label drafts as delivered.
 function renderSupport(){renderLocalSupport();appendServerSupportInbox();}
 function appendServerSupportInbox(){const host=el('ozSupportDrafts');if(!host)return;
  const section=document.createElement('section');section.className='mf-support-server-inbox';
  section.innerHTML='<h4>الوارد والطلبات المؤكدة من الخادم</h4>'+
   (remoteSupportTickets.length?remoteSupportTickets.map(t=>`<article class="oz-prod-row"><strong>${html(t.subject)}</strong><small>رقم التذكرة: ${html(t.id)} · الحالة: ${html(t.status||'open')}</small></article>`).join(''):'<p class="oz-prod-muted">لا توجد تذاكر مستلمة في هذه الصفحة أو لم يكتمل فحص الخادم.</p>');
  host.prepend(section);
 }
 let avatarUrl=null,avatarLoading=false,avatarFor='';
 // RC96: per-session API throttle protection. A rejected upload is NEVER auto-retried.
 let avatarRateLimitUntil=0,avatarGetRetryUntil=0,avatarUploadActive=false;
 const avatarWaitSeconds=()=>Math.max(0,Math.ceil((avatarRateLimitUntil-Date.now())/1000));
 const avatarRetryMs=(raw,fallback=60000)=>{
  const value=String(raw||'').trim();if(/^\d+$/.test(value))return Math.min(600000,Math.max(1000,Number(value)*1000));
  const date=Date.parse(value);return Number.isFinite(date)?Math.min(600000,Math.max(1000,date-Date.now())):fallback;
 };
 const markAvatarLimited=(retryAfter,forRead=false)=>{
  const wait=avatarRetryMs(retryAfter);avatarRateLimitUntil=Math.max(avatarRateLimitUntil,Date.now()+wait);
  if(forRead)avatarGetRetryUntil=Math.max(avatarGetRetryUntil,avatarRateLimitUntil);
  return Math.ceil(wait/1000);
 };
 // RC93: sex-specific fallback and server avatar are account scoped, never shared across tenants.
 const avatarDefault=gender=>gender==='female'?'fa-person-dress':gender==='male'?'fa-person':'fa-user';
 const profileProgress=(message,percent=0,visible=true)=>{const box=el('mfAvatarProgress'),bar=el('mfAvatarProgressBar'),text=el('mfAvatarProgressText');if(!box)return;box.hidden=!visible;if(bar)bar.value=Math.max(0,Math.min(100,Number(percent)||0));if(text)text.textContent=message;};
 const verifiedProfileCity=()=>{const x=current();if(!x)return '';const currentCity=String(x.company?.city||'').trim();if(currentCity)return currentCity;const companyId=x.company?.id;const prefs=window.MyfntServerSession?.profile?.()||{};if(prefs?.company?.id===companyId)return String(prefs.company.city||'').trim();return '';};
 async function fetchAvatar(userId){
  if(avatarLoading||!userId||!navigator.onLine||Date.now()<avatarGetRetryUntil)return false;
  avatarLoading=true;
  try{
   const token=await window.MyfntServerSession?.token?.();if(!token)return false;
   const response=await fetch('/api/v1/account/avatar',{headers:{Authorization:'Bearer '+token,Accept:'image/*'},cache:'no-store',credentials:'omit'});
   if(response.status===204){avatarFor=userId;return false;}
   if(response.status===429){markAvatarLimited(response.headers.get('Retry-After'),true);return false;}
   if(!response.ok)throw Error('تعذر استرجاع الصورة');
   const blob=await response.blob();if(!blob.type.startsWith('image/')||blob.size>262144)return false;
   if(avatarUrl)URL.revokeObjectURL(avatarUrl);avatarUrl=URL.createObjectURL(blob);avatarFor=userId;
   const currentUser=current()?.user;if(currentUser?.id===userId){currentUser.avatar=avatarUrl;renderProfile();}
   return true;
  }catch(e){avatarGetRetryUntil=Date.now()+30000;console.warn('[RC96 avatar fetch]',e?.message);return false;}
  finally{avatarLoading=false;}
 }
 const cityFetchedFor=new Set();
 async function loadVerifiedCity(){const x=current();if(!x?.user||!x.company||!navigator.onLine)return;
  const key=String(x.company.id)+':'+String(x.user.id);if(cityFetchedFor.has(key))return;cityFetchedFor.add(key);
  try{const token=await window.MyfntServerSession?.token?.();if(!token)return;
   const r=await fetch('/api/v1/auth/me',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',credentials:'omit'});
   if(!r.ok)return;const body=await r.json();const city=String(body?.company?.city||'').trim();
   if(current()?.company?.id===x.company.id&&current()?.user?.id===x.user.id){if(city)x.company.city=city;const created=body?.user?.created_at;if(created)x.user.accountCreatedAt=created;renderProfile();}
  }catch(error){console.warn('[RC93 city lookup]',error?.name||'network');}
 }
 const renderProfile=()=>{
  const x=current();if(!x)return;
  const p=el('ozProfilePhotoPreview');p.replaceChildren();
  if(x.user?.avatar&&avatarFor===x.user.id){const img=new Image();img.alt='';img.decoding='async';img.onerror=()=>{if(!p.contains(img))return;img.remove();const icon=document.createElement('i');icon.className='fa-solid '+avatarDefault(x.user?.gender);icon.setAttribute('aria-label','الصورة الافتراضية');p.append(icon);};img.src=x.user.avatar;p.append(img);}
  else {const icon=document.createElement('i');icon.className='fa-solid '+avatarDefault(x.user?.gender);icon.setAttribute('aria-label',x.user?.gender==='female'?'الصورة الافتراضية للأنثى':'الصورة الافتراضية للذكر');p.append(icon);}
  if(avatarFor!==x.user.id&&!avatarLoading)fetchAvatar(x.user.id);
  const bookings=window.MyfntRepositories?.bookings?.all?.()||[],payments=window.MyfntRepositories?.payments?.all?.()||[],customers=window.MyfntRepositories?.customers?.all?.()||[];
  const plan=window.MyfntPlans?.companyCode?.()||x.user?.plan||'BASIC';
  if(el('mfProfileHeroName'))el('mfProfileHeroName').textContent=x.user?.name||'ملفي الشخصي';
  if(el('mfProfileCity'))el('mfProfileCity').textContent=verifiedProfileCity()||'لم تُحدد المدينة في بيانات الحساب';loadVerifiedCity().catch(()=>{});
  if(el('mfProfilePlan'))el('mfProfilePlan').textContent=plan;
  const sessionLabel=localStorage.getItem('myfnt.device.name.v1')||x.company?.sessionName||'الرئيسي';
  const until=x.company?.subscriptionEndsAt?new Date(x.company.subscriptionEndsAt).toLocaleDateString('ar-YE-u-nu-latn'):'غير محدد';
  const kinds=window.OzanAuthData?.businessTypes||[];
  const activity=x.company?.activityLabel||kinds.find(t=>t.id===x.company?.type)?.label||x.company?.type||'غير محدد';
  const phone=window.MyfntPhone?.display?.(x.user?.phone)||x.user?.phone||'—';
  const createdRaw=x.user?.accountCreatedAt||x.user?.created_at||x.user?.createdAt;const createdDate=createdRaw?new Date(createdRaw):null;const createdLabel=createdDate&&!Number.isNaN(createdDate.getTime())?createdDate.toLocaleDateString('ar-YE-u-nu-latn',{year:'numeric',month:'long',day:'numeric'}):'غير متاح من الخادم';
  const items=[['fa-phone','الهاتف',phone],['fa-laptop','الجلسة',sessionLabel],['fa-crown','الخطة',plan],['fa-calendar-check','الاشتراك حتى',until],['fa-location-dot','المدينة',verifiedProfileCity()||'غير محددة بالحساب'],['fa-lock','نوع النشاط',activity],['fa-calendar-plus','إنشاء الحساب',createdLabel]];
  if(el('mfProfileReadOnly'))el('mfProfileReadOnly').innerHTML=items.map(([ic,k,v])=>`<div class="mf-readonly-item"><i class="fa-solid ${ic}"></i><span>${html(k)}</span><strong>${html(v)}</strong></div>`).join('');
  if(el('mfPasswordChangedAt'))el('mfPasswordChangedAt').textContent='آخر تغيير لكلمة المرور: '+(x.user?.passwordChangedAt?new Date(x.user.passwordChangedAt).toLocaleString('ar-YE-u-nu-latn'):'لم يُسجل تغيير منذ إنشاء الحساب');
  el('ozProfileOverview').innerHTML=`<div class="oz-profile-summary"><div class="oz-profile-chip"><i class="fa-solid fa-building"></i><div><strong>${html(x.company?.name||'نشاطي')}</strong><small>الحساب الحالي · ${html(plan)}</small></div></div><div class="oz-profile-stats"><span><i class="fa-solid fa-calendar-check"></i><b>${bookings.length}</b><small>حجز</small></span><span><i class="fa-solid fa-users"></i><b>${customers.length}</b><small>عميل</small></span><span><i class="fa-solid fa-file-invoice-dollar"></i><b>${payments.length}</b><small>سند</small></span></div></div>`;
 };
 const SETTINGS_WINDOWS=new Set(['ozSettingsHubWindow','companySettingsWindow','bookingUiSettingsWindow','seasonPricingWindow','specialDaysWindow','communicationPolicyWindow','productCategorySettingsWindow']);
 const OWNER_ONLY_WINDOWS=new Set(['ozTeamWindow','ozPlanWindow','myfntMessagesWindow','ozUpgradeWindow','ozSettingsHubWindow','bookingUiSettingsWindow','seasonPricingWindow','specialDaysWindow','communicationPolicyWindow','backupCenterWindow','ozSecureExportWindow','companySettingsWindow','usageWindow','syncWindow','cacheWindow','productCategorySettingsWindow']);
 const ownerOnly=id=>{if(!OWNER_ONLY_WINDOWS.has(id))return false;if(owner()&&(!SETTINGS_WINDOWS.has(id)||isPrimary()))return false;showToast('هذه الصفحة متاحة للجهاز الرئيسي فقط بعد تعيينه','warning');return true;};
 const applyOwnerVisibility=()=>{const own=owner(),settingsAllowed=own&&isPrimary();document.querySelectorAll('[data-owner-only]').forEach(node=>{node.hidden=!own;node.setAttribute('aria-hidden',String(!own));});const ids=['ozOpenSettingsHub','openBackupCenter','ozOpenSecureExport','diagnosticsBtn'];for(const id of ids){const n=el(id);if(n){n.hidden=id==='ozOpenSettingsHub'?!settingsAllowed:!own;n.setAttribute('aria-hidden',String(!own));}}document.querySelectorAll('[data-oz-prod-open="ozTeamWindow"],[data-oz-prod-open="ozPlanWindow"],[data-oz-prod-open="myfntMessagesWindow"],[data-open-admin="companySettingsWindow"],[data-open-admin="usageWindow"],[data-open-admin="syncWindow"],[data-open-admin="cacheWindow"]').forEach(n=>{n.hidden=!own;n.setAttribute('aria-hidden',String(!own));});document.querySelectorAll('[data-open-admin="companySettingsWindow"]').forEach(n=>{n.hidden=!settingsAllowed;});};
 document.addEventListener('myfnt:subscription-server-updated',()=>{const host=el('ozPlanWindow');if(host&&!host.hidden)renderPlan();});
 const open=id=>{if(!logged())return;if(ownerOnly(id))return;const need={ozSupportWindow:'support.write'}[id];if(need&&denied(need))return;if(id==='ozTeamWindow')renderTeam();if(id==='ozPlanWindow'){renderPlan();Promise.all([refreshServerUpgradeRequests(),window.MyfntAccess?.checkServer?.()]).then(renderPlan).catch(()=>{});}if(id==='ozSupportWindow'){renderSupport();refreshSupportInbox().catch(()=>{});}if(id==='myfntMessagesWindow')window.MyfntMessages?.render?.();openWindow(id);if(id==='ozPlanWindow')requestAnimationFrame(()=>el('ozPlanWindow')?.scrollTo?.({top:0,left:0,behavior:'auto'}));};
 document.querySelectorAll('[data-oz-prod-open]').forEach(b=>b.addEventListener('click',()=>open(b.dataset.ozProdOpen)));
 el('ozDeviceSessionForm')?.addEventListener('submit',async e=>{
   e.preventDefault();const name=String(el('ozDeviceSessionName')?.value||'').trim();
   if(name.length<2||name.length>50)return showToast('اكتب اسمًا واضحًا للجهاز من حرفين إلى 50 حرفًا','warning');
   if(!isServerSession()){
    if(renameCurrentSession(name)){renderTeam();showToast('تم حفظ اسم الجلسة المحلية','success');}
    return;
   }
   if(!navigator.onLine)return showToast('يلزم الاتصال بالخادم للتحقق من تفرد اسم الجلسة قبل اعتماده.','warning');
   const button=e.currentTarget.querySelector('[type="submit"]');if(button?.disabled)return;
   const text=button?.textContent;if(button){button.disabled=true;button.textContent='جارٍ التحقق من الاسم…';}
   try{const response=await window.OzanApi.request('/sessions/current/name',{method:'POST',body:{name}});
    if(!response?.ok)throw Error(response?.code==='SESSION_NAME_TAKEN'?'اسم الجلسة مستخدم بالفعل. اختر اسمًا آخر.':response?.message||'لم يعتمد الخادم اسم الجلسة');
    if(!renameCurrentSession(name))throw Error('اعتمد الخادم الاسم لكن تعذر تحديث العرض المحلي؛ أعد فتح التطبيق');
    try{localStorage.removeItem('myfnt.session.rename.pending.v1.'+encodeURIComponent(session().companyId));}catch{}
    renderTeam();showToast('تم اعتماد اسم جلسة فريد على الخادم','success');
   }catch(error){showToast(String(error?.message||error),'warning');}
   finally{if(button){button.disabled=false;button.textContent=text;}}
  });
 el('myfntAssignPrimaryDevice')?.addEventListener('click',async()=>{
  if(isPrimary())return;
  if(isServerSession()){
   if(!primaryStatus().serverVerified)return showToast('انتظر توثيق الجهاز من Laravel ثم حاول مجددًا','warning');
   const form=el('myfntPrimaryTransferForm');if(!form)return;
   form.hidden=!form.hidden;if(!form.hidden)el('myfntTransferPassword')?.focus({preventScroll:true});return;
  }
  if(primaryStatus().assigned)return;
  if(!await ozConfirm('تعيين هذا الجهاز رئيسيًا محليًا؟',{title:'تعيين الجهاز الرئيسي',confirmLabel:'اعتماد هذا الجهاز'}))return;
  if(!assignPrimary())return showToast('تعذر حفظ التعيين المحلي','warning');renderTeam();showToast('تم تعيين الجهاز محليًا');
 });
 el('myfntPrimaryTransferCancel')?.addEventListener('click',()=>{const form=el('myfntPrimaryTransferForm');if(form){form.reset();form.hidden=true;}});
 // RC97: Laravel is the ONLY rate-limit authority for primary-device transfers.
 // The old client-side 10-minute localStorage lock outlived the server's cooldown;
 // do not re-create it. A single disabled submit prevents duplicate in-flight POSTs.
 const transferWaitKey=()=>{const s=session();return 'myfnt.primary.transfer.wait.'+String(s?.companyId||'')+':'+String(s?.userId||'');};
 try{localStorage.removeItem(transferWaitKey());}catch{}
 el('myfntPrimaryTransferForm')?.addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,btn=form.querySelector('[type=submit]');
  if(!isServerSession()||!primaryStatus().serverVerified||isPrimary())return;
  const password=el('myfntTransferPassword')?.value||'';
  if(!password)return showToast('أدخل كلمة مرور الحساب لتأكيد نقل الجهاز الرئيسي','warning');
  btn.disabled=true;btn.textContent='جارٍ نقل الجهاز الرئيسي…';
  try{
   const r=await window.OzanApi.request('/devices/primary/transfer',{body:{device_id:primaryStatus().deviceId,password}});
   if(!r.ok){
    if(r.status===429){const seconds=Math.max(1,Math.ceil(Number(r.retryAfterMs||60000)/1000));showToast('حماية مؤقتة من الخادم. حاول مجددًا بعد '+seconds+' ثانية؛ لم تتغير صلاحيات جهازك.','warning');return;}
    showToast(r.code==='REAUTH_REQUIRED'?'كلمة المرور غير صحيحة':r.message||'لم يؤكد الخادم نقل الجهاز الرئيسي','warning');return;
   }
   const me=await window.OzanApi.request('/auth/me',{method:'GET'});
   if(!me.ok||me.is_primary!==true)throw Error('نُقل الجهاز على الخادم لكن تأكيد الجلسة لم يكتمل؛ أعد فتح الصفحة.');
   const active=await window.MyfntServerSession.read();if(!active)throw Error('بيانات جلسة الخادم غير متاحة');
   active.primaryDeviceId=me.primary_device_id;active.isPrimary=true;
   await window.MyfntServerSession.write(active);
   window.MyfntServerSession.attest(active,me);
   const currentSession=session();if(currentSession){localStorage.setItem(SESSION_STORE,JSON.stringify({...currentSession,
    primaryDeviceId:me.primary_device_id,isPrimary:true}));}
   document.dispatchEvent(new Event('myfnt:primary-device-changed'));
   form.reset();form.hidden=true;renderTeam();applyOwnerVisibility();
   showToast('تم اعتماد هذا الجهاز رئيسيًا من Laravel','success');
  }catch(error){showToast(error?.message||'تعذّر تحديث الجهاز الرئيسي','warning');}
  finally{el('myfntTransferPassword').value='';btn.disabled=false;btn.textContent='تأكيد النقل';}
 });
 el('ozRefreshSessions')?.addEventListener('click',()=>{renderTeam();if(!isServerSession())showToast('تم تحديث سجل الجلسات المحلية');});
 el('ozSupportForm')?.addEventListener('submit',async e=>{
  e.preventDefault();if(denied('support.write'))return;
  const form=e.currentTarget,button=form.querySelector('[type="submit"]');if(button?.disabled)return;
  const f=new FormData(form),subject=String(f.get('subject')||'').trim(),body=String(f.get('body')||'').trim();
  if(subject.length<4||body.length<10)return showToast('اكتب موضوعًا وتفاصيل كافية','warning');
  const draft={id:globalThis.crypto?.randomUUID?.()||('support-'+Date.now()+'-'+Math.random().toString(36).slice(2)),
   subject,body,date:new Date().toISOString(),status:'draft_local',followups:[]};
  const original=button?.textContent;if(button){button.disabled=true;button.textContent='جارٍ إرسال التذكرة…';button.setAttribute('aria-busy','true');}
  try{
   const session=window.MyfntServerSession;
   const ready=Boolean(await session?.token?.());
   if(ready&&window.OzanApi?.request){
    const response=await window.OzanApi.request('/support/tickets',{method:'POST',body:{subject,body,idempotency_key:draft.id}});
    if(response?.ok&&response?.ticket_id){form.reset();showToast('وصلت تذكرة الدعم إلى الخادم ولوحة الإدارة','success');return;}
    draft.last_error=String(response?.code||response?.message||'لم يؤكد الخادم الاستلام').slice(0,120);
   }else draft.last_error='لا توجد جلسة خادم متصلة';
  }catch(error){draft.last_error=String(error?.message||error).slice(0,120);}
  try{const d=read();d.tickets=[...(d.tickets||[]),draft];save(d);form.reset();renderSupport();showToast('لم يؤكد الخادم الاستلام. حُفظت الرسالة مسودة محلية دون ادعاء إرسالها.','warning');}
  catch{showToast('تعذر الإرسال والحفظ المحلي. انسخ نص البلاغ قبل إغلاق النافذة.','warning');}
  finally{if(button){button.disabled=false;button.textContent=original;button.removeAttribute('aria-busy');}}
 });
 // كتابة متابعة محلية أو نسخ نص الطلب لا تُغيّر حالته إلى «تم الإرسال».
 el('ozSupportDrafts')?.addEventListener('click',async e=>{
  const copy=e.target.closest('[data-support-copy]'),follow=e.target.closest('[data-support-follow]'),send=e.target.closest('[data-support-send]');
  if(send){const d=read(),ticket=(d.tickets||[]).find(t=>t.id===send.dataset.supportSend);if(!ticket||send.disabled)return;
   send.disabled=true;const original=send.textContent;send.textContent='جارٍ إعادة الإرسال…';
   try{const response=await window.OzanApi?.request?.('/support/tickets',{method:'POST',body:{subject:ticket.subject,body:ticket.body,idempotency_key:ticket.id}});
    if(!response?.ok||!response?.ticket_id)throw Error(response?.message||response?.code||'لم يؤكد الخادم الاستلام');
    d.tickets=(d.tickets||[]).filter(t=>t.id!==ticket.id);save(d);renderSupport();refreshSupportInbox().catch(()=>{});showToast('تم تأكيد وصول تذكرة الدعم للخادم','success');
   }catch(error){showToast('ما زالت مسودة محلية: '+String(error?.message||error).slice(0,100),'warning');}
   finally{if(send.isConnected){send.disabled=false;send.textContent=original;}}return;
  }
  if(!copy&&!follow)return;
  const id=copy?.dataset.supportCopy||follow?.dataset.supportFollow,d=read(),item=(d.tickets||[]).find(t=>t.id===id);if(!item)return;
  if(copy){const text=`مايفنت - مسودة دعم\nالموضوع: ${item.subject}\n${item.body}\n${(item.followups||[]).map(x=>'متابعة: '+x.body).join('\n')}`;
   try{await navigator.clipboard.writeText(text);showToast('تم نسخ النص؛ لا يُرسل تلقائيًا للإدارة');}catch{showToast('تعذر النسخ التلقائي؛ يمكنك نسخ الرسالة يدويًا','warning');}return;}
  const form=follow.closest('.mf-support-draft').querySelector('[data-support-compose]');form.hidden=!form.hidden;if(!form.hidden)form.querySelector('textarea')?.focus({preventScroll:true});
 });
 el('ozSupportDrafts')?.addEventListener('submit',e=>{const form=e.target.closest('[data-support-compose]');if(!form)return;e.preventDefault();
  const value=String(form.elements.followup?.value||'').trim();if(value.length<5||value.length>1000)return showToast('اكتب متابعة بين 5 و1000 حرف','warning');
  const d=read(),item=(d.tickets||[]).find(t=>t.id===form.dataset.supportCompose);if(!item)return;
  const previous=[...(item.followups||[])];item.followups=[...previous,{body:value,date:new Date().toISOString(),origin:'user_local'}];
  try{save(d);renderSupport();showToast('حُفظت المتابعة محليًا؛ لم تُرسل للإدارة');}catch{item.followups=previous;showToast('تعذر حفظ المتابعة','warning');}
 });
 el('ozPlanContent')?.addEventListener('click',async e=>{const more=e.target.closest('[data-plan-more]');if(more){const code=more.dataset.planMore,box=el('ozPlanContent')?.querySelector(`[data-plan-details="${CSS.escape(code)}"]`),expanded=more.getAttribute('aria-expanded')==='true';more.setAttribute('aria-expanded',String(!expanded));more.querySelector('span').textContent=expanded?'عرض المزيد':'عرض أقل';more.querySelector('i')?.classList.toggle('fa-chevron-down',expanded);more.querySelector('i')?.classList.toggle('fa-chevron-up',!expanded);if(box)box.hidden=expanded;return;}const b=e.target.closest('[data-plan-upgrade]');if(b){openUpgrade(b.dataset.planUpgrade);return;}const cancel=e.target.closest('[data-upgrade-cancel]');if(cancel){if(!owner())return;const d=read(),req=(d.upgradeRequests||[]).find(r=>r.id===cancel.dataset.upgradeCancel&&r.status==='pending');if(!req)return;const ok=await ozConfirm('سيتم إرسال طلب إلغاء للترقية الحالية، وستظل خيارات الخطط مقفلة حتى تتم مراجعة الإلغاء. هل تريد المتابعة؟',{title:'طلب إلغاء الترقية',confirmLabel:'رفع طلب الإلغاء'});if(!ok)return;req.status='cancel_requested';req.cancelRequestedAt=new Date().toISOString();save(d);renderPlan();showToast('تم حفظ طلب إلغاء الترقية على هذا الجهاز؛ لم يُرسل إلى الإدارة','warning');}});
 el('ozUpgradeForm')?.addEventListener('click',e=>{const cycle=e.target.closest('[data-upgrade-cycle]');if(cycle){e.preventDefault();const root=cycle.parentElement;window.MyfntChoice?.single?.(root,cycle,'[data-upgrade-cycle]');if(el('ozUpgradeCycle'))el('ozUpgradeCycle').value=cycle.dataset.upgradeCycle;updateUpgradeTotal();return;}const pay=e.target.closest('[data-upgrade-payment]');if(pay){e.preventDefault();window.MyfntChoice?.single?.(pay.parentElement,pay,'[data-upgrade-payment]');if(el('ozUpgradePayment'))el('ozUpgradePayment').value=pay.dataset.upgradePayment;updateUpgradeAccount();}});
 el('ozUpgradeCopyAccount')?.addEventListener('click',async e=>{const value=e.currentTarget.dataset.copyValue||'';if(!value)return showToast('رقم الحساب غير محدد','warning');try{await navigator.clipboard.writeText(value);showToast('تم نسخ رقم الحساب');}catch{showToast('تعذر نسخ رقم الحساب','warning');}});
 // RC92: ضغط إثبات الدفع قبل حفظه محليًا، حتى لا تفشل localStorage بسبب صورة هاتف ضخمة.
 const readFileDataUrl=file=>new Promise((resolve,reject)=>{
   if(!file)return resolve('');
   const url=URL.createObjectURL(file),img=new Image();
   const cleanup=()=>URL.revokeObjectURL(url);
   img.onload=()=>{try{
      const scale=Math.min(1,1200/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('تعذر إنشاء صورة الإشعار');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',.70);
      if(data.length>700000)throw Error('صورة الإشعار كبيرة بعد الضغط؛ اختر صورة أوضح وأصغر');
      resolve(data);
   }catch(error){reject(error)}finally{cleanup()}};
   img.onerror=()=>{cleanup();reject(Error('تعذر فتح صورة الإشعار'))};
   img.src=url;
 });
 el('ozUpgradeProof')?.addEventListener('change',e=>{const file=e.target.files?.[0];const label=el('ozUpgradeProofName');if(label)label.textContent=file?file.name:'لم يتم اختيار صورة';});
 el('ozUpgradeForm')?.addEventListener('submit',async e=>{
  e.preventDefault();if(!owner())return;
  const btn=e.currentTarget.querySelector('[type="submit"]');if(btn?.disabled)return;
  const code=el('ozUpgradePlanCode')?.value||'',plan=window.MyfntPlans?.get?.(code);
  const methodId=el('ozUpgradePayment')?.value||'',method=upgradeMethod(methodId);
  const cycle=el('ozUpgradeCycle')?.value||'annual';
  const price=cycle==='annual'?plan?.annual_price:plan?.monthly_price;
  if(!plan||price===null||price===undefined)return showToast('سعر هذه المدة لم يُعتمد من الإدارة','warning');
  if(!method||!method.account)return showToast('وسيلة الدفع غير معتمدة أو رقم التحويل غير متوفر','warning');
  if(method.currency!==plan.currency)return showToast('عملة وسيلة الدفع لا تطابق عملة الخطة','warning');
  const notes=(el('ozUpgradeNotes')?.value||'').trim(),proof=el('ozUpgradeProof')?.files?.[0]||null;
  if(!el('ozUpgradePaidConfirm')?.checked)return showToast('أكد إتمام التحويل أولًا','warning');
  if(!proof&&!notes)return showToast('أرفق إثبات التحويل أو ملاحظات واضحة','warning');
  if(proof && (proof.size>5*1024*1024||!/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(proof.type)))return showToast('الإثبات يجب أن يكون صورة أو PDF بحد أقصى 5MB','warning');
  if(!window.MyfntServerSession?.isVerified?.(window.MyfntServerSession?.currentScope?.()))return showToast('سجّل الدخول إلى حساب موثق قبل طلب الترقية','warning');
  const confirmed=await ozConfirm(`هل تؤكد إرسال طلب ${plan.name_ar} (${cycle==='annual'?'سنوي':'شهري'}) إلى الإدارة بمبلغ ${Number(price).toLocaleString('en-US')} ${plan.currency} عبر ${method.name_ar}؟ لن تُفعل الخطة قبل مراجعة الدفع.`,
   {title:'طلب ترقية من Laravel',confirmLabel:'إرسال الطلب'});
  if(!confirmed)return;
  const keyName='myfnt.pending-upgrade-request-key.v1';let idKey=sessionStorage.getItem(keyName);
  if(!idKey){idKey=crypto.randomUUID();sessionStorage.setItem(keyName,idKey);}
  const token=await window.MyfntServerSession?.token?.();if(!token)return showToast('الجلسة غير صالحة','warning');
  const body=new FormData();body.append('plan_code',code);body.append('payment_method_code',methodId);body.append('billing_cycle',cycle);
  body.append('note',`المدة: ${cycle} | السعر المتوقع: ${price} ${plan.currency} | ${notes}`.slice(0,3900));
  body.append('confirmed_paid','1');body.append('idempotency_key',idKey);if(proof)body.append('evidence',proof);
  if(btn){btn.disabled=true;btn.setAttribute('aria-busy','true');}
  try {
   const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),30000);let response;
   try {response=await fetch('/api/v1/subscription/upgrade-requests',{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json'},body,cache:'no-store',credentials:'omit',signal:ctrl.signal});}
   finally{clearTimeout(timeout);}
   const payload=await response.json().catch(()=>({}));
   if(!response.ok||!payload.ok)throw Error(payload.message||payload.code||`تعذر تقديم الطلب (${response.status})`);
   sessionStorage.removeItem(keyName);
   await refreshServerUpgradeRequests();
   closeWindow('ozUpgradeWindow',{skipHistory:true});renderPlan();
   showToast('استلم Laravel طلب الترقية للمراجعة؛ الاشتراك لن يتغير حتى اعتماد الإدارة','success');
  } catch(error){showToast(error.name==='AbortError'?'انتهت مهلة الاتصال؛ تحقق من الطلب قبل إعادة المحاولة، لن يُرسل طلب مكرر بنفس المعرّف':error.message,'warning');}
  finally{if(btn){btn.disabled=false;btn.removeAttribute('aria-busy');}}
 });
 el('ozOpenSettingsHub')?.addEventListener('click',()=>{if(ownerOnly('ozSettingsHubWindow'))return;openWindow('ozSettingsHubWindow');});
 el('ozSettingsHubWindow')?.addEventListener('click',e=>{const b=e.target.closest('[data-oz-settings-target]');if(!b)return;const id=b.dataset.ozSettingsTarget;if(ownerOnly(id))return;closeWindow('ozSettingsHubWindow',{skipHistory:true});if(id==='productCategorySettingsWindow'){openWindow(id);document.dispatchEvent(new Event('myfnt:open-product-categories'));return;}if(id==='communicationPolicyWindow'){openWindow(id);document.dispatchEvent(new Event('myfnt:open-communication-settings'));return;}if(typeof prepareAdminWindow==='function')prepareAdminWindow(id);openWindow(id);});
 for(const id of ['bookingUiSettingsWindow','seasonPricingWindow','specialDaysWindow','communicationPolicyWindow','productCategorySettingsWindow']){const win=el(id),head=win?.querySelector('.window__header');if(!head)continue;const back=document.createElement('button');back.className='oz-settings-back';back.type='button';back.innerHTML='<i class="fa-solid fa-arrow-right"></i> جميع الإعدادات';head.append(back);back.addEventListener('click',()=>{closeWindow(id,{skipHistory:true});openWindow('ozSettingsHubWindow');});}
 el('ozLoginBtn')?.addEventListener('click',()=>requestAnimationFrame(renderProfile));
 document.addEventListener('myfnt:media-ready',()=>requestAnimationFrame(renderProfile));
 document.querySelectorAll('[data-oz-profile-link]').forEach(btn=>btn.addEventListener('click',()=>{window.OzanProfilePage?.close?.();open(btn.dataset.ozProfileLink);}));
 // RC94: upload is a server-confirmed operation. Do not mark avatar saved on HTTP failure.
 el('ozProfilePhotoFile')?.addEventListener('change',async e=>{
  const input=e.target,file=input.files?.[0],x=current();if(!file||!x)return;
  if(avatarUploadActive){input.value='';return showToast('هناك عملية رفع صورة جارية بالفعل','warning');}
  const waiting=avatarWaitSeconds();
  if(waiting){input.value='';return showToast('حماية الخادم: أعد محاولة رفع الصورة بعد '+waiting+' ثانية. لن نكرر الطلب تلقائيًا.','warning');}
  if(file.size>3*1024*1024||!/^image\/(png|jpeg|webp)$/.test(file.type)){
   input.value='';return showToast('اختر JPG أو PNG أو WebP أصغر من 3MB','warning');
  }
  const token=await window.MyfntServerSession?.token?.();
  if(!token){input.value='';return showToast('يلزم تسجيل الدخول والاتصال لحفظ الصورة','warning');}
  const userId=x.user.id,companyId=x.company.id;
  input.disabled=true;avatarUploadActive=true;
  try{
   profileProgress('جارٍ تجهيز الصورة...',0,true);
   const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('المتصفح لا يدعم تجهيز الصور');
   let img,release=()=>{};
   try{
    if(typeof createImageBitmap==='function'){
     img=await createImageBitmap(file);release=()=>img.close?.();
    }else throw Error('fallback');
   }catch(_){
    const url=URL.createObjectURL(file);
    try{img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('تعذر قراءة الصورة المختارة'));i.src=url;});}
    catch(ex){URL.revokeObjectURL(url);throw ex;}
    release=()=>URL.revokeObjectURL(url);
   }
   try{const side=Math.min(img.width,img.height);ctx.drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,256,256);}
   finally{release();}
   // Keep well below the API's 256KB maximum, including device-specific encoders.
   let blob=null;
   for(const quality of [.8,.65,.5,.4]){
    blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('تعذر ضغط الصورة')),'image/jpeg',quality));
    if(blob.size<=225*1024)break;
   }
   if(!blob||blob.size>256*1024)throw Error('الصورة كبيرة بعد التجهيز؛ اختر صورة أخرى');
   const form=new FormData();form.append('avatar',blob,'avatar.jpg');
   profileProgress('جارٍ رفع الصورة إلى الخادم...',0,true);
   const response=await new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();xhr.open('POST','/api/v1/account/avatar',true);xhr.timeout=45000;
    xhr.setRequestHeader('Authorization','Bearer '+token);xhr.setRequestHeader('Accept','application/json');
    xhr.upload.onprogress=ev=>{if(ev.lengthComputable)profileProgress('جارٍ رفع الصورة...',Math.round(ev.loaded*100/ev.total),true);};
    xhr.onerror=()=>reject(Error('تعذر الاتصال بخادم الصور'));xhr.ontimeout=()=>reject(Error('انتهت مهلة رفع الصورة'));xhr.onabort=()=>reject(Error('أُلغي رفع الصورة'));
    xhr.onload=()=>resolve({ok:xhr.status>=200&&xhr.status<300,status:xhr.status,body:xhr.responseText,retryAfter:xhr.getResponseHeader('Retry-After')});xhr.send(form);
   });
   let result={};try{result=JSON.parse(response.body||'{}');}catch(_){/* non-JSON HTTP errors */}
   if(!response.ok||!result.ok){
    const code=String(result.code||'').slice(0,65);
    const errors=Object.values(result.errors||{}).flat().filter(v=>typeof v==='string').slice(0,2).join('؛ ');
    const msg=response.status===429?'بلغت حد رفع الصور مؤقتًا. أعد المحاولة بعد '+markAvatarLimited(response.retryAfter)+' ثانية، دون تكرار الإرسال':response.status===401?'انتهت الجلسة؛ سجل الدخول مجددًا':response.status===403?'لا تملك صلاحية رفع الصورة':response.status===413?'تجاوز الملف حد الخادم':response.status===422?'الصورة مرفوضة: '+(errors||code||'صيغة أو حجم غير صالح'):response.status>=500?'تعذر حفظ الصورة في Laravel؛ راجع سجل الخادم':'تعذر حفظ الصورة: '+(code||'استجابة غير معتمدة');
    console.warn('[MYFNT avatar upload]',{httpStatus:response.status,code:code||'UNKNOWN'});
    throw Error(msg+' (HTTP '+response.status+')');
   }
   if(current()?.user?.id!==userId||current()?.company?.id!==companyId)throw Error('تبدل الحساب أثناء الرفع؛ لم نعرض صورة حساب آخر');
   profileProgress('جارٍ تأكيد الصورة المحفوظة...',100,true);
   avatarFor='';if(avatarUrl){URL.revokeObjectURL(avatarUrl);avatarUrl=null;}
   for(let n=0;avatarLoading&&n<15;n++)await new Promise(resolve=>setTimeout(resolve,100));
   avatarGetRetryUntil=0;
   const verified=await fetchAvatar(userId);
   if(!verified)throw Error('حُفظت الصورة لكن تعذر إعادة قراءتها؛ افتح ملفك مجددًا للتأكد');
   x.user.avatarAvailable=true;profileProgress('تم اعتماد الصورة وحفظها على الخادم',100,true);
   showToast('تم اعتماد الصورة الشخصية على الخادم','success');
  }catch(error){profileProgress(error.message||'تعذر رفع الصورة',0,true);showToast(error.message||'تعذر رفع الصورة','warning');}
  finally{avatarUploadActive=false;input.disabled=false;input.value='';}
 });
 el('ozProfilePasswordForm')?.addEventListener('submit',async e=>{
  e.preventDefault();const old=el('ozCurrentPass').value,next=el('ozNextPass').value,again=el('ozRepeatPass').value;
  if(!/^(?:[0-9]{6,12}|.{12,128})$/s.test(next)||next!==again)return showToast('كلمة المرور: 6–12 رقمًا أو 12 حرفًا على الأقل، ويجب تطابق التأكيد','warning');
  const btn=e.currentTarget.querySelector('button[type=submit]');btn.disabled=true;
  try{await auth().changeLocalPassword(old,next);}catch(err){showToast(err.message||'تعذر تغيير كلمة المرور','warning');btn.disabled=false;}
 });
 // Single-account mode: compatibility gates now require an authenticated principal session only.
 const originalGate=window.OzanGate?.blockedWindow;
 if(originalGate)window.OzanGate.blockedWindow=function(id){if(window.MyfntVisitorTrial?.isActive?.()&&id==='bookingWindow')return false;if(originalGate(id))return true;if(OWNER_ONLY_WINDOWS.has(id)&&!owner()){showToast('هذه الصفحة متاحة لمالك الشركة فقط','warning');return true;}const needed={bookingFormWindow:'bookings.write',receiptWindow:'payments.write',packagesWindow:'packages.write',bookingsAdminWindow:'bookings.read'}[id];return needed?denied(needed):false;};
 applyOwnerVisibility();document.addEventListener('ozan:auth-changed',applyOwnerVisibility);document.addEventListener('ozan:scope-changed',applyOwnerVisibility);document.addEventListener('myfnt:primary-device-changed',applyOwnerVisibility);window.OzanProductionTools={renderProfile,renderTeam,renderPlan,renderSupport,open,read,permissions,applyOwnerVisibility,sessions:readSessions,ensureCurrentSession,syncPendingSessionName};
 addEventListener('online',()=>syncPendingSessionName().catch(()=>{}));
 document.addEventListener('ozan:auth-changed',()=>syncPendingSessionName().catch(()=>{}));
})();
