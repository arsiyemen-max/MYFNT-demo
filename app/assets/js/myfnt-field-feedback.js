/* RC49 — field feedback only; existing domain validation remains authoritative. */
'use strict';
(()=>{
 const labelOf=el=>{const label=(el.id&&document.querySelector('label[for="'+CSS.escape(el.id)+'"]'))||el.closest('label');return (label?.textContent||el.getAttribute('aria-label')||el.placeholder||'هذا الحقل').replace(/\s+/g,' ').trim().slice(0,75);};
 function description(el){const v=el.validity||{},n=labelOf(el);if(v.valueMissing)return 'يرجى إدخال '+n+' قبل الحفظ.';if(v.typeMismatch||v.patternMismatch)return 'صيغة '+n+' غير صحيحة.';if(v.rangeUnderflow)return n+' أقل من الحد المسموح ('+el.min+').';if(v.rangeOverflow)return n+' يتجاوز الحد المسموح ('+el.max+').';if(v.stepMismatch)return 'أدخل قيمة صحيحة في '+n+'.';if(v.tooShort)return n+' أقصر من '+el.minLength+' أحرف.';if(v.tooLong)return n+' أطول من '+el.maxLength+' أحرف.';return el.validationMessage||'تحقق من '+n+' وحاول مرة أخرى.';}
 let active=null,note=null,timer=null,nativePending=false;
 const visible=el=>el instanceof HTMLElement&&!el.closest('[hidden],[inert]')&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden';
 function clear(el){if(el&&active?.field!==el&&!active?.field.contains(el))return;clearTimeout(timer);if(active){const {field,priorInvalid}=active;field.classList.remove('mf-input-invalid');if(priorInvalid===null)field.removeAttribute('aria-invalid');else field.setAttribute('aria-invalid',priorInvalid);active=null;}note?.remove();note=null;}
 function report(el,custom){if(typeof el==='string')el=document.getElementById(el);if(!visible(el))return false;
  clear();active={field:el,priorInvalid:el.getAttribute('aria-invalid')};el.classList.add('mf-input-invalid');el.setAttribute('aria-invalid','true');
  note=document.createElement('div');note.className='mf-field-feedback';note.dataset.mfFieldError='';note.setAttribute('role','alert');note.textContent=custom||description(el);document.body.append(note);
  let target=el.matches('input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[tabindex]')?el:[...el.querySelectorAll('button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')].find(visible);
  if(!target){el.tabIndex=-1;target=el;}
  try{target.focus({preventScroll:true});target.scrollIntoView({behavior:'auto',block:'center',inline:'nearest'});}catch(_){try{target.focus();}catch(_){}}
  timer=setTimeout(()=>{note?.remove();note=null;},4200);return true;
 }
 document.addEventListener('invalid',e=>{const el=e.target;if(!visible(el))return;e.preventDefault();if(nativePending)return;nativePending=true;report(el);setTimeout(()=>nativePending=false,0);},true);
 function edited(e){if(active?.field&&(active.field===e.target||active.field.contains(e.target)))clear(active.field);}
 document.addEventListener('input',edited,true);document.addEventListener('change',edited,true);document.addEventListener('click',e=>{if(active?.field!==e.target&&active?.field.contains(e.target)&&e.target.closest('button'))clear(active.field);},true);
 window.MyfntFieldFeedback=Object.freeze({report,clear,describe:description});
})();
