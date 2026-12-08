/** RC234 — one latest-only activity banner, rendered as text nodes. */
'use strict';
(()=>{
 const EVENT='myfnt:remote-activity',MAX_SEEN=120;let host=null,timer=0,scopeKey='',seen=new Set(),latest=0n,latencySamples=[];
 const scope=()=>window.OzanScope?.read?.()||{};
 const key=()=>String(scope().companyId||'')+':'+String(scope().sessionId||'');
 function place(node){if(!node)return;const dialog=document.getElementById?.('mfUnifiedDiag');const target=dialog?.open?dialog:document.body;if(target&&node.parentNode!==target)target.appendChild(node);}
 function relocate(){const toast=document.getElementById?.('toast');if(toast)place(toast);if(host)place(host);}
 function hide(){clearTimeout(timer);if(host){host.hidden=true;host.replaceChildren();}}
 function refresh(){const k=key();if(k===scopeKey)return;hide();scopeKey=k;latest=0n;seen=new Set();latencySamples=[];try{for(const id of JSON.parse(sessionStorage.getItem('myfnt.remote-bubble.seen.v1.'+encodeURIComponent(k))||'[]'))seen.add(String(id));}catch{}}
 function remember(id){seen.add(id);if(seen.size>MAX_SEEN)seen.delete(seen.values().next().value);try{sessionStorage.setItem('myfnt.remote-bubble.seen.v1.'+encodeURIComponent(scopeKey),JSON.stringify([...seen]));}catch{}}
 const short=v=>String(v||'').trim().split(/\s+/u).filter(Boolean).slice(0,2).join(' ');
 const tag=v=>v?'#'+v:'';
 const businessNumber=(...values)=>values.map(v=>String(v||'').trim()).find(v=>/^D[0-9]+-[0-9]+$/i.test(v))||'';
 function format(d){
  const actor=tag(String(d.actorSessionName||'جلسة غير معروفة').trim().slice(0,80)),customer=tag(short(d.customerName))||'عميل غير محدد',created=['create','insert'].includes(d.operation),cancelled=d.cancelled||['delete','archive','reverse'].includes(d.operation),booking=d.entityType==='bookings';
  const date=/^\d{4}-\d{2}-\d{2}$/.test(d.eventDate||'')?d.eventDate.split('-').map(Number).join('-'):'';
  const validAmount=Number.isSafeInteger(d.amountMinor)&&d.amountMinor>=0;const amount=validAmount?new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).formatToParts(d.amountMinor/100).map(x=>x.type==='group'?'.':x.type==='decimal'?'٫':x.value).join(''):'';
  let title='',sub='',icon='calendar-check',tone='blue';
  if(booking){icon=cancelled?'calendar-xmark':created?'calendar-plus':d.detailsChanged?'list-check':'calendar-check';tone=cancelled?'red':created?'green':d.detailsChanged?'violet':'blue';title=cancelled?`ألغى ${actor} حجز ${customer}`:created?`أضاف ${actor} حجزًا جديدًا ${date}`:d.detailsChanged?`أضاف ${actor} تفاصيل حجز ${customer}`:`عدّل ${actor} حجز ${customer}`;sub=[created?customer:date,created&&d.detailsChanged?'مع تفاصيل الحجز':''].filter(Boolean).join(' · ');}
  else{icon='wallet';tone=cancelled?'red':created?(d.direction==='out'?'amber':'green'):'blue';title=cancelled?`ألغى ${actor} حركة مالية ${customer}`:created&&amount?`${d.direction==='out'?'صُرف':'أُضيف'} ${amount} ${d.currency||''} ${d.direction==='out'?'إلى':'من'} ${customer||'عميل غير محدد'}`:created?`أضاف ${actor} حركة مالية ${customer}`:`عدّل ${actor} حركة مالية ${customer}`;sub=created?actor:'';}
  if(booking&&created&&!cancelled&&Number.isSafeInteger(d.initialPayment?.amountMinor)&&d.initialPayment.amountMinor>0&&d.initialPayment.currency){
   const paid=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).formatToParts(d.initialPayment.amountMinor/100).map(x=>x.type==='group'?'.':x.type==='decimal'?'٫':x.value).join('');
   sub=[customer,`دفعة أولى ${paid} ${d.initialPayment.currency}`,d.detailsChanged?'مع التفاصيل':''].filter(Boolean).join(' · ');icon='calendar-check';tone='green';
  }
  const number=businessNumber(window.MyfntRepositories?.bookings?.get?.(d.bookingId)?.bookingNo,d.bookingNo,d.bookingId);return {title:title.trim(),sub,number,icon,tone};
 }
 function show(d){refresh();const s=scope();if(!s.companyId||!s.sessionId||document.visibilityState!=='visible'||!d?.eventId||!['bookings','payments'].includes(d.entityType)||d.operation==='derived_financial'||(d.companyId&&d.companyId!==s.companyId)||(d.sessionId&&d.sessionId!==s.sessionId)||String(d.actorSessionId||'')===String(s.sessionId)||Array.isArray(d.recipientUserIds)&&!d.recipientUserIds.some(x=>String(x)===String(s.userId)))return;
  const id=d.entityType+':'+d.eventId;if(seen.has(id))return;const seq=/^\d+$/.test(String(d.eventId))?BigInt(d.eventId):null;if(seq!==null&&seq<latest)return;if(seq!==null)latest=seq;remember(id);
  // Local confirmations/errors take priority. The activity remains in its history.
  if(document.getElementById?.('toast')?.classList?.contains('is-show'))return;
  // Single floating node, moved into the native health dialog while it is open.
  if(!host){host=document.createElement('aside');host.id='mfRemoteActivityBubble';host.setAttribute('role','status');host.setAttribute('aria-live','polite');host.setAttribute('aria-atomic','true');place(host);}
  if(host.parentNode)place(host);
  clearTimeout(timer);const v=format(d);host.dataset.tone=v.tone;const badge=document.createElement('span');badge.className='mf-remote-bubble-icon';const i=document.createElement('i');i.className='fa-solid fa-'+v.icon;i.setAttribute('aria-hidden','true');badge.append(i);
  const body=document.createElement('span');body.className='mf-remote-bubble-label';const title=document.createElement('strong');title.textContent=v.title;body.append(title);if(v.sub){const sub=document.createElement('small');sub.textContent=v.sub;body.append(sub);}if(v.number){const ref=document.createElement('small');ref.className='mf-activity-reference';ref.dir='ltr';ref.textContent=v.number;body.append(ref);}
  const close=document.createElement('button');close.type='button';close.setAttribute('aria-label','إغلاق الإشعار');close.textContent='×';close.onclick=hide;host.replaceChildren(badge,body,close);host.hidden=false;timer=setTimeout(hide,4200);
  const t=d.timing;if(d.entityType==='bookings'&&['create','insert'].includes(d.operation)&&t&&Number.isFinite(t.offsetMs)&&Number.isFinite(t.uncertaintyMs)&&Number.isSafeInteger(t.journalAtMs)){const elapsed=Date.now()+t.offsetMs-t.journalAtMs,applied=t.appliedAtMs+t.offsetMs-t.journalAtMs;if(elapsed>=-t.uncertaintyMs-1000&&elapsed<86400000){latencySamples.push({source:t.source,journalToBannerMs:Math.max(0,Math.round(elapsed)),journalToAppliedMs:Math.max(0,Math.round(applied)),uncertaintyMs:Math.ceil(t.uncertaintyMs+1000),at:new Date().toISOString()});if(latencySamples.length>50)latencySamples.shift();}}
 
 }
 document.addEventListener('myfnt:local-toast-show',hide);document.addEventListener('myfnt:toast-layer',relocate);document.addEventListener(EVENT,e=>show(e.detail));document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')hide();});document.addEventListener('ozan:auth-changed',refresh);window.MyfntActivityBanner=Object.freeze({format,place,businessNumber,latency:()=>{refresh();return {measurement:'journal_recorded_to_banner_inserted_estimate_not_commit_or_paint',samples:latencySamples.slice()};}});
})();
