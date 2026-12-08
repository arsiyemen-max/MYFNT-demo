/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: التصدير والتنزيل وإمكانات الجهاز الأصلي.
 * الدوال الأساسية الموجودة: `filename`، `download`، `saveImage`، `androidCapabilities`.
 * نقطة التكامل: `MyfntNative`.
 * آلية العمل والأداء: جهز بديل تنزيل في المتصفح عند غياب الجسر الأصلي.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* MYFNT Fix64: PWA/native integration contract. Never claim Android permissions from JavaScript. */
'use strict';
(()=>{
 const clean=(v,max=64)=>String(v??'').normalize('NFKC').replace(/[\\/:*?"<>|\x00-\x1f]/g,'').replace(/\s+/g,'_').replace(/[^\p{L}\p{N}_-]/gu,'').slice(0,max)||'عميل';
 function filename(customer,documentId,kind='حجز',extension='png'){
   const name=clean(customer),id=clean(documentId||'بدون_معرف',48);
   const ext=/^(png|jpg|jpeg|webp)$/.test(extension)?extension:'png';
   return `${name}_${clean(kind,18)}_${id}.${ext}`;
 }
 function download(blob,name){
   if(!(blob instanceof Blob)||!blob.size)throw Error('ملف الصورة فارغ');
   const link=document.createElement('a'),url=URL.createObjectURL(blob);
   link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
   return {mode:'browser-download',directory:'المجلد الذي يختاره المستخدم أو مجلد التنزيل الافتراضي'};
 }
 // Flutter host can expose an authenticated channel and save via MediaStore RELATIVE_PATH=Pictures/Myfnt.
 // No capability -> never pretend the picture went to gallery or that a permission was granted.
 async function saveImage(blob,name){
   const bridge=window.MyfntNativeBridge;
   if(bridge&&typeof bridge.saveImage==='function'){
     const bytes=new Uint8Array(await blob.arrayBuffer());
     const result=await bridge.saveImage({name,mime:blob.type||'image/png',bytes:Array.from(bytes),directory:'Pictures/Myfnt'});
     if(result?.saved===true)return {mode:'android-media-store',directory:result.directory||'Pictures/Myfnt'};
     throw Error(result?.error||'تعذر الحفظ في معرض الصور');
   }
   return download(blob,name);
 }
 function androidCapabilities(){return {native:!!window.MyfntNativeBridge,alarm:typeof window.MyfntNativeBridge?.scheduleAlarm==='function',gallery:typeof window.MyfntNativeBridge?.saveImage==='function'};}
 window.MyfntNative=Object.freeze({filename,saveImage,download,androidCapabilities});
})();
