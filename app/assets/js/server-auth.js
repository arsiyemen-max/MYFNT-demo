"use strict";
(()=>{
const data=()=>{try{const x=JSON.parse(localStorage.getItem('ozan.auth.demo.v1')||'{}');return {users:x.users||[],companies:x.companies||[],sessions:[],accountDeletionRequests:[]}}catch{return {users:[],companies:[],sessions:[],accountDeletionRequests:[]}}};
const session=()=>window.OzanScope?.read?.()||null;
const open=()=>{if(!session()){window.MyfntVisitorTrial?.show?.();return;}window.showToast?.('هذه معاينة للزائر فقط؛ التسجيل الحقيقي غير متاح.','warning');};
const disabled=async()=>{throw Error('غير متاح في المعاينة المحلية');};
window.OzanAuth=Object.freeze({open,session,get data(){return data()},authMode:'demo',verifyCurrentPasswordForBackup:disabled,changeLocalPassword:disabled});
let done;window.MyfntAuthBoot=Object.freeze({ready:new Promise(r=>done=r)});
document.addEventListener('DOMContentLoaded',()=>{const ok=Boolean(session());const a=document.getElementById('ozAuth');if(a)a.hidden=true;for(const id of ['ozSetupWelcome','ozLocalSync','ozGuestGate','ozAuthAccount','ozSetupProgress','ozQuickSetup','ozCountryDialog','ozPrivacyDialog','installGuide']){const n=document.getElementById(id);if(n)n.hidden=true;}document.body.classList.remove('oz-auth-open','myfnt-server-auth-required');const b=document.getElementById('ozLoginBtn');if(b){b.textContent=ok?'تجربة الزائر':'ابدأ تجربة الزائر';b.onclick=open;}if(!ok)window.MyfntStartupGate?.authPending?.();done({ok,savedCredential:ok,reason:'visitor-local'});});
})();
