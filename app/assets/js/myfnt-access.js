/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تحديد وضع الوصول وصلاحية الكتابة.
 * الدوال الأساسية الموجودة: `persist`، `read`، `banner`، `requireWrite`، `updateOnline`.
 * نقطة التكامل: `MyfntAccess`.
 * آلية العمل والأداء: تحقق سريع قبل العمليات؛ ليس بديلًا عن التحقق الخادمي.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.3 offline UX guard. Server must authorize every production request. */
'use strict';
(()=>{
 const KEY='ozan.myfnt.access.v1',PERIOD=14*24*3600*1000;
 const defaults=()=>({lastOnlineAt:0,serverCheckedAt:0,serverStatus:'demo',maintenance:false,planStatus:'active',planCode:'BASIC',planExpiresAt:null,planStartsAt:null,smsWalletBalance:null,smsSentThisMonth:null,blocked:false,features:{},accessStatus:'active'});let data=defaults(),timer=0,loadedKey='',checking=null,checkAt=0; 
 const access=()=>{const owner=window.OzanScope?.read();return owner?'ozan.access.'+encodeURIComponent(owner.companyId)+'.'+encodeURIComponent(owner.userId):KEY;};
 function read(){const k=access();if(k===loadedKey)return;loadedKey=k;checkAt=0;data=defaults();try{const old=JSON.parse(localStorage.getItem(k)||'null');if(old&&typeof old==='object'&&k!==KEY)data={...data,...old};}catch{}}
 function persist(){const k=access();if(k!==loadedKey||k===KEY)return;const value={...data};try{localStorage.setItem(k,JSON.stringify(value));}catch{}void window.MyfntLocal?.setUiMeta?.('access-entitlements-v1',value)?.catch(()=>{});}
 async function restoreAccess(){read();const k=loadedKey;if(k===KEY)return;try{const old=await window.MyfntLocal?.getUiMeta?.('access-entitlements-v1');if(k===access()&&k===loadedKey&&old?.serverStatus==='verified'&&Number(old.serverCheckedAt)>Number(data.serverCheckedAt)){data={...defaults(),...old};banner();}}catch{}}
 const offlineExpired=()=>{read();return Boolean(window.OzanApi?.config?.mode==='laravel'&&data.serverStatus==='verified'&&data.serverCheckedAt&&Date.now()-data.serverCheckedAt>=PERIOD);};
 // RC92: انتهاء الباقة المدفوعة = تفعيل حدود BASIC، وليس حظر الشركة أو محو بياناتها.
 const isActive=()=>{read();return !data.blocked&&!offlineExpired()&&!['company_pending','company_blocked','admin_blocked','session_revoked'].includes(data.accessStatus);};
 function banner(){read();const host=document.getElementById('myfntAccessBanner');if(!host)return;
   const msg=data.accessStatus==='company_pending'?'حساب الشركة بانتظار مراجعة الإدارة. العرض والتصدير متاحان ولا يمكن حفظ تغييرات جديدة.':data.accessStatus==='session_revoked'?'انتهت الجلسة أو سُحبت صلاحيتها من الخادم. يُرجى إعادة تسجيل الدخول.':data.blocked?'هذا الحساب مقيّد. يُسمح بعرض البيانات وتنزيل نسخها، لكن لا يمكن تسجيل تعديلات جديدة حتى التواصل مع الإدارة.':offlineExpired()?'مرّ 14 يومًا دون اتصال بالإنترنت. تم تقييد التعديلات مؤقتًا، مع بقاء العرض والتصدير متاحين. اتصل بالإنترنت لتحديث الحالة.':window.MyfntPlans?.subscriptionStatus?.().downgraded?'انتهت مدة الخطة المدفوعة؛ أصبحت ميزات BASIC وحدودها سارية، وجميع حجوزاتك وسنداتك محفوظة.':data.maintenance?'صيانة الخادم: التسجيل المحلي متاح، أما إرسال التغييرات فلن يبدأ قبل انتهاء الصيانة.':'';
   host.textContent=msg;host.classList.toggle('is-active',!!msg);document.dispatchEvent(new CustomEvent('myfnt:access-status',{detail:{...data}}));document.querySelectorAll('[data-myfnt-access-note]').forEach(el=>el.textContent=msg);
 }
 function requireWrite(){read();banner();const msg=data.accessStatus==='company_pending'?'حساب الشركة بانتظار الموافقة':data.accessStatus==='session_revoked'?'انتهت الجلسة ويجب تسجيل الدخول مجددًا':data.blocked?'الحساب مقيّد إداريًا':offlineExpired()?'مرّ 14 يومًا بلا اتصال بالإنترنت؛ اتصل أولًا لتجديد التحقق المحلي':'';if(msg){window.ozWarn?.(msg+'؛ بياناتك لم تُحذف، ويمكنك تصدير نسخة احتياطية.');return true;}return false;}
 function updateOnline(){banner();} // navigator.onLine is NOT proof of successful server verification
 // Only poll once an actual backend URL is provided by trusted deployment config;
 // no pretending that navigator.onLine verifies user bans or subscription validity.
 async function checkServer(){read();if(checking)return checking;if(Date.now()-checkAt<3000)return;checkAt=Date.now();checking=checkServerOnce().finally(()=>checking=null);return checking;}
 async function checkServerOnce(){
   if(!navigator.onLine || !window.OzanApi?.request || window.OzanApi.config?.mode!=='laravel')return;
   const scope=window.OzanScope?.read?.(),k=loadedKey;const same=()=>{const v=window.OzanScope?.read?.();return k===access()&&k===loadedKey&&v?.sessionId===scope?.sessionId;};
   if(!scope?.companyId||window.MyfntServerSession?.isOfflineVerified?.())return;
   try{
     const [me,ent]=await Promise.all([
       window.OzanApi.request('/auth/me',{method:'GET'}),
       window.OzanApi.request('/entitlements',{method:'GET'})
     ]);
     if(!me.ok||!ent.ok||me.company_id!==scope.companyId||!same())
       throw Error('استجابة الحساب أو الاشتراك غير معتمدة');
     const code=String(ent.plan||me.plan_code||'BASIC').toUpperCase();
     data={...data,serverStatus:'verified',serverCheckedAt:Date.now(),lastOnlineAt:Date.now(),
       accessStatus:me.company_status==='active'?'active':me.company_status==='pending'?'company_pending':'company_blocked',
       blocked:me.company_status!=='active',planStatus:ent.plan_status||'free',planCode:code,
       planExpiresAt:ent.expires_at||null,planStartsAt:ent.starts_at||null,
       smsWalletBalance:ent.sms_wallet_balance??null,smsSentThisMonth:ent.sms_sent_this_month??null,features:ent.features&&typeof ent.features==='object'?ent.features:{}};
     persist();banner();checkExpiryNotice();document.dispatchEvent(new CustomEvent('myfnt:subscription-server-updated',
       {detail:{companyId:scope.companyId,planCode:code,expiresAt:data.planExpiresAt}}));
   }catch(e){console.warn('[Myfnt access] plan check unavailable',e.message);}
 }

 // Subscription reminder: only verified server entitlements may trigger warnings.
 // A daily inbox event and an hourly visible popup have separate stable dedupe clocks.
 function checkExpiryNotice(){
   if(data.serverStatus!=='verified'||data.planCode==='BASIC'||data.planStatus==='expired'||document.hidden)return;
   const expiry=Date.parse(String(data.planExpiresAt||''));if(!Number.isFinite(expiry))return;
   const remain=expiry-Date.now();if(remain<=0||remain>5*86400000)return;
   const owner=window.OzanScope?.read?.();if(!owner?.companyId||!owner?.userId)return;
   const days=Math.max(1,Math.ceil(remain/86400000)),date=new Date().toISOString().slice(0,10);
   const scopeKey=encodeURIComponent(String(owner.companyId)+':'+String(owner.userId)+':'+data.planCode+':'+String(data.planExpiresAt));
   window.MyfntNotificationCenter?.add?.({type:'subscription.expiring',priority:1,tone:'warning',icon:'fa-clock',title:'تذكير بانتهاء الاشتراك',text:`بقي ${days} يوم على انتهاء اشتراكك. يمكنك مراجعة خطتك وطلب التجديد.`,dedupeKey:'subscription:expiry:'+scopeKey+':'+date,target:{kind:'subscription'}});
   const key='myfnt.subscription.expiry.popup.v1.'+scopeKey;
   let last=0;try{last=Number(localStorage.getItem(key)||0)}catch{}
   if(Date.now()-last<3600000)return;
   try{localStorage.setItem(key,String(Date.now()))}catch{return}
   setTimeout(()=>window.ozWarn?.(`بقي ${days} يوم على انتهاء اشتراكك. راجع خطتك لتجديد الاشتراك قبل انتهاء الميزات المدفوعة.`),600);
 }
 function init(){read();void restoreAccess();document.addEventListener('ozan:auth-changed',()=>{read();void restoreAccess().then(checkServer);});window.addEventListener('pageshow',()=>{void restoreAccess().then(checkServer);});window.MyfntPlans?.ready?.().then(()=>{read();if(data.serverStatus!=='verified'){data.planCode=window.MyfntPlans.companyCode?.()||data.planCode||'BASIC';data.features=window.MyfntPlans.get?.(data.planCode)||data.features;persist();banner();}}).catch(()=>{});if(navigator.onLine)updateOnline();banner();
   document.addEventListener('myfnt:startup-ready',()=>checkServer(),{once:true});
   document.addEventListener('myfnt:server-reverified',()=>checkServer());
   window.addEventListener('online',()=>{updateOnline();checkServer();});window.addEventListener('offline',banner);
   timer=window.setInterval(()=>{banner();if(!document.hidden)checkServer();},10*60*1000);
   document.addEventListener('visibilitychange',()=>{if(!document.hidden){updateOnline();checkServer();}});
 }
 window.MyfntAccess={init,requireWrite,isActive,checkServer,getState:()=>{read();return {...data,offlineExpired:offlineExpired()};},setLocalMaintenance(active){data.maintenance=Boolean(active);persist();window.MyfntOffline?.setMaintenance?.(active);banner();}};
})();
