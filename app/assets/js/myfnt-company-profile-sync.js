/* مايفنت RC12 — إرسال هوية الشركة بعد الحفظ الدائم فقط، دون تغيير واجهة المستخدم. */
'use strict';
(()=>{
 const api=()=>window.OzanApi,local=()=>window.MyfntLocal;
 let running=null,timer=null,blockedRevision=null,lastFailure=null;
 const scope=()=>window.OzanScope?.read?.();
 const read=(db,table,id)=>new Promise((resolve,reject)=>{
  const req=db.transaction(table,'readonly').objectStore(table).get(id);
  req.onsuccess=()=>resolve(req.result??null);req.onerror=()=>reject(req.error);
 });
 async function flush(){
  if(running)return running;
  running=(async()=>{
   if(navigator.onLine===false||!api()?.request||!local()?.configurationRevision)return {skipped:'offline-or-unavailable'};
   const s=scope();if(!s?.companyId||!s?.userId||!s?.serverVerified)return {skipped:'unverified'};
   if(window.MyfntPrimaryDevice?.isPrimary?.()===false)return {skipped:'not-primary'};
   if(!await window.MyfntServerSession?.token?.())return {skipped:'no-session'};
   const companyId=await local().uuidFor('companies',s.companyId);
   const pending=await local().configurationRevision(companyId);
   if(pending?.status!=='pending'||!pending.localRevision)return {skipped:'nothing-pending'};
   if(blockedRevision===pending.localRevision)return {skipped:'needs-review'};
   const db=await local().open();const company=await read(db,'companies',companyId);
   if(!company||String(company.owner_user_id)!==String(await local().uuidFor('users',s.userId)))return {skipped:'company-owner-mismatch'};
   const remote=await api().request('/company/profile',{method:'GET'});
   if(!remote?.ok||String(remote.profile?.company_id)!==String(companyId))throw Object.assign(Error(remote?.code||'PROFILE_FETCH_FAILED'),{code:remote?.code||'PROFILE_FETCH_FAILED'});
   const expected=Number(remote.profile.settings_version);
   if(!Number.isSafeInteger(expected)||expected<1)throw Error('PROFILE_VERSION_UNVERIFIED');
   // If another device changed the profile since the last approved revision,
   // do not overwrite it silently; leave the local edit intact for review.
   if(Number(pending.serverVersion||0)>0&&expected!==Number(pending.serverVersion)){
    blockedRevision=pending.localRevision;lastFailure='PROFILE_VERSION_CHANGED_ON_SERVER';
    document.dispatchEvent(new CustomEvent('myfnt:company-profile-review-required',{detail:{code:lastFailure}}));
    return {pending:true,code:lastFailure};
   }
   const body={revision:String(pending.localRevision),expected_version:expected,
    name:String(company.name||'').trim(),phone_1:String(company.phone_1??''),phone_2:String(company.phone_2??''),
    description:String(company.description??''),address:String(company.address??''),
    booking_receipt_terms:String(company.booking_receipt_terms??''),receipt_notes:String(company.receipt_notes??'')};
   if(!body.name)throw Error('PROFILE_NAME_REQUIRED');
   const result=await api().request('/company/profile',{method:'PUT',body});
   if(!result?.ok||!Number.isSafeInteger(Number(result.settings_version))){
    const code=String(result?.code||'PROFILE_UPDATE_REJECTED');
    if(Number(result?.status)===409||String(code).includes('CONFLICT'))blockedRevision=pending.localRevision;
    throw Object.assign(Error(code),{code,status:result?.status});
   }
   await local().acknowledgeCompanyProfileRevision({companyId,localRevision:pending.localRevision,serverVersion:Number(result.settings_version)});
   blockedRevision=null;lastFailure=null;
   document.dispatchEvent(new CustomEvent('myfnt:company-profile-synced',{detail:{companyId,version:Number(result.settings_version)}}));
   return {ok:true};
  })();
  try{return await running;}catch(err){lastFailure=String(err?.code||err?.message||err);console.warn('[MYFNT company profile]',lastFailure);return {pending:true,code:lastFailure};}finally{running=null;}
 }
 function trigger(){clearTimeout(timer);timer=setTimeout(()=>{flush().catch(()=>{});},450);}
 document.addEventListener('myfnt:company-profile-pending',trigger);
 document.addEventListener('ozan:auth-changed',trigger);
 window.addEventListener('online',trigger);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')trigger();});
 document.addEventListener('DOMContentLoaded',()=>setTimeout(trigger,1100));
 window.MyfntCompanyProfileSync=Object.freeze({flush,status:()=>({busy:!!running,lastFailure})});
})();
