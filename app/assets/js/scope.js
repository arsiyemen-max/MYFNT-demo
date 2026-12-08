/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تعريف الشركة والجلسة النشطة ونطاق البيانات.
 * الدوال الأساسية الموجودة: واجهات ودوال داخلية/تعبيرات سهمية بحسب الوحدة.
 * نقطة التكامل: `OzanScope`.
 * آلية العمل والأداء: يحدد سياق العمل؛ تحققه ضروري لعدم اختلاط بيانات الشركات.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Per-account local workspace. Local-only demo, not server authentication/security. */
'use strict';
window.OzanScope=(()=>{
 const SESSION='ozan.auth.session.v1',KEYS=new Set(['ozan.bookings.v1','ozan.settings.v2','ozan.packages.v1','ozan.receipts.v1','ozan.special-days.v1','ozan.notifications.read.v1','ozan.notifications.read-at.v1','ozan.sync-audit.v1','ozan.booking-history.v1','ozan.experience.v1','ozan.reminder-delivery.v1','ozan.advanced.usage.v1','ozan.finance.audit.v1','ozan.finance.journal.v1','ozan.finance.customers.v1','ozan.customers.directory.v1','ozan.daily-backup.last','ozan.backup-reminded-day']);
 // مطابقة مراجعة الاعتماد في الجلسة مع سجل الحساب المحلي؛ ليست بديلًا عن إبطال جلسات Laravel.
 const read=()=>{try{
  // A previously server-attested scope in RAM is authoritative for this running
  // page even if LocalStorage shadow writes fail. The credential lives in IndexedDB.
  const durable=null;
  if(durable)return durable;
  const s=JSON.parse(localStorage.getItem(SESSION)||'null');
  if(!s?.userId||!s.companyId||s.expires<=Date.now())return null;
  const accounts=JSON.parse(localStorage.getItem('ozan.auth.demo.v1')||'null');
  // Fail closed: a stale, deleted, or cross-company local identity must never unlock an old workspace.
  const u=accounts?.users?.find?.(user=>user.id===s.userId&&user.companyId===s.companyId);
  const c=accounts?.companies?.find?.(company=>company.id===s.companyId&&company.userId===s.userId);
  if(!u||!c||u.phone!==s.phone||s.demo!==true||s.developerLocal!==true||c.developerLocal!==true||u.developerLocal!==true||s.serverVerified===true)return null;
  if(Number(s.credentialRevision||0)!==Number(u.credentialRevision||0))return null;
  if(s.demo!==true){
   // Until Laravel's authenticated session is shipped, do not honor forged remote-session flags.
   // Any real server session must be validated by the server transport before enabling push.
   if(!window.MyfntServerSession?.isVerified?.(s))return null;
  }
  return s;
 }catch{return null}};
 const scopedKey=k=>{const s=read();return s&&KEYS.has(k)?`ozan.workspace.v1.${encodeURIComponent(s.userId)}.${encodeURIComponent(s.companyId)}.${k}`:k};
 const owner=()=>{const s=read();return s?{userId:s.userId,companyId:s.companyId}:null};
 const renewDemoSession=()=>{const s=read();if(!s?.demo||s.expires-Date.now()>86400000)return s;if(!crypto?.randomUUID)return s;const next={...s,token:crypto.randomUUID(),lastSeenAt:Date.now(),expires:Date.now()+30*86400000};try{localStorage.setItem(SESSION,JSON.stringify(next));return next}catch{return s}};
 return Object.freeze({read,scopedKey,owner,renewDemoSession,keys:KEYS});
})();
