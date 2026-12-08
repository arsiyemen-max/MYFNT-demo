"use strict";
(()=>{
// Public developer demo only. Never claim a verified server identity.
const STORE='ozan.auth.demo.v1',SESSION='ozan.auth.session.v1',PENDING='myfnt.visitor.pending-setup.v1';
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}};
const data=()=>{const x=read(STORE,{});return {...x,users:Array.isArray(x.users)?x.users:[],companies:Array.isArray(x.companies)?x.companies:[],sessions:Array.isArray(x.sessions)?x.sessions:[],accountDeletionRequests:[]}};
const session=()=>window.OzanScope?.read?.()||null;
const uid=()=>crypto.randomUUID();
const open=()=>{if(session())window.OzanProfilePage?.open?.();else location.reload();};
const localOnly=async()=>{throw Error('هذه العملية تتطلب خادمًا؛ المعاينة محلية فقط');};
window.OzanAuth=Object.freeze({open,session,get data(){return data()},authMode:'demo',verifyCurrentPasswordForBackup:localOnly,changeLocalPassword:localOnly});
let done;window.MyfntAuthBoot=Object.freeze({ready:new Promise(r=>done=r)});
async function boot(){
 const old=read(SESSION,null),d=data();
 let u=d.users.find(x=>x.id===old?.userId&&x.companyId===old?.companyId&&(x.developerLocal===true||x.isVisitorTrial===true));
 let c=d.companies.find(x=>x.id===old?.companyId&&x.userId===u?.id&&(x.developerLocal===true||x.isVisitorTrial===true));
 if(old?.demo!==true||!u||!c){
  // Resume an already prepared developer identity even if the UI session expired.
  c=d.companies.find(x=>x.developerLocal===true&&d.users.some(u=>u.id===x.userId&&u.companyId===x.id&&u.developerLocal===true));
  u=c&&d.users.find(x=>x.id===c.userId&&x.companyId===c.id);
 }
 const fresh=!u||!c;
 if(fresh){
  const activity=window.MyfntVisitorActivityCatalog?.find(x=>x.id==='hall');
  if(!activity)throw Error('قالب المعاينة المحلي غير متاح');
  const now=new Date().toISOString(),companyId=uid(),userId=uid();
  const packages=window.MyfntOnboardingPackages.build(activity,[0,1,2,3,4]);
  u={id:userId,companyId,name:'المطور التجريبي',phone:'+967000000000',provider:'developer-local',status:'active',createdAt:now,updatedAt:now,isDemo:true,isVisitorTrial:true,developerLocal:true,plan:'ULTRA',role:'owner'};
  c={id:companyId,userId,name:'مايفنت — نشاط تجريبي',type:activity.id,activityLabel:activity.label,currency:'YER',plan:'ULTRA',status:'active',createdAt:now,updatedAt:now,isVisitorTrial:true,visitorPresetVersion:2,developerLocal:true,onboardingPackages:packages,pendingApproval:false,planExpiresAt:null};
  d.users.push(u);d.companies.push(c);
  // A durable retry marker; never replace existing packages or bookings.
  localStorage.setItem(PENDING,JSON.stringify({companyId,type:c.type,packagePreset:packages.map(p=>({name:p.name,icon:p.icon}))}));
 }
 const same=old?.userId===u.id&&old?.companyId===c.id&&old?.demo===true;
 Object.assign(u,{developerLocal:true,isDemo:true,plan:'ULTRA',status:'active',role:'owner'});
 Object.assign(c,{developerLocal:true,plan:'ULTRA',status:'active',pendingApproval:false,planExpiresAt:null,subscriptionEndsAt:null});
 localStorage.setItem(STORE,JSON.stringify(d));
 const deviceId=same&&old.deviceId||uid();
 const s={...(same?old:{}),userId:u.id,companyId:c.id,phone:u.phone,token:same&&old.token||uid(),sessionId:same&&old.sessionId||uid(),deviceId,deviceName:'معاينة المطورين',createdAt:same&&old.createdAt||Date.now(),lastSeenAt:Date.now(),expires:8640000000000000,demo:true,developerLocal:true,serverVerified:false,isPrimary:true,primaryDeviceId:deviceId,credentialRevision:Number(u.credentialRevision||0)};
 localStorage.setItem(SESSION,JSON.stringify(s));
 // Primary assignment is only for this local demo, never server attestation.
 localStorage.setItem('myfnt.device.id.v1',deviceId);
 localStorage.setItem('myfnt.primary-device.v1.'+encodeURIComponent(c.id),JSON.stringify({deviceId,companyId:c.id,name:'معاينة المطورين',assignedAt:new Date().toISOString(),schemaVersion:2}));
 const pending=read(PENDING,null);
 if(pending?.companyId===c.id&&pending.type===c.type&&Array.isArray(pending.packagePreset)&&c.isVisitorTrial===true){
  await window.MyfntLocal.seedVisitorPackages({companyId:c.id,userId:u.id,preset:pending.packagePreset});
  localStorage.removeItem(PENDING);
 }
 // Retain identity and all existing storage; only change the local access classification.
 u.isVisitorTrial=false;c.isVisitorTrial=false;
 localStorage.setItem(STORE,JSON.stringify(d));
 if(!session())throw Error('تعذر اعتماد هوية المعاينة المحلية');
}
document.addEventListener('DOMContentLoaded',async()=>{
 try{
  await boot();
  for(const id of ['ozAuth','ozGuestGate','mfVisitorOverlay','mfVisitorExpiredOverlay','ozSetupWelcome','ozLocalSync','ozAuthAccount','ozSetupProgress','ozQuickSetup','ozCountryDialog','ozPrivacyDialog','installGuide']){const n=document.getElementById(id);if(n)n.hidden=true;}
  document.body.classList.remove('oz-auth-open','myfnt-server-auth-required');
  const b=document.getElementById('ozLoginBtn');if(b){b.innerHTML='<i class="fa-solid fa-user-gear"></i> ملفي الشخصي';b.onclick=open;}
  document.dispatchEvent(new Event('ozan:auth-changed'));
  document.dispatchEvent(new Event('myfnt:primary-device-changed'));
  done({ok:true,savedCredential:true,reason:'developer-local'});
 }catch(e){console.error('[MYFNT developer boot]',e);window.MyfntStartupGate?.failed?.('تعذر تهيئة المعاينة المحلية. لم تُحذف البيانات.',e);done({ok:false,savedCredential:true,reason:'developer-local-error'});}
});
})();
