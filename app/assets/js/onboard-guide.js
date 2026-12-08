/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: الدليل التفاعلي وتظليل العنصر المشروح.
 * الدوال الأساسية الموجودة: `ensure`، `clear`، `pick`، `layout`، `schedule`.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: إطار تركيز واحد؛ راقب التموضع مع التمرير ولوحة المفاتيح.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt RC52: single-outline spotlight; 2.15.45 baseline: measured, viewport-aware spotlight driven by real coach steps. */
'use strict';
(()=>{
 const tour=document.getElementById('ozTourHint');if(!tour)return;
 let current=null,ring=null,raf=0,step=null;
 function ensure(){if(ring?.isConnected)return ring;ring=document.createElement('div');ring.id='ozTourFocusRing';ring.className='oz-tour-focus-ring';ring.hidden=true;document.body.append(ring);return ring;}
 function clear(){current=null;ensure().hidden=true;document.body.classList.remove('oz-tour-active');tour.style.removeProperty('top');tour.style.removeProperty('bottom');tour.style.removeProperty('left');tour.style.removeProperty('right');tour.style.removeProperty('transform');}
 function pick(){if(!step?.selector)return null;for(const query of [step.selector,...(step.alt||'').split(',').filter(Boolean)]){try{const match=document.querySelector(query);if(match&&match.getClientRects().length)return match;}catch{}}return null;}
 function layout(){
  raf=0;if(tour.hidden||!step){clear();return;}
  const chosen=pick();if(!chosen){clear();return;}
  if(current!==chosen){current=chosen;}
  document.body.classList.add('oz-tour-active');
  const rect=chosen.getBoundingClientRect(),r=ensure(),pad=5;
  const viewport=window.visualViewport,edgeLeft=viewport?.offsetLeft||0,edgeTop=viewport?.offsetTop||0,edgeRight=edgeLeft+(viewport?.width||innerWidth),edgeBottom=edgeTop+(viewport?.height||innerHeight);
  const x=Math.max(edgeLeft+4,rect.left-pad),y=Math.max(edgeTop+4,rect.top-pad);
  r.hidden=rect.right<=edgeLeft||rect.left>=edgeRight||rect.bottom<=edgeTop||rect.top>=edgeBottom;r.style.borderRadius=getComputedStyle(chosen).borderRadius||'12px';r.style.left=x+'px';r.style.top=y+'px';r.style.width=Math.max(0,Math.min(edgeRight-x-4,rect.right+pad-x))+'px';r.style.height=Math.max(0,Math.min(edgeBottom-y-4,rect.bottom+pad-y))+'px';
  const visible=window.visualViewport,viewTop=visible?.offsetTop||0,viewHeight=visible?.height||innerHeight,viewBottom=Math.min(innerHeight,viewTop+viewHeight),minTop=viewTop+8;
  const height=tour.offsetHeight||115,width=Math.min(tour.offsetWidth||400,innerWidth-16);
  const freeBottom=viewBottom-rect.bottom-14,freeTop=rect.top-minTop-14;
  let top=freeBottom>=height?rect.bottom+12:freeTop>=height?rect.top-height-12:freeBottom>=freeTop?rect.bottom+12:rect.top-height-12;
  top=Math.max(minTop,Math.min(viewBottom-height-8,top));
  const center=Math.max(width/2+8,Math.min(innerWidth-width/2-8,rect.left+rect.width/2));
  tour.style.bottom='auto';tour.style.top=top+'px';tour.style.left=center+'px';tour.style.right='auto';tour.style.transform='translateX(-50%)';
 }
 function schedule(){if(!raf)raf=requestAnimationFrame(layout);}
 document.addEventListener('myfnt:coach-step',e=>{step=e.detail?.open?e.detail.step:null;if(!step){clear();return;}schedule();});
 new MutationObserver(()=>{if(tour.hidden)clear();else schedule();}).observe(tour,{attributes:true,attributeFilter:['hidden']});
 window.addEventListener('resize',schedule,{passive:true});
 window.visualViewport?.addEventListener('resize',schedule,{passive:true});
 window.visualViewport?.addEventListener('scroll',schedule,{passive:true});
 document.addEventListener('scroll',schedule,{capture:true,passive:true});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();else schedule();});
})();
