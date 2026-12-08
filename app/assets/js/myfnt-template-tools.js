/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: أدوات مساعدة لرسائل القوالب والأحداث.
 * الدوال الأساسية الموجودة: `smsStats`، `context`، `eventCodeFor`، `kindFor`، `rendered`.
 * نقطة التكامل: `MyfntTemplateTools`.
 * آلية العمل والأداء: توليد المعاينات ينبغي ألا يرسل رسائل فعلية.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.6 — unified template variables, preview and SMS segment estimator. */
'use strict';
(()=>{
 const q=(s,r=document)=>r.querySelector(s), qa=(s,r=document)=>Array.from(r.querySelectorAll(s));
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const isGsm=text=>/^[\x00-\x7F€£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà\n\r]*$/.test(String(text||''));
 function smsStats(text){text=String(text||'');const gsm=isGsm(text),units=text.length,single=gsm?160:70,multi=gsm?153:67,segments=units===0?0:(units<=single?1:Math.ceil(units/multi));return {units,segments,encoding:gsm?'GSM-7':'Unicode'};}
 function context(){return window.MyfntCommunicationPolicy?.sampleContext?.()||{booking:{bookingNo:'482913',name:'محمد أحمد',phone:'777123456',date:'2026-10-08',timeFrom:'09:00',timeTo:'21:00',hasTime:true,type:'مقيل وسمرة',eventType:'زفاف',amount:300000,paid:100000},payment:{receiptNo:'593821',amount:100000},message:'تذكير تجريبي'};}
 function eventCodeFor(textarea){if(textarea.closest('#communicationEventEditorWindow'))return String(q('#mfEventEditorCode')?.textContent||'custom.alert').trim();return 'custom.alert';}
 function kindFor(textarea){if(textarea.id==='mfEventClientTemplate'||textarea.name==='clientMessage')return 'client';if(textarea.id==='mfEventStaffTemplate'||textarea.name==='staffMessage')return 'staff';return 'inApp';}
 function rendered(textarea){return window.MyfntCommunicationPolicy?.formatTemplate?.(eventCodeFor(textarea),textarea.value,context(),kindFor(textarea))||textarea.value;}
 function insertAtCaret(textarea,token){const start=textarea.selectionStart??textarea.value.length,end=textarea.selectionEnd??start,before=textarea.value.slice(0,start),after=textarea.value.slice(end);textarea.value=before+token+after;const pos=start+token.length;textarea.focus();textarea.setSelectionRange(pos,pos);textarea.dispatchEvent(new Event('input',{bubbles:true}));}
 function paletteHtml(){const vars=window.MyfntCommunicationPolicy?.variables||[];const groups=[...new Set(vars.map(v=>v.group))];return groups.map(group=>`<section><strong>${esc(group)}</strong><div>${vars.filter(v=>v.group===group).map(v=>`<button type="button" data-mf-var="#${esc(v.hash)}" title="{${esc(v.key)}}"><span>${esc(v.label)}</span><small>#${esc(v.hash)}</small></button>`).join('')}</div></section>`).join('');}
 function update(box,textarea){const preview=q('[data-mf-template-preview]',box),count=q('[data-mf-sms-count]',box),text=rendered(textarea);if(preview)preview.textContent=text||'ستظهر المعاينة هنا أثناء الكتابة.';if(count){const st=smsStats(text);count.textContent=`${st.units} حرف · ${st.segments} SMS · ${st.encoding}`;}}
 function decorate(textarea){if(!textarea||textarea.dataset.mfTemplateTools==='1')return;textarea.dataset.mfTemplateTools='1';const box=document.createElement('div');box.className='mf-template-helper';box.innerHTML=`<div class="mf-template-helper__bar"><button type="button" class="secondary-btn mf-template-vars-btn"><i class="fa-solid fa-plus"></i> متغير</button><span data-mf-sms-count></span></div><div class="mf-template-palette" hidden>${paletteHtml()}</div><div class="mf-template-preview"><small>معاينة مباشرة</small><div data-mf-template-preview></div></div>`;textarea.insertAdjacentElement('afterend',box);q('.mf-template-vars-btn',box)?.addEventListener('click',()=>{const p=q('.mf-template-palette',box);p.hidden=!p.hidden;});box.addEventListener('click',e=>{const b=e.target.closest('[data-mf-var]');if(!b)return;insertAtCaret(textarea,b.dataset.mfVar);const p=q('.mf-template-palette',box);if(p)p.hidden=true;});textarea.addEventListener('input',()=>update(box,textarea));update(box,textarea);}
 const templateSelector='#mfEventInAppTemplate,#mfEventStaffTemplate,#mfEventClientTemplate,form[data-oz-alert] textarea[name="clientMessage"],form[data-oz-alert] textarea[name="staffMessage"]';
 function decorateAll(root=document){if(root.matches?.(templateSelector))decorate(root);qa(templateSelector,root).forEach(decorate);}
 let settingsTimer=0;
 function init(){decorateAll();window.MyfntDomLifecycle.subscribe('template-tools',roots=>{for(const root of roots)decorateAll(root);});document.addEventListener('myfnt:open-communication-settings',()=>{clearTimeout(settingsTimer);settingsTimer=setTimeout(()=>{settingsTimer=0;decorateAll();},0);});}
 document.readyState==='loading'?document.addEventListener('DOMContentLoaded',init,{once:true}):init();
 window.MyfntTemplateTools=Object.freeze({decorateAll,smsStats,insertAtCaret});
})();
