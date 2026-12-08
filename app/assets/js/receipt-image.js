/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: رسم صورة سند القبض والصرف والتأمين.
 * الدوال الأساسية الموجودة: `draw`، `show`، `open`، `openDraft`، `download`.
 * نقطة التكامل: `MyfntReceiptImage`.
 * آلية العمل والأداء: Canvas عالي الدقة قد يستهلك الذاكرة؛ احتسب ارتفاع النصوص لتجنب التداخل.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt RC54 — redesigned financial movement voucher image.
   All rendering is local; never sends customer data to an external service. */
'use strict';
window.MyfntReceiptImage=(()=>{
 const $=id=>document.getElementById(id);
 let shown=null,working=false,opening=false;
 const owner=()=>{const x=window.OzanScope?.read?.();return JSON.stringify([x?.companyId,x?.userId,x?.sessionId]);};
 const guard=k=>{if(k!==owner())throw Error('تغير الحساب؛ أعد فتح السند');};
 const money=v=>Number(v||0).toLocaleString('en-US',{maximumFractionDigits:0});
 const fmt=v=>String(v||'—');
 const planAllows=name=>{const p=window.MyfntPlans;if(!p?.current?.())return true;return p.allowed(name);};
 // RC93: السند يستعمل عملته عند الإنشاء، والحجز يستعمل عملته الأصلية؛ إعداد الشركة احتياطي فقط.
 const receiptCurrency=(booking,receipt)=>receipt?.currency||booking?.currency||window.MyfntRepositories?.settings?.get?.('preferences.currency')||window.state?.settings?.preferences?.currency||'YER';
 const receiptTitle=r=>r.tag==='تسوية تأمين'?'تسوية تأمين داخلية':r.tag==='رد تأمين'?'سند رد تأمين':r.tag==='تأمين'?'سند قبض تأمين':r.tag==='غرامة'?'سند قبض غرامة':r.direction==='out'?'سند صرف':'سند قبض';
 const companyData=()=>window.MyfntRepositories?.settings?.get?.('company')||window.state?.settings?.company||{};
 const splitTerms=text=>[...new Set(String(text||'').split(/\r?\n|[•●▪]+/).map(v=>v.replace(/^\s*[-–—*\d\.)\(]+\s*/,'').trim()).filter(Boolean))];
 const splitLines=(measure,text,max,fontSize,fontFamily,weight=700)=>{
  const lines=[];measure.font=`${weight} ${fontSize}px ${fontFamily}`;
  for(const paragraph of String(text??'').split(/\r?\n/)){
   let line='';
   for(const word of paragraph.split(/\s+/)){
    if(!word)continue;
    const merged=line?line+' '+word:word;
    if(measure.measureText(merged).width<=max){line=merged;continue;}
    if(line){lines.push(line);line='';}
    let fragment='';
    for(const ch of word){const candidate=fragment+ch;if(fragment&&measure.measureText(candidate).width>max){lines.push(fragment);fragment=ch;}else fragment=candidate;}
    line=fragment;
   }
   if(line)lines.push(line);
  }
  return lines.length?lines:['—'];
 };
 const detailRows=(receipt,booking,draft)=>{
  const customer=window.MyfntRepositories?.customers?.get?.(booking.customerId)||{};
  const pkg=window.MyfntRepositories?.packages?.get?.(booking.packageId)||{};
  const date=booking.date||booking.bookingDate||'';
  const dayName=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return '';const d=new Date(value+'T12:00:00');return Number.isNaN(d.getTime())?'':new Intl.DateTimeFormat('ar-YE-u-nu-latn',{weekday:'long'}).format(d);};
  const amount=Number(booking.amount||booking.total||0),paid=Number(booking.paid||0);
  const hijri=date&&typeof formatHijriDate==='function'?formatHijriDate(date):'';
  const operator=(()=>{try{const current=window.OzanScope?.read?.();return String(current?.deviceName||'').trim();}catch{return '';}})();
  const rows=[
   
   ['رقم الحجز',booking.bookingNo||booking.id],['اسم العميل',booking.name||customer.name],
   ['هاتف العميل',booking.phone||customer.phone],['عنوان المناسبة',booking.address], [booking.identityType==='passport'?'رقم الجواز':'رقم الهوية',booking.identityNumber],['الباقة',booking.packageName||pkg.name],
   ['تاريخ المناسبة',date?[dayName(date),date,hijri].filter(Boolean).join(' · '):''],
   ['إجمالي الحجز',amount>0?money(amount)+' '+currencyLabel(receiptCurrency(booking)):''],['المدفوع للحجز',paid>0?money(paid)+' '+currencyLabel(receiptCurrency(booking)):''],
   ['المتبقي للحجز',amount>0?money(Math.max(0,amount-paid))+' '+currencyLabel(receiptCurrency(booking)):''],
   ['تفاصيل الدفع',[receipt.tag,receipt.method==='cash'?'نقدًا':receipt.method==='voucher'?'سند':receipt.method,receipt.reference].filter(Boolean).join(' · ')],
   ['المعالجة المحاسبية',receipt.tag==='تسوية تأمين'?'تحويل داخلي من تأمين محتجز إلى إيراد، دون تحصيل نقدي جديد':receipt.tag==='تأمين'?'تأمين محتجز قابل للتسوية ولا يُحتسب دفعة على الحجز':receipt.tag==='غرامة'?'إيراد غرامة مستقل عن إجمالي الحجز':receipt.tag==='رد تأمين'?'رد مبلغ التأمين إلى العميل':''],
   
  ];
  return rows.filter(([label,value])=>value!==null&&value!==undefined&&String(value).trim()!==''&&String(value)!=='—');
 };
 async function draw(receipt,booking,draft=false,key=owner()){
  await Promise.race([Promise.allSettled([document.fonts?.ready,...[400,700,800].map(w=>document.fonts?.load(`${w} 20px AlmaraiLocal`,'العربية 123'))]),new Promise(r=>setTimeout(r,1800))]);
  const cn=$('receiptImageCanvas');if(!cn)return;
  const width=880,margin=32,inner=width-margin*2,gap=10,colGap=10,colWidth=(inner-colGap)/2;
  const c=cn.getContext('2d',{alpha:false});if(!c)throw Error('متصفحك لا يدعم معاينة الصور');
  const f='Almarai,AlmaraiLocal, Tahoma, Arial, sans-serif';
  const measure=document.createElement('canvas').getContext('2d');
  const rows=detailRows(receipt,booking,draft).filter(row=>row[0]!=='اسم العميل');
  const company=companyData();
  const companyName=String(company.name||'مايفنت').trim()||'مايفنت';
  const companyMeta=[company.description, [company.phone,company.phone2].filter(Boolean).join(' · '), company.addresses].map(v=>String(v||'').trim()).filter(Boolean);
  const terms=String(company.receiptNotes||'').split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const mainNote=String(receipt.note||'').trim();
  const customerName=String(booking.name||'').trim();
  const customerPhone=String(booking.phone||'').trim();
  const userName=myfntPrintOperator();
  const movementWhen=String(receipt.createdAt||receipt.date||'').trim();
  const amountWordsText=typeof amountWords==='function'?amountWords(receipt.amount,receiptCurrency(booking,receipt)):'';
  const paired=[];for(let i=0;i<rows.length;i+=2)paired.push([rows[i],rows[i+1]||null]);
  const pairRows=paired.map(([left,right])=>{
    const leftLines=splitLines(measure,left[1],colWidth-28,16,f,700);
    const rightLines=right?splitLines(measure,right[1],colWidth-28,16,f,700):[''];
    const leftHeight=34+leftLines.length*21;
    const rightHeight=right?34+rightLines.length*21:0;
    return {left,right,leftLines,rightLines,height:Math.max(59,leftHeight,rightHeight)};
  });
  const noteLines=mainNote?splitLines(measure,mainNote,inner-colWidth-64,14,f,700):['—'];
  const wordLines=amountWordsText?splitLines(measure,amountWordsText,colWidth-36,12,f,700):[];
  const amountNoteHeight=Math.max(125,110+wordLines.length*16,100+noteLines.length*18);
  const termsLines=terms.map(item=>splitLines(measure,item,inner-48,13,f,700));
  const footerNote='إصدار إلكتروني محلي من مايفنت';
  const footerLines=splitLines(measure,footerNote,inner-20,12,f,700).slice(0,2);
  let height=128 + amountNoteHeight + 14 + (customerName||customerPhone?48:0) + pairRows.reduce((n,row)=>n+row.height+8,0);
  if(terms.length)height += 54 + termsLines.reduce((n,lines)=>n+lines.length*18+8,0) + 8;
  height += 190 + footerLines.length*17;
  height = Math.max(470, height);
  const scale=Math.min(2,4096/width,4096/height,Math.sqrt(15000000/(width*height)));if(scale<.75)throw Error('السند طويل جدًا للصورة');
  cn.width=width*scale;cn.height=height*scale;c.setTransform(scale,0,0,scale,0,0);c.direction='rtl';
  c.fillStyle='#fff';c.fillRect(0,0,width,height);
  c.fillStyle='#C4014D';c.fillRect(0,0,width,10);
  const text=(value,x,y,size=18,color='#231821',weight=700,align='right')=>{c.textAlign=align;c.font=`${weight} ${size}px ${f}`;c.fillStyle=color;c.fillText(String(value),x,y);};
  const box=(x,y,w,h,fill='#fff',stroke='#ead7de',radius=18)=>{c.beginPath();if(c.roundRect)c.roundRect(x,y,w,h,radius);else c.rect(x,y,w,h);c.fillStyle=fill;c.fill();c.strokeStyle=stroke;c.lineWidth=1;c.stroke();};
  const drawLogo=async()=>{
    const logo=await window.MyfntMedia?.companyLogoPrintUrl?.(company).catch(()=> '')||'';
    if(logo){
      try{const img=new Image();img.src=logo;await img.decode();const max=68;const factor=Math.min(max/img.naturalWidth,max/img.naturalHeight);const w=img.naturalWidth*factor,h=img.naturalHeight*factor;box(width-margin-70,28,68,68,'#fff7fa','#f2cad7',20);c.drawImage(img,width-margin-70+(68-w)/2,28+(68-h)/2,w,h);return;}catch(error){if(!window.__myfntReceiptLogoWarned){window.__myfntReceiptLogoWarned=true;console.warn('[receipt-logo] تعذر عرض صورة الشعار؛ تم استخدام الرمز البديل دون حذف الصورة',error?.message||error);}}
    }
    box(width-margin-70,28,68,68,'#fff7fa','#f2cad7',20);text(companyName.slice(0,1),width-margin-36,73,28,'#C4014D',900);
  };
  await drawLogo();guard(key);
  const headerX=width-margin-88, headerMax=width-margin-88-(margin+292)-20;
  const headerNameLines=splitLines(measure,companyName,headerMax,19,f,900);
  const headerNameSize=headerNameLines.length>2?15:19;
  const visibleName=headerNameLines.length>2?splitLines(measure,companyName,headerMax,headerNameSize,f,900).slice(0,3):headerNameLines;
  visibleName.forEach((line,i)=>text(line,headerX,43+i*20,headerNameSize,'#C4014D',900));
  const compactMeta=companyMeta.join(' · ');
  const metaLines=compactMeta?splitLines(measure,compactMeta,headerMax,10,f,700):[];
  const metaY=45+visibleName.length*20;
  metaLines.slice(0,Math.max(0,Math.floor((111-metaY)/12))).forEach((line,i)=>text(line,headerX,metaY+i*12,10,'#6c5f66',700));
  box(margin,28,272,104,'#fff7fb','#cf6a97',22);
  text(receiptTitle(receipt),margin+248,57,27,'#8c1648',900);
  text('نوع المعاملة',margin+248,79,12,'#8a6678',700);
  text('◈ رقم السند: '+fmt(draft?'—':receipt.receiptNo||receipt.id),margin+248,98,12,'#8a6678',700);
  if(userName)text('◉ '+userName.slice(0,26),margin+248,116,11,'#8a6678',700);
  box(margin,128,inner,amountNoteHeight,'#fff5f9','#d889ab',22);
  const rightCardX=width-margin-colWidth;
  const leftCardX=margin+14;
  const innerCardY=142;
  const amountCardW=colWidth-14;
  const noteCardW=inner-amountCardW-28;
  box(rightCardX,innerCardY,amountCardW,amountNoteHeight-28,'#ffffff','#efc3d3',18);
  box(leftCardX,innerCardY,noteCardW,amountNoteHeight-28,'#ffffff','#efc3d3',18);
  text('✦ قيمة الحركة',rightCardX+amountCardW-16,167,14,'#8a6678',800);
  text(money(receipt.amount)+' '+currencyLabel(receiptCurrency(booking,receipt)),rightCardX+amountCardW-16,201,29,'#C4014D',900);
  wordLines.forEach((line,i)=>text(line,rightCardX+amountCardW-16,223+i*16,12,'#7a6670',700));
  text('✦ البيان',leftCardX+noteCardW-16,167,14,'#8a6678',800);
  noteLines.forEach((line,i)=>text(line,leftCardX+noteCardW-16,196+i*18,14,'#2b1d27',800));
  let y=128+amountNoteHeight+14;
  if(customerName||customerPhone){box(margin,y,inner,40,'#fff4f8','#cf7aa1',14);text('♙ العميل: '+[customerName,customerPhone].filter(Boolean).join(' · '),width-margin-14,y+26,16,'#8c1648',900);y+=48;}
  for(const row of pairRows){
    const leftX=margin,rightX=margin+colWidth+colGap;
    box(leftX,y,colWidth,row.height,row.left[0]==='تاريخ المناسبة'?'#fff0f6':'#fff','#dba2bb',16);
    text('◆ '+row.left[0],leftX+colWidth-14,y+21,11,'#8c6e7a',700);
    row.leftLines.forEach((line,idx)=>text(line,leftX+colWidth-14,y+42+idx*21,15,'#211820',800));
    if(row.right){
      box(rightX,y,colWidth,row.height,row.right[0]==='تاريخ المناسبة'?'#fff0f6':'#fff','#dba2bb',16);
      text('◆ '+row.right[0],rightX+colWidth-14,y+21,11,'#8c6e7a',700);
      row.rightLines.forEach((line,idx)=>text(line,rightX+colWidth-14,y+42+idx*21,15,'#211820',800));
    }
    y+=row.height+8;
  }
  if(terms.length){
    const termsHeight=46+termsLines.reduce((n,lines)=>n+lines.length*18+8,0); box(margin,y,inner,termsHeight,'#fff','#ecdde4',18);text('ملاحظات السند',width-margin-14,y+23,13,'#C4014D',800);let ty=y+46;terms.forEach((item,idx)=>{const lines=termsLines[idx];lines.forEach((line,lineIdx)=>text((lineIdx===0?'• ':'')+line,width-margin-18,ty,13,'#2a1d27',700));ty+=lines.length*18+8;});y+=termsHeight+10;
  }
  c.strokeStyle='#ead9df';c.beginPath();c.moveTo(margin,height-152);c.lineTo(width-margin,height-152);c.stroke();
  footerLines.forEach((line,idx)=>text(line,width/2,height-138+idx*16,12,'#7b6670',700,'center'));
  const printed=new Intl.DateTimeFormat('ar-YE-u-nu-latn',{dateStyle:'medium',timeStyle:'short'}).format(new Date());
  if(movementWhen)text('تاريخ الحركة: '+movementWhen,width-margin,height-28,11,'#8a6d79',700);const phones=[company.phone,company.phone2].filter(Boolean).join(' · ');text('التواصل / '+(phones||'—'),width-margin,height-80,12,'#6d5965',700);text('المستخدم / '+userName,width-margin,height-58,12,'#6d5965',700);if(!draft){const ref=String(receipt.receiptNo||receipt.id||'');const code=myfntBarcodeCanvas(c,myfntBarcode(ref,'R')?ref:receipt.id,'R',margin,height-112,350,42);if(code)text(code,margin+175,height-55,10,'#555',700,'center');}
  text('تاريخ إعداد الصورة: '+printed,margin,height-28,11,'#8a6d79',700,'left');
  if(draft){c.save();c.translate(width/2,height/2);c.rotate(-.25);c.globalAlpha=.08;text('غير معتمد',0,0,110,'#C4014D',900,'center');c.restore();}
  if(receipt.status==='voided'){c.save();c.translate(width/2,220);c.rotate(-.18);c.globalAlpha=.25;text('ملغى محاسبيًا',0,0,72,'#b91c1c',900,'center');c.restore();}
  guard(key);shown={owner:key,canvas:cn,number:draft?'draft':(receipt.receiptNo||receipt.id),receipt,booking};
 }
 async function show(r,b,draft,key=owner()){
  guard(key);
  if(working)return;working=true;shown=null;
  $('receiptImageDownload').disabled=true;$('receiptImageCanvas').hidden=true;
  $('receiptImageLoading').hidden=false;$('receiptImageDraftNotice').hidden=!draft;
  openWindow('receiptImageWindow');
  try{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await draw(r,b,draft,key);guard(key);$('receiptImageCanvas').hidden=false;$('receiptImageDownload').disabled=false;}
  catch(error){console.error('[receipt image]',error);showToast('تعذرت معاينة الصورة: '+error.message,'warning');}
  finally{$('receiptImageLoading').hidden=true;working=false;}
 }
 async function open(id){
  if(opening||working)return;opening=true;const key=owner();
  try{if(!id)throw Error('لم يُحفظ السند بعد');
   let r=window.MyfntRepositories?.payments?.get?.(id);
   if(window.MyfntDomainRuntime?.lazy&&window.MyfntQuery?.ensurePayment)r=await window.MyfntQuery.ensurePayment(id);guard(key);
   let b=window.MyfntRepositories?.bookings?.get?.(r?.bookingId);
   if(r&&!b&&window.MyfntQuery?.ensureBooking)b=await window.MyfntQuery.ensureBooking(r.bookingId);guard(key);
   if(!r||!b)throw Error('تعذر العثور على السند أو الحجز');return await show(r,b,false,key);
  }catch(e){showToast(e.message||'تعذر فتح السند','warning');}finally{opening=false;}
 }
 function openDraft(){
  const b=window.MyfntRepositories?.bookings?.get?.($('receiptBookingId')?.value);
  const amount=Number($('receiptAmount')?.value||0);
  if(!b)return window.MyfntFieldFeedback.report('receiptBookingSearch','اختر حجزًا أولًا');
  if(!Number.isSafeInteger(amount)||amount<=0)return window.MyfntFieldFeedback.report('receiptAmount','أدخل مبلغًا صحيحًا للمعاينة');
  const direction=$('receiptDirection')?.value||'in';
  const tag=String($('receiptTag')?.value||'').trim();
  if(direction==='out'&&['تأمين','غرامة'].includes(tag))return showToast('التأمين والغرامة يسجلان كقبض فقط','warning');
  if(direction==='in'&&!['تأمين','غرامة'].includes(tag)&&amount>remainingFor(b))return window.MyfntFieldFeedback.report('receiptAmount','المبلغ يتجاوز المتبقي؛ راجع المبلغ المتبقي');
  if(direction==='out'&&amount>Number(b.paid||0))return window.MyfntFieldFeedback.report('receiptAmount','المبلغ يتجاوز الحد المتاح');
  return show({amount,direction,date:$('receiptDate').value,method:$('receiptMethod').value,reference:$('receiptReference').value,tag:$('receiptTag').value,note:$('receiptNote').value},b,true);
 }
 async function download(){
  if(!shown||working)return;
  if(!planAllows('payment_receipt_download'))return showToast('تنزيل سند القبض غير متاح في خطتك الحالية','warning');
  const btn=$('receiptImageDownload');btn.disabled=true;btn.setAttribute('aria-busy','true');
  try{const snapshot=shown;guard(snapshot.owner);const blob=await new Promise((resolve,reject)=>snapshot.canvas.toBlob(b=>b?resolve(b):reject(Error('تعذر إنشاء الصورة')),'image/png'));guard(snapshot.owner);if(shown!==snapshot)throw Error('تغير السند أثناء التجهيز');await window.MyfntNative.saveImage(blob,window.MyfntNative.filename(shown.booking?.name||'عميل',shown.receipt?.movementNo||shown.receipt?.receiptNo||shown.number,shown.receipt?.direction==='out'?'سند_صرف':'سند_قبض','png'));showToast('تم تجهيز صورة السند');}
  catch(e){showToast(e.message||'فشل تجهيز الصورة','warning');}
  finally{btn.disabled=false;btn.removeAttribute('aria-busy');}
 }
 document.addEventListener('DOMContentLoaded',()=>{$('receiptImageDownload')?.addEventListener('click',download)});
 return Object.freeze({open,openDraft});
})();
