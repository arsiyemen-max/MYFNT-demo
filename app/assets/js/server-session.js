/** مايفنت — حفظ رمز المصادقة في IndexedDB مستقل، وليس localStorage أو متغيرات الواجهة. */
'use strict';
window.MyfntServerSession=(()=>{
 const NAME='myfnt-server-session-v1',STORE='auth';let dbPromise=null,verified=null,verifiedScope=null,verifiedToken=null;
 // إعادة فتح الاتصال فقط، دون حذف مخزن الجلسة أو تغيير هويته.
 function open(){
  if(dbPromise)return dbPromise;
  const pending=new Promise((resolve,reject)=>{
   let done=false,timer=null,r;const fail=e=>{if(done)return;done=true;clearTimeout(timer);reject(e);};
   try{r=indexedDB.open(NAME,1);}catch(e){fail(e);return;}
   timer=setTimeout(()=>fail(Error('SESSION_DB_OPEN_TIMEOUT')),10000);
   r.onupgradeneeded=()=>{if(done){try{r.transaction.abort();}catch{}return;}if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:'id'});};
   r.onsuccess=()=>{const db=r.result;if(done){db.close();return;}done=true;clearTimeout(timer);
    const forget=()=>{if(dbPromise===pending)dbPromise=null;};db.onclose=forget;db.onversionchange=()=>{forget();db.close();};resolve(db);};
   r.onerror=()=>fail(r.error||Error('SESSION_DB_OPEN_FAILED'));
  });
  dbPromise=pending;
  pending.catch(()=>{if(dbPromise===pending)dbPromise=null;});
  return pending;
 }
 window.addEventListener('pagehide',()=>{const old=dbPromise;dbPromise=null;old?.then(db=>db.close()).catch(()=>{});});
 async function transaction(mode){
  // لا نعيد معاملة بدأت بالفعل أو عملية كتابة ذات نتيجة غير معروفة.
  for(let attempt=0;attempt<2;attempt++){
   const pending=open(),db=await pending;
   try{return db.transaction(STORE,mode);}
   catch(error){
    if(error?.name!=='InvalidStateError')throw error;
    if(dbPromise===pending)dbPromise=null;
    try{db.close();}catch(_){}
    if(attempt===1)throw error;
   }
  }
 }
 async function read(){const tx=await transaction('readonly');return new Promise((resolve,reject)=>{const r=tx.objectStore(STORE).get('active');let value=null;r.onsuccess=()=>{value=r.result||null;};tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error||r.error||Error('SESSION_DB_READ_FAILED'));tx.onabort=()=>reject(tx.error||Error('SESSION_DB_READ_ABORTED'));});}
 async function write(value){const tx=await transaction('readwrite');return new Promise((resolve,reject)=>{tx.objectStore(STORE).put({...value,id:'active'});tx.oncomplete=()=>resolve(true);tx.onerror=()=>reject(tx.error||Error('SESSION_DB_WRITE_FAILED'));tx.onabort=()=>reject(tx.error||Error('SESSION_DB_WRITE_ABORTED'));});}
 function invalidate(){verified=null;verifiedScope=null;verifiedToken=null;}
 async function clear(){invalidate();const tx=await transaction('readwrite');return new Promise((resolve,reject)=>{tx.objectStore(STORE).delete('active');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error||Error('SESSION_DB_CLEAR_FAILED'));tx.onabort=()=>reject(tx.error||Error('SESSION_DB_CLEAR_ABORTED'));});}
 // Compare and mutate within the same durable transaction. A stale 401 must
 // never delete a token rotated by another tab or a new login.
 async function changeIfToken(expected,replacement){
  if(!expected)return null;
  const tx=await transaction('readwrite');
  return new Promise((resolve,reject)=>{
   const store=tx.objectStore(STORE),r=store.get('active');let matched=null;
   r.onsuccess=()=>{const old=r.result;if(!old||old.token!==expected)return;
    matched={sessionId:String(old.sessionId||'')};
    if(replacement===null)store.delete('active');else store.put({...replacement,id:'active'});
   };
   tx.oncomplete=()=>{if(replacement===null&&verifiedToken===expected)invalidate();resolve(matched);};
   tx.onerror=()=>reject(tx.error||Error('SESSION_DB_COMPARE_FAILED'));
   tx.onabort=()=>reject(tx.error||Error('SESSION_DB_COMPARE_ABORTED'));
  });
 }
 const clearIfToken=expected=>changeIfToken(expected,null);
 const writeIfToken=(expected,value)=>changeIfToken(expected,value);
 async function token(){const s=await read();if(!s?.token||Date.now()>=Number(s.expires||0))return null;return s.token;}
 // An attestation exists only in RAM after Laravel /auth/me validates the bearer token.
 // localStorage.serverVerified alone is never an authorization proof.
 function attest(session,me){
  const u=me?.user,c=me?.company;
  if(!session?.token||!session?.userId||!session?.companyId||!u?.id||!c?.id||
     String(session.userId)!==String(u.id)||String(session.companyId)!==String(c.id)||
     !me?.device_id||String(session.deviceId||'')!==String(me.device_id)||
     Date.now()>=Number(session.expires||0))throw Error('هوية الجلسة أو الجهاز لا تطابق استجابة Laravel');
  const primaryDeviceId=String(me.primary_device_id||'');
  verifiedToken=session.token;
  verified={userId:String(u.id),companyId:String(c.id),deviceId:String(me.device_id),
   primaryDeviceId, isPrimary:Boolean(me.is_primary===true&&primaryDeviceId===String(me.device_id)),
   expires:Number(session.expires)};
  verifiedScope={userId:String(u.id),companyId:String(c.id),deviceId:String(me.device_id),
   sessionId:String(session.sessionId||''),primaryDeviceId,isPrimary:verified.isPrimary,
   phone:String(u.phone_e164||''),expires:verified.expires,serverVerified:true};
 }
 // Cached offline attestation only unlocks the previously verified local workspace.
 // It is NEVER a server authorization: Laravel still verifies the bearer token on every API request.
 function attestOffline(session){
  const profile=session?.offlineIdentity;
  if(!session?.token||!profile?.user?.id||!profile?.company?.id||
     !session?.deviceId||!session?.userId||!session?.companyId||
     String(profile.user.id)!==String(session.userId)||
     String(profile.company.id)!==String(session.companyId)||
     !Number.isFinite(Number(profile.verifiedAt))||Number(profile.verifiedAt)>Date.now()||
     Date.now()-Number(profile.verifiedAt)>30*86400000||
     Date.now()>=Number(session.expires||0))throw Error('OFFLINE_SESSION_NOT_VERIFIED');
  verifiedToken=session.token;
  verified={userId:String(session.userId),companyId:String(session.companyId),
   deviceId:String(session.deviceId),primaryDeviceId:String(session.primaryDeviceId||''),
   isPrimary:Boolean(session.isPrimary===true&&String(session.primaryDeviceId||'')===String(session.deviceId)),
   expires:Number(session.expires),offline:true};
  verifiedScope={userId:verified.userId,companyId:verified.companyId,deviceId:verified.deviceId,
   sessionId:String(session.sessionId||''),primaryDeviceId:verified.primaryDeviceId,
   isPrimary:verified.isPrimary,phone:String(profile.user.phone_e164||''),
   expires:verified.expires,serverVerified:true,offline:true};
 }
 const isOfflineVerified=()=>verified?.offline===true;
 // Read-only RAM scope is populated ONLY after server attestation or a verified
 // offline credential. A LocalStorage quota failure cannot turn a real tenant into a guest.
 const currentScope=()=>verified&&verifiedScope&&Date.now()<verified.expires?
  {...verifiedScope}:null;
 function isVerified(s){return Boolean(verified&&s?.serverVerified===true&&
   String(s.userId)===verified.userId&&String(s.companyId)===verified.companyId&&
   String(s.deviceId||'')===verified.deviceId&&Date.now()<verified.expires&&
   Number(s.expires||0)<=verified.expires);}
 // عرض وصلاحيات الواجهة من آخر استجابة Laravel موثقة في الذاكرة فقط.
 // الطلبات الحساسة يعيد الخادم فحص الجهاز الرئيسي بنفسه.
 function primaryStatus(s){
  if(!isVerified(s))return {deviceId:'',primaryDeviceId:'',assigned:false,isPrimary:false,
   serverVerified:false,enforcement:'laravel'};
  return {deviceId:verified.deviceId,primaryDeviceId:verified.primaryDeviceId,
   assigned:Boolean(verified.primaryDeviceId),isPrimary:verified.isPrimary,
   serverVerified:true,enforcement:'laravel'};
 }
 // Start opening the durable store while remaining scripts initialize. Never cache bearer tokens in localStorage.
 void open().catch(()=>{});
 return Object.freeze({read,write,clear,clearIfToken,writeIfToken,invalidate,token,attest,attestOffline,isOfflineVerified,isVerified,primaryStatus,currentScope});
})();
