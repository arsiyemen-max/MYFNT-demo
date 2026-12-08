/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: رسم شبكة التقويم والتنقل بين الشهور.
 * الدوال الأساسية الموجودة: `bootstrapStandalone`.
 * نقطة التكامل: `OzanCalendar`، `MyfntEarlyCalendarStart`.
 * آلية العمل والأداء: العمل المتكرر هو رسم خلايا الأيام؛ حافظ على أحداث اللمس والسحب.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
"use strict";

/* نواة تقويم OZAN: مستقلة عن بقية التطبيق حتى لا يمنع خطأ جزئي عرض الأشهر.
   تدعم اللمس، التنقل، توسيع التقويم، وتزامن خصائص إمكانية الوصول. */
(() => {
  const core = {
    cfg: null,
    initialized: false,

    init(config) {
      this.cfg = config;
      this.dayNodes=null;this.selectedNode=null;this.markerSnapshot=null;
      const { grid, card, title, prevBtn, nextBtn, todayBtn, foldHandle } = config.elements;
      if (!grid || !card || !title) throw new Error("CALENDAR_REQUIRED_DOM_MISSING");
      if (!this.initialized) {
        grid.addEventListener("click", (e) => {
          const day = e.target.closest(".calendar-day[data-date]");
          if (day?.dataset.date) this.selectDate(day.dataset.date);
        });
        prevBtn?.addEventListener("click", () => this.moveMonth(-1));
        nextBtn?.addEventListener("click", () => this.moveMonth(1));
        todayBtn?.addEventListener("click", () => this.goToday());
        foldHandle?.addEventListener("click", () => this.setCollapsed(!this.isCollapsed()));
        this.bindSwipe(card);
        this.bindLongPress(grid);
        this.initialized = true;
      }
      this.syncCollapsedState();
      this.render();
      return true;
    },

    // ضغط مطوّل: إضافة حجز بالتاريخ المختار. إلغاء المؤقت عند الحركة/التمرير.
    bindLongPress(grid) {
      let timer=null, point=null, pointerId=null, longPressTriggered=false, longPressPointerId=null;
      const cancel=()=>{if(timer!==null)clearTimeout(timer);timer=null;point=null;pointerId=null;if(!longPressTriggered)longPressPointerId=null;};
      grid.addEventListener("pointerdown", e=>{
        if(e.pointerType==="mouse" && e.button!==0)return;
        const cell=e.target.closest(".calendar-day[data-date]");
        if(!cell)return;
        cancel();longPressTriggered=false;longPressPointerId=null;pointerId=e.pointerId;
        point={x:e.clientX,y:e.clientY,date:cell.dataset.date};
        timer=setTimeout(()=>{
          if(!point)return;
          const date=point.date;
          longPressTriggered=true;longPressPointerId=pointerId;
          if(timer!==null)clearTimeout(timer);timer=null;point=null;pointerId=null;
          window.getSelection?.()?.removeAllRanges();
          if(document.activeElement?.closest?.(".calendar-day"))document.activeElement.blur();
          this.cfg.onDateLongPress?.(date);
        },530);
      },{passive:true});
      grid.addEventListener("pointermove",e=>{
        if(point && e.pointerId===pointerId && Math.hypot(e.clientX-point.x,e.clientY-point.y)>10)cancel();
      },{passive:true});
      grid.addEventListener("pointerup",e=>{
        if(longPressTriggered&&e.pointerId===longPressPointerId){
          // Prevent the compatibility click from a completed long press
          // without leaving a token that can consume the next tap.
          longPressTriggered=false;longPressPointerId=null;
        }
        cancel();
      },{passive:true});
      grid.addEventListener("pointercancel",e=>{
        if(longPressTriggered&&e.pointerId===longPressPointerId){longPressTriggered=false;longPressPointerId=null;}
        cancel();
      },{passive:true});
      ["pointerleave","scroll"].forEach(type=>grid.addEventListener(type,cancel,{passive:true}));
      grid.addEventListener("contextmenu",e=>{
        if(e.target.closest(".calendar-day[data-date]")){e.preventDefault();e.stopPropagation();}
      });
      grid.addEventListener("selectstart",e=>{if(e.target.closest(".calendar-day"))e.preventDefault();});
      // No global/capture-phase click suppressor: it could swallow real taps.

    },

    bindSwipe(surface) {
      // Fix79: isolated horizontal recognizer, restricted to the day grid.
      // Vertical movement (including swipe up) is always native page scrolling.
      // Never mutate calendar DOM synchronously during touchend: WebKit/Chromium
      // can retarget the compatibility click when its touched node disappears.
      const grid=this.cfg.elements.grid;
      if(!grid)return;
      grid.style.touchAction="pan-y";
      let gesture=null, queued=false, swipeClick=null;
      const clear=()=>{gesture=null;};
      // Any new pointerdown proves this is a genuine new interaction.
      grid.addEventListener("pointerdown",()=>{swipeClick=null;},{capture:true,passive:true});
      // Swipes may synthesize a click; suppress only that compatibility event.
      // Never persist a blocker into the next actual touch/pointer sequence.
      grid.addEventListener("click",e=>{
        const m=swipeClick;
        if(!m)return;
        swipeClick=null;
        if(performance.now()-m.at<180 && Math.hypot((e.clientX||0)-m.x,(e.clientY||0)-m.y)<30){
          e.preventDefault();e.stopImmediatePropagation();
        }
      },true);
      grid.addEventListener("touchstart",e=>{
        if(e.touches.length!==1||queued){clear();return;}
        const t=e.touches[0];
        gesture={id:t.identifier,x:t.clientX,y:t.clientY,axis:null,time:performance.now()};
      },{passive:true});
      grid.addEventListener("touchmove",e=>{
        if(!gesture||e.touches.length!==1){clear();return;}
        const t=[...e.touches].find(t=>t.identifier===gesture.id);
        if(!t){clear();return;}
        const dx=t.clientX-gesture.x,dy=t.clientY-gesture.y;
        if(!gesture.axis&&Math.max(Math.abs(dx),Math.abs(dy))>14)
          gesture.axis=Math.abs(dx)>Math.abs(dy)*1.5?"horizontal":"vertical";
        if(gesture.axis==="horizontal"&&e.cancelable)e.preventDefault();
      },{passive:false});
      grid.addEventListener("touchend",e=>{
        if(!gesture)return;
        const g=gesture;clear();
        const t=[...e.changedTouches].find(t=>t.identifier===g.id);
        if(!t||g.axis!=="horizontal")return;
        const dx=t.clientX-g.x,dy=t.clientY-g.y;
        if(Math.abs(dx)<48||Math.abs(dx)<=Math.abs(dy)*1.5)return;
        // The horizontal movement has already been cancelled in touchmove.
        // Do not cancel touchend: some Android browsers suppress the NEXT genuine tap.
        // A short-lived compatibility-click marker belongs only to this swipe.
        swipeClick={at:performance.now(),x:t.clientX,y:t.clientY};
        queued=true;
        // Wait until the browser has fully finished dispatching the touch
        // sequence and compatibility events before replacing day nodes.
        const direction=dx>0?1:-1;
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          queued=false;
          this.moveMonth(direction);
        }));
      },{passive:false});
      grid.addEventListener("touchcancel",clear,{passive:true});
      // No pointer/mouse swipe handler, no upward swipe handler, no capture.
    },

    isCollapsed(){ return Boolean(this.cfg?.isCollapsed?.()); },
    setCollapsed(value){ const collapsed=Boolean(value); this.cfg?.setCollapsed?.(collapsed); document.body.classList.toggle("calendar-collapsed",collapsed); this.syncCollapsedState(); },
    syncCollapsedState(){
      const collapsed=this.isCollapsed(); document.body.classList.toggle("calendar-collapsed",collapsed);
      const handle=this.cfg?.elements?.foldHandle;
      if(handle){ handle.setAttribute("aria-expanded",collapsed?"false":"true"); handle.setAttribute("aria-label",collapsed?"فتح التقويم":"طي التقويم"); const icon=handle.querySelector("i"); if(icon)icon.className=`fa-solid ${collapsed?"fa-chevron-down":"fa-chevron-up"}`; }
    },

    render() {
      try { this.renderRich(); }
      catch (error) {
        console.error("[CalendarCore] rich render failed", error);
        try { this.renderFallback(); }
        catch (fallbackError) { console.error("[CalendarCore] fallback failed", fallbackError); }
      }
    },

    collectMarkers(firstVisible,lastVisible) {
      const c=this.cfg,rows=c.getBookings(),key=c.getMarkerCacheKey?.();
      const previous=this.markerAggregate;
      const sameRange=previous?.from===firstVisible&&previous.to===lastVisible;
      if(key!=null&&sameRange&&previous.key===key&&previous.rows===rows){this.markerRowsScanned=0;return previous.markers;}
      const delta=key!=null?c.getMarkerDelta?.():null;
      const incremental=Boolean(sameRange&&delta&&previous.rows===delta.previousRows);
      const markers=incremental?new Map(previous.markers):new Map();
      if(incremental)for(const day of delta.dates)markers.delete(day);
      let scanned=0;
      for (const b of incremental?delta.rows:rows) {scanned++;
        if (!b.date || b.date<firstVisible || b.date>lastVisible || b.status==="cancelled" || b.status==="archived") continue;
        // RC152-D: the grid needs counts and two ordered flags, not one object per booking.
        let day=markers.get(b.date);
        if(!day){day={count:0,firstTemporary:false,secondTemporary:false,hasTemporary:false};markers.set(b.date,day);}
        const temporary=b.status==="pending"||b.status==="temporary"||b.confirmation==="temporary";
        if(day.count===0)day.firstTemporary=temporary;
        else if(day.count===1)day.secondTemporary=temporary;
        day.count++;
        if(temporary)day.hasTemporary=true;
      }
      this.markerRowsScanned=scanned;
      if(key!=null)this.markerAggregate={key,rows,from:firstVisible,to:lastVisible,markers};
      return markers;
    },
    markerSignature(day){const count=day?.count||0;return [count,day?.firstTemporary?1:0,day?.secondTemporary?1:0,count>2&&day?.hasTemporary?1:0].join('|');},
    paintDayMarkup(btn,value,dayMarkers,todayIso){
      const c=this.cfg,count=dayMarkers?.count||0;
      const signature=`${value}|${this.markerSignature(dayMarkers)}|${value===todayIso?1:0}`;
      if(btn.dataset.myfntCellSig===signature)return false;
      const label=value===todayIso?'<span class="calendar-day__label">اليوم</span>':'';
      let dots='';const dot=temporary=>`<i class="calendar-day__dot${temporary?' is-temporary':''}"></i>`;
      if(count===1)dots=`<span class="calendar-day__dots">${dot(dayMarkers.firstTemporary)}</span>`;
      else if(count===2)dots=`<span class="calendar-day__dots">${dot(dayMarkers.firstTemporary)}${dot(dayMarkers.secondTemporary)}</span>`;
      else if(count>2)dots=`<span class="calendar-day__dots"><span class="calendar-day__count${dayMarkers.hasTemporary?' has-temporary':''}">${c.en(count)}</span></span>`;
      btn.innerHTML=`<span class="calendar-day__number">${c.en(Number(value.slice(8,10)))}</span>${label}${dots}`;
      btn.dataset.myfntCellSig=signature;return true;
    },
    // A marker-query completion changes data, not month structure or selection.
    // Reconcile only dates with different visible marker signatures.
    renderMarkers(){
      const started=performance.now();
      try{
        const c=this.cfg,view=c.getViewDate(),grid=c.elements.grid,today=c.isoDate(new Date());
        const key=`${view.getFullYear()}-${view.getMonth()}`;
        if(!this.dayNodes||!this.markerSnapshot||this.markerSnapshot.key!==key||this.markerSnapshot.today!==today||this.markerSnapshot.structureKey!==c.getStructureKey?.()||grid.dataset.calendarReady!=='true')return this.render();
        const previous=this.markerSnapshot,markers=this.collectMarkers(previous.from,previous.to);
        let cells=0,markupWrites=0;
        for(const value of new Set([...previous.markers.keys(),...markers.keys()])){
          const next=markers.get(value);if(this.markerSignature(previous.markers.get(value))===this.markerSignature(next))continue;
          const btn=this.dayNodes.get(value);if(!btn||btn.parentNode!==grid)return this.render();
          cells++;if(this.paintDayMarkup(btn,value,next,today))markupWrites++;
        }
        this.syncSelection();
        this.markerSnapshot={...previous,markers};
        this.lastGridWork=Object.freeze({markupWrites,attributeWrites:0,cells,markerRowsScanned:this.markerRowsScanned,durationMs:Math.round((performance.now()-started)*10)/10});
        this.gridWorkSamples ||= [];this.gridWorkSamples.push(this.lastGridWork);if(this.gridWorkSamples.length>50)this.gridWorkSamples.shift();
      }catch(error){console.warn('[CalendarCore] marker render failed',error);this.render();}
    },

    renderRich() {
      const started=performance.now();
      const c = this.cfg, viewDate = c.getViewDate();
      const year = viewDate.getFullYear(), month = viewDate.getMonth();
      const heading = c.en(`${c.monthNames[month]} · ${String(month + 1).padStart(2, "0")} · ${year}`);
      if(c.elements.title.textContent!==heading)c.elements.title.textContent=heading;
      const grid = c.elements.grid;
      const first = new Date(year, month, 1);
      const saturdayIndex = (first.getDay() + 1) % 7;
      const start = new Date(year, month, 1 - saturdayIndex);
      const todayIso = c.isoDate(new Date());
      const last = new Date(start.getFullYear(),start.getMonth(),start.getDate()+41);
      const firstVisible=c.isoDate(start),lastVisible=c.isoDate(last);
      const markers=this.collectMarkers(firstVisible,lastVisible);
      const slots = Array.from(grid.children).filter(el => el.matches?.("button.calendar-day"));
      const frag = document.createDocumentFragment();
      // RC14: keep the same 42 button nodes and avoid rewriting identical cell markup.
      // Reducing DOM writes also preserves touch targets through finance/card updates.
      let markupWrites=0,attributeWrites=0;
      const dayNodes=new Map();let selectedNode=null;
      for (let i = 0; i < 42; i++) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        const value = c.isoDate(d), dayMarkers = markers.get(value);
        const btn = slots[i] || document.createElement("button");
        const selected=value===c.getSelectedDate();
        const cls='calendar-day'+(d.getMonth()!==month?' is-outside':'')
          +(value===todayIso?' is-today':'')+(selected?' is-selected':'')
          +(c.isSpecialDate(value)?' is-special':'')+(c.isSeasonDate?.(value)?' is-season':'');
        if(btn.type!=='button')btn.type='button';
        if(btn.className!==cls){btn.className=cls;attributeWrites++;}
        if(btn.dataset.date!==value){btn.dataset.date=value;attributeWrites++;}
        const ariaLabel=`عرض حجوزات ${value}`,ariaSelected=selected?'true':'false';
        if(btn.getAttribute('aria-label')!==ariaLabel){btn.setAttribute('aria-label',ariaLabel);attributeWrites++;}
        if(btn.getAttribute('role')!=='gridcell'){btn.setAttribute('role','gridcell');attributeWrites++;}
        if(btn.getAttribute('aria-selected')!==ariaSelected){btn.setAttribute('aria-selected',ariaSelected);attributeWrites++;}
        // The class above handles selection; only date, count, and the temporary
        // flags affect the cell's inner markup. No innerHTML writes on unchanged data.
        if(this.paintDayMarkup(btn,value,dayMarkers,todayIso))markupWrites++;
        dayNodes.set(value,btn);if(selected)selectedNode=btn;
        if(!btn.isConnected) frag.appendChild(btn);
      }
      if(frag.childNodes.length) grid.appendChild(frag);
      this.dayNodes=dayNodes;this.selectedNode=selectedNode;
      this.markerSnapshot={key:`${year}-${month}`,today:todayIso,from:firstVisible,to:lastVisible,markers,structureKey:c.getStructureKey?.()};
      grid.dataset.calendarReady = "true";
      // Bounded telemetry with counts only; no customer information is recorded.
      this.lastGridWork=Object.freeze({markupWrites,attributeWrites,cells:42,markerRowsScanned:this.markerRowsScanned,durationMs:Math.round((performance.now()-started)*10)/10});
      this.gridWorkSamples ||= [];this.gridWorkSamples.push(this.lastGridWork);if(this.gridWorkSamples.length>50)this.gridWorkSamples.shift();
    },

    renderFallback() {
      const c = this.cfg, d = c.getViewDate();
      const year = d.getFullYear(), month = d.getMonth();
      c.elements.title.textContent = c.en(`${c.monthNames[month]} · ${String(month + 1).padStart(2, "0")} · ${year}`);
      const days = new Date(year, month + 1, 0).getDate();
      const first = new Date(year, month, 1), offset = (first.getDay() + 1) % 7;
      const grid = c.elements.grid;
      const saturdayStart = new Date(year, month, 1-offset);
      const existing=Array.from(grid.children).filter(el=>el.matches?.('button.calendar-day'));
      const fragment=document.createDocumentFragment();
      for(let i=0;i<42;i++){
        const date=new Date(saturdayStart);date.setDate(saturdayStart.getDate()+i);
        const value=c.isoDate(date),btn=existing[i]||document.createElement('button');
        const selected=value===c.getSelectedDate();
        const cls='calendar-day'+(date.getMonth()!==month?' is-outside':'')+(selected?' is-selected':'');
        if(btn.type!=='button')btn.type='button';
        if(btn.className!==cls)btn.className=cls;
        if(btn.dataset.date!==value)btn.dataset.date=value;
        if(btn.getAttribute('aria-label')!==`عرض حجوزات ${value}`)btn.setAttribute('aria-label',`عرض حجوزات ${value}`);
        if(btn.getAttribute('aria-selected')!==(selected?'true':'false'))btn.setAttribute('aria-selected',selected?'true':'false');
        const signature='fallback|'+value;
        if(btn.dataset.myfntCellSig!==signature){btn.innerHTML=`<span class="calendar-day__number">${c.en(date.getDate())}</span>`;btn.dataset.myfntCellSig=signature;}
        if(!btn.isConnected)fragment.appendChild(btn);
      }
      if(fragment.childNodes.length)grid.appendChild(fragment);
      this.dayNodes=null;this.selectedNode=null;this.markerSnapshot=null;
      grid.dataset.calendarReady = "fallback";
    },

    syncSelection() {
      if (!this.cfg) return;
      const selectedDate = this.cfg.getSelectedDate();
      const grid=this.cfg.elements.grid;
      const apply=(day,selected)=>{if(!day)return;if(day.classList.contains("is-selected")!==selected)day.classList.toggle("is-selected",selected);const value=selected?"true":"false";if(day.getAttribute("aria-selected")!==value)day.setAttribute("aria-selected",value);};
      const next=this.dayNodes?.get(selectedDate)||null,previous=this.selectedNode;
      if(!this.dayNodes||(previous&&previous.parentNode!==grid)||(next&&next.parentNode!==grid)){
        this.dayNodes=new Map();this.selectedNode=null;
        grid.querySelectorAll(".calendar-day[data-date]").forEach(day=>{this.dayNodes.set(day.dataset.date,day);const selected=day.dataset.date===selectedDate;apply(day,selected);if(selected)this.selectedNode=day;});return;
      }
      if(previous!==next)apply(previous,false);apply(next,true);this.selectedNode=next;
    },

    animateMonth(direction=0) {
      const grid=this.cfg?.elements?.grid; if(!grid||typeof grid.animate!=="function"||window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)return;
      try{grid.animate([{opacity:.58},{opacity:1}],{duration:170,easing:"cubic-bezier(.2,.8,.2,1)"});}catch{}
    },

    moveMonth(delta) {
      const c = this.cfg, current = c.getViewDate();
      const next = new Date(current.getFullYear(), current.getMonth() + delta, 1);
      c.setViewDate(next); c.setSelectedDate("");
      this.setCollapsed(false);
      this.render(); c.onMonthChanged?.(next);
    },

    selectDate(value) {
      const c = this.cfg, d = c.parseIso(value), current = c.getViewDate();
      const changed = d.getFullYear() !== current.getFullYear() || d.getMonth() !== current.getMonth();
      const isSame=value===c.getSelectedDate();
      c.setSelectedDate(isSame?"":value);
      if (changed) { c.setViewDate(new Date(d.getFullYear(), d.getMonth(), 1)); this.render(); }
      else this.syncSelection();
      c.onDateSelected?.(isSame?"":value, changed);
    },

    goToday() {
      const c = this.cfg, d = new Date();
      c.setViewDate(new Date(d.getFullYear(), d.getMonth(), 1)); c.setSelectedDate("");
      this.setCollapsed(false);
      this.animateMonth(0); this.render(); c.onToday?.();
    }
  };
  window.OzanCalendar = core;
  function bootstrapStandalone(){
    if(core.cfg) return;
    const grid=document.getElementById("calendarGrid"),card=document.getElementById("calendarCard"),title=document.getElementById("monthTitle");
    if(!grid||!card||!title) return;
    let viewDate=new Date(new Date().getFullYear(),new Date().getMonth(),1);
    let selectedDate="";
    const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    const parse=v=>{const [y,m,d]=String(v).split("-").map(Number);return new Date(y,m-1,d);};
    try{
      core.init({
        elements:{grid,card,title,prevBtn:document.getElementById("prevMonthBtn"),nextBtn:document.getElementById("nextMonthBtn"),todayBtn:document.getElementById("todayBtn"),foldHandle:document.getElementById("calendarFoldHandle")},
        getViewDate:()=>viewDate,setViewDate:v=>{viewDate=v;},getSelectedDate:()=>selectedDate,setSelectedDate:v=>{selectedDate=v;},
        getBookings:()=>[],isSpecialDate:()=>false,isSeasonDate:()=>false,isCollapsed:()=>document.body.classList.contains("calendar-collapsed"),setCollapsed:v=>document.body.classList.toggle("calendar-collapsed",Boolean(v)),monthNames:["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"],
        en:v=>String(v).replace(/[٠-٩]/g,d=>"0123456789"["٠١٢٣٤٥٦٧٨٩".indexOf(d)]).replace(/[۰-۹]/g,d=>"0123456789"["۰۱۲۳۴۵۶۷۸۹".indexOf(d)]),isoDate:iso,parseIso:parse
      });
      document.documentElement.dataset.calendarCore="standalone";
    }catch(error){console.error("[CalendarCore] standalone bootstrap failed",error);}
  }
  window.MyfntEarlyCalendarStart = bootstrapStandalone;
  // The calendar markup precedes this script: paint its 42 cells immediately,
  // without waiting for the remaining scripts and network-dependent assets.
  if(document.getElementById("calendarGrid") && document.getElementById("monthTitle")) bootstrapStandalone();
  else if(document.readyState === "loading") document.addEventListener("DOMContentLoaded",bootstrapStandalone,{once:true});
  else bootstrapStandalone();
})();
