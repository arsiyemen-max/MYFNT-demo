/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: تعبئة حالة الواجهة من السجلات المحلية والمصالحة.
 * الدوال الأساسية الموجودة: `recoverJournal`، `mutateList`، `pkgFrom`، `customerFrom`، `bookingFrom`.
 * نقطة التكامل: `__myfntFinancialReconciliation`، `__myfntBookingsRevision`، `MyfntHydration`.
 * آلية العمل والأداء: التحميل الجزئي قد لا يغطي كل التاريخ؛ لا تستنتج الإجمالي من state الجزئية.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.10.7 Step 21C4 — IndexedDB -> in-memory UI hydration bridge.
 * Remote/pull data is applied silently to the current legacy UI state without creating a new push command.
 * This file is transitional and can be removed once the UI reads repositories directly.
 */
'use strict';
(()=>{
 const JOURNAL_KEY='ozan.hydration.journal.v1'; // obsolete compatibility key, removed on startup
 const FINANCE_NOTES_KEY='ozan.finance.customers.v1';
 let running=null,rerun=false,bound=false,lastFinancialWarning='',lastIncompleteEvidence='',lastPublishedOwner='',queuedOptions=null,activeOptions=null,committedEpoch=0;
 const clone=v=>JSON.parse(JSON.stringify(v));
 const ms=(v,fallback=0)=>{const n=Date.parse(v||'');return Number.isFinite(n)?n:Number(fallback||0);};
 const money=v=>Number(v||0)/100;
 const legacyId=row=>String(row?.legacy_id||row?.id||'');
 const time=v=>{if(!v)return '';const m=String(v).match(/(?:T|^)(\d{2}:\d{2})/);return m?m[1]:String(v).slice(0,5);};
 function recoverJournal(){try{safeStorage.remove(JOURNAL_KEY);}catch{}return true;}
 function mutateList(current,next){
  // RC152-C: keep the array stable when IDs and order are unchanged.
  // RC156: preserve unchanged fields and nested values when publishing the committed snapshot.
  if(current!==next&&current.length===next.length){
   const seen=new Set();let stable=true;
   for(let i=0;i<next.length;i++){
    const id=String(current[i].id);
    if(id!==String(next[i].id)||seen.has(id)){stable=false;break;}
    seen.add(id);
   }
   if(stable){
    for(let i=0;i<next.length;i++){
     const prev=current[i],item=next[i];
     for(const k of Object.keys(prev))if(!Object.hasOwn(item,k))delete prev[k];
     for(const k of Object.keys(item))if(!Object.hasOwn(prev,k)||!sameData(prev[k],item[k]))prev[k]=item[k];
    }
    return current;
   }
  }
  // Structural changes (add/remove/reorder/duplicate) retain the original path.
  const old=new Map(),out=[];
  for(const x of current||[])old.set(String(x.id),x);
  for(const item of next){const prev=old.get(String(item.id));if(prev){for(const k of Object.keys(prev))if(!Object.hasOwn(item,k))delete prev[k];for(const k of Object.keys(item))if(!Object.hasOwn(prev,k)||!sameData(prev[k],item[k]))prev[k]=item[k];out.push(prev);}else out.push(item);}
  current.length=out.length;
  for(let i=0;i<out.length;i++)current[i]=out[i];
  return current;
 }
 function pkgFrom(row){
  const mapped=window.MyfntMappers?.package?.fromRow?.(row);if(mapped)return mapped;
  const raw=row.legacy_raw&&typeof row.legacy_raw==='object'?clone(row.legacy_raw):{};
  return {...raw,id:legacyId(row),name:row.name||raw.name||'باقة',icon:row.icon||raw.icon||'fa-star',
   price:money(row.regular_price_minor),seasonPrice:money(row.season_price_minor),deposit:money(row.default_deposit_minor),
   status:row.status==='hidden'?'hidden':'active',allowDoubleBooking:!!row.allow_double_booking,allowDiscount:row.allow_discount!==false,
   builtIn:row.built_in_local??raw.builtIn??/^p[1-5]$/.test(legacyId(row)),version:Number(row.package_version||raw.version||1)};
 }
 function customerFrom(row){
  const mapped=window.MyfntMappers?.customer?.fromRow?.(row);if(mapped)return mapped;
  return {id:legacyId(row),customerNo:String(row.customer_no||''),name:String(row.name||'').trim(),phone:String(row.phone_e164||''),
   address:String(row.address||''),createdAt:ms(row.created_at||row.local_created_at),updatedAt:ms(row.updated_at||row.local_updated_at)};
 }
 function bookingFrom(row,detail,customers,packages){
  const mapped=window.MyfntMappers?.booking?.fromRows?.(row,detail,{customersByUuid:customers,packagesByUuid:packages,syncStatus:Number(row.server_version||0)>0?'synced':'local'});if(mapped)return mapped;
  const raw=row.legacy_raw&&typeof row.legacy_raw==='object'?clone(row.legacy_raw):{};
  const c=customers.get(String(row.customer_id||'')),p=detail?.package_id?packages.get(String(detail.package_id)):null;
  const status=row.status==='archived'?'archived':row.status==='cancelled'?'cancelled':row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed';
  const id=legacyId(row),created=ms(row.local_created_at||row.created_at),updated=ms(row.local_updated_at||row.updated_at);
  const next={...raw,id,bookingNo:String(row.booking_no||raw.bookingNo||''),customerId:c?.id||raw.customerId||'',
   name:String(c?.name??(detail?.customer_name_snapshot||row.customer_name_snapshot||raw.name||'')).trim(),phone:String(c?.phone??(detail?.customer_phone_snapshot||row.customer_phone_snapshot||raw.phone||'')),
   address:String(detail?.address_snapshot||c?.address||raw.address||''),date:String(row.event_date||raw.date||''),
   type:String(detail?.package_name_snapshot||p?.name||raw.type||'مناسبة خاصة'),packageId:p?.id||raw.packageId||'',status,
   hasTime:Boolean(row.starts_at||row.ends_at),timeFrom:time(row.starts_at)||raw.timeFrom||'09:00',timeTo:time(row.ends_at)||raw.timeTo||'21:00',
   amount:detail?money(detail.agreed_total_minor):Number(raw.amount||0),notes:String(detail?.description??raw.notes??''),currency:String(detail?.currency||raw.currency||'YER'),
   temporaryExpiresAt:row.temporary_expires_at?ms(row.temporary_expires_at):Number(raw.temporaryExpiresAt||0),depositPending:status==='pending'&&Number(detail?.deposit_minor_snapshot||0)>0,
   depositRequired:detail?money(detail.deposit_minor_snapshot):Number(raw.depositRequired||0),serverVersion:Number(row.server_version??row.version??raw.serverVersion??0),syncStatus:Number(row.server_version||0)>0?'synced':'local',
   createdById:row.created_by_id||raw.createdById||'',createdBy:row.created_by_name||raw.createdBy||'مستخدم',updatedById:row.updated_by_id||raw.updatedById||row.created_by_id||'',updatedBy:row.updated_by_name||raw.updatedBy||row.created_by_name||'مستخدم',createdAt:created,updatedAt:updated};
  if(detail){next.pricingSnapshot={...(raw.pricingSnapshot||{}),packageId:next.packageId,packageName:next.type,listPrice:money(detail.package_price_minor_snapshot),
   depositRequired:money(detail.deposit_minor_snapshot),currency:next.currency,source:detail.legacy_snapshot_unverified?'server-legacy-unverified':'server',effectiveAt:updated};
   const adjustments=[];if(Number(detail.discount_minor)>0)adjustments.push({kind:'discount',value:money(detail.discount_minor),reason:detail.adjustment_reason||'',at:updated});
   if(Number(detail.surcharge_minor)>0)adjustments.push({kind:'add',value:money(detail.surcharge_minor),reason:detail.adjustment_reason||'',at:updated});
   if(adjustments.length)next.adjustments=adjustments;
  }
  return normalizeBooking(next)||null;
 }
 function receiptFrom(row,bookingByUuid,customerByUuid){
  const mapped=window.MyfntMappers?.payment?.fromRow?.(row,{bookingByUuid,customerByUuid});if(mapped)return mapped;
  const raw=row.legacy_raw&&typeof row.legacy_raw==='object'?clone(row.legacy_raw):{},b=bookingByUuid.get(String(row.booking_id||'')),c=customerByUuid.get(String(row.customer_id||''));
  return {...raw,id:legacyId(row),receiptNo:String(row.receipt_no||raw.receiptNo||legacyId(row)),movementNo:String(row.movement_no||raw.movementNo||''),bookingId:b?.id||raw.bookingId||'',customerId:c?.id||raw.customerId||'',
   direction:row.direction==='out'?'out':'in',amount:money(row.amount_minor),currency:String(row.currency||raw.currency||'YER'),method:row.payment_method||raw.method||'cash',
   reference:row.external_reference||raw.reference||'',note:row.memo??raw.note??'',tag:row.tag??raw.tag??'',tagCode:row.tag_code||raw.tagCode||'',date:String(row.posted_at||raw.date||'').slice(0,10),
   status:row.status==='reversed'?'voided':'active',voidReason:row.reversal_reason||raw.voidReason||'',createdById:row.created_by_id||raw.createdById||'',createdBy:row.created_by_name||row.edited_by_name_snapshot||raw.createdBy||'مستخدم',editedById:row.edited_by_id||raw.editedById||'',editedByName:row.edited_by_name_snapshot||raw.editedByName||'',createdAt:ms(row.posted_at||raw.createdAt),updatedAt:ms(row.updated_at||row.posted_at||raw.updatedAt)};
 }
 function specialFrom(row){
  // فك pattern_json مع الاحتفاظ بالتوافق مع سجلات single القديمة عند الاستعادة.
  return window.MyfntMappers.calendarBlock.fromRow(row);
 }
 function alertFrom(row){const raw=row.legacy_raw&&typeof row.legacy_raw==='object'?clone(row.legacy_raw):{};return {...raw,id:legacyId(row),name:row.name||raw.name||legacyId(row),trigger:row.event_code||raw.trigger||'',when:row.when_kind||raw.when||'before',unit:row.interval_unit||raw.unit||'days',value:Number(row.interval_value||raw.value||0),recipient:row.recipient_kind==='customer'?'client':row.recipient_kind==='both'?'both':'staff',channels:Array.isArray(row.channels)?row.channels:raw.channels||['inApp'],clientMessage:row.customer_template||raw.clientMessage||'',staffMessage:row.staff_template||raw.staffMessage||'',priority:row.priority||raw.priority||'normal',enabled:row.enabled!==false};}
 function cleanupLegacyDomainStorage(tables){
  // Step 21G: large booking/payment/customer JSON blobs are obsolete after IndexedDB
  // hydration. Remove them only when the normalized table proves a durable copy exists
  // (or the legacy value is already empty), never when it could be the only surviving copy.
  const pairs=[['ozan.bookings.v1','bookings'],['ozan.receipts.v1','payments'],['ozan.customers.directory.v1','customers']];
  for(const [key,table] of pairs){
   try{const scoped=window.OzanScope?.scopedKey?.(key)||key,raw=localStorage.getItem(scoped);if(raw==null)continue;
    let empty=false;try{const parsed=JSON.parse(raw);empty=Array.isArray(parsed)&&parsed.length===0;}catch{}
    if((tables?.[table]?.length||0)>0||empty)localStorage.removeItem(scoped);
   }catch(error){console.warn('[Myfnt legacy storage cleanup]',key,error?.name||error);}
  }
 }
 function mergeSettings(base,setting,company,alerts){
  const next=setting?.profile_snapshot&&typeof setting.profile_snapshot==='object'&&!Array.isArray(setting.profile_snapshot)?{...clone(base),...clone(setting.profile_snapshot),company:{...clone(base.company||{}),...clone(setting.profile_snapshot.company||{})},preferences:{...clone(base.preferences||{}),...clone(setting.profile_snapshot.preferences||{})},bookingUi:{...clone(base.bookingUi||{}),...clone(setting.profile_snapshot.bookingUi||{})},season:{...clone(base.season||{}),...clone(setting.profile_snapshot.season||{})}}:clone(base);if(setting){
   next.preferences={...next.preferences,currency:setting.currency||next.preferences.currency,calendar:setting.calendar_kind||next.preferences.calendar,language:setting.language_tag||next.preferences.language,syncMode:setting.sync_mode||next.preferences.syncMode};
   next.company={...next.company,notifyTime:setting.preferred_notification_time||next.company.notifyTime};
   next.bookingUi={...next.bookingUi,requireExactDeposit:setting.deposit_policy==null?next.bookingUi.requireExactDeposit:setting.deposit_policy==='minimum',allowBookingOverpayment:setting.allow_booking_overpayment==null?next.bookingUi.allowBookingOverpayment:!!setting.allow_booking_overpayment,allowReceiptOverRemaining:setting.allow_receipt_over_remaining==null?next.bookingUi.allowReceiptOverRemaining:!!setting.allow_receipt_over_remaining,showAddress:setting.show_location_field==null?next.bookingUi.showAddress:!!setting.show_location_field,requiredFields:{...next.bookingUi.requiredFields,...(setting.required_fields||{})}};
   const year=new Date().getFullYear(),toDate=mmdd=>/^\d{2}-\d{2}$/.test(String(mmdd||''))?`${year}-${mmdd}`:'';
   next.season={...next.season,enabled:setting.season_enabled==null?next.season.enabled:setting.season_enabled!==false,name:setting.season_name||next.season.name,start:toDate(setting.season_start_mmdd)||next.season.start,end:toDate(setting.season_end_mmdd)||next.season.end};
   if(Array.isArray(setting.reminder_days)&&setting.reminder_days.length)next.reminders=setting.reminder_days.map(Number);if(setting.communication_policy&&typeof setting.communication_policy==='object')next.communication={...(next.communication||{}),...clone(setting.communication_policy)};
  }
  if(setting){const cats=setting.profile_snapshot?.productCategories;if(cats&&typeof cats==='object'&&!Array.isArray(cats))next.productCategories=clone(cats);else delete next.productCategories;const ui=setting.profile_snapshot?.catalogUi;if(ui&&typeof ui.products==='boolean'&&typeof ui.addons==='boolean')next.catalogUi={products:ui.products,addons:ui.addons};else delete next.catalogUi;}
  if(company)next.company={...next.company,...(company.logo_object_key?{logo:company.logo_object_key}:{}),name:company.name||next.company.name,description:company.description??next.company.description,addresses:company.address??next.company.addresses,phone:company.phone_1??next.company.phone,phone2:company.phone_2??next.company.phone2,sms:company.sms_phone??next.company.sms,whatsapp:company.whatsapp_phone??next.company.whatsapp,terms:company.booking_receipt_terms??next.company.terms,receiptNotes:company.receipt_notes??next.company.receiptNotes};
  if(alerts)next.alertTemplates=alerts;return next;
 }
 // RC142: compare integer minor units from the canonical rows, not UI aliases or floats.
 // RC175: per-booking ledger memo, rebuilt from fresh transaction rows every cycle.
 // Exact ordered policy inputs, never trust a server checkpoint or previous paid_minor.
 let ledgerMemo=null;
 function reconcileLedger(bookings,payments,policy,owner){
  const ids=new Set(bookings.map(b=>String(b.id))),paid=new Map(),groups=new Map();
  let reused=0,recomputed=0;
  const eligible=Boolean(owner&&typeof policy.bookingLedgerInputs==='function'&&payments.length<=6000&&bookings.length<=4000);
  if(!eligible){ledgerMemo=null;for(const p of payments){const id=String(p.booking_id||'');if(!ids.has(id)||['voided','reversed'].includes(p.status))continue;
    const delta=policy.bookingDeltaMinor(p),next=(paid.get(id)||0)+delta;if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(next))throw Error('مجموع مدفوع الحجز خارج حدود الدقة.');paid.set(id,next);}
   return {paid,reused:0,recomputed:paid.size};}
  const old=ledgerMemo?.owner===owner&&ledgerMemo.policy===policy&&ledgerMemo.delta===policy.bookingDeltaMinor&&ledgerMemo.key===policy.bookingLedgerInputs?ledgerMemo.groups:null;
  ledgerMemo=null; // do not retain an earlier proof if a new ledger fails validation
  for(const p of payments){const id=String(p.booking_id||'');if(!ids.has(id)||['voided','reversed'].includes(p.status))continue;
   let g=groups.get(id);if(!g){g={rows:[],inputs:[]};groups.set(id,g);}g.rows.push(p);g.inputs.push(policy.bookingLedgerInputs(p));}
  const nextGroups=new Map();
  for(const [id,g] of groups){const prev=old?.get(id);let total=0;
   if(prev&&sameData(prev.inputs,g.inputs)){total=prev.total;reused++;}
   else{for(const p of g.rows){const delta=policy.bookingDeltaMinor(p);total+=delta;if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(total))throw Error('مجموع مدفوع الحجز خارج حدود الدقة.');}recomputed++;}
   if(total<0)throw Error('رصيد سندات الحجز سالب؛ تحتاج البيانات إلى مصالحة.');
   paid.set(id,total);nextGroups.set(id,{inputs:g.inputs,total});
  }
  ledgerMemo={owner,policy,delta:policy.bookingDeltaMinor,key:policy.bookingLedgerInputs,groups:nextGroups};
  return {paid,reused,recomputed};
 }
 function financialSnapshotCheck(bookings,payments,queue,bootstrap,policy,evidence=null,owner=''){
  const ledger=reconcileLedger(bookings,payments,policy,owner),paid=ledger.paid,issues=[],checkpointIssues=[];let missingCheckpoints=0,issueCount=0,checkpointCount=0,checkedCheckpoints=0,matchedCheckpoints=0;
  for(const b of bookings){const expected=paid.get(String(b.id))||0;
   if(expected<0)throw Error('رصيد سندات الحجز سالب؛ تحتاج البيانات إلى مصالحة.');
   const validCheckpoint=Number.isSafeInteger(b.remote_paid_minor)&&b.remote_paid_minor>=0&&/^\d+$/.test(String(b.remote_financial_sequence??''))&&BigInt(b.remote_financial_sequence)>0n;
   const localMismatch=!Number.isSafeInteger(b.paid_minor)||b.paid_minor!==expected,remoteMismatch=validCheckpoint&&b.remote_paid_minor!==expected;
   // RC152-B: count every mismatch; materialize only the diagnostic samples already exposed by the report.
   if(localMismatch)issueCount++;if(remoteMismatch)checkpointCount++;
   if((localMismatch&&issues.length<100)||(remoteMismatch&&checkpointIssues.length<100)){
    const issue={bookingId:String(b.legacy_id||b.id),storedMinor:b.paid_minor??null,ledgerMinor:expected,serverCheckpointMinor:b.remote_paid_minor??null,checkpointSequence:b.remote_financial_sequence??null};
    if(localMismatch&&issues.length<100)issues.push(issue);if(remoteMismatch&&checkpointIssues.length<100)checkpointIssues.push(issue);
   }
   if(!validCheckpoint)missingCheckpoints++;else{checkedCheckpoints++;if(!remoteMismatch)matchedCheckpoints++;}
  }
  const pendingCount=Array.isArray(queue)?queue.length:0;
  const pending=(Array.isArray(queue)?queue.slice(0,100):[]).map(q=>({type:String(q.entity_type),status:String(q.status),code:String(q.last_error_code||'')}));
  const ready=(evidence?evidence.available!==false&&evidence.ready===true:bootstrap?.workingReady===true)&&Array.isArray(queue),deferred=Number(evidence?.deferred||0);
  const status=evidence?.available===false?'UNVERIFIED_EVIDENCE_UNAVAILABLE':!ready?'UNVERIFIED_INCOMPLETE_SNAPSHOT':deferred?'UNVERIFIED_DEFERRED_FINANCIAL':issueCount?'LOCAL_LEDGER_MISMATCH':pendingCount?'UNVERIFIED_DURING_PENDING_SYNC':checkpointCount?'SERVER_CHECKPOINT_MISMATCH':!bookings.length?'UNVERIFIED_NO_BOOKINGS':missingCheckpoints?'LOCAL_MATCH_NO_CHECKPOINT':'LOCAL_CHECKPOINT_MATCH';
  return {paid,ledgerWork:{reused:ledger.reused,recomputed:ledger.recomputed},report:{count:issueCount,checkpointCount,checkedBookings:bookings.length,checkedPayments:payments.length,checkedCheckpoints,matchedCheckpoints,missingCheckpoints,deferredFinancial:deferred,evidenceAvailable:evidence?.available!==false,evidenceError:evidence?.error??null,pullCursor:evidence?.cursor??null,status,pendingFinancialCommands:pending,issues,checkpointIssues}};
 }
 // RC153-E: compare the mapped UI snapshot, not server receipt claims alone.
 // Preserve the conservative full path for changed settings, relations, order,
 // unknown scopes, cold startup, or another request waiting during hydration.
 function sameData(a,b){
  if(Object.is(a,b))return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)&&a.length!==b.length)return false;
  if(!Array.isArray(a)&&(Object.getPrototypeOf(a)!==Object.prototype||Object.getPrototypeOf(b)!==Object.prototype))return false;
  const keys=Object.keys(a);if(keys.length!==Object.keys(b).length)return false;
  return keys.every(k=>Object.hasOwn(b,k)&&sameData(a[k],b[k]));
 }
 function metadataPublishPlan(scope,owner,previousOwner,current,next){
  if(!scope||scope.owner!==owner||previousOwner!==owner||!Array.isArray(scope.dates)||!scope.dates.length||scope.dates.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)))return null;
  for(const key of ['packages','receipts','specialDays','customers','settings'])if(!sameData(current[key],next[key]))return null;
  if(current.bookings.length!==next.bookings.length)return null;
  const dates=new Set(scope.dates),updates=[];
  for(let i=0;i<next.bookings.length;i++){
   const a=current.bookings[i],b=next.bookings[i];if(!a||!b||a.id!==b.id)return null;
   if(sameData(a,b))continue;
   if(!dates.has(b.date))return null;
   const {serverVersion:av,syncStatus:as,...oldFields}=a,{serverVersion:bv,syncStatus:bs,...newFields}=b;
   if(!sameData(oldFields,newFields))return null;
   updates.push({target:a,next:b});
  }
  return {dates:[...dates],updates};
 }
 // RC157: use a scope emitted by a committed Pull transaction, not inferred from RAM.
 // Booking and linked-payment pages qualify only when every projected change is in scope.
 function pullPublishPlan(scope,owner,previousOwner,current,next,diagnose=()=>{}){
  const reject=code=>{diagnose(code);return null;};
  if(!scope)return reject('scope-missing');
  if(scope.owner!==owner||previousOwner!==owner)return reject('scope-owner');
  if(!Array.isArray(scope.dates)||(!scope.dates.length&&!scope.customers?.length)||scope.dates.some(d=>!validScopeDate(d)))return reject('scope-dates');
  for(const k of ['packages','specialDays','settings'])if(!sameData(current[k],next[k]))return reject('projection-'+k);
  const customersChanged=!sameData(current.customers,next.customers);
  if(customersChanged){
   const allowed=new Set(Array.isArray(scope.customers)?scope.customers.map(String):[]);
   const before=new Map(current.customers.map(c=>[String(c.id),c])),after=new Map(next.customers.map(c=>[String(c.id),c]));
   if(before.size!==current.customers.length||after.size!==next.customers.length)return reject('duplicate-customers');
   for(const id of new Set([...before.keys(),...after.keys()]))if(!sameData(before.get(id),after.get(id))&&!allowed.has(id))return reject('customer-outside-scope');
  }
  const dates=new Set(scope.dates),old=new Map(current.bookings.map(b=>[String(b.id),b])),fresh=new Map(next.bookings.map(b=>[String(b.id),b]));
  if(old.size!==current.bookings.length||fresh.size!==next.bookings.length)return reject('duplicate-bookings');
  let markers=scope.markers!==false;
  for(const id of new Set([...old.keys(),...fresh.keys()])){const a=old.get(id),b=fresh.get(id);if(sameData(a,b))continue;if((a&&!dates.has(a.date))||(b&&!dates.has(b.date)))return reject('booking-outside-scope');
   // Even a narrow durable scope must agree with the UI projection. Unknown scopes stay conservative.
   if(!a||!b||['date','status','confirmation'].some(k=>a[k]!==b[k]))markers=true;
  }
  const receiptsChanged=!sameData(current.receipts,next.receipts);
  if(receiptsChanged){
   if(scope.payments!==true)return reject('payments-not-declared');
   const before=new Map(current.receipts.map(r=>[String(r.id),r])),after=new Map(next.receipts.map(r=>[String(r.id),r]));
   if(before.size!==current.receipts.length||after.size!==next.receipts.length)return reject('duplicate-receipts');
   const linked=(receipt,bookings)=>{const b=bookings.get(String(receipt.bookingId||''));return Boolean(b&&dates.has(b.date));};
   for(const id of new Set([...before.keys(),...after.keys()])){const a=before.get(id),b=after.get(id);if(sameData(a,b))continue;if((a&&!linked(a,old))||(b&&!linked(b,fresh)))return reject('receipt-outside-scope');}
  }
  return {dates:[...dates],markers,pull:true,receiptsChanged,customersChanged};
 }
 // RC175: recover a narrow invalidation scope when both authoritative reads cover
 // ALL company bookings, customers and payments, not just the working range.
 let completeBaseline=null,projectionBaseline=null;
 // Only UI invalidation, never durable data or financial authority. Both views
 // must cover the same range, the durable pull scope is mandatory, and the
 // final validator compares every projected row. Unknown/global changes fall back.
 function widenWorkingProjection(scope,owner,current,next){
  if(!scope||scope.owner!==owner||!Array.isArray(scope.dates)||scope.dates.some(d=>!validScopeDate(d)))return null;
  if(['packages','specialDays','settings'].some(k=>!sameData(current[k],next[k])))return null;
  const dates=new Set(scope.dates),customers=new Set(scope.customers||[]);let markers=scope.markers!==false,payments=scope.payments===true;
  const maps=rows=>{if(!Array.isArray(rows)||rows.length>6000)return null;const m=new Map(rows.map(r=>[String(r.id||''),r]));return m.size===rows.length&&!m.has('')?m:null;};
  const old=maps(current.bookings),fresh=maps(next.bookings);if(!old||!fresh)return null;
  const addDate=b=>{if(!b)return true;if(!validScopeDate(b.date))return false;dates.add(b.date);return true;};
  const diff=(a,b,fn)=>{if(!a||!b)return false;for(const id of new Set([...a.keys(),...b.keys()]))if(!sameData(a.get(id),b.get(id))&&!fn(a.get(id),b.get(id),id))return false;return true;};
  if(!diff(old,fresh,(a,b)=>{if(!a||!b||['date','status','confirmation'].some(k=>a[k]!==b[k]))markers=true;return addDate(a)&&addDate(b);}))return null;
  if(!diff(maps(current.customers),maps(next.customers),(a,b,id)=>{customers.add(id);return true;}))return null;
  if(!diff(maps(current.receipts),maps(next.receipts),(a,b)=>{payments=true;return (!a||!!old.get(String(a.bookingId||''))&&addDate(old.get(String(a.bookingId))))&&(!b||!!fresh.get(String(b.bookingId||''))&&addDate(fresh.get(String(b.bookingId))));}))return null;
  if(dates.size>256||customers.size>512||!dates.size&&!customers.size)return null;
  return {owner,dates:[...dates],customers:[...customers],markers,payments};
 }
 function completeSnapshot(snap){
  const t=snap?.completeTables||snap?.tables,c=snap?.lazy?.counts,range=snap?.lazy?.range,company=String(snap?.company_id||'');
  if(!company||snap?.lazy?.enabled!==true||!range||!c||typeof structuredClone!=='function')return null;
  const names=['bookings','customers','payments'];let total=0;
  for(const name of names){const rows=t?.[name];if(!Array.isArray(rows)||!Number.isSafeInteger(c[name])||rows.length!==c[name]||new Set(rows.map(r=>r.id)).size!==rows.length||rows.some(r=>!r.id||String(r.company_id)!==company))return null;total+=rows.length;}
  if(total>2400)return null;
  const other=['companies','company_settings','booking_packages','calendar_blocks','alert_rules'];if(other.some(k=>!Array.isArray(t[k]))||total+other.reduce((n,k)=>n+t[k].length,0)>2400)return null;
  return {company,range,tables:Object.fromEntries([...names,...other].map(k=>[k,t[k].slice().sort((a,b)=>String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0)]))};
 }
 function inferCompleteScope(before,after,owner){
  if(!before||!after||before.company!==after.company||!sameData(before.range,after.range))return null;
  const a=before.tables,b=after.tables;
  for(const k of ['companies','company_settings','booking_packages','calendar_blocks','alert_rules'])if(!sameData(a[k],b[k]))return null;
  const dates=new Set(),customers=new Set(),changedCustomers=new Set();let markers=false,payments=false,valid=true;
  const day=r=>{if(!r||typeof r.event_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.event_date))valid=false;else dates.add(r.event_date);};
  const maps=rows=>new Map(rows.map(r=>[String(r.id),r]));
  const oldBookings=maps(a.bookings),newBookings=maps(b.bookings);
  function diffs(old,fresh,fn){for(const id of new Set([...old.keys(),...fresh.keys()])){const x=old.get(id),y=fresh.get(id);if(!sameData(x,y))fn(x,y,id);}}
  diffs(oldBookings,newBookings,(x,y)=>{if(x)day(x);if(y)day(y);if(!x||!y||['event_date','status','confirmation'].some(k=>x[k]!==y[k]))markers=true;});
  diffs(maps(a.customers),maps(b.customers),(x,y,id)=>{changedCustomers.add(id);if(x)customers.add(legacyId(x));if(y)customers.add(legacyId(y));});
  for(const row of [...a.bookings,...b.bookings])if(changedCustomers.has(String(row.customer_id||'')))day(row);
  diffs(maps(a.payments),maps(b.payments),(x,y)=>{payments=true;for(const [r,parents] of [[x,oldBookings],[y,newBookings]])if(r)day(parents.get(String(r.booking_id||'')));});
  if(!valid||dates.size>256)return null;
  if(!dates.size&&!customers.size)return Object.keys(a).every(k=>sameData(a[k],b[k]))?{owner,dates:[],noDomainChange:true}:null;
  return {owner,dates:[...dates],customers:[...customers],markers,payments};
 }
 // RC176: an existing but rejected scope deserves the same independently verified
 // recovery as a missing scope. Never widen from a partial working projection.
 function recoverPublishScope(baseline,complete,owner,revision,epoch,claimed){
  if(!baseline||!complete||baseline.owner!==owner||baseline.revision!==revision||!Number.isSafeInteger(epoch)||!Number.isSafeInteger(baseline.epoch)||epoch<=baseline.epoch)return {scope:null,reason:'baseline-fence-or-coverage'};
  if(claimed&&(claimed.owner!==owner||!Array.isArray(claimed.dates)||(!claimed.dates.length&&!claimed.customers?.length)||claimed.dates.some(d=>!validScopeDate(d))))return {scope:null,reason:'claimed-scope-invalid'};
  const proven=inferCompleteScope(baseline.snapshot,complete,owner);
  if(!proven)return {scope:null,reason:'raw-diff-unproven'};
  if(!claimed)return {scope:proven,reason:''};
  const dates=[...new Set([...claimed.dates,...proven.dates])];
  if(dates.length>256)return {scope:null,reason:'scope-limit'};
  return {scope:{owner,dates,customers:[...new Set([...(Array.isArray(claimed.customers)?claimed.customers.map(String):[]),...(proven.customers||[])])],markers:claimed.markers!==false||proven.markers===true,payments:claimed.payments===true||proven.payments===true},reason:''};
 }
 // ROOT233: raw deltas alone do not describe the complete mapped UI delta.
 // A customer projection, ledger projection, or prior local view can differ outside
 // the raw changed dates. Widen only from both complete same-owner IDB snapshots;
 // never infer a durable write or cursor from the UI. The final publish validator
 // still checks ALL projected changes and the existing full fallback is retained.
 const validScopeDate=d=>typeof d==='string'&&/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d);
 function recoverProjectionScope(proven,before,after,current,next){
  if(!proven||!before||!after||before.company!==after.company||!sameData(before.range,after.range))return null;
  const dates=new Set(proven.dates||[]),customers=new Set(proven.customers||[]);let markers=proven.markers===true,payments=proven.payments===true;
  const maps=(snapshot,table)=>{const rows=snapshot.tables[table]||[],map=new Map();for(const row of rows){const id=legacyId(row);if(!id||map.has(id))return null;map.set(id,row);}return map;};
  const pair=table=>[maps(before,table),maps(after,table)];
  const [oldB,newB]=pair('bookings'),[oldC,newC]=pair('customers'),[oldP,newP]=pair('payments');
  if([oldB,newB,oldC,newC,oldP,newP].some(x=>!x))return null;
  const date=d=>{if(!validScopeDate(d))return false;dates.add(d);return true;};
  const differs=(a,b,fn)=>{const x=new Map(a.map(r=>[String(r.id),r])),y=new Map(b.map(r=>[String(r.id),r]));if(x.size!==a.length||y.size!==b.length||x.has('')||y.has(''))return false;for(const id of new Set([...x.keys(),...y.keys()]))if(!sameData(x.get(id),y.get(id))&&!fn(x.get(id),y.get(id),id))return false;return true;};
  const knownBooking=(r,id,primary,secondary)=>{if(!r)return true;const candidates=[primary.get(id),secondary.get(id)];return candidates.some(x=>x&&x.event_date===r.date)&&date(r.date);};
  if(!differs(current.bookings,next.bookings,(a,b,id)=>{if(!knownBooking(a,id,oldB,newB)||!knownBooking(b,id,newB,oldB))return false;if(!a||!b||['date','status','confirmation'].some(k=>a[k]!==b[k]))markers=true;return true;}))return null;
  if(!differs(current.customers,next.customers,(a,b,id)=>{const x=oldC.get(id),y=newC.get(id);if(!x&&!y)return false;customers.add(id);const uuids=new Set([x?.id,y?.id].filter(Boolean));for(const map of [oldB,newB])for(const row of map.values())if(uuids.has(row.customer_id)&&!date(row.event_date))return false;return true;}))return null;
  // The existing final validator requires linked receipts to be in the working
  // booking projection. Standalone or historical-only receipts stay on full path.
  const receiptParent=(r,id,primary,secondary)=>{if(!r)return true;const bid=String(r.bookingId||'');if(!bid)return false;return [primary.get(id),secondary.get(id)].some(x=>x&&[oldB.get(bid),newB.get(bid)].some(b=>b&&String(b.id)===String(x.booking_id)&&date(b.event_date)));};
  if(!differs(current.receipts,next.receipts,(a,b,id)=>{payments=true;return receiptParent(a,id,oldP,newP)&&receiptParent(b,id,newP,oldP);} ))return null;
  if(dates.size>256||customers.size>512||[...dates].some(d=>!validScopeDate(d)))return null;
  if(!dates.size&&!customers.size){if(proven.noDomainChange&&Object.keys(next).every(k=>sameData(current[k],next[k])))return {...proven,noDomainChange:true};return null;}
  return {owner:proven.owner,dates:[...dates],customers:[...customers],markers,payments};
 }
 let financialReportOwner='',financialReportEpoch=-1;
 function currentFinancialReport(){const s=window.OzanScope?.read?.(),key=JSON.stringify([s?.companyId||'',s?.userId||'',s?.sessionId||'']);return s?.companyId&&s?.userId&&s?.sessionId&&financialReportOwner===key&&financialReportEpoch===committedEpoch&&!window.MyfntTabGuard?.isStale?.()?window.__myfntFinancialReconciliation||null:null;}
 // RC175: bounded optional background job. Latest snapshot wins; never delay a
 // durable save or a first usable frame. A stale job cannot seed any cache.
 let warmJob=null,warmSamples=[];
 function cancelWarm(){if(!warmJob)return;const j=warmJob;warmJob=null;j.cancelled=true;if(j.timer!=null)clearTimeout(j.timer);if(j.idle!=null&&typeof cancelIdleCallback==='function')cancelIdleCallback(j.idle);if(j.frame!=null&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(j.frame);}
 function scheduleWarm(snap,owner,revision,epoch){
  cancelWarm();if(!window.MyfntCalendarSnapshotSeed?.seed)return;
  const first=String(snap?.lazy?.range?.from||'').slice(0,7),view=typeof monthKeyFromDate==='function'?monthKeyFromDate(state.viewDate):'';const [fy,fm]=first.split('-').map(Number),[vy,vm]=view.split('-').map(Number),center=(vy-fy)*12+vm-fm;
  const order=Array.from({length:24},(_,i)=>i);if(Number.isFinite(center))order.sort((a,b)=>Math.abs(a-center)-Math.abs(b-center));order.splice(5);
  const j={cancelled:false,timer:null,idle:null,frame:null,index:0,order,scopes:0,durationMs:0,chunks:0};warmJob=j;
  const valid=()=>warmJob===j&&!j.cancelled&&committedEpoch===epoch&&Number(window.__myfntBookingsRevision||0)===revision&&JSON.stringify([window.OzanScope?.read?.()?.companyId||'',window.OzanScope?.read?.()?.userId||'',window.OzanScope?.read?.()?.sessionId||''])===owner&&!window.MyfntTabGuard?.isStale?.();
  const finish=()=>{if(warmJob!==j)return;warmJob=null;warmSamples.push({owner,kind:'calendar-warm',scopes:j.scopes,chunks:j.chunks,durationMs:Math.round(j.durationMs*10)/10});if(warmSamples.length>20)warmSamples.shift();};
  const run=()=>{if(!valid()||document.hidden){if(warmJob===j)warmJob=null;return;}const start=typeof performance!=='undefined'?performance.now():Date.now();try{for(const index of j.order.slice(j.index,j.index+1))j.scopes+=window.MyfntCalendarSnapshotSeed.seed(snap,owner,revision,{startIndex:index,maxMonths:1})||0;}catch(error){console.warn('[calendar background warm]',error);finish();return;}j.durationMs+=(typeof performance!=='undefined'?performance.now():Date.now())-start;j.chunks++;j.index++;if(j.index>=j.order.length){finish();return;}idle();};
  const idle=()=>{if(!valid()){if(warmJob===j)warmJob=null;return;}if(typeof requestIdleCallback==='function')j.idle=requestIdleCallback(run,{timeout:500});else j.timer=setTimeout(run,16);};
  if(typeof requestAnimationFrame==='function')j.frame=requestAnimationFrame(()=>{if(valid())j.frame=requestAnimationFrame(idle);else if(warmJob===j)warmJob=null;});else j.timer=setTimeout(idle,0);
 }
 function backgroundDiagnostics(){const s=window.OzanScope?.read?.(),owner=JSON.stringify([s?.companyId||'',s?.userId||'',s?.sessionId||'']);return warmSamples.filter(x=>x.owner===owner).map(({owner,...x})=>x);}
 // RC158: merge scopes only when every request is a known remote commit of the same owner.
 function mergeHydrationOptions(a,b){
  if(!a||!b||a.reason!=='remote-pull'||b.reason!=='remote-pull')return {reason:'coalesced-remote'};
  const x=a.pullScope||a.ackScope,y=b.pullScope||b.ackScope;
  if(x&&y&&x.owner!==y.owner)return {reason:'coalesced-remote'};
  if(!x||!y||!Array.isArray(x.dates)||!Array.isArray(y.dates))return {reason:'remote-pull'};
  const scope={owner:x.owner,dates:[...new Set([...x.dates,...y.dates])],markers:Boolean((a.pullScope&&x.markers!==false)||(b.pullScope&&y.markers!==false)),payments:Boolean((a.pullScope&&x.payments===true)||(b.pullScope&&y.payments===true)),customers:[...new Set([...(x.customers||[]),...(y.customers||[])])]};
  return {reason:'remote-pull',...(a.pullScope||b.pullScope?{pullScope:scope}:{ackScope:scope})};
 }
 async function hydrate({reason='remote',ackScope=null,pullScope=null}={}){
  const options={reason,ackScope,pullScope};cancelWarm();
  if(running){queuedOptions=mergeHydrationOptions(queuedOptions||activeOptions,options);rerun=true;return running;}
  activeOptions=options;
  const clock=()=>typeof performance!=='undefined'?performance.now():Date.now(),started=clock();
  let phase='identity',phaseAt=started,metricsOwner='',outcome='error',phaseTimes={},fallbackReason='',calendarSeedScopes=0,calendarSeedMs=0,ledgerReused=0,ledgerRecomputed=0,scopeRecovered=false,scopeRejectReason='',scopeRecoveryReason='';
  function mark(next){const now=clock();phaseTimes[phase]=Math.round((now-phaseAt)*10)/10;phase=next;phaseAt=now;}
  running=(async()=>{
   if(window.MyfntFinance?.isRecoveryBlocked?.())throw Error('تأجل تحديث البيانات لأن استرجاع معاملة مالية لم يكتمل.');
   // A clean-start account must have a matching persisted company and owner.
   // This is safe and idempotent; it never clears bookings or overwrites a different owner.
   window.MyfntStartupGate?.phase?.('workspace-identity');
   const session=window.OzanScope?.read?.();
   metricsOwner=JSON.stringify([session?.companyId||'',session?.userId||'',session?.sessionId||'']);
   if(session?.companyId&&session?.userId)await window.MyfntLocal?.ensureWorkspaceIdentity?.({companyId:session.companyId,userId:session.userId});
   // RC165: requests arriving before the readonly snapshot starts are already
   // covered by that snapshot. Absorb their scopes rather than read twice.
   const beforeRead=window.OzanScope?.read?.();
   if(!session?.companyId||!session?.userId||String(session.companyId)!==String(beforeRead?.companyId)||String(session.userId)!==String(beforeRead?.userId)||String(session.sessionId||'')!==String(beforeRead?.sessionId||''))throw Error('WORKSPACE_CHANGED_DURING_HYDRATION');
   if(rerun){const merged=queuedOptions||{reason:'coalesced-remote'};reason=merged.reason;ackScope=merged.ackScope||null;pullScope=merged.pullScope||null;activeOptions={reason,ackScope,pullScope};queuedOptions=null;rerun=false;}
   const revisionAtStart=Number(window.__myfntBookingsRevision||0),committedAtStart=committedEpoch;
   mark('snapshot');window.MyfntStartupGate?.phase?.('local-snapshot');
   const snap=await (window.MyfntPerf?.measure||((name,fn)=>fn()))('local.hydrationSnapshot',()=>window.MyfntLocal?.hydrationSnapshot?.());if(!snap){outcome='no-snapshot';return {changed:false};}
   // RC33: tenant fence. A session may be changed while the asynchronous IndexedDB
   // snapshot is loading. Never publish the old company's booking/financial arrays
   // into the new user's RAM; abort before any mutation and let the next boot load it.
   const currentSession=window.OzanScope?.read?.();
   if(!session?.userId||!session?.companyId||!currentSession?.userId||!currentSession?.companyId||
      String(session.userId)!==String(currentSession.userId)||
      String(session.companyId)!==String(currentSession.companyId)||
      String(session.sessionId||'')!==String(currentSession.sessionId||''))
     throw Error('WORKSPACE_CHANGED_DURING_HYDRATION');

   // A durable local write invalidated the snapshot while it was in flight.
   // Do not overwrite RAM with the older read; the existing rerun will reload it.
   if(Number(window.__myfntBookingsRevision||0)!==revisionAtStart||committedEpoch!==committedAtStart&&!rerun){rerun=true;queuedOptions={reason:'coalesced-remote'};outcome='superseded';return {changed:false,reason:'snapshot-superseded'};}
   if(rerun&&(reason==='remote-pull'||committedEpoch!==committedAtStart)){outcome='superseded';return {changed:false,reason:'snapshot-superseded'};}
   mark('mapDomain');window.MyfntStartupGate?.phase?.('map-domain');
   const t=snap.tables||{},customerByUuid=new Map(),packageByUuid=new Map();
   for(const r of t.customers||[])customerByUuid.set(String(r.id),customerFrom(r));
   for(const r of t.booking_packages||[])packageByUuid.set(String(r.id),pkgFrom(r));
   // جميع تفاصيل الحجز الحديثة مضمنة في bookings؛ تفاصيل النسخ القديمة تحول عند الاستعادة فقط.
   const uiMeta=new Map();for(const row of snap.ui_meta||[])uiMeta.set(String(row.key||''),row.value);
   const bookings=[],bookingByUuid=new Map();for(const r of t.bookings||[]){const b=bookingFrom(r,r,customerByUuid,packageByUuid);if(b){const meta=uiMeta.get(`booking-message:${b.id}`);if(meta&&Array.isArray(meta.attempts))b.manualMessageAttempts=meta.attempts;bookings.push(b);bookingByUuid.set(String(r.id),b);}}
   const keepHydratedPayment=r=>Boolean(r&&r.id);
   const receipts=[];for(const row of t.payments||[]){const r=receiptFrom(row,bookingByUuid,customerByUuid);if(keepHydratedPayment(r))receipts.push(r);}
   // Financial authority: posted booking payments only. Deposits and fines never alter booking paid.
   // Fail closed on unknown canonical classifications instead of displaying a fabricated balance.
   mark('financialLedger');window.MyfntStartupGate?.phase?.('financial-ledger');
   const policy=window.MyfntSecurityDepositPolicy;
   if(!policy?.bookingDeltaMinor)throw Error('محرك تصنيف السندات غير جاهز؛ تم منع عرض رصيد غير موثوق.');
   const check=financialSnapshotCheck(t.bookings||[],t.payments||[],snap.financialQueue,window.MyfntBootstrap?.summary?.(),policy,snap.financialEvidence,metricsOwner);ledgerReused=check.ledgerWork.reused;ledgerRecomputed=check.ledgerWork.recomputed;
   window.__myfntFinancialReconciliation=Object.freeze({checkedAt:new Date().toISOString(),scope:'local_indexeddb',coverage:snap.lazy?.enabled?'working-range':'snapshot',totalCompanyBookings:Number.isSafeInteger(snap.lazy?.counts?.bookings)?snap.lazy.counts.bookings:null,serverVerified:false,...check.report});financialReportOwner=metricsOwner;financialReportEpoch=committedAtStart;
   // Only a local ledger mismatch warrants a local mismatch toast. A checkpoint is not a live server audit.
   const warn=check.report.status==='LOCAL_LEDGER_MISMATCH';
   const signature=warn?String(snap.workspace)+'|'+JSON.stringify(check.report.issues):'';
   if(warn&&signature!==lastFinancialWarning){
     console.warn('[Myfnt financial reconciliation] Stored paid differs from local ledger',window.__myfntFinancialReconciliation);
     try{window.MyfntUnifiedDiagnostics?.record?.('financial-ledger-mismatch','اختلاف بين رصيد الحجز وسنداته المحلية',{count:check.report.count});}catch(error){console.warn('[financial diagnostics]',error?.name);}
     try{window.showToast?.('يوجد اختلاف مالي محلي؛ تحقق من سندات الحجز قبل أي حركة جديدة.','warning');}catch(error){console.warn('[financial notification]',error?.name);}
   }
   lastFinancialWarning=signature;
   const incomplete=check.report.count&&check.report.status!=='LOCAL_LEDGER_MISMATCH'?String(snap.workspace)+'|'+check.report.status+'|'+JSON.stringify(check.report.issues):'';
   if(incomplete&&incomplete!==lastIncompleteEvidence){try{window.MyfntUnifiedDiagnostics?.record?.('financial-audit-incomplete','توجد فروق محلية في لقطة غير مكتملة؛ لم يُعلن فرق مؤكد',{count:check.report.count,status:check.report.status});}catch(error){console.warn('[financial diagnostics]',error?.name);}}lastIncompleteEvidence=incomplete;
   for(const r of t.bookings||[]){const b=bookingByUuid.get(String(r.id));if(b)b.paid=(check.paid.get(String(r.id))||0)/100;}
   const customers=[...customerByUuid.values()].filter(c=>c.id&&c.name),packages=normalizePackages([...packageByUuid.values()],{authoritative:true});
   const special=(t.calendar_blocks||[]).map(specialFrom),alerts=(t.alert_rules||[]).map(alertFrom);
   const settings=mergeSettings(state.settings,(t.company_settings||[])[0],(t.companies||[])[0],alerts.length?alerts:null);
   const notes={};for(const row of t.customers||[])if(String(row.notes||''))notes[legacyId(row)]=String(row.notes);
   // Step 21B: IndexedDB is authoritative for domain data. Hydration updates RAM only;
   // it never recreates full booking/customer/payment arrays in localStorage.
   mark('publish');window.MyfntStartupGate?.phase?.('publish-domain');
   const publishOwner=JSON.stringify([session.companyId||'',session.userId||'',session.sessionId||'']);
   const revisions=window.MyfntBookingCacheRevisions;
   let scoped=null;const complete=completeSnapshot(snap);
   if(reason==='remote-pull'&&!rerun&&revisions?.invalidate&&Number(window.__myfntBookingsRevision||0)===revisionAtStart){
    try{
     const next={bookings,packages,receipts,specialDays:special,customers,settings};
     const diagnose=code=>{scopeRejectReason=code;};
     scoped=metadataPublishPlan(ackScope,publishOwner,lastPublishedOwner,state,next)||pullPublishPlan(pullScope,publishOwner,lastPublishedOwner,state,next,diagnose);
     if(!scoped&&!window.MyfntTabGuard?.isStale?.()&&pullScope&&projectionBaseline?.owner===publishOwner&&projectionBaseline.revision===revisionAtStart&&projectionBaseline.epoch<committedAtStart&&snap.lazy?.range&&sameData(projectionBaseline.range,snap.lazy.range)){
      const candidate=widenWorkingProjection(pullScope,publishOwner,state,next);const plan=candidate&&pullPublishPlan(candidate,publishOwner,lastPublishedOwner,state,next);
      if(plan){scoped=plan;pullScope=candidate;scopeRecovered=true;scopeRecoveryReason='working-projection-accepted';}else if(!candidate)scopeRecoveryReason='working-projection-diff-unproven';
     }
     if(!scoped&&!window.MyfntTabGuard?.isStale?.()){
      const recovered=recoverPublishScope(completeBaseline,complete,publishOwner,revisionAtStart,committedAtStart,pullScope||ackScope);
      scopeRecoveryReason=recovered.reason;
      if(recovered.scope){
       const candidate=recoverProjectionScope(recovered.scope,completeBaseline.snapshot,complete,state,next);
       const plan=!candidate?null:candidate.noDomainChange&&lastPublishedOwner===publishOwner&&Object.keys(next).every(k=>sameData(state[k],next[k]))?{dates:[],updates:[],noop:true}:pullPublishPlan(candidate,publishOwner,lastPublishedOwner,state,next,code=>{scopeRecoveryReason=code;});
       if(plan){scoped=plan;pullScope=candidate;scopeRecovered=true;scopeRecoveryReason='accepted';}else if(!candidate)scopeRecoveryReason='projection-proof-unavailable';
      }
     }
    }catch{scoped=null;scopeRecoveryReason='scope-check-exception';}
   }
   if(!scoped)fallbackReason=reason!=='remote-pull'?'non-pull':!pullScope&&!ackScope?'missing-committed-scope':lastPublishedOwner!==publishOwner?'owner-not-published':'projection-or-scope-mismatch';
   if(scoped?.pull){mutateList(state.bookings,bookings);if(scoped.receiptsChanged)mutateList(state.receipts,receipts);if(scoped.customersChanged)mutateList(state.customers,customers);}
   else if(scoped){
    for(const {target,next} of scoped.updates){for(const k of ['serverVersion','syncStatus']){if(Object.hasOwn(next,k))target[k]=next[k];else delete target[k];}}
   }else{
    mutateList(state.bookings,bookings);mutateList(state.packages,packages);mutateList(state.receipts,receipts);mutateList(state.specialDays,special);mutateList(state.customers,customers);state.settings=settings;
   }
   cleanupLegacyDomainStorage(t);
   // Step 21B.1: hydration mutates the existing bookings array in place so repository
   // references remain stable. Explicitly advance the revision so month/query caches
   // cannot retain the pre-hydration empty result rendered during shell startup.
   if(scoped&&!scoped.noop&&scoped.dates.length)revisions.invalidate({dates:scoped.dates,markers:scoped.markers===true,owner:publishOwner});
   else if(!scoped)window.__myfntBookingsRevision=(window.__myfntBookingsRevision||0)+1;
   lastPublishedOwner=publishOwner;
   const publishedRevision=Number(window.__myfntBookingsRevision||0);
   completeBaseline=null;projectionBaseline=null;
   if(snap.lazy?.range&&!rerun&&committedEpoch===committedAtStart){try{projectionBaseline={owner:publishOwner,revision:publishedRevision,epoch:committedAtStart,range:structuredClone(snap.lazy.range)};}catch{}}
   if(complete&&!rerun&&committedEpoch===committedAtStart){try{completeBaseline={owner:publishOwner,revision:publishedRevision,epoch:committedAtStart,snapshot:structuredClone(complete)};}catch{}}
   // Seed the visible grid only; warming all remaining months is optional background work.
   if(!rerun&&committedEpoch===committedAtStart){const seedStart=clock();try{calendarSeedScopes=window.MyfntCalendarSnapshotSeed?.seed?.(snap,publishOwner,publishedRevision,{visibleOnly:true})||0;}catch(error){console.warn('[calendar visible seed]',error);}finally{calendarSeedMs=Math.round((clock()-seedStart)*10)/10;}}
   // RC111: لا تعكس إعادة تهيئة الشركة اختيار الثيم الذي حفظه هذا الجهاز.
   const localAppearance=(()=>{try{return localStorage.getItem('myfnt:theme:device:v1')||window.__myfntDeviceTheme||null;}catch(_){return window.__myfntDeviceTheme||null;}})();
   document.documentElement.dataset.theme=['dark','light'].includes(localAppearance)?localAppearance:state.settings.theme;window.MyfntFinance?.reloadFromHydration?.(notes);
   // UI-only proof: derive readiness from the marker read in the very same
   // IndexedDB snapshot as the settings and packages being published.
   const bootMarker=uiMeta.get('initial-company-bootstrap-v4-audit');
   const bootProjection=bootMarker&&bootMarker.workspace===snap.workspace&&bootMarker.configReady===true&&bootMarker.workingReady===true&&bootMarker.bootstrapId&&bootMarker.manifestRevision?JSON.stringify([snap.workspace,bootMarker.bootstrapId,bootMarker.manifestRevision]):null;
   document.dispatchEvent(new CustomEvent('myfnt:hydrated',{detail:{reason,bookings:bookings.length,customers:customers.length,receipts:receipts.length,lazy:Boolean(snap.lazy?.enabled),counts:snap.lazy?.counts||{},bootstrapProjection:bootProjection}}));
   // RC13: paint lightweight header/filter/notification state once; the month
   // query paints the calendar and cards once when it completes. Avoid the
   // previous renderAll + month refresh double draw on every hydration.
   try{if(!scoped){renderAppIdentity?.();renderFilterState?.();}renderConnectionStatus?.();renderNotificationBadge?.();}
   catch(error){console.warn('[hydration header paint]',error);}
   // Keep an explicit fallback if month query is unavailable or fails.
   mark('visibleMonth');
   try{
     if(window.MyfntMonthData?.refresh){
       let snapshotMonth=null;
       // Single-use local projection: only the current committed snapshot, not
       // an old cached copy. The month publisher retains its owner/revision fence.
       if(!rerun&&committedEpoch===committedAtStart&&Number(window.__myfntBookingsRevision||0)===publishedRevision&&window.MyfntQuery?.bookingsMonthViewFromSnapshot&&typeof monthKeyFromDate==='function'){
        try{const key=monthKeyFromDate(state.viewDate),[y,m]=key.split('-').map(Number),rows=window.MyfntQuery.bookingsMonthViewFromSnapshot(snap,y,m);
         if(Array.isArray(rows))snapshotMonth={key,owner:publishOwner,revision:revisions?.month?.(key)??publishedRevision,rows};}catch{} }
       await window.MyfntMonthData.refresh({force:!scoped,snapshotMonth});if(scoped?.pull&&scoped.markers)await window.MyfntCalendarData?.refresh?.();}
     else if(typeof renderAll==='function')renderAll();
   }catch(error){console.warn('[startup month refresh]',error);if(typeof renderAll==='function')renderAll();}
   window.MyfntStartupGate?.ready?.();
   if(reason!=='remote-pull'&&reason!=='coalesced-remote'&&!rerun&&committedEpoch===committedAtStart)scheduleWarm(snap,publishOwner,publishedRevision,committedAtStart);
   if(!scoped)queueMicrotask(()=>{document.dispatchEvent(new CustomEvent('ozan:packages-updated',{detail:{bookingsAlreadyRendered:true,origin:'hydration'}}));document.dispatchEvent(new Event('ozan:profile-updated'));});
   outcome=scoped?.noop?'scoped-noop':scoped?.pull?'scoped-pull':scoped?'scoped-ack':'full-publish';
   return {changed:true,scopedAck:Boolean(scoped&&!scoped.pull),scopedPull:Boolean(scoped?.pull),bookings:bookings.length,customers:customers.length,receipts:receipts.length,packages:packages.length};
  })().finally(async()=>{mark('finished');try{window.MyfntPerf?.recordHydrationCycle?.({reason,outcome,scopeKind:pullScope?"pull":ackScope?"ack":"unknown",scopeDates:(pullScope||ackScope)?.dates?.length||0,scopeCustomers:pullScope?.customers?.length||0,fallbackReason,scopeRejectReason,scopeRecoveryReason,scopeRecovered,ledgerReused,ledgerRecomputed,calendarSeedScopes,calendarSeedMs,calendarSeedDeferred:true,durationMs:Math.round((clock()-started)*10)/10,phaseMs:phaseTimes},metricsOwner);}catch{}running=null;activeOptions=null;if(rerun){const next=queuedOptions||{reason:'coalesced-remote'};rerun=false;queuedOptions=null;try{await hydrate(next);}catch(e){console.error('[Myfnt hydration rerun]',e);}}});
  return running;
 }
 function init(){if(bound)return;bound=true;recoverJournal();document.addEventListener('myfnt:finance-data-committed',()=>{committedEpoch++;cancelWarm();});document.addEventListener('myfnt:remote-applied',event=>hydrate({reason:'remote-pull',ackScope:event.detail?.source==='v2-group-ack'?event.detail.ackScope:null,pullScope:event.detail?.pullScope||null}).catch(e=>{console.error('[Myfnt hydration]',e);window.showToast?.('وصل تحديث من الخادم لكن تعذر تحديث الواجهة محليًا. أعد فتح التطبيق بعد فحص التخزين.','warning');}));}
 window.MyfntHydration=Object.freeze({init,hydrate,recoverJournal,backgroundDiagnostics,currentFinancialReport,contract:()=>({authority:'indexeddb',standalonePaymentsPreserved:true,mutatesStateInPlace:true}),testHooks:Object.freeze({widenWorkingProjection,financialSnapshotCheck,completeSnapshot,inferCompleteScope,recoverPublishScope,recoverProjectionScope,pullPublishPlan,mergeHydrationOptions,keepHydratedPayment:r=>Boolean(r&&r.id)})});
 document.addEventListener('DOMContentLoaded',init,{once:true});
})();
