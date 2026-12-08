/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: إدخال ومسح بيانات هوية العميل للحجز.
 * الدوال الأساسية الموجودة: `refresh`، `stop`، `scan`، `applySettings`، `init`.
 * نقطة التكامل: `MyfntBookingIdentity`.
 * آلية العمل والأداء: الكاميرا مورد مؤقت؛ أوقفها عند إغلاق النافذة.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* 2.14.41 — local identity input and opt-in camera scanning. No image upload. */
(()=>{'use strict';let stream=null,frame=0,active=false;
const $=id=>document.getElementById(id);const inform=(message,type='warning')=>{const note=$('mfIdentityNote');if(note)note.textContent=message;window.showToast?.(message,type);};
const restore=b=>{if(!$('bookingIdentityKind'))return;$('bookingIdentityKind').value=b?.identityType==='passport'?'passport':'card';$('bookingIdentityNumber').value=b?.identityNumber||'';refresh();};
function refresh(){const type=$('bookingIdentityKind').value;document.querySelectorAll('[data-id-kind]').forEach(b=>{let yes=b.dataset.idKind===type;b.classList.toggle('is-active',yes);b.setAttribute('aria-pressed',String(yes));});$('bookingIdentityNumber').placeholder=type==='passport'?'رقم الجواز':'رقم البطاقة';$('bookingIdentityNumber').inputMode=type==='passport'?'text':'numeric';applySettings();}
async function stop(){active=false;cancelAnimationFrame(frame);if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}const box=$('mfIdentityScanner');if(box)box.hidden=true;}
async function scan(){if(!navigator.mediaDevices?.getUserMedia||!('BarcodeDetector' in window)){ inform('المسح المباشر غير مدعوم في هذا المتصفح؛ أدخل رقم الهوية يدويًا.');return;}
let detector;try{detector=new BarcodeDetector({formats:['qr_code','pdf417','code_128']});}catch(e){inform('مسح هذه الشفرة غير مدعوم؛ أدخل الرقم يدويًا.');return;}
let box=$('mfIdentityScanner');if(!box){box=document.createElement('div');box.id='mfIdentityScanner';box.className='mf-idscan';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.innerHTML='<strong>مسح شفرة الهوية</strong><p class="mf-idscan-tip">وجّه الشفرة إلى وسط الإطار في إضاءة كافية</p><div class="mf-idscan-view"><video autoplay muted playsinline></video><span class="mf-idscan-target" aria-hidden="true"></span></div><small>راجع الرقم المستخرج قبل الحفظ؛ لا تُرفع صور الكاميرا.</small><button type="button">إلغاء</button>';document.body.append(box);box.querySelector('button').onclick=stop;}
try{// RC34: طلب الكاميرا الخلفية بدقة أعلى دون إجبار الهاتف على إعداد لا يدعمه.
stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30}},audio:false});
box.hidden=false;const video=box.querySelector('video');video.srcObject=stream;
await video.play();active=true;
const tick=async()=>{if(!active)return;try{const codes=await detector.detect(video);if(codes.length){const raw=String(codes[0].rawValue||'').trim();if(raw&&raw.length<=40&&/^[\p{L}\p{N}\- /]+$/u.test(raw)){$('bookingIdentityNumber').value=raw;inform('تمت قراءة الشفرة؛ يرجى التأكد من صحة الرقم.');await stop();return;}inform('تمت قراءة شفرة تحتوي بيانات لا يمكن وضعها في الرقم تلقائيًا؛ أدخل الرقم يدويًا.');await stop();return;}}catch(_){}frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);
}catch(e){await stop();inform('تعذر فتح الكاميرا. تحقق من الإذن أو أدخل الرقم يدويًا.');}}
function applySettings(){const ui=window.MyfntRepositories?.settings?.get?.('bookingUi')||window.state?.settings?.bookingUi||{};const required=Boolean(ui.requiredFields?.identityNumber),value=$('bookingIdentityNumber')?.value||'';const field=$('mfBookingIdentityField');if(field)field.hidden=ui.showIdentity!==true&&!required&&!value;const camera=$('mfIdentityCamera');if(camera)camera.hidden=ui.showIdentityCamera===false;if(camera?.hidden&&active)stop();const label=field?.querySelector('.field__label small');if(label)label.textContent=required?'(إجباري)':'(اختياري)';}
function init(){document.querySelectorAll('[data-id-kind]').forEach(b=>b.addEventListener('click',()=>{$('bookingIdentityKind').value=b.dataset.idKind;refresh();}));$('mfIdentityCamera')?.addEventListener('click',scan);refresh();}
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});document.querySelectorAll('[data-window-close]').forEach(b=>b.addEventListener('click',()=>{if(active)stop();}));
window.MyfntBookingIdentity={restore,applySettings,stop};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
