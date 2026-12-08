/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: التحليل الذكي وملخصات الحجوزات والمالية.
 * الدوال الأساسية الموجودة: `groupedTotals`، `stat`، `amountLines`، `companyType`، `financeSection`.
 * نقطة التكامل: `openWindow`، `closeWindow`، `openPreview`.
 * آلية العمل والأداء: التحليل قد يستهلك موارد؛ شغله عند الحاجة أو في وقت خمول مناسب.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.15.45 — local, read-only booking and period-finance insights. No persistent finance side effects. */
'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const panel=$('myfntInsightsWindow'),content=$('myfntInsightsContent');
 if(!panel||!content)return;
 const moneyFormat=new Intl.NumberFormat('ar-YE-u-nu-latn',{maximumFractionDigits:2});
 const html=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const iso=date=>date.toISOString().slice(0,10);
 const addDays=(value,delta)=>{const dt=new Date(value+'T12:00:00Z');dt.setUTCDate(dt.getUTCDate()+delta);return iso(dt);};
 const currentDay=()=>{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Aden',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
 };
 const monthlyKeys=(start,end)=>{const result=[];let [y,m]=start.slice(0,7).split('-').map(Number),[fy,fm]=end.slice(0,7).split('-').map(Number);while(y<fy||y===fy&&m<=fm){result.push([y,m]);m++;if(m>12){m=1;y++;}}return result;};
 const nameByType=Object.freeze({hall:'القاعة',chalet:'الشاليه',male_singer:'الفنان',female_singer:'الفنانة',photographer:'التصوير',photo_studio:'الاستديو',decor_office:'التنسيق',event_planning:'تنظيم المناسبة',bakery:'الطلبات'});
 const nameActivity=()=>{
  const s=window.OzanScope?.read?.(),c=(window.OzanAuth?.data?.companies||[]).find(x=>String(x.id)===String(s?.companyId));
  return nameByType[c?.type]||'النشاط';
 };
 const nameDay=d=>new Intl.DateTimeFormat('ar-YE-u-nu-latn',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
 const insightOwner=()=>{const s=window.OzanScope?.read?.();return JSON.stringify([s?.companyId,s?.userId,s?.sessionId]);};
 const valid=b=>b&&!['cancelled','archived'].includes(b.status);
 const outstanding=b=>Math.max(0,Number(b.amount||0)-Number(b.paid||0));
 const num=v=>moneyFormat.format(Math.round((Number(v)||0)*100)/100);
 const money=(value,currency)=>`${num(value)} ${html((typeof CURRENCIES!=='undefined'&&CURRENCIES[currency])||currency||'')}`;
 let active='today',rows=[],source='محفوظ في الجهاز',complete=true,loadId=0,loading=false,openedCompany='',financial=null,financeNote='',periodRows=[],periodFinancial=null,periodComplete=false,periodError='',periodLoadId=0;
 let financeKey='',financeLoading=false,financeSeq=0;
 const insightChart=(heading,items)=>{const max=Math.max(1,...items.map(x=>Number(x.value)||0));return `<section class="mf-insight-chart"><div class="mf-insight-chart-head"><h3>${html(heading)}</h3><span>اضغط على العمود لعرض قيمته</span></div><div class="mf-insight-chart-list">${items.map((r,i)=>{const value=Math.max(0,Number(r.value)||0);return `<button type="button" class="mf-insight-chart-row" data-chart-value="${html(r.label+': '+num(value))}" aria-label="${html(r.label+': '+num(value))}"><span>${html(r.label)}</span><span class="mf-insight-chart-track"><i style="--width:${Math.round(value/max*100)}%;--delay:${i*50}ms"></i></span><strong>${num(value)}</strong></button>`;}).join('')}</div><output class="mf-insight-chart-selection" aria-live="polite">اختر عمودًا لعرض التفاصيل</output></section>`;};
 const reportExportButton=()=>'<button type="button" id="myfntInsightsExportXlsx" class="mf-insights-export"><i class="fa-solid fa-file-excel" aria-hidden="true"></i> تصدير تقرير Excel</button>';
 const preferences=()=>window.MyfntActivityTips?.preferences?.()||{activityTips:true,autoInsights:true,financeReports:true,maxAdvice:3,customTips:[]};
 function groupedTotals(items){const currencies=new Map();for(const b of items){const c=String(b.currency||'YER');if(!currencies.has(c))currencies.set(c,{total:0,paid:0,remaining:0});const t=currencies.get(c);t.total+=Number(b.amount||0);t.paid+=Number(b.paid||0);t.remaining+=outstanding(b);}return currencies;}
 function stat(label,value,icon){return `<div class="mf-insight-stat"><i class="fa-solid ${icon}" aria-hidden="true"></i><strong>${html(value)}</strong><small>${html(label)}</small></div>`;}
 function amountLines(items,property){const data=groupedTotals(items);return [...data].map(([cur,v])=>`<span>${money(v[property],cur)}</span>`).join(' · ')||'لا توجد مبالغ';}
 const adviceByType=Object.freeze({
  hall:{today:['راجع فريق التجهيز قبل حضور الضيوف.','راجع موقف التأمين والمستحقات عند نهاية المناسبة.'],tomorrow:['أكد عدد الضيوف وتجهيز المقاعد مع العميل.','نسّق دخول الكوشة والصوتيات والموردين.']},
  chalet:{today:['راجع حالة الشاليه عند الاستلام.','وثّق التأمين المحتجز دون اعتباره إيرادًا.'],tomorrow:['أكد موعد التسليم وعدد الزوار.','جهز النظافة ومتطلبات الاستقبال.']},
  male_singer:{today:['أكد أجهزة الصوت ووقت الوصول.'],tomorrow:['أكد موقع الحفل والبروفات والنقل.']},
  female_singer:{today:['راجعي ترتيب الصوت وتوقيت الحضور.'],tomorrow:['أكدي موقع الحفل وتجهيزات الصوت.']},
  photographer:{today:['افحص البطاريات والذاكرة وخطة اللقطات.'],tomorrow:['راجع الموقع والعدسات وخطة التصوير.']},
  photo_studio:{today:['افحص تجهيزات الاستديو وخلفية التصوير.'],tomorrow:['أكد الإضاءة وتجهيز طلب العميل.']},
  decor_office:{today:['تأكد من جاهزية النقل والتركيب.'],tomorrow:['أكد موعد دخول فريق الديكور للموقع.']},
  event_planning:{today:['راجع توزيع مهام الفرق للمناسبة.'],tomorrow:['أكد وصول الموردين وتوزيع المهام.']},
  bakery:{today:['راجع تغليف الطلب ووقت التسليم.'],tomorrow:['أكد المكونات وحجم الطلب وتوقيت التجهيز.']},
  other:{today:['راجع استعدادات هذه المناسبة.'],tomorrow:['تواصل مع العميل لتأكيد المتطلبات.']}
 });
 function companyType(){const c=window.OzanScope?.read?.()?.companyId;return String((window.OzanAuth?.data?.companies||[]).find(v=>String(v.id)===String(c))?.type||'other');}
 function financeSection(from,to,ledger=financial,noteText=financeNote){
  if(!preferences().financeReports)return '';
  if(!window.MyfntQuery?.paymentsPeriod||!window.MyfntPeriodFinance)return '<p class="mf-insight-alert">التقرير المالي غير متاح في هذا الإصدار؛ لا تُعرض أرقام تقديرية.</p>';
  if(!ledger)return '<p class="mf-insight-alert">'+html(financeLoading&&financeKey===JSON.stringify([insightOwner(),from,to])?'جارٍ قراءة الحركات المالية…':'تعذر قراءة السندات؛ '+(noteText||'أعد المحاولة'))+'</p>';
  if(!ledger.complete)return '<p class="mf-insight-error">وصل التقرير المالي إلى حد القراءة؛ الإجماليات غير مكتملة، لذلك أُخفيت. استخدم كشف الصندوق الكامل.</p>';
  const data=ledger.summary&&ledger.from===from&&ledger.to===to?ledger.summary:ledger.items?window.MyfntPeriodFinance.summarize(ledger.items,{from,to}):null;
  if(!data)return '<p class="mf-insight-alert">تغير نطاق التقرير؛ أعد القراءة.</p>';
  const note=data.ignored+Number(ledger.invalid||0),start='<h3>الحركات المالية المسجلة حسب تاريخ السند</h3>';
  if(!data.byCurrency.size)return start+'<p class="mf-insight-empty">لا توجد سندات فعالة ضمن الفترة المختارة.</p>'+(note?`<p class="mf-insight-alert">${note} حركة غير صالحة استُبعدت من الحساب.</p>`:'');
  return start+[...data.byCurrency.values()].map(v=>{
   const unit=v.currency,m=minor=>money(minor/100,unit),bars=v.weeks,max=Math.max(1,...bars.flatMap(r=>[r.in,r.out]));
   return `<div class="mf-insight-finance"><h4>${html(unit)} <small>(${v.transactions} حركة)</small></h4><div class="mf-insight-finance-grid"><span>مقبوض مسجل <b>${m(v.in)}</b></span><span>منصرف مسجل <b>${m(v.out)}</b></span><span>صافي حركة الفترة <b>${m(v.net)}</b></span><span>مقبوض للحجوزات <b>${m(v.bookingReceipts)}</b></span></div><details><summary>تفاصيل التأمين والغرامات</summary><div class="mf-insight-finance-detail"><span>تأمينات مقبوضة: ${m(v.securityHeld)}</span><span>تأمينات مردودة: ${m(v.securityRefunded)}</span><span>تأمينات حُولت إلى إيراد بلا قبض جديد: ${m(v.securityConverted)}</span><span>غرامات مقبوضة: ${m(v.fines)}</span></div></details>${to.slice(0,7)===from.slice(0,7)?`<div class="mf-insight-finance-bars" aria-label="توزيع الحركات على أسابيع الشهر">${bars.map((r,i)=>`<div><small>أ${i+1}</small><span class="mf-insight-finance-bar"><i style="width:${Math.round(100*r.in/max)}%" title="مقبوض"></i><em style="width:${Math.round(100*r.out/max)}%" title="مصروف"></em></span></div>`).join('')}</div>`:''}</div>`;
  }).join('')+(note?`<p class="mf-insight-alert">تنبيه: استُبعدت ${note} حركة مالية غير صالحة من التقرير.</p>`:'')+'<p class="mf-insight-alert">المقبوض والصرف يشملان طرق الدفع المسجلة كافة، وليس النقد الفعلي في درج الصندوق. صافي الحركة ليس الربح؛ والتأمين المحتجز ليس إيرادًا.</p>';
 }
 function bookingCard(b,day){
  const due=outstanding(b),temp=b.status==='pending',activity=nameActivity();
  const ideas=[];
  if(temp)ideas.push('تحقق من حالة تأكيد هذا الحجز وعربونه.');
  if(due>0)ideas.push('راجع الرصيد المتبقي مع العميل قبل إتمام المناسبة.');
  if(day==='tomorrow'){
   ideas.push('تواصل مع العميل لتأكيد الموعد والاستعدادات النهائية.');
   if(activity==='القاعة'||activity==='تنظيم المناسبة')ideas.push('راجع عدد الضيوف والفرق ومواعيد دخول مزودي الخدمات.');
   else if(activity==='الشاليه')ideas.push('تأكد من نظافة المكان وتوقيت الاستلام.');
   else if(activity==='التصوير'||activity==='الاستديو')ideas.push('راجع الأجهزة والبطاريات والموقع.');
   else if(activity==='الطلبات')ideas.push('راجع تجهيز الطلب وموعد التسليم.');
  }else{ideas.push('تحقق من وصول العميل وجاهزية '+activity+'.');ideas.push('راجع التأمين أو السندات إن كان ذلك مناسبًا لهذه المناسبة.');}
  const activityAdvice=(adviceByType[companyType()]||adviceByType.other)[day==='tomorrow'?'tomorrow':'today'];
  ideas.push(...activityAdvice);
  return `<article class="mf-insight-booking"><div class="mf-insight-booking__head"><strong>${html(b.name||'عميل')}</strong><span class="mf-insight-status ${temp?'is-pending':''}">${temp?'مؤقت':'مؤكد'}</span></div><div class="mf-insight-booking__meta"><span><i class="fa-solid fa-calendar-day"></i> ${html(nameDay(b.date))}</span><span><i class="fa-solid fa-layer-group"></i> ${html(b.type||'مناسبة')}</span>${b.hasTime&&b.timeFrom?`<span><i class="fa-solid fa-clock"></i> ${html(b.timeFrom)}</span>`:''}</div>${due>0?`<p class="mf-insight-due">رصيد متبقٍ: ${money(due,b.currency)}</p>`:''}<ul>${[...new Set(ideas.map(x=>x.trim()))].slice(0,preferences().maxAdvice||3).map(v=>`<li>${html(v)}</li>`).join('')}</ul><button type="button" class="mf-insight-preview" data-insight-booking="${html(String(b.id||''))}"><i class="fa-solid fa-eye"></i> معاينة الحجز</button></article>`;
 }
 function dayContent(dayOffset=0){const today=currentDay(),date=addDays(today,dayOffset),list=rows.filter(b=>b.date===date).sort((a,b)=>String(a.timeFrom||'').localeCompare(String(b.timeFrom||'')));
  return `<div class="mf-insight-overview">${stat('الحجوزات',list.length,'fa-calendar-check')}${stat('المؤقتة',list.filter(b=>b.status==='pending').length,'fa-hourglass-half')}${stat('رصيد يحتاج متابعة',list.filter(b=>outstanding(b)>0).length,'fa-wallet')}</div><p class="mf-insight-date">${html(nameDay(date))}</p>${list.length?`<div class="mf-insight-bookings">${list.slice(0,25).map(b=>bookingCard(b,dayOffset?'tomorrow':'today')).join('')}</div>`:'<p class="mf-insight-empty"><i class="fa-solid fa-circle-check"></i> لا توجد حجوزات مسجلة لهذا اليوم.</p>'}${list.length>25?`<p class="mf-insight-alert">يظهر أول 25 حجزًا فقط في هذه الشاشة.</p>`:''}`;
 }
 function weeklyContent(){const today=currentDay(),from=addDays(today,-7),to=addDays(today,-1),week=rows.filter(b=>b.date>=from&&b.date<=to),due=week.filter(b=>outstanding(b)>0);
  return `<p class="mf-insight-date">مناسبات الأيام السبعة المكتملة · من ${html(from)} إلى ${html(to)}</p><div class="mf-insight-overview">${stat('المناسبات',week.length,'fa-calendar-check')}${stat('أرصدة غير مسددة',due.length,'fa-triangle-exclamation')}${stat('حجوزات مؤقتة',week.filter(b=>b.status==='pending').length,'fa-clock')}</div><h3>المبالغ المتبقية لهذه الحجوزات</h3><p class="mf-insight-money">${amountLines(week,'remaining')}</p><h3>حجوزات تحتاج مراجعة</h3>${due.length?`<div class="mf-insight-bookings">${due.slice(0,15).map(b=>bookingCard(b,'today')).join('')}</div>`:'<p class="mf-insight-empty">لا توجد أرصدة متبقية ضمن الحجوزات المسجلة لهذا النطاق.</p>'}${financeSection(from,to)}`;
 }
 function monthContent(){const month=currentDay().slice(0,7),monthRows=rows.filter(b=>b.date.startsWith(month)),stats=groupedTotals(monthRows),counts=[0,0,0,0,0],packs=new Map();
  monthRows.forEach(b=>{const d=Number(b.date.slice(8)),i=Math.min(4,Math.floor((d-1)/7));counts[i]++;const p=String(b.type||'غير محددة');packs.set(p,(packs.get(p)||0)+1);});
  const popular=[...packs].sort((a,b)=>b[1]-a[1]).slice(0,4),max=Math.max(1,...counts);
  return `<p class="mf-insight-date">الحجوزات ذات المواعيد في ${html(month)} · الأرقام لا تمثل تقرير التدفق النقدي</p><div class="mf-insight-overview">${stat('الحجوزات',monthRows.length,'fa-calendar-days')}${stat('المؤكد',monthRows.filter(b=>b.status!=='pending').length,'fa-circle-check')}${stat('المؤقت',monthRows.filter(b=>b.status==='pending').length,'fa-hourglass-half')}${stat('بحاجة متابعة',monthRows.filter(b=>outstanding(b)>0).length,'fa-wallet')}${stat('أنواع المناسبات',packs.size,'fa-layer-group')}${stat('أيام بها حجوزات',new Set(monthRows.map(b=>b.date)).size,'fa-calendar-day')}</div><h3>مبالغ هذه الحجوزات بحسب العملة</h3>${stats.size?[...stats].map(([cur,s])=>`<div class="mf-insight-currency"><b>${html(cur)}</b><span>الإجمالي: ${money(s.total,cur)}</span><span>المدفوع حتى الآن: ${money(s.paid,cur)}</span><span>المتبقي: ${money(s.remaining,cur)}</span></div>`).join(''):'<p class="mf-insight-empty">لا توجد حجوزات لهذا الشهر.</p>'}<h3>توزيع المواعيد على أسابيع الشهر</h3><div class="mf-insight-bars">${counts.map((c,i)=>`<div><small>الأسبوع ${i+1}</small><span class="mf-insight-bar"><i style="width:${Math.round(c/max*100)}%"></i></span><strong>${c}</strong></div>`).join('')}</div><h3>أكثر أنواع المناسبات تسجيلًا</h3>${popular.length?`<div class="mf-insight-types">${popular.map(([k,v])=>`<span>${html(k)} · ${v}</span>`).join('')}</div>`:'<p class="mf-insight-empty">لا توجد بيانات.</p>'}${insightChart('التوزيع التفاعلي لحجوزات الشهر',counts.map((v,i)=>({label:'الأسبوع '+(i+1),value:v})))}${financeSection(month+'-01',currentDay())}`;
 }
 const periodFrom=$('myfntPeriodFrom'),periodTo=$('myfntPeriodTo'),periodGroup=$('myfntPeriodGroup'),periodUI=$('myfntInsightsPeriod');
 if(periodFrom&&!periodFrom.value)periodFrom.value=currentDay().slice(0,7)+'-01';
 if(periodTo&&!periodTo.value)periodTo.value=currentDay();
 function periodContent(){
  const from=String(periodFrom?.value||''),to=String(periodTo?.value||'');
  if(periodError)return '<p class="mf-insight-error">'+html(periodError)+'</p>';
  if(!periodComplete)return '<p class="mf-insight-alert">جاري تحليل الفترة…</p>';
  if(!window.MyfntBookingReports)return '<p class="mf-insight-error">محرك التقرير غير متاح.</p>';
  const report=window.MyfntBookingReports.summarize(periodRows,{from,to,groupBy:periodGroup?.value||'package'});
  const totals=[...report.byCurrency].map(([c,v])=>`<div class="mf-insight-currency"><b>${html(c)}</b><span>إجمالي قيمة الحجوزات: ${money(v.total/100,c)}</span><span>المدفوع المتراكم لهذه الحجوزات: ${money(v.paid/100,c)}</span><span>الرصيد المتبقي: ${money(v.remaining/100,c)}</span></div>`).join('')||'<p class="mf-insight-empty">لا توجد حجوزات ضمن الفترة.</p>';
  const blocks=report.groups.slice(0,25).map(g=>`<div class="mf-report-row"><h4>${html(g.label)} · ${g.count} حجز</h4><p>مؤكد: ${g.confirmed} · مؤقت: ${g.pending}</p><div class="mf-report-currencies">${[...g.byCurrency].map(([c,v])=>`<span><strong>${html(c)}</strong> · الإجمالي ${money(v.total/100,c)} · المدفوع ${money(v.paid/100,c)} · المتبقي ${money(v.remaining/100,c)}</span>`).join('')}</div></div>`).join('')||'<p class="mf-insight-empty">لا توجد بيانات للتصنيف المختار.</p>';
  return `${reportExportButton()}<p class="mf-insight-date">الحجوزات بتاريخ المناسبة من ${html(from)} إلى ${html(to)} · ${report.count} حجز</p>${report.ignored?`<p class="mf-insight-alert">تنبيه: استُبعد ${report.ignored} حجزًا لعدم صلاحية البيانات المالية.</p>`:''}<h3>إجماليات الحجوزات حسب العملة</h3>${totals}<h3>${periodGroup?.value==='customer'?'العملاء':'الباقات'} بحسب عدد الحجوزات</h3>${insightChart('الأكثر حجزًا حسب '+(periodGroup?.value==='customer'?'العميل':'الباقة'),report.groups.slice(0,12).map(g=>({label:g.label,value:g.count})))}${blocks}${report.groups.length>25?'<p class="mf-insight-alert">تظهر أول 25 نتيجة؛ إجماليات العملات تشمل جميع النتائج المقروءة.</p>':''}<p class="mf-insight-alert">«المدفوع» يشمل ما سدّده العملاء حتى لحظة القراءة، وليس المقبوض خلال الفترة. حركة النقد أدناه تعتمد تاريخ السند.</p>${financeSection(from,to,periodFinancial,periodError)}`;
 }
 async function loadPeriod(){
  const request=++periodLoadId,company=insightOwner(),from=String(periodFrom?.value||''),to=String(periodTo?.value||'');
  periodError='';periodComplete=false;periodRows=[];periodFinancial=null;content.innerHTML='<p class="mf-insight-empty">جارٍ إعداد التقرير المفصل…</p>';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to||!Number.isFinite(Date.parse(from+'T00:00:00Z'))||!Number.isFinite(Date.parse(to+'T00:00:00Z'))||Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z')>366*86400000){periodError='حدد فترة صحيحة لا تتجاوز 366 يومًا.';display();return;}
  try{
   if(!window.MyfntQuery?.bookingsMonthView||!window.MyfntQuery?.paymentsPeriod)throw Error('مستودع التحليلات المحلي غير جاهز');
   await window.MyfntOptionalEngines.bookingReports();
   if(request!==periodLoadId||company!==insightOwner()||active!=='period')return;
   const keys=monthlyKeys(from,to),items=[];const limit=2501;
   for(const [y,m] of keys){const found=await window.MyfntQuery.bookingsMonthView(y,m,{limit});
    if(found.length>=limit)throw Error('عدد حجوزات أحد الأشهر يتجاوز حد القراءة؛ لا يمكن اعتماد إجمالي ناقص.');
    items.push(...found.filter(b=>b.date>=from&&b.date<=to&&valid(b)));
    if(request!==periodLoadId||company!==insightOwner())return;
   }
   const ledger=preferences().financeReports?await (window.MyfntQuery.paymentPeriodSummary||window.MyfntQuery.paymentsPeriod)({from,to,limit:50000}):null;
   if(ledger&&!ledger.complete)throw Error('عدد السندات يتجاوز حد التقرير. استخدم كشف الصندوق الكامل.');
   if(request!==periodLoadId||company!==insightOwner())return;
   periodRows=[...new Map(items.map(b=>[String(b.id),b])).values()];periodFinancial=ledger;periodComplete=true;display();
  }catch(e){if(request!==periodLoadId||company!==insightOwner())return;periodError=String(e?.message||'تعذر قراءة الفترة');display();}
 }
 [periodFrom,periodTo].forEach(field=>field?.addEventListener('change',()=>{if(active==='period')void loadPeriod();}));
 periodGroup?.addEventListener('change',()=>{if(active==='period')display();});
 // RC169: daily insight never needs the ledger. Read an exact summary only
 // for the selected financial tab; a new request/account invalidates the old result.
 function resetFinance(){++financeSeq;financeKey='';financeLoading=false;financial=null;financeNote='';}
 function requestFinanceForActive(){
  if(!preferences().financeReports||!['week','month'].includes(active))return;
  const today=currentDay(),from=active==='week'?addDays(today,-7):today.slice(0,7)+'-01',to=active==='week'?addDays(today,-1):today;
  const company=insightOwner(),key=JSON.stringify([company,from,to]);
  if(key===financeKey)return;
  const request=++financeSeq;financeKey=key;financial=null;financeNote='';financeLoading=true;
  const current=()=>request===financeSeq&&company===insightOwner();
  void (async()=>{
   try{
    await Promise.resolve();if(!current())return;
    const query=window.MyfntQuery;
    if(typeof query?.paymentPeriodSummary!=='function')throw Error('محرك تجميع الحركات غير جاهز');
    const result=await query.paymentPeriodSummary({from,to,limit:15000});
    if(!current())return;
    if(result?.from!==from||result?.to!==to)throw Error('تغير نطاق التقرير؛ أعد القراءة.');
    financial=result;
   }catch(error){if(!current())return;financeNote=String(error?.message||'تعذر قراءة السندات');}
   finally{if(current()){financeLoading=false;if(['week','month'].includes(active))display();}}
  })();
 }
 let catalogInsight=null;
 function catalogContent(){
  if(!['today','tomorrow'].includes(active))return '';
  const date=addDays(currentDay(),active==='tomorrow'?1:0),a=catalogInsight?.[date];
  const company=window.OzanScope?.read?.()?.companyId,features=window.MyfntBookingDetailsFeatures;
  if(!features?.allows('day_preview',company)||!window.MyfntLocal?.catalogSchema?.()?.transportReady)return '';
  const kinds=[['product','products','الأصناف','fa-box'],['addon','addons','الإضافات','fa-layer-group']].filter(x=>features.allows(x[1],company));
  if(!kinds.length)return '';
  if(!a)return '<p class="mf-insight-empty">جارٍ قراءة تفاصيل اليوم المحدد…</p>';
  if(a.error)return '<p class="mf-insight-alert">تعذر قراءة تفاصيل اليوم المحدد.</p>';
  const sections=kinds.map(([kind,flag,label,icon])=>{const list=a.rows.filter(r=>r.type===kind);const count=new Set(list.map(r=>r.bookingId)).size;
    return `<section class="mf-insight-catalog-group"><h3><i class="fa-solid ${icon}" aria-hidden="true"></i> ${label} · ${html(nameDay(date))}</h3><div class="mf-insight-overview">${stat('بنود',list.length,icon)}${stat('حجوزات مرتبطة',count,'fa-calendar-check')}</div>${list.length?`<div class="mf-insight-catalog-list">${list.map(r=>`<div class="mf-insight-catalog-row"><strong>${html(r.name)}</strong><span>${html(r.quantity)} ${html(r.unit)}</span><small>${html(r.bookingName||a.names[r.bookingId]||'حجز')}</small>${r.notes?`<small>${html(r.notes)}</small>`:''}</div>`).join('')}</div>`:'<p class="mf-insight-empty">لا توجد بنود لهذا اليوم.</p>'}</section>`;});
  return sections.join('');
 }
 async function loadCatalogDates(id,owner){
  const s=window.OzanScope?.read?.(),features=window.MyfntBookingDetailsFeatures,local=window.MyfntLocal;
  if(!s?.companyId||!local?.catalogSchema?.()?.transportReady||!features?.allows('day_preview',s.companyId)||!window.MyfntCatalogReadFactory||!window.MyfntBookingDetailsCore)return;
  const reader=window.MyfntCatalogReadFactory({scope:()=>window.OzanScope?.read?.(),ready:()=>local.catalogSchema()?.transportReady===true,allows:(flag,c)=>features.allows(flag,c),open:()=>local.open()});
  const today=currentDay();const result={};
  for(const date of [today,addDays(today,1)]){try{const r=await reader.readDay(s.companyId,date);result[date]={rows:window.MyfntBookingDetailsCore.dayRows(s.companyId,date,r.bookings,r.items),names:Object.fromEntries(r.bookings.map(b=>[b.id,String(b.customer_name_snapshot||b.booking_no||'')]))};}catch(e){result[date]={error:true};}}
  if(id===loadId&&owner===insightOwner()){catalogInsight=result;display();}
 }

 function display(){
  if(loading)return;
  requestFinanceForActive();
  const title=$('myfntInsightsSubtitle');if(title)title.textContent=`تحليلات محلية · ${source}${!complete?' · حجم السجلات كبير وقد تكون بعض النتائج غير مكتملة':''}`;
  if(periodUI)periodUI.hidden=active!=='period';
  panel.querySelectorAll('[data-insights-tab]').forEach(btn=>{const selected=btn.dataset.insightsTab===active;btn.classList.toggle('is-active',selected);btn.setAttribute('aria-selected',String(selected));});
  // RC95: الحفاظ على موضع التمرير عند تحديث التبويب دون إعادة سحب الشاشة إلى الأعلى.
  const scroller=panel.querySelector('.window__body'),offset=scroller?.scrollTop||0;
  content.innerHTML=(active==='today'?dayContent():active==='tomorrow'?dayContent(1):active==='week'?weeklyContent():active==='month'?monthContent():periodContent())+catalogContent();
  if(scroller&&offset>0)scroller.scrollTop=offset;
 }
 async function readLocal(){
  // RC35: نطاق التحليل يشمل الشهر الجاري كاملًا بالإضافة إلى الأيام المحيطة باليوم.
  const today=currentDay(),monthStart=today.slice(0,7)+'-01',monthEnd=iso(new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),0,12))),from=[addDays(today,-7),monthStart].sort()[0],to=[addDays(today,1),monthEnd].sort().at(-1),keys=monthlyKeys(from,to),limit=5001;
  if(window.MyfntQuery?.bookingsMonthView&&window.MyfntLocal?.open){
   const lists=await Promise.all(keys.map(([y,m])=>window.MyfntQuery.bookingsMonthView(y,m,{limit})));
   if(lists.some(l=>l.length>=limit))throw Error('تجاوزت حجوزات أحد الأشهر 5000 حجز؛ لا يمكن عرض إحصاءات ناقصة. استخدم تقرير الفترة أو قسّم نطاق العرض.');complete=true;source='IndexedDB';return lists.flat().filter(valid);
  }
  const cached=window.MyfntRepositories?.bookings?.all?.();if(!Array.isArray(cached))throw Error('لا توجد بيانات حجوزات محلية');
  source='ذاكرة الواجهة (قد تكون جزئية)';complete=false;return cached.filter(valid);
 }
 async function load(){const id=++loadId,companyAtStart=insightOwner();resetFinance();catalogInsight=null;loading=true;content.innerHTML='<p class="mf-insight-empty">جارٍ قراءة الحجوزات المحلية…</p>';
  try{const list=await readLocal();if(id!==loadId||companyAtStart!==insightOwner())return;
   rows=[...new Map(list.map(b=>[String(b.id),b])).values()];loading=false;display();void loadCatalogDates(id,companyAtStart);}
  catch(err){if(id!==loadId||companyAtStart!==insightOwner())return;loading=false;content.innerHTML='<p class="mf-insight-error">تعذر قراءة التحليلات. لا يتم تعديل بيانات الحجز أو الصندوق. '+html(err?.message||'')+'</p>';}
 }
 function open(manual=true){const session=window.OzanScope?.read?.();if(!session?.companyId){if(manual)window.showToast?.('سجّل الدخول لعرض تحليلات نشاطك','warning');return false;}
  openedCompany=insightOwner();active='today';toggleSettings(false);if(typeof window.openWindow==='function')window.openWindow('myfntInsightsWindow');else if(typeof openWindow==='function')openWindow('myfntInsightsWindow');
  if(!panel.classList.contains('is-open'))return false;void load();return true;
 }
 const settingsForm=$('myfntInsightsSettings'),settingsBtn=$('myfntInsightsSettingsButton');
 function fillSettings(){if(!settingsForm)return;const p=preferences();
  for(const field of ['activityTips','autoInsights','financeReports'])settingsForm.elements.namedItem(field).checked=p[field];
  settingsForm.elements.namedItem('maxAdvice').value=String(p.maxAdvice);
  settingsForm.elements.namedItem('customTips').value=p.customTips.join('\n');
  $('myfntInsightsSettingsError').hidden=true;
 }
 function toggleSettings(force){if(!settingsForm)return;const show=typeof force==='boolean'?force:settingsForm.hidden;
  settingsForm.hidden=!show;settingsBtn?.setAttribute('aria-expanded',String(show));if(show){fillSettings();settingsForm.scrollIntoView?.({block:'nearest',behavior:'auto'});}
 }
 settingsBtn?.addEventListener('click',()=>toggleSettings());
 settingsForm?.addEventListener('submit',e=>{e.preventDefault();const err=$('myfntInsightsSettingsError');
  try{const text=String(settingsForm.elements.namedItem('customTips').value||'');
   const customTips=text.split(/\r?\n/).map(t=>t.replace(/\s+/g,' ').trim()).filter(Boolean);
   const next={activityTips:settingsForm.elements.namedItem('activityTips').checked,autoInsights:settingsForm.elements.namedItem('autoInsights').checked,
    financeReports:settingsForm.elements.namedItem('financeReports').checked,maxAdvice:Number(settingsForm.elements.namedItem('maxAdvice').value),customTips};
   window.MyfntActivityTips?.savePreferences(next);err.hidden=true;toggleSettings(false);void load();window.showToast?.('تم حفظ تفضيلات المراجعة لهذا النشاط','success');
  }catch(ex){err.textContent=String(ex.message||'تعذر حفظ التخصيص');err.hidden=false;}
 });
 $('myfntInsightsReset')?.addEventListener('click',()=>{
  try{window.MyfntActivityTips?.resetPreferences();fillSettings();void load();window.showToast?.('تمت استعادة تفضيلات النشاط','success');}
  catch(ex){const el=$('myfntInsightsSettingsError');el.textContent=String(ex.message||'تعذر استعادة الإعدادات');el.hidden=false;}
 });
 $('myfntOpenInsights')?.addEventListener('click',()=>{if(typeof window.closeWindow==='function')window.closeWindow('menuWindow');else if(typeof closeWindow==='function')closeWindow('menuWindow');setTimeout(()=>open(),80);});
 panel.addEventListener('click',async e=>{
  const tab=e.target.closest('[data-insights-tab]');if(tab){if(active==='period'&&tab.dataset.insightsTab!=='period')++periodLoadId;active=tab.dataset.insightsTab;if(active==='period'){if(periodUI)periodUI.hidden=false;void loadPeriod();}else display();return;}
  const chart=e.target.closest('[data-chart-value]');if(chart){const output=chart.closest('.mf-insight-chart')?.querySelector('output');if(output)output.textContent=chart.dataset.chartValue;chart.closest('.mf-insight-chart')?.querySelectorAll('.mf-insight-chart-row').forEach(b=>b.classList.toggle('is-selected',b===chart));return;}
  if(e.target.closest('#myfntInsightsExportXlsx')){const btn=e.target.closest('button');const task=window.MyfntTaskUI?.start(btn,'جاري تجهيز التقرير المالي…');btn.disabled=true;try{if(active!=='period'||!periodComplete||periodError)throw Error('أعد تحميل التقرير المفصل قبل التصدير');const excel=window.MyfntExcelLoader;if(!excel)throw Error('محرك تحميل Excel غير جاهز');const excelOwner=excel.owner();await excel.load();excel.assertOwner(excelOwner);const scope=insightOwner();if(scope!==openedCompany)throw Error('تغيرت الشركة، أعد فتح التقرير');const report=window.MyfntBookingReports.summarize(periodRows,{from:periodFrom.value,to:periodTo.value,groupBy:periodGroup?.value||'package'});if(report.ignored)throw Error('التقرير يحتوي سجلات مالية غير صالحة؛ أصلحها قبل التصدير');const out=[];for(const g of report.groups)for(const [currency,v] of g.byCurrency){out.push({label:g.label,count:g.count,confirmed:g.confirmed,pending:g.pending,currency,total:v.total/100,paid:v.paid/100,remaining:v.remaining/100});}await window.OzanExcel.exportWorkbook({rows:out,fields:[['label',periodGroup?.value==='customer'?'العميل':'الباقة'],['count','الحجوزات'],['confirmed','مؤكد'],['pending','مؤقت'],['currency','العملة'],['total','إجمالي الحجوزات'],['paid','المدفوع التراكمي'],['remaining','المتبقي']],filename:'Myfnt-Insights-'+periodFrom.value+'-'+periodTo.value+'.xlsx',onProgress:(pct,msg)=>task?.step((msg||'جاري تصدير Excel')+' · '+Math.floor(pct)+'٪')});task?.done('اكتمل تصدير تقرير Excel');window.showToast?.('تم تجهيز ملف Excel','success');}catch(err){task?.done(window.MyfntTaskUI?.reason(err,'تعذر تصدير التقرير')||'تعذر تصدير التقرير',true);window.showToast?.(err?.message||'تعذر التصدير','warning');}finally{btn.disabled=false;}return;}
  if(e.target.closest('#myfntInsightsRefresh')){if(active==='period')void loadPeriod();else void load();return;}
  const btn=e.target.closest('[data-insight-booking]');if(!btn)return;
  const id=btn.dataset.insightBooking;const item=rows.find(b=>String(b.id)===id);if(!item)return;
  btn.disabled=true;
  try{
   const resolved=window.MyfntQuery?.ensureBooking?await window.MyfntQuery.ensureBooking(id):item;
   const booking=resolved||window.MyfntRepositories?.bookings?.get?.(id)||item;
   if(insightOwner()!==openedCompany)throw Error('تغير الحساب؛ أعد فتح التحليلات');
   if(typeof window.closeWindow==='function')window.closeWindow('myfntInsightsWindow');else if(typeof closeWindow==='function')closeWindow('myfntInsightsWindow');
   if(typeof window.openPreview==='function')window.openPreview(booking);else if(typeof openPreview==='function')openPreview(booking);
  }catch(error){window.showToast?.(error?.message||'تعذر فتح الحجز','warning');}finally{btn.disabled=false;}
 });
 let autoTimer=0;
 const autoKey=s=>`myfnt:insights-shown:v2151:${s.companyId}:${currentDay()}`;
 function maybeAuto(){const s=window.OzanScope?.read?.();if(!s?.companyId||!preferences().autoInsights||document.hidden||!document.hasFocus())return;
  try{if(sessionStorage.getItem(autoKey(s)))return;}catch{}
  if(!window.MyfntUiState?.isClear?.(['ozTourHint'])||!$('ozTourHint')?.hidden||document.querySelector('.mf-quick-actions:not([hidden])'))return;
  if(open(false))try{sessionStorage.setItem(autoKey(s),'1');}catch{}
 }
 const schedule=()=>{clearTimeout(autoTimer);autoTimer=setTimeout(maybeAuto,13000);};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',schedule,{once:true});else schedule();
 document.addEventListener('ozan:auth-changed',()=>{
  ++loadId;++periodLoadId;resetFinance();catalogInsight=null;rows=[];periodRows=[];periodFinancial=null;periodComplete=false;periodError='';loading=false;content.replaceChildren();toggleSettings(false);
  if(panel.classList.contains('is-open')){if(typeof window.closeWindow==='function')window.closeWindow('myfntInsightsWindow');else if(typeof closeWindow==='function')closeWindow('myfntInsightsWindow');}
  schedule();
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});
 // Read-only analytics deliberately does not create records, sync jobs, or notification events.
 window.MyfntSmartInsights=Object.freeze({open,refresh:load});
})();
