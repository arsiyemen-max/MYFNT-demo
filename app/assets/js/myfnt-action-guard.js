/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: حراسة إجراءات الواجهة من التكرار أو التعارض.
 * الدوال الأساسية الموجودة: واجهات ودوال داخلية/تعبيرات سهمية بحسب الوحدة.
 * نقطة التكامل: لا توجد واجهة عامة مصدرة صراحة بهذا النمط.
 * آلية العمل والأداء: تقلل النقرات المزدوجة وتكرار تنفيذ الأوامر.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* RC37 — حارس نقرات قصير يمنع تكرار الطلب من الزر نفسه.
 * لا نعطّل أزرار التقويم والحاسبة ولا نغيّر محرك اللمس Fix79.
 * الحفظ المالي محمي أيضاً داخل المعاملة؛ هذا حارس عرض إضافي وليس بديل idempotency.
 */
(()=>{'use strict';
 const last=new WeakMap();
 document.addEventListener('click',event=>{
  if(!event.isTrusted||event.detail===0)return; // أزرار لوحة المفاتيح والنقر البرمجي مسموحة.
  const button=event.target?.closest?.('button,[role="button"]');if(!button||button.disabled)return;
  if(button.closest('#calendarGrid,#monthPickerGrid,.mf-money-calc,.mf-calculator,#mfCalculator') ||
     button.matches('[data-window-close],.calendar-nav-btn') || button.closest('.calendar-nav,.mf-calculator-keypad'))return;
  const critical=button.matches('[type="submit"],#mfAlarmTest,#diagRefreshBtn,[data-myfnt-settle],[data-myfnt-void]');
  const interval=critical?650:220;
  const now=performance.now();const prior=last.get(button)||-Infinity;
  if(now-prior<interval){event.preventDefault();event.stopImmediatePropagation();return;}
  last.set(button,now);
 },true);
})();
