/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: الباقات والاشتراكات وحدود الميزات.
 * الدوال الأساسية الموجودة: `valid`، `cached`، `load`، `current`، `all`.
 * نقطة التكامل: `MyfntPlans`.
 * آلية العمل والأداء: التخزين المؤقت يقلل القراءة؛ حدّثه عند تغيير الباقة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt subscription plan registry. Limits live in assets/config/subscription-plans.json, not hard-coded in UI logic. */
'use strict';
(()=>{
 const URL='./assets/config/subscription-plans.json',CACHE='ozan.myfnt.plan-config.server.v1';
 let config=null,loading=null;
 const clone=x=>JSON.parse(JSON.stringify(x));
 function valid(x){return x&&x.schema==='myfnt-plans-server-v1'&&Array.isArray(x.plans)&&x.plans.some(p=>p.code==='BASIC');}
 function normalize(payload){if(!payload?.ok||!Array.isArray(payload.plans))return null;return {schema:'myfnt-plans-server-v1',default_plan:'BASIC',plans:payload.plans.map(p=>({code:p.code,name_ar:p.name_ar,rank:p.rank,currency:p.currency,price_minor:p.price_minor,...((p.features?.features)||p.features||{}),monthly_price:p.features?.billing?.monthly_price_minor??p.features?.monthly_price??null,annual_price:p.features?.billing?.annual_price_minor??p.features?.annual_price??null}))};}
 function cached(){try{const x=JSON.parse(localStorage.getItem(CACHE)||'null');return valid(x)?x:null;}catch{return null;}}
 let fetchedAt=0,lastAttemptAt=0;
 async function load(force=false){if(config&&!force)return config;if(loading)return loading;loading=(async()=>{
  let x=null,owner=window.OzanScope?.read?.(),ownerKey=owner?.companyId&&owner?.userId?owner.companyId+'|'+owner.userId:'';
  const same=()=>{const v=window.OzanScope?.read?.();return !!ownerKey&&ownerKey===v?.companyId+'|'+v?.userId;};
  if(navigator.onLine!==false){lastAttemptAt=Date.now();const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);try{const r=await fetch(URL,{cache:'no-store',signal:controller.signal});if(r.ok){const local=await r.json();x={...local,schema:'myfnt-plans-server-v1'};}if(valid(x))fetchedAt=Date.now();}catch{}finally{clearTimeout(timer);}}
  if(!valid(x))x=config||cached();if(!valid(x)&&same()){try{x=await window.MyfntLocal?.getUiMeta?.('plans-registry-v1');}catch{}}
  if(!valid(x))throw Error('تعذر تحميل تعريف خطط الاشتراك');config=x;try{localStorage.setItem(CACHE,JSON.stringify(x));}catch{}if(same())try{await window.MyfntLocal?.setUiMeta?.('plans-registry-v1',x);}catch{}
  document.dispatchEvent(new CustomEvent('myfnt:plans-ready',{detail:{defaultPlan:x.default_plan}}));return config;
 })().finally(()=>loading=null);return loading;}
 const resume=()=>{if(!document.hidden&&(!config||Date.now()-fetchedAt>300000)&&(navigator.onLine===false||Date.now()-lastAttemptAt>15000))void load(true).catch(()=>{});};
 window.addEventListener('online',resume);window.addEventListener('pageshow',resume);document.addEventListener('myfnt:server-reverified',resume);document.addEventListener('ozan:auth-changed',resume);document.addEventListener('visibilitychange',resume);

 function current(){return config||cached();}
 function all(){return clone(current()?.plans||[]);}
 function get(code){return all().find(p=>p.code===String(code||'').toUpperCase())||null;}
 function defaultCode(){return current()?.default_plan||'BASIC';}
 // RC92: نفرّق بين الخطة التي اشترتها الشركة والخطة المسموح باستخدامها الآن.
 // انتهاء المدة لا يغيّر الشركة أو يحذف سجلاتها، بل يعيد صلاحيات الواجهة إلى BASIC.
 const validExpiry=value=>{const ms=Date.parse(String(value||''));return Number.isFinite(ms)?ms:null;};
 function subscriptionStatus(now=Date.now()){
   const s=window.OzanScope?.read?.(),d=window.OzanAuth?.data,c=d?.companies?.find(x=>x.id===s?.companyId);
   const remote=window.MyfntAccess?.getState?.();
   const verified=remote?.serverStatus==='verified';
   const purchased=String(verified?(remote?.planCode||c?.plan||defaultCode()):(c?.plan||d?.users?.find(x=>x.id===s?.userId&&x.companyId===s?.companyId)?.plan||defaultCode())).toUpperCase();
   const code=get(purchased)?purchased:defaultCode();
   const expiresAt=verified?(remote?.planExpiresAt||null):(c?.planExpiresAt||c?.subscriptionEndsAt||null);
   const expiresMs=validExpiry(expiresAt);
   const expired=Boolean((verified&&['expired','free'].includes(remote?.planStatus))||(expiresMs!==null&&now>=expiresMs));
   return {purchasedCode:code,effectiveCode:expired?'BASIC':code,expiresAt,expired,downgraded:expired&&code!=='BASIC',source:verified?'server':'local'};
 }
 function companyCode(){return window.OzanScope?.read?.()?.developerLocal===true?'ULTRA':subscriptionStatus().effectiveCode;}
 const ALIASES=Object.freeze({extra_users_limit:'users_limit',sms_annual_limit:'sms_yearly_limit',google_drive_enabled:'google_drive_sync',cloud_sync_enabled:'cloud_sync',manual_backup_enabled:'manual_backup',backups_limit:'backup_retention_limit',excel_export_enabled:'bookings_excel_export',image_download_enabled:'booking_receipt_download'});
 function feature(name,code=companyCode()){const p=get(code);if(!p)return undefined;if(Object.prototype.hasOwnProperty.call(p,name))return p[name];const canonical=ALIASES[name];return canonical? p[canonical]:undefined;}
 function allowed(name,code=companyCode()){const value=feature(name,code);return (value===null&&get(code)&&Object.prototype.hasOwnProperty.call(get(code),ALIASES[name]||name))||value===true||value===-1||(typeof value==='number'&&value>0)||(typeof value==='string'&&!['none','disabled','false','0'].includes(value.toLowerCase()));}
 function limit(name,code=companyCode()){return feature(name,code);}
 window.MyfntPlans=Object.freeze({ready:load,current,all,get,defaultCode,companyCode,subscriptionStatus,feature,allowed,limit,aliases:ALIASES,url:URL});
 load().catch(e=>console.warn('[Myfnt plans]',e.message));
})();
