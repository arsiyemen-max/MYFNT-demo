"use strict";
(()=>{
 const scope=new URL('./',location.href);
 const local=value=>{try{const u=new URL(value,location.href);return u.origin===scope.origin&&u.pathname.startsWith(scope.pathname)&&!/(?:^|\/)api(?:\/|$)|\.php$/i.test(u.pathname);}catch{return false;}};
 const fetchOriginal=window.fetch.bind(window);
 window.fetch=(input,init={})=>{const u=input instanceof Request?input.url:input;const m=String(init.method||(input instanceof Request?input.method:'GET')).toUpperCase();return local(u)&&['GET','HEAD'].includes(m)?fetchOriginal(input,{...init,credentials:'omit',redirect:'error'}):Promise.reject(new TypeError('Local preview: remote request blocked'));};
 const xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...args){if(!local(u)||!['GET','HEAD'].includes(String(m).toUpperCase()))throw new Error('Local preview: request blocked');return xo.call(this,m,u,...args);};
 for(const n of ['WebSocket','EventSource'])window[n]=class{constructor(){throw Error('Local preview: network disabled')}};
 if(navigator.sendBeacon)navigator.sendBeacon=()=>false;
 const op=window.open.bind(window);window.open=(u,...args)=>local(u)||String(u).startsWith('blob:')?op(u,...args):null;
 document.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(a&&!local(a.href)&&!a.href.startsWith('blob:')&&!a.href.startsWith('data:')){e.preventDefault();e.stopImmediatePropagation();}},true);
 document.addEventListener('submit',e=>e.preventDefault(),true);
 window.MYFNT_PREVIEW=Object.freeze({mode:'visitor-local',version:'2.17.246',production:false});
})();
