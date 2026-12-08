/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: حفظ وضغط وقراءة الصور والشعارات.
 * الدوال الأساسية الموجودة: `storagePath`، `open`، `sha256`، `put`، `compressOnboardingLogo`.
 * نقطة التكامل: `MyfntMedia`.
 * آلية العمل والأداء: الصور كبيرة؛ تجنب تكرار نسخها أو تحميلها دفعة واحدة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.12.9 Step21L — binary media lives in IndexedDB, not LocalStorage/Cache Storage. */
'use strict';
(()=>{
 const DB='myfnt-media-v1',VER=3,STORE='media';
 let dbp=null;const urls=new Map(),retiredUrls=new Set(),urlRevisions=new Map();
 const COORDINATION_CHANNEL='myfnt-idb-connection-coordination-v1';
 let mediaCoordination=null;
 window.addEventListener('pagehide',()=>{if(dbp){const old=dbp;dbp=null;old.then(db=>db.close()).catch(()=>{});}});
 try{if(typeof BroadcastChannel==='function'){mediaCoordination=new BroadcastChannel(COORDINATION_CHANNEL);mediaCoordination.onmessage=event=>{if(event?.data?.type==='release-for-upgrade'&&event.data.database===DB&&dbp){const old=dbp;dbp=null;old.then(db=>db.close()).catch(()=>{});}};}}catch{}

 const scope=()=>window.OzanScope?.read?.()||null;
 const workspace=()=>{const s=scope();return s?`${s.userId}|${s.companyId}`:'';};
 const id=name=>`${workspace()}|${String(name||'')}`;
 const safeSegment=value=>String(value||'').replace(/[^A-Za-z0-9_-]/g,'_').slice(0,100);
 const mediaExtension=type=>({'image/webp':'webp','image/jpeg':'jpg','image/png':'png','image/svg+xml':'svg','image/gif':'gif','image/avif':'avif'}[String(type||'').toLowerCase()]||'bin');
 // Local logical media key; a server URL is returned only after a successful authenticated API upload.
 function storagePath(name,type){const s=scope();if(!s?.companyId)return '';const company=safeSegment(s.companyId),user=safeSegment(s.userId),n=String(name||'');const ext=mediaExtension(type);
  if(n==='company-logo')return `companies/${company}/branding/logo.${ext}`;
  if(n.startsWith('avatar:')){const requested=safeSegment(n.slice(7));if(!requested||requested!==user)return '';return `users/${user}/avatars/profile.${ext}`;}
  return `companies/${company}/media/${safeSegment(n)||'file'}.${ext}`;
 }
 const storageUrl=path=>path?`/storage/${path}`:''; // Public URL after Laravel publishes the media; not a local blob URL.

 // A pending IndexedDB version upgrade can be blocked by an older open tab.
 // Never cache a permanently pending/rejected database promise: the logo wizard
 // must return control to the user instead of disabling "Next" indefinitely.
 function open(){
  if(dbp)return dbp;
  const attempt=new Promise((resolve,reject)=>{
   let request,done=false,blocked=false;
   let timer=null;
   const fail=error=>{
    if(done)return;
    done=true;clearTimeout(timer);
    queueMicrotask(()=>{if(dbp===attempt)dbp=null;});
    reject(error instanceof Error?error:Error('تعذّر فتح مخزن الصور في هذا المتصفح'));
   };
   try{request=indexedDB.open(DB,VER);}
   catch(error){fail(Error('تخزين الصور غير متاح؛ اسمح بحفظ بيانات الموقع ثم أعد المحاولة'));return;}
   timer=setTimeout(()=>fail(Error(blocked?'ترقية مخزن الصور محجوبة بواسطة صفحة أخرى على نطاق ozan.fun. أغلق جميع تبويبات الموقع وأعد فتح مايفنت.':'تعذّر فتح مخزن الصور خلال 12 ثانية. تأكد من سماح المتصفح بالتخزين وأعد المحاولة.')),12000);
   request.onblocked=()=>{blocked=true;console.warn('[Myfnt media] upgrade blocked; requesting other tabs to close');try{mediaCoordination?.postMessage({type:'release-for-upgrade',database:DB});}catch{};};
   request.onupgradeneeded=event=>{
    // If the request already expired, abort its *late* upgrade instead of
    // changing media data after the wizard has cancelled the save.
    if(done){try{request.transaction?.abort();}catch{}return;}
    const db=request.result;
    // Preserve existing logos on upgrades; never erase the media store.
    // The clean foundation has no reason to destroy previously stored images.
    if(!db.objectStoreNames.contains(STORE)){
     const st=db.createObjectStore(STORE,{keyPath:'id'});
     st.createIndex('workspace','workspace',{unique:false});
    }else{const st=request.transaction.objectStore(STORE);if(!st.indexNames.contains('workspace'))st.createIndex('workspace','workspace',{unique:false});}
   };
   request.onsuccess=()=>{
    const db=request.result;
    if(done){db.close();return;}
    done=true;clearTimeout(timer);
    // Release this tab's connection when another tab needs a schema upgrade.
    db.onversionchange=()=>{db.close();if(dbp===attempt)dbp=null;};db.onclose=()=>{if(dbp===attempt)dbp=null;};
    resolve(db);
   };
   request.onerror=()=>fail(request.error||Error('تعذر فتح قاعدة الصور'));
  });
  dbp=attempt;
  return attempt;
 }
 async function sha256(blob){const data=await blob.arrayBuffer(),digest=await crypto.subtle.digest('SHA-256',data);return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');}
 const scopeKey=s=>s?.companyId&&s?.userId?`${s.userId}|${s.companyId}`:'';
 const scopeCurrent=s=>scopeKey(s)===scopeKey(scope())&&!!scopeKey(s)&&String(s.sessionId||'')===String(scope()?.sessionId||'');
 async function readMedia(name,sc=scope()){
  const ws=scopeKey(sc);if(!ws)return null;const db=await open();
  return new Promise((resolve,reject)=>{const r=db.transaction(STORE,'readonly').objectStore(STORE).get(`${ws}|${name}`);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});
 }
 async function writeMedia(name,blob,{sc=scope(),cloudStatus='local',serverUrl='',expectedId=undefined,uploadStatus='local',createUrl=true,guard=()=>true}={}){
  const ws=scopeKey(sc);if(!(blob instanceof Blob)||!ws||!scopeCurrent(sc)||!guard())return null;
  const hash=await sha256(blob),mediaId=crypto.randomUUID(),db=await open(),key=`${ws}|${name}`;
  if(!scopeCurrent(sc)||!guard())return null;
  const changed=await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE),req=st.get(key);let saved=false;
   req.onsuccess=()=>{if(!scopeCurrent(sc)||!guard()||(expectedId!==undefined&&(req.result?.mediaId??null)!==expectedId))return;
    st.put({id:key,workspace:ws,name:String(name),blob,type:blob.type||'application/octet-stream',size:blob.size,sha256:hash,mediaId,cloudStatus,serverUrl,uploadStatus,storagePath:storagePath(name,blob.type),updatedAt:Date.now()});saved=true;};
   tx.oncomplete=()=>resolve(saved);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});
  if(!changed||!scopeCurrent(sc)||!guard())return null;
  const old=urls.get(key);if(old)retiredUrls.add(old);mediaValidation.delete(key);urls.delete(key);urlRevisions.delete(key);const url=createUrl?URL.createObjectURL(blob):'';if(url){urls.set(key,url);urlRevisions.set(key,mediaId+':'+blob.size+':'+blob.type);}document.dispatchEvent(new CustomEvent('myfnt:media-changed',{detail:{name,url,size:blob.size}}));return createUrl?url:true;
 }
 async function put(name,blob){return writeMedia(name,blob);}
 async function companyLogoRecord(sc=scope()){
  const row=await readMedia('company-logo',sc);if(!row||!scopeCurrent(sc))return null;
  if(!row.cloudStatus||row.cloudStatus==='local'){
   const marker=await window.MyfntLocal?.getUiMeta?.('company-logo-cloud-upload:'+sc.companyId);
   if(!scopeCurrent(sc))return null;
   if(marker?.status==='pending'||marker?.status==='failed')return {...row,cloudStatus:marker.status,serverUrl:marker.serverUrl||'',nextAttemptAt:marker.nextAttemptAt||0};
   if(marker?.serverUrl)return {...row,cloudStatus:'uploaded',serverUrl:marker.serverUrl};
  }return row;
 }
 async function updateCompanyLogoStatus(sc,mediaId,patch){
  const ws=scopeKey(sc),db=await open();if(!ws||!scopeCurrent(sc))return false;
  return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE),r=st.get(`${ws}|company-logo`);let saved=false;
   r.onsuccess=()=>{if(scopeCurrent(sc)&&r.result?.mediaId===mediaId){st.put({...r.result,...patch});saved=true;}};
   tx.oncomplete=()=>resolve(saved);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});
 }
 async function saveCompanyLogo(blob,sc=scope()){return writeMedia('company-logo',blob,{sc,cloudStatus:'pending'});}

 // Staging is intentionally unscoped until a company is created. A random capability
 // token is then bound to the new user/company before adoption into their media store.
 const DRAFT_PREFIX='onboarding-logo:';
 async function compressImage(file,{maxEdge=1600,quality=.80}={}){
  maxEdge=Math.max(320,Math.min(2048,Number(maxEdge)||1600));
  if(!(file instanceof Blob))throw Error('اختر ملف صورة صالحًا');
  if(file.size>10*1024*1024)throw Error('حجم الشعار أكبر من 10 ميجابايت');
  if(file.size===0)throw Error('ملف الشعار فارغ');
  let bitmap=null,img=null,objectUrl=null;
  try{
   if(typeof createImageBitmap==='function')bitmap=await createImageBitmap(file);
   else{
    objectUrl=URL.createObjectURL(file);img=new Image();img.src=objectUrl;
    await img.decode();
   }
   const width=bitmap?.width||img?.naturalWidth,height=bitmap?.height||img?.naturalHeight;
   if(!width||!height||width*height>65000000)throw Error('أبعاد الشعار غير صالحة أو كبيرة جدًا');
   const canvas=document.createElement('canvas'),ratio=Math.min(1,maxEdge/Math.max(width,height));
   canvas.width=Math.max(1,Math.round(width*ratio));canvas.height=Math.max(1,Math.round(height*ratio));
   const ctx=canvas.getContext('2d',{alpha:true});
   if(!ctx)throw Error('المتصفح لا يدعم تجهيز الصورة');
   ctx.drawImage(bitmap||img,0,0,canvas.width,canvas.height);
   const blob=await new Promise((resolve,reject)=>{
    let finished=false;
    const timeout=setTimeout(()=>{if(!finished){finished=true;reject(Error('استغرقت معالجة الشعار وقتًا طويلًا؛ جرّب صورة JPG أو PNG أصغر'));}},12000);
    try{canvas.toBlob(b=>{if(finished)return;finished=true;clearTimeout(timeout);b?resolve(b):reject(Error('فشل ضغط الشعار'));},'image/webp',quality);}
    catch(error){if(!finished){finished=true;clearTimeout(timeout);reject(Error('المتصفح لا يدعم معالجة هذا الشعار'));}}
   });
   if(!blob.type.startsWith('image/'))throw Error('تعذر تحويل الشعار إلى صورة');
   return blob;
  }catch(error){
   if(/أبعاد الشعار|تجهيز الصورة|ضغط الشعار|تحويل الشعار|حجم الشعار|ملف الشعار/.test(String(error?.message||'')))throw error;
   throw Error('تعذّر فتح الصورة المختارة؛ جرّب JPG أو PNG أو WebP');
  }finally{bitmap?.close?.();if(objectUrl)URL.revokeObjectURL(objectUrl);}
 }
 async function compressOnboardingLogo(file){return compressImage(file,{maxEdge:480,quality:.80});}
 async function stageOnboardingLogo(file,{onProgress}={}){
  if(file?.type&&!['image/png','image/jpeg','image/webp','image/avif','image/gif'].includes(file.type))throw Error('صيغة الشعار غير مدعومة؛ استخدم PNG أو JPG أو WebP');
  const blob=await compressOnboardingLogo(file);
  onProgress?.('saving');
  const draftId=crypto.randomUUID(),db=await open();
  await new Promise((resolve,reject)=>{
   let tx,finished=false;
   const finish=(error)=>{if(finished)return;finished=true;clearTimeout(timeout);error?reject(error):resolve();};
   const timeout=setTimeout(()=>{
    // An inactive/backgrounded Safari transaction must not hold the wizard forever.
    try{tx?.abort();}catch{}
    finish(Error('تأخر حفظ الشعار في الجهاز؛ أعد المحاولة أو أكمل بدونه'));
   },12000);
   try{
    tx=db.transaction(STORE,'readwrite');
    tx.oncomplete=()=>finish();
    tx.onerror=()=>finish(tx.error||Error('تعذّر حفظ الشعار في قاعدة الصور'));
    tx.onabort=()=>finish(tx.error||Error('توقف حفظ الشعار في الجهاز'));
    tx.objectStore(STORE).put({id:DRAFT_PREFIX+draftId,workspace:'__onboarding_drafts__',name:'company-logo',blob,type:blob.type,size:blob.size,createdAt:Date.now()});
   }catch(error){finish(error);}
  });
  return {draftId,previewUrl:URL.createObjectURL(blob),size:blob.size};
 }
 async function getOnboardingLogoPreview(draftId){
  if(!/^[a-f0-9-]{36}$/i.test(String(draftId||'')))return null;
  const db=await open();
  const row=await new Promise((resolve,reject)=>{
   const req=db.transaction(STORE,'readonly').objectStore(STORE).get(DRAFT_PREFIX+draftId);
   req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  return row?.blob instanceof Blob?URL.createObjectURL(row.blob):null;
 }
 async function getOnboardingLogoDraft(draftId){
  if(!/^[a-f0-9-]{36}$/i.test(String(draftId||'')))return null;
  const db=await open();return new Promise((resolve,reject)=>{
   const r=db.transaction(STORE,'readonly').objectStore(STORE).get(DRAFT_PREFIX+draftId);
   r.onsuccess=()=>resolve(r.result?.blob instanceof Blob?r.result.blob:null);r.onerror=()=>reject(r.error);
  });
 }
 async function adoptOnboardingLogo(draftId){
  if(!workspace()||!draftId)return null;
  const db=await open();
  const row=await new Promise((resolve,reject)=>{const req=db.transaction(STORE,'readonly').objectStore(STORE).get(DRAFT_PREFIX+draftId);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  if(!(row?.blob instanceof Blob))return null;
  return put('company-logo',row.blob);
 }
 async function discardOnboardingLogo(draftId){
  if(!draftId)return;
  const db=await open();await new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(DRAFT_PREFIX+draftId);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
 }
 async function get(name){const sc=scope(),row=await readMedia(name,sc);return scopeCurrent(sc)&&row?.blob instanceof Blob?row.blob:null;}
 async function descriptor(name){if(!workspace())return null;const db=await open(),key=id(name);const row=await new Promise((resolve,reject)=>{const r=db.transaction(STORE,'readonly').objectStore(STORE).get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});if(!row)return null;
  const path=storagePath(name,row.type);return {name:String(name),type:row.type||'',size:Number(row.size||row.blob?.size||0),storage_path:path,public_url:storageUrl(path),local_reference:`media:${name}`,uploaded:false,media_id:row.mediaId||null,sha256:row.sha256||null,upload_status:row.uploadStatus||'local',updated_at:row.updatedAt||null};
 }
 // RC78: media bytes may exist but be corrupt or mislabeled. Never delete user media.
 const mediaValidation=new Map();
 async function decodable(blob){
  if(!(blob instanceof Blob)||!blob.size||blob.size>10*1024*1024||!/^image\/(?:png|jpeg|webp|gif|avif)$/i.test(blob.type))return false;
  // ImageBitmap decodes bytes directly; useful when object URL loading is restricted.
  if(typeof createImageBitmap==='function'){try{const bitmap=await createImageBitmap(blob);const valid=bitmap.width>0&&bitmap.height>0;bitmap.close();if(valid)return true;}catch{}}
  const probe=URL.createObjectURL(blob);
  try{
   return await new Promise(resolve=>{
    const img=new Image();let settled=false;
    const finish=ok=>{if(settled)return;settled=true;clearTimeout(timer);img.onload=img.onerror=null;resolve(ok);};
    const timer=setTimeout(()=>finish(false),5000);
    img.onload=()=>finish(img.naturalWidth>0&&img.naturalHeight>0);
    img.onerror=()=>finish(false);img.src=probe;
   });
  }finally{URL.revokeObjectURL(probe);}
 }
 async function getUrl(name){
  const sc=scope(),key=id(name);if(!scopeKey(sc))return '';
  const row=await readMedia(name,sc),blob=row?.blob;if(!scopeCurrent(sc)||!(blob instanceof Blob))return '';
  const marker=String(row.mediaId||row.sha256||row.updatedAt||'')+':'+blob.size+':'+blob.type;
  if(urls.has(key)&&urlRevisions.get(key)===marker)return urls.get(key);
  if(mediaValidation.get(key)===marker)return '';
  if(!(await decodable(blob))){mediaValidation.set(key,marker);return '';}
  const latest=await readMedia(name,sc);if(!scopeCurrent(sc)||latest?.mediaId!==row.mediaId)return '';
  mediaValidation.delete(key);const old=urls.get(key);if(old)retiredUrls.add(old);
  const url=URL.createObjectURL(blob);urls.set(key,url);urlRevisions.set(key,marker);return url;
 }
 async function remove(name){if(!workspace())return;const db=await open(),key=id(name);await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(key);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});const u=urls.get(key);if(u)URL.revokeObjectURL(u);urls.delete(key);mediaValidation.delete(key);}
 async function dataUrlToBlob(value){if(!/^data:image\//i.test(String(value||'')))return null;try{return await (await fetch(value)).blob();}catch{return null;}}
 async function profile(){if(!workspace())return {dbName:DB,store:STORE,count:0,bytes:0};const db=await open(),ws=workspace();return new Promise((resolve,reject)=>{let count=0,bytes=0;const tx=db.transaction(STORE,'readonly'),store=tx.objectStore(STORE),req=store.index('workspace').openCursor(IDBKeyRange.only(ws));req.onsuccess=()=>{const c=req.result;if(!c)return;const row=c.value||{};count++;bytes+=Number(row.blob?.size||row.size||0);try{bytes+=new TextEncoder().encode(JSON.stringify({...row,blob:undefined})).byteLength;}catch{}c.continue();};req.onerror=()=>reject(req.error);tx.oncomplete=()=>resolve({dbName:DB,store:STORE,count,bytes});tx.onabort=()=>reject(tx.error);});}
 const defineAvatar=(user,url)=>{try{delete user.avatar;Object.defineProperty(user,'avatar',{value:url||'',writable:true,configurable:true,enumerable:false});}catch{user.avatar=url||'';}};
 async function restore(){const s=scope();if(!s)return;
  try{
   const st=typeof state!=='undefined'?state:null;if(st?.settings?.company){const c=st.settings.company,legacy=String(c.logo||'');if(legacy.startsWith('data:image/')&&!await get('company-logo')){const blob=await dataUrlToBlob(legacy);if(blob)await put('company-logo',blob);}const url=await getUrl('company-logo');if(url)c.logo='media:company-logo';else if(legacy.startsWith('data:image/')||legacy.startsWith('blob:')||legacy==='media:company-logo')c.logo='';if(legacy.startsWith('data:image/')||legacy.startsWith('blob:')){try{await window.MyfntRepositories?.settings?.mutateDurable?.(cfg=>{if(cfg?.company)cfg.company.logo=url?'media:company-logo':'';},{profileEvent:false});}catch(error){console.warn('[media settings canonical migration]',error);}}if(typeof refreshCompanyLogoDisplays==='function')refreshCompanyLogoDisplays();}
   const u=window.OzanAuth?.data?.users?.find?.(x=>x.id===s.userId);if(u){const legacy=String(u.avatar||'');if(legacy.startsWith('data:image/')){const blob=await dataUrlToBlob(legacy);if(blob)await put('avatar:'+s.userId,blob);delete u.avatar;try{localStorage.setItem('ozan.auth.demo.v1',JSON.stringify(window.OzanAuth.data));}catch{}}const url=await getUrl('avatar:'+s.userId);if(url)defineAvatar(u,url);}
   document.dispatchEvent(new Event('myfnt:media-ready'));
  }catch(err){console.warn('[MyfntMedia restore]',err);}
 }
 window.addEventListener('beforeunload',()=>{for(const u of [...urls.values(),...retiredUrls])URL.revokeObjectURL(u);urls.clear();retiredUrls.clear();});
 document.addEventListener('DOMContentLoaded',()=>setTimeout(restore,0));
 async function diagnosticWriteRead(){
  try{
   const db=await open(),key='__myfnt_media_health_probe__';
   await new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),st=tx.objectStore(STORE);
    st.put({id:key,workspace:'__diagnostics__',name:'test',updatedAt:Date.now()});
    let valid=false;
    const req=st.get(key);
    req.onsuccess=()=>{valid=req.result?.id===key;st.delete(key);};
    tx.oncomplete=()=>valid?resolve():reject(Error('فشل التحقق من قراءة مخزن الصور'));
    tx.onerror=()=>reject(tx.error||Error('فشل حفظ اختبار الصور'));
    tx.onabort=()=>reject(tx.error||Error('تم إلغاء اختبار الصور'));
   });
   return {ok:true,db:DB};
  }catch(error){return {ok:false,db:DB,error:String(error?.message||error)};}
 }
 // Same bounded JSON-to-Blob contract for logo and catalog. Never store base64 in business rows.
 async function decodeImageEnvelope(envelope){
  const mime=String(envelope?.mime||'').toLowerCase(),size=Number(envelope?.size_bytes),encoded=envelope?.data_base64;
  if(!['image/webp','image/jpeg','image/png'].includes(mime))return {ok:false,reason:'invalid-mime'};
  if(!Number.isSafeInteger(size)||size<1||size>5*1024*1024||typeof encoded!=='string'||encoded.length!==4*Math.ceil(size/3))return {ok:false,reason:'invalid-size'};
  let bytes;try{bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));}catch{return {ok:false,reason:'invalid-base64'};}
  if(bytes.length!==size)return {ok:false,reason:'size-mismatch'};
  const blob=new Blob([bytes],{type:mime});if(!await decodable(blob))return {ok:false,reason:'decode-failed'};return {ok:true,blob};
 }
 // One durable resolver for every logo in previews, receipts and printing.
 // المفتاح media:company-logo ليس رابط صورة؛ نحوله إلى Blob URL من المخزن الدائم.
 const brandingUrl=value=>/^\/api\/v1\/branding\/[A-Za-z0-9]{48}$/.test(String(value||''))?String(value):'';
 let cloudLogoPromise=null,cloudLogoScope='',lastLogoCheck=0,logoRetryAt=0,lastLogoResult=null;
 async function companyLogoUrl(company={}){
  const sc=scope();if(!scopeKey(sc))return '';
  let url=await getUrl('company-logo');if(!scopeCurrent(sc))return '';
  if(!url&&navigator.onLine){await syncCompanyLogoFromServer();if(!scopeCurrent(sc))return '';url=await getUrl('company-logo');}
  return scopeCurrent(sc)?url:''; // Only validated, tenant-scoped durable bytes may be printed.
 }
 async function companyLogoPrintUrl(company={}){
  const sc=scope();if(navigator.onLine)await syncCompanyLogoFromServer();if(!await companyLogoUrl(company)||!scopeCurrent(sc))return '';
  const row=await readMedia('company-logo',sc);if(!scopeCurrent(sc)||!(row?.blob instanceof Blob))return '';
  const value=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||''));r.onerror=()=>reject(r.error);r.readAsDataURL(row.blob);});
  return scopeCurrent(sc)?value:'';
 }
 async function syncCompanyLogoFromServer({force=false}={}){
  const sc=scope(),key=scopeKey(sc)+'|'+String(sc?.sessionId||'');
  if(!scopeKey(sc)||!navigator.onLine||!sc.serverVerified||window.MyfntServerSession?.isOfflineVerified?.())return {ok:false,reason:'offline-or-unverified'};
  if(cloudLogoScope!==key){cloudLogoScope=key;lastLogoCheck=0;logoRetryAt=0;lastLogoResult=null;}
  if(cloudLogoPromise){if(cloudLogoPromise.key===key)return cloudLogoPromise.promise;return {ok:false,reason:'scope-transition'};}
  if(Date.now()<logoRetryAt||(!force&&lastLogoCheck&&Date.now()-lastLogoCheck<15000))return {ok:false,reason:'cooldown'};
  const run=(async()=>{
   const observed=await companyLogoRecord(sc);if(!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
   if(['pending','failed'].includes(observed?.cloudStatus))return {ok:false,reason:'local-changes-pending'};
   const token=await window.MyfntServerSession?.token?.();if(!token||!scopeCurrent(sc))return {ok:false,reason:'unauthenticated'};
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
   try{
    const headers={Accept:'application/json',Authorization:'Bearer '+token};
    const known=brandingUrl(observed?.serverUrl);
    // Only advertise a revision if the local bytes really exist and decode.
    if(known&&await getUrl('company-logo'))headers['If-None-Match']='"'+known.split('/').pop()+'"';
    if(!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
    const file=await fetch('/api/v1/company/logo',{headers,cache:'no-store',credentials:'omit',signal:controller.signal});
    if(!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
    if(file.status===304&&headers['If-None-Match']){lastLogoCheck=Date.now();return {ok:true,reason:'unchanged'};}
    if(file.status===204){lastLogoCheck=Date.now();return {ok:true,reason:'no-current-logo'};}
    if(!file.ok){logoRetryAt=Date.now()+(file.status===429?Math.max(60000,(Number(file.headers.get('Retry-After'))||0)*1000):15000);return {ok:false,reason:'logo-http-'+file.status};}
    const key=file.headers.get('X-Myfnt-Logo-Key')||'',logo=brandingUrl('/api/v1/branding/'+key);
    if(!logo)return {ok:false,reason:'invalid-logo-revision'};
    let envelope;try{envelope=await file.json();}catch{return {ok:false,reason:'logo-invalid-json'};}
    if(envelope?.ok!==true||envelope.logo_key!==key)return {ok:false,reason:'logo-envelope-mismatch'};
    const decoded=await decodeImageEnvelope(envelope);if(!decoded.ok)return {ok:false,reason:'logo-'+decoded.reason};const {blob}=decoded;
    if(!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
    const latest=await companyLogoRecord(sc);
    if(!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
    if(['pending','failed'].includes(latest?.cloudStatus)||(latest?.mediaId??null)!==(observed?.mediaId??null))return {ok:false,reason:'local-changes-pending'};
    const url=await writeMedia('company-logo',blob,{sc,cloudStatus:'uploaded',serverUrl:logo,expectedId:observed?.mediaId??null});
    if(!url||!scopeCurrent(sc))return {ok:false,reason:'scope-changed'};
    lastLogoCheck=Date.now();
    if(typeof state!=='undefined'&&state.settings?.company)state.settings.company.logo='media:company-logo';
    document.dispatchEvent(new CustomEvent('myfnt:cloud-logo-ready',{detail:{companyId:sc.companyId}}));
    return {ok:true,reason:'restored-from-server'};
   }finally{clearTimeout(timer);}
  })().catch(error=>{if(scopeCurrent(sc))logoRetryAt=Date.now()+30000;return {ok:false,reason:String(error?.message||'network')};}).then(result=>{if(scopeCurrent(sc)){lastLogoResult={...result,at:new Date().toISOString()};if(!result.ok&&/^logo-(invalid|envelope|size|decode)/.test(result.reason||''))logoRetryAt=Date.now()+30000;}return result;}).finally(()=>{cloudLogoPromise=null;});
  cloudLogoPromise={key,promise:run};return run;
 }
 function cloudLogoRefresh(){if(document.visibilityState==='hidden')return;syncCompanyLogoFromServer().catch(()=>{});}
 document.addEventListener('ozan:auth-changed',cloudLogoRefresh);
 document.addEventListener('myfnt:server-reverified',cloudLogoRefresh);
 document.addEventListener('myfnt:bootstrap-working-ready',cloudLogoRefresh);
 window.addEventListener('online',cloudLogoRefresh);window.addEventListener('pageshow',cloudLogoRefresh);
 document.addEventListener('visibilitychange',cloudLogoRefresh);
 document.addEventListener('myfnt:media-ready',cloudLogoRefresh);
 document.addEventListener('DOMContentLoaded',()=>setTimeout(cloudLogoRefresh,1200));
 setInterval(cloudLogoRefresh,20000); // small authenticated metadata check; download only on URL change

 // Explicit media uploads are durable: keep a tenant-scoped retry marker in
 // the same IndexedDB row, and retry only names the user chose to upload.
 async function markUpload(name,status,expectedHash=null,delayMs=0,sc=scope(),meta=null){
  const ws=scopeKey(sc);if(!ws||!scopeCurrent(sc))return false;
  const db=await open(),key=`${ws}|${name}`;
  if(!scopeCurrent(sc))return false;
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),r=store.get(key);
   let updated=false;
   r.onsuccess=()=>{
    const row=r.result;
    if(!scopeCurrent(sc)||!row||expectedHash&&row.sha256!==expectedHash||meta?.guard&&!meta.guard())return;
    row.uploadStatus=status;row.nextAttemptAt=delayMs?Date.now()+delayMs:0;
    if(meta){row.uploadRetryKind=meta.kind||null;row.uploadAttemptAt=Date.now();row.uploadFailures=meta.failures||0;if(status==='uploaded'){row.cloudStatus='uploaded';if(meta.reply)row.uploadReply=meta.reply;}}
    store.put(row);updated=true;
   };
   tx.oncomplete=()=>resolve(updated);
   tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('MEDIA_UPLOAD_MARK_ABORTED'));
  });
 }
 async function pendingImageNames(limit=5,{catalogOnly=false,sc=scope()}={}){
  const ws=scopeKey(sc);if(!ws||!scopeCurrent(sc))return [];
  const db=await open();if(!scopeCurrent(sc))return [];
  return new Promise((resolve,reject)=>{
   const result=[],tx=db.transaction(STORE,'readonly'),index=tx.objectStore(STORE).index('workspace');let rateUntil=0;
   const req=index.openCursor(IDBKeyRange.only(ws));
   req.onsuccess=()=>{
    const c=req.result;if(!c)return;
    const row=c.value||{};if(!catalogOnly&&row.uploadStatus==='pending'&&!String(row.name||'').startsWith('catalog:')&&row.uploadRetryKind==='rate')rateUntil=Math.max(rateUntil,Number(row.nextAttemptAt)||0);
    if(result.length<limit&&scopeCurrent(sc)&&catalogOnly===String(row.name||'').startsWith('catalog:')&&row.uploadStatus==='pending'&&Number(row.nextAttemptAt||0)<=Date.now()&&
       row.name!=='company-logo'&&!String(row.name||'').startsWith('avatar:')&&mediaName(row.name))result.push({name:row.name,hash:row.sha256});
    c.continue();
   };
   tx.oncomplete=()=>{if(!catalogOnly&&rateUntil>Date.now()){ordinaryNotBefore=Math.max(ordinaryNotBefore,rateUntil);resolve([]);}else resolve(result);};
   tx.onerror=()=>reject(tx.error);
  });
 }
 let flushPromise=null,mediaTimer=null,mediaGeneration=0,ordinaryNotBefore=0;
 const ordinaryGuard=sc=>scopeCurrent(sc)&&scope()?.serverVerified===true&&!window.MyfntServerSession?.isOfflineVerified?.()&&navigator.onLine!==false;
 const ordinaryDelay=n=>Math.min(120000,[3000,10000,20000,40000,80000,120000][Math.min(5,Math.max(0,n-1))]);
 async function scheduleOrdinary(){
  const g=++mediaGeneration;clearTimeout(mediaTimer);mediaTimer=null;const sc=scope();if(!ordinaryGuard(sc)||document.hidden)return;
  try{const db=await open();if(!ordinaryGuard(sc)||g!==mediaGeneration)return;
   const due=await new Promise((resolve,reject)=>{let next=Infinity;const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).index('workspace').openCursor(IDBKeyRange.only(scopeKey(sc)));r.onsuccess=()=>{const c=r.result;if(!c)return;const v=c.value;if(v.uploadStatus==='pending'&&!String(v.name).startsWith('catalog:')&&v.name!=='company-logo'&&!String(v.name).startsWith('avatar:')&&mediaName(v.name))next=Math.min(next,Number(v.nextAttemptAt)||0);c.continue();};tx.oncomplete=()=>resolve(next);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);});
   if(g===mediaGeneration&&ordinaryGuard(sc)&&Number.isFinite(due))mediaTimer=setTimeout(()=>{mediaTimer=null;void flushPendingImages().catch(()=>{});},Math.max(1000,Math.min(2147483647,Math.max(due,ordinaryNotBefore)-Date.now())));
  }catch{}
 }
 async function flushPendingImages(){
  if(flushPromise)return flushPromise;
  if(Date.now()<ordinaryNotBefore){void scheduleOrdinary();return {ok:false,reason:'backoff'};}
  const sc=scope();if(!ordinaryGuard(sc)||document.hidden)return {ok:false,reason:'offline-or-auth'};
  flushPromise=(async()=>{
   const token=await window.MyfntServerSession?.token?.();if(!token||!ordinaryGuard(sc)){ordinaryNotBefore=Date.now()+30000;return {ok:false,reason:'unauthenticated'};}
   const names=await pendingImageNames(5,{sc});let sent=0,halt=false;
   for(const item of names){
    if(!ordinaryGuard(sc)||halt)break;
    const row=await readMedia(item.name,sc);if(!ordinaryGuard(sc)||row?.sha256!==item.hash||row.uploadStatus!=='pending')continue;
    const failures=Math.min(10,(Number(row.uploadFailures)||0)+1);
    const guard=()=>scopeCurrent(sc)&&sc?.serverVerified===true;
    const mark=(status,kind,delay=0,reply=null)=>markUpload(item.name,status,item.hash,delay,sc,{guard,kind,reply,failures:status==='uploaded'?0:failures});
    if(!(row.blob instanceof Blob)||await sha256(row.blob)!==item.hash){await mark('failed','invalid-local');continue;}
    if(!ordinaryGuard(sc))break;
    const form=new FormData();form.append('name',item.name);form.append('image',row.blob,'image.'+mediaExtension(row.blob.type));
    try{const reply=await sendFormWithProgress('/api/v1/company/media',token,form);
     if(!scopeCurrent(sc))break;
     if(reply.ok&&reply.body?.ok&&reply.body.name===item.name&&reply.body.sha256===item.hash){if(await mark('uploaded',null,0,reply.body))sent++;}
     else if([400,413,415,422].includes(reply.status))await mark('failed','rejected');
     else if([401,403].includes(reply.status)){ordinaryNotBefore=Date.now()+120000;await mark('pending','auth',120000);halt=true;}
     else if(reply.status===429){const delay=retryDelay(reply.retryAfter);ordinaryNotBefore=Date.now()+delay;await mark('pending','rate',delay);halt=true;}
     else {ordinaryNotBefore=Date.now()+ordinaryDelay(failures);await mark('pending','server',ordinaryDelay(failures));halt=true;}
    }catch{if(scopeCurrent(sc)){ordinaryNotBefore=Date.now()+ordinaryDelay(failures);await mark('pending','network',ordinaryDelay(failures));}halt=true;}
   }
   return {ok:true,sent};
  })().finally(()=>{flushPromise=null;void scheduleOrdinary();});
  return flushPromise;
 }
 const resumeMedia=()=>{if(!document.hidden){void flushPendingImages().catch(()=>{});void flushCatalogImages().catch(()=>{});}};
 document.addEventListener('myfnt:connectivity-restored',resumeMedia);
 window.addEventListener('online',resumeMedia);window.addEventListener('pageshow',resumeMedia);
 window.addEventListener('offline',()=>{++mediaGeneration;clearTimeout(mediaTimer);mediaTimer=null;});
 document.addEventListener('visibilitychange',resumeMedia);
 document.addEventListener('myfnt:server-reverified',resumeMedia);
 document.addEventListener('ozan:auth-changed',resumeMedia);
 document.addEventListener('DOMContentLoaded',()=>setTimeout(resumeMedia,4000));

 // Generic company-scoped media API for future image-bearing features.
 // No publicly exposed /storage URL and no unvalidated arbitrary remote URL.
 const mediaName=name=>/^[A-Za-z0-9._:-]{1,90}$/.test(String(name||''))?String(name):null;
 function sendFormWithProgress(url,token,form,onProgress,timeoutMs=40000){
  return new Promise((resolve,reject)=>{
   const xhr=new XMLHttpRequest();xhr.open('POST',url,true);xhr.timeout=timeoutMs;
   xhr.setRequestHeader('Accept','application/json');xhr.setRequestHeader('Authorization','Bearer '+token);
   xhr.upload.onprogress=event=>{if(event.lengthComputable&&event.total>0)onProgress?.(Math.min(100,Math.floor(event.loaded*100/event.total)));};
   xhr.onerror=()=>reject(Error('تعذر الاتصال بالخادم'));
   xhr.ontimeout=()=>reject(Error('انتهت مهلة رفع الصورة'));
   xhr.onabort=()=>reject(Error('ألغي رفع الصورة'));
   xhr.onload=()=>{let body={};try{body=JSON.parse(xhr.responseText||'{}')}catch{}resolve({ok:xhr.status>=200&&xhr.status<300,status:xhr.status,body,retryAfter:xhr.getResponseHeader('Retry-After')});};
   xhr.send(form);
  });
 }
 async function uploadImage(name,file,{onProgress}={}){
  name=mediaName(name);if(!name||/^catalog:/i.test(name))throw Error('اسم الصورة غير صالح');
  const sc=scope();if(!sc?.companyId)throw Error('يرجى تسجيل الدخول');
  const blob=await compressImage(file,{maxEdge:1600,quality:.82});
  if(blob.size>5*1024*1024)throw Error('الصورة أكبر من الحجم المسموح بعد الضغط');
  onProgress?.({phase:'compressed',percent:0,size:blob.size,type:blob.type});
  if(!scopeCurrent(sc))throw Error('MEDIA_SCOPE_CHANGED');
  const saved=await writeMedia(name,blob,{sc,uploadStatus:'pending'});if(!saved||!scopeCurrent(sc))throw Error('MEDIA_NOT_SAVED');
  if(!ordinaryGuard(sc))return {ok:false,queued:true,reason:'offline',type:blob.type,size:blob.size};
  await flushPendingImages();const row=await readMedia(name,sc);
  if(!scopeCurrent(sc))throw Error('MEDIA_SCOPE_CHANGED');
  if(row?.uploadStatus==='failed')throw Error('رفض الخادم رفع الصورة');
  if(row?.uploadStatus!=='uploaded'){void scheduleOrdinary();return {ok:false,queued:true,type:blob.type,size:blob.size};}
  onProgress?.({phase:'done',percent:100,size:blob.size,type:blob.type});return row.uploadReply||{ok:true,name,sha256:row.sha256,size_bytes:row.size,read_url:'/api/v1/company/media/'+encodeURIComponent(name)};
 }
 async function restoreImage(name){
  name=mediaName(name);if(!name||/^catalog:/i.test(name))throw Error('اسم الصورة غير صالح');
  const stored=await getUrl(name);if(stored)return stored;
  const token=await window.MyfntServerSession?.token?.();if(!token||!navigator.onLine)return '';
  const response=await fetch('/api/v1/company/media/'+encodeURIComponent(name),{headers:{Authorization:'Bearer '+token,Accept:'image/webp,image/png,image/jpeg'},credentials:'omit'});
  if(!response.ok)return '';
  const blob=await response.blob();if(blob.size>5*1024*1024||!['image/webp','image/jpeg','image/png'].includes(blob.type))return '';
  return put(name,blob);
 }

 // Catalog media: immutable content key; existing logo and general image paths are unchanged.
 const catalogName=hash=>/^[a-f0-9]{64}$/.test(String(hash||''))?'catalog:'+hash:null;
 const catalogEpoch=()=>window.MyfntBookingDetailsFeatures?.snapshot?.()?.catalog_epoch;
 const epochValid=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)&&v!=='0'.repeat(64);
 const restoreSafe=()=>{try{return !localStorage.getItem('myfnt.restore.guard.v1');}catch{return false;}};
 const catalogAllowed=sc=>restoreSafe()&&scopeCurrent(sc)&&epochValid(catalogEpoch())&&window.MyfntBookingDetailsFeatures?.allows?.('images',sc.companyId)===true;
 const validCatalogBlob=blob=>blob instanceof Blob&&blob.size>0&&blob.size<=5*1024*1024&&['image/webp','image/jpeg','image/png'].includes(blob.type);
 async function stageCatalogImage(file){
  const sc=scope();if(!catalogAllowed(sc))throw Error('BOOKING_DETAILS_IMAGES_DISABLED');
  const blob=await compressImage(file,{maxEdge:1600,quality:.82});if(!validCatalogBlob(blob)||!catalogAllowed(sc))throw Error('CATALOG_IMAGE_INVALID_OR_SCOPE_CHANGED');
  const hash=await sha256(blob),name=catalogName(hash),previous=await readMedia(name,sc);
  if(!catalogAllowed(sc))throw Error('CATALOG_SCOPE_CHANGED');
  if(previous?.sha256===hash&&validCatalogBlob(previous.blob)&&await sha256(previous.blob)===hash){
   if(!catalogAllowed(sc))throw Error('CATALOG_SCOPE_CHANGED');
   if(!['uploaded','pending'].includes(previous.uploadStatus)&&!(await markUpload(name,'pending',hash,0,sc)))throw Error('CATALOG_MEDIA_NOT_SAVED');
   return {name,sha256:hash,size:blob.size,queued:previous.uploadStatus!=='uploaded'};
  }
  const url=await writeMedia(name,blob,{sc,uploadStatus:'pending',cloudStatus:'pending'});
  if(!url||!catalogAllowed(sc))throw Error('CATALOG_MEDIA_NOT_SAVED');
  return {name,sha256:hash,size:blob.size,queued:true};
 }
 // Single download lane shared by visible thumbnails and background hydration.
 let catalogState=null,catalogActive=0;const catalogJobs=[];
 function mediaState(sc=scope()){
  const key=scopeKey(sc)+'|'+String(sc?.sessionId||'')+'|'+String(catalogEpoch()||'');
  if(!catalogState||catalogState.key!==key)catalogState={key,dirty:true,refs:[],verified:new Map(),pending:new Map(),retry:new Map(),cursor:0,lastScan:0,nextBatch:0,backoff:0,flight:null};
  return catalogState;
 }
 const mediaGuard=(sc,epoch)=>catalogAllowed(sc)&&catalogEpoch()===epoch;
 async function verifiedCatalogRow(name,hash,sc,m){
  const row=await readMedia(name,sc);if(!catalogAllowed(sc)||!row||!validCatalogBlob(row.blob)||row.sha256!==hash){m.verified.delete(hash);return row?{row,valid:false}:null;}
  if(!row.mediaId||m.verified.get(hash)!==row.mediaId){if(await sha256(row.blob)!==hash||!await decodable(row.blob)){m.verified.delete(hash);return {row,valid:false};}m.verified.set(hash,row.mediaId);}
  return {row,valid:true};
 }
 async function downloadCatalog(hash,sc,epoch,m){
  const name=catalogName(hash),guard=()=>mediaGuard(sc,epoch)&&m===catalogState;
  if(!guard())return false;
  const existing=await verifiedCatalogRow(name,hash,sc,m);if(!guard())return false;
  if(existing?.valid)return true;
  // Never overwrite an unsent local image, even if its bytes are damaged.
  if(['pending','failed'].includes(existing?.row?.uploadStatus))return false;
  if(!navigator.onLine||!sc.serverVerified||window.MyfntServerSession?.isOfflineVerified?.()||Date.now()<m.backoff||Date.now()<(m.retry.get(hash)||0))return false;
  const token=await window.MyfntServerSession?.token?.();if(!token||!guard())return false;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch('/api/v1/company/media/'+encodeURIComponent(name)+'?catalog_epoch='+epoch,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},credentials:'omit',cache:'no-store',signal:controller.signal});
   if(!guard())return false;
   if(!response.ok){const delay=response.status===429?Math.max(60000,(Number(response.headers.get('Retry-After'))||0)*1000):response.status===404?120000:30000;if(response.status===429)m.backoff=Date.now()+delay;m.retry.set(hash,Date.now()+delay);return false;}
   const envelope=await response.json();if(!guard())return false;
   if(envelope?.ok!==true||envelope.name!==name||envelope.sha256!==hash||envelope.company_id!==sc.companyId)throw Error('CATALOG_MEDIA_IDENTITY_MISMATCH');
   const decoded=await decodeImageEnvelope(envelope);if(!decoded.ok||await sha256(decoded.blob)!==hash)throw Error('CATALOG_MEDIA_INVALID_BYTES');
   if(!guard())return false;
   const saved=await writeMedia(name,decoded.blob,{sc,uploadStatus:'uploaded',cloudStatus:'uploaded',expectedId:existing?.row?.mediaId??null,createUrl:false,guard});
   if(!guard())return false;
   if(!saved)return !!(await verifiedCatalogRow(name,hash,sc,m))?.valid;
   m.retry.delete(hash);const stored=await readMedia(name,sc);if(!guard()||stored?.sha256!==hash||!stored.mediaId)return false;m.verified.set(hash,stored.mediaId);return true;
  }catch{if(guard())m.retry.set(hash,Date.now()+30000);return false;}finally{clearTimeout(timer);}
 }
 function drainCatalog(){while(catalogActive<3&&catalogJobs.length){const job=catalogJobs.shift();catalogActive++;Promise.resolve().then(job.run).then(job.resolve,()=>job.resolve(false)).finally(()=>{catalogActive--;drainCatalog();});}}
 function ensureCatalog(hash,sc=scope(),priority=true){
  if(!catalogName(hash)||!catalogAllowed(sc))return Promise.resolve(false);const epoch=catalogEpoch(),m=mediaState(sc);
  if(m.pending.has(hash))return m.pending.get(hash);
  const promise=new Promise(resolve=>{const job={resolve,run:()=>downloadCatalog(hash,sc,epoch,m)};priority?catalogJobs.unshift(job):catalogJobs.push(job);queueMicrotask(drainCatalog);}).finally(()=>m.pending.delete(hash));m.pending.set(hash,promise);return promise;
 }
 async function restoreCatalogImage(hash){
  const sc=scope(),epoch=catalogEpoch(),name=catalogName(hash);if(!name||!catalogAllowed(sc))return '';
  if(!await ensureCatalog(hash,sc)||!mediaGuard(sc,epoch))return '';
  const url=await getUrl(name);return mediaGuard(sc,epoch)?url:'';
 }
 // Collect only references belonging to the current company, including historical booking snapshots.
 async function referencedCatalogImages(sc,epoch){
  const db=await window.MyfntLocal.open();if(!mediaGuard(sc,epoch))return [];
  const policy=window.MyfntBookingDetailsFeatures;const tables=['products','addons','booking_items'].filter(t=>policy.allows(t==='booking_items'?'details':t,sc.companyId));
  if(!tables.length)return [];
  const hashes=new Set();return new Promise((resolve,reject)=>{
   const tx=db.transaction(tables,'readonly');tx.oncomplete=()=>resolve([...hashes]);tx.onabort=()=>reject(tx.error||Error('CATALOG_MEDIA_SCAN_ABORTED'));tx.onerror=()=>{};
   for(const t of tables){const r=tx.objectStore(t).index('company_id').openCursor(IDBKeyRange.only(sc.companyId));r.onsuccess=()=>{const c=r.result;if(!c)return;if(!mediaGuard(sc,epoch)){try{tx.abort()}catch{}return;}const row=c.value;if(row.company_id===sc.companyId&&!row.deleted&&!row.deleted_at){const list=t==='products'?(Array.isArray(row.images)?row.images:[]):t==='addons'?[row.image_sha256]:[row.image_sha256_snapshot];for(const h of list)if(catalogName(h))hashes.add(h);}c.continue();};}
  });
 }
 function catalogMediaStatus(){const sc=scope(),m=mediaState(sc);if(!catalogAllowed(sc))return {enabled:false,scanned:false};return {enabled:true,references:m.refs.length,verified:m.refs.filter(h=>m.verified.has(h)).length,pending:m.pending.size,retry:m.refs.filter(h=>(m.retry.get(h)||0)>Date.now()).length,scanned:!!m.lastScan};}
 function hydrateCatalogImages(){
  const sc=scope(),epoch=catalogEpoch();if(!catalogAllowed(sc)||!navigator.onLine||!sc.serverVerified||window.MyfntServerSession?.isOfflineVerified?.())return Promise.resolve({skipped:true});
  const m=mediaState(sc);if(m.flight)return m.flight;if(Date.now()<m.nextBatch||Date.now()<m.backoff)return Promise.resolve({skipped:true});m.nextBatch=Date.now()+15000;
  m.flight=(async()=>{
   if(m.dirty||Date.now()-m.lastScan>=60000){m.dirty=false;try{const refs=await referencedCatalogImages(sc,epoch);if(!mediaGuard(sc,epoch)||m!==catalogState)return {skipped:true};m.refs=refs;m.cursor=refs.length?m.cursor%refs.length:0;m.lastScan=Date.now();}catch(e){m.dirty=true;throw e;}}
   // Inspect up to 64 keys and hydrate at most six missing images per coordinator turn.
   const jobs=[];let examined=0;while(examined<Math.min(64,m.refs.length)&&jobs.length<6&&mediaGuard(sc,epoch)&&m===catalogState){const h=m.refs[m.cursor++%m.refs.length];examined++;const old=await readMedia(catalogName(h),sc);if(!mediaGuard(sc,epoch)||m!==catalogState)break;if(old?.mediaId&&m.verified.get(h)===old.mediaId)continue;if(Date.now()<(m.retry.get(h)||0))continue;jobs.push(ensureCatalog(h,sc,false));}
   await Promise.all(jobs);return catalogMediaStatus();
  })().catch(()=>({pending:true})).finally(()=>{m.flight=null;});return m.flight;
 }
 for(const event of ['myfnt:catalog-synced','myfnt:catalog-local-committed','myfnt:booking-details-policy-changed'])document.addEventListener(event,()=>{const m=mediaState();m.dirty=true;void hydrateCatalogImages();});
 window.addEventListener('online',()=>void hydrateCatalogImages());
 // Immutable content dependency: an upload must be confirmed before its catalog command.
 async function catalogMediaReady(hashes,sc=scope()){
  if(!Array.isArray(hashes)||!scopeCurrent(sc))return false;if(!hashes.length)return true;
  if(!catalogAllowed(sc))return false;
  for(const h of hashes){const name=catalogName(h);if(!name)return false;const row=await readMedia(name,sc);if(!catalogAllowed(sc)||row?.uploadStatus!=='uploaded'||row.sha256!==h)return false;}
  return catalogAllowed(sc);
 }
 // The coordinator starts this lane without waiting for network I/O. A durable
 // pending row is the queue; no second timer and no change to the financial queue.
 let catalogFlush=null,reconnectAt=0;
 document.addEventListener('myfnt:connectivity-restored',()=>{reconnectAt=Date.now();void flushCatalogImages().catch(()=>{});});
 window.addEventListener('online',()=>{reconnectAt=Date.now();void flushCatalogImages().catch(()=>{});});
 const retryDelay=(value)=>{const seconds=Number(value);const ms=value&&Number.isFinite(seconds)?seconds*1000:Date.parse(value)-Date.now();return Math.max(60000,Number.isFinite(ms)?ms:60000);};
 async function catalogUploadBatch(sc,guard){
  const db=await open();if(!guard())return {names:[],rateUntil:0};
  return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readonly'),r=tx.objectStore(STORE).index('workspace').openCursor(IDBKeyRange.only(scopeKey(sc)));const names=[];let rateUntil=0;
   r.onsuccess=()=>{const c=r.result;if(!c||!guard())return;const row=c.value||{},now=Date.now();
    if(row.uploadStatus==='pending'&&String(row.name||'').startsWith('catalog:')){
     const due=Number(row.nextAttemptAt||0);
     if(row.uploadRetryKind==='rate')rateUntil=Math.max(rateUntil,due);
     if(names.length<5&&(due<=now||row.uploadRetryKind==='network'&&reconnectAt>0&&reconnectAt>Number(row.uploadAttemptAt||0)))names.push({name:row.name,hash:row.sha256});
    }c.continue();};tx.oncomplete=()=>resolve({names,rateUntil});tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('MEDIA_UPLOAD_SCAN_ABORTED'));
  });
 }
 async function flushCatalogImages(){
  if(catalogFlush)return catalogFlush;
  const sc=scope(),epoch=catalogEpoch();const guard=()=>mediaGuard(sc,epoch)&&sc?.serverVerified===true&&!window.MyfntServerSession?.isOfflineVerified?.()&&!window.MyfntBookingDetailsFeatures?.failure?.();
  if(!navigator.onLine||!guard())return {ok:false,reason:'disabled-or-offline'};
  catalogFlush=(async()=>{
   const token=await window.MyfntServerSession?.token?.();if(!token||!guard())return {ok:false,reason:'scope-or-auth'};
   const {names,rateUntil}=await catalogUploadBatch(sc,guard);let sent=0;
   if(rateUntil>Date.now())return {ok:true,sent,retryAt:rateUntil};
   for(const {name,hash} of names){
    if(!navigator.onLine||!guard())break;
    const row=await readMedia(name,sc);if(!guard())break;
    if(row?.uploadStatus!=='pending')continue;
    const failures=Math.min(10,(Number(row.uploadFailures)||0)+1);
    const mark=(status,kind,delay=0)=>markUpload(name,status,hash,delay,sc,{guard,kind,failures:status==='uploaded'?0:failures});
    if(catalogName(hash)!==name||!validCatalogBlob(row?.blob)||await sha256(row.blob)!==hash){await mark('failed','invalid-local');continue;}
    if(!guard())break;
    const form=new FormData();form.append('name',name);form.append('image',row.blob,'image.'+mediaExtension(row.blob.type));
    try{const reply=await sendFormWithProgress('/api/v1/company/media?catalog_epoch='+epoch,token,form);
     if(!guard())break;
     if(reply.ok&&reply.body?.ok&&reply.body.name===name&&reply.body.sha256===hash){if(await mark('uploaded',null))sent++;}
     else if(reply.status===429){await mark('pending','rate',retryDelay(reply.retryAfter));break;}
     else if([400,413,415,422].includes(reply.status)){await mark('failed','rejected');document.dispatchEvent(new CustomEvent('myfnt:catalog-media-upload-failed',{detail:{name,status:reply.status}}));}
     else {await mark('pending',reply.status===0?'network':'server',Math.min(120000,5000*2**(failures-1)));if([0,401,403,503].includes(reply.status))break;}
    }catch{if(guard())await mark('pending','network',Math.min(120000,5000*2**(failures-1)));break;}
   }
   return {ok:true,sent};
  })().then(result=>{if(result.sent&&guard())document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{catalog:true,media:true}}));return result;}).finally(()=>{catalogFlush=null;});return catalogFlush;
 }
 window.MyfntMedia=Object.freeze({stageCatalogImage,restoreCatalogImage,hydrateCatalogImages,catalogMediaStatus,flushCatalogImages,catalogMediaReady,diagnosticWriteRead,put,get,getUrl,companyLogoUrl,companyLogoPrintUrl,companyLogoRecord,logoSyncStatus:()=>lastLogoResult,saveCompanyLogo,updateCompanyLogoStatus,remove,restore,defineAvatar,profile,descriptor,compressImage,syncCompanyLogoFromServer,uploadImage,restoreImage,flushPendingImages,sendFormWithProgress,stageOnboardingLogo,getOnboardingLogoPreview,getOnboardingLogoDraft,adoptOnboardingLogo,discardOnboardingLogo,storagePath,dbName:DB});
})();
