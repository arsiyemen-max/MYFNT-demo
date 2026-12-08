/* Real RC178 view hooks, inactive until the local transport and central release gates both pass. */
(function(root){'use strict';
 const scope=()=>root.OzanScope?.read?.()||null;
 const same=s=>{const n=scope();return !!s&&n?.companyId===s.companyId&&n.userId===s.userId&&n.sessionId===s.sessionId;};
 const ready=()=>root.MyfntLocal?.catalogSchema?.()?.transportReady===true;
 const allows=(f,c)=>ready()&&root.MyfntBookingDetailsFeatures?.allows?.(f,c)===true;
 let views=null,day=null,preview=null,invoice=null,dayRows=new Map(),epoch=0,viewScope=null;
 const win=id=>{try{return state.windowStack.includes(id)}catch{return false}};
 const activeUi=()=>{try{return String(state.activeBookingId||'')}catch{return ''}};
 const clear=()=>{epoch++;day=preview=invoice=null;viewScope=null;dayRows.clear();dirtyViews.clear();clearTimeout(refreshTimer);views?.hideAll();};
 const money=n=>{const x=BigInt(n),s=(x/100n).toLocaleString('en-US'),f=String(x%100n).padStart(2,'0');return s+(f==='00'?'':'.'+f);};
 function getViews(){if(views)return views;if(!ready()||!root.MyfntCatalogReadFactory||!root.MyfntCatalogViewsFactory||!root.MyfntBookingDetailsCore)return null;
  const reader=root.MyfntCatalogReadFactory({scope,ready,allows,open:()=>root.MyfntLocal.open()});
  views=root.MyfntCatalogViewsFactory({document,core:root.MyfntBookingDetailsCore,scope,allows,
   readDay:async(c,date)=>{const start=epoch,s=scope(),r=await reader.readDay(c,date);if(start===epoch&&same(s)&&day===date&&win('dayBookingsWindow'))dayRows=new Map(r.bookings.map(x=>[x.id,x]));return r;},
   readBooking:(...args)=>reader.readBooking(...args),currentDay:()=>same(viewScope)&&win('dayBookingsWindow')?day:null,
   currentBooking:()=>same(viewScope)&&win('previewWindow')&&preview?.ui===activeUi()?preview.id:null,
   currentInvoice:()=>same(viewScope)&&win('invoiceWindow')&&invoice?.ui===activeUi()?invoice.id:null,
   openBooking:async id=>{const s=scope(),r=dayRows.get(id),start=epoch;if(!r||r.company_id!==s?.companyId||!win('dayBookingsWindow')||!allows('day_preview',s.companyId))return;
    const ui=String(r.legacy_id||r.id),b=bookingById(ui)||bookingById(r.id);if(!b)return;
    try{const actual=await root.MyfntLocal.resolveDurableBookingId(b.id);if(start===epoch&&same(s)&&win('dayBookingsWindow')&&actual.id===id&&actual.company_id===s.companyId&&allows('day_preview',s.companyId))openPreview(b);}catch(e){console.warn('[catalog day link]',e?.message);}},formatMinor:money,restoreImage:h=>root.MyfntMedia?.restoreCatalogImage?.(h)});return views;
 }
 async function showDay(date){if(viewScope&&!same(viewScope))clear();dirtyViews.delete('day');views?.hide('day');dayRows.clear();day=null;const s=scope();if(!s?.companyId)return;viewScope={...s};day=date;if(!allows('day_preview',s.companyId))return;const v=getViews();if(!v)return;dayRows.clear();try{await v.mountDay(date)}catch(e){console.warn('[catalog day]',e?.message)}}
 async function showBooking(b,kind){if(viewScope&&!same(viewScope))clear();dirtyViews.delete(kind);const prior=kind==='preview'?preview:invoice,s=scope(),flag=kind==='preview'?'booking_preview':'invoice';const retain=kind==='preview'&&b&&prior?.ui===String(b.id)&&prior.companyId===s?.companyId&&allows(flag,s?.companyId);if(!retain)views?.hide(kind);if(kind==='preview')preview=null;else invoice=null;if(!b||!s?.companyId)return;viewScope={...s};const start=epoch,ui=String(b.id),slot={ui,id:null,companyId:s.companyId};if(kind==='preview')preview=slot;else invoice=slot;if(!allows(flag,s.companyId))return;const v=getViews();if(!v)return;
  try{const r=await root.MyfntLocal.resolveDurableBookingId(ui);if(start!==epoch||!same(s)||r.company_id!==s.companyId||activeUi()!==ui||!win(kind==='preview'?'previewWindow':'invoiceWindow')||(kind==='preview'?preview:invoice)!==slot||!allows(flag,s.companyId))return;slot.id=r.id;return await (kind==='preview'?v.mountPreview(r.id):v.mountInvoice(r.id));}catch(e){console.warn('[catalog view]',e?.message);}}
 root.MyfntCatalogRuntime=Object.freeze({showDay,showPreview:b=>showBooking(b,'preview'),showInvoice:b=>showBooking(b,'invoice'),clear});
 // Re-render only an already-open read-only view. Never reset the editor on ACK.
 const dirtyViews=new Set();let refreshTimer=0;
 const visible=id=>{try{return state.windowStack.at(-1)===id;}catch{return false;}};
 function refreshForeground(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{const s=scope();if(!ready()||!s?.companyId||!same(viewScope))return;
  if(dirtyViews.has('day')&&visible('dayBookingsWindow')){dirtyViews.delete('day');if(day)void showDay(day);}
  for(const [slot,kind,w] of [[preview,'preview','previewWindow'],[invoice,'invoice','invoiceWindow']]){
   if(!dirtyViews.has(kind)||!visible(w))continue;dirtyViews.delete(kind);
   if(slot?.ui===activeUi()){const b=bookingById(slot.ui);if(b)void showBooking(b,kind);}
  }
 },160);}
 function markViews(){if(!same(viewScope))return;if(day&&win('dayBookingsWindow'))dirtyViews.add('day');if(preview&&win('previewWindow'))dirtyViews.add('preview');if(invoice&&win('invoiceWindow'))dirtyViews.add('invoice');if(dirtyViews.size)refreshForeground();}
 document.addEventListener('myfnt:catalog-synced',markViews);document.addEventListener('myfnt:catalog-local-committed',markViews);
 document.addEventListener('myfnt:window-layer-changed',()=>{if(dirtyViews.size)refreshForeground();});
 // Policy may arrive after the booking/day was opened. Keep only same-session
 // view identities, invalidate old reads, and remount the visible view.
 document.addEventListener('myfnt:booking-details-policy-changed',()=>{if(!same(viewScope)){clear();return;}epoch++;dayRows.clear();views?.hideAll();if(preview)preview={...preview,id:null};if(invoice)invoice={...invoice,id:null};markViews();});
 document.addEventListener('myfnt:hydrated',e=>{if(['remote-pull','coalesced-remote'].includes(e.detail?.reason))markViews();});root.addEventListener('pagehide',clear);
})(window);
