/* RC64: administrative announcements belong to the standard notification center. */
(()=>{'use strict';
 const entry=(()=>{try{const key='myfnt:entry-context:v1',old=sessionStorage.getItem(key);const q=new URLSearchParams(location.search);if(old&&!q.has('utm_source')&&(!document.referrer||new URL(document.referrer).origin===location.origin))return JSON.parse(old);const known=s=>({google:'google',bing:'bing',yahoo:'yahoo',duckduckgo:'duckduckgo',facebook:'facebook',fb:'facebook',instagram:'instagram',ig:'instagram',whatsapp:'whatsapp',telegram:'telegram',tiktok:'tiktok',youtube:'youtube',twitter:'x',x:'x',linkedin:'linkedin',snapchat:'snapchat'})[String(s||'').toLowerCase()]||null;
 const domains={google:['google.com','google.co.uk','google.com.sa','google.com.eg'],bing:['bing.com'],yahoo:['yahoo.com'],duckduckgo:['duckduckgo.com'],facebook:['facebook.com','fb.com'],instagram:['instagram.com'],whatsapp:['whatsapp.com','wa.me'],telegram:['t.me','telegram.org'],tiktok:['tiktok.com'],youtube:['youtube.com','youtu.be'],x:['x.com','twitter.com','t.co'],linkedin:['linkedin.com','lnkd.in'],snapchat:['snapchat.com']};
 let src='direct_unknown';const utm=q.get('utm_source');if(utm){const candidate=known(utm);src=typeof candidate==='string'?candidate:'other_campaign';}else if(document.referrer){const ref=new URL(document.referrer);if(ref.origin===location.origin)src='internal';else {src='other_external';for(const [label,hosts] of Object.entries(domains))if(hosts.some(h=>ref.hostname===h||ref.hostname.endsWith('.'+h))){src=label;break;}}}
 const medium=String(q.get('utm_medium')||'').toLowerCase();const value={entry_source:src,entry_medium:['organic','social','cpc','paid','email','referral','messaging'].includes(medium)?medium:null};sessionStorage.setItem(key,JSON.stringify(value));return value;}catch{return {entry_source:'direct_unknown',entry_medium:null};}})();
 const BASE='/api/v1';let started=false,busy=false,announcements=[];const seen=new Set();
 // RC96: several visibility/auth events may arrive together. Never flood the 5/min presence endpoint.
 let lastHeartbeatAt=0,heartbeatFlight=null,heartbeatCooldownUntil=0,heartbeatOwner='';
 // Coordinate best-effort throttling between Chrome tabs/PWA windows for this workspace.
 // The server remains authoritative; a missing localStorage never disables safety.
 const HEARTBEAT_INTERVAL=150000,HEARTBEAT_LEASE=12000;
 const presenceOwner=()=>{const s=scope();return s?.companyId&&s?.sessionId?JSON.stringify([s.companyId,s.sessionId]):'';};
 const heartbeatKey=()=>{const id=presenceOwner();return id?'myfnt:presence:last:246:'+id:null;};
 const leaseKey=()=>{const id=presenceOwner();return id?'myfnt:presence:lease:246:'+id:null;};
 const tabId=(typeof crypto!=='undefined'&&crypto.randomUUID)?crypto.randomUUID():String(Math.random());
 function sharedTime(key){try{return Number(localStorage.getItem(key)||0)||0;}catch{return 0;}}
 function markShared(key,time){try{if(key)localStorage.setItem(key,String(time));}catch{}}
 function acquireHeartbeatLease(now){
  const k=leaseKey();if(!k)return true;
  try{const raw=JSON.parse(localStorage.getItem(k)||'null');if(raw&&Number(raw.until)>now&&raw.owner!==tabId)return false;
   localStorage.setItem(k,JSON.stringify({owner:tabId,until:now+HEARTBEAT_LEASE}));
   return JSON.parse(localStorage.getItem(k)||'null')?.owner===tabId;
  }catch{return true;}
 }
 function releaseHeartbeatLease(k=leaseKey()){if(!k)return;try{if(JSON.parse(localStorage.getItem(k)||'null')?.owner===tabId)localStorage.removeItem(k);}catch{}}

 const scope=()=>window.OzanScope?.read?.();
 const sameScope=s=>{const n=scope();return !!s?.companyId&&s.companyId===n?.companyId&&s.userId===n?.userId&&s.sessionId===n?.sessionId;};
 let announcementOwner=null,refreshAfter=0,refreshOwner='';
 const backgroundHold=()=>{const c=window.MyfntConnectivity?.status?.(),a=window.MyfntAutoSync?.status?.();return !!a?.busy||(c?.retryAt>Date.now()&&!['ready','weak','writes-disabled'].includes(c.state))||(a?.retryAt&&Date.parse(a.retryAt)>Date.now());};
 const token=async()=>{try{return await window.MyfntServerSession?.token?.()||null}catch{return null}};
 const online=()=>navigator.onLine!==false&&!window.MyfntServerSession?.isOfflineVerified?.()&&!!scope()?.companyId;
 async function api(path,method='GET',data){if(!online())return null;const requested=scope();const t=await token();if(!t||!sameScope(requested))return null;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6500);
  try{const response=await fetch(BASE+path,{method,headers:{Authorization:'Bearer '+t,Accept:'application/json',...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,credentials:path==='/presence/heartbeat'?'same-origin':'omit',cache:'no-store',signal:controller.signal});if(response.status===429){const raw=response.headers.get('Retry-After')||'60';const seconds=/^\d+$/.test(raw)?Number(raw):Math.ceil((Date.parse(raw)-Date.now())/1000);return {ok:false,status:429,retryAfterSeconds:Number.isFinite(seconds)?Math.max(60,seconds):60};}
   return response.ok?response.json():null;}finally{clearTimeout(timer)}
 }
 function normalized(a){return {id:'admin:'+String(a.id),dedupeKey:'admin:'+String(a.id),type:'admin.announcement',title:String(a.title||'إعلان من إدارة مايفنت'),text:String(a.body||''),icon:'fa-bullhorn',tone:'primary',tag:'رسالة من الإدارة',priority:2,createdAt:Date.parse(a.created_at||'')||Date.now(),target:{kind:'admin.announcement',id:a.id},read_at:a.read_at||null,pinned:true,imageUrl:a.image_url||'',url:a.target_url||''};}
 function pruneExpired(){announcements=announcements.filter(a=>!window.MyfntNotificationReadPolicy?.isExpired?.(normalized(a)));}
 function items(){if(!sameScope(announcementOwner)){announcements=[];return [];}pruneExpired();return announcements.map(normalized);}
 async function markRead(id){if(!id)return null;const a=announcements.find(x=>String(x.id)===String(id));if(a?.read_at)return true;const result=await api('/announcements/'+encodeURIComponent(id)+'/receipt','POST',{action:'read'});if(result?.ok){if(a)a.read_at=new Date().toISOString();document.dispatchEvent(new Event('myfnt:announcements-updated'));}return !!result?.ok;}
 async function dismiss(ids){const unique=[...new Set((ids||[]).map(String))];let accepted=0;
  for(const id of unique){try{const result=await api('/announcements/'+encodeURIComponent(id)+'/receipt','POST',{action:'dismiss'});if(result?.ok){accepted++;announcements=announcements.filter(x=>String(x.id)!==id);}}catch(error){console.warn('[announcement dismiss]',error)}}
  if(accepted)document.dispatchEvent(new Event('myfnt:announcements-updated'));return {accepted,total:unique.length};
 }
 async function markAllRead(){const pending=announcements.filter(x=>!x.read_at);for(const a of pending)await markRead(a.id);}
 async function refresh(){const requested=scope(),owner=JSON.stringify([requested?.companyId,requested?.sessionId]);if(owner!==refreshOwner){refreshOwner=owner;refreshAfter=0;}if(busy||document.visibilityState!=='visible'||!online()||backgroundHold()||Date.now()<refreshAfter)return;busy=true;refreshAfter=Date.now()+15000;
  try{const res=await api('/announcements/inbox');if(!sameScope(requested))return;if(res?.status===429){refreshAfter=Date.now()+res.retryAfterSeconds*1000;return;}if(!Array.isArray(res?.items)){refreshAfter=Date.now()+30000;return;}announcementOwner={...requested};
   const previous=announcements.map(x=>String(x.id)+':'+String(x.read_at)).join('|');announcements=res.items;pruneExpired();
   // Adopt RC64 local deletion receipts into the durable server receipt when online.
   const oldDismissed=announcements.filter(x=>window.MyfntNotificationDismissals?.isDismissed?.({id:'admin:'+x.id})).map(x=>x.id);
   if(oldDismissed.length)await dismiss(oldDismissed);
   if(previous!==announcements.map(x=>String(x.id)+':'+String(x.read_at)).join('|'))document.dispatchEvent(new Event('myfnt:announcements-updated'));
   // Only an unseen popup opens the existing bell window. No floating parallel inbox.
   for(const a of announcements){if(!sameScope(requested))break;if(a.popup_seen_at||seen.has(a.id)||window.MyfntNotificationDismissals?.isDismissed?.({id:'admin:'+a.id}))continue;
    seen.add(a.id);await api('/announcements/'+a.id+'/receipt','POST',{action:'popup_seen'});
    if(!sameScope(requested))break;
    if(typeof window.openWindow==='function')window.openWindow('notificationsWindow');
    else document.getElementById('notificationBtn')?.click();
    break;
   }
  }catch(error){if(sameScope(requested))refreshAfter=Date.now()+30000;console.warn('[admin announcements]',error?.name||'network')}finally{busy=false}
 }
 async function heartbeat(){
  if(document.visibilityState!=='visible'||!online()||backgroundHold())return;
  const owner=presenceOwner();if(!owner)return;
  if(owner!==heartbeatOwner){heartbeatOwner=owner;lastHeartbeatAt=heartbeatCooldownUntil=0;}
  const now=Date.now(),key=heartbeatKey(),lease=leaseKey();
  if(heartbeatFlight||now<heartbeatCooldownUntil||now-lastHeartbeatAt<HEARTBEAT_INTERVAL||now-sharedTime(key)<HEARTBEAT_INTERVAL)return;
  if(!acquireHeartbeatLease(now))return;
  // Only a confirmed heartbeat advances the 150s success clock. The lease covers the in-flight request.
  heartbeatFlight=(async()=>{try{
   const result=await api('/presence/heartbeat','POST',{...entry,device_kind:/iPad|Tablet/i.test(navigator.userAgent)||(/Android/i.test(navigator.userAgent)&&!/Mobile/i.test(navigator.userAgent))?'tablet':/Mobi|Android|iPhone/i.test(navigator.userAgent)?'mobile':/Windows|Macintosh|Linux|CrOS/i.test(navigator.userAgent)?'desktop':'unknown'});
   if(presenceOwner()!==owner)return;
   if(result?.status===429){heartbeatCooldownUntil=Date.now()+result.retryAfterSeconds*1000;markShared(key,heartbeatCooldownUntil-HEARTBEAT_INTERVAL);}
   else if(result?.ok===true){lastHeartbeatAt=Date.now();markShared(key,lastHeartbeatAt);}
   else heartbeatCooldownUntil=Date.now()+30000;
  }catch(error){if(presenceOwner()===owner)heartbeatCooldownUntil=Date.now()+30000;console.warn('[presence heartbeat network]',error?.name||'network');}
  finally{releaseHeartbeatLease(lease);heartbeatFlight=null;}})();
  return heartbeatFlight;
 }
 function start(){if(started)return;started=true;setTimeout(()=>{heartbeat();refresh()},1500);setInterval(()=>heartbeat(),15000);setInterval(refresh,120000);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){heartbeat();refresh()}});document.addEventListener('myfnt:server-reverified',()=>{heartbeat();refresh()});}
 document.addEventListener('ozan:auth-changed',()=>{if(!sameScope(announcementOwner)){announcements=[];announcementOwner=null;seen.clear();}void refresh();});
 window.MyfntAdminAnnouncements=Object.freeze({items,markRead,markAllRead,refresh,dismiss,pruneExpired});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
