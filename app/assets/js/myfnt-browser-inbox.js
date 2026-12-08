/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: صندوق رسائل المتصفح ومتابعة الأحداث.
 * الدوال الأساسية الموجودة: `sent`، `save`، `scan`، `schedule`، `init`.
 * نقطة التكامل: `MyfntBrowserInbox`.
 * آلية العمل والأداء: جدولة الفحص ينبغي ألا تكرر المؤقتات أو الأحداث.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* RC26: browser notification mirror for the local inbox. Permission is NEVER requested automatically.
 * Visible app only; reliable background notifications require backend push (Laravel/API). */
'use strict';
(()=>{
 const PREFIX='myfnt.browser-inbox.v1.';
 const scope=()=>{const s=window.OzanScope?.read?.();return String(s?.companyId||'local')+':'+String(s?.userId||'guest');};
 let ready=false,busy=false,task=0,initializedScope='',listenersBound=false;
 let known=new Set();
 const key=()=>PREFIX+encodeURIComponent(scope());
 // Store no notification text. Delivery IDs expire after 30 days to keep this cache bounded.
 const DELIVERY_RETENTION_MS=30*86400000;
 function sent(){try{const x=JSON.parse(localStorage.getItem(key())||'{}');if(!x||typeof x!=='object'||Array.isArray(x))return {};const cutoff=Date.now()-DELIVERY_RETENTION_MS;return Object.fromEntries(Object.entries(x).filter(([id,t])=>typeof id==='string'&&id.length<=256&&Number(t)>cutoff&&Number(t)<=Date.now()+60000));}catch{return {}}}
 function save(map){try{const kept=Object.entries(map).sort((a,b)=>b[1]-a[1]).slice(0,400);localStorage.setItem(key(),JSON.stringify(Object.fromEntries(kept)))}catch{}}
 async function dismiss(items){
  // Called only after the app confirms durable dismissal. Do not remove unrelated OS notifications.
  const owner=scope();const ids=new Set((Array.isArray(items)?items:[]).map(n=>String(n?.id||'')).filter(Boolean));
  if(!ids.size)return 0;
  const delivered=sent();for(const id of ids){delete delivered[id];known.add(id);}save(delivered);
  try{
   const reg=await navigator.serviceWorker?.getRegistration?.();
   if(typeof reg?.getNotifications!=='function')return 0;
   const notes=await reg.getNotifications(),workspace=owner;let closed=0;
   for(const n of notes){const data=n?.data||{};
    if(String(data.scope||'')===workspace&&ids.has(String(data.notificationId||''))){n.close();closed++;}
   }
   return closed;
  }catch(error){console.debug('[Myfnt browser inbox dismiss]',error);return 0;}
 }
 const allowed=()=>window.isSecureContext&&'Notification'in window&&Notification.permission==='granted'&&'serviceWorker'in navigator;
 async function scan(){
  if(busy||!ready||document.hidden||!allowed()||typeof notificationItems!=='function')return;
  busy=true;const owner=scope();
  try{
   // Only one summary OS notification per day; detailed balance follow-ups stay in the in-app inbox.
   const all=notificationItems().filter(n=>n&&n.id&&!n.resolved&&!notificationIsRead(n)&&n.type!=='balance.followup');
   const entries=all.filter(n=>!known.has(String(n.id)));
   for(const n of all)known.add(String(n.id));
   if(known.size>800)known=new Set([...known].slice(-600));
   if(!entries.length)return;
   const delivered=sent();const reg=await Promise.race([navigator.serviceWorker.ready,new Promise(resolve=>setTimeout(()=>resolve(null),1800))]);
   if(!reg?.showNotification||scope()!==owner||!ready)return;
   let count=0;
   for(const n of entries){if(count>=5||scope()!==owner||!ready)break;
    const id=String(n.id);if(delivered[id])continue;
    try{await reg.showNotification(String(n.title||'إشعار مايفنت').slice(0,100),{
     body:String(n.text||'لديك إشعار جديد في علبة مايفنت').slice(0,180),
     icon:'./assets/images/icon-192.png',badge:'./assets/images/icon-192.png',
     tag:'myfnt-inbox-'+id,renotify:false,data:{notificationId:id,scope:owner}
    });delivered[id]=Date.now();count++}catch(e){console.debug('[Myfnt browser inbox]',e);break}
   }
   if(count&&scope()===owner&&ready)save(delivered);
  }catch(e){console.debug('[Myfnt browser inbox scan]',e)}finally{busy=false}
 }
 function schedule(){clearTimeout(task);task=setTimeout(scan,350)}
 function init(){
  if(state._notificationReceiptsHydrating){setTimeout(init,250);return;}
  if(typeof notificationItems==='function'){
   const current=scope();
   // Seed the current scope once; on a scope change discard prior IDs to prevent cross-account leakage.
   if(initializedScope!==current){
    initializedScope=current;known.clear();
    try{known=new Set(notificationItems().map(n=>String(n.id)))}catch{}
    // Purge 30-day-old browser delivery markers only when starting this workspace.
    save(sent());
   }
   ready=true;
  }else{setTimeout(init,500);return}
  if(listenersBound)return;listenersBound=true;
  document.addEventListener('myfnt:notification-created',schedule);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
  document.addEventListener('ozan:scope-changed',()=>{ready=false;known.clear();initializedScope='';clearTimeout(task);setTimeout(init,200)});
  // No 30-second full inbox scan: scheduler calls schedule after a real reconciliation.
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(init,1200),{once:true});
 else setTimeout(init,1200);
 window.MyfntBrowserInbox=Object.freeze({scan,schedule,dismiss});
})();