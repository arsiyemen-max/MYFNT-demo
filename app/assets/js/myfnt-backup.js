/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تجهيز النسخ الاحتياطية واستعادتها والتحقق منها.
 * الدوال الأساسية الموجودة: `sha256Text`، `owner`، `normalizedTables`، `buildPayload`، `makeWrapper`.
 * نقطة التكامل: `MyfntBackup`.
 * آلية العمل والأداء: حساس لسلامة البيانات؛ التحويل والتجزئة مكلفان ويجب التحقق قبل الاستبدال.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* وصف تاريخي لمحرك MYFNTDB2 الاحتياطي؛ رقم إصدار التطبيق الفعلي يؤخذ من APP_VERSION. */
'use strict';
(()=>{
 const MAGIC_ENC='MYFNTDB2:ENC\n';
  const MAGIC_PLAIN='MYFNTDB3:JSON\n';
 const EXCLUDED_STORES=new Set(['media','sync_queue','sync_conflicts','notification_jobs','notifications','local_meta','outbox','snapshots','users','plans','company_subscriptions','error_logs','company_backups','entity_tombstones']);
 const SECRET_KEYS=/password|passwordhash|salt|token|secret|authorization|credential|oauth|bearer|sessiontoken/i;
 const enc=new TextEncoder(),dec=new TextDecoder();
 const cloneSafe=(value)=>{
  const seen=new WeakSet();
  const walk=(v)=>{
   if(v===null||typeof v!=='object')return v;
   if(seen.has(v))return null;seen.add(v);
   if(Array.isArray(v)){const out=v.map(walk);seen.delete(v);return out;}
   const out={};for(const [k,x] of Object.entries(v)){if(SECRET_KEYS.test(k))continue;out[k]=walk(x);}seen.delete(v);return out;
  };
  return walk(value);
 };
 async function sha256Text(text){if(!crypto?.subtle)throw Error('SHA-256 غير متاح');const hash=await crypto.subtle.digest('SHA-256',enc.encode(text));return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');}
 function owner(){return window.OzanScope?.owner?.()||window.OzanScope?.read?.()||null;}
 async function normalizedTables(){
  if(!window.MyfntLocal?.exportRows)throw Error('لا يمكن إنشاء نسخة موثوقة: مخزن الجداول المحلي غير متاح');
  const exp=await window.MyfntLocal.exportRows();if(!exp||!exp.tables||typeof exp.tables!=='object')throw Error('فشل استخراج جداول النسخة الاحتياطية');
  const src=exp.tables,tables={};
  for(const [name,rows] of Object.entries(src)){if(EXCLUDED_STORES.has(name)||!Array.isArray(rows))continue;tables[name]=cloneSafe(rows);}
  return tables;
 }
 async function buildPayload(){
  // A backup without its pending sync commands must never masquerade as a complete recoverable snapshot.
  if(!window.MyfntLocal?.assertBackupExportSafe)throw Error('فحص سلامة النسخ غير متاح؛ لا يمكن تصدير نسخة موثوقة');
  await window.MyfntLocal.assertBackupExportSafe();
  // Capture the durable normalized generation first. The legacy UI sections
  // are compatibility views and may be hydrated asynchronously.
  const durableTables=await normalizedTables();
  const full=window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.exportLegacyDataset?await window.MyfntQuery.exportLegacyDataset():null;
  const settings=cloneSafe(window.MyfntRepositories?.settings?.snapshot?.()||window.MyfntRepositories?.settings?.get?.()||window.state?.settings||{});
  const payload={
   schema:'ozan-backup-v1',databaseSchema:'myfnt-db-v3.1',owner:cloneSafe(owner()),createdAt:new Date().toISOString(),appVersion:String(window.APP_VERSION||document.querySelector('meta[name="ozan-app-version"]')?.content||'unknown'),
   bookings:cloneSafe(full?.bookings||(window.MyfntRepositories?.bookings?.snapshot?.()||[])),
   customers:cloneSafe(full?.customers||(window.MyfntRepositories?.customers?.snapshot?.()||[])),
   packages:cloneSafe(window.MyfntRepositories?.packages?.snapshot?.()||[]),
   receipts:cloneSafe(full?.receipts||(window.MyfntRepositories?.payments?.snapshot?.()||[])),
   specialDays:cloneSafe(window.MyfntRepositories?.specialDays?.snapshot?.()||[]),settings,
   financeAudit:cloneSafe(window.MyfntFinance?.audit?.()||[]),financeCustomerNotes:cloneSafe(window.MyfntFinance?.notes?.()||{}),
   bookingHistory:cloneSafe(window.ozHistory||{}),experience:cloneSafe(window.ozPreferences||{}),
   alertTemplates:cloneSafe(window.MyfntRepositories?.alerts?.snapshot?.()||[]),
   // Canonical tables are the sole durable authority; UI arrays serve view/restore only.
   database:{engine:'indexeddb',format:'normalized-tables-v1',schemaRevision:17,
    targetServerSchema:'myfnt-clean-laravel13-v1',bookingAuthority:'bookings',migrationMode:'canonical-v3',
    serverContractAdapter:'MyfntCleanContract.adaptSnapshot',
    retainedLegacyStores:[],
    tables:durableTables}
  };
  // Validate the same durable cashbox evidence before exporting it. A malformed
  // close must not be packaged as an apparently healthy backup.
  if(!window.MyfntCashboxSnapshotVerifier?.validate)throw Error('محرك فحص الصندوق غير متاح؛ أُوقف إنشاء النسخة');
  window.MyfntCashboxSnapshotVerifier.validate(payload.database.tables);
  // Backup assembly reads legacy/UI state separately. Reject a mixed-generation
  // export if any IndexedDB row changed while those sections were captured.
  // Neither read changes the canonical database or generates sync commands.
  const durableAfter=await normalizedTables();
  if(JSON.stringify(durableTables)!==JSON.stringify(durableAfter))
   throw Error('تغيّرت الحجوزات أو السندات أثناء إنشاء النسخة؛ لم يُصدَر ملف غير متسق. أعد المحاولة بعد انتهاء الحفظ.');
  await window.MyfntLocal.assertBackupExportSafe();
  // Keep optional non-secret advanced settings only.
  try{const extra=cloneSafe(window.OzanAdvanced?.settingsBackup?.()||{});Object.assign(payload,extra);}catch{}
  // Derived/transient notification read state is intentionally not exported.
  delete payload.notificationRead;delete payload.notificationReadAt;delete payload.notifications;delete payload.syncAudit;
  return payload;
 }
 async function makeWrapper(payload=null){payload=payload||await buildPayload();const raw=JSON.stringify(payload),sha256=await sha256Text(raw);return {type:'myfnt-db-backup',containerVersion:1,hashAlgorithm:'SHA-256',sha256,payload};}
 async function compress(bytes){if(typeof CompressionStream==='undefined')return null;const stream=new CompressionStream('gzip'),writer=stream.writable.getWriter();const reading=new Response(stream.readable).arrayBuffer();try{await writer.write(bytes);await writer.close();return new Uint8Array(await reading);}catch(error){await writer.abort(error).catch(()=>{});reading.catch(()=>{});throw Error('فشل ضغط النسخة الاحتياطية: '+(error?.message||'تحقق من مساحة التخزين'));}}
 async function decompress(bytes){if(typeof DecompressionStream==='undefined')throw Error('المتصفح لا يدعم فك ضغط هذه النسخة');const stream=new DecompressionStream('gzip'),writer=stream.writable.getWriter();const reading=new Response(stream.readable).arrayBuffer();try{await writer.write(bytes);await writer.close();return new Uint8Array(await reading);}catch(error){await writer.abort(error).catch(()=>{});reading.catch(()=>{});throw Error('تعذر فك ضغط النسخة: '+(error?.message||'الملف تالف'));}}
 // Legacy MYFNTDB1 decoding is intentionally not exposed to the application.
 // Newly created artifacts all use the same encrypted MYFNTDB2 envelope.
 const base64=bytes=>{let out='';for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(out);};
 const fromBase64=value=>{if(typeof value!=='string'||value.length>110000000||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error('ترميز النسخة المشفرة غير سليم');return Uint8Array.from(atob(value),c=>c.charCodeAt(0));};
 const PBKDF2_ITERATIONS=310000;
 let sessionPassword='';
 async function unlockSession(password){if(typeof password!=='string'||password.length<7)throw Error('أدخل كلمة مرور حسابك');if(!window.OzanAuth?.verifyCurrentPasswordForBackup)throw Error('التحقق من كلمة مرور الحساب غير متاح');await window.OzanAuth.verifyCurrentPasswordForBackup(password);sessionPassword=password;return true;}
 function sessionUnlocked(){return sessionPassword.length>=7;}
 function lockSession(){sessionPassword='';}
 async function encryptVerified(wrapper,password=sessionPassword){if(!password||password.length<7)throw Error('أكد كلمة مرور حسابك لتفعيل تشفير النسخ لهذه الجلسة');const bytes=await encodeEncrypted(wrapper,password);await verifyEncryptedExport(bytes,password,wrapper);return bytes;}
 function envelopeType(bytes){const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes||[]);return dec.decode(data.slice(0,enc.encode(MAGIC_ENC).length))===MAGIC_ENC?'MYFNTDB2':null;}

 async function deriveKey(pass,salt){
  if(typeof pass!=='string'||pass.length<7)throw Error('كلمة مرور النسخة غير صالحة');
  if(!globalThis.crypto?.subtle)throw Error('تشفير النسخ يتطلب HTTPS ومتصفحًا حديثًا');
  const material=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:PBKDF2_ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }
 async function encodeEncrypted(wrapper,pass){
  if(!wrapper?.payload||!wrapper.sha256)throw Error('حاوية النسخة غير سليمة');
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await deriveKey(pass,salt),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(wrapper))));
  const metadata={type:'myfnt-encrypted-db',version:2,algorithm:'AES-256-GCM',kdf:'PBKDF2-SHA256',iterations:PBKDF2_ITERATIONS,salt:base64(salt),iv:base64(iv),ciphertext:base64(cipher)};
  const header=enc.encode(MAGIC_ENC),body=enc.encode(JSON.stringify(metadata)),out=new Uint8Array(header.length+body.length);out.set(header);out.set(body,header.length);return out;
 }
 async function decryptBytes(bytes,pass){
  const header=enc.encode(MAGIC_ENC);if(!dec.decode(bytes.slice(0,header.length)).startsWith(MAGIC_ENC))throw Error('ملف التشفير غير مدعوم');
  if(bytes.length>30*1024*1024)throw Error('حجم النسخة كبير جدًا');
  const data=JSON.parse(dec.decode(bytes.slice(header.length)));
  if(data?.type!=='myfnt-encrypted-db'||data.version!==2||data.algorithm!=='AES-256-GCM'||data.kdf!=='PBKDF2-SHA256'||data.iterations!==PBKDF2_ITERATIONS)throw Error('خوارزمية النسخة أو إصدارها غير مدعوم');
  const salt=fromBase64(data.salt),iv=fromBase64(data.iv),cipher=fromBase64(data.ciphertext);
  if(salt.length!==16||iv.length!==12||cipher.length<16)throw Error('مكونات التشفير غير سليمة');
  let plain;try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},await deriveKey(pass,salt),cipher);}catch{throw Error('كلمة مرور غير صحيحة أو ملف مشفر تالف');}
  const wrapper=JSON.parse(dec.decode(plain));if(!wrapper?.payload||wrapper.type!=='myfnt-db-backup'||wrapper.hashAlgorithm!=='SHA-256')throw Error('محتوى النسخة المشفرة غير مدعوم');
  if(await sha256Text(JSON.stringify(wrapper.payload))!==wrapper.sha256)throw Error('فشل فحص البيانات بعد فك التشفير');
  return wrapper;
 }
 async function verifyEncryptedExport(bytes,password,sourceWrapper){
  // Verify the actual serialized artifact before offering it for download.
  const restored=await decryptBytes(bytes,password);
  if(restored.sha256!==sourceWrapper.sha256||restored.payload?.owner?.companyId!==sourceWrapper.payload?.owner?.companyId||restored.payload?.owner?.userId!==sourceWrapper.payload?.owner?.userId)throw Error('فشل فحص النسخة المشفرة بعد إنشائها؛ أُلغي التنزيل');
  const original=sourceWrapper.payload?.database?.tables||{},copy=restored.payload?.database?.tables||{};
  if(Object.keys(original).length!==Object.keys(copy).length)throw Error('اختلف عدد جداول النسخة المشفرة؛ أُلغي التنزيل');
  for(const [name,rows]of Object.entries(original))if(!Array.isArray(copy[name])||copy[name].length!==rows.length)throw Error('اختلف محتوى جدول '+name+' بعد التشفير');
  return {verified:true,tables:Object.keys(copy).length};
 }
 async function encodePlain(wrapper){
  if(!wrapper?.payload||wrapper.type!=='myfnt-db-backup'||wrapper.hashAlgorithm!=='SHA-256')throw Error('حاوية النسخة غير سليمة');
  if(await sha256Text(JSON.stringify(wrapper.payload))!==wrapper.sha256)throw Error('فشل فحص سلامة بيانات النسخة قبل التصدير');
  const body=enc.encode(JSON.stringify(wrapper)),header=enc.encode(MAGIC_PLAIN),out=new Uint8Array(header.length+body.length);
  out.set(header);out.set(body,header.length);return out;
 }
 async function decodeFile(file,{password=''}={}){
  if(!file)throw Error('اختر ملف نسخة احتياطية');
  if(file.size>30*1024*1024)throw Error('حجم النسخة أكبر من 30 ميجابايت');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const plainHeader=enc.encode(MAGIC_PLAIN);
  if(bytes.length>=plainHeader.length&&dec.decode(bytes.slice(0,plainHeader.length))===MAGIC_PLAIN){
   let wrapper;try{wrapper=JSON.parse(dec.decode(bytes.slice(plainHeader.length)));}catch{throw Error('ملف النسخة غير صالح أو تالف');}
   if(!wrapper?.payload||wrapper.type!=='myfnt-db-backup'||wrapper.hashAlgorithm!=='SHA-256'||typeof wrapper.sha256!=='string')throw Error('صيغة النسخة غير معتمدة');
   if(await sha256Text(JSON.stringify(wrapper.payload))!==wrapper.sha256)throw Error('فشل التحقق من سلامة النسخة؛ قد يكون الملف تالفًا أو معدّلًا');
   return wrapper;
  }
  if(dec.decode(bytes.slice(0,enc.encode(MAGIC_ENC).length)).startsWith(MAGIC_ENC))
   throw Error('هذه نسخة قديمة مشفرة. أنشئ نسخة جديدة من الإصدار الحالي لاستيرادها دون مفتاح تشفير.');
  throw Error('صيغة النسخة غير مدعومة. اختر نسخة احتياطية صادرة من الإصدار الحالي.');
 }

 function filename(day=new Date().toISOString().slice(0,10)){return `myfnt-backup-${day}.db`;}
 async function downloadBytes(bytes,name=filename()){const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(!data.byteLength)throw Error('النسخة التي حاولت تنزيلها فارغة؛ ألغيت العملية لحماية بياناتك');const blob=new Blob([data],{type:'application/octet-stream'});const a=document.createElement('a');const url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);return {bytes:data.byteLength,name,downloadRequested:true};}

 function summary(payload){const tables=payload?.database?.tables||{};return {bookings:Number(payload?.bookings?.length||tables.bookings?.length||0),payments:Number(payload?.receipts?.length||tables.payments?.length||0),customers:Number(payload?.customers?.length||tables.customers?.length||0),tables:Object.keys(tables).length};}
 // RC95: طلب تثبيت تخزين الموقع اختياري؛ Safari قد لا يدعم الطلب أو قد يرفضه.
 // عرض حالة النسخة والتخزين على الجهاز الحالي؛ بدء التنزيل لا يثبت حفظ الملف في «التنزيلات».
 document.addEventListener('click',async event=>{
  const btn=event.target.closest?.('#mfBackupCheckStorage');if(!btn)return;
  const status=document.getElementById('mfStorageSafetyStatus');btn.disabled=true;
  try{const result=await navigator.storage?.estimate?.(),quota=Number(result?.quota||0),used=Number(result?.usage||0),cid=window.OzanScope?.read?.()?.companyId||'';
   const at=cid?localStorage.getItem('myfnt.backup-download-attempt.v1.'+encodeURIComponent(cid)):null;
   let text=quota?`استخدام مساحة الموقع: ${(used/1048576).toFixed(1)} MB من ${(quota/1048576).toFixed(1)} MB.`:'لم يقدّم المتصفح تقديرًا لمساحة التخزين.';
   if(quota&&used/quota>.8)text+=' تحذير: المساحة المستخدمة تتجاوز 80٪ من الحصة المُعلنة.';
   text+=at?' آخر محاولة تنزيل نسخة شاملة: '+new Date(at).toLocaleString('ar-YE-u-nu-latn')+'؛ تحقق من وجود الملف خارج التطبيق.':' لا توجد محاولة تنزيل نسخة شاملة مسجلة لهذا الحساب على هذا الجهاز.';
   if(status)status.textContent=text;
  }catch{if(status)status.textContent='تعذر قراءة معلومات التخزين؛ احتفظ بنسخة SQLite خارج الجهاز.';}finally{btn.disabled=false;}
 });
 document.addEventListener('click',async event=>{
  const button=event.target.closest?.('#mfRequestPersistentStorage');if(!button)return;
  const status=document.getElementById('mfStorageSafetyStatus');button.disabled=true;
  try{
   if(!navigator.storage?.persist)throw Error('المتصفح لا يدعم هذا الإذن؛ احتفظ بنسخة SQLite خارجية.');
   const allowed=await navigator.storage.persist();
   if(status)status.textContent=allowed?'أعطى المتصفح أولوية لاستمرار التخزين. لا يزال المسح اليدوي أو إزالة التطبيق قادرًا على حذفه.':'لم يُمنح الإذن؛ لا تعتمد على التخزين المحلي وحده.';
  }catch(error){if(status)status.textContent=error.message||'تعذر معرفة حالة التخزين';}
  finally{button.disabled=false;}
 });
 window.MyfntBackup=Object.freeze({buildPayload,makeWrapper,encodePlain,unlockSession,lockSession,sessionUnlocked,encryptVerified,envelopeType,encodeEncrypted,decryptBytes,verifyEncryptedExport,decodeFile,downloadBytes,filename,summary,excludedStores:[...EXCLUDED_STORES]});
})();
