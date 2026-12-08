/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: التلميحات السياقية الموجهة للمستخدم.
 * الدوال الأساسية الموجودة: `context`، `blocked`، `getElement`، `showIfDue`، `init`.
 * نقطة التكامل: `MyfntActivityTips`.
 * آلية العمل والأداء: لا تكرر إظهار النصوص أو الربط عند كل تغيير بسيط.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt activity tips: presentation-only reminders, never financial events. */
'use strict';
(() => {
  const cadence = 30 * 60 * 1000;
  const duration = 7000;
  const common = [
    'راجع حجوزات اليوم والدفعات التي تحتاج متابعة.',
    'تأكد من المواعيد القادمة قبل تأكيد حجز جديد.',
    'راجع المبالغ المتبقية حتى لا تفوتك أي تسوية.',
    'حدّث بيانات العملاء وحالة الحجوزات بعد التواصل.',
    'راجع النسخة الاحتياطية وحالة المزامنة قبل نهاية اليوم.'
  ];
  const byActivity = Object.freeze({
    hall:['تأكد من عدد الضيوف النهائي لحجوزات الغد.','راجع جاهزية القاعة والمقاعد قبل المناسبة.','تواصل مع العميل لتأكيد أوقات التجهيز.','نسّق دخول مزودي الكوش والخدمات في الوقت المحدد.','راجع التأمين والرصيد المتبقي قبل انتهاء المناسبة.'],
    chalet:['راجع مواعيد استلام الشاليه وتسليمه.','تأكد من نظافة وتجهيز المكان للحجز القادم.','راجع مبلغ التأمين وحالته قبل التسليم.','أكد عدد الضيوف ومتطلبات المناسبة مع العميل.','راجع الحجوزات المتقاربة لتجنب تعارض الأوقات.'],
    male_singer:['أكد مكان الحفل ووقت الحضور مع المنسق.','راجع البروفات والمتطلبات الصوتية قبل المناسبة.','تأكد من توفر المواصلات للحجز القادم.','راجع العربون والرصيد المتبقي للحجوزات القريبة.','احفظ تفاصيل التواصل مع منظم المناسبة.'],
    female_singer:['أكد تفاصيل الحفل وموعد التجهيز مبكرًا.','راجعي الأجهزة الصوتية والترتيبات المطلوبة.','تواصلي مع المنسقة لتأكيد مكان المناسبة.','راجعي الحجوزات والمدفوعات القادمة.','تأكدي من عدم وجود تعارض بين المواعيد.'],
    photographer:['اشحن بطاريات الكاميرات وجهز بطاقات الذاكرة.','أكد وقت بدء التصوير والموقع مع العميل.','راجع المعدات المطلوبة حسب الباقة المتفق عليها.','احفظ نسخًا آمنة من الصور بعد كل جلسة.','راجع مواعيد التسليم والمدفوعات المتبقية.'],
    photo_studio:['راجع مواعيد الجلسات وجدول الاستديو.','جهز الخلفيات والإضاءة قبل وصول العميل.','تحقق من توفر مساحة آمنة لملفات التصوير.','أكد متطلبات الطباعة أو التسليم مع العميل.','راجع عربون الجلسات القادمة وأرصدة العملاء.'],
    decor_office:['راجع تصميم الكوشة المتفق عليه قبل التنفيذ.','أكد موعد دخول فريق التركيب إلى الموقع.','تأكد من قائمة المواد وتجهيزات النقل.','نسّق مع القاعة ومزودي الخدمات الآخرين.','راجع جدول فك الديكور والاستلام والتسوية.'],
    event_planning:['راجع قائمة المهام والفرق لكل مناسبة قادمة.','تأكد من تأكيدات المزودين وأوقات الوصول.','حدث العميل بتقدم الاستعدادات المهمة.','راجع التكاليف والسندات والرصيد المتبقي.','تحقق من عدم تداخل مواعيد فرق التنظيم.'],
    bakery:['راجع طلبات الغد ومواعيد التسليم.','أكد مقاسات الطلبات والنكهات مع العميل.','تحقق من توفر المكونات والتغليف قبل البدء.','رتب التحضير حسب أولوية مواعيد الاستلام.','راجع الطلبات التي لم يُستكمل دفعها.'],
    other:common
  });
  const PREF_PREFIX='myfnt:insight-preferences:v1:';
  const defaults=Object.freeze({activityTips:true,autoInsights:true,financeReports:true,maxAdvice:3,customTips:[]});
  const normalize=raw=>{
    const x=raw&&typeof raw==='object'?raw:{};
    const clean={activityTips:x.activityTips!==false,autoInsights:x.autoInsights!==false,financeReports:x.financeReports!==false,
      maxAdvice:Number.isInteger(Number(x.maxAdvice))?Math.max(1,Math.min(5,Number(x.maxAdvice))):3,
      customTips:[]};
    if(Array.isArray(x.customTips))clean.customTips=x.customTips.slice(0,5).map(t=>String(t||'').replace(/\s+/g,' ').trim().slice(0,140)).filter(Boolean);
    return clean;
  };
  const prefKey=c=>PREF_PREFIX+encodeURIComponent(c.id)+':'+encodeURIComponent(c.type);
  const preferences=()=>{
    const c=context();if(!c)return normalize(defaults);
    try{return normalize(JSON.parse(localStorage.getItem(prefKey(c))||'{}'));}catch{return normalize(defaults);}
  };
  const savePreferences=raw=>{
    const c=context();if(!c)throw Error('يجب تسجيل الدخول لحفظ إعدادات نشاطك');
    if(Array.isArray(raw?.customTips)&&(raw.customTips.length>5||raw.customTips.some(v=>String(v||'').length>140)))throw Error('يسمح بخمس عبارات كحد أقصى، وكل عبارة لا تتجاوز 140 حرفًا.');
    const next=normalize(raw);
    try{localStorage.setItem(prefKey(c),JSON.stringify(next));}
    catch{throw Error('تعذر حفظ التفضيلات محليًا؛ تحقق من مساحة التخزين وإعدادات الخصوصية.');}
    if(!next.activityTips){const bubble=q('#myfntActivityTip');if(bubble)bubble.hidden=true;clearTimeout(closeTimer);}
    document.dispatchEvent(new CustomEvent('myfnt:insights-preferences-changed',{detail:{companyId:c.id}}));
    return next;
  };
  const resetPreferences=()=>savePreferences(defaults);
  const keyPrefix='myfnt:activity-tip:v1:';
  const q=(s)=>document.querySelector(s);
  let timer=0,closeTimer=0,remaining=duration,shownAt=0,activeTip=null;
  const pauseReasons=new Set();
  const safeGet=(k)=>{try{return sessionStorage.getItem(k)}catch{return null}};
  const safeSet=(k,v)=>{try{sessionStorage.setItem(k,v)}catch{}};
  function context(){
    const session=window.OzanScope?.read?.();if(!session?.companyId)return null;
    const company=(window.OzanAuth?.data?.companies||[]).find(c=>String(c.id)===String(session.companyId));
    return {id:String(session.companyId),type:String(company?.type||'other')};
  }
  function blocked(){
    return window.MyfntUiState?.hasScheduled?.('release-notes')||window.MyfntUiState?.blockingSurfaceOpen?.()||document.hidden||document.body.classList.contains('has-window')||
      document.body.classList.contains('mf-quick-visible')||
      q('.mf-visitor-overlay:not([hidden])')||q('.mfcalc-open')||document.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]')||
      q('#myfntActivityTip:not([hidden])');
  }
  function getElement(){
    let el=q('#myfntActivityTip');if(el)return el;
    el=document.createElement('aside');el.id='myfntActivityTip';el.className='mf-activity-tip';
    el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.hidden=true;
    el.innerHTML='<i class="fa-solid fa-star" aria-hidden="true"></i><span class="mf-activity-tip__message"></span><button type="button" aria-label="إغلاق التلميح" class="mf-activity-tip__close"><i class="fa-solid fa-xmark"></i></button>';
    el.querySelector('button').addEventListener('click',()=>{el.hidden=true;activeTip=null;clearTimeout(closeTimer)});
    const pause=reason=>{
      if(activeTip!==el||el.hidden)return;
      if(!pauseReasons.size)remaining=Math.max(0,remaining-(Date.now()-shownAt));
      pauseReasons.add(reason);clearTimeout(closeTimer);
    };
    const resume=reason=>{
      pauseReasons.delete(reason);
      if(activeTip!==el||el.hidden||pauseReasons.size)return;
      shownAt=Date.now();clearTimeout(closeTimer);
      closeTimer=setTimeout(()=>{if(activeTip===el&&!pauseReasons.size){el.hidden=true;activeTip=null;remaining=duration;}},remaining);
    };
    el.addEventListener('pointerenter',()=>pause('hover'));
    el.addEventListener('pointerleave',()=>resume('hover'));
    el.addEventListener('focusin',()=>pause('focus'));
    el.addEventListener('focusout',()=>setTimeout(()=>{if(!el.contains(document.activeElement))resume('focus');},0));
    el.querySelector('button').addEventListener('click',()=>{clearTimeout(closeTimer);pauseReasons.clear();remaining=duration;});
    document.body.append(el);return el;
  }
  function showIfDue(){
    const current=context();if(!current||blocked())return;
    const opts=preferences();if(!opts.activityTips)return;
    const key=keyPrefix+current.id;let data={last:0,index:0};
    try{data=Object.assign(data,JSON.parse(safeGet(key)||'{}'));}catch{}
    if(Date.now()-Number(data.last||0)<cadence)return;
    const items=opts.customTips.length?opts.customTips:(byActivity[current.type]||common);
    const index=Number.isSafeInteger(data.index)?(data.index%items.length+items.length)%items.length:0;
    const el=getElement();el.querySelector('.mf-activity-tip__message').textContent=items[index];el.hidden=false;activeTip=el;remaining=duration;shownAt=Date.now();pauseReasons.clear();if(document.hidden)pauseReasons.add('visibility');
    safeSet(key,JSON.stringify({last:Date.now(),index:(index+1)%items.length}));
    clearTimeout(closeTimer);if(!pauseReasons.size)closeTimer=setTimeout(()=>{if(activeTip===el&&!pauseReasons.size){el.hidden=true;activeTip=null;remaining=duration;}},remaining);
  }
  function init(){
    document.addEventListener('focusin',e=>{if(e.target?.matches?.('input,textarea,select,[contenteditable="true"]')){const el=q('#myfntActivityTip');if(el&&!el.hidden){clearTimeout(closeTimer);el.hidden=true;activeTip=null;remaining=duration;pauseReasons.clear();}}},true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden){if(activeTip&&!activeTip.hidden){if(!pauseReasons.size)remaining=Math.max(0,remaining-(Date.now()-shownAt));pauseReasons.add('visibility');clearTimeout(closeTimer);}}else{if(activeTip&&!activeTip.hidden){pauseReasons.delete('visibility');if(!pauseReasons.size){shownAt=Date.now();clearTimeout(closeTimer);closeTimer=setTimeout(()=>{if(activeTip&&!pauseReasons.size){activeTip.hidden=true;activeTip=null;remaining=duration;}},remaining);}}showIfDue();}});
    setTimeout(showIfDue,3000);
    timer=setInterval(showIfDue,30000);
    document.addEventListener('ozan:auth-changed',()=>setTimeout(showIfDue,1400));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.MyfntActivityTips=Object.freeze({showIfDue,templates:byActivity,preferences,savePreferences,resetPreferences,defaults});
})();
