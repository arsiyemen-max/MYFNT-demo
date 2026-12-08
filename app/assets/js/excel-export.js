/*
 * مايفنت RC95 — تصدير Excel محلي (JSZip) دون خادم أو CDN.
 * الورقة الأولى تبقي رأس الأعمدة في الصف 1 لتظل قابلة للاستيراد في مايفنت.
 * الورقة الثانية تعرض ملخصًا حسب العملة دون خلط إجماليات العملات المختلفة.
 * نكتب الهواتف والمعرفات كنصوص حتى لا تفقد الصفر الأول أو تفسّر كصيغ Excel.
 */
(function(root){'use strict';
 const XML='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 const escapeXml=v=>String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,'').replace(/[<>&"']/g,ch=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[ch]));
 const col=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
 const numeric=new Set(['amount','paid','remaining','temporaryHours','count','total','confirmed','pending','cancelled']);
 const safeNum=value=>{if(value===null||value===undefined||value==='')return null;const n=Number(value);return Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER?n:null;};
 const cell=(address,value,style=0,number=false)=>number&&safeNum(value)!==null
   ?`<c r="${address}" s="${style}"><v>${safeNum(value)}</v></c>`
   :`<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
 function sheetXml(rows,fields,progress,label='الحجوزات'){
  const last=col(fields.length-1),out=['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
   `<worksheet xmlns="${XML}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="24"/><cols>`,
   ...fields.map(([key],i)=>`<col min="${i+1}" max="${i+1}" width="${['notes','adjustments','address'].includes(key)?38:['name','type'].includes(key)?25:['id','packageId'].includes(key)?33:['phone','bookingNo'].includes(key)?20:17}" customWidth="1"/>`),'</cols><sheetData>'];
  out.push('<row r="1" ht="35" customHeight="1">'+fields.map(([,label],i)=>cell(col(i)+'1',label,1)).join('')+'</row>');
  for(let r=0;r<rows.length;r++){
   const row=rows[r]||{},index=r+2,alt=(r%2)!==0;
   out.push(`<row r="${index}" ht="24" customHeight="1">`+fields.map(([key],i)=>{
     const value=key==='adjustments'?JSON.stringify(row.adjustments||[]):row[key];
     const isNumeric=numeric.has(key)&&safeNum(value)!==null;
     const style=key==='paymentState'?(String(value)==='مسدد'?8:String(value)==='متبقي'?9:alt?3:0):(isNumeric?(alt?4:2):(alt?3:0));
     return cell(col(i)+index,value,style,isNumeric);
    }).join('')+'</row>');
   if(r%250===0)progress?.(Math.min(28,Math.round((r+1)/Math.max(rows.length,1)*28)),`تجهيز ${label} ${r+1} / ${rows.length}`);
  }
  out.push('</sheetData>',`<autoFilter ref="A1:${last}${rows.length+1}"/>`,
  `<printOptions horizontalCentered="1"/><pageMargins left="0.24" right="0.24" top="0.4" bottom="0.4" header="0.15" footer="0.15"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1"/></worksheet>`);
  return out.join('');
 }
 function summaryXml(rows){
  const buckets=new Map();let total=0,confirmed=0,pending=0,cancelled=0;
  for(const item of rows){total++;const state=String(item.status||'');if(state==='cancelled'||state==='archived')cancelled++;else if(state==='pending')pending++;else confirmed++;
   const code=String(item.currency||'غير محددة');const b=buckets.get(code)||{currency:code,count:0,total:0,paid:0,remaining:0};
   b.count++;if(!['cancelled','archived'].includes(state)){b.total+=safeNum(item.amount)||0;b.paid+=safeNum(item.paid)||0;b.remaining+=Math.max(0,(safeNum(item.amount)||0)-(safeNum(item.paid)||0));}buckets.set(code,b);
  }
  const out=['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',`<worksheet xmlns="${XML}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><sheetFormatPr defaultRowHeight="25"/><cols><col min="1" max="1" width="23"/><col min="2" max="2" width="21"/><col min="3" max="6" width="24"/></cols><sheetData>`];
  const row=(n,values,styles)=>`<row r="${n}" ht="${n===1?46:29}" customHeight="1">${values.map((v,i)=>cell(col(i)+n,v,(Array.isArray(styles)?styles[i]:styles)||0,typeof v==='number')).join('')}</row>`;
  out.push(row(1,['مايفنت | ملخص الحجوزات'],6),row(2,['تاريخ التصدير',new Date().toISOString().slice(0,16).replace('T',' ')],7),
   row(3,['عدد الحجوزات',total,'المؤكدة',confirmed,'المؤقتة',pending],[7,10,7,10,7,10]),row(4,['الملغاة/المؤرشفة',cancelled,'طريقة احتساب المبالغ','غير الملغاة فقط'],[7,10,7,0]),
   row(6,['العملة','عدد الحجوزات','إجمالي الاتفاق','مدفوع الحجوزات','المتبقي','ملاحظة'],1));
  let n=7;
  for(const b of [...buckets.values()].sort((a,b)=>a.currency.localeCompare(b.currency)))out.push(row(n++,[b.currency,b.count,b.total,b.paid,b.remaining,'القيم بنفس عملة الصف'],[0,10,10,10,10,0]));
  out.push(row(n+1,['تنبيه: لا تُجمع مبالغ العملات المختلفة. بيانات المبالغ للحجوزات غير الملغاة.'],7));
  out.push(row(n+2,['الورقة الأولى قابلة للاستيراد في مايفنت: لا تغيّر رؤوس الأعمدة أو أرقام الهواتف أو المعرفات.'],7));
  out.push('</sheetData>',`<mergeCells count="3"><mergeCell ref="A1:F1"/><mergeCell ref="A${n+1}:F${n+1}"/><mergeCell ref="A${n+2}:F${n+2}"/></mergeCells>`,
   '<pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>');
  return out.join('');
 }
 function stylesXml(){return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${XML}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##;[Red](#,##0.##);–"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Arial"/><color rgb="FF31232D"/></font><font><b/><sz val="11"/><name val="Arial"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="16"/><name val="Arial"/><color rgb="FFFFFFFF"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB30754"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF0F6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F7EE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFEBCB"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFF0DAE4"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment vertical="center" horizontal="right"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"><alignment vertical="center" horizontal="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"><alignment horizontal="center"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;}
 async function exportWorkbook({rows,fields,filename,onProgress,kind='bookings',assertOwner}){
  const customers=kind==='customers',sheetName=customers?'العملاء':'الحجوزات';
  assertOwner?.();
  if(typeof root.JSZip!=='function')throw Error('مكتبة JSZip غير محمّلة');
  if(!Array.isArray(rows)||!Array.isArray(fields)||!fields.length)throw Error('بيانات Excel غير صالحة');
  if(rows.length>100000)throw Error('تجاوز حد 100 ألف سجل؛ استخدم تصديرًا حسب الفترة');
  const progress=(n,t)=>{try{onProgress?.(n,t);}catch{}};
  progress(1,'تجهيز البيانات والتنسيقات');const zip=new root.JSZip();
  const nsRel='http://schemas.openxmlformats.org/package/2006/relationships';
  zip.file('[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels',`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${nsRel}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${XML}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/><sheet name="ملخص وتحليلات" sheetId="2" r:id="rId2"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${nsRel}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/worksheets/sheet1.xml',sheetXml(rows,fields,progress,sheetName));
  zip.file('xl/worksheets/sheet2.xml',customers?sheetXml([{name:'عدد العملاء',count:rows.length}],[['name','المؤشر'],['count','القيمة']],null,'العملاء'):summaryXml(rows));zip.file('xl/styles.xml',stylesXml());
  progress(30,'ضغط مصنف Excel');const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:5}},x=>progress(30+Math.floor(x.percent*.65),'ضغط Excel: '+Math.floor(x.percent)+'٪'));
  if(!blob?.size)throw Error('تعذر تجهيز ملف Excel');
  assertOwner?.();
  const url=URL.createObjectURL(new Blob([blob],{type:MIME})),link=document.createElement('a');link.href=url;link.download=filename||'myfnt-bookings.xlsx';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);progress(100,'تم طلب تنزيل Excel');return blob;
 }
 root.OzanExcel=Object.freeze({exportWorkbook,sheetXml,summaryXml});
})(window);
