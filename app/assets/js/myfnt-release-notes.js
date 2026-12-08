/* RC111: إشعار «ما الجديد» مستقل عن نجاح Service Worker، ولا يلمس IndexedDB أو المزامنة. */
(()=>{'use strict';
 const current=()=>String(document.querySelector('meta[name="ozan-app-version"]')?.content||'');
 const seenKey=()=>`myfnt.release-notes.seen.v4.${current()}`;
 let opening=false;
 async function loadNotes(version){
  const key=`myfnt.release-notes.content.${version}`;
  const valid=d=>d?.version===version&&typeof d.build_label==='string'&&d.build_label.length>0&&Array.isArray(d.items)&&d.items.length>0&&d.items.every(x=>typeof x==='string'&&x.trim());
  try{const r=await fetch(new URL('./release-notes.json',document.baseURI),{cache:'no-store'});if(r.ok){const d=await r.json();if(valid(d)){try{localStorage.setItem(key,JSON.stringify(d));}catch(_){}return d;}}}catch(_){}
  try{const d=JSON.parse(localStorage.getItem(key));if(valid(d))return d;}catch(_){}
  return null;
 }
 async function show({force=false}={}){
  const version=current();if(!version||opening||document.getElementById('myfntReleaseNotes'))return false;
  if(!force){try{if(localStorage.getItem(seenKey())==='1')return false;}catch(_){}}
  if(!window.MyfntUiState?.isClear?.())return false;
  opening=true;
  try{
   const notes=await loadNotes(version);
   if(!notes||current()!==version||!window.MyfntUiState?.isClear?.()){if(force&&!notes)window.showToast?.("تعذر تحميل تحسينات هذا الإصدار، أعد المحاولة", "warning");return false;}
   const items=notes.items;
   if(document.getElementById('myfntReleaseNotes')||!document.body)return false;
   const overlay=document.createElement('div');overlay.id='myfntReleaseNotes';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','ما الجديد في مايفنت');
   overlay.style.cssText='position:fixed;inset:0;z-index:2147483002;background:#10121d9c;display:grid;place-items:center;padding:20px;direction:rtl';
   const panel=document.createElement('section');panel.className='mf-release-panel';panel.style.cssText='width:min(100%,430px);max-height:86vh;overflow:auto;border-radius:22px;padding:24px;box-shadow:0 24px 64px #0004;font:inherit';
   const title=document.createElement('h2');title.textContent='ما الجديد في مايفنت؟';title.style.cssText='margin:0 0 10px;font-size:21px';
   const ver=document.createElement('p');ver.textContent='الإصدار '+version;ver.style.cssText='margin:0 0 12px;font-weight:700';
   const list=document.createElement('ul');list.style.cssText='padding-inline-start:22px;line-height:1.9';
   items.forEach(item=>{const li=document.createElement('li');li.textContent=String(item);list.append(li);});
   const close=document.createElement('button');close.type='button';close.className='mf-release-close';close.textContent='بدء الاستخدام';close.style.cssText='width:100%;padding:12px;margin-top:14px;border:0;border-radius:12px;font:inherit;font-weight:700';
   close.addEventListener('click',()=>{try{localStorage.setItem(seenKey(),'1');}catch(_){}overlay.remove();window.MyfntUiState?.recordSurface?.('close','myfntReleaseNotes');});
   panel.append(title,ver,list,close);overlay.append(panel);document.body.append(overlay);window.MyfntUiState?.recordSurface?.('open','myfntReleaseNotes');close.focus();return true;
  }finally{opening=false;}
 }
 const KEY='release-notes';let initialized=false;
 const schedule=(force=false,delayMs=3000)=>window.MyfntUiState?.scheduleWhenClear?.({key:KEY,delayMs,callback:()=>{show({force}).catch(error=>console.warn('[release notes]',error?.message||error));}});
 document.addEventListener('click',event=>{if(!event.target.closest?.('#myfntWhatsNewBtn'))return;window.MyfntUiState?.cancelSchedule?.(KEY);if(typeof closeWindow==='function')closeWindow('menuWindow');schedule(true,0);});
 const init=()=>{if(initialized)return;initialized=true;try{if(localStorage.getItem(seenKey())==='1')return;}catch(_){}schedule();};
 if(window.MyfntStartupGate?.active?.())document.addEventListener('myfnt:startup-ready',init,{once:true});
 else if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
 window.MyfntReleaseNotes=Object.freeze({show,current});
})();

;(()=>{const bind=()=>{const btn=document.getElementById('myfntCheckUpdateBtn');if(!btn)return;btn.addEventListener('click',async()=>{if(btn.disabled)return;btn.disabled=true;btn.setAttribute('aria-busy','true');const label=btn.querySelector('span'),old=label.textContent;label.textContent='جارٍ البحث عن تحديث…';try{const engine=window.MyfntPwaUpdate;if(!engine?.check){window.showToast?.('فحص التحديث غير متاح في هذا المتصفح','warning');return;}if(typeof closeWindow==='function')closeWindow('menuWindow');const r=await engine.check({manual:true});if(r?.status==='ready'){await engine.requestActivation(true);return;}const messages={offline:'لا يوجد اتصال بالإنترنت',unavailable:'عامل الخدمة غير جاهز، أعد المحاولة',error:'تعذر فحص التحديث، أعد المحاولة',pending:'يوجد تحديث قيد التجهيز أو التفعيل الآمن',checked:'اكتمل الفحص، لم يرصد المتصفح تحديثًا جديدًا'};window.showToast?.(messages[r?.status]||'تعذر تأكيد نتيجة الفحص',r?.status==='checked'||r?.status==='pending'?'success':'warning');}catch(e){window.showToast?.('تعذر فحص التحديث','warning');}finally{btn.disabled=false;btn.removeAttribute('aria-busy');label.textContent=old;}});};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();})();
