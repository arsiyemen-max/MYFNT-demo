/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تشفير وفك بيانات التصدير في المسارات المخصصة.
 * الدوال الأساسية الموجودة: `encrypt`، `decrypt`.
 * نقطة التكامل: `OzanSecureExport`.
 * آلية العمل والأداء: تعامل مع الأخطاء بوضوح ولا تضف مفاتيح أو أسرار داخل الكود.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt unified encrypted export — one canonical IndexedDB snapshot, no obsolete compact format. */
'use strict';
(()=>{
 const active=new WeakSet(),el=id=>document.getElementById(id);
 const engine=()=>{if(!window.MyfntBackup?.makeWrapper||!window.MyfntBackup?.encodeEncrypted)
    throw Error('محرك النسخ المشفر الموحّد غير متاح');return window.MyfntBackup;};
 const check=()=>{if(!window.OzanScope?.owner?.())throw Error('سجّل الدخول أولًا');if(!crypto?.subtle)throw Error('التشفير يتطلب HTTPS');};
 const download=(bytes,name)=>engine().downloadBytes(bytes,name);
 async function encrypt(pass){check();const b=engine(),wrapper=await b.makeWrapper();
  const bytes=await b.encodeEncrypted(wrapper,pass);await b.verifyEncryptedExport(bytes,pass,wrapper);return bytes;}
 async function decrypt(file,pass){check();return engine().decodeFile(file,{password:pass});}
 const ready=form=>{const button=form.querySelector('button[type=submit]');if(!button)throw Error('زر العملية غير موجود');return button;};
 const run=async(form,job)=>{if(active.has(form))return;active.add(form);const button=ready(form);button.disabled=true;button.setAttribute('aria-busy','true');
  try{await job(form);form.reset();}catch(e){window.showToast?.(e.message||'تعذر إكمال العملية','warning');}
  finally{button.disabled=false;button.removeAttribute('aria-busy');active.delete(form);}};
 el('ozOpenSecureExport')?.addEventListener('click',()=>{
  if(window.OzanPermissions?.denied?.('exports.read'))return;
  window.openWindow?.('ozSecureExportWindow');
 });
 el('ozSecureExportForm')?.addEventListener('submit',e=>{e.preventDefault();run(e.currentTarget,async form=>{
  if(!window.MyfntFeatureGate?.require?.('encrypted_export'))return;
  for(const feature of ['encrypted_exports_monthly_limit','exports_monthly_limit']){
   const verdict=window.MyfntFeatureGate?.check?.(feature);if(verdict&&!verdict.ok)throw Error(verdict.message||'بلغت حد التصدير');
  }
  const inputs=new FormData(form),pass=String(inputs.get('pass')||''),confirm=String(inputs.get('confirm')||'');
  if(pass.length<12||pass!==confirm)throw Error('كلمة مرور النسخة وتأكيدها يجب أن تتطابقا وبطول 12 حرفًا على الأقل');
  const bytes=await encrypt(pass);await download(bytes,engine().filename());
  window.MyfntFeatureGate?.consume?.('encrypted_exports_monthly_limit',1);
  window.MyfntFeatureGate?.consume?.('exports_monthly_limit',1);
  window.showToast?.('تم إنشاء نسخة Myfnt المشفرة والتحقق من سلامتها');
 });});
 el('ozSecureInspectForm')?.addEventListener('submit',e=>{e.preventDefault();run(e.currentTarget,async form=>{
  const data=new FormData(form),file=data.get('file'),pass=String(data.get('pass')||'');
  if(!file?.size)throw Error('اختر ملف النسخة المشفرة');
  const wrapper=await decrypt(file,pass);
  // Inspection never reveals decrypted account or customer data as an unencrypted download.
  const summary=engine().summary(wrapper.payload);
  window.showToast?.('ملف سليم — حجوزات: '+summary.bookings+'، سندات: '+summary.payments+'، عملاء: '+summary.customers);
 });});
 window.OzanSecureExport=Object.freeze({encrypt,decrypt});
})();
