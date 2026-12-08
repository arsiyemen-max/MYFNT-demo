/* MYFNT phone contract RC74: single frontend policy shared by login, registration, phone inputs. */
'use strict';
(()=>{
 const YE=new Set(['70','71','73','77','78']);
 const latin=value=>String(value??'').replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
 const rawDigits=value=>latin(value).replace(/\D/g,'');
 const digits=value=>{let n=rawDigits(value);if(n.startsWith('00'))n=n.slice(2);if(/^07\d{8}$/.test(n))n=n.slice(1);if(/^7\d{8}$/.test(n))return '967'+n;return n;};
 const display=value=>{const n=digits(value);return /^9677\d{8}$/.test(n)?n.slice(3):n;};
 function e164(raw,{dial='967',length=9}={}){
  const s=latin(raw).trim();if(!s||/[^+\d\s().-]/.test(s))return null;
  let n=s.replace(/[\s().-]/g,'');if(n.startsWith('00'))n='+'+n.slice(2);
  const prefix='+'+rawDigits(dial);
  if(n.startsWith(prefix))n=n.slice(prefix.length);else if(n.startsWith(rawDigits(dial))&&n.length>length)n=n.slice(rawDigits(dial).length);
  if(n.startsWith('0')&&n.length===length+1)n=n.slice(1);
  if(rawDigits(dial)==='967')return /^7\d{8}$/.test(n)&&YE.has(n.slice(0,2))?'+967'+n:null;
  if(!/^\d+$/.test(n)||n.length!==Number(length))return null;
  return /^\+[1-9]\d{7,14}$/.test(prefix+n)?prefix+n:null;
 }
 const valid=(n,options)=>e164(n,options)!==null;
 window.MyfntPhone=Object.freeze({latin,digits,normalize:digits,display,e164,valid,yemenPrefixes:Object.freeze([...YE])});
})();
