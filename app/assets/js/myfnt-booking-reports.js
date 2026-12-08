/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تلخيص بيانات الحجوزات وإخراج التقارير.
 * الدوال الأساسية الموجودة: `summarize`.
 * نقطة التكامل: `MyfntBookingReports`.
 * آلية العمل والأداء: تأكد من أن نطاق القراءة يشمل الفترة المطلوبة وليس المعروض فقط.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — local read-only booking analysis (NOT period cash receipts). */
'use strict';
(()=>{
 const minor=value=>{const n=Number(value);if(!Number.isFinite(n)||n<0)return null;const v=Math.round(n*100);return Number.isSafeInteger(v)?v:null;};
 function summarize(items,{from='',to='',groupBy='package'}={}){
  if(!['package','customer'].includes(groupBy))throw Error('مجموعة التحليل غير صالحة');
  const byCurrency=new Map(),groups=new Map();let ignored=0,count=0;
  const bucket=()=>({count:0,confirmed:0,pending:0,byCurrency:new Map()});
  const add=(b,c,total,paid)=>{b.count++;const value=b.byCurrency.get(c)||{total:0,paid:0,remaining:0};value.total+=total;value.paid+=paid;value.remaining+=Math.max(0,total-paid);if(![value.total,value.paid,value.remaining].every(Number.isSafeInteger))throw Error('مبلغ التقرير خارج النطاق الآمن');b.byCurrency.set(c,value);};
  for(const r of items||[]){if(!r||['cancelled','archived'].includes(r.status)||r.date<from||r.date>to)continue;
   const c=String(r.currency||'');const total=minor(r.amount),paid=minor(r.paid);
   if(!/^[A-Z]{3}$/.test(c)||!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date||''))||total===null||paid===null){ignored++;continue;}
   const key=groupBy==='package'?'package:'+(r.packageId||r.type||'unknown'):'customer:'+(r.customerId||String(r.phone||'').replace(/\D/g,'')||r.id||'unknown');
   const label=groupBy==='package'?String(r.type||'باقة غير محددة'):String(r.name||'عميل غير مسمى');
   if(!groups.has(key))groups.set(key,{key,label,...bucket()});
   const group=groups.get(key);if(groupBy==='customer'&&group.label==='عميل غير مسمى'&&r.name)group.label=String(r.name);
   const status=r.status==='pending'?'pending':'confirmed';group[status]++;add(group,c,total,paid);
   const sum=byCurrency.get(c)||{count:0,total:0,paid:0,remaining:0};sum.count++;sum.total+=total;sum.paid+=paid;sum.remaining+=Math.max(0,total-paid);
   if(![sum.total,sum.paid,sum.remaining].every(Number.isSafeInteger))throw Error('تجاوز مبلغ التقرير الدقة الآمنة');byCurrency.set(c,sum);count++;
  }
  return {count,ignored,byCurrency,groups:[...groups.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'ar'))};
 }
 window.MyfntBookingReports=Object.freeze({summarize});
})();
