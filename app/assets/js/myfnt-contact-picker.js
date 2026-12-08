/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: اختيار أرقام العملاء من جهات الاتصال.
 * الدوال الأساسية الموجودة: `ui`، `placePanel`، `render`، `close`، `restore`.
 * نقطة التكامل: `MyfntBookingPhone`.
 * آلية العمل والأداء: صلاحية الجهاز اختيارية؛ اغلق الواجهة ونظف المستمعات بعد الانتهاء.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.41 — optional contact access and country-aware booking phone field.
 * The browser, not this app, owns contact permission. Never enumerate an address book.
 */
(()=>{'use strict';
 const $=id=>document.getElementById(id);
 const input=$('customerPhone');if(!input||input.dataset.mfPhoneReady)return;
 input.dataset.mfPhoneReady='1';
 const countries=()=>window.OzanAuthData?.countries||[];
 let country=countries().find(c=>c.iso==='YE')||countries()[0]||{iso:'YE',dial:'967',flag:'🇾🇪',length:9,ar:'اليمن'};
 const ownCountry=code=>countries().find(c=>c.iso===code)||country;
 const ascii=s=>String(s||'').replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)>=0?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
 const digits=s=>ascii(s).replace(/\D/g,'');
 const matchCountry=d=>[...countries()].sort((a,b)=>b.dial.length-a.dial.length).find(c=>d.startsWith(c.dial));
 const national=(raw,c=country)=>{
   let s=String(raw||'').trim(),d=digits(s);if(s.startsWith('+')||d.startsWith('00')){
     if(d.startsWith('00'))d=d.slice(2);
     const matched=matchCountry(d);if(matched){c=matched;d=d.slice(c.dial.length);}else return {national:d,country:c,unrecognized:true};
   }else if(d.startsWith(c.dial)&&d.length>c.length){d=d.slice(c.dial.length);}
   if(d.startsWith('0')&&d.length===c.length+1)d=d.slice(1);
   return {national:d,country:c,unrecognized:false};
 };
 const validate=(raw=input.value)=>{
  if(!String(raw).trim())return {ok:true,empty:true,number:'',country};
  const parsed=national(raw);let c=parsed.country;
  if(parsed.unrecognized)return {ok:false,message:'مفتاح الدولة غير معروف. اختر الدولة ثم أدخل رقم الهاتف.',country:c};
  const d=parsed.national;
  if(!/^\d{6,14}$/.test(d)||d.length!==Number(c.length))return {ok:false,message:`رقم ${c.ar} يجب أن يحتوي على ${c.length} أرقام بعد مفتاح الدولة.`,country:c};
  const international='+'+c.dial+d;
  if(window.libphonenumber?.parsePhoneNumberFromString){
    try{const parsedPhone=window.libphonenumber.parsePhoneNumberFromString(international);
      if(!parsedPhone?.isValid())return {ok:false,message:'رقم الهاتف لا يطابق قواعد ترقيم الدولة.',country:c};
      return {ok:true,number:parsedPhone.number,country:c};
    }catch{return {ok:false,message:'تعذر التحقق من صيغة رقم الهاتف.',country:c};}
  }
  // The offline country catalogue has length/dial metadata, not full numbering plans.
  return {ok:true,number:international,country:c,limited:true};
 };
 const label=input.closest('label');if(!label)return;
 label.classList.add('mf-contact-field');
 const button=document.createElement('button');button.type='button';button.className='mf-contact-select';button.id='mfContactSelect';button.setAttribute('aria-label','اختيار رقم من جهات الاتصال');button.title='اختيار جهة اتصال بإذن مؤقت';
 button.innerHTML='<i class="fa-solid fa-address-book" aria-hidden="true"></i>';
 const badge=document.createElement('button');badge.type='button';badge.className='mf-phone-country';badge.id='mfBookingCountry';badge.setAttribute('aria-label','اختيار دولة رقم الهاتف');badge.setAttribute('aria-haspopup','dialog');
 const note=document.createElement('small');note.className='mf-a11y-status';note.id='mfPhoneNote';note.setAttribute('role','status');note.setAttribute('aria-live','polite');
 const control=document.createElement('div');control.className='mf-contact-control';input.replaceWith(control);control.append(input,badge,button);document.body.append(note);
 const panel=document.createElement('div');panel.id='mfPhoneCountryPanel';panel.className='mf-phone-country-panel';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','اختيار دولة رقم العميل');panel.innerHTML='<div class="mf-phone-country-search"><input id="mfPhoneCountrySearch" type="search" placeholder="بحث عن الدولة أو المفتاح" aria-label="بحث الدولة" autocomplete="off"><button type="button" id="mfPhoneCountryClose" aria-label="إغلاق القائمة">×</button></div><div class="mf-phone-country-results" id="mfPhoneCountryResults"></div>';
 document.body.append(panel);
 const supported=()=>Boolean(navigator.contacts?.select&&window.isSecureContext);
 const nativeSupported=()=>Boolean(window.MyfntNativeContacts?.pickPhone); // Flutter bridge must implement a permission-gated picker
 function ui(){badge.textContent=country.flag+' +'+country.dial;badge.title=country.ar+' +'+country.dial;
  const settings=window.MyfntRepositories?.settings?.get?.('bookingUi')||window.state?.settings?.bookingUi||{};
  label.classList.toggle('mf-contact-picker-off',settings.showContactPicker===false);
  label.classList.toggle('mf-phone-country-off',settings.showPhoneCountry===false);
  note.hidden=false;
  // RC37: لا نعرض تلميح الإذن المكرر في نموذج الحجز قبل طلب المستخدم اختيار جهة اتصال.
  if(!String(input.value).trim()){note.textContent='';note.classList.remove('is-invalid');return;}
  const v=validate();note.textContent=v.ok?`الرقم الدولي: ${v.number}${v.limited?' · تحقق من صحته قبل الحفظ':''}`:v.message;note.classList.toggle('is-invalid',!v.ok);
 }
 function placePanel(){const r=badge.getBoundingClientRect(),vp=window.visualViewport,top=vp?.offsetTop||0,height=vp?.height||innerHeight,width=vp?.width||innerWidth,w=Math.min(336,Math.max(180,width-20)),spaceBelow=top+height-r.bottom-10,spaceAbove=r.top-top-10,below=spaceBelow>=150||spaceBelow>=spaceAbove,maxHeight=Math.max(100,Math.min(250,below?spaceBelow:spaceAbove)),y=below?r.bottom+6:Math.max(top+6,r.top-maxHeight-6);panel.style.width=w+'px';panel.style.left=Math.min(Math.max(10,r.left),Math.max(10,width-w-10))+'px';panel.style.top=Math.max(top+6,y)+'px';panel.style.maxHeight=maxHeight+'px';}
 function render(q=''){
  const key=ascii(q).toLowerCase().trim();const rows=countries().filter(c=>!key||[c.ar,c.en,c.iso,c.dial].join(' ').toLowerCase().includes(key));
  const host=$('mfPhoneCountryResults');host.replaceChildren();
  rows.forEach(c=>{const b=document.createElement('button');b.type='button';b.className='mf-phone-country-choice';b.dataset.iso=c.iso;
   const flag=document.createElement('span');flag.textContent=c.flag;const title=document.createElement('span');title.textContent=c.ar;const dial=document.createElement('b');dial.textContent='+'+c.dial;b.append(flag,title,dial);host.append(b);});
  if(!rows.length){const empty=document.createElement('p');empty.textContent='لا توجد دولة مطابقة';host.append(empty);}
 }
 function close(){panel.hidden=true;badge.setAttribute('aria-expanded','false');}
 badge.addEventListener('click',e=>{e.preventDefault();if(label.classList.contains('mf-phone-country-off'))return;
  panel.hidden=!panel.hidden;badge.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden){placePanel();$('mfPhoneCountrySearch').value='';render();$('mfPhoneCountrySearch').focus({preventScroll:true});}});
 $('mfPhoneCountryClose').addEventListener('click',close);
 $('mfPhoneCountrySearch').addEventListener('input',e=>render(e.target.value));
 $('mfPhoneCountryResults').addEventListener('click',e=>{const b=e.target.closest('[data-iso]');if(!b)return;const before=national(input.value);country=ownCountry(b.dataset.iso);if(/^\s*(?:\+|00)/.test(input.value)&&!before.unrecognized){input.value=before.national;input.dispatchEvent(new Event('input',{bubbles:true}));}close();ui();input.focus({preventScroll:true});});
 document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!panel.contains(e.target)&&!badge.contains(e.target))close();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden)close();});
 document.addEventListener('scroll',()=>{if(!panel.hidden)placePanel();},true);
 window.addEventListener('resize',()=>{if(!panel.hidden)placePanel();});
 button.addEventListener('pointerdown',e=>e.preventDefault());
 button.addEventListener('click',async e=>{e.preventDefault();if(button.disabled)return;
  if(!supported()&&!nativeSupported()){note.hidden=false;note.textContent='جهات الاتصال الأصلية تتطلب تشغيل التطبيق بواجهة Android/Flutter تدعم الإذن. أدخل الرقم يدويًا في المتصفح الحالي.';window.showToast?.(note.textContent,'warning');return;}
  button.disabled=true;try{
   // A direct user gesture is required; do not await a custom dialog first.
   const raw=nativeSupported()?await window.MyfntNativeContacts.pickPhone():(supported()?(await navigator.contacts.select(['tel'],{multiple:false}))?.[0]?.tel?.[0]:null);if(!raw)return;
   let v=String(typeof raw==='object'?(raw.phone||raw.phoneNumber||raw.number||''):raw).trim().replace(/[\s()\-]/g,'');if(v.startsWith('00'))v='+'+v.slice(2);
   const parsed=national(v);if(!parsed.unrecognized)country=parsed.country;
   input.value=v;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));input.focus({preventScroll:true});
  }catch(err){if(err?.name!=='AbortError'){note.hidden=false;note.textContent='تعذر اختيار جهة الاتصال. راجع إذن المتصفح أو اكتب الرقم يدويًا.';window.showToast?.(note.textContent,'warning');}}
  finally{button.disabled=false;ui();}
 });
 input.addEventListener('input',()=>{const p=national(input.value);if(!p.unrecognized&&String(input.value).trim().startsWith('+'))country=p.country;ui();});
 function restore(raw=''){const d=digits(raw),match=matchCountry(d);if(match&&d.length===String(match.dial).length+Number(match.length))country=match;else if(!raw)country=ownCountry('YE');else{const p=national(raw);if(!p.unrecognized)country=p.country;}ui();}
 window.MyfntBookingPhone=Object.freeze({validate,normalize:raw=>validate(raw).number||'',restore,applySettings:ui});ui();
})();
