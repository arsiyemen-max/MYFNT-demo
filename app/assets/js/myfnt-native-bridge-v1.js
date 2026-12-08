/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: جسر التواصل مع التطبيق الأصلي.
 * الدوال الأساسية الموجودة: `receive`، `call`، `encodeBytes`.
 * نقطة التكامل: `MyfntNativeBridge`.
 * آلية العمل والأداء: أي استدعاء للجهاز قد يكون غير متاح في المتصفح العادي.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* MYFNT Native Bridge V1: transport shared by Android and future iOS. No fake success. */
'use strict';
(()=>{
 const host=window.myfntHost;
 if(!host || typeof host.postMessage!=='function') return;
 const waiting=new Map();let next=0;
 const timeoutMs=45000;
 function receive(event){
   let msg;try{msg=typeof event.data==='string'?JSON.parse(event.data):event.data}catch{return}
   if(!msg||typeof msg.id!=='string'||!waiting.has(msg.id))return;
   const p=waiting.get(msg.id);waiting.delete(msg.id);clearTimeout(p.timer);
   if(msg.ok===true)p.resolve(msg.result||{});else p.reject(new Error(String(msg.error||'رفض المضيف الطلب')));
 }
 host.onmessage=receive;
 function call(method,payload={}){
   if(!/^[a-zA-Z]+$/.test(method))return Promise.reject(new Error('عملية غير مدعومة'));
   const id='m'+(++next);return new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>{waiting.delete(id);reject(new Error('انتهت مهلة استجابة التطبيق الأصلي'))},timeoutMs);
     waiting.set(id,{resolve,reject,timer});
     try{host.postMessage(JSON.stringify({id,method,payload}))}catch(e){clearTimeout(timer);waiting.delete(id);reject(e)}
   });
 }
 function encodeBytes(bytes){
   if(!Array.isArray(bytes)&&!(bytes instanceof Uint8Array))throw Error('بيانات الصورة غير صالحة');
   if(bytes.length>12*1024*1024)throw Error('الصورة تتجاوز الحد المسموح 12MB');
   let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.slice(i,i+16384));
   return btoa(binary);
 }
 const bridge={
   platform:'android',version:1,
   capabilities:()=>call('capabilities'),
   permissionStatus:()=>call('permissionStatus'),
   requestNotificationPermission:()=>call('requestNotificationPermission'),
   openNotificationSettings:()=>call('openNotificationSettings'),
   openAlarmSettings:()=>call('openAlarmSettings'),
   saveImage:({name,mime,bytes})=>call('saveImage',{name,mime,base64:encodeBytes(bytes)}),
   saveBackupFile:({name,mime,bytes})=>call('saveBackupFile',{name,mime,base64:encodeBytes(bytes)}),
   scheduleAlarm:(alarm)=>call('scheduleAlarm',alarm),
   cancelAlarm:({id})=>call('cancelAlarm',{id})
 };
 window.MyfntNativeBridge=Object.freeze(bridge);
 window.dispatchEvent(new Event('myfnt:native-ready'));
})();
