/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: الحاسبة الرقمية الخاصة بالمبالغ وحقولها.
 * الدوال الأساسية الموجودة: `cleanText`، `fieldCaption`، `isZeroAmount`، `depositSuggestion`، `updateDialogTitle`.
 * نقطة التكامل: `amountWords`، `MyfntMoneyCalculator`.
 * آلية العمل والأداء: الحذر من pointerup/click والنقر العابر؛ يجب أن تساوي اللمسة رقمًا واحدًا.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.41 — unified, local-first, decimal-capable calculator.
 * Presentation only: the owning form still validates and persists its amount.
 * The expression parser uses exact BigInt rational arithmetic. No eval/Function.
 */
(() => {
  'use strict';
  const MAX = BigInt(Number.MAX_SAFE_INTEGER);
  const FIXED_IDS = new Set([
    'bookingAmount', 'bookingPaid', 'receiptAmount', 'adjustmentValue',
    'mfVisitorSeasonPrice', 'mfVisitorOffSeasonPrice', 'mfVisitorDeposit'
  ]);
  const FINANCIAL_NAMES = new Set(['amount', 'price', 'seasonPrice', 'deposit']);
  let nextOpenOptions = null;
  function cleanText(value){return String(value||'').replace(/\s+/g,' ').trim().replace(/[:：*]+$/,'').trim();}
  function fieldCaption(input){
    const names={bookingAmount:'قيمة الحجز',bookingPaid:'قيمة العربون أو المدفوع',receiptAmount:'مبلغ سند القبض',adjustmentValue:'قيمة الإضافة أو الخصم',mfVisitorSeasonPrice:'سعر الموسم',mfVisitorOffSeasonPrice:'سعر غير الموسم',mfVisitorDeposit:'قيمة العربون'};
    const packageNames={price:'سعر غير الموسم للباقة',seasonPrice:'سعر الموسم للباقة',deposit:'عربون الباقة'};
    if(input.id && names[input.id])return names[input.id];
    if(input.closest('#ozPackageForm')&&packageNames[input.name])return packageNames[input.name];
    if(input.hasAttribute('data-season-price'))return cleanText(input.getAttribute('aria-label'))||'سعر الموسم للباقة';
    const label=input.labels?.[0]||input.closest('label')||(input.id?Array.from(document.querySelectorAll('label[for]')).find(el=>el.htmlFor===input.id):null);
    let labelText='';
    if(label){const copy=label.cloneNode(true);copy.querySelectorAll('input,select,textarea,button,svg,small').forEach(e=>e.remove());labelText=cleanText(copy.textContent);}
    const aria=cleanText(input.getAttribute('aria-label'));
    const fallback=cleanText(input.getAttribute('placeholder'));
    return (labelText&&labelText.length<=70?labelText:'')||aria||(fallback&&!/^[-\d., ]+$/.test(fallback)?fallback:'')||packageNames[input.name]||'المبلغ';
  }
  function isZeroAmount(input){const val=String(input.value||'').trim().replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)>=0?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));return val===''||(/^0+(?:\.0+)?$/.test(val));}
  function depositSuggestion(input){
    if(input.id!=='bookingPaid'||input.readOnly||window.MyfntVisitorTrial?.isActive?.()||document.getElementById('bookingId')?.value)return null;
    try{const selected=document.querySelector('#packageChips .active,#packageChips .is-active,#packageChips [aria-pressed="true"]');const id=selected?.dataset.packageId||selected?.dataset.id||'';
      const p=window.MyfntBookingDepositSuggestion?.(id);
      const val=Number(p?.deposit);if(Number.isSafeInteger(val)&&val>0)return val;
    }catch(_){}return null;
  }
  function updateDialogTitle(input){
    const title='أدخل '+fieldCaption(input);
    const heading=overlay?.querySelector('[data-mfcalc-title]');
    if(heading)heading.textContent=title;
    overlay?.setAttribute('aria-label',title);
    const btn=overlay?.querySelector('[data-mfcalc-commit]');if(btn)btn.title='اعتماد الناتج في حقل '+fieldCaption(input);
  }
  let activeInput = null;
  let expression = '';
  let overlay = null;
  let resultElement = null;
  let wordsElement = null;
  let commitButton = null;
  let restoreFocus = null;
  const FX = Object.freeze({usd:530, sar:140}); // Manual temporary YER reference prices; never a live quote.
  const HISTORY_KEY = 'myfnt:calculator:history:v1';
  function historyRead(){try { const rows=JSON.parse(sessionStorage.getItem(HISTORY_KEY)||'[]');return Array.isArray(rows)?rows.slice(0,30):[];}catch(_){return [];}}
  function historySave(expr,result){try{const items=historyRead();items.unshift({expression:expr,result,time:new Date().toISOString()});sessionStorage.setItem(HISTORY_KEY,JSON.stringify(items.slice(0,30)));}catch(_){}}
  function historyRender(){if(!overlay)return;const list=overlay.querySelector('[data-mfcalc-history-list]');if(!list)return;list.replaceChildren();const rows=historyRead();if(!rows.length){list.textContent='لا توجد عمليات محفوظة في هذه الجلسة';return;}for(const row of rows){const b=document.createElement('button');b.type='button';b.className='mfcalc-history-row';const txt=document.createElement('span');txt.textContent=row.expression+' = '+row.result;const time=document.createElement('small');time.textContent=new Date(row.time).toLocaleTimeString('ar-YE-u-nu-latn',{hour:'2-digit',minute:'2-digit'});b.append(txt,time);b.addEventListener('click',()=>{expression=row.result;overlay.querySelector('[data-mfcalc-history]').hidden=true;render();});list.append(b);}}
  function toggleHistory(){const panel=overlay.querySelector('[data-mfcalc-history]');panel.hidden=!panel.hidden;if(!panel.hidden)historyRender();}


  function isMoneyInput(input) {
    if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly || input.type === 'hidden') return false;
    if (input.type !== 'number' && !(input.type === 'text' && (input.dataset.ozOriginalType === 'number'||input.matches('#ozPackageForm [data-ozpkg-digits]')||input.hasAttribute('data-myfnt-money')))) return false;
    if (FIXED_IDS.has(input.id)) return true;
    if (input.matches('#myfntPaymentEditForm input[name="amount"]')) return true;
    if (input.matches('#ozPackageForm input[name="price"],#ozPackageForm input[name="seasonPrice"],#ozPackageForm input[name="deposit"]')) return true;
    if (input.hasAttribute('data-myfnt-money')) return true;
    // Additional financial forms can opt in explicitly. Never target all numeric inputs:
    // days, timeouts, customer phones and message limits are not currency amounts.
    return false;
  }

  function reduce(a, b) {
    if (b === 0n) throw Error('لا يمكن القسمة على صفر');
    if (b < 0n) { a = -a; b = -b; }
    let x = a < 0n ? -a : a, y = b;
    while (y) { const t = x % y; x = y; y = t; }
    return [a / x, b / x];
  }
  const rational = (a, b = 1n) => reduce(a, b);
  const merge = (lhs, rhs, op) => {
    const [a, b] = lhs, [c, d] = rhs;
    if (op === '+') return rational(a * d + c * b, b * d);
    if (op === '-') return rational(a * d - c * b, b * d);
    if (op === '×') return rational(a * c, b * d);
    if (op === '÷') return rational(a * d, b * c);
    throw Error('عملية غير صالحة');
  };
  function parseCalculation(raw) {
    const s = String(raw || '').replace(/\s/g, '').replace(/\*/g,'×').replace(/\//g,'÷');
    if (!s || s.length > 80 || !/^\d+(?:\.\d+)?(?:[+\-×÷]\d+(?:\.\d+)?)*$/.test(s)) return { valid:false, reason:'أكمل العملية الحسابية' };
    const values = s.split(/[+\-×÷]/);
    const operators = s.match(/[+\-×÷]/g) || [];
    if (values.some(n => n.length > 15)) return {valid:false,reason:'الرقم طويل جدًا'};
    try {
      const nums = values.map(n => { const [whole, fraction=''] = n.split('.'); return rational(BigInt(whole + fraction),10n ** BigInt(fraction.length)); });
      // × and ÷ take precedence over + and −.
      for (let i = 0; i < operators.length;) {
        if (operators[i] === '×' || operators[i] === '÷') {
          nums.splice(i, 2, merge(nums[i], nums[i+1], operators[i]));
          operators.splice(i,1);
        } else i++;
      }
      let acc = nums[0];
      for (let i=0;i<operators.length;i++) acc = merge(acc, nums[i+1], operators[i]);
      const [numerator, denominator] = acc;
      if (numerator < 0n) return {valid:false, reason:'المبلغ الناتج سالب'};
      const whole = numerator / denominator;
      if (whole > MAX) return {valid:false,reason:'المبلغ يتجاوز الحد الآمن للحفظ'};
      let rem = numerator % denominator; let fraction = '';
      for(let i=0;i<6 && rem;i++){rem*=10n;fraction+=(rem/denominator).toString();rem%=denominator;}
      if(rem) return {valid:false,reason:'النتيجة تحتاج أكثر من 6 منازل عشرية'};
      fraction=fraction.replace(/0+$/,'');const text=whole.toString()+(fraction?'.'+fraction:'');
      return {valid:true,value:Number(text),text,decimal:!!fraction};
    } catch (error) { return {valid:false,reason:String(error?.message || 'عملية غير صالحة')}; }
  }

  function arabicWords(value) {
    if (!Number.isFinite(value) || value < 0) return '';
    if (!Number.isInteger(value)) return new Intl.NumberFormat('ar-YE-u-nu-latn',{maximumFractionDigits:6}).format(value);
    if (typeof window.amountWords === 'function') {
      return window.amountWords(value, 'YER').replace(/\s+ريال يمني\s*$/, '');
    }
    // `amountWords` is top-level lexical in core.js, not generally a window property.
    try { if (typeof amountWords === 'function') return amountWords(value,'YER').replace(/\s+ريال يمني\s*$/, ''); } catch (_) {}
    return new Intl.NumberFormat('ar-YE-u-nu-latn').format(value);
  }
  function format(value) { return new Intl.NumberFormat('en-US', {maximumFractionDigits:6}).format(value); }
  function render() {
    if (!overlay) return;
    const display = overlay.querySelector('[data-mfcalc-expression]');
    display.textContent = expression || '0';
    const answer = parseCalculation(expression);
    resultElement.textContent = answer.valid ? format(answer.value) : '—';
    wordsElement.textContent = answer.valid ? arabicWords(answer.value) : (expression ? answer.reason : 'أدخل مبلغًا لعرضه كتابة');
    commitButton.hidden = false;
    commitButton.disabled = !answer.valid || (activeInput && ((activeInput.min !== '' && answer.value < Number(activeInput.min)) || (answer.decimal && !allowsDecimal(activeInput))));
    if (commitButton.disabled && answer.valid) wordsElement.textContent = answer.decimal && !allowsDecimal(activeInput) ? 'هذا الحقل يقبل الأعداد الصحيحة فقط' : `الحد الأدنى للمبلغ ${activeInput.min}`;
  }
  function allowsDecimal(input){const step=input?.getAttribute('step');return input?.dataset.myfntDecimal==='true' || (step && step!=='1' && step!=='0' && step!=='any' && /^0?\.\d+$/.test(step)) || step==='any';}
  function closeCalculator() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.documentElement.classList.remove('mfcalc-open');
    activeInput = null;
    expression = '';
    if (restoreFocus && document.contains(restoreFocus) && !restoreFocus.matches('input,textarea')) restoreFocus.focus({preventScroll:true});
    restoreFocus = null;
  }
  function openCalculator(input, options={}) {
    if (!isMoneyInput(input)) return;
    createOverlay();
    activeInput = input;
    // RC42: every opening starts with an empty expression, regardless of prior value,
    // package deposit suggestions or calculator history. No value changes until commit.
    expression = '';
    updateDialogTitle(input);
    restoreFocus = input.closest('.mfcalc-field')?.querySelector('.mfcalc-launch')||null;
    // Dismiss the native keyboard before revealing the calculator; avoid layout flicker.
    const focused = document.activeElement;
    if (focused && (focused === input || focused.matches?.('input,textarea,[contenteditable="true"]'))) {
      try { focused.blur(); } catch (_) {}
    }
    // A pre-existing calculator overlay is shown after the keyboard blur on the next frame.
    
    overlay.querySelector('[data-mfcalc-history]').hidden = true;
    overlay.hidden = false;
    document.documentElement.classList.add('mfcalc-open');
    render();
    overlay.querySelector('[data-mfcalc-exit]').focus({preventScroll:true});
  }
  function enter(key) {
    if (key === 'usd' || key === 'sar') {const rate=FX[key];if(/\d$/.test(expression) && expression.length+5<80) expression+='×'+rate; render();return;}
    if (key === 'clear') expression = '';
    else if (key === 'back') expression = expression.slice(0,-1);
    else if (expression.length < 80) {
      if (/^\d$/.test(key)) expression += key;
      else if(key==='.' && /\d$/.test(expression) && !/\d+\.\d*$/.test(expression)) expression += key;
      else if (['+','-','×','÷'].includes(key) && /\d$/.test(expression)) expression += key;
    }
    render();
  }
  function commit() {
    if (!activeInput || !activeInput.isConnected || !isMoneyInput(activeInput)) return closeCalculator();
    const result = parseCalculation(expression);
    if (!result.valid || (result.decimal && !allowsDecimal(activeInput)) || (activeInput.min !== '' && result.value < Number(activeInput.min))) return;
    // Native number inputs keep their original type and validation constraints.
    historySave(expression,result.text);
    activeInput.value = result.text;
    activeInput.dispatchEvent(new Event('input', {bubbles:true}));
    activeInput.dispatchEvent(new Event('change', {bubbles:true}));
    closeCalculator();
  }
  function createOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'myfntMoneyCalculator';
    overlay.className = 'mfcalc-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.setAttribute('aria-label','آلة حاسبة للمبالغ');
    overlay.setAttribute('dir','rtl');
    overlay.innerHTML = `<header class="mfcalc-header"><button type="button" data-mfcalc-exit class="mfcalc-close" aria-label="الخروج من الحاسبة"><i class="fa-solid fa-xmark"></i></button><strong><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2.5" width="16" height="19" rx="3"/><path d="M7.5 7h9M8 12h2m4 0h2m-8 4h2m4 0h2"/></svg> <span data-mfcalc-title>أدخل المبلغ</span></strong><button type="button" class="mfcalc-history-launch" data-mfcalc-history-toggle aria-label="سجل الحاسبة" title="سجل الحاسبة"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/></svg></button></header>
      <main class="mfcalc-main"><div class="mfcalc-rates"><span><i class="fa-solid fa-dollar-sign" aria-hidden="true"></i> الدولار الأمريكي: 530 ر.ي (مؤقت)</span><span><i class="fa-solid fa-coins" aria-hidden="true"></i> الريال السعودي: 140 ر.ي (مؤقت)</span><small><i class="fa-regular fa-clock" aria-hidden="true"></i> أسعار تجريبية يدوية، وليست أسعار اليوم أو سعرًا مباشرًا</small></div><div class="mfcalc-screen"><div class="mfcalc-expression" data-mfcalc-expression dir="ltr">0</div><div class="mfcalc-result" data-mfcalc-result dir="ltr">—</div><div class="mfcalc-words" data-mfcalc-words aria-live="polite">أدخل مبلغًا</div></div>
      <div class="mfcalc-keys" dir="ltr">${['÷','×','-','+','7','8','9','clear','4','5','6','back','1','2','3','.','usd','0','sar'].map(v => `<button type="button" data-mfcalc-key="${v}" class="${['+','-','×','÷'].includes(v)?'is-op':''}" aria-label="${v === 'clear'?'مسح الكل':v === 'back'?'حذف آخر رقم':v}">${v==='clear'?'<span class="mfcalc-clear-label">مسح الكل</span>':v==='back'?'<span class="mfcalc-back-label">حذف ⌫</span>':v==='usd'?'<span class="mfcalc-fx-label">$ <small>530</small></span>':v==='sar'?'<span class="mfcalc-fx-label">﷼ <small>140</small></span>':v}</button>`).join('')}</div>
      <section class="mfcalc-history" data-mfcalc-history hidden><div class="mfcalc-history-heading"><strong>سجل الحاسبة المؤقت</strong><button type="button" data-mfcalc-history-close aria-label="إغلاق السجل">إغلاق</button></div><div data-mfcalc-history-list class="mfcalc-history-list"></div><button type="button" data-mfcalc-history-clear class="mfcalc-history-clear">مسح السجل</button></section></main><footer class="mfcalc-footer"><button type="button" class="mfcalc-commit" data-mfcalc-commit disabled><i class="fa-solid fa-check"></i> اعتماد النتيجة</button></footer>`;
    document.body.append(overlay);
    resultElement = overlay.querySelector('[data-mfcalc-result]');
    wordsElement = overlay.querySelector('[data-mfcalc-words]');
    commitButton = overlay.querySelector('[data-mfcalc-commit]');
    let deleteTimer=null, deleteLong=false;
    const stopDeleteTimer=()=>{if(deleteTimer!==null){clearTimeout(deleteTimer);deleteTimer=null;}};
    overlay.addEventListener('pointerdown',e=>{if(!e.target.closest('[data-mfcalc-key="back"]'))return;deleteLong=false;stopDeleteTimer();deleteTimer=setTimeout(()=>{deleteLong=true;enter('clear');window.MyfntHaptics?.warning?.()},520);});
    overlay.addEventListener('pointerup',stopDeleteTimer);
    overlay.addEventListener('pointercancel',stopDeleteTimer);
    overlay.addEventListener('pointerleave',stopDeleteTimer);
    // RC49: a completed touch must begin and end on the same key.
    const activeKeyPointers=new Map();
    let consumedTouchClick=null;
    overlay.addEventListener('pointerdown',e=>{
      if(e.pointerType!=='touch'&&e.pointerType!=='pen')return;
      const button=e.target.closest('[data-mfcalc-key]');
      if(button&&overlay.contains(button))activeKeyPointers.set(e.pointerId,{button,x:e.clientX,y:e.clientY});
    });
    overlay.addEventListener('pointercancel',e=>activeKeyPointers.delete(e.pointerId));
    overlay.addEventListener('pointerup',e=>{
      const transaction=activeKeyPointers.get(e.pointerId);activeKeyPointers.delete(e.pointerId);
      if(!transaction)return;
      const {button,x,y}=transaction;
      if(!button.isConnected||!button.contains(e.target)||Math.hypot(e.clientX-x,e.clientY-y)>18)return;
      const key=button.dataset.mfcalcKey;
      consumedTouchClick={button,at:performance.now()};
      if(key==='back'&&deleteLong){deleteLong=false;return;}
      if(key){window.MyfntHaptics?.tap?.();enter(key);}
    });
    overlay.addEventListener('click', e => {
      const tapped=e.target.closest('[data-mfcalc-key]');
      if(tapped&&consumedTouchClick&&tapped===consumedTouchClick.button&&performance.now()-consumedTouchClick.at<500){
        consumedTouchClick=null;e.preventDefault();e.stopPropagation();return;
      }
      if(tapped)consumedTouchClick=null;
      if(e.target.closest('[data-mfcalc-history-toggle]'))return toggleHistory();
      if(e.target.closest('[data-mfcalc-history-close]')){overlay.querySelector('[data-mfcalc-history]').hidden=true;return;}
      if(e.target.closest('[data-mfcalc-history-clear]')){try{sessionStorage.removeItem(HISTORY_KEY);}catch(_){}historyRender();return;}
      if (e.target.closest('[data-mfcalc-exit]')) return closeCalculator();
      if (e.target.closest('[data-mfcalc-commit]')) return commit();
      const key = e.target.closest('[data-mfcalc-key]')?.dataset.mfcalcKey;
      if (key === 'back' && deleteLong) {deleteLong=false;return;}
      if (key) { window.MyfntHaptics?.tap?.(); enter(key); }
    });
    overlay.addEventListener('keydown', e => {
      if (e.key === 'Escape') {e.preventDefault(); e.stopPropagation(); closeCalculator(); return;}
      const key = e.key === '*' ? '×' : e.key === '/' ? '÷' : e.key === 'Backspace' ? 'back' : e.key === 'Delete' ? 'clear' : e.key;
      if (/^\d$/.test(key) || ['.','+','-','×','÷','back','clear'].includes(key)) {e.preventDefault(); enter(key);}
      if (e.key === 'Enter') {e.preventDefault();commit();}
    });
  }
  function decorate(input) {
    if (!isMoneyInput(input) || input.closest('.mfcalc-field')) return;
    const parent = input.parentNode;
    if (!parent) return;
    const wrap = document.createElement('span');
    wrap.className = 'mfcalc-field';
    parent.insertBefore(wrap,input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'mfcalc-launch';
    btn.setAttribute('aria-label','فتح حاسبة المبلغ');
    btn.title = 'حساب المبلغ';
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2.5" width="16" height="19" rx="3"/><path d="M7.5 7h9M8 12h2m4 0h2m-8 4h2m4 0h2"/></svg>';
    // Visibility is controlled by focus CSS; do not set HTML hidden.
    btn.addEventListener('pointerdown',event=>event.stopPropagation());
    btn.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openCalculator(input);});
    wrap.appendChild(btn);
    input.addEventListener('focus',()=>wrap.classList.add('mfcalc-focused'));
    input.addEventListener('blur',()=>setTimeout(()=>{if(document.activeElement!==btn)wrap.classList.remove('mfcalc-focused');},80));
  }
  function init() {
    // RC39: مدير إيماءة المبلغ؛ لا تفتح الحاسبة إلا بعد نقرة حقيقية.
    // منع التركيز مبكرًا يلغي ظهور لوحة المفاتيح، لكن pointerup يقرر بعد قياس الحركة.
    const pending=new Map();let keyboardTapAt=0,blockClickUntil=0,blockClickInput=null;
    const minSwipe=11,maxTapMs=750;
    function eligible(target){return isMoneyInput(target)&&isZeroAmount(target);}
    function startGesture(event){
      const input=event.target;
      if(!eligible(input)||event.button>0)return;
      if(event.cancelable)event.preventDefault();
      pending.set(event.pointerId??'legacy',{input,x:event.clientX||0,y:event.clientY||0,at:performance.now(),moved:false});
    }
    function moveGesture(event){
      const p=pending.get(event.pointerId??'legacy');if(!p)return;
      if(Math.hypot((event.clientX||0)-p.x,(event.clientY||0)-p.y)>minSwipe)p.moved=true;
    }
    function endGesture(event){
      const id=event.pointerId??'legacy',p=pending.get(id);if(!p)return;
      pending.delete(id);
      if(p.moved||performance.now()-p.at>maxTapMs||!eligible(p.input))return;
      if(Math.hypot((event.clientX||0)-p.x,(event.clientY||0)-p.y)>minSwipe)return;
      // Wait for the originating click to complete before inserting an overlay.
      // Opening at pointerup retargets the same tap to a random calculator key.
      blockClickInput=p.input;blockClickUntil=performance.now()+650;
    }
    function cancelGesture(event){pending.delete(event.pointerId??'legacy');}
    if(window.PointerEvent){
      document.addEventListener('pointerdown',startGesture,true);
      document.addEventListener('pointermove',moveGesture,{capture:true,passive:true});
      document.addEventListener('pointerup',endGesture,true);
      document.addEventListener('pointercancel',cancelGesture,true);
    }else{
      // بديل Safari القديم: الانتظار إلى touchend؛ التمرير لا يفتح الحاسبة.
      let touchStart=null;
      document.addEventListener('touchstart',e=>{
        const input=e.target,t=e.touches[0];touchStart=eligible(input)&&t?{input,x:t.clientX,y:t.clientY,at:performance.now(),moved:false}:null;
      },{capture:true,passive:true});
      document.addEventListener('touchmove',e=>{const t=e.touches[0];if(touchStart&&t&&Math.hypot(t.clientX-touchStart.x,t.clientY-touchStart.y)>minSwipe)touchStart.moved=true;},{capture:true,passive:true});
      document.addEventListener('touchend',e=>{
        const p=touchStart;touchStart=null;if(!p||p.moved||performance.now()-p.at>maxTapMs||!eligible(p.input))return;
        const t=e.changedTouches[0];if(!t||Math.hypot(t.clientX-p.x,t.clientY-p.y)>minSwipe)return;
        if(e.cancelable)e.preventDefault();const input=p.input;blockClickInput=null;blockClickUntil=0;setTimeout(()=>{if(eligible(input))openCalculator(input);},0);
      },{capture:true,passive:false});
      document.addEventListener('touchcancel',()=>{touchStart=null;},true);
    }
    // Open on the original click, never during pointerup; the click target stays the input.
    document.addEventListener('click',e=>{
      if(e.target===blockClickInput&&performance.now()<blockClickUntil){
        e.preventDefault();e.stopImmediatePropagation();
        const input=blockClickInput;blockClickInput=null;blockClickUntil=0;
        if(eligible(input))openCalculator(input);
      }
    },true);
    // بلوحة المفاتيح فقط (Tab): يمكن فتح الحاسبة دون لمس؛ ليس عند لمس حقول أثناء السحب.
    document.addEventListener('keydown',e=>{if(e.key==='Tab')keyboardTapAt=performance.now();},true);
    document.addEventListener('focusin',e=>{
      if(!isMoneyInput(e.target))return;
      decorate(e.target);
      if(performance.now()-keyboardTapAt<350&&eligible(e.target)){
        const input=e.target;
        queueMicrotask(()=>{if(input.isConnected&&document.activeElement===input)openCalculator(input);});
      }
    });
    // Static inputs are prepared once; dynamically rendered package forms are
    // prepared on focus, without observers or full form re-renders.
    document.querySelectorAll('input[type="number"]').forEach(decorate);
  }
  window.MyfntMoneyCalculator = Object.freeze({evaluate: parseCalculation, open: openCalculator, decorate});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
