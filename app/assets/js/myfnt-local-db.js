/*
 * مايفنت — توثيق عربي مختصر للوحدة (RC71)
 * الوظيفة: قاعدة IndexedDB المحلية والمعاملات والفهارس والتحويلات.
 * الدوال الأساسية الموجودة: `assertBatchBusinessNumbers`، `uuidFor`، `open`، `rowsFromState`، `compactPaymentOperation`.
 * نقطة التكامل: `MyfntLocal`.
 * آلية العمل والأداء: مصدر الحقيقة المحلي؛ حافظ على ذرية السند والحجز ومنع الترحيلات الإتلافية.
 * ملاحظة: هذا تعليق توثيقي؛ لا يغير المنطق التنفيذي أو عقد قاعدة البيانات.
 */
/* Myfnt 2.14.0 Step 22A.4: Canonical ID & Identity Contract + Bootstrap Reconciliation Gate + First Server Adoption + Local Data Adoption Guard + two-year working set + backend-gated sync queue.
 * Prepared for Laravel 13 + MySQL 8.4 LTS.
 * Fresh-start build: historical compatibility payloads are intentionally not retained.
 * Normalized rows never embed a second full legacy record or Base64 company logo preview.
 * One IndexedDB transaction persists normalized rows and their pending sync command.
 * No production server is connected in this build.
 */
'use strict';
(()=>{
 const NAME='myfnt-local-3.1',VERSION=20; // V20 development: three additive catalog stores; transport remains fenced
 const TABLES=['companies','users','company_settings','plans','company_subscriptions',
 'booking_packages','booking_types','company_cashboxes','customers','bookings',
 'payments','booking_audit','payment_audit','cashbox_controls',
 'notifications','sms_templates','sms_messages','alert_rules','company_backups','support_tickets',
 'sync_conflicts','error_logs','calendar_blocks','sms_approvals','notification_jobs'];
 const RUNTIME_STORES=['sync_queue','entity_tombstones','local_meta','outbox','snapshots'];
 // Do not put these in TABLES/SYNCABLE until the capability-aware transport is complete.
 const CATALOG_STORES=Object.freeze(['products','addons','booking_items']);
 const CATALOG_CAPABILITY=Object.freeze({transportReady:true});
 // Build-time fence. Never enable until mixed claim/ACK/Pull and real integration tests are complete.
 const CREATION_DETAILS_LOCAL_ENABLED=true;
 // Separate build fence: development code may be exercised without enabling capture.
 const MIXED_SYNC_ENABLED=true;
 const DETAIL_EDIT_LOCAL_ENABLED=true; // Requires edit-specific ACK, Pull and recovery.
 const LEGACY_STORES=Object.freeze([...TABLES,...RUNTIME_STORES]);
 const EXPECTED_STORES=Object.freeze([...LEGACY_STORES,...CATALOG_STORES]);
 // RC87 — المرجع الوحيد لفهارس IndexedDB (الاسم، مسار المفتاح، التفرد).
 // لا نزيد إصدار المخطط عند تصحيح قيمة حقل في السجل؛ الترقية البنيوية تتطلب
 // خطة ترحيل مستقلة واختبار استعادة نسخ V17 قبل فتحها على أجهزة المستخدمين.
 const INDEX_EXTRAS=Object.freeze({
  booking_items:[['company_booking',['company_id','booking_id']],['company_product',['company_id','product_id']],['company_addon',['company_id','addon_id']]],
  customers:[['company_phone',['company_id','phone_key']],['company_name',['company_id','name_key']],['company_customer_no',['company_id','customer_no']],['company_customer_no_unique',['company_id','customer_no_key'],true]],
  bookings:[['company_date',['company_id','event_date']],['company_customer',['company_id','customer_id']],['company_status',['company_id','status']],['company_booking_no',['company_id','booking_no']],['company_booking_no_unique',['company_id','booking_no_key'],true],['company_date_status',['company_id','event_date','status']],['company_status_date',['company_id','status','event_date']],['company_updated',['company_id','local_updated_at']]],
  cashbox_controls:[['company_currency_date',['company_id','currency','effective_date']]],
  payments:[['company_posted',['company_id','posted_at']],['company_booking',['company_id','booking_id']],['company_customer',['company_id','customer_id']],['company_status',['company_id','status']],['company_booking_status',['company_id','booking_id','status']],['company_amount',['company_id','amount_minor']],['company_receipt_no_unique',['company_id','receipt_no_key'],true],['company_movement_no_unique',['company_id','movement_no_key'],true]],
  notifications:[['company_created',['company_id','created_at']],['company_user',['company_id','user_id']]],
  sms_messages:[['company_status',['company_id','status']],['company_scheduled',['company_id','scheduled_at']],['company_created',['company_id','created_at']],['idempotency_key','idempotency_key']],
  outbox:[['workspace','workspace']],
  sync_queue:[['workspace','workspace'],['entity_key','entity_key'],['status','status'],['workspace_status',['workspace','status']],['workspace_updated',['workspace','updated_at']]],
  entity_tombstones:[['company_id','company_id'],['entity_key','entity_key',true],['workspace','workspace']],
  local_meta:[['workspace','workspace']]
 });
 const expectedIndexesFor=table=>[
  ...((TABLES.includes(table)||CATALOG_STORES.includes(table))?[['company_id','company_id',false]]:[]),
  ...(INDEX_EXTRAS[table]||[])
 ];
 const ensureIndexes=(table,store)=>{
  for(const [name,path,unique=false] of expectedIndexesFor(table)){
   if(!store.indexNames.contains(name))store.createIndex(name,path,{unique});
  }
 };

 // Integration 18: the upgrade transaction must not repair or reinterpret an unknown legacy schema.
 const sortedNames=names=>JSON.stringify(Array.from(names).sort());
 function verifyStoreSchema(name,store){
  if(store.keyPath!==(name==='snapshots'?'workspace':'id')||store.autoIncrement)throw Error('IDB_KEY_PATH_MISMATCH:'+name);
  const expected=expectedIndexesFor(name);
  if(sortedNames(store.indexNames)!==sortedNames(expected.map(x=>x[0])))throw Error('IDB_INDEX_SET_MISMATCH:'+name);
  for(const [index,path,unique=false] of expected){const i=store.index(index);if(JSON.stringify(i.keyPath)!==JSON.stringify(path)||Boolean(i.unique)!==Boolean(unique)||Boolean(i.multiEntry))throw Error('IDB_INDEX_MISMATCH:'+name+':'+index);}
 }
 function verifySchema(db,tx,names){
  if(sortedNames(db.objectStoreNames)!==sortedNames(names))throw Error('IDB_STORE_SET_MISMATCH');
  for(const name of names)verifyStoreSchema(name,tx.objectStore(name));
 }

 // Configuration revisions are persisted atomically with normalized domain writes.
 const CONFIGURATION_TABLES=new Set(['company_settings','booking_packages','company_cashboxes','alert_rules','sms_templates','calendar_blocks']);
 const SYNCABLE=new Set(['company_settings','booking_packages','booking_types','customers','bookings',
  'calendar_blocks','alert_rules','sms_approvals','booking_audit','payment_audit','sms_templates']);
 // Step 21C: device-local runtime records must never create remote outbox commands.
 // Alert rules remain company-scoped because they are shared configuration; generated notifications are device-scoped.
 const DEVICE_ONLY_TABLES=new Set(['notifications','notification_jobs','error_logs','cashbox_controls']);
 // Step 22A.2: records authored on the device before Laravel existed must be adopted
 // before server bootstrap may replace local data. Server-owned auth/catalog rows are
 // intentionally excluded; they are refreshed by authentication/bootstrap instead.
 // Cashbox controls are DEVICE_ONLY and intentionally excluded from Adoption:
 // Laravel Pull and Bootstrap explicitly reject them until a verified financial contract exists.
 // They remain on IndexedDB, are covered by local backup and are not cleared by Bootstrap.
 const ADOPTION_TABLES=['company_settings','booking_packages','booking_types',
  'customers','bookings','payments','booking_audit','payment_audit',
  'sms_templates','sms_messages','alert_rules','company_backups','support_tickets',
  'calendar_blocks','sms_approvals'];
 const API_FIELDS={
  company_settings:['language_tag','calendar_kind','preferred_notification_time','currency','sync_mode',
   'deposit_policy','allow_booking_overpayment','allow_receipt_over_remaining','required_fields','show_location_field','season_enabled','season_name',
   'season_start_mmdd','season_end_mmdd','reminder_days','timezone_name','communication_policy','profile_snapshot'],
  company_cashboxes:['name','currency','is_default','opening_balance_minor'],
  booking_packages:['name','icon','color','regular_price_minor','season_price_minor','default_deposit_minor',
   'currency','status','allow_double_booking','allow_discount','package_version'],
  booking_types:['code','name','active'],
  customers:['customer_no','name','phone_e164','address','notes'],
  // All durable booking attributes are canonical on bookings; never sync a partial price.
  // `paid_minor` is derived from posted payments and is deliberately NOT pushed as authority.
  bookings:['booking_no','customer_id','event_date','starts_at','ends_at','confirmation',
   'temporary_expires_at','status','amount_minor','currency','package_id','package_version',
   'package_name_snapshot','package_price_minor_snapshot','deposit_minor_snapshot',
   'discount_minor','surcharge_minor','adjustment_reason','agreed_total_minor',
   'cancellation_settlement','cancellation_reason',
   'customer_name_snapshot','customer_phone_snapshot','address_snapshot','description',
   'identity_type','identity_number','legacy_snapshot_unverified','created_by_id',
   'created_by_name','updated_by_id','updated_by_name'],
  payments:['booking_id','customer_id','cashbox_id','receipt_no','movement_no','direction','amount_minor','currency','payment_method','external_reference',
   'memo','tag','tag_code','category_code','posted_at','status','reversal_reason'],
  cashbox_controls:['kind','currency','effective_date','amount_minor','expected_minor','difference_minor','reason','close_id','actor_name','created_at'],
  booking_audit:['booking_id','action','changed_fields','reason','happened_at','before_json','after_json','source'],
  payment_audit:['payment_id','actor_name_snapshot','action','reason','before_json','after_json','happened_at','source'],
  calendar_blocks:['block_date','kind','title','pattern_json'],
  alert_rules:['name','event_code','when_kind','interval_unit','interval_value','recipient_kind','channels','customer_template','staff_template','priority','repeat_rule','enabled'],
  sms_templates:['code','name','content','channel','enabled'],
  sms_approvals:['booking_id','alert_rule_id','requested_by_member_id','scheduled_at','status','approved_at','idempotency_key']
 };
 const DATABASE_CONTRACT_VERSION=3;
 const GLOBAL_TABLES=new Set(['users','plans']);
 const TENANT_ROOT_TABLES=new Set(['companies']);
 const TENANT_SCOPED_TABLES=new Set(TABLES.filter(t=>!GLOBAL_TABLES.has(t)&&!TENANT_ROOT_TABLES.has(t)&&!DEVICE_ONLY_TABLES.has(t)));
 const assertTenantRow=(table,row)=>{
  if(!TENANT_SCOPED_TABLES.has(table))return true;
  if(!row?.company_id)throw identityError('سجل Tenant بدون company_id',{table,id:row?.id||null,code:'TENANT_SCOPE_MISSING'});
  return true;
 };
 const IDENTITY_CONTRACT_VERSION=1;
 const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 const CANONICAL_ID_TABLES=new Set(TABLES.filter(t=>!DEVICE_ONLY_TABLES.has(t)));
 const isCanonicalUuid=value=>UUID_RE.test(String(value||'').trim());
 const canonicalUuid=value=>isCanonicalUuid(value)?String(value).trim().toLowerCase():null;
 const identityError=(message,detail={})=>Object.assign(Error(message),{code:'IDENTITY_CONTRACT_VIOLATION',identityContractVersion:IDENTITY_CONTRACT_VERSION,...detail});
 const uuidCache=new Map();let connection=null,pendingTimer=0,running=null,rerun=false,lastError='',writeTail=Promise.resolve();
 const IDB_COORDINATION_CHANNEL='myfnt-idb-connection-coordination-v1';
 let idbCoordination=null;
 const requestConnectionRelease=database=>{try{idbCoordination?.postMessage({type:'release-for-upgrade',database});}catch{}};
 window.addEventListener('pagehide',()=>{if(connection){connection.then(db=>db?.close?.()).catch(()=>{});connection=null;}});
 try{if(typeof BroadcastChannel==='function'){idbCoordination=new BroadcastChannel(IDB_COORDINATION_CHANNEL);idbCoordination.onmessage=event=>{if(event?.data?.type==='release-for-upgrade'&&event.data.database===NAME){if(connection){connection.then(db=>db?.close?.()).catch(()=>{});connection=null;}}};}}catch{}
 // Every normalized writer takes its snapshot AFTER preceding writes finish.
 // تمنع الاستعادة الشاملة الحفظ المعتاد أثناء استبدال مخازن IndexedDB.
 // المفتاح مشترك بين تبويبات النطاق، ويظل بعد انقطاع استعادة غير مكتملة حتى التعافي.
 // هذه حماية لمسار الكتابة الموحّد؛ لا تعني قفلًا ذريًا لكل كود قد يكتب مباشرة إلى IDB.
 const serialWrite=task=>{
  const safeTask=()=>{
   let active=null;
   try{active=localStorage.getItem('myfnt.restore.guard.v1')}catch(e){throw Error('تعذر التحقق من حالة الاستعادة قبل حفظ البيانات: '+e.message)}
   if(active)throw Error('استعادة أو تعافٍ من نسخة SQLite لم يكتمل؛ أُوقف الحفظ لحماية سجلاتك');
   return task();
  };
  const result=writeTail.catch(()=>{}).then(safeTask);writeTail=result.catch(()=>{});return result;
 };
 const scope=()=>window.OzanScope?.read?.()||null;
 const owner=()=>{const s=scope();if(!s?.companyId||!s?.userId)throw Error('سجّل الدخول إلى مساحة شركة محلية أولًا');return s;};
 const now=()=>new Date().toISOString();
 const date=x=>x&&Number.isFinite(Number(x))?new Date(Number(x)).toISOString():null;
 const num=x=>{const n=Number(x??0);if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.0000001)throw Error('مبلغ خارج الدقة المسموحة للمزامنة؛ راجع البيانات');return Math.round(n*100);};
 const cc=v=>['YER','SAR','USD'].includes(v)?v:'YER';
 const clone=v=>JSON.parse(JSON.stringify(v));
 // No remote commands until a real authenticated Laravel workspace exists.
 // Demo sessions use `demo`, not `isDemo`. Offline edits remain durable in IndexedDB;
 // future server onboarding adopts the local rows, not mock-generated queue commands.
 // Historical queue rows are kept untouched for inspection and safe migration.
 const syncQueueEnabled=()=>{try{
  const session=window.OzanScope?.read?.(),transport=window.OzanApi?.config;
  return Boolean(session?.userId&&session?.companyId&&session.demo!==true&&session.isDemo!==true&&
   transport?.mode==='laravel'&&window.MyfntSync?.enabled?.()===true);
 }catch{return false;}};
 const normalizedPhone=x=>String(x||'').replace(/[٠-٩]/g,d=>'0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]).replace(/[^0-9+]/g,'');
 const normalizeSearchText=parts=>String((parts||[]).filter(v=>v!=null).join(' ')).normalize('NFKC').toLowerCase().replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[ًٌٍَُِّْـ]/g,'').replace(/\s+/g,' ').trim();
 // Visible booking, receipt and movement references are company-scoped, not entity IDs.
 // Keep old display values intact, but regard 01, ١, and 1 as the same business number.
 const businessNumber=value=>{const str=String(value??'').trim().replace(/[٠-٩]/g,d=>'0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)]).replace(/[۰-۹]/g,d=>'0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)]);return /^\d+$/.test(str)?str.replace(/^0+(?=\d)/,''):str;};
 const financialSerial=value=>{const m=String(value||'').match(/^(\d+)(?:-[0-9a-f]{8,32})?$/i);return m&&Number.isSafeInteger(Number(m[1]))?Number(m[1]):0;};
 // Stable ledger ordering across devices. References are strings, not quantities.
 function compareMovementReferences(a,b){
  const parse=v=>String(v||'').match(/^D([0-9]+)-([0-9]+)$/);
  const x=parse(a),y=parse(b);if(x&&y){const cmp=(l,r)=>{l=l.replace(/^0+/,'');r=r.replace(/^0+/,'');return l.length-r.length||(l<r?-1:l>r?1:0);};return cmp(x[1],y[1])||cmp(x[2],y[2]);}
  if(x||y)return x?1:-1;return financialSerial(a)-financialSerial(b);
 }

 const UNIQUE_BUSINESS_FIELDS={customers:['customer_no'],bookings:['booking_no'],payments:['receipt_no','movement_no']};
 function assertBatchBusinessNumbers(rows){
  const seen=new Map(),ids=new Set();
  for(const row of rows){
   if(!UNIQUE_BUSINESS_FIELDS[row.table])continue;
   const identity=JSON.stringify([row.company_id,row.table,row.id]);
   if(ids.has(identity))throw Object.assign(Error('تكرر السجل نفسه داخل دفعة الحفظ: '+row.table),{code:'DUPLICATE_ENTITY_IN_BATCH',table:row.table,id:row.id});
   ids.add(identity);
   for(const field of UNIQUE_BUSINESS_FIELDS[row.table]){
    const number=businessNumber(row[field]);if(!number)continue;
    const key=JSON.stringify([row.company_id,row.table,field,number]),prior=seen.get(key);
    if(prior&&prior!==String(row.id))throw Object.assign(Error('الدفعة تحتوي رقمًا تجاريًا مكررًا: '+field+' = '+number),{code:'DUPLICATE_BUSINESS_NUMBER',field,number});
    seen.set(key,String(row.id));
   }
  }
 }

 async function uuidFor(table,legacy){
   // Identity keys are always (entity table, legacy id). A missing table or ID
   // must never silently produce a deterministic UUID for "undefined".
   if(!TABLES.includes(table)||legacy===undefined||legacy===null||String(legacy).trim()==='')
    throw identityError('تعذر إصدار معرّف ثابت: اسم الجدول أو معرّف السجل مفقود',{table:String(table||''),code:'INVALID_IDENTITY_ARGUMENT'});
   // Step 22A.4: a canonical UUID is already the entity identity. Never hash it again.
   // This is essential after Hydration: server-origin rows may surface their UUID as the UI id.
   const existing=canonicalUuid(legacy);if(existing)return existing;
   const s=owner(),key=[s.companyId,table,String(legacy)].join('|');
   if(uuidCache.has(key))return uuidCache.get(key);
   const promise=(async()=>{
    if(!crypto?.subtle)throw Error('يحتاج إنشاء المعرّفات الثابتة إلى HTTPS أو localhost');
    const d=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('MYFNT-OFFLINE-ID-v2|'+key)));
    const bytes=d.slice(0,16);bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128; // deterministic UUIDv8; not a security token
    const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
    return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
   })();uuidCache.set(key,promise);return promise;
 }
 function open(){if(window.MyfntFoundationStorageError)return Promise.reject(Error('تعذر تنظيف التخزين القديم؛ لم يُفتح مخزن البيانات لتجنب اختلاط السجلات'));if(connection)return connection;if(typeof indexedDB==='undefined')return Promise.reject(Error('متصفحك لا يدعم IndexedDB'));
  connection=new Promise((resolve,reject)=>{
   let r,finished=false,expired=false,blocked=false,upgradeFailure=null;
   const finishError=error=>{if(finished)return;finished=true;clearTimeout(watchdog);connection=null;lastError=String(error?.message||error);reject(error);};
   const watchdog=setTimeout(()=>{expired=true;try{r?.transaction?.abort();}catch{}finishError(Error(blocked?'ترقية قاعدة مايفنت ما زالت محجوبة بواسطة اتصال آخر على نفس النطاق. أغلق جميع تبويبات مايفنت القديمة وأعد فتح التطبيق.':'لم يستجب مخزن IndexedDB لطلب الفتح خلال 18 ثانية. تحقق من إعدادات تخزين المواقع في المتصفح.'));},18000);
   try{r=indexedDB.open(NAME,VERSION);}catch(error){finishError(error);return;}
   r.onupgradeneeded=event=>{
    if(expired||finished){try{r.transaction?.abort();}catch{}return;}
    const db=r.result;
    // Only additive DDL; all validation takes place BEFORE the first schema change.
    try{
     const old=event.oldVersion;
     if(![0,17,18,19].includes(old))throw Object.assign(Error('إصدار تخزين قديم غير مدعوم؛ لم تُمس البيانات.'),{code:'UNSUPPORTED_NONDESTRUCTIVE_MIGRATION'});
     if(old>0){
      if(localStorage.getItem('myfnt.restore.guard.v1')!==null)throw Error('IDB_RESTORE_PENDING');
      const legacy=old===17?LEGACY_STORES.filter(n=>n!=='company_cashboxes'):LEGACY_STORES;
      verifySchema(db,r.transaction,legacy);
      if(old===17)ensureIndexes('company_cashboxes',db.createObjectStore('company_cashboxes',{keyPath:'id'}));
      for(const name of CATALOG_STORES)ensureIndexes(name,db.createObjectStore(name,{keyPath:'id'}));
     }else{
      if(db.objectStoreNames.length!==0)throw Error('IDB_FRESH_SCHEMA_MISMATCH');
      for(const name of EXPECTED_STORES)ensureIndexes(name,db.createObjectStore(name,{keyPath:name==='snapshots'?'workspace':'id'}));
     }
     verifySchema(db,r.transaction,EXPECTED_STORES);
     // Only the disposable RC177 read journal is invalidated. No other row is rewritten.
     r.transaction.objectStore('local_meta').put(journalRoot());
    }catch(error){upgradeFailure=error;lastError=String(error?.message||error);try{r.transaction.abort();}catch{} }

   };
   r.onsuccess=()=>{
    const db=r.result;
    if(expired||finished){db.close();return;}
    // `blocked` is an earlier notification, not a permanent failure.
    // When the old connection closes, onsuccess must accept the opened DB.
    finished=true;clearTimeout(watchdog);
    const actual=Array.from(db.objectStoreNames).sort(),expected=[...EXPECTED_STORES].sort();
    if(db.version!==VERSION||JSON.stringify(actual)!==JSON.stringify(expected)){
      db.close();connection=null;reject(Error('قاعدة مايفنت لا تطابق مخطط V3 النظيف؛ أُوقف الحفظ لحماية البيانات'));return;
    }
    db.onversionchange=()=>{db.close();connection=null;journalCache=null;};
    // Release the open connection when the tab is being suspended.
    // Reopening later is safe because connection is cleared. 
    db.onclose=()=>{connection=null;journalCache=null;};
    try{
     const tx=db.transaction(EXPECTED_STORES,'readonly');
     verifySchema(db,tx,EXPECTED_STORES);
     attachReadJournal(db);
    }catch(error){db.close();connection=null;lastError=String(error?.message||error);reject(error);return;}
    lastError='';resolve(db);
   };
   r.onerror=()=>finishError(upgradeFailure||r.error||Error('تعذر فتح قاعدة بيانات مايفنت'));
   r.onblocked=()=>{
    // `blocked` is not terminal: the other tab may close asynchronously after
    // receiving the release request. Keep the open request alive until success/error
    // or the watchdog; rejecting here made registration fail on every upgrade race.
    blocked=true;
    requestConnectionRelease(NAME);
    lastError='ترقية قاعدة مايفنت تنتظر إغلاق اتصال آخر على النطاق';
    console.warn('[Myfnt IndexedDB] upgrade blocked; waiting for other connections to close');
   };
  });return connection;
 }
 const once=(request)=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
 const getWorkspace=()=>{const s=owner();return `${s.companyId}:${s.userId}`;};
 async function rowsFromState(filter=null,settingsDraft=null){
  const s=owner(),company_id=await uuidFor('companies',s.companyId),user_id=await uuidFor('users',s.userId);
  const live=typeof state!=='undefined'?state:null;if(!live)return [];
  // A detached settings draft is the only source for this write; never read stale UI state.
  const st=settingsDraft?{...live,settings:settingsDraft}:live;
  const pkgById=new Map((st.packages||[]).map(p=>[p.id,p]));
  const rows=[];const add=(table,id,raw)=>rows.push({table,id,company_id,...raw});
  if(!filter || filter.entity==='company_settings'){
   const auth=window.OzanAuth?.data,account=auth?.users?.find(u=>u.id===s.userId && u.companyId===s.companyId)||{};
   const company=auth?.companies?.find(c=>c.id===s.companyId);
   const founder=auth?.users?.find(u=>u.id===company?.userId && u.companyId===s.companyId);
   const founder_user_id=founder?await uuidFor('users',founder.id):null;
   add('companies',company_id,{legacy_id:s.companyId,owner_user_id:user_id,founder_user_id,name:st.settings.company?.name||'مايفنت',
    description:st.settings.company?.description||'',address:st.settings.company?.addresses||'الجمهورية اليمنية صنعاء',phone_1:st.settings.company?.phone||'',phone_2:st.settings.company?.phone2||'',sms_phone:st.settings.company?.sms||'',whatsapp_phone:st.settings.company?.whatsapp||'',logo_object_key:null,
    booking_receipt_terms:st.settings.company?.terms||'',receipt_notes:st.settings.company?.receiptNotes||'',source:'offline_demo'});
   if(!filter){
    // الحساب الرئيسي فقط؛ لا ننشئ عضويات موروثة، وجلسات الأجهزة مستقلة عن قاعدة البيانات هذه.
    add('users',user_id,{legacy_id:s.userId,name:account.name||'مستخدم محلي',phone_e164:account.phone||null,
     source:'offline_demo',no_password_or_token_exported:true});
   }
   add('company_settings',company_id,{language_tag:st.settings.preferences?.language||'ar',
    calendar_kind:st.settings.preferences?.calendar||'gregorian',
    preferred_notification_time:/^([01]\d|2[0-3]):[0-5]\d$/.test(st.settings.company?.notifyTime||'')?st.settings.company.notifyTime:'09:00',
    currency:cc(st.settings.preferences?.currency),sync_mode:st.settings.preferences?.syncMode||'manual',
    deposit_policy:st.settings.bookingUi?.requireExactDeposit?'minimum':'optional',
    allow_booking_overpayment:!!st.settings.bookingUi?.allowBookingOverpayment,allow_receipt_over_remaining:!!st.settings.bookingUi?.allowReceiptOverRemaining,
    required_fields:clone(st.settings.bookingUi?.requiredFields||{}),show_location_field:!!st.settings.bookingUi?.showAddress,
    season_enabled:!!st.settings.season?.enabled,season_name:st.settings.season?.name||'الموسم',
    season_start_mmdd:String(st.settings.season?.start||'2026-03-10').slice(5),
    season_end_mmdd:String(st.settings.season?.end||'2026-09-30').slice(5),
    reminder_days:clone(st.settings.reminders||[]),timezone_name:'Asia/Aden',communication_policy:clone(st.settings.communication||{}),
    profile_snapshot:clone(st.settings)});
   if(!filter){
    try{await window.MyfntPlans?.ready?.();const planRows=window.MyfntPlans?.all?.()||[];for(const plan of planRows){
     add('plans',await uuidFor('plans',plan.code),{legacy_id:plan.code,code:plan.code,name_ar:plan.name_ar,name_en:plan.name_en,monthly_price:plan.monthly_price,annual_price:plan.annual_price,currency:plan.currency||'YER',limits:clone(plan),status:'active',source:'seed_config'});
    }
    const companyAuth=window.OzanAuth?.data?.companies?.find(c=>c.id===s.companyId),planCode=String(companyAuth?.plan||window.MyfntPlans?.defaultCode?.()||'BASIC').toUpperCase();
    add('company_subscriptions',await uuidFor('company_subscriptions',s.companyId),{legacy_id:s.companyId,plan_code:planCode,status:'active',starts_at:companyAuth?.planStartedAt||companyAuth?.createdAt||null,expires_at:companyAuth?.planExpiresAt||null,source:'offline_demo'});
    }catch(e){console.warn('[Myfnt plans mirror]',e.message);}
   }
  }
  for(const p of st.packages||[]){
   if(filter && !(filter.entity==='booking_packages' && String(filter.id)===String(p.id)))continue;
   const mapped=await window.MyfntMappers?.package?.toRow?.(p,{uuidFor,company_id,currency:st.settings.preferences?.currency});
   if(mapped)rows.push(mapped);else add('booking_packages',await uuidFor('booking_packages',p.id),{legacy_id:p.id,name:p.name||'باقة',icon:p.icon||null,regular_price_minor:num(p.price),season_price_minor:num(p.seasonPrice),default_deposit_minor:num(p.deposit),currency:cc(st.settings.preferences?.currency),status:p.status==='hidden'?'hidden':'active',allow_double_booking:!!p.allowDoubleBooking,allow_discount:p.allowDiscount!==false,package_version:Number(p.version)||1,built_in_local:!!p.builtIn});
  }
  if(!filter){
   for(const [code,name] of [['busy','مشغول'],['reserved','محجوز'],['available','متاح'],['archived','مؤرشف']]){
    add('booking_types',await uuidFor('booking_types',code),{code,name,active:true,source:'offline_default'});
   }

  }
  const receiptsById=new Map((st.receipts||[]).map(r=>[String(r.id),r]));
  const bookingsByLegacy=new Map((st.bookings||[]).map(b=>[String(b.id),b]));
  const targetBookingId=filter?.entity==='payments'?receiptsById.get(String(filter.id))?.bookingId:null;
  const targetBooking=filter?.entity==='bookings'?bookingsByLegacy.get(String(filter.id)):
    filter?.entity==='payments'?bookingsByLegacy.get(String(targetBookingId)):null;
  const targetReceipt=filter?.entity==='payments'?receiptsById.get(String(filter.id)):null;
  const targetCustomerId=targetBooking?.customerId||targetReceipt?.customerId||null;
  // Canonical directory: one UUID per stored customer ID, not per phone.
  const customerNotes=window.MyfntFinance?.notes?.()||{};
  for(const c of st.customers||[]){
    if(filter && !((filter.entity==='customers'&&String(filter.id)===String(c.id))||
      ((filter.entity==='bookings'||filter.entity==='payments')&&targetCustomerId===c.id)))continue;
    const mapped=await window.MyfntMappers?.customer?.toRow?.(c,{uuidFor,company_id,notes:customerNotes});
    if(mapped)rows.push(mapped);else add('customers',await uuidFor('customers',c.id),{legacy_id:c.id,customer_no:c.customerNo,name:c.name,phone_e164:normalizedPhone(c.phone)||null,phone_key:window.MyfntCustomers?.phoneKey(c.phone)||'',name_key:window.MyfntCustomers?.nameKey(c.name)||'',search_text:normalizeSearchText([c.customerNo,c.name,c.phone,c.address,customerNotes[c.id]]),address:c.address||'',notes:customerNotes[c.id]||''});
  }

  for(const b of st.bookings||[]){
    if(filter && !(filter.entity==='bookings'&&String(filter.id)===String(b.id)) &&
      !(filter.entity==='payments'&&String(targetBookingId)===String(b.id)))continue;
    const personKey=String(b.customerId||('legacy-booking:'+b.id));
    const bk=await uuidFor('bookings',b.id);
    const customer_id=await uuidFor('customers',personKey);
    const pkg=pkgById.get(b.packageId),ps=b.pricingSnapshot||{},package_id=b.packageId?await uuidFor('booking_packages',b.packageId):null;
    const adjustments=Array.isArray(b.adjustments)?b.adjustments:[];
    const discount=adjustments.filter(a=>a.kind==='discount').reduce((n,a)=>n+Number(a.value||0),0);
    const surcharge=adjustments.filter(a=>a.kind==='add').reduce((n,a)=>n+Number(a.value||0),0);
    const agreed=num(b.amount);
    // Old catalogue price may be unavailable. Do NOT invent history; mark unverified.
    const listRaw=ps.listPrice!=null?Number(ps.listPrice):Number(b.amount)-surcharge+discount;
    const listPrice=num(Math.max(0,listRaw));
    const status=b.status==='archived'?'archived':b.status==='cancelled'?'cancelled':b.status==='completed'?'completed':'active';
    const mapped=await window.MyfntMappers?.booking?.toRows?.(b,{uuidFor,company_id,packagesById:pkgById,currency:st.settings.preferences?.currency});
    if(mapped){rows.push(mapped.booking);}else{
    add('bookings',bk,{legacy_id:b.id,booking_no:String(b.bookingNo||''),customer_id,event_date:b.date,
     starts_at:b.hasTime?b.timeFrom||null:null,ends_at:b.hasTime?b.timeTo||null:null,
     confirmation:b.status==='pending'?'temporary':'confirmed',
     temporary_expires_at:date(b.temporaryExpiresAt),status,amount_minor:agreed,paid_minor:num(Math.max(0,Number(b.paid||0))),currency:cc(b.currency),
     customer_name_snapshot:String(b.name||''),customer_phone_snapshot:normalizedPhone(b.phone)||null,package_name_snapshot:String(ps.packageName||b.type||pkg?.name||'مناسبة'),
     search_text:normalizeSearchText([b.bookingNo,b.id,b.name,b.phone,b.type,b.date,b.notes]),server_version:Number(b.serverVersion)||0,
     local_updated_at:date(b.updatedAt),local_created_at:date(b.createdAt),created_by_id:b.createdById||null,created_by_name:b.createdBy||null,updated_by_id:b.updatedById||b.createdById||null,updated_by_name:b.updatedBy||b.createdBy||null});
    const detailFields={
     customer_name_snapshot:b.name||'',customer_phone_snapshot:normalizedPhone(b.phone)||null,
     address_snapshot:b.address||'',description:b.notes||'',identity_type:b.identityType==='passport'?'passport':'card',identity_number:String(b.identityNumber||'').trim()||null,package_id,package_version:pkg?.version||null,
     package_name_snapshot:ps.packageName||b.type||pkg?.name||'مناسبة',
     package_price_minor_snapshot:listPrice,deposit_minor_snapshot:num(ps.depositRequired??b.depositRequired??0),
     discount_minor:num(discount),surcharge_minor:num(surcharge),adjustment_reason:adjustments.map(a=>a.reason).filter(Boolean).join('؛ '),
     agreed_total_minor:agreed,currency:cc(b.currency),legacy_snapshot_unverified:String(ps.source||'').includes('unverified')||!b.pricingSnapshot};
    Object.assign(rows[rows.length-1],detailFields);
    }
  }
  // RC82: when editing a booking, do not even map historical receipts.
  // Only a newly created initial receipt may enter the booking aggregate transaction.
  // Other callers (imports, financial corrections and explicit migrations) retain their behavior.
  const scopedInitialReceipt=filter?.entity==='bookings'&&Object.prototype.hasOwnProperty.call(filter,'initialPaymentLegacyId');
  for(const r of st.receipts||[]){
   // A normal booking update (cancel, confirm, edit) must never remap and
   // rewrite its historical financial ledger. Only the explicit initial
   // deposit supplied during booking creation may join that aggregate write.
   if(filter?.entity==='bookings'&&(!scopedInitialReceipt||String(r.id)!==String(filter.initialPaymentLegacyId||'')))continue;
   if(filter && !(filter.entity==='payments'&&String(filter.id)===String(r.id)) &&
     !(filter.entity==='bookings'&&String(filter.id)===String(r.bookingId)))continue;
   const bk=bookingsByLegacy.get(String(r.bookingId||''));
   const mapped=await window.MyfntMappers?.payment?.toRow?.(r,{uuidFor,company_id,booking:bk,currency:st.settings.preferences?.currency});
   if(mapped)rows.push(mapped);else {const customerLegacy=String(r.customerId||bk?.customerId||'');add('payments',await uuidFor('payments',r.id),{legacy_id:r.id,booking_id:bk&&r.bookingId?await uuidFor('bookings',r.bookingId):null,booking_legacy_id:bk?String(r.bookingId||''):'',receipt_no:String(r.receiptNo||r.id),movement_no:String(r.movementNo||''),customer_id:customerLegacy?await uuidFor('customers',customerLegacy):null,customer_legacy_id:customerLegacy,direction:r.direction==='out'?'out':'in',amount_minor:num(r.amount),currency:cc(bk?.currency||r.currency||st.settings.preferences?.currency),payment_method:r.method||'cash',external_reference:r.reference||null,memo:r.note||'',tag:r.tag||null,tag_code:window.MyfntSecurityDepositPolicy?.tagCode?.(r)||'booking_payment',category_code:window.MyfntMovementCategories?.classify?.(r)||'booking_other',posted_at:r.date?`${r.date}T12:00:00.000Z`:date(r.createdAt),status:r.status==='voided'?'reversed':'posted',reversal_reason:r.voidReason||null,booking_no_snapshot:String(bk?.bookingNo||''),customer_name_snapshot:String(bk?.name||r.customerName||''),customer_phone_snapshot:normalizedPhone(bk?.phone||r.customerPhone)||null,search_text:normalizeSearchText([r.id,r.receiptNo,r.movementNo,r.reference,r.tag,r.note,bk?.bookingNo,bk?.name,bk?.phone,r.customerName,r.customerPhone]),edited_by_name_snapshot:r.editedByName||r.createdBy||null,created_by_id:r.createdById||null,created_by_name:r.createdBy||null,edited_by_id:r.editedById||r.createdById||null});}
  }
  const history=typeof ozHistory!=='undefined'&&ozHistory?ozHistory:{};
  for(const [bookingId,events] of Object.entries(history)){
   if(filter && !(filter.entity==='bookings'&&String(filter.id)===String(bookingId)) &&
     !(filter.entity==='payments'&&String(targetBookingId)===String(bookingId)))continue;
   if(!bookingsByLegacy.has(String(bookingId))||!Array.isArray(events))continue;
   const booking_id=await uuidFor('bookings',bookingId);
   for(const h of events){
    if(!h.id)continue;
    add('booking_audit',await uuidFor('booking_audit',h.id),{legacy_id:h.id,booking_id,
     action:h.kind||'change',changed_fields:clone(h.changedFields||[]),reason:h.label||'',
     happened_at:date(h.at),before_json:h.before||null,after_json:h.after||null,source:'offline_demo'});
   }
  }
  for(const rule of (st.settings.alertTemplates||[])){
   if(!rule||typeof rule!=='object')continue;
   const legacyId=String(rule.id||rule.code||rule.name||'default');
   if(filter && !(filter.entity==='alert_rules'&&String(filter.id)===legacyId))continue;
   add('alert_rules',await uuidFor('alert_rules',legacyId),{legacy_id:legacyId,name:rule.name||legacyId,
     event_code:rule.trigger||rule.event||'booking_reminder',when_kind:rule.direction==='after'?'after':'before',
     interval_unit:({days:'day',hours:'hour',minutes:'minute'})[rule.unit]||'day',
     interval_value:Math.max(0,Math.round(Number(rule.value)||0)),
     recipient_kind:rule.recipient==='client'?'customer':rule.recipient==='both'?'both':'staff',
     channels:clone(rule.channels||['inApp']),customer_template:String(rule.clientMessage||''),staff_template:String(rule.staffMessage||''),
     priority:['low','normal','high','critical'].includes(rule.priority)?rule.priority:'normal',
     repeat_rule:null,enabled:rule.enabled!==false,sync_scope:'company'});
  }
  for(const [notificationId,entry] of Object.entries(filter?{}:(st.notificationReadAt||{}))){
   const n=entry?.snapshot;if(!n)continue;
   add('notifications',await uuidFor('notifications',notificationId),{legacy_id:notificationId,
     title:n.title||n.label||'تنبيه',body:n.message||'',kind:'system',
     read_at:date(entry.at),local_only:true,sync_scope:'device'});
  }
  for(const s of (st.specialDays||[])){
   if(!s?.id&&!s?.date)continue;
   const id=String(s.id||s.date);
   if(filter && !(filter.entity==='calendar_blocks'&&String(filter.id)===id))continue;
   // التعريف نفسه يُستعمل في الاستيراد وإعادة البناء والحفظ الفردي؛ لا يوجد مسار ثانٍ مختلف.
   rows.push(await window.MyfntMappers.calendarBlock.toRow({...s,id},{uuidFor,company_id}));
  }
  for(const a of window.MyfntFinance?.audit?.()||[]){
   if(scopedInitialReceipt&&String(a.entityId)!==String(filter.initialPaymentLegacyId||''))continue;
   if(filter && !(filter.entity==='payments'&&String(filter.id)===String(a.entityId)) &&
      !(filter.entity==='bookings'&&String(filter.id)===String(a.bookingId)))continue;
   if(!st.receipts?.some(r=>r.id===a.entityId))continue;
   add('payment_audit',await uuidFor('payment_audit',a.id),{legacy_id:a.id,
     payment_id:await uuidFor('payments',a.entityId),actor_name_snapshot:a.actorName||'مستخدم محلي',
     action:({'edit':'correct','void':'reverse','opening-migration':'legacy_import','historical':'legacy_import','create':'create'}[a.type]||'legacy_import'),reason:a.reason||'ترحيل محلي',before_json:a.before||null,after_json:a.after||null,
     happened_at:date(a.at),source:'offline_demo'});
  }
  // كل بيانات الحجز محفوظة في bookings، ولا تنشأ صفوف تفاصيل منفصلة.
  return rows;
 }
 // A pending local CREATE must collapse with subsequent edits; a local void
 // before its first remote commit cancels that CREATE (audit stays local).
 // Do not compact in-flight/sending operations: the server may have received them.
 function compactPaymentOperation(pendingCreate,operation){
   if(!pendingCreate)return operation;
   if(operation==='correct')return 'create';
   if(operation==='reverse')return null;
   return operation;
 }
 function changeKey(row){return [row.company_id,row.table,row.id].join('|');}
 function relevantRow(row){const {table,id,company_id,fingerprint,balance_after_minor,cash_after_minor,balance_calculated_at,server_version,server_adopted,server_origin,adoption_id,adopted_at,bootstrap_source,bootstrap_received_at,bootstrap_id_seen,bootstrap_revision_seen,server_company_id,local_version,remote_paid_minor,remote_financial_sequence,...rest}=row;return rest;}
 function apiPayload(row){const mapped=window.MyfntMappers?.toApi?.(row.table,row,API_FIELDS[row.table]||[]);if(mapped)return mapped;const out={};for(const key of API_FIELDS[row.table]||[]){if(Object.hasOwn(row,key))out[key]=row[key];}return out;}
 const VALID_CURRENCIES=new Set(['YER','SAR','USD']);
 const validDay=value=>{const day=String(value||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;const d=new Date(day+'T00:00:00Z');return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===day;};
 const isMinor=value=>Number.isSafeInteger(value)&&value>=0;
 // This is the only domain-row preparation path for local writes, restore and server pulls.
 // The unique IndexedDB indexes use canonical business numbers, not formatting or Arabic digits.
 function canonicalRow(table,original){
  const row={...original,table};
  if(UNIQUE_BUSINESS_FIELDS[table])for(const field of UNIQUE_BUSINESS_FIELDS[table]){
   const value=businessNumber(row[field]);if(value)row[field+'_key']=value;else delete row[field+'_key'];
  }
  return row;
 }
 function assertCoreRow(table,row){
  if(!row||!isCanonicalUuid(row.id))throw Error('معرف UUID غير صالح في جدول '+table);
  if(['customers','bookings','payments'].includes(table)&&!isCanonicalUuid(row.company_id))throw Error('معرف الشركة غير صالح في '+table);
  if(table==='customers'&&!String(row.name||'').trim())throw Error('لا يمكن حفظ عميل بدون اسم');
  if(table==='bookings'){
   if(!String(row.booking_no||'').trim()||!validDay(row.event_date)||!isCanonicalUuid(row.customer_id))throw Error('رقم أو تاريخ الحجز أو العميل غير صالح');
   if(!VALID_CURRENCIES.has(row.currency))throw Error('عملة الحجز غير صالحة');
   for(const field of ['amount_minor','agreed_total_minor','package_price_minor_snapshot','deposit_minor_snapshot','discount_minor','surcharge_minor']){
    if(row[field]!=null&&!isMinor(row[field]))throw Error('مبلغ غير آمن في الحجز: '+field);
   }
   if(row.agreed_total_minor!=null&&row.amount_minor!=null&&row.agreed_total_minor!==row.amount_minor)throw Error('إجمالي الحجز لا يطابق قيمته المعتمدة');
  }
  if(table==='payments'){
   if(!String(row.receipt_no||'').trim()||!isMinor(row.amount_minor)||!VALID_CURRENCIES.has(row.currency)||!['in','out'].includes(row.direction))throw Error('السند المالي غير مكتمل أو غير صالح');
   if(!validDay(String(row.posted_at||'').slice(0,10)))throw Error('تاريخ السند المالي غير صالح');
   if(row.booking_id!=null&&!isCanonicalUuid(row.booking_id))throw Error('معرف حجز السند غير صالح');
   if(row.customer_id!=null&&!isCanonicalUuid(row.customer_id))throw Error('معرف عميل السند غير صالح');
  }
  return true;
 }
 // RC110: Derived payment checkpoint changes are NOT commercial booking edits.
 // Compare the persisted rows without the derived checkpoint and local stamp.
 // Any genuine field change (including confirmation/status, pricing, customer,
 // cancellation, schedule) must still enqueue a normal booking version update.
 function onlyDerivedBookingBalance(prior,next){
  if(!prior||!next||prior.table!=='bookings'||next.table!=='bookings')return false;
  // Compare only the exact commercial API contract, not metadata or indexes
  // that differ between Bootstrap/Pull and a locally mapped row.
  const contract=API_FIELDS.bookings||[];
  return contract.every(key=>JSON.stringify(prior[key]??null)===JSON.stringify(next[key]??null));
 }
 function withFingerprint(original){
  const row=canonicalRow(original.table,original);
  const v=relevantRow(row);if(row.table==='booking_packages')delete v.package_version;
  return {...row,fingerprint:JSON.stringify(v)};
 }
 async function saveBatch(rows,{enqueue=true,paymentOperation=null,paymentReason='',paymentOperations=null,rejectExistingBookings=false,skipBookingResolve=false,expectedBookingStatus=null,atomicBooking=false,derivedBookingOnly=false,creationDetails=null}={}){
  if(!rows.length)return 0;
  const mixed=creationDetails!==null;
  if(mixed&&(!creationDetailsReady()||!atomicBooking||derivedBookingOnly||!rejectExistingBookings||!Array.isArray(creationDetails.rows)||!creationDetails.rows.length||creationDetails.rows.length>100))throw Object.assign(Error("معاملة التفاصيل غير متاحة في هذا الإصدار."),{code:"CREATION_DETAILS_NOT_READY"});
  const creationScope=mixed?{...owner()}:null;
  const creationCurrent=()=>{const n=scope();return creationDetailsReady()&&n?.companyId===creationScope?.companyId&&n?.userId===creationScope?.userId&&n?.sessionId===creationScope?.sessionId;};
  if(scope()?.serverVerified&&rows.some(r=>['booking_packages','company_settings','alert_rules','bookings','customers','payments','calendar_blocks'].includes(r.table))){
   const readiness=await window.MyfntBootstrap?.status?.();
   if(!readiness?.workingReady)throw Object.assign(Error('جارٍ تنزيل بيانات الشركة لأول مرة. انتظر اكتمال التهيئة قبل الحفظ.'),{code:'BOOTSTRAP_NOT_READY'});
  }
  // Preflight the batch itself before opening an IDB transaction. The on-disk
  // uniqueness verification below is performed in the same readwrite transaction.
  assertBatchBusinessNumbers(rows);
  for(const row of rows){assertCoreRow(row.table,row);if(enqueue&&row.table==='bookings'&&(!Number.isSafeInteger(row.paid_minor)||row.paid_minor<0||row.paid_minor>Number(row.agreed_total_minor??row.amount_minor)))throw Object.assign(Error('المدفوع خارج حدود إجمالي الحجز'),{code:'INVALID_BOOKING_BALANCE'});}
  for(const row of rows){if(row.table==='payments'&&row.status!=='reversed'&&row.status!=='voided')window.MyfntSecurityDepositPolicy?.requireKnown?.(row);}
  // Step 21M: do not duplicate domain writes into sync_queue until a real Laravel/API transport is configured.
  // The current mock adapter is intentionally not a server. Existing historical queue rows are preserved for inspection.
  const queueEnabled=Boolean(enqueue&&syncQueueEnabled());
  if(atomicBooking&&!queueEnabled&&owner().demo!==true&&owner().isDemo!==true)throw Error('تعذر تجهيز طابور المعاملة؛ لم يتم حفظ حجز غير قابل للمزامنة.');
  const transactionId=atomicBooking&&queueEnabled?crypto.randomUUID():null;
  const groupTypes=transactionId?rows.filter(r=>['customers','bookings','payments','booking_audit','payment_audit'].includes(r.table)&&!(derivedBookingOnly&&r.table==='bookings')).map(r=>r.table):[];
  if(transactionId&&(new Set(groupTypes).size!==groupTypes.length||(!groupTypes.includes('bookings')&&!groupTypes.includes('payments'))||groupTypes.includes('bookings')!==groupTypes.includes('booking_audit')||groupTypes.includes('payments')!==groupTypes.includes('payment_audit')))throw Error('V2_INVALID_LOCAL_GROUP');
  if(mixed){if(!transactionId||!groupTypes.includes("bookings")||!creationCurrent())throw Error("CREATION_DETAILS_NOT_READY");groupTypes.push(...creationDetails.rows.map(()=>"booking_items"));}
  const hasPaymentWrite=rows.some(r=>r.table==='payments');
  const hasBookingWrite=rows.some(r=>r.table==='bookings');
  const hasPackageWrite=rows.some(r=>r.table==='booking_packages');
  const hasBookingAuditWrite=rows.some(r=>r.table==='booking_audit');
  const hasPaymentAuditWrite=rows.some(r=>r.table==='payment_audit');
  const db=await open(),stores=[...new Set([...rows.map(r=>r.table),...(queueEnabled?['sync_queue']:[]),...(hasPaymentWrite?['cashbox_controls','bookings','customers']:[]),...(hasBookingWrite?['customers','payments']:[]),...(hasBookingWrite&&CATALOG_CAPABILITY.transportReady?['products','booking_items']:[]),...(mixed?['addons']:[]),...(hasBookingAuditWrite?['bookings']:[]),...(hasPackageWrite?['bookings']:[]),...(hasPaymentAuditWrite?['payments']:[]),...((transactionId||rows.some(r=>CONFIGURATION_TABLES.has(r.table)))?['local_meta']:[])])];
  let changed=0;
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(stores,'readwrite'),q=queueEnabled?tx.objectStore('sync_queue'):null;
   // The wallet is a single derived-balance marker per company, not another ledger.
   // Clean up obsolete per-currency demo wallet markers atomically during reconciliation.
   // One readwrite transaction locks both the payment store and the cashbox
   // controls store. No other tab can insert a close/reopen between validation
   // and the actual payment write on the same IndexedDB database.
   let abortReason=null,firstRequestFailure=null,activeRowContext=null,groupOrder=null;
   const initialGroupTypes=groupTypes.slice();
   const publishWriteDiagnostic=(message,extra={})=>{
    const diagnostic={
     schema:'myfnt-write-diagnostic-v1',at:new Date().toISOString(),
     operation:'local-domain-write',message:String(message||''),
     transactionError:tx.error?{name:tx.error.name||'',message:tx.error.message||''}:null,
     firstRequestFailure:firstRequestFailure||null,
     activeRow:activeRowContext||null,
     code:abortReason?.code||'LOCAL_WRITE_FAILED',
     atomicGroup:transactionId?{initial:initialGroupTypes,final:groupTypes.slice(),staged:rows.map(r=>r.table),derivedBookingOnly:Boolean(derivedBookingOnly),paymentOperation}:null,
     ...extra
    };
    try{window.__MYFNT_LAST_WRITE_DIAGNOSTIC=diagnostic;
     sessionStorage.setItem('myfnt:last-write-diagnostic',JSON.stringify(diagnostic));}catch{}
    return diagnostic;
   };
   const failClosed=(message,code='LOCAL_WRITE_REJECTED')=>{
    if(!abortReason)abortReason=Object.assign(Error(message),{code});
    publishWriteDiagnostic(abortReason.message);
    try{tx.abort();}catch{};
   };
   // Balance checkpoints are derived and rebuilt within this SAME payment write
   // transaction after every staged payment has been written. This prevents a
   // partially updated chain when correcting/voiding a historical movement.
   const paymentRows=rows.filter(r=>r.table==='payments');
   const paymentNumbers=new Set(paymentRows.flatMap(row=>UNIQUE_BUSINESS_FIELDS.payments
     .map(field=>JSON.stringify([row.company_id,field,businessNumber(row[field])])).filter(key=>JSON.parse(key)[2])));
   let pendingPaymentRows=paymentRows.length;
   const affectedCurrencies=new Set();
   const changedPaymentDone=(current,prior)=>{
     if(current?.currency)affectedCurrencies.add(`${current.company_id}|${current.currency}`);
     if(prior?.currency)affectedCurrencies.add(`${prior.company_id}|${prior.currency}`);
     if(--pendingPaymentRows!==0)return;
     if(!affectedCurrencies.size)return;
     // Scope balance reconstruction to the affected tenant; 20,000 other-tenant
       // movements must not be fetched for a single receipt update.
       const affectedCompanies=[...new Set([...affectedCurrencies].map(k=>k.split('|')[0]))];
       const all=affectedCompanies.length===1
         ?tx.objectStore('payments').index('company_id').getAll(affectedCompanies[0])
         :tx.objectStore('payments').getAll();
     all.onerror=()=>failClosed('تعذر قراءة حركات الصندوق لإعادة حساب الأرصدة.');
     all.onsuccess=()=>{
       try{
         const allRows=all.result||[],store=tx.objectStore('payments');
         // The same transaction reads the FINAL staged payment set (puts were
         // enqueued before this read). A collision rolls back receipt, booking,
         // customer, audit and all balance checkpoint changes as one unit.
         const paymentSeen=new Map();
         for(const pay of allRows){
          for(const field of UNIQUE_BUSINESS_FIELDS.payments){
           const number=businessNumber(pay[field]);if(!number)continue;
           const key=JSON.stringify([pay.company_id,field,number]);
           if(!paymentNumbers.has(key))continue; // Do not block edits for unrelated old duplicates.
           const prior=paymentSeen.get(key);
           if(prior&&prior!==String(pay.id))throw Object.assign(Error('رقم '+(field==='receipt_no'?'السند':'الحركة')+' موجود في سند آخر: '+number),{code:'DUPLICATE_BUSINESS_NUMBER',field,number});
           paymentSeen.set(key,String(pay.id));
          }
         }
         // RC4: reconcile the stored booking checkpoint against the FINAL ledger
         // inside the same readwrite transaction. An inconsistency aborts the
         // whole receipt + booking + audit write, not just a UI calculation.
         const affectedBookingKeys=new Set(paymentRows.flatMap(r=>r.booking_id?[String(r.booking_id)]:[]));
         for(const paidRow of allRows){
           if(!affectedBookingKeys.has(String(paidRow.booking_id||'')))continue;
           if(['reversed','voided'].includes(paidRow.status))continue;
           window.MyfntSecurityDepositPolicy.requireKnown(paidRow);
         }
         for(const bookingId of affectedBookingKeys){
           const rowForBooking=paymentRows.find(r=>String(r.booking_id||'')===bookingId);
           const relevantPayments=allRows.filter(r=>String(r.company_id)===String(rowForBooking.company_id)&&String(r.booking_id||'')===bookingId);
           const calculated=window.MyfntSecurityDepositPolicy.sumBookingPaid(relevantPayments,bookingId,{minor:true});
           if(!Number.isSafeInteger(calculated)||calculated<0)throw Error('رصيد الحجز المحسوب غير صالح.');
           // Check the FINAL intended booking state. For a new booking plus
           // its first receipt, IDB may not have written the booking yet when
           // this request is queued. The staged booking is part of this SAME
           // atomic transaction; any failed put aborts both records.
           const stagedBooking=rows.find(r=>r.table==='bookings'&&String(r.id)===bookingId);
           const verifyCheckpoint=booking=>{
             if(!booking){failClosed('FINANCE_BOOKING_MISSING: سند مرتبط بحجز غير موجود.');return;}
             if(String(booking.company_id)!==String(rowForBooking.company_id)){
               failClosed('FINANCE_TENANT_MISMATCH: سند وحجز تابعان لشركتين مختلفتين.');return;
             }
             if(!Number.isSafeInteger(booking.agreed_total_minor)||calculated>booking.agreed_total_minor){failClosed('رصيد الحجز يتجاوز إجماليه المعتمد.','INVALID_BOOKING_BALANCE');return;}
             if(Number(booking.paid_minor)!==calculated)
               failClosed('FINANCE_CHECKPOINT_MISMATCH: رصيد الحجز المخزن لا يطابق سندات السداد المعتمدة.');
           };
           if(stagedBooking){verifyCheckpoint(stagedBooking);continue;}
           const getBooking=tx.objectStore('bookings').get(bookingId);
           getBooking.onerror=()=>failClosed('FINANCE_BOOKING_READ_FAILED: تعذر قراءة رصيد الحجز داخل المعاملة.');
           getBooking.onsuccess=()=>verifyCheckpoint(getBooking.result);
         }
         for(const key of affectedCurrencies){
           const [company,currency]=key.split('|');
           const relevant=allRows.filter(r=>r.company_id===company&&r.currency===currency)
             .sort((a,b)=>String(a.posted_at||'').localeCompare(String(b.posted_at||''))
               ||compareMovementReferences(a.movement_no,b.movement_no)||String(a.id).localeCompare(String(b.id)));
           const opening=controlRowsForBalances.filter(e=>e.company_id===company&&e.currency===currency&&e.kind==='opening')
             .sort((a,b)=>String(b.effective_date).localeCompare(String(a.effective_date)))[0];
           let ledger=Number(opening?.amount_minor||0),cash=ledger;
           if(!Number.isSafeInteger(ledger))throw Error('الرصيد الافتتاحي خارج حدود الدقة');
           for(const r of relevant){
             const date=String(r.posted_at||'').slice(0,10);
             const active=!['reversed','voided'].includes(r.status);
             const delta=(!active||(opening&&date<opening.effective_date))?0:
               window.MyfntSecurityDepositPolicy.cashDeltaMinor(r);
             if(!Number.isSafeInteger(delta))throw Error('مبلغ سند غير صالح لحساب الرصيد');
             ledger+=delta;if(r.payment_method==='cash')cash+=delta;
             if(!Number.isSafeInteger(ledger)||!Number.isSafeInteger(cash))throw Error('الرصيد خارج حدود الدقة الآمنة');
             if(r.balance_after_minor!==ledger||r.cash_after_minor!==cash){
               store.put({...r,balance_after_minor:ledger,cash_after_minor:cash,balance_calculated_at:now()});
             }
           }
         }
       }catch(e){failClosed(e.message||'تعذرت مطابقة أرصدة الصندوق');}
     };
   };
   let controlRowsForBalances=[];
   const isCash=row=>row?.payment_method==='cash' && !['voided','reversed'].includes(row?.status);
   const paymentDate=row=>String(row?.posted_at||'').slice(0,10);
   const closed=(controlRows,row)=>{
    if(!isCash(row))return false;
    const day=paymentDate(row);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!row.currency)return true;
    return controlRows.some(c=>c.company_id===row.company_id&&c.currency===row.currency&&c.kind==='close'&&c.effective_date>=day
      &&!controlRows.some(re=>re.kind==='reopen'&&re.company_id===c.company_id&&re.close_id===c.id));
   };
   const processRows=controlRows=>{
   for(const row0 of rows){
    if(transactionId&&row0.table==='customers'&&!groupTypes.includes('customers'))continue;
    if(mixed&&!creationCurrent()){failClosed("تغيرت الجلسة أثناء الحفظ","CATALOG_SCOPE_CHANGED");return;}
    activeRowContext={
     table:String(row0.table||''),id:String(row0.id||''),
     company_id:String(row0.company_id||''),
     customer_no:row0.table==='customers'?String(row0.customer_no??''):undefined,
     customer_no_key:row0.table==='customers'?String(row0.customer_no_key??''):undefined,
     booking_id:row0.table==='bookings'?String(row0.id||''):undefined
    };
    assertTenantRow(row0.table,row0);
    const row=withFingerprint(row0),store=tx.objectStore(row.table),req=store.get(row.id);
    req.onsuccess=()=>{
      // Preserve legacy identity rows that predate the canonical unique-key index.
      // If the business number is unchanged and the old row has no canonical key,
      // do not backfill that key during an unrelated edit: historical duplicates
      // are intentionally grandfathered and remain visible to identityAudit.
      // Backfilling here would make an otherwise harmless imported-booking edit
      // fail with ConstraintError, then surface as AbortError on a later index read.
      if(req.result&&(row.table==='customers'||row.table==='bookings')){
       const identityField=row.table==='customers'?'customer_no':'booking_no';
       const identityKey=identityField+'_key';
       if(businessNumber(req.result[identityField])===businessNumber(row[identityField]) &&
          !businessNumber(req.result[identityKey])){
        delete row[identityKey];
        row.fingerprint=JSON.stringify(relevantRow(row));
       }
      }
      // A reused UUID must NEVER be moved across tenants during a state mirror.
      // Reject before writing any new values, and atomically roll back the batch.
      if(req.result?.company_id&&String(req.result.company_id)!==String(row.company_id)){
       failClosed('تم منع نقل سجل قائم إلى شركة أخرى أثناء الحفظ المحلي.');return;
      }
      // RC85: فحص التفاؤل يتم داخل معاملة الكتابة، لا عند قراءة الشاشة.
      // يمنع رد مبلغ أو تأكيد حجز بُدّلت حالته في تبويب آخر.
      if(row.table==='bookings'&&expectedBookingStatus&&String(row.id)===String(expectedBookingStatus.id)){
       const prior=req.result;
       const actual=!prior?'missing':prior.status==='cancelled'?'cancelled':prior.status==='archived'?'archived':prior.status==='completed'?'completed':prior.confirmation==='temporary'?'pending':'confirmed';
       if(actual!==String(expectedBookingStatus.status)){
        failClosed('BOOKING_STATUS_CHANGED: تغيرت حالة الحجز في التخزين الدائم؛ لم يُكتب سند أو تدقيق أو تحديث.');return;
       }
      }
      const commitRow=()=>{
      if(mixed&&!creationCurrent()){failClosed('تغيرت الجلسة أثناء الحفظ','CATALOG_SCOPE_CHANGED');return;}
      // P0 RC58: A posted financial document belongs permanently to its original
      // booking. Reassigning it silently would reconcile only the destination
      // booking and leave a stale paid_minor checkpoint on the source booking.
      // A correction must instead reverse the original receipt and issue a new
      // document in the intended booking, with both operations audited.
      if(row.table==='payments'&&req.result){
       const oldBooking=String(req.result.booking_id||'');
       const nextBooking=String(row.booking_id||'');
       if(oldBooking!==nextBooking){
        failClosed('FINANCE_BOOKING_LINK_IMMUTABLE: لا يمكن نقل سند مالي قائم إلى حجز آخر. ألغِ السند محاسبيًا وأنشئ سندًا جديدًا للحجز الصحيح.');return;
       }
       if(String(req.result.currency||'')!==String(row.currency||'')){
        failClosed('FINANCE_CURRENCY_IMMUTABLE: لا يمكن تغيير عملة سند محفوظ. ألغِ السند محاسبيًا وأنشئ سندًا جديدًا.');return;
       }
      }
      // Normalized bulk mirrors must never rewrite company ownership or its identity key.
      // Earlier mirrors omitted owner_user_id and replaced a valid provisioned row.
      if(row.table==='companies' && req.result){
       const existing=req.result;
       if(existing.legacy_id && existing.legacy_id!==row.legacy_id){failClosed('معرّف الشركة الحالي لا يطابق السجل الأصلي');return;}
       if(existing.owner_user_id && existing.owner_user_id!==row.owner_user_id){failClosed('حفظ الشركة مرفوض: مالك مختلف؛ لا ننقل ملكية أي سجل');return;}
       Object.assign(row,{...existing,...row,owner_user_id:existing.owner_user_id||row.owner_user_id,created_at:existing.created_at||row.created_at});
       row.fingerprint=withFingerprint(row).fingerprint;
      }
      const rowPaymentOperation=row.table==='payments'?(paymentOperations?.get?.(row.id)||paymentOperation):null;
      const same=req.result?.fingerprint===row.fingerprint;
      if(row.table==='payments'&&!same){
       // Both old and new cash postings must be outside closed periods.
       if(closed(controlRows,row)||closed(controlRows,req.result)){
        failClosed('فترة الصندوق مغلقة؛ لا يمكن إنشاء أو تصحيح أو إلغاء سند نقدي ضمنها دون إعادة فتح موثقة.');return;
       }
      }
      if(same && !(row.table==='payments'&&rowPaymentOperation)&&!(transactionId&&groupTypes.includes(row.table))){if(row.table==='payments')changedPaymentDone(req.result,req.result);return;}
      if(!same)changed++;
      // A local rewrite must never erase server/adoption evidence learned from push/pull/first adoption.
      if(req.result?.server_version!=null && row.server_version==null)row.server_version=Number(req.result.server_version)||0;
      if(row.table==='bookings'&&req.result?.remote_paid_minor!=null){row.remote_paid_minor=req.result.remote_paid_minor;row.remote_financial_sequence=req.result.remote_financial_sequence||0;}
      if(req.result?.server_adopted===true && row.server_adopted!==true){row.server_adopted=true;row.adoption_id=req.result.adoption_id||null;row.adopted_at=req.result.adopted_at||null;}
      if(req.result?.server_origin===true && row.server_origin!==true)row.server_origin=true;
      if(req.result?.bootstrap_source && !row.bootstrap_source){row.bootstrap_source=req.result.bootstrap_source;row.bootstrap_received_at=req.result.bootstrap_received_at||null;}
      if(!same&&CONFIGURATION_TABLES.has(row.table)){
        // رقم مراجعة محلي متسلسل محفوظ مع الصف؛ لا يعني موافقة Laravel أو إصداره.
        row.local_version=req.result?Number(req.result.local_version||0)+1:1;
        if(!Number.isSafeInteger(row.local_version)) {failClosed('تجاوز عداد مراجعات الإعدادات حدود الدقة');return;}
      }
      // package_version: تاريخ أسعار الباقة، وليس عداد كل عملية حفظ.
      // تتم تهيئته من الصف السابق، ويُزاد فقط إذا تغير السعر وكانت هناك حجوزات
      // مرتبطة فعلياً. هذا الفحص داخل معاملة IDB نفسها المقفلة مع جدول bookings.
      if(row.table==='booking_packages'&&!same){
        row.package_version=req.result?Number(req.result.package_version||1):1;
        if(!Number.isSafeInteger(row.package_version)||row.package_version<1){
          failClosed('إصدار سعر الباقة السابق غير صالح.');return;
        }
      }
      let configRevisionId=null;
      if(!same){
       const writeRequest=store.put(row);
       writeRequest.onerror=()=>{
        const cause=writeRequest.error;
        if(!firstRequestFailure)firstRequestFailure={
         phase:'store.put',store:row.table,requestError:{name:cause?.name||'IndexedDBError',message:cause?.message||''},
         row:{id:String(row.id||''),company_id:String(row.company_id||''),
          business_number:row.table==='customers'?String(row.customer_no??''):
           row.table==='bookings'?String(row.booking_no??''):undefined,
          canonical_key:row.table==='customers'?String(row.customer_no_key??''):
           row.table==='bookings'?String(row.booking_no_key??''):undefined}
        };
        failClosed('فشل حفظ سجل '+row.table+' بسبب '+(cause?.name||'IndexedDBError')+
         (cause?.message?' — '+cause.message:'')+'؛ تم حفظ تفاصيل التشخيص محليًا.');
       };
       if(CONFIGURATION_TABLES.has(row.table)){
        // The draft and the entity commit together or neither commits.
        // This ledger is NOT proof of remote delivery or approval.
        const key='config-entity-revision:'+row.company_id+':'+row.table+':'+row.id;
        const meta=tx.objectStore('local_meta'),revision=crypto.randomUUID(),stamp=now();configRevisionId=revision;
        const previous=meta.get(key);
        previous.onsuccess=()=>{
         const prior=previous.result?.value||{};
         meta.put({id:key,workspace:getWorkspace(),updated_at:stamp,value:{
          companyId:row.company_id,entityType:row.table,entityId:row.id,
          status:'pending',localRevision:revision,baseServerVersion:Number(req.result?.server_version??prior.serverVersion??0),
          serverVersion:Number(prior.serverVersion||0),updatedAt:stamp,
          // Keep only the former revision's identifier, not an extra full record.
          supersedes:prior.localRevision||null
         }});
        };
        previous.onerror=()=>failClosed('تعذر تسجيل مراجعة الإعدادات المحلية');
       }
      }
      if(row.table==='payments')changedPaymentDone(row,req.result);
      // RC110: the same atomic IndexedDB transaction persists the paid_minor
      // checkpoint, but this bookkeeping-only booking write must NOT create a
      // bookings/upsert command or increase Laravel's commercial booking version.
      // The payments command carries the independent derived_financial event.
      // A deposit that ALSO changes pending -> confirmed fails this predicate,
      // and continues through the ordinary commercial booking command path.
      if(row.table==='bookings'&&hasPaymentWrite&&onlyDerivedBookingBalance(req.result,row))return;
      if(!queueEnabled||DEVICE_ONLY_TABLES.has(row.table)||row.sync_scope==='device'||(!SYNCABLE.has(row.table)&&!(row.table==='payments'&&rowPaymentOperation)))return;
      if(transactionId&&['customers','bookings','payments','booking_audit','payment_audit'].includes(row.table)&&!groupTypes.includes(row.table)){failClosed('V2_GROUP_MEMBER_MISSING');return;}
      const key=changeKey(row),lookup=q.index('entity_key').getAll(key);
      lookup.onsuccess=()=>{
       if(mixed&&!creationCurrent()){failClosed('تغيرت الجلسة أثناء الحفظ','CATALOG_SCOPE_CHANGED');return;}
       const existing=lookup.result||[];
       if(existing.some(x=>x.transaction_id&&SYNC_ACTIVE.has(x.status))){failClosed('هذا السجل ضمن معاملة تنتظر الاعتماد؛ لم يُغيّر محتواها.');return;}
       if(transactionId&&groupTypes.includes(row.table)&&(existing.some(x=>SYNC_ACTIVE.has(x.status))||(req.result&&(!serverEvidence(req.result)||!Number(req.result.server_version)||['booking_audit','payment_audit'].includes(row.table))))){failClosed('يلزم اعتماد التغيير السابق على السجل قبل تعديله؛ لم تتغير بياناته.');return;}
       if(transactionId&&groupTypes.includes(row.table)&&row.table==='payments'&&((rowPaymentOperation==='create')===Boolean(req.result))){failClosed('نوع العملية المالية لا يطابق السند المحفوظ.');return;}
       if(row.table==='payments'&&existing.some(x=>['sending','failed','review_held'].includes(x.status)&&Number(x.attempts||0)>0)){
        failClosed('هذا السند له محاولة إرسال لم تُحسم بعد. اختر «مزامنة وإصلاح آمن» ثم أعد فتح السند.');return;
       }
       const old=existing.filter(x=>['pending','failed'].includes(x.status)&&(row.table!=='payments'||(Number(x.attempts||0)===0&&!x.local_ack)));
       const openConflict=existing.find(x=>x.status==='conflict');
       const pendingCreate=row.table==='payments'&&old.some(x=>x.operation==='create');
       for(const command of old){command.status='superseded';command.updated_at=now();q.put(command);}
       // Superseding a queued op creates a fresh idempotency key; the server may already have accepted the old one.
       // Any version mismatch must become a visible conflict, never a silent overwrite.
       const id=crypto.randomUUID();
       let op=row.table==='sms_approvals'?'approve':row.table==='payments'?
        ({edit:'correct',correct:'correct',void:'reverse',reverse:'reverse',create:'create'}[rowPaymentOperation]||'create'):
        (row.table==='bookings'&&row.status==='archived'?'archive':'upsert');
       // A payment created and then edited before its first remote push is
       // still a CREATE with final values. A locally-created and voided
       // payment never existed remotely, so do not enqueue an impossible
       // REVERSE against a nonexistent server payment. Audit remains local.
       op=compactPaymentOperation(pendingCreate,op);
       if(op===null)return;
       let payload=apiPayload(row);
       if(mixed&&row.table==='bookings')payload.creation_base_minor=row.creation_base_minor;
       if(op==='correct')payload={payment_id:row.id,corrected_amount_minor:row.amount_minor,
        corrected_at:row.posted_at,direction:row.direction,payment_method:row.payment_method,external_reference:row.external_reference,tag:row.tag,tag_code:row.tag_code,category_code:row.category_code,memo:row.memo,reason:paymentReason};
       if(op==='reverse')payload={payment_id:row.id,reason:paymentReason};
       if(openConflict){openConflict.latest_local_payload=payload;openConflict.latest_local_operation=op;openConflict.local_changed_at=now();openConflict.updated_at=openConflict.local_changed_at;q.put(openConflict);return;}
       q.put({id,op_id:id,workspace:getWorkspace(),company_id:row.company_id,
        entity_key:key,entity_type:row.table,entity_id:row.id,operation:op,payload,...(row.table==='payments'?{queue_booking_id:row.booking_id??null,queue_customer_id:row.customer_id??null}:{}),...(configRevisionId?{config_revision_id:configRevisionId}:{}),
        base_version:Number(req.result?.server_version)||0,created_at:now(),updated_at:now(),status:'pending',attempts:0,next_attempt_at:null,last_error:null,...(transactionId&&groupTypes.includes(row.table)?{transaction_id:transactionId,group_types:groupTypes,queue_group_order:groupOrder,...(mixed?{creation_details_contract:1}:{})}: {})});
      };
      };
      if(rejectExistingBookings&&row.table==='bookings'&&req.result){
       failClosed('الحجز موجود بالفعل في قاعدة البيانات المحلية؛ تم منع الاستيراد المكرر.');return;
      }
      // RC82: الأرصدة وروابط السندات لا تُعدّل نتيجة تحرير الباقة أو موعد المناسبة أو اسم العميل.
      // يتم التحقق داخل نفس معاملة IndexedDB؛ لقطة RAM قد تكون قديمة بعد سند من تبويب آخر.
      if(row.table==='bookings'&&req.result){
       if(!hasPaymentWrite&&Number(row.paid_minor)!==Number(req.result.paid_minor)){
         failClosed('تغير رصيد الحجز بعد فتح التعديل. أعد فتح الحجز لقراءة سنداته الجديدة؛ لم تُعدّل أي بيانات.');return;
       }
       if(String(row.customer_id)!==String(req.result.customer_id)){
         const linked=tx.objectStore('payments').index('company_booking').getAll([row.company_id,row.id]);
         linked.onsuccess=()=>{
           if((linked.result||[]).length){
             failClosed('لا يمكن نقل حجز لديه سندات إلى ملف عميل آخر. يمكنك تعديل اسم العميل على ملفه الحالي دون تغيير المعرف.');return;
           }
           commitRow();
         };
         linked.onerror=()=>failClosed('تعذر فحص سندات الحجز قبل تغيير العميل');
         return;
       }
      }
      // Customer and booking references are company scoped, and checked on EVERY
      // durable writer, not just import. The cursor covers 001 vs 1 collisions.
      if((row.table==='bookings'||row.table==='customers')&&businessNumber(row[row.table==='bookings'?'booking_no':'customer_no'])){
       const field=row.table==='bookings'?'booking_no':'customer_no',idx=row.table==='bookings'?'company_booking_no':'company_customer_no';
       // Most edits preserve the display reference. An existing unchanged number
       // need not rescan the entire company, keeping frequent edits inexpensive.
       // Existing historical duplicates remain visible in identityAudit.
       if(req.result&&businessNumber(req.result[field])===businessNumber(row[field])){commitRow();return;}
       // Use canonical, already UNIQUE, company-scoped business-number index.
       // A full-company cursor was previously launched after a getAll request,
       // and its generic onerror concealed the real IndexedDB failure.
       // The unique key protects 001 / 1 / Arabic-digit variants consistently.
       const canonical=businessNumber(row[field]);
       const uniqueIndex=row.table==='bookings'?'company_booking_no_unique':'company_customer_no_unique';
       const duplicate=store.index(uniqueIndex).get([row.company_id,canonical]);
       duplicate.onsuccess=()=>{
        if(duplicate.result&&String(duplicate.result.id)!==String(row.id)){
         failClosed('رقم '+(field==='booking_no'?'الحجز':'العميل')+' مستخدم بالفعل: '+row[field]);return;
        }
        // Also guard historical rows stored without the normalized _key field.
        // This exact-format check needs only the existing indexed key.
        const legacy=store.index(idx).getAll([row.company_id,row[field]]);
        legacy.onsuccess=()=>{
         if((legacy.result||[]).some(existing=>String(existing.id)!==String(row.id))){
          failClosed('رقم '+(field==='booking_no'?'الحجز':'العميل')+' مستخدم بالفعل: '+row[field]);return;
         }
         commitRow();
        };
        legacy.onerror=()=>failClosed('تعذر فحص فهرس الرقم الأصلي: '+(legacy.error?.name||tx.error?.name||'IndexedDB'));
       };
       duplicate.onerror=()=>{
        const first=firstRequestFailure;
        const detail=first
         ?'؛ السبب الأول: '+first.phase+' / '+first.store+' / '+first.requestError.name+' — '+first.requestError.message
         :'؛ لا يوجد فشل طلب سابق مسجل في هذه المعاملة';
        failClosed((abortReason?.message||'تعذر فحص فهرس الرقم الموحّد: '+(duplicate.error?.name||tx.error?.name||'IndexedDB'))+detail);
       };
       return;
      }
      // فحص ارتباط الباقة بالحجوزات بعد قراءة النسخة المخزنة، وقبل commitRow.
      // إبقاء المتجرين داخل نفس معاملة الكتابة يمنع سباق الحجوزات بين التبويبات.
      if(row.table==='booking_packages' && req.result){
        const old=req.result;
        const changedPrice=
          Number(old.regular_price_minor??0)!==Number(row.regular_price_minor??0)||
          (old.season_price_minor==null?null:Number(old.season_price_minor))!==
          (row.season_price_minor==null?null:Number(row.season_price_minor));
        if(changedPrice){
          const scan=tx.objectStore('bookings').index('company_id').openCursor(IDBKeyRange.only(row.company_id));
          scan.onsuccess=()=>{
            const cursor=scan.result;
            if(!cursor){commitRow();return;}
            if(String(cursor.value?.package_id||'')===String(row.id)){
              const prior=Number(old.package_version||1);
              if(!Number.isSafeInteger(prior)||prior>=Number.MAX_SAFE_INTEGER){
                failClosed('تعذر تحديث إصدار سعر الباقة بسبب تجاوز حدود الدقة.');return;
              }
              row.package_version=prior+1;
              commitRow();return;
            }
            cursor.continue();
          };
          scan.onerror=()=>failClosed('تعذر فحص حجوزات الباقة داخل عملية الحفظ');
          return;
        }
      }
      commitRow();
     };
   }
   };
   // Check financial foreign keys inside the SAME readwrite transaction as the
   // payment write. Validate staged entities too (new booking + first receipt).
   const verifyPaymentRelations=done=>{
    if(!paymentRows.length){done();return;}
    const staged=(table,id)=>rows.find(r=>r.table===table&&String(r.id)===String(id));
    let pending=paymentRows.length,failed=false;
    const rejectRelation=message=>{if(failed)return;failed=true;failClosed(message);};
    const finished=()=>{if(--pending===0&&!failed)done();};
    for(const pay of paymentRows){
     const checkCustomer=booking=>{
      if(failed)return;
      if(booking){
       if(String(booking.company_id)!==String(pay.company_id)){rejectRelation('السند مرتبط بحجز يخص شركة أخرى');return;}
       if(booking.customer_id&&pay.customer_id&&String(booking.customer_id)!==String(pay.customer_id)){
        rejectRelation('عميل السند لا يطابق عميل الحجز');return;
       }
      }
      if(!pay.customer_id){finished();return;}
      const customer=staged('customers',pay.customer_id);
      if(customer){if(String(customer.company_id)!==String(pay.company_id))rejectRelation('عميل السند يخص شركة أخرى');else finished();return;}
      const req=tx.objectStore('customers').get(pay.customer_id);
      req.onsuccess=()=>{if(!req.result)rejectRelation('عميل السند غير موجود في قاعدة البيانات');
       else if(String(req.result.company_id)!==String(pay.company_id))rejectRelation('عميل السند يخص شركة أخرى');
       else finished();};
      req.onerror=()=>rejectRelation('تعذر التحقق من عميل السند');
     };
     if(!pay.booking_id){checkCustomer(null);continue;}
     const booking=staged('bookings',pay.booking_id);
     if(booking){checkCustomer(booking);continue;}
     const req=tx.objectStore('bookings').get(pay.booking_id);
     req.onsuccess=()=>{if(!req.result)rejectRelation('الحجز المرتبط بالسند غير موجود في قاعدة البيانات');else checkCustomer(req.result);};
     req.onerror=()=>rejectRelation('تعذر التحقق من الحجز المرتبط بالسند');
    }
   };
   // Validate booking -> customer inside the same write transaction.
   // This is not a preflight on an incomplete in-memory customer list.
   const verifyBookingRelations=done=>{
    const bookings=rows.filter(r=>r.table==='bookings'&&r.customer_id);
    if(!bookings.length){done();return;}
    const stagedCustomers=new Map(rows.filter(r=>r.table==='customers').map(r=>[String(r.id),r]));
    let remaining=bookings.length,failed=false;
    const rejectLink=message=>{if(failed)return;failed=true;failClosed(message);};
    const verifyCustomer=(booking,customer)=>{
     if(failed)return;
     if(!customer){rejectLink('عميل الحجز غير موجود في قاعدة البيانات');return;}
     if(String(customer.company_id)!==String(booking.company_id)){
      rejectLink('عميل الحجز تابع لشركة أخرى');return;
     }
     if(--remaining===0&&!failed)done();
    };
    for(const booking of bookings){
     const customer=stagedCustomers.get(String(booking.customer_id));
     if(customer){verifyCustomer(booking,customer);continue;}
     const req=tx.objectStore('customers').get(booking.customer_id);
     req.onsuccess=()=>verifyCustomer(booking,req.result);
     req.onerror=()=>rejectLink('تعذر قراءة عميل الحجز للتحقق من العلاقة');
    }
   };
   // RC86 — أي مراجعة جديدة ترتبط بالأب الدائم داخل معاملة الكتابة نفسها.
   // فحص النسخ الشاملة يسمح بحفظ مراجعات قديمة يتيمة دون إتلافها،
   // لكنه لا يسمح بصناعة مراجعات يتيمة جديدة أثناء تعديل/إنشاء حجز.
   const verifyAuditRelations=done=>{
    const audits=rows.filter(r=>r.table==='booking_audit'||r.table==='payment_audit');
    if(!audits.length){done();return;}
    const staged=new Map(rows.map(r=>[r.table+'|'+String(r.id),r]));
    let remaining=audits.length,failed=false;
    const reject=message=>{if(failed)return;failed=true;failClosed(message);};
    for(const audit of audits){
     const parentTable=audit.table==='booking_audit'?'bookings':'payments';
     const parentId=String(audit.table==='booking_audit'?audit.booking_id||'':audit.payment_id||'');
     if(!parentId){reject('مراجعة جديدة دون معرف حجز أو سند: '+audit.id);break;}
     const check=parent=>{
      if(failed)return;
      if(!parent||String(parent.company_id)!==String(audit.company_id)){
       reject('مراجعة جديدة مرتبطة بسجل مفقود أو بشركة أخرى: '+audit.id);return;
      }
      if(--remaining===0&&!failed)done();
     };
     const inBatch=staged.get(parentTable+'|'+parentId);
     if(inBatch){check(inBatch);continue;}
     const request=tx.objectStore(parentTable).get(parentId);
     request.onsuccess=()=>check(request.result);
     request.onerror=()=>reject('تعذرت قراءة أصل المراجعة أثناء حفظ '+audit.id);
    }
   };
   const verifyCatalogLifecycle=done=>{
    if(!hasBookingWrite||!CATALOG_CAPABILITY.transportReady){done();return;}
    const guard=window.MyfntCatalogLocalWrite?.checkBookingBatch,policy=window.MyfntBookingDetailsFeatures;
    if(typeof guard!=='function'||typeof policy?.allows!=='function'){failClosed('تعذر تهيئة حارس تفاصيل الحجز','CATALOG_GUARD_UNAVAILABLE');return;}
    guard(tx,rows.filter(r=>r.table==='bookings'),c=>({duplicate_check:policy.allows('duplicate_check',c)===true})).then(done,e=>failClosed(e.code==='CATALOG_PRODUCT_DATE_OCCUPIED'?'أحد أصناف الحجز بلغ الحد اليومي في الموعد المطلوب.':e.code==='CATALOG_BOOKING_CURRENCY_IMMUTABLE'?'لا يمكن تغيير عملة حجز مرتبط بتفاصيل محفوظة.':String(e.message||e),e.code||'CATALOG_LIFECYCLE_FAILED'));
   };
   const begin=()=>verifyCatalogLifecycle(()=>verifyBookingRelations(()=>verifyAuditRelations(()=>{
   if(hasPaymentWrite){
    const controlRequest=rows.every(r=>r.company_id===rows[0]?.company_id)?tx.objectStore('cashbox_controls').index('company_id').getAll(rows[0].company_id):tx.objectStore('cashbox_controls').getAll();
    controlRequest.onsuccess=()=>{controlRowsForBalances=controlRequest.result||[];verifyPaymentRelations(()=>processRows(controlRowsForBalances));};
    controlRequest.onerror=()=>failClosed('تعذر قراءة سجل إغلاق الصندوق ضمن معاملة الحفظ المالي.');
   }else processRows([]);
   })));
   const beginMixed=()=>{
    if(!mixed){begin();return;}
    const catalog=window.MyfntCatalogLocalWrite,policy=window.MyfntBookingDetailsFeatures,pricing=window.MyfntBookingCreationDraft?.(catalog);
    if(typeof catalog?.stageCreationItems!=='function'||typeof policy?.allows!=='function'||!pricing){failClosed('محرك تفاصيل الحجز غير جاهز','CREATION_DETAILS_NOT_READY');return;}
    const booking=rows.find(r=>r.table==='bookings');
    catalog.stageCreationItems(tx,{booking,draft:creationDetails,scope:creationScope,flagsFor:()=>Object.fromEntries(['details','products','addons','duplicate_check'].map(f=>[f,policy.allows(f,creationScope.companyId)===true])),current:creationCurrent,uuid:()=>crypto.randomUUID(),stamp:now(),transactionId,groupTypes,groupOrder,pricing}).then(n=>{changed+=n;begin();},e=>failClosed(e.message,e.code||'CATALOG_CREATION_FAILED'));
   };
   const prepareGroup=()=>{
    if(!transactionId){begin();return;}
    // Only members of the outbound group can be removed. The derived booking
    // checkpoint is already excluded for an ordinary payment and still persists locally.
    const candidates=rows.filter(r=>groupTypes.includes(r.table)&&(r.table==='customers'||r.table==='bookings'&&hasPaymentWrite));
    let pending=candidates.length;
    const finalize=()=>{if(groupTypes.includes('bookings')!==groupTypes.includes('booking_audit')||groupTypes.includes('payments')!==groupTypes.includes('payment_audit')||groupTypes.length<2){failClosed('معاملة غير مكتملة: سجل التدقيق أو السجل الأصلي مفقود.','V2_GROUP_INCOMPLETE');return;}beginMixed();};
    if(!pending){finalize();return;}
    for(const row of candidates){const read=tx.objectStore(row.table).get(row.id);read.onsuccess=()=>{const prior=read.result;
      if(prior&&prior.company_id===row.company_id&&(row.table==='customers'?JSON.stringify(stableValue(apiPayload(prior)))===JSON.stringify(stableValue(apiPayload(row))):onlyDerivedBookingBalance(prior,row))){
       const memberIndex=groupTypes.indexOf(row.table);
       if(memberIndex>=0)groupTypes.splice(memberIndex,1);
      }
      if(--pending===0)finalize();};read.onerror=()=>failClosed('تعذر تجهيز مجموعة المعاملة قبل الحفظ');}
   };
   if(transactionId){const meta=tx.objectStore('local_meta'),id='sync-group-clock:'+getWorkspace(),r=meta.get(id);
    r.onsuccess=()=>{const prior=Number(r.result?.value||0);groupOrder=Math.max(Date.now(),Number.isSafeInteger(prior)?prior+1:0);meta.put({id,workspace:getWorkspace(),updated_at:now(),value:groupOrder});prepareGroup();};r.onerror=()=>failClosed('تعذر تحديد ترتيب المعاملة المحلية');
   }else prepareGroup();
   tx.oncomplete=()=>{if(changed>0){document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-domain-write');if(queueEnabled)document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{count:changed}}));}resolve(changed);};
   tx.onerror=event=>{
    const requestError=event?.target?.error;
    if(requestError&&!firstRequestFailure)firstRequestFailure={
     phase:'transaction.onerror',store:activeRowContext?.table||'unknown',
     requestError:{name:requestError.name||'Error',message:requestError.message||''},
     row:activeRowContext
    };
    if(!abortReason&&requestError)abortReason=Error('تعذر حفظ السجل في IndexedDB: '+(requestError.name||'خطأ')+' — '+(requestError.message||''));
    publishWriteDiagnostic(abortReason?.message||'IndexedDB transaction error');
   };
   tx.onabort=()=>{
    const message=abortReason?.message||('أوقفت IndexedDB معاملة الحفظ ('+(tx.error?.name||'AbortError')+').');
    const diagnostic=publishWriteDiagnostic(message,{aborted:true});
    // An intentional transaction abort is not necessarily a console error.
    // Keep a redacted structural event in the persistent diagnostics log too.
    try{window.MyfntUnifiedDiagnostics?.record?.('local-write-failure',diagnostic.message,{code:diagnostic.code,atomicGroup:diagnostic.atomicGroup});}catch{}
    reject(Object.assign(Error(message+' لم يتم اعتماد التغيير. تفاصيل التشخيص محفوظة في جلسة التطبيق.'),{code:diagnostic.code}));
   };
  });
 }
 // Resolve imported/legacy booking identities against the durable company-scoped row.
 // A deterministic UUID derived from a UI legacy id is only a candidate: older
 // imports may have been stored under a different canonical key. Never create a
 // second booking when that candidate misses; resolve by exact legacy_id/booking_no.
 async function resolveDurableBookingId(bookingLegacyId){
  const requested=String(bookingLegacyId??'').trim();
  if(!requested)throw Error('معرّف الحجز مفقود؛ أُوقف التعديل دون تغيير البيانات.');
  const db=await open(),candidate=await uuidFor('bookings',requested);
  const direct=await once(db.transaction('bookings','readonly').objectStore('bookings').get(candidate));
  if(direct){
   if(String(direct.company_id)!==String(await uuidFor('companies',owner().companyId)))throw Error('الحجز المحدد لا يتبع الشركة الحالية.');
   return direct;
  }
  const companyId=await uuidFor('companies',owner().companyId);
  const durable=await once(db.transaction('bookings','readonly').objectStore('bookings').index('company_id').getAll(companyId));
  const ui=(Array.isArray(state.bookings)?state.bookings:[]).find(b=>String(b?.id)===requested||String(b?.legacyId||'')===requested)||null;
  const bookingNo=String(ui?.bookingNo||ui?.booking_no||'').trim();
  const matches=durable.filter(row=>String(row.legacy_id||'')===requested||String(row.id||'')===requested||(bookingNo&&String(row.booking_no||'')===bookingNo));
  if(matches.length===1)return matches[0];
  if(matches.length>1)throw Error('تعذر تحديد الحجز المستورد: توجد أكثر من مطابقة للمعرّف أو رقم الحجز. لم تُعدل أي بيانات.');
  throw Error('لم يتم العثور على الحجز في قاعدة البيانات بعد مطابقة المعرّف القديم والرقم التسلسلي. لم تُعدل أي بيانات.');
 }
 // A payment write updates the existing booking balance, never its customer identity.
 // Read the committed parent relationship rather than a partially hydrated UI snapshot.
 // PERF17: Status changes must patch the durable booking, never remap a
 // partially hydrated imported booking/customer/payment aggregate.
 // RC85 — حد واحد لحفظ انتقال الحالة وسند الرد وسجل التدقيق وأمر المزامنة.
 // لا نعيد تحويل الحجز المستورد من RAM: نحافظ على معرفه وعلاقاته وحقوله الأصلية.
 async function updateBookingStatus(legacyId,uiStatus,{expectedStatus=null,auditEvent=null,refundReceiptLegacyId=null}={}){
  const status=String(uiStatus||'');
  if(!['pending','confirmed','cancelled','completed','archived'].includes(status))
   throw Error('حالة الحجز المطلوبة غير صالحة؛ لم تتغير البيانات.');
  if(!auditEvent?.id||!auditEvent?.kind||!auditEvent?.at)
   throw Error('عملية تغيير حالة الحجز تتطلب سجل تدقيق موثقًا داخل المعاملة.');
  if(expectedStatus===null)throw Error('يجب تحديد حالة الحجز المتوقعة قبل تثبيت التغيير.');
  if(refundReceiptLegacyId&&status!=='cancelled')throw Error('سند رد العربون لا يصح إلا عند إلغاء الحجز.');
  return serialWrite(async()=>{
   if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت بيانات الحجز في تبويب آخر؛ أعد تحميل الصفحة.');
   const durable=await resolveDurableBookingId(legacyId);
   const companyId=await uuidFor('companies',owner().companyId);
   if(String(durable.company_id)!==String(companyId))throw Error('الحجز تابع لشركة مختلفة.');
   const normalizedStatus=row=>row.status==='cancelled'?'cancelled':row.status==='archived'?'archived':row.status==='completed'?'completed':row.confirmation==='temporary'?'pending':'confirmed';
   if(normalizedStatus(durable)!==String(expectedStatus))throw Error('تغيرت حالة الحجز الدائمة؛ أعد فتح الحجز قبل العملية.');
   const stamp=now();
   const target={...durable,table:'bookings',status:status==='archived'?'archived':status==='cancelled'?'cancelled':status==='completed'?'completed':'active',
    confirmation:status==='pending'?'temporary':'confirmed',
    temporary_expires_at:status==='pending'?durable.temporary_expires_at:null,local_updated_at:stamp};
   if(status==='cancelled'){
    const decision=String(auditEvent.after?.cancellationSettlement||'');
    target.cancellation_settlement=refundReceiptLegacyId?'refund':decision==='keep'?'keep':'';
    target.cancellation_reason=decision==='keep'?String(auditEvent.after?.cancellationReason||'').trim():'';
   }
   const auditRow={table:'booking_audit',id:await uuidFor('booking_audit',auditEvent.id),company_id:companyId,
    legacy_id:String(auditEvent.id),booking_id:String(durable.id),action:String(auditEvent.kind),
    changed_fields:Array.isArray(auditEvent.changedFields)?clone(auditEvent.changedFields):['status'],
    reason:String(auditEvent.label||'تغيير حالة الحجز'),happened_at:date(auditEvent.at),
    before_json:auditEvent.before?clone(auditEvent.before):{status:expectedStatus},
    after_json:auditEvent.after?clone(auditEvent.after):{status},source:'offline_demo'};
   const rows=[target,auditRow];
   let paymentOperations=null;
   if(refundReceiptLegacyId){
    // تحويل سند الصرف من مصدره المالي مرة واحدة، مع عدم إعادة كتابة السندات القديمة.
    const source=await rowsFromState({entity:'bookings',id:String(legacyId),initialPaymentLegacyId:String(refundReceiptLegacyId)});
    const requestedId=await uuidFor('payments',refundReceiptLegacyId);
    const payment=source.find(r=>r.table==='payments'&&String(r.id)===String(requestedId));
    const paymentAudits=source.filter(r=>r.table==='payment_audit'&&String(r.payment_id)===String(requestedId));
    if(!payment||paymentAudits.length!==1)throw Error('سند الإرجاع أو سجل تدقيقه غير مكتمل؛ لم يُلغَ الحجز.');
    payment.booking_id=String(durable.id);payment.customer_id=String(durable.customer_id);
    payment.company_id=companyId;
    if(payment.direction!=='out'||payment.tag_code!=='booking_payment'||payment.status!=='posted'||
       payment.currency!==durable.currency||payment.amount_minor!==Number(durable.paid_minor)||payment.amount_minor<=0)
     throw Error('سند رد العربون لا يساوي رصيد الحجز المحفوظ؛ أوقفنا العملية لمنع صرف مكرر.');
    target.paid_minor=0;
    rows.push(payment,...paymentAudits.map(r=>({...r,company_id:companyId,payment_id:String(payment.id)})));
    paymentOperations=new Map([[payment.id,'create']]);
   }
   // saveBatch يتحقق من حالة الحجز السابقة داخل نفس المعاملة التي تحفظ
   // السند والرصيد وسجلي التدقيق وsync_queue عند توفر Laravel الحقيقي.
   const changed=await saveBatch(rows,{paymentOperations,atomicBooking:true,
    expectedBookingStatus:{id:String(durable.id),status:String(expectedStatus)},
    paymentReason:refundReceiptLegacyId?'رد كامل للعربون عند إلغاء الحجز':''});
   return {changed,bookingId:durable.id,status,refunded:Boolean(refundReceiptLegacyId)};
  });
 }
 async function canonicalFinancialCustomer(bookingLegacyId){
  const resolved=await resolveDurableBookingId(bookingLegacyId);
  const expectedId=String(resolved.id||'');
  const companyId=String(resolved.company_id||'');
  if(!expectedId||!companyId)throw Error('تعذر تحديد المفتاح الدائم للحجز المستورد؛ لم تُنفذ أي حركة مالية.');
  const db=await open();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(['bookings','customers'],'readwrite');
   const bookings=tx.objectStore('bookings'),customers=tx.objectStore('customers');
   let result=null,issue=null,finished=false;
   const fail=error=>{if(issue)return;issue=error instanceof Error?error:Error(String(error||'تعذر التحقق من الحجز المستورد'));try{tx.abort();}catch{}};
   const ensureBooking=booking=>{
    if(issue||finished)return;
    if(!booking){fail(Error('تعذر العثور على الحجز داخل معاملة IndexedDB بعد مطابقة هويته الدائمة. أُوقفت العملية دون تعديل.'));return;}
    if(String(booking.company_id)!==companyId){fail(Error('الحجز المستورد تابع لشركة مختلفة؛ لم تُنفذ أي حركة مالية.'));return;}
    const bookingId=String(booking.id);
    const finishWithCustomer=(customerId,recovered=false)=>{
     if(issue||finished)return;
     result={bookingId,customerId:String(customerId),companyId,recovered};
    };
    const recoverCustomer=()=>{
     const name=String(booking.customer_name_snapshot||'').trim();
     if(!name){fail(Error('الحجز المستورد لا يحتوي ارتباط عميل أو اسمًا محفوظًا لاستعادة الارتباط بأمان.'));return;}
     const customerId=booking.customer_id?String(booking.customer_id):crypto.randomUUID();
     const phone=String(booking.customer_phone_snapshot||'').replace(/[^0-9+]/g,'');
     const normalized=name.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
     const customer={id:customerId,table:'customers',company_id:companyId,legacy_id:'recovered-finance:'+String(booking.legacy_id||booking.id),customer_no:'',name,phone_e164:phone||null,phone_key:phone.replace(/\D/g,''),name_key:normalized,search_text:[booking.booking_no,name,phone].filter(Boolean).join(' '),address:'',notes:'',created_at:booking.local_created_at||now(),updated_at:now()};
     const put=customers.put(customer);
     put.onsuccess=()=>{
      booking.customer_id=customerId;booking.fingerprint=withFingerprint(booking).fingerprint;booking.updated_at=now();
      const save=bookings.put(booking);save.onsuccess=()=>finishWithCustomer(customerId,true);save.onerror=()=>fail(save.error||Error('تعذر حفظ ارتباط عميل الحجز المستورد'));
     };
     put.onerror=()=>fail(put.error||Error('تعذر استعادة ملف العميل المستورد'));
    };
    if(!booking.customer_id){recoverCustomer();return;}
    const q=customers.get(String(booking.customer_id));
    q.onsuccess=()=>{
     if(issue)return;
     const customer=q.result;
     if(customer){if(String(customer.company_id)!==companyId){fail(Error('ارتباط العميل الدائم لا يطابق شركة الحجز؛ لم تُعدل أي بيانات.'));return;}finishWithCustomer(booking.customer_id,false);return;}
     recoverCustomer();
    };
    q.onerror=()=>fail(q.error||Error('تعذرت قراءة ملف العميل المستورد'));
   };
   // First try the exact durable primary key returned by the company-scoped resolver.
   const direct=bookings.get(expectedId);
   direct.onsuccess=()=>{
    if(direct.result){ensureBooking(direct.result);return;}
    // Fallback inside the SAME transaction: tolerate legacy rows whose key path
    // differs from the mapped UI candidate, but only accept one exact tenant match.
    const scan=bookings.index('company_id').getAll(companyId);
    scan.onsuccess=()=>{
     const rows=scan.result||[];
     const exact=rows.filter(row=>String(row.id||'')===expectedId);
     let matches=exact;
     if(!matches.length&&resolved.legacy_id!=null&&String(resolved.legacy_id)!=='')
      matches=rows.filter(row=>String(row.legacy_id||'')===String(resolved.legacy_id));
     if(!matches.length&&resolved.booking_no!=null&&String(resolved.booking_no)!=='')
      matches=rows.filter(row=>businessNumber(row.booking_no)===businessNumber(resolved.booking_no));
     if(matches.length!==1){fail(Error(matches.length>1?'تعذر تحديد الحجز المستورد داخل المعاملة: توجد سجلات متطابقة. لم تُنفذ أي حركة.':'الحجز المستورد غير موجود داخل قاعدة البيانات في لحظة الحفظ؛ لم تُعدل أي بيانات.'));return;}
     ensureBooking(matches[0]);
    };
    scan.onerror=()=>fail(scan.error||Error('تعذرت مطابقة الحجز المستورد داخل معاملة الحفظ'));
   };
   direct.onerror=()=>fail(direct.error||Error('تعذرت قراءة الحجز المستورد داخل معاملة الحفظ'));
   tx.oncomplete=()=>{finished=true;if(result)resolve(result);else reject(issue||Error('اكتملت معاملة ربط العميل دون نتيجة مؤكدة.'));};
   tx.onerror=()=>{if(!issue)issue=tx.error||Error('فشلت معاملة ربط العميل بالحجز المستورد');};
   tx.onabort=()=>{finished=true;reject(issue||tx.error||Error('أُجهضت معاملة التحقق من الحجز المستورد دون اعتماد أي تغيير.'));};
  });
 }
 async function preserveFinancialCustomer(rows,bookingLegacyId){
  const relation=await canonicalFinancialCustomer(bookingLegacyId);
  let paymentRows=0;
  for(const row of rows){
   if(row.table==='customers')continue;
   if(row.table==='bookings'&&String(row.id)!==relation.bookingId){
    // Payment-only operations do not normally include the booking row. If a
    // caller includes it, align it to the durable primary key before saving.
    row.id=relation.bookingId;
   }
   if(row.table==='bookings'||row.table==='payments'){
    if(String(row.company_id)!==relation.companyId)throw Error('الشركة في بيانات السند لا تطابق السجل الدائم');
    if(row.table==='bookings')row.customer_id=relation.customerId;
    if(row.table==='payments'){
     row.booking_id=relation.bookingId;
     row.customer_id=relation.customerId;
     paymentRows++;
    }
   }
  }
  if(!paymentRows)throw Error('لم يُنتج مسار الحفظ سندًا ماليًا مرتبطًا بالحجز الدائم؛ لم تُكتب أي بيانات.');
  // Finance operations never create/overwrite customers from a UI snapshot.
  return rows.filter(row=>row.table!=='customers');
 }
 async function recordOne(entity,legacyId,operation='upsert',payload=null){
  const names={packages:'booking_packages',package:'booking_packages',booking:'bookings',payment:'payments',customer:'customers',settings:'company_settings',specialDay:'calendar_blocks',calendarBlock:'calendar_blocks',alertRule:'alert_rules'};
  const type=names[entity]||entity;
  if(!['bookings','payments','booking_packages','customers','company_settings','calendar_blocks','alert_rules'].includes(type)){const err=Error('نوع البيانات غير مدعوم في بوابة الحفظ المحددة: '+String(type));err.name='MyfntAuthorityViolation';err.code='UNSUPPORTED_ENTITY_WRITE';throw err;}
  return serialWrite(async()=>{
   if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت البيانات في تبويب آخر؛ أعِد التحميل قبل الترحيل.');
   let rows;
   if(type==='booking_packages' && payload && typeof payload==='object'){
    // Persist the validated draft, not the previous in-memory package value.
    if(String(payload.id)!==String(legacyId))throw Error('معرف الباقة لا يطابق طلب الحفظ');
    const session=owner();
    const company_id=await uuidFor('companies',session.companyId);
    const mapped=await window.MyfntMappers.package.toRow(payload,{uuidFor,company_id,currency:state.settings.preferences?.currency});
    if(!mapped||mapped.table!=='booking_packages'||!mapped.id)throw Error('تعذر تحويل بيانات الباقة للحفظ');
    rows=[mapped];
   }else if(type==='calendar_blocks' && payload && typeof payload==='object' && !Array.isArray(payload)){
    // نكتب مسودة اليوم المميز نفسها قبل تحديث الذاكرة؛ الفشل يمنع نشر أي تغيير في الواجهة.
    if(String(payload.id)!==String(legacyId))throw Error('معرف اليوم المميز لا يطابق الطلب');
    const company_id=await uuidFor('companies',owner().companyId);
    rows=[await window.MyfntMappers.calendarBlock.toRow(payload,{uuidFor,company_id})];
   }else if(type==='company_settings' && payload && typeof payload==='object' && !Array.isArray(payload)){
    if(!payload.company||!payload.preferences||!payload.bookingUi||!payload.season)
     throw Error('مسودة إعدادات الشركة ناقصة؛ تم رفض الحفظ دون تغيير البيانات');
    if(String(legacyId)!==String(owner().companyId))throw Error('معرف الشركة لا يطابق طلب حفظ الإعدادات');
    rows=await rowsFromState({entity:type,id:String(legacyId)},clone(payload));
   }else rows=await rowsFromState({entity:type,id:String(legacyId)});
   // تعديل حجز قائم: يجب حل هويته الدائمة دائمًا؛ skipBookingResolve خيار محصور في saveBatch وليس متغيرًا هنا.
   if(type==='bookings'){
    const bookingRow=rows.find(r=>r.table==='bookings');
    if(bookingRow){
     const resolved=await resolveDurableBookingId(legacyId);
     const db=await open(),bookingId=String(resolved.id),companyId=String(resolved.company_id||'');
     // The durable booking row is the authority for customer identity. Imported
     // UI snapshots can carry an old/derived customerId which hashes to a second
     // UUID even though the booking already points at the existing customer.
     // Resolve the parent customer first, then bind BOTH mapped rows to that
     // durable identity before the unique customer-number index is evaluated.
     if(!resolved.customer_id)throw Error('الحجز المستورد لا يحمل معرّف العميل الدائم؛ أُوقف التعديل لحماية ارتباط العميل.');
     const durableCustomer=await once(db.transaction('customers','readonly').objectStore('customers').get(String(resolved.customer_id)));
     if(!durableCustomer||String(durableCustomer.company_id)!==companyId)
      throw Error('تعذر مطابقة العميل الدائم المرتبط بالحجز المستورد؛ لم تُغيّر أي بيانات.');
     // Keep the durable primary key and immutable legacy identity for imported rows.
     bookingRow.id=bookingId;
     bookingRow.company_id=companyId;
     bookingRow.customer_id=String(durableCustomer.id);
     if(resolved.legacy_id!==undefined)bookingRow.legacy_id=resolved.legacy_id;
     // If this edit also maps the customer from the legacy UI snapshot, remap
     // that row onto the already-linked durable customer instead of inserting a
     // second UUID for the same person/number. Never alter tenant or legacy ID.
     const mappedCustomer=rows.find(r=>r.table==='customers');
     if(mappedCustomer){
      mappedCustomer.id=String(durableCustomer.id);
      mappedCustomer.company_id=companyId;
      mappedCustomer.legacy_id=durableCustomer.legacy_id??mappedCustomer.legacy_id;
     }
     // A status-only action must not rewrite customer details from a partial UI
     // snapshot. The booking's durable customer link remains immutable.
     const ignored=new Set(['status','confirmation','temporary_expires_at','local_updated_at','updated_by_id','updated_by_name']);
     const keys=new Set([...Object.keys(resolved),...Object.keys(bookingRow)]);
     const statusOnly=[...keys].every(key=>ignored.has(key)||key==='fingerprint'||key==='table'||key==='id'||key==='company_id'||key==='legacy_id'||key==='server_version'||key==='local_created_at'||key==='created_by_id'||key==='created_by_name'||key==='customer_id' ? true : JSON.stringify(resolved[key]??null)===JSON.stringify(bookingRow[key]??null));
     if(statusOnly){bookingRow.customer_id=String(durableCustomer.id);rows=rows.filter(r=>r.table!=='customers');}
    }
   }
   if(type==='payments'){
    const auditId=payload?.paymentAuditId;
    if(!auditId)throw Error('تعذر تحديد سجل تدقيق الحركة الحالية.');
    const auditUuid=await uuidFor('payment_audit',auditId);
    rows=rows.filter(r=>r.table!=='booking_audit'&&(r.table!=='payment_audit'||r.id===auditUuid));
    if(rows.filter(r=>r.table==='payment_audit').length!==1)throw Error('سجل تدقيق الحركة الحالية غير مكتمل.');
    const payment=state.receipts?.find(r=>String(r.id)===String(legacyId));
    if(!payment?.bookingId)throw Error('السند غير مرتبط بحجز محفوظ');
    rows=await preserveFinancialCustomer(rows,payment.bookingId);
    const booking=await resolveDurableBookingId(payment.bookingId),draft=rows.find(r=>r.table==='bookings');
    if(!draft||draft.id!==booking.id||draft.company_id!==booking.company_id)throw Error('تعذر مطابقة رصيد الحجز الحالي.');
    // The financial editor may change only the balance and an explicitly audited confirmation.
    const checkpoint={...booking,paid_minor:draft.paid_minor,local_updated_at:draft.local_updated_at};
    if(payload?.bookingAuditEvent){checkpoint.confirmation=draft.confirmation;checkpoint.status=draft.status;checkpoint.temporary_expires_at=draft.temporary_expires_at;}
    rows=rows.map(r=>r.table==='bookings'?checkpoint:r);
    const paymentRow=rows.find(r=>r.table==='payments');
    if(!paymentRow)throw Error('لم يتم إنشاء سجل الدفعة المطلوب للتعديل.');
    // A newly created payment has no durable row yet. Resolve an existing
    // durable payment only for edits/voids; create is validated by saveBatch's
    // transactional unique-number checks and must be allowed to insert.
    if(operation!=='create'){
     // Resolve the existing durable payment by tenant + legacy identity. The
     // mapped UUID may differ for imported records; never insert a second payment
     // carrying an already-used movement number.
     const session=owner(),companyId=await uuidFor('companies',session.companyId),db=await open();
     const durablePayments=await once(db.transaction('payments','readonly').objectStore('payments').index('company_id').getAll(companyId));
     const matches=durablePayments.filter(r=>
       String(r.company_id)===String(companyId) &&
       (String(r.legacy_id||'')===String(legacyId) || String(r.id)===String(paymentRow.id))
     );
     if(matches.length>1)throw Error('تعارض هوية السند: عُثر على أكثر من سجل دائم لنفس معرف الحركة؛ أُوقف التعديل دون تغيير البيانات.');
     const durablePayment=matches[0];
     if(!durablePayment)throw Error('تعذر العثور على السند الدائم المرتبط بهذه الحركة؛ أُوقف التعديل لمنع إنشاء سند مكرر.');
     if(String(durablePayment.company_id)!==String(paymentRow.company_id))throw Error('الشركة المالكة للسند لا تطابق جلسة العمل.');
     // Preserve immutable identity and unique business numbers on an edit.
     paymentRow.id=String(durablePayment.id);
     paymentRow.company_id=String(durablePayment.company_id);
     paymentRow.legacy_id=durablePayment.legacy_id??paymentRow.legacy_id;
     paymentRow.movement_no=durablePayment.movement_no??paymentRow.movement_no;
     if(durablePayment.movement_no_key)paymentRow.movement_no_key=durablePayment.movement_no_key;
     paymentRow.receipt_no=durablePayment.receipt_no??paymentRow.receipt_no;
     if(durablePayment.receipt_no_key)paymentRow.receipt_no_key=durablePayment.receipt_no_key;
     // Preserve the original booking/customer links; financial documents are
     // not reassigned by an edit. The audit row must reference the durable ID.
     paymentRow.booking_id=String(durablePayment.booking_id||paymentRow.booking_id||'');
     paymentRow.customer_id=String(durablePayment.customer_id||paymentRow.customer_id||'');
     for(const auditRow of rows.filter(r=>r.table==='payment_audit')){
       auditRow.payment_id=String(durablePayment.id);
     }
    }
    // RC85: تأكيد الحجز تلقائيًا بعد العربون يسجل booking_audit
    // بجوار السند ورصيده في نفس IndexedDB transaction، دون إنشاء سند أو تعديل ثانٍ.
    const event=payload?.bookingAuditEvent;
    if(event){
     if(!event.id||event.kind!=='confirm'||!event.at)throw Error('سجل تأكيد الحجز التلقائي غير صالح');
     const row=rows.find(r=>r.table==='payments');
     if(!row?.booking_id)throw Error('تعذر ربط مراجعة التأكيد بالحجز الدائم');
     rows.push({table:'booking_audit',id:await uuidFor('booking_audit',event.id),
      company_id:row.company_id,legacy_id:String(event.id),booking_id:String(row.booking_id),
      action:'confirm',changed_fields:Array.isArray(event.changedFields)?clone(event.changedFields):['status'],
      reason:String(event.label||'تأكيد بعد استكمال العربون'),happened_at:date(event.at),
      before_json:event.before?clone(event.before):null,after_json:event.after?clone(event.after):null,
      source:'offline_demo'});
    }
   }
   if(!rows.length)return {total:0,changed:0};
   const paymentAudit=type==='payments'?(window.MyfntFinance?.audit?.()||[])
     .find(a=>String(a.id)===String(payload?.paymentAuditId)&&String(a.entityId)===String(legacyId)):null;
   // التأكيد الناتج عن استكمال العربون لا يُقبل لو سبقه تأكيد أو إلغاء من تبويب آخر.
   // شرط الحالة يُفحص في IndexedDB داخل معاملة السند، وليس من حالة الواجهة.
   const automaticConfirm=type==='payments'&&payload?.bookingAuditEvent;
   const statusGuard=automaticConfirm?{id:String(rows.find(r=>r.table==='payments').booking_id),status:'pending'}:null;
   const changed=await saveBatch(rows,{paymentOperation:type==='payments'?operation:null,
    paymentReason:paymentAudit?.reason||'',expectedBookingStatus:statusGuard,atomicBooking:type==='payments',derivedBookingOnly:type==='payments'&&!automaticConfirm});
   // القراءة بعد اكتمال المعاملة تمنع أن تستعمل الواجهة رقم الباقة السابق في الحجز التالي.
   if(CONFIGURATION_TABLES.has(type)){
    const target=rows.find(r=>r.table===type);
    if(target){const db=await open(),saved=await once(db.transaction(type,'readonly').objectStore(type).get(target.id));
     return {total:rows.length,changed,localVersion:Number(saved?.local_version||0),
      ...(type==='booking_packages'?{packageVersion:Number(saved?.package_version||1)}:{})};}
   }
   return {total:rows.length,changed};
  });
 }
 async function commitBookingAggregate(legacyBookingId,{paymentLegacyId=null,paymentOperation='create',paymentReason='',isNew=false,auditEvent=null,creationDetails=null}={}){
  return serialWrite(async()=>{
   if(creationDetails!==null&&(!creationDetailsReady()||!isNew))throw Object.assign(Error('معاملة تفاصيل الإنشاء غير متاحة.'),{code:'CREATION_DETAILS_NOT_READY'});
   if(!auditEvent||!auditEvent.id)throw Error('تعذر حفظ سجل إنشاء/تعديل الحجز ضمن المعاملة؛ لم تُكتب أي بيانات.');
   if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت البيانات في تبويب آخر؛ أعِد التحميل قبل الحفظ.');
   let rows=await rowsFromState({entity:'bookings',id:String(legacyBookingId),initialPaymentLegacyId:paymentLegacyId||null});
   if(!rows.length)throw Error('لم يتم العثور على الحجز داخل الحالة المحلية قبل التثبيت.');
   // RC82: تعديل العقد لا يُعيد حفظ السندات التاريخية أو تدقيقها؛ تغيير المدفوع يتم عبر محرك المالية فقط.
   // عند الإنشاء بعربون، يُدرج السند الجديد وتدقيقه فقط في معاملة الحجز نفسها.
   const initialPaymentId=paymentLegacyId?await uuidFor('payments',paymentLegacyId):null;
   rows=rows.filter(row=>{
     if(row.table==='booking_audit')return false;
     if(row.table==='payments')return Boolean(initialPaymentId)&&String(row.id)===String(initialPaymentId);
     if(row.table==='payment_audit')return Boolean(initialPaymentId)&&String(row.payment_id)===String(initialPaymentId);
     return true;
   });
   if(paymentLegacyId&&!rows.some(row=>row.table==='payments'&&String(row.id)===String(initialPaymentId)))
     throw Error('السند الأولي غير موجود في دفعة حفظ الحجز؛ لم تُكتب أي بيانات.');
   // New bookings have no durable parent row yet: persist their generated
   // booking/customer identities directly. Existing bookings must resolve to
   // their durable rows before an edit is allowed.
   if(!isNew){
    // Resolve the durable imported booking and its customer BEFORE preparing the
    // write batch. The UI snapshot may carry a legacy/derived customer UUID;
    // the persisted booking.customer_id is authoritative for edits.
    const durableBooking=await resolveDurableBookingId(legacyBookingId);
    const db=await open();
    const companyId=String(durableBooking.company_id||'');
    if(!durableBooking.customer_id)throw Error('الحجز لا يحتوي رابط عميل دائمًا؛ أوقفنا الحفظ لحماية بيانات العميل.');
    const durableCustomer=await once(db.transaction('customers','readonly').objectStore('customers').get(String(durableBooking.customer_id)));
    if(!durableCustomer||String(durableCustomer.company_id)!==companyId)
     throw Error('تعذر العثور على العميل الدائم المرتبط بالحجز؛ لم تُغيّر أي بيانات.');
    const bookingRow=rows.find(row=>row.table==='bookings');
    if(!bookingRow)throw Error('لم يتم إنشاء سجل الحجز المطلوب للحفظ.');
    // Preserve the durable primary keys and tenant relationship. Never derive a
    // second customer identity from an imported UI customerId during an edit.
    bookingRow.id=String(durableBooking.id);
    bookingRow.company_id=companyId;
    bookingRow.customer_id=String(durableCustomer.id);
    if(durableBooking.legacy_id!==undefined)bookingRow.legacy_id=durableBooking.legacy_id;
    const customerRow=rows.find(row=>row.table==='customers');
    if(customerRow){
     customerRow.id=String(durableCustomer.id);
     customerRow.company_id=companyId;
     customerRow.legacy_id=durableCustomer.legacy_id??customerRow.legacy_id;
     // Customer number is an immutable business identity during a booking edit.
     // Preserve its stored representation/key; changing a customer's number must
     // go through the dedicated customer editor and its uniqueness validation.
     customerRow.customer_no=durableCustomer.customer_no??customerRow.customer_no;
     if(durableCustomer.customer_no_key)customerRow.customer_no_key=durableCustomer.customer_no_key;
    }
   }
   // Booking creation/edit audit is a first-class row in the SAME IndexedDB
   // transaction as the booking aggregate. Do not fabricate history for legacy
   // bookings: only persist an event explicitly produced by a successful UI action.
   if(auditEvent&&auditEvent.id){
    const bookingRow=rows.find(row=>row.table==='bookings');
    if(!bookingRow)throw Error('تعذر ربط سجل مراجعة الحجز بالحجز الجاري حفظه.');
    const auditId=await uuidFor('booking_audit',auditEvent.id);
    rows.push({table:'booking_audit',id:auditId,company_id:bookingRow.company_id,
     legacy_id:String(auditEvent.id),booking_id:String(bookingRow.id),
     action:String(auditEvent.kind|| (isNew?'create':'update')),
     changed_fields:Array.isArray(auditEvent.changedFields)?clone(auditEvent.changedFields):[],
     reason:String(auditEvent.label|| (isNew?'إنشاء الحجز':'تعديل بيانات الحجز')),
     happened_at:date(auditEvent.at||Date.now()),
     before_json:auditEvent.before?clone(auditEvent.before):null,
     after_json:auditEvent.after?clone(auditEvent.after):null,source:'offline_demo'});
   }
   let paymentOperations=null;
   if(paymentLegacyId){
    const paymentId=await uuidFor('payments',paymentLegacyId);
    paymentOperations=new Map([[paymentId,paymentOperation]]);
   }
   // Within ONE readwrite IndexedDB transaction stage the canonical customer,
   // then the booking, then any initial receipt and audit rows. This gives the
   // newly issued booking ID a parent before its payment is checked; it is NOT
   // a separate commit and cannot leave an unpaid half-created booking.
   const rank={customers:0,bookings:1,payments:2,payment_audit:3,booking_audit:3};
   const ordered=rows.map((row,index)=>({row,index})).sort((a,b)=>(rank[a.row.table]??4)-(rank[b.row.table]??4)||a.index-b.index).map(x=>x.row);
   if(creationDetails!==null){const row=ordered.find(r=>r.table==='bookings');if(!row)throw Error('CREATION_BOOKING_MISSING');row.creation_base_minor=creationDetails.base_minor;}
   const changed=await saveBatch(ordered,{paymentOperations,paymentReason,skipBookingResolve:isNew,atomicBooking:true,rejectExistingBookings:creationDetails!==null,creationDetails});
   return {total:ordered.length,changed};
  });
 }
 // Import is append-only and uses one real IDB readwrite transaction for all
 // bookings, details and customer records. No financial opening balance is invented.
 async function importBookingBatch(incoming){
  if(!Array.isArray(incoming)||!incoming.length)throw Error('لا توجد حجوزات صالحة للاستيراد.');
  if(incoming.length>500)throw Error('الحد الآمن 500 حجز لكل ملف. قسّم الملف إلى أجزاء أصغر.');
  return serialWrite(async()=>{
   if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت البيانات في تبويب آخر؛ أعد تحميل النظام قبل الاستيراد.');
   if(window.MyfntFinance?.isRecoveryBlocked?.()||window.MyfntCustomers?.ready?.()===false)
    throw Error('المعاملات المالية أو دليل العملاء غير جاهز؛ تعذّر الاستيراد بأمان.');
   const workspace=getWorkspace();
   const previousBookings=state.bookings,previousCustomers=state.customers;
   const knownIds=new Set(previousBookings.map(b=>String(b.id)));
   const knownNumbers=new Set(previousBookings.map(b=>businessNumber(b.bookingNo)).filter(Boolean));
   const pendingIds=new Set(),pendingNumbers=new Set();
   const stagedBookings=[],stagedCustomers=[...previousCustomers];
   const customerById=new Map(previousCustomers.map(c=>[String(c.id),c]));
   // A lazy workspace may have thousands of durable customers absent from RAM.
   // Use IndexedDB, not the UI cache, to reserve customer display references.
   const db=await open(),company_id=await uuidFor('companies',owner().companyId);
   const durableCustomers=await once(db.transaction('customers','readonly').objectStore('customers').index('company_id').getAll(company_id));
   const durableByLegacy=new Map(durableCustomers.map(c=>[String(c.legacy_id||c.id),c]));
   const customerNumbers=new Set([...previousCustomers.map(c=>businessNumber(c.customerNo)),...durableCustomers.map(c=>businessNumber(c.customer_no))].filter(Boolean));
   let nextCustomerNo=1;
   const nextNumber=()=>{while(customerNumbers.has(String(nextCustomerNo)))nextCustomerNo++;const number=String(nextCustomerNo++);customerNumbers.add(number);return number;};
   for(const raw of incoming){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('سجل حجز غير صالح في ملف الاستيراد.');
    const row={...raw},id=String(row.id||'').trim(),number=businessNumber(row.bookingNo);
    if(!id||knownIds.has(id)||pendingIds.has(id))throw Error('معرّف الحجز مكرر أو موجود مسبقًا: '+id);
    if(number&&(knownNumbers.has(number)||pendingNumbers.has(number)))throw Error('رقم الحجز موجود مسبقًا: '+number+'. غيّره قبل الاستيراد.');
    if(!row.name||!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date||'')))throw Error('اسم العميل وتاريخ الحجز مطلوبان في كل سجل.');
    if(!Number.isSafeInteger(Number(row.amount))||Number(row.amount)<0)throw Error('قيمة الحجز غير صالحة: '+id);
    if(Number(row.paid||0)!==0)throw Error('الحجز '+(number||id)+' يحتوي مدفوعًا بدون سندات؛ استخدم استعادة نسخة كاملة تشمل السندات.');
    if(row.customerId&&customerById.has(String(row.customerId))){
     // Preserve explicit customer link to a hydrated canonical directory entry.
    }else if(row.customerId&&durableByLegacy.has(String(row.customerId))){
     // Reuse a real, non-hydrated customer without inventing a replacement ID.
     const durable=durableByLegacy.get(String(row.customerId));
     const customer={id:String(durable.legacy_id||durable.id),customerNo:String(durable.customer_no||''),name:durable.name||'',phone:durable.phone_e164||'',createdAt:Date.parse(durable.local_created_at||durable.created_at)||Date.now(),updatedAt:Date.now()};
     if(!customerById.has(customer.id)){stagedCustomers.push(customer);customerById.set(customer.id,customer);}
    }else{
     // Never overwrite an unseen customer with a guessed contact record.
     const cid=String(row.customerId?'import-booking:'+id:'legacy-booking:'+id);
     if(!customerById.has(cid)){
      const customer={id:cid,customerNo:nextNumber(),name:String(row.name).replace(/\s+/g,' ').trim(),phone:String(row.phone||''),createdAt:Number(row.createdAt)||Date.now(),updatedAt:Date.now()};
      stagedCustomers.push(customer);customerById.set(cid,customer);
     }
     row.customerId=cid;
    }
    pendingIds.add(id);if(number)pendingNumbers.add(number);stagedBookings.push(row);
   }
   state.bookings=[...previousBookings,...stagedBookings];state.customers=stagedCustomers;
   try{
    const mapped=new Map();
    for(const item of stagedBookings){
     const records=await rowsFromState({entity:'bookings',id:String(item.id)});
     if(!records.some(r=>r.table==='bookings'))throw Error('تعذر تحويل الحجز إلى مخطط قاعدة البيانات: '+item.id);
     for(const record of records)mapped.set(record.table+':'+record.id,record);
    }
    if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء الاستيراد؛ أُلغيت العملية.');
    const written=await saveBatch([...mapped.values()],{enqueue:false,rejectExistingBookings:true});
    // IDB is now authoritative. A failed compatibility localStorage write
    // must not reverse an already committed transaction.
    try{if(typeof saveBookings==='function')saveBookings();}catch(error){console.warn('[import shadow]',error);}
    return {imported:stagedBookings.length,rows:written};
   }catch(error){state.bookings=previousBookings;state.customers=previousCustomers;throw error;}
  });
 }
 const BULK_STATE_WRITE_REASONS=new Set(['migration','restore','import','repair','seed','finance-recovery','manual-repair']);
 async function mirrorAll({enqueue=true,reason=''}={}){
   const bulkReason=String(reason||'').trim();
   if(!BULK_STATE_WRITE_REASONS.has(bulkReason)){
    const err=Error('تم منع كتابة state كاملة إلى IndexedDB بدون سبب ترحيل صريح؛ استخدم recordOne/commitBookingAggregate أو Hydration.');
    err.name='MyfntAuthorityViolation';
    err.code='BULK_STATE_WRITE_BLOCKED';
    throw err;
   }
   if(pendingTimer){clearTimeout(pendingTimer);pendingTimer=0;}
   if(window.MyfntFinance?.isRecoveryBlocked?.()||window.MyfntCustomers?.ready?.()===false)throw Error('دليل العملاء أو السجل المالي غير جاهز؛ أُوقف الترحيل حفاظًا على البيانات');
   if(running){rerun=true;return running;}
   running=serialWrite(async()=>{
    if(window.MyfntTabGuard?.isStale?.())throw Error('تغيّرت بيانات هذا الحساب في تبويب آخر؛ أعِد التحميل.');
    const rows=await rowsFromState();let changed=0;
    for(let i=0;i<rows.length;i+=25){
      changed+=await saveBatch(rows.slice(i,i+25),{enqueue});
      // Yield to pointer/scroll input between IndexedDB batches on slower phones.
      if(i+25<rows.length)await new Promise(resolve=>setTimeout(resolve,0));
    }
    lastError='';return {total:rows.length,changed};
   });
   try{return await running;}catch(e){lastError=e.message;console.error('[MYFNT normalized local mirror]',e);throw e;}
   finally{running=null;rerun=false;}
 }
 function scheduleMirror(){
    // Step 22A.5: state is a UI compatibility cache, never an automatic durable authority.
    // Normal entity writes must use recordOne()/commitBookingAggregate().
    // Bulk state -> IndexedDB is allowed only via mirrorAll({reason:<explicit migration reason>}).
    if(pendingTimer){clearTimeout(pendingTimer);pendingTimer=0;}
    return false;
 }
 // RC107: مراجعة معلّقة ليست محاولة إرسال. تظل حارسًا على نفس السجل وتبعياته.
 const SYNC_ACTIVE=new Set(['pending','sending','failed','conflict','review_held']);
 const MANUAL_RETRY_FORBIDDEN=new Set(['bookings','payments','booking_audit','payment_audit']);
 const MANUAL_RETRY_FATAL=new Set(['VERSION_CONFLICT','BOOKING_HAS_PAYMENTS','REFUND_REQUIRED_BEFORE_CANCELLATION','INVALID_BOOKING_BALANCE','INVALID_CASHBOX','PAYMENT_RELATION_MISMATCH','OP_ID_REUSED','ADOPTION_REVIEW_REQUIRED','SMS_PHONE_REQUIRED','INVALID_COMMAND','AUDIT_PARENT_NOT_FOUND']);
 function safeManualRetry(row){
  if(!row||CATALOG_STORES.includes(row.entity_type)||row.transaction_id||row.status!=='failed'||row.retryable!==true||MANUAL_RETRY_FORBIDDEN.has(String(row.entity_type||'')))return false;
  const code=String(row.last_error_code||'').toUpperCase(),http=Number(row.last_http_status||0);
  if(http===429&&Date.parse(row.next_attempt_at||'')>Date.now())return false;
  return !MANUAL_RETRY_FATAL.has(code)&&(http===0||http===408||http===429||http>=500);
 }

 const SYNC_TERMINAL=new Set(['synced','superseded']);
 async function queueByStatuses(db,workspace,statuses){
   const tx=db.transaction('sync_queue','readonly'),index=tx.objectStore('sync_queue').index('workspace_status');
   const groups=await Promise.all(statuses.map(status=>once(index.getAll(IDBKeyRange.only([workspace,status])))));
   return groups.flat();
 }
 const retryDelay=attempts=>Math.min(15*60*1000,Math.max(5000,5000*(2**Math.max(0,Number(attempts||0)-1))));
 const queueDefaults=row=>({attempts:0,status:'pending',retryable:true,next_attempt_at:null,last_error:null,last_status:null,
   started_at:null,lease_until:null,synced_at:null,updated_at:row.created_at||now(),...row});
 async function queue({includeTerminal=false,ordered=true}={}){
   const db=await open(),workspace=getWorkspace();
   const rows=includeTerminal
    ? await once(db.transaction('sync_queue','readonly').objectStore('sync_queue').index('workspace').getAll(workspace))
    : await queueByStatuses(db,workspace,[...SYNC_ACTIVE]);
   const normalized=rows.map(queueDefaults);
   return ordered===false?normalized:normalized.sort((a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||'')));
 }
 // UI-only summary. No payload, sorting, or queue mutation; all counts share one transaction.
 async function queueStateCounts(){
  const captured=owner(),workspace=`${captured.companyId}:${captured.userId}`,db=await open();
  const same=()=>{const s=scope();return s?.companyId===captured.companyId&&s?.userId===captured.userId&&s?.sessionId===captured.sessionId;};
  if(!same())throw Error('QUEUE_SCOPE_CHANGED');
  const tx=db.transaction('sync_queue','readonly'),idx=tx.objectStore('sync_queue').index('workspace_status'),byStatus={};
  return new Promise((resolve,reject)=>{
   tx.oncomplete=()=>{if(!same()){reject(Error('QUEUE_SCOPE_CHANGED'));return;}resolve({total:Object.values(byStatus).reduce((a,b)=>a+b,0),byStatus});};
   tx.onabort=()=>reject(tx.error||Error('QUEUE_COUNT_ABORTED'));tx.onerror=()=>{};
   for(const status of SYNC_ACTIVE){const r=idx.count(IDBKeyRange.only([workspace,status]));r.onsuccess=()=>{byStatus[status]=r.result;};}
  });
 }
 // A coherent, read-only projection for visible badges. Match the previous
 // priority and stable chronological tie rule, without normalizing or sorting the queue.
 function badgeQueueProjection(groups,keys){
  const ranks={review_held:6,conflict:5,failed:4,sending:3,pending:2},winners=new Map(),counts=Object.create(null);
  const add=(type,id,row)=>{if(!id)return;const key=JSON.stringify([type,String(id)]);if(!keys.has(key))return;const old=winners.get(key),rank=ranks[row.status]||0,previous=ranks[old?.status]||0;
   if(!old||rank>previous||(rank===previous&&String(row.created_at||'').localeCompare(String(old.created_at||''))<0))winners.set(key,row);};
  for(const group of groups)for(const row of group){const type=row.entity_type,status=row.status;counts[type]??=Object.create(null);counts[type][status]=(counts[type][status]||0)+1;add(type,row.entity_id,row);if(type==='payments')add('bookings',row.payload?.booking_id||row.payload?.bookingId,row);}
  return {winners,counts};
 }
 async function badgeProofSnapshot(identities){
  const captured=owner(),workspace=`${captured.companyId}:${captured.userId}`;
  const company=await uuidFor('companies',captured.companyId),db=await open();
  const same=()=>{const s=scope();return s?.companyId===captured.companyId&&s?.userId===captured.userId&&s?.sessionId===captured.sessionId;};
  if(!same())throw Error('BADGE_SCOPE_CHANGED');
  const wanted=new Map();for(const x of identities||[]){if(!['bookings','payments'].includes(x.type)||!x.id)continue;wanted.set(JSON.stringify([x.type,String(x.id)]),x);}
  const types=[...new Set([...wanted.values()].map(x=>x.type))];
  if(!types.length)return {proofs:{},counts:{}};
  const tx=db.transaction(['sync_queue',...types],'readonly'),idx=tx.objectStore('sync_queue').index('workspace_status'),statuses=[...SYNC_ACTIVE],groups=Array(statuses.length),entities=new Map();let remaining=statuses.length,projection=null;
  return new Promise((resolve,reject)=>{
   tx.onabort=()=>reject(tx.error||Error('BADGE_READ_ABORTED'));tx.onerror=()=>{};
   tx.oncomplete=()=>{if(!same()){reject(Error('BADGE_SCOPE_CHANGED'));return;}try{const {winners,counts}=projection,proofs={};
    for(const key of wanted.keys()){const row=winners.get(key),e=entities.get(key);proofs[key]=row?{status:row.status,detail:window.MyfntSyncFailure?.describe?.(row)?.title||(row.entity_type==='payments'&&wanted.get(key).type==='bookings'?'سند مرتبط بالحجز لم يكتمل اعتماده':'')}:{status:e?.company_id===company&&(Number(e.server_version||0)>0||e.server_adopted===true)?'synced':'local',detail:''};}
    resolve({proofs,counts});}catch(e){reject(e);}};
   statuses.forEach((status,i)=>{const r=idx.getAll(IDBKeyRange.only([workspace,status]));r.onsuccess=()=>{groups[i]=r.result||[];if(--remaining)return;try{projection=badgeQueueProjection(groups,new Set(wanted.keys()));for(const [key,x] of wanted){if(projection.winners.has(key))continue;const request=tx.objectStore(x.type).get(x.id);request.onsuccess=()=>entities.set(key,request.result);}}catch(e){try{tx.abort();}catch{}reject(e);}};});
  });
 }
 async function recoverStaleSending({immediate=false}={}){
   const db=await open(),workspace=getWorkspace(),at=Date.now();
   return new Promise((resolve,reject)=>{
    const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.index('workspace_status').getAll(IDBKeyRange.only([workspace,'sending']));let recovered=0;
    req.onsuccess=()=>{for(const raw of req.result||[]){const row=queueDefaults(raw);if((CATALOG_STORES.includes(row.entity_type)&&!(MIXED_SYNC_ENABLED&&(row.creation_details_contract===1||row.detail_edit_contract===1)&&row.entity_type==='booking_items'))||row.status!=='sending')continue;
      const lease=Date.parse(row.lease_until||'');if(Number.isFinite(lease)&&lease>at)continue;
      row.status='failed';row.last_status='sending';row.last_error=row.last_error||'انتهت مهلة محاولة مزامنة سابقة قبل استلام تأكيد الخادم.';row.recovered_expired_lease=true;
      row.next_attempt_at=new Date(at+(immediate?0:retryDelay(row.attempts||1))).toISOString();row.lease_until=null;row.updated_at=now();store.put(row);recovered++;}}
    tx.oncomplete=()=>resolve(recovered);tx.onabort=()=>reject(tx.error||Error('تعذر استعادة عمليات المزامنة المتوقفة'));tx.onerror=()=>{};
   });
 }
 // Work is ordered per entity: a later update must not overtake an older
 // failed, in-flight or conflicted change for that same entity.
 // Retryable network errors do not become permanently stranded after attempt 8.
 // Dependencies are not a timestamp detail. A booking cannot reach MySQL before
 // its customer/package; a receipt cannot reach MySQL before its booking.
 // Respect the FIRST unsettled command per entity, even when retries are delayed.
 const SYNC_DEPENDENCY_RANK={company_settings:0,booking_packages:10,booking_types:11,
   customers:20,bookings:30,payments:40,booking_audit:50,payment_audit:51};
 function queueParents(row){
   const type=String(row.entity_type||''),p=row.payload||{};
   const refs=[];const add=(table,id)=>{if(id)refs.push(`${row.company_id}|${table}|${id}`);};
   if(type==='bookings'){add('customers',p.customer_id);add('booking_packages',p.package_id);}
   if(type==='payments'){add('bookings',p.booking_id||row.queue_booking_id);add('customers',p.customer_id||row.queue_customer_id);}
   if(type==='booking_audit')add('bookings',p.booking_id);
   if(MIXED_SYNC_ENABLED&&type==='booking_items'){add('bookings',p.booking_id);add(p.item_type==='product'?'products':'addons',p.product_id??p.addon_id);}
   if(type==='payment_audit')add('payments',p.payment_id);
   return refs;
 }
 function selectQueueWork(allRows,{limit=50,at=Date.now(),maxAttempts=null,configOnly=false}={}){
  // CORE03-A: find the oldest command per entity in one pass.
  // Keep all active rows for atomic barriers; only unique heads need sorting.
  const chronological=allRows.filter(row=>!CATALOG_STORES.includes(row.entity_type)).map(queueDefaults);
  const compare=(a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.id||'').localeCompare(String(b.id||''));
  const first=new Map();
  for(const row of chronological){
   const key=String(row.entity_key||[row.company_id,row.entity_type,row.entity_id].join('|'));
   const prior=first.get(key);
   if(!prior||compare(row,prior)<0)first.set(key,row);
  }
  const orderedHeads=[...first.entries()].sort((a,b)=>compare(a[1],b[1]));
  first.clear();for(const [key,row] of orderedHeads)first.set(key,row);
  // A refund must precede its cancelled booking *only* if the parent booking
  // already exists on the server. New booking creation keeps the normal dependency.
  const refundFor=(row)=>String(row.entity_type)==='payments'&&String(row.operation)==='create'&&
   row.payload?.direction==='out'&&row.payload?.tag_code==='booking_payment';
  const pendingCancels=new Map();
  for(const row of first.values())if(row.entity_type==='bookings'&&row.operation==='upsert'&&
    row.payload?.status==='cancelled'&&Number(row.base_version||0)>0)pendingCancels.set(String(row.entity_id),row);
  const isPriorRefund=row=>refundFor(row)&&pendingCancels.has(String(row.payload?.booking_id||''));
  // RC152-G: index the same unsettled refund keys once per selection pass.
  const priorRefundKeys=new Map();
  for(const pay of first.values())if(isPriorRefund(pay)){
   const booking=String(pay.payload.booking_id),key=String(pay.entity_key||[pay.company_id,pay.entity_type,pay.entity_id].join('|'));
   if(!priorRefundKeys.has(booking))priorRefundKeys.set(booking,[]);
   priorRefundKeys.get(booking).push(key);
  }
  const candidates=[...first.entries()].sort((a,b)=>{
   const rank=entry=>isPriorRefund(entry[1])?25:(SYNC_DEPENDENCY_RANK[String(entry[1].entity_type||'')]??15);
   return rank(a)-rank(b)||String(a[1].created_at||'').localeCompare(String(b[1].created_at||''))||String(a[1].id||'').localeCompare(String(b[1].id||''));
  });
  // OBS02: index earliest atomic barriers once, preserving company and booking identity.
  const financialTypes=new Set(['bookings','payments','booking_audit','payment_audit']);
  const barriers=new Map();
  for(const other of chronological){
   if(!other.transaction_id||!financialTypes.has(other.entity_type))continue;
   const time=Number(other.queue_group_order||Date.parse(other.created_at||''));
   if(Number.isNaN(time))continue;
   let b=barriers.get(other.company_id);if(!b){b={any:Infinity,lanes:new Map()};barriers.set(other.company_id,b);}
   b.any=Math.min(b.any,time);
   const id=other.entity_type==='bookings'?other.entity_id:other.payload?.booking_id||other.queue_booking_id;
   if(id)b.lanes.set(id,Math.min(b.lanes.get(id)??Infinity,time));
  }
  const atomicBarrier=row=>{
   if(!financialTypes.has(row.entity_type))return false;
   const b=barriers.get(row.company_id);if(!b)return false;
   const time=Date.parse(row.created_at||'');
   if((row.entity_type==='payments'||row.entity_type==='payment_audit')&&!row.payload?.booking_id&&!row.queue_booking_id)return b.any<=time;
   const id=row.entity_type==='bookings'?row.entity_id:row.payload?.booking_id||row.queue_booking_id;
   return Boolean(id)&&b.lanes.has(id)&&b.lanes.get(id)<=time;
  };
  const selected=[],selectedKeys=new Set();
  for(const [key,row] of candidates){
   if(configOnly&&!CONFIGURATION_TABLES.has(row.entity_type)&&row.entity_type!=='booking_types')continue;
   if(row.transaction_id||!['pending','failed'].includes(row.status)||row.retryable===false)continue;
   if(atomicBarrier(row))continue;
   if(Number.isSafeInteger(maxAttempts)&&maxAttempts>0&&Number(row.attempts||0)>=maxAttempts)continue;
   const due=Date.parse(row.next_attempt_at||'');if(Number.isFinite(due)&&due>at)continue;
   // If a parent is still in the durable queue but cannot be sent now,
   // leave the child untouched, not sent into CUSTOMER_NOT_FOUND.
   if(queueParents(row).some(parent=>first.has(parent)&&!selectedKeys.has(parent)&&
     !(isPriorRefund(row)&&first.get(parent)===pendingCancels.get(String(row.payload?.booking_id||'')))))continue;
   // A cancellation never overtakes an unsettled refund for this same booking.
   if(row.entity_type==='bookings'&&row.payload?.status==='cancelled'&&
      priorRefundKeys.get(String(row.entity_id))?.some(key=>!selectedKeys.has(key)))continue;
   selected.push(row);selectedKeys.add(key);if(selected.length>=limit)break;
  }
  return selected;
 }
 async function claimBatch({limit=50,leaseMs=180000,maxAttempts=null,configOnly=false}={}){
   await recoverStaleSending();const db=await open(),workspace=getWorkspace(),at=Date.now(),safeLimit=Math.max(1,Math.min(100,Number(limit)||50));
   return new Promise((resolve,reject)=>{
    const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),idx=store.index('workspace_status');let claimed=[];
    const rows=[];let pending=5;
    const select=()=>{if(--pending)return;
     const candidates=selectQueueWork(rows,{limit:safeLimit,at,maxAttempts,configOnly});
     claimed=candidates.map(row=>{const next={...row};next.last_status=next.status;next.status='sending';next.attempts=Number(next.attempts||0)+1;
      next.started_at=now();next.lease_until=new Date(at+leaseMs).toISOString();next.next_attempt_at=null;next.updated_at=next.started_at;store.put(next);return next;});};
    // RC152-G: avoid the JS argument limit on a large offline backlog.
    // Abort the entire claim if a synchronous callback fails; never expose a partial claim.
    for(const status of ['pending','failed','sending','conflict','review_held']){const req=idx.getAll(IDBKeyRange.only([workspace,status]));req.onsuccess=()=>{try{for(const row of req.result||[])rows.push(row);select();}catch(error){try{tx.abort();}catch{}reject(error);}};req.onerror=()=>reject(req.error||Error('تعذر قراءة طابور المزامنة'));}
    tx.oncomplete=()=>resolve(claimed);tx.onabort=()=>reject(tx.error||Error('تعذر حجز دفعة المزامنة التالية'));tx.onerror=()=>{};
   });
 }
 // RC131: the group is claimed, retried and acknowledged as one unit. V1 never claims a child.
 const groupSignature=c=>JSON.stringify([c.op_id,c.entity_type,c.entity_id,c.operation,c.base_version,c.payload,c.transaction_id,c.group_types,c.workspace,c.company_id,c.creation_details_contract??null,c.detail_edit_contract??null,c.queue_group_order??null,c.catalog_recovery_approval??null]);
 // RC154: only active rows are read. Financial lanes use canonical booking IDs,
 // never display numbers. A known earlier operation blocks its dependents only.
 function atomicGroupPlan(active,at=Date.now(),relations=new Map(),diagnostic=null){
  const groups=new Map(),byKey=new Map(),creates=new Map();
  const creationKey=(c,id)=>JSON.stringify([c.company_id,c.workspace,c.transaction_id,id]);
  for(const c of active)if(c.transaction_id&&c.entity_type==='payments'&&c.operation==='create'){const k=creationKey(c,c.entity_id);creates.set(k,creates.has(k)?null:c);}
  const key=c=>c.entity_key||[c.company_id,c.entity_type,c.entity_id].join('|');
  const canonical=id=>typeof id==='string'&&isCanonicalUuid(id);
  const lane=(c,id)=>canonical(id)?`${c.company_id}|bookings|${id}`:null;
  const ref=c=>{
   const p=c.payload||{};
   if(c.entity_type==='bookings')return {lane:lane(c,c.entity_id)};
   if(c.entity_type==='booking_audit'||MIXED_SYNC_ENABLED&&c.entity_type==='booking_items'&&(c.creation_details_contract===1||c.detail_edit_contract===1))return {lane:lane(c,p.booking_id)};
   if(c.entity_type==='payments'||c.entity_type==='payment_audit'){
    const pid=c.entity_type==='payments'?c.entity_id:p.payment_id;
    const stored=relations.get(`${c.company_id}|${pid}`);
    // The matching immutable create command is a second authoritative relation
    // only within this complete atomic group; never guess from an audit snapshot.
    const parent=c.entity_type==='payment_audit'&&c.transaction_id?creates.get(creationKey(c,pid)):null;
    const parentBooking=parent?.payload?.booking_id;
    const declared=c.entity_type==='payments'?(p.booking_id??c.queue_booking_id):null;
    if(stored&&declared&&stored.booking_id!==declared)return {unknown:true};
    if(stored&&parentBooking&&stored.booking_id!==parentBooking)return {unknown:true};
    const id=declared??stored?.booking_id??parentBooking;
    if(id!=null)return canonical(id)?{lane:lane(c,id)}:{unknown:true};
    // A verified, standalone receipt has no booking. An unresolved correction is not standalone.
    if(stored||c.entity_type==='payments'&&c.operation==='create'&&Object.hasOwn(p,'booking_id'))return {};
    return {unknown:true};
   }
   return {};
  };
  for(const c of active){const id=c.transaction_id||`single:${c.id}`;if(!groups.has(id))groups.set(id,{id,members:[],keys:new Set(),lanes:new Set(),unknown:false,time:Infinity,order:Infinity});
   const g=groups.get(id);g.members.push(c);g.keys.add(key(c));const r=ref(c);if(r.lane)g.lanes.add(r.lane);if(r.unknown)g.unknown=true;
   const t=Date.parse(c.created_at||'');if(Number.isFinite(t))g.time=Math.min(g.time,t);
   if(Number.isSafeInteger(c.queue_group_order)&&c.queue_group_order>0)g.order=Math.min(g.order,c.queue_group_order);
   if(!byKey.has(key(c)))byKey.set(key(c),new Set());byKey.get(key(c)).add(g);
  }
  const list=[...groups.values()];
  const stamp=g=>Number.isFinite(g.order)?g.order:g.time;
  const earlier=(a,b)=>stamp(a)<stamp(b);
  list.sort((a,b)=>stamp(a)-stamp(b)||a.id.localeCompare(b.id));
  const first=new Map(),unknown=new Map();
  const mark=(map,k,g)=>{const old=map.get(k);if(!old)map.set(k,{g,tie:false});else if(stamp(old.g)===stamp(g)&&old.g!==g)old.tie=true;};
  for(const g of list){for(const k of new Set([...g.keys,...g.lanes]))mark(first,k,g);if(g.unknown)mark(unknown,g.members[0].company_id,g);}

  let firstEligible=null;
  for(const g of list){
   const note=(reason,extra={})=>{if(diagnostic)diagnostic.push({group:g.id,commands:g.members.map(c=>c.id),reason,...extra});};
   const members=g.members,types=members[0].group_types||[];
   const mixed=members.some(c=>c.creation_details_contract!=null||c.detail_edit_contract!=null||c.entity_type==='booking_items'||c.group_types?.includes('booking_items')),edit=members.some(c=>c.detail_edit_contract!=null);
   if(!members[0].transaction_id){note('SINGLE_COMMAND');continue;}
   if(!Array.isArray(types)||types.length!==members.length||members.some(c=>JSON.stringify(c.group_types)!==JSON.stringify(types))){note('GROUP_MEMBERS_MISMATCH');continue;}
   if(g.unknown){note('UNKNOWN_FINANCIAL_RELATION');continue;}
   if(!Number.isFinite(stamp(g))){note('INVALID_GROUP_ORDER');continue;}
   if(members.some(c=>!['pending','failed'].includes(c.status)||c.retryable===false)){note('GROUP_NOT_SENDABLE',{blockedBy:members.filter(c=>!['pending','failed'].includes(c.status)||c.retryable===false).map(c=>c.id)});continue;}
   if(members.some(c=>Date.parse(c.next_attempt_at||'')>at)){note('RETRY_BACKOFF');continue;}
   if(mixed){
    if(!MIXED_SYNC_ENABLED||members.some(c=>(edit?(c.detail_edit_contract!==1||c.creation_details_contract!=null):(c.creation_details_contract!==1||c.detail_edit_contract!=null))||c.company_id!==members[0].company_id||c.workspace!==members[0].workspace||c.attempts!==members[0].attempts||c.queue_group_order!==members[0].queue_group_order)||new Set(members.map(key)).size!==members.length||new Set(members.map(c=>c.op_id)).size!==members.length||JSON.stringify([...types].sort())!==JSON.stringify(members.map(c=>c.entity_type).sort())){note('MIXED_GROUP_CONTRACT_MISMATCH');continue;}
    try{if(edit){if(!DETAIL_EDIT_LOCAL_ENABLED){note('DETAIL_EDIT_DISABLED');continue;}window.MyfntSyncGuard.prepareDetailEdit(members,{companyId:members[0].company_id});}else window.MyfntSyncGuard.prepareCreationDetails(members,{companyId:members[0].company_id,pricing:window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite)});}catch(e){note('GUARD_REJECTED',{guardCode:String(e?.code||e?.name||'UNKNOWN')});continue;}
   }else if(new Set(members.map(c=>c.entity_type)).size!==members.length||members.some(c=>!types.includes(c.entity_type))){note('CORE_GROUP_CONTRACT_MISMATCH');continue;}
   // A legacy correction with missing relation cannot be overtaken by a booking write
   // in the same tenant; the original payload is never rewritten to guess its parent.
   const earlierGroups=[...new Set([...g.keys,...g.lanes])].map(k=>first.get(k)).filter(f=>f&&(f.g!==g||f.tie));if(earlierGroups.length){note('EARLIER_OR_TIED_LANE',{blockedBy:[...new Set(earlierGroups.map(f=>f.g.id))]});continue;}
   const u=unknown.get(members[0].company_id);if(g.lanes.size&&u&&!earlier(g,u.g)){note('UNKNOWN_EARLIER_FINANCIAL_LANE',{blockedBy:[u.g.id]});continue;}
   // Only a pristine, disable-only command on an already-synced catalog row may wait behind details.
   const deferredAfter=(c,parent,other)=>c.entity_type==='booking_items'&&other.members.length===1&&key(other.members[0])===parent&&window.MyfntCatalogLocalWrite?.allowsDeferredParent?.(other.members[0],c)===true;
   const blocked=members.some(c=>queueParents(c).some(parent=>!g.keys.has(parent)&&[...(byKey.get(parent)||[])].some(other=>other!==g&&!deferredAfter(c,parent,other)&&(!earlier(g,other)||other.members.some(x=>key(x)===parent&&Number(x.base_version||0)===0)))));
   if(!blocked&&(!mixed||!members.some(c=>c.entity_type==='booking_items'&&queueParents(c).some(parent=>!g.keys.has(parent)&&[...(byKey.get(parent)||[])].some(other=>other!==g&&!deferredAfter(c,parent,other)))))){if(!diagnostic)return members;note('ELIGIBLE');firstEligible??=members;}else{note('PARENT_QUEUE_BLOCK',{blockedBy:[...new Set(members.flatMap(c=>queueParents(c).filter(parent=>!g.keys.has(parent)).flatMap(parent=>[...(byKey.get(parent)||[])].filter(other=>other!==g&&!deferredAfter(c,parent,other)).map(other=>other.id)) ))]});}
  }
  return firstEligible||[];
 }
 async function inspectQueueGuard(){
  const captured=owner(),workspace=getWorkspace(),db=await open(),at=Date.now();
  const same=()=>{const n=scope();return n?.companyId===captured.companyId&&n?.userId===captured.userId&&n?.sessionId===captured.sessionId&&getWorkspace()===workspace;};
  if(!same())throw Error('QUEUE_SCOPE_CHANGED');
  return new Promise((resolve,reject)=>{const tx=db.transaction(['sync_queue','payments'],'readonly'),idx=tx.objectStore('sync_queue').index('workspace_status'),active=[],relations=new Map();let remaining=SYNC_ACTIVE.size,result;
   const finish=()=>{try{const groups=[];const selected=atomicGroupPlan(active,at,relations,groups),single=selectQueueWork(active,{limit:100,at});result={schema:1,capturedAt:new Date(at).toISOString(),total:active.length,firstAtomic:selected.map(c=>c.id),eligibleSingle:single.map(c=>c.id),groups,commands:active.map(c=>({id:c.id,op_id:c.op_id,entity_type:c.entity_type,entity_id:c.entity_id,transaction_id:c.transaction_id??null,group_types:c.group_types??null,creation_details_contract:c.creation_details_contract??null,detail_edit_contract:c.detail_edit_contract??null,status:c.status,operation:c.operation,base_version:c.base_version,attempts:c.attempts,retryable:c.retryable??null,last_error_code:c.last_error_code??null,last_http_status:c.last_http_status??null,atomic_failure_op_id:c.atomic_failure_op_id??null,atomic_catalog_reference:c.atomic_catalog_reference??null,created_at:c.created_at,queue_group_order:c.queue_group_order??null,next_attempt_at:c.next_attempt_at??null,lease_until:c.lease_until??null,hasLocalAck:!!c.local_ack,parents:[...new Set([...queueParents(c),...(c.catalog_parent_keys||[])])]}))};}catch(e){reject(e);}};
   const ready=()=>{if(--remaining)return;const refs=new Map();for(const c of active){if(!['payments','payment_audit'].includes(c.entity_type))continue;const id=c.entity_type==='payments'?c.entity_id:c.payload?.payment_id;if(id)refs.set(`${c.company_id}|${id}`,{id,company:c.company_id});}let count=refs.size;if(!count){finish();return;}for(const [key,ref] of refs){const r=tx.objectStore('payments').get(ref.id);r.onsuccess=()=>{if(r.result?.company_id===ref.company)relations.set(key,r.result);if(!--count)finish();};}};
   for(const status of SYNC_ACTIVE){const r=idx.getAll(IDBKeyRange.only([workspace,status]));r.onsuccess=()=>{active.push(...(r.result||[]));ready();};}
   tx.oncomplete=()=>same()&&result?resolve(result):reject(Error('QUEUE_SCOPE_CHANGED_OR_INCOMPLETE'));tx.onabort=()=>reject(tx.error||Error('QUEUE_GUARD_READ_ABORTED'));tx.onerror=()=>{};
  });
 }
 async function claimAtomicBooking(){
  await recoverStaleSending();const db=await open(),workspace=getWorkspace(),at=Date.now();
  return new Promise((resolve,reject)=>{const tx=db.transaction(['sync_queue','payments'],'readwrite'),q=tx.objectStore('sync_queue'),idx=q.index('workspace_status'),active=[],relations=new Map();let claimed=[],remaining=SYNC_ACTIVE.size;
   const choose=()=>{try{const members=atomicGroupPlan(active,at,relations);claimed=members.map(c=>({...c,last_status:c.status,status:'sending',attempts:Number(c.attempts||0)+1,started_at:now(),lease_until:new Date(at+180000).toISOString(),next_attempt_at:null,updated_at:now()}));for(const c of claimed)q.put(c);}catch(error){try{tx.abort();}catch{}reject(error);}};
   const ready=()=>{if(--remaining)return;const refs=new Map();for(const c of active){if(!['payments','payment_audit'].includes(c.entity_type))continue;const id=c.entity_type==='payments'?c.entity_id:c.payload?.payment_id;if(id)refs.set(`${c.company_id}|${id}`,{id,company:c.company_id});}
    let pending=refs.size;if(!pending){choose();return;}for(const [key,ref] of refs){const r=tx.objectStore('payments').get(ref.id);r.onsuccess=()=>{if(r.result?.company_id===ref.company)relations.set(key,r.result);if(!--pending)choose();};r.onerror=()=>reject(r.error);}
   };
   for(const status of SYNC_ACTIVE){const r=idx.getAll(IDBKeyRange.only([workspace,status]));r.onsuccess=()=>{for(const c of r.result||[])active.push(c);ready();};r.onerror=()=>reject(r.error);}
   tx.oncomplete=()=>resolve(claimed);tx.onabort=()=>reject(tx.error||Error('V2_GROUP_CLAIM_FAILED'));tx.onerror=()=>{};
  });
 }
 async function requeueReviewedMixedCatalog(tid,proof){
  const captured=owner(),workspace=getWorkspace(),db=await open();
  const same=()=>getWorkspace()===workspace&&owner().sessionId===captured.sessionId&&scope()?.serverVerified===true;
  if(!same()||!window.MyfntSync?.verifiedCatalogReview)throw Error('CATALOG_RECOVERY_REVIEW_REQUIRED');
  return new Promise((resolve,reject)=>{const tx=db.transaction('sync_queue','readwrite'),q=tx.objectStore('sync_queue'),idx=q.index('workspace_status'),rows=[];let n=SYNC_ACTIVE.size,count=0,err;
   const abort=e=>{err=e;try{tx.abort();}catch{}};
   for(const state of SYNC_ACTIVE){const req=idx.getAll(IDBKeyRange.only([workspace,state]));req.onsuccess=()=>{try{for(const r of req.result||[])if(r.transaction_id===tid)rows.push(r);if(--n)return;
    if(!same()||!window.MyfntSync.verifiedCatalogReview(tid,rows.map(queueDefaults),proof))throw Error('CATALOG_RECOVERY_GROUP_CHANGED');
    for(const row of rows){q.put({...row,status:'pending',retryable:true,next_attempt_at:null,lease_until:null,catalog_recovery_approval:proof.state==='matched'?null:proof.approval,updated_at:now()});count++;}
   }catch(e){abort(e);}};req.onerror=()=>abort(req.error);}
   tx.oncomplete=()=>resolve(count);tx.onabort=()=>reject(err||tx.error||Error('CATALOG_RECOVERY_REQUEUE_FAILED'));tx.onerror=()=>{};
  });
 }
 async function failAtomicBooking(members,error){
  const workspace=getWorkspace(),db=await open();if(!members.length||members.some(c=>c.workspace!==workspace))throw Error('SYNC_WORKSPACE_CHANGED');
  return new Promise((resolve,reject)=>{const tx=db.transaction('sync_queue','readwrite'),q=tx.objectStore('sync_queue');let left=members.length;
   for(const c of members){const r=q.get(c.id);r.onsuccess=()=>{const row=r.result;if(!matchesSendingAttempt(row,c.attempts,workspace)||groupSignature(row)!==groupSignature(c)){tx.abort();return;}q.put({...row,status:'failed',retryable:error.retryable!==false,last_status:'sending',lease_until:null,last_error:String(error.message||error),atomic_failure_op_id:error.failingOpId||null,atomic_catalog_reference:error.catalogReference||null,last_http_status:Number(error.status||error.httpStatus||0)||null,last_error_code:String(error.code||(error.name==='AbortError'?'REQUEST_TIMEOUT':error.name==='TypeError'?'NETWORK_ERROR':'V2_GROUP_RETRY')),next_attempt_at:error.retryable===false?null:new Date(Date.now()+Math.max(retryDelay(row.attempts),Number(error.retryAfterMs)||0)).toISOString(),updated_at:now()});left--;};}
   tx.oncomplete=()=>resolve(left===0);tx.onabort=()=>reject(tx.error||Error('V2_GROUP_LEASE_CHANGED'));tx.onerror=()=>{};
  });
 }
 // RC148 — explicit resolution of a rejected NEW booking, never a general unlock.
 // Read all related state in one transaction, seal the immutable request on Laravel,
 // then re-read/revalidate in one write transaction. The old transaction cannot race a retry.
 function rejectedBookingPlan(data,{tid,workspace,company,action='inspect',eventDate='',packageId='',expected=null}){
  const fail=message=>{throw Error(message);};
  const members=data.sync_queue.filter(c=>c.transaction_id===tid&&SYNC_ACTIVE.has(c.status));
  if(!members.length||members.some(c=>c.workspace!==workspace||c.company_id!==company||c.status!=='failed'||c.retryable!==false||c.last_error_code!=='PACKAGE_DATE_OCCUPIED'||c.local_ack))fail('المعاملة ليست حجزًا جديدًا مرفوضًا نهائيًا بسبب الموعد.');
  const b=members.find(c=>c.entity_type==='bookings'),types=members[0].group_types||[],keySet=new Set(members.map(c=>c.entity_key));
  if(!b||b.base_version!==0||b.operation!=='upsert'||types.length!==members.length||new Set(types).size!==members.length||new Set(members.map(c=>c.entity_type)).size!==members.length||members.some(c=>!types.includes(c.entity_type)||JSON.stringify(c.group_types)!==JSON.stringify(types)||!['customers','bookings','booking_audit','payments','payment_audit'].includes(c.entity_type)))fail('ترابط المعاملة غير مكتمل أو الحجز سبق اعتماده.');
  const by=new Map(members.map(c=>[c.entity_type,c])),find=(t,id)=>(data[t]||[]).find(r=>r.id===id&&r.company_id===company),rows=new Map();
  for(const c of members){const r=find(c.entity_type,c.entity_id);if(!r||c.entity_key!==changeKey(r)||Number(c.base_version)!==Number(r.server_version||0)||c.base_version===0&&serverEvidence(r)||c.base_version>0&&c.entity_type!=='customers'||JSON.stringify(stableValue(apiPayload(r)))!==JSON.stringify(stableValue(c.payload)))fail('تغير أحد السجلات أو يوجد دليل اعتماد؛ لم يُسمح بالمعالجة.');rows.set(c.entity_type,r);}
  const booking=rows.get('bookings'),ba=rows.get('booking_audit'),pay=rows.get('payments'),pa=rows.get('payment_audit'),customer=rows.get('customers');
  if(!ba||ba.booking_id!==booking.id||ba.action!=='create'||Boolean(pay)!==Boolean(pa)||pay&&(pay.booking_id!==booking.id||pay.customer_id!==booking.customer_id||pa.payment_id!==pay.id||pa.action!=='create'||by.get('payments').operation!=='create')||customer&&customer.id!==booking.customer_id||!find('customers',booking.customer_id))fail('روابط الحجز والسند والتدقيق غير سليمة.');
  if((data.payments||[]).some(r=>r.booking_id===booking.id&&r.id!==pay?.id)||(data.booking_audit||[]).some(r=>r.booking_id===booking.id&&r.id!==ba.id)||(data.payment_audit||[]).some(r=>pay&&r.payment_id===pay.id&&r.id!==pa.id))fail('توجد سجلات إضافية خارج المعاملة؛ يلزم مراجعتها قبل الحذف أو التعديل.');
  const other=data.sync_queue.filter(c=>c.transaction_id!==tid&&SYNC_ACTIVE.has(c.status));
  if(other.some(c=>keySet.has(c.entity_key)||queueParents(c).some(k=>keySet.has(k))||c.company_id===company&&c.payload?.booking_id===booking.id))fail('هناك معاملة مستقلة تعتمد على هذه السجلات؛ يلزم مراجعتها أولًا.');
  const blocked=(data.sync_conflicts||[]).some(c=>c.status==='open'&&(keySet.has([company,c.entity_type,c.entity_id].join('|'))||(c.remote_group?.changes||[]).some(x=>keySet.has([company,x.entity_type,x.entity_id].join('|')))));
  if(blocked)fail('وصل تعارض خادمي آخر مرتبط بالمعاملة؛ لا يمكن حذف بيانات غير محسومة.');
  const packages=(data.booking_packages||[]).filter(p=>p.status!=='hidden'&&p.currency===booking.currency&&serverEvidence(p));
  const occupied=(date,pkg)=>data.bookings.filter(r=>r.id!==booking.id&&r.event_date===date&&r.package_id===pkg&&!['cancelled','archived'].includes(r.status)&&!r.remote_deleted);
  const shared=customer&&(data.bookings.some(r=>r.id!==booking.id&&r.customer_id===customer.id)||data.payments.some(r=>r.id!==pay?.id&&r.customer_id===customer.id));
  const deleteBlocked=customer&&(by.get('customers').base_version>0?'العميل موجود مسبقًا وله تعديل غير معتمد؛ صحح الحجز أولًا لحماية ملف العميل.':shared?'العميل الجديد مرتبط بسجل آخر؛ لا يمكن حذفه معه بأمان.':'');
  const fingerprint=JSON.stringify(members.map(groupSignature).sort());if(expected&&expected!==fingerprint)fail('تغيرت المعاملة منذ فتح المعالجة. أعد فتحها.');
  if(action==='inspect')return {members,rows,fingerprint,booking,packages,occupied:occupied(booking.event_date,booking.package_id),payment:pay||null,deleteBlocked:deleteBlocked||null};
  if(action==='delete'){if(deleteBlocked)fail(deleteBlocked);return {members,rows,fingerprint,booking,payment:pay||null};}
  if(action!=='edit'||!validDay(eventDate)||eventDate<new Date(Date.now()+3*60*60*1000).toISOString().slice(0,10))fail('اختر تاريخًا صالحًا غير ماضٍ.');
  const pkg=packages.find(p=>p.id===packageId);if(!pkg)fail('اختر باقة معتمدة متاحة وبنفس العملة.');
  if(pkg.allow_double_booking!==true&&occupied(eventDate,pkg.id).length)fail('اليوم المختار مشغول لهذه الباقة. اختر موعدًا آخر.');
  if(eventDate===booking.event_date&&packageId===booking.package_id)fail('غيّر الموعد أو الباقة أولًا.');
  let next={...booking,event_date:eventDate,local_updated_at:now()};
  if(pkg.id!==booking.package_id){
   const settings=data.company_settings[0]||{},mm=eventDate.slice(5),start=String(settings.season_start_mmdd||''),end=String(settings.season_end_mmdd||''),season=settings.season_enabled===true&&start&&end&&(start<=end?mm>=start&&mm<=end:mm>=start||mm<=end);
   const price=season&&pkg.season_price_minor>0?pkg.season_price_minor:pkg.regular_price_minor,agreed=booking.agreed_total_minor,deposit=pkg.default_deposit_minor;
   if(!isMinor(price)||!isMinor(deposit)||deposit!==booking.deposit_minor_snapshot||agreed<price&&pkg.allow_discount===false)fail('هذه الباقة لها شروط عربون أو خصم مختلفة؛ اختر موعدًا أو باقة بشروط متوافقة لتجنب تغيير الالتزام المالي.');
   next={...next,package_id:pkg.id,package_version:Number(pkg.package_version||1),package_name_snapshot:pkg.name,package_price_minor_snapshot:price,discount_minor:Math.max(0,price-agreed),surcharge_minor:Math.max(0,agreed-price),adjustment_reason:'معالجة تعارض الموعد — الاحتفاظ بالإجمالي المتفق عليه'};
  }
  next.search_text=normalizeSearchText([next.booking_no,next.id,next.customer_name_snapshot,next.customer_phone_snapshot,next.package_name_snapshot,next.event_date,next.description]);
  assertCoreRow('bookings',next);
  const nextAudit={...ba,reason:'إنشاء الحجز بعد معالجة تعارض الموعد',changed_fields:[...new Set([...(Array.isArray(ba.changed_fields)?ba.changed_fields:[]),'date',...(pkg.id!==booking.package_id?['packageId']:[])])],after_json:{...(ba.after_json||{}),date:eventDate,packageId:String(pkg.legacy_id||pkg.id),type:next.package_name_snapshot,packageVersion:next.package_version,pricingSnapshot:{...(ba.after_json?.pricingSnapshot||{}),packageId:String(pkg.legacy_id||pkg.id),packageName:next.package_name_snapshot,packageVersion:next.package_version,listPrice:next.package_price_minor_snapshot/100,depositRequired:next.deposit_minor_snapshot/100}}};
  return {members,rows,fingerprint,booking,payment:pay||null,next:withFingerprint(next),nextAudit:withFingerprint(nextAudit)};
 }
 async function rejectedBookingTransaction(tid,options={},write=false){
  const scopeAt=owner(),workspace=getWorkspace(),company=await uuidFor('companies',scopeAt.companyId),session=String(scopeAt.sessionId||''),db=await open();
  const sameScope=()=>getWorkspace()===workspace&&String(owner().sessionId||'')===session;
  if(!sameScope())throw Error('تغيرت جلسة الشركة.');
  const names=['sync_queue','sync_conflicts','company_settings','booking_packages','customers','bookings','payments','booking_audit','payment_audit','local_meta'];
  return new Promise((resolve,reject)=>{const tx=db.transaction(names,write?'readwrite':'readonly'),data={};let left=names.length-1,result,reason;
   const abort=e=>{reason=e;try{tx.abort();}catch{}};
   for(const n of names.filter(n=>n!=='local_meta')){const store=tx.objectStore(n),r=n==='sync_queue'?store.index('workspace').getAll(workspace):store.index('company_id').getAll(company);
    r.onsuccess=()=>{data[n]=r.result||[];if(--left)return;try{
     if(!sameScope())throw Error('تغيرت جلسة الشركة.');
     const plan=rejectedBookingPlan(data,{tid,workspace,company,...options});if(!write){result=plan;return;}
     const stamp=now(),q=tx.objectStore('sync_queue'),newTid=options.action==='edit'?crypto.randomUUID():null;
     // All old operations become terminal together. Retain their evidence, but no old op is reusable.
     for(const c of plan.members)q.put({...c,status:'superseded',retryable:false,lease_until:null,next_attempt_at:null,updated_at:stamp,resolution_transaction:newTid,resolution_action:options.action});
     if(options.action==='delete'){for(const [type,row] of plan.rows)tx.objectStore(type).delete(row.id);}
     else{
      tx.objectStore('bookings').put(plan.next);tx.objectStore('booking_audit').put(plan.nextAudit);
      for(const c of plan.members){const row=c.entity_type==='bookings'?plan.next:c.entity_type==='booking_audit'?plan.nextAudit:plan.rows.get(c.entity_type),id=crypto.randomUUID();q.add({id,op_id:id,workspace,company_id:company,entity_key:c.entity_key,entity_type:c.entity_type,entity_id:c.entity_id,operation:c.operation,payload:apiPayload(row),base_version:c.base_version,transaction_id:newTid,group_types:c.group_types,created_at:stamp,updated_at:stamp,status:'pending',attempts:0,retryable:true,next_attempt_at:null,last_error:null});}
     }
     tx.objectStore('local_meta').put({id:'rejected-booking-resolution:'+workspace+':'+tid,workspace,updated_at:stamp,value:{action:options.action,bookingId:plan.booking.id,oldTransaction:tid,newTransaction:newTid,at:stamp}});
     result={action:options.action,newTransaction:newTid,bookingId:plan.booking.id,legacyId:plan.booking.legacy_id||plan.booking.id};
    }catch(e){abort(e);}};r.onerror=()=>abort(r.error||Error('تعذر قراءة المعاملة المحلية'));}
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(reason||tx.error||Error('لم تُحفظ معالجة الحجز؛ جميع السجلات باقية.'));tx.onerror=()=>{};
  });
 }
 async function inspectRejectedBooking(tid){return rejectedBookingTransaction(tid);}
 async function resolveRejectedBooking(tid,options){
  if(!['edit','delete'].includes(options?.action)||navigator.onLine===false||!owner().serverVerified)throw Error('يلزم الاتصال بالخادم بجلسة موثقة قبل معالجة الرفض.');
  if(window.MyfntAccess?.isActive?.()===false||window.OzanPermissions?.can?.('bookings.write')===false)throw Error('لا توجد صلاحية لمعالجة الحجز.');
  const workspace=getWorkspace(),session=String(owner().sessionId||''),plan=await rejectedBookingTransaction(tid,options);
  if(options.action==='delete'&&plan.payment&&window.OzanPermissions?.can?.('payments.write')===false)throw Error('لا توجد صلاحية لمعالجة السند المرتبط.');
  const sameScope=()=>getWorkspace()===workspace&&String(owner().sessionId||'')===session;
  if(!sameScope())throw Error('تغيرت جلسة الشركة.');
  const commands=window.MyfntSyncGuard.prepare(plan.members,{companyId:plan.booking.company_id,strict:true});
  const seal=await window.OzanApi.request('/sync/v2/transactions/'+encodeURIComponent(tid)+'/abandon-creation',{method:'POST',body:{commands}});
  if(!sameScope())throw Error('تغيرت جلسة الشركة.');
  if(seal?.ok&&seal.state==='committed')throw Error('ثبت اعتماد المعاملة على الخادم؛ لا يجوز تعديلها أو حذفها كحجز محلي مرفوض.');
  if(!seal?.ok||seal.state!=='abandoned'||seal.transaction_id!==tid)throw Error('لم يؤكد الخادم إغلاق المعاملة؛ لم تتغير البيانات. '+String(seal?.code||''));
  const result=await serialWrite(()=>rejectedBookingTransaction(tid,{...options,expected:plan.fingerprint},true));
  document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-rejected-booking-resolved');
  if(result.newTransaction)document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{transactionId:result.newTransaction}}));
  return result;
 }
 // RC239: explicit recovery of rejected, never-committed creations. No generic
 // force delete. Verify immutable commands, related records and the server fence.
 function rejectedCreationPlan(data,{key,workspace,company,action='inspect',amountMinor=null,expected=null}){
  const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
  if((data.outbox||[]).length)fail('RECOVERY_LEGACY_OUTBOX','توجد عمليات في الطابور القديم؛ يلزم فحصها قبل الاستبعاد.');
  const live=data.sync_queue.filter(c=>SYNC_ACTIVE.has(c.status));
  const members=live.filter(c=>(c.transaction_id||c.id)===key);
  const exact=(a,b)=>JSON.stringify(stableValue(a))===JSON.stringify(stableValue(b));
  if(!members.length||members.some(c=>c.company_id!==company||c.workspace!==workspace||c.status!=='failed'||c.retryable!==false||c.local_ack||c.lease_until!=null||c.base_version!==0||c.id!==c.op_id))fail('RECOVERY_NOT_ELIGIBLE','المعاملة ليست إنشاءً محليًا مرفوضًا يمكن استبعاده.');
  const payment=members.find(c=>c.entity_type==='payments'),audit=members.find(c=>c.entity_type==='payment_audit'),catalog=members.length===1&&['products','addons'].includes(members[0].entity_type)?members[0]:null;
  const kind=payment?'payment':catalog?'catalog':null;
  if(action==='retry-quota'&&kind!=='catalog')fail('RECOVERY_RETRY_NOT_CATALOG','إعادة المحاولة هذه خاصة بإنشاء كتالوج مرفوض بسبب الحد.');
  if(kind==='payment'){
   if(members.length!==2||!audit||!payment.transaction_id||payment.operation!=='create'||audit.operation!=='upsert'||audit.payload?.payment_id!==payment.entity_id||audit.payload?.action!=='create'||members.some(c=>c.last_error_code!=='INVALID_BOOKING_BALANCE'||Number(c.last_http_status)!==409||!exact(c.group_types,payment.group_types))||!exact([...payment.group_types].sort(),['payment_audit','payments']))fail('RECOVERY_PAYMENT_CONTRACT','هذه المعاملة تحتاج مراجعة مالية مختلفة؛ لا يجوز حذف جزء منها.');
  }else if(kind==='catalog'){
   const code=catalog.entity_type==='products'?'CATALOG_PRODUCTS_LIMIT_REACHED':'CATALOG_ADDONS_LIMIT_REACHED';
   if(catalog.transaction_id||catalog.operation!=='upsert'||catalog.last_error_code!==code||Number(catalog.last_http_status)!==422)fail('RECOVERY_CATALOG_CONTRACT','هذه العملية ليست إنشاء صنف أو إضافة مرفوضًا بسبب حد الخطة.');
  }else fail('RECOVERY_UNSUPPORTED','لا يوجد مسار حذف معتمد لهذا النوع من المعاملات.');
  const keys=new Set(members.map(c=>c.entity_key)),ids=new Set(members.map(c=>c.entity_id));
  const find=(t,id)=>(data[t]||[]).find(r=>r.id===id&&r.company_id===company);
  const rows=members.map(c=>{
   const row=find(c.entity_type,c.entity_id);
   if(!row||row.deleted||serverEvidence(row)||Number(row.server_version||0)!==0||c.entity_key!==changeKey(row))fail('RECOVERY_ROW_CHANGED','السجل تغير أو يحمل دليل اعتماد؛ لم يُحذف.');
   const matches=kind==='catalog'?Object.entries(c.payload||{}).every(([k,v])=>exact(row[k],v)):exact(apiPayload(row),c.payload);
   if(!matches)fail('RECOVERY_PAYLOAD_CHANGED','المحتوى المحلي لا يطابق الطلب المرفوض.');
   return {command:c,row};
  });
  const other=live.filter(c=>!members.includes(c));
  if(other.some(c=>keys.has(c.entity_key)||action!=='retry-quota'&&(queueParents(c).some(k=>keys.has(k))||(c.catalog_parent_keys||[]).some(k=>keys.has(k)))))fail('RECOVERY_DEPENDENCY','توجد عمليات تعتمد على السجل. يجب معالجة العمليات التابعة أولًا؛ لا حذف جزئي.');
  if((data.sync_conflicts||[]).some(c=>c.status==='open'&&(ids.has(c.entity_id)||(c.remote_group?.changes||[]).some(x=>ids.has(x.entity_id))))||(data.entity_tombstones||[]).some(c=>keys.has(c.entity_key)))fail('RECOVERY_REMOTE_CONFLICT','توجد أدلة حذف أو تعارض خادمي مرتبط؛ يلزم المراجعة.');
  let booking=null,beforePaid=null,afterPaid=null,nextPayment=null,nextAudit=null,ledgerUpdates=[],followups=[],followupCommands=[];
  const row=rows[0].row;
  if(kind==='payment'){
   const pay=rows.find(x=>x.command===payment).row,pa=rows.find(x=>x.command===audit).row;
   booking=find('bookings',pay.booking_id);
   if(!booking||!serverEvidence(booking)||booking.currency!==pay.currency||booking.customer_id!==pay.customer_id||!find('customers',pay.customer_id)||pay.status!=='posted'||pa.payment_id!==pay.id||pa.action!=='create')fail('RECOVERY_PAYMENT_RELATION','الحجز أو علاقة السند تحتاج تحققًا قبل التصحيح.');
   // RC242: an explicit discard may release the head of a financial lane without
   // deleting or rewriting later, pristine independent transactions on that booking.
   // A financial correction (new transaction at the tail) must still wait.
   const financialTypes=new Set(['bookings','booking_audit','payments','payment_audit']);
   const relation=c=>{const p=c.payload||{};if(c.entity_type==='bookings')return c.entity_id;if(c.entity_type==='booking_audit'||c.entity_type==='booking_items')return p.booking_id;if(c.entity_type==='payments'){const stored=find('payments',c.entity_id)?.booking_id,declared=p.booking_id??c.queue_booking_id;if(stored&&declared&&stored!==declared)return null;return declared??stored??null;}if(c.entity_type==='payment_audit')return find('payments',p.payment_id)?.booking_id??null;return null;};
   const sameBooking=other.filter(c=>c.company_id===company&&relation(c)===booking.id);
   if(sameBooking.length){
    const busy=()=>fail('RECOVERY_BOOKING_BUSY','المعاملات التابعة ليست طلبات مستقلة غير مرسلة؛ لا يمكن استبعاد السند دون مراجعتها.');
    if(action==='edit')busy();
    if(other.some(c=>c.company_id===company&&financialTypes.has(c.entity_type)&&!relation(c)))busy();
    const groupIds=new Set(sameBooking.map(c=>c.transaction_id));
    if(groupIds.has(null)||groupIds.has(undefined)||groupIds.has(''))busy();
    const stamp=c=>Number.isSafeInteger(c.queue_group_order)&&c.queue_group_order>0?c.queue_group_order:Date.parse(c.created_at||'');
    const head=Math.min(...members.map(stamp));if(!Number.isFinite(head))busy();
    const used=new Set();
    for(const tid of groupIds){
     const g=other.filter(c=>c.transaction_id===tid);if(!g.length||g.length>4||!isCanonicalUuid(tid)||g.some(c=>c.company_id!==company||c.workspace!==workspace||c.status!=='pending'||c.attempts!==0||c.local_ack||c.lease_until!=null||c.id!==c.op_id||c.retryable===false||c.last_error_code||c.creation_details_contract!=null||c.detail_edit_contract!=null||!financialTypes.has(c.entity_type)||relation(c)!==booking.id||!Number.isSafeInteger(c.base_version)||c.base_version<0||!Number.isFinite(stamp(c))||stamp(c)<=head||used.has(c.entity_key)))busy();
     const types=g.map(c=>c.entity_type).sort();if(new Set(types).size!==g.length||g.some(c=>!Array.isArray(c.group_types)||!exact([...c.group_types].sort(),types)))busy();
     const pb=g.find(c=>c.entity_type==='payments'),pa2=g.find(c=>c.entity_type==='payment_audit'),bb=g.find(c=>c.entity_type==='bookings'),ba=g.find(c=>c.entity_type==='booking_audit');
     if(Boolean(pb)!==Boolean(pa2)||Boolean(bb)!==Boolean(ba)||!pb&&!bb||pb&&(!['create','reverse','correct'].includes(pb.operation)||pa2.payload?.payment_id!==pb.entity_id||pa2.payload?.action!==pb.operation)||bb&&(bb.base_version<1||!['upsert','archive'].includes(bb.operation)||ba.payload?.booking_id!==booking.id)||pb&&bb&&pb.operation!=='create')busy();
     try{window.MyfntSyncGuard.prepare(g,{companyId:company,strict:true});}catch(_){busy();}
     for(const c of g){const r=find(c.entity_type,c.entity_id);if(!r||r.company_id!==company||c.entity_key!==changeKey(r)||Number(r.server_version||0)!==c.base_version||c.base_version===0&&serverEvidence(r)||c.base_version>0&&!serverEvidence(r))busy();
      // Reversal/correction requests carry a command, not a full payment row.
      if(c.entity_type==='payments'&&c.operation!=='create'){if(c.payload?.payment_id!==c.entity_id||c.operation==='reverse'&&r.status!=='reversed'||c.operation==='correct'&&r.status!=='posted')busy();}
      else if(!exact(apiPayload(r),c.payload))busy();
      used.add(c.entity_key);
     }
     followupCommands.push(...g);followups.push({transaction_id:tid,commands:g.length,types:types.slice()});
    }
    const impacted=new Set([booking.id,...followupCommands.map(c=>c.entity_id)]);
    if((data.sync_conflicts||[]).some(c=>c.status==='open'&&(impacted.has(c.entity_id)||(c.remote_group?.changes||[]).some(x=>impacted.has(x.entity_id)))))busy();
   }
   if(data.booking_audit.some(r=>[pay.id,pay.legacy_id].filter(Boolean).some(id=>JSON.stringify([r.before_json,r.after_json]).includes(JSON.stringify(id)))))fail('RECOVERY_AUDIT_DEPENDENCY','يوجد سجل تدقيق حجز مرتبط بالسند؛ يلزم فحصه.');
   if(data.payment_audit.some(r=>r.payment_id===pay.id&&r.id!==pa.id))fail('RECOVERY_AUDIT_DEPENDENCY','توجد تعديلات أو سجلات تدقيق أخرى على السند.');
   if((data.cashbox_controls||[]).some(r=>r.currency===pay.currency&&r.kind==='close'&&String(r.effective_date)>=String(pay.posted_at||'').slice(0,10)))fail('RECOVERY_CASHBOX_CLOSED','السند ضمن فترة صندوق مغلقة؛ يلزم إجراء محاسبي معتمد.');
   const policy=window.MyfntSecurityDepositPolicy;
   if(!policy?.sumBookingPaid||policy.requireKnown(pay)!=='booking')fail('RECOVERY_PAYMENT_CATEGORY','هذه ليست دفعة حجز عادية؛ يلزم إجراء محاسبي خاص.');
   const related=data.payments.filter(r=>r.booking_id===booking.id);
   if(related.some(r=>r.currency!==booking.currency||r.customer_id!==booking.customer_id))fail('RECOVERY_LEDGER_RELATION','توجد دفعات بعلاقة مالية غير متطابقة.');
   beforePaid=policy.sumBookingPaid(related,booking.id,{minor:true});
   if(!Number.isSafeInteger(beforePaid)||beforePaid!==booking.paid_minor)fail('RECOVERY_LEDGER_MISMATCH','الرصيد المحلي لا يطابق السندات؛ لا تعديل آلي.');
   let remaining=related.filter(r=>r.id!==pay.id);
   if(action==='edit'){
    if(pay.direction!=='in'||!Number.isSafeInteger(amountMinor)||amountMinor<=0||amountMinor===pay.amount_minor||!pa.after_json||Number(pa.after_json.amount)!==pay.amount_minor/100)fail('RECOVERY_AMOUNT_INVALID','اكتب مبلغ قبض مصححًا صالحًا؛ لا يُسمح بتعديل هذا السند تلقائيًا.');
    nextPayment=withFingerprint({...pay,amount_minor:amountMinor,...(pay.raw?{raw:{...pay.raw,amount:amountMinor/100}}:{})});
    nextAudit=withFingerprint({...pa,after_json:{...pa.after_json,amount:amountMinor/100}});
    assertCoreRow('payments',nextPayment);assertCoreRow('payment_audit',nextAudit);remaining=[...remaining,nextPayment];
   }
   afterPaid=policy.sumBookingPaid(remaining,booking.id,{minor:true});
   if(!Number.isSafeInteger(afterPaid)||afterPaid<0||afterPaid>booking.agreed_total_minor)fail('RECOVERY_BALANCE_INVALID','الرصيد الناتج خارج إجمالي الحجز؛ لا يمكن إجراء الحذف أو التصحيح.');
   // Use the same authoritative ordering and opening policy as the normal financial writer.
   // Recompute derived movement checkpoints in the SAME local transaction.
   const opening=data.cashbox_controls.filter(r=>r.currency===pay.currency&&r.kind==='opening').sort((a,b)=>String(b.effective_date).localeCompare(String(a.effective_date)))[0];
   if(opening&&String(pay.posted_at||'').slice(0,10)<opening.effective_date)fail('RECOVERY_PRIOR_CASHBOX_PERIOD','السند سابق للرصيد الافتتاحي الأخير؛ يلزم مراجعة الصندوق.');
   const currencyRows=data.payments.filter(r=>r.currency===pay.currency&&r.id!==pay.id);if(nextPayment)currencyRows.push(nextPayment);
   currencyRows.sort((a,b)=>String(a.posted_at||'').localeCompare(String(b.posted_at||''))||compareMovementReferences(a.movement_no,b.movement_no)||String(a.id).localeCompare(String(b.id)));
   let ledger=Number(opening?.amount_minor||0),cash=ledger;
   if(!Number.isSafeInteger(ledger))fail('RECOVERY_LEDGER_INVALID','رصيد افتتاحي غير صالح.');
   for(const r of currencyRows){const delta=['voided','reversed'].includes(r.status)||opening&&String(r.posted_at||'').slice(0,10)<opening.effective_date?0:policy.cashDeltaMinor(r);ledger+=delta;if(r.payment_method==='cash')cash+=delta;if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(ledger)||!Number.isSafeInteger(cash))fail('RECOVERY_LEDGER_INVALID','تعذر احتساب الرصيد الدفتري.');if(r.balance_after_minor!==ledger||r.cash_after_minor!==cash)ledgerUpdates.push({...r,balance_after_minor:ledger,cash_after_minor:cash});}
  }else{
   if(action==='edit')fail('RECOVERY_CATALOG_EDIT_UNSUPPORTED','عالج حد الخطة أو استبعد الإنشاء ثم أنشئ صنفًا جديدًا.');
   if(action!=='retry-quota'&&data.booking_items.some(r=>catalog.entity_type==='products'?r.product_id===catalog.entity_id:r.addon_id===catalog.entity_id))fail('RECOVERY_CATALOG_REFERENCED','الصنف أو الإضافة مرتبط بتفاصيل حجز؛ يجب معالجة التفاصيل أولًا.');
  }
  // Recheck the whole impacted snapshot, not just op IDs, after server fencing.
  const fingerprint=JSON.stringify(stableValue({members:members.slice().sort((a,b)=>a.id.localeCompare(b.id)),rows:rows.map(x=>x.row).sort((a,b)=>a.id.localeCompare(b.id)),booking,related:booking?data.payments.filter(r=>r.booking_id===booking.id).sort((a,b)=>a.id.localeCompare(b.id)):[],followupCommands:followupCommands.slice().sort((a,b)=>a.id.localeCompare(b.id)),currencyLedger:booking?data.payments.filter(r=>r.currency===booking.currency).sort((a,b)=>a.id.localeCompare(b.id)):[],cashbox:booking?data.cashbox_controls.filter(r=>r.currency===booking.currency).sort((a,b)=>a.id.localeCompare(b.id)):[]}));
  if(expected!==null&&expected!==fingerprint)fail('RECOVERY_STALE','تغيرت المعاملة أثناء المعالجة؛ أعد الفحص.');
  return {kind,members,rows,payment:payment?rows.find(x=>x.command===payment).row:null,catalog:catalog?row:null,booking,beforePaid,afterPaid,nextPayment,nextAudit,ledgerUpdates,followups,fingerprint};
 }
 async function rejectedCreationTransaction(key,options={},write=false,captured=null){
  const s=captured||{...owner()},workspace=`${s.companyId}:${s.userId}`,company=String(s.companyId),db=await open();
  const same=()=>{const n=scope();return n?.serverVerified&&n.companyId===s.companyId&&n.userId===s.userId&&n.sessionId===s.sessionId;};
  if(!same())throw Error('تغيرت جلسة الشركة.');
  const names=['sync_queue','sync_conflicts','entity_tombstones','customers','bookings','payments','payment_audit','booking_audit','cashbox_controls','products','addons','booking_items','outbox','local_meta'];
  return new Promise((resolve,reject)=>{const tx=db.transaction(names,write?'readwrite':'readonly'),data={};let left=names.length-1,result,reason;
   const abort=e=>{reason=e;try{tx.abort();}catch{}};
   for(const n of names.filter(n=>n!=='local_meta')){const store=tx.objectStore(n),r=['sync_queue','outbox'].includes(n)?store.index('workspace').getAll(IDBKeyRange.bound(company+':',company+':\uffff')):store.index('company_id').getAll(company);
    r.onsuccess=()=>{data[n]=r.result||[];if(--left)return;try{
     if(!same())throw Error('تغيرت جلسة الشركة.');
     const plan=rejectedCreationPlan(data,{...options,key,workspace,company});if(!write){result=plan;return;}
     const q=tx.objectStore('sync_queue'),stamp=now(),order=Date.now(),newTid=options.action==='edit'?crypto.randomUUID():null;
     if(options.action==='retry-quota'){
      // Explicit retry after plan/usage correction. Retain immutable command, attempts and original rejection evidence.
      const c=plan.members[0];q.put({...c,status:'pending',retryable:true,next_attempt_at:null,lease_until:null,updated_at:stamp,quota_retry_requested_at:stamp});result={kind:'catalog',action:'retry-quota',id:c.id};return;
     }
     for(const c of plan.members)q.put({...c,status:'superseded',retryable:false,next_attempt_at:null,lease_until:null,updated_at:stamp,recovery:{action:'rejected_creation_'+options.action,at:stamp,server_fenced:true,replacement_transaction:newTid}});
     if(options.action==='delete')for(const x of plan.rows)tx.objectStore(x.command.entity_type).delete(x.row.id);
     else if(options.action==='edit'){
      for(const c of plan.members){const next=c.entity_type==='payments'?plan.nextPayment:plan.nextAudit,id=crypto.randomUUID();tx.objectStore(c.entity_type).put(next);const fresh=Object.fromEntries(['workspace','company_id','entity_type','entity_id','entity_key','operation','base_version','group_types','queue_booking_id','queue_customer_id'].filter(k=>Object.hasOwn(c,k)).map(k=>[k,c[k]]));q.add({...fresh,id,op_id:id,transaction_id:newTid,payload:apiPayload(next),status:'pending',attempts:0,retryable:true,created_at:stamp,updated_at:stamp,queue_group_order:order,last_status:null,last_error:null,last_error_code:null,last_http_status:null,started_at:null,lease_until:null,next_attempt_at:null});}
     }else throw Error('إجراء غير صالح');
     for(const row of plan.ledgerUpdates)tx.objectStore('payments').put({...row,balance_calculated_at:stamp});
     if(plan.booking)tx.objectStore('bookings').put(withFingerprint(mergeDerivedFinancial(plan.booking,plan.afterPaid,plan.booking.server_version)));
     tx.objectStore('local_meta').put({id:'rejected-creation-resolution:'+workspace+':'+key,workspace,updated_at:stamp,value:{action:options.action,at:stamp,server_fenced:true,kind:plan.kind,old:key,replacement:newTid,entities:plan.members.map(c=>({type:c.entity_type,id:c.entity_id,op_id:c.op_id})),beforePaid:plan.beforePaid,afterPaid:plan.afterPaid,retained_followups:plan.followups}});
     result={kind:plan.kind,action:options.action,newTransaction:newTid,removed:options.action==='delete'?plan.rows.length:0,beforePaid:plan.beforePaid,afterPaid:plan.afterPaid,retainedFollowups:plan.followups.length};
    }catch(e){abort(e);}};r.onerror=()=>abort(r.error||Error('تعذر قراءة بيانات المعالجة'));
   }
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(reason||tx.error||Error('أُلغيت المعالجة؛ البيانات المحلية محفوظة'));tx.onerror=()=>{};
  });
 }
 async function inspectRejectedCreation(key){return rejectedCreationTransaction(key);}
 async function retryQuotaRejectedCreation(key){
  const s={...owner()};if(navigator.onLine===false||!s.serverVerified||window.MyfntAccess?.isActive?.()===false||window.OzanPermissions?.can?.('bookings.write')!==true||localStorage.getItem('myfnt.restore.guard.v1'))throw Error('يلزم اتصال وجلسة موثقة وصلاحية تعديل الكتالوج؛ لا إعادة أثناء الاستعادة.');
  const result=await serialWrite(()=>rejectedCreationTransaction(key,{action:'retry-quota'},true,s));
  document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{catalog:true,recovery:true}}));return result;
 }

 async function resolveRejectedCreation(key,options){
  if(!['delete','edit'].includes(options?.action)||navigator.onLine===false||!owner().serverVerified||window.MyfntAccess?.isActive?.()===false)throw Error('يلزم اتصال وجلسة موثقة وصلاحية المعالجة.');
  const s={...owner()},same=()=>{const n=scope();return n?.serverVerified&&n.companyId===s.companyId&&n.userId===s.userId&&n.sessionId===s.sessionId;};
  if(localStorage.getItem('myfnt.restore.guard.v1'))throw Error('استعادة البيانات جارية؛ لا معالجة الآن.');
  const plan=await rejectedCreationTransaction(key,options,false,s);if(!same())throw Error('تغيرت جلسة الشركة.');
  if(plan.kind==='payment'&&window.OzanPermissions?.can?.('payments.write')===false||plan.kind==='catalog'&&window.OzanPermissions?.can?.('bookings.write')===false)throw Error('لا توجد صلاحية للمعالجة.');
  if(plan.followups.length&&window.OzanPermissions?.can?.('payments.write')!==true)throw Error('يلزم صلاحية مالية صريحة لاستبعاد السند مع إبقاء المعاملات التابعة.');
  let seal;
  if(plan.kind==='payment'){
   const commands=window.MyfntSyncGuard.prepare(plan.members,{companyId:s.companyId,strict:true});
   seal=await window.OzanApi.request('/sync/v2/transactions/'+encodeURIComponent(key)+'/abandon-creation',{method:'POST',body:{commands}});
   if(!seal?.ok||seal.state!=='abandoned'||seal.transaction_id!==key)throw Error(seal?.state==='committed'?'المعاملة معتمدة بالفعل؛ استرجع الإقرار ولا تحذف السند.':'لم يثبت إغلاق المعاملة: '+String(seal?.code||'UNKNOWN'));
  }else{
   const c=plan.members[0],epoch=window.MyfntBookingDetailsFeatures?.snapshot?.()?.catalog_epoch;
   if(!/^[a-f0-9]{64}$/.test(epoch||''))throw Error('تعذر التحقق من إصدار الكتالوج.');
   const command=Object.fromEntries(['op_id','entity_id','entity_type','operation','base_version','payload'].map(k=>[k,c[k]]));
   seal=await window.OzanApi.request('/sync/catalog/abandon-new?catalog_epoch='+epoch,{method:'POST',body:{command}});
   if(!seal?.ok||seal.state!=='abandoned'||seal.company_id!==s.companyId||seal.op_id!==c.op_id||seal.entity_id!==c.entity_id)throw Error(seal?.state==='committed'?'الصنف معتمد بالفعل؛ لا يجوز حذفه محليًا.':'لم يثبت إغلاق العملية: '+String(seal?.code||'UNKNOWN'));
  }
  if(!same())throw Error('تغيرت جلسة الشركة؛ أُغلق الطلب القديم لكن البيانات المحلية لم تتغير.');
  const result=await serialWrite(()=>rejectedCreationTransaction(key,{...options,expected:plan.fingerprint},true,s));
  document.dispatchEvent(new Event('myfnt:finance-data-committed'));document.dispatchEvent(new Event('myfnt:catalog-local-committed'));window.MyfntTabGuard?.announce?.('indexeddb-rejected-creation-resolved');
  document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{recovery:true}}));return result;
 }
 // RC142: ordered evidence only. Never overwrite the local ledger or commercial version.
 function mergeFinancialCheckpoint(row,change){
  const amount=change?.payload?.paid_minor,seq=String(change?.sequence??'');
  if(!Number.isSafeInteger(amount)||amount<0||!/^\d+$/.test(seq)||BigInt(seq)<=0n)throw Error('INVALID_FINANCIAL_CHECKPOINT');
  const prior=String(row.remote_financial_sequence??'0');
  if(/^\d+$/.test(prior)&&BigInt(prior)>BigInt(seq))return row;
  if(/^\d+$/.test(prior)&&BigInt(prior)===BigInt(seq)&&Number.isSafeInteger(row.remote_paid_minor)){
   if(row.remote_paid_minor!==amount)throw Error('FINANCIAL_CHECKPOINT_SEQUENCE_MISMATCH');return row;
  }
  return {...row,remote_paid_minor:amount,remote_financial_sequence:seq};
 }
 function atomicAckCheckpoints(members,result,company,tid){
  const related=new Set(members.filter(c=>c.entity_type==='bookings').map(c=>c.entity_id));
  // Correct/reverse requests carry only payment_id and corrected fields; the canonical
  // payment change carries the immutable booking link (also checked against IDB below).
  for(const m of members.filter(c=>c.entity_type==='payments')){
   const change=(result.changes||[]).find(c=>c.entity_type==='payments'&&c.entity_id===m.entity_id&&c.transaction_id===tid&&!c.deleted);
   if(change?.payload?.booking_id)related.add(change.payload.booking_id);
  }
  const checkpoints=new Map();
  for(const c of result.changes||[]){
   if(c.entity_type!=='bookings')continue;
   if(c.operation!=='derived_financial'&&!members.some(m=>m.entity_type==='bookings'&&m.entity_id===c.entity_id))throw Error('V2_ACK_UNEXPECTED_BOOKING');
   if(c.transaction_id!==tid||c.company_id!==company||c.deleted||!related.has(c.entity_id)||c.payload?.company_id&&c.payload.company_id!==company||!Number.isSafeInteger(c.server_version)||c.server_version<1)throw Error('V2_INVALID_FINANCIAL_CHECKPOINT');
   const next=mergeFinancialCheckpoint(checkpoints.get(c.entity_id)?.row||{},c);
   if(!checkpoints.has(c.entity_id)||next.remote_financial_sequence!==checkpoints.get(c.entity_id).row.remote_financial_sequence)checkpoints.set(c.entity_id,{change:c,row:next});
  }
  // A reported side effect must have its ordered canonical change in this receipt.
  for(const a of result.receipts||[])for(const side of a.side_changes||[]){
   if(side.operation==='derived_financial'&&(!Array.isArray(result.changes)||!result.changes.some(c=>c.entity_type==='bookings'&&c.operation==='derived_financial'&&c.entity_id===side.entity_id&&c.server_version===side.server_version&&c.payload?.paid_minor===side.payload?.paid_minor)))throw Error('V2_MISSING_FINANCIAL_CHECKPOINT');
  }
  return [...checkpoints.values()].map(x=>x.change);
 }
 // RC153-E: qualify only ACKs whose durable business rows are exactly unchanged.
 // Unknown fields, canonical corrections and new types require ordinary hydration.
 function ackMetadataOnly(type,before,after){
  if(['booking_audit','payment_audit'].includes(type))return true; // history refresh remains independent
  if(!['bookings','payments','customers'].includes(type)||!before||!after)return false;
  try{
   const keys=new Set([...Object.keys(before),...Object.keys(after)]);
   for(const key of keys){
    if(key==='server_version'||key==='fingerprint')continue;
    if(Object.hasOwn(before,key)!==Object.hasOwn(after,key)||JSON.stringify(before[key])!==JSON.stringify(after[key]))return false;
   }
   return true;
  }catch{return false;}
 }
 async function finishAtomicBooking(members,result,assertGroup){
  if(typeof assertGroup!=='function')throw Error('V2_ACK_SCOPE_REQUIRED');assertGroup();
  const workspace=getWorkspace(),sessionId=String(owner().sessionId||''),db=await open(),company=await uuidFor('companies',owner().companyId),tid=members[0]?.transaction_id;
  if(!tid||result?.status!=='committed'||result.transaction_id!==tid||!Array.isArray(result.receipts)||result.receipts.length!==members.length||members.some(c=>c.workspace!==workspace||c.company_id!==company||c.transaction_id!==tid))throw Error('V2_INVALID_GROUP_ACK');
  const receipts=new Map(result.receipts.map(r=>[r.op_id,r]));
  if(receipts.size!==members.length||members.some(c=>{const r=receipts.get(c.op_id);return !r||r.status!=='synced'||r.entity_id!==c.entity_id||!Number.isSafeInteger(r.server_version)||r.server_version<1||r.business_number_adjustment||r.business_number_adjustments;}))throw Error('V2_INVALID_GROUP_ACK');
  const canonical=new Map((result.changes||[]).filter(c=>c.transaction_id===tid&&c.operation!=='derived_financial'&&(!c.deleted||c.entity_type==='booking_items')).map(c=>[c.entity_type+'|'+c.entity_id,c]));
  // Acknowledgements with no change (exact already_current) may only be a pre-existing customer.
  for(const c of members){const change=canonical.get(c.entity_type+'|'+c.entity_id);if(!change&&!(['customers','bookings'].includes(c.entity_type)&&c.base_version>0&&receipts.get(c.op_id).already_current))throw Error('V2_MISSING_CANONICAL_CHANGE');if(change&&Number(change.server_version)!==receipts.get(c.op_id).server_version)throw Error('V2_ACK_VERSION_MISMATCH');if(change?.payload?.company_id&&change.payload.company_id!==company)throw Error('V2_ACK_TENANT_MISMATCH');if(c.entity_type==='payments'&&change&&c.operation==='create'&&['amount_minor','booking_id','customer_id','currency','direction'].some(k=>String(change.payload?.[k]??'')!==String(c.payload?.[k]??'')))throw Error('V2_ACK_FINANCIAL_MISMATCH');}
  const edit=members.some(c=>c.detail_edit_contract!=null),mixed=members.some(c=>c.creation_details_contract!=null||c.detail_edit_contract!=null||c.entity_type==='booking_items');
  if(edit){if(!DETAIL_EDIT_LOCAL_ENABLED||!MIXED_SYNC_ENABLED)throw Error('V2_DETAIL_EDIT_NOT_READY');window.MyfntSyncGuard.prepareDetailEdit(members,{companyId:company});window.MyfntCatalogTransportFactory.validateDetailEditAck(members,result,company);}
  if(mixed&&!edit){
   if(!MIXED_SYNC_ENABLED)throw Error('V2_MIXED_SYNC_NOT_READY');
   window.MyfntCatalogTransportFactory.validateMixedCreation(result.changes,company,window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite));
   const b=members.find(c=>c.entity_type==='bookings'),items=members.filter(c=>c.entity_type==='booking_items'),bc=canonical.get('bookings|'+b?.entity_id);
   if(!b||!bc||bc.operation!=='create'||bc.server_version!==1||['creation_base_minor','agreed_total_minor','amount_minor','currency','surcharge_minor','discount_minor'].some(k=>bc.payload?.[k]!==b.payload?.[k])||!Array.isArray(result.changes)||result.changes.some(x=>x.company_id!==company||x.transaction_id!==tid||(!members.some(m=>m.entity_type===x.entity_type&&m.entity_id===x.entity_id)&&!(x.entity_type==='bookings'&&x.entity_id===b.entity_id&&x.operation==='derived_financial')))||result.changes.filter(x=>x.entity_type==='booking_items').length!==items.length)throw Error('V2_MIXED_ACK_MISMATCH');
  }
  const checkpoints=atomicAckCheckpoints(members,result,company,tid);
  assertGroup();
  if(getWorkspace()!==workspace||String(owner().sessionId||'')!==sessionId)throw Error('SYNC_WORKSPACE_CHANGED');
  let metadataOnly=true,scopeKnown=true,ackMarkers=false,ackPayments=false;const ackDates=new Set(),ackCustomers=new Set(),ackCustomerUuids=new Set(),ackParents=new Set();
  const noteAckDate=row=>{if(row&&row.company_id===company&&validDay(row.event_date))ackDates.add(row.event_date);else scopeKnown=false;};
  await new Promise((resolve,reject)=>{const tx=db.transaction(['sync_queue',...new Set([...members.map(c=>c.entity_type),...((checkpoints.length||members.some(c=>['customers','payments'].includes(c.entity_type)))?['bookings']:[])])],'readwrite'),q=tx.objectStore('sync_queue');let failure,remaining=members.length;
   const abort=e=>{failure=e;try{tx.abort();}catch{}};
   for(const c of members){const r=q.get(c.id);r.onsuccess=()=>{try{assertGroup();const row=r.result;if(!matchesSendingAttempt(row,c.attempts,workspace)||groupSignature(row)!==groupSignature(c))throw Error('V2_GROUP_LEASE_CHANGED');const store=tx.objectStore(c.entity_type),er=store.get(c.entity_id);er.onsuccess=()=>{try{assertGroup();
    const current=er.result,ack=receipts.get(c.op_id),change=canonical.get(c.entity_type+'|'+c.entity_id);if(edit&&(getWorkspace()!==workspace||String(owner().sessionId||'')!==sessionId||current?.server_version!==c.base_version||c.entity_type==='bookings'&&current.agreed_total_minor!==c.payload.agreed_total_minor))throw Error('V2_DETAIL_EDIT_LOCAL_CHANGED');if(!current||current.company_id!==company||Number(current.server_version||0)>ack.server_version)throw Error('V2_ACK_LOCAL_CHANGED');
    // Keep local UI/identity fields, but apply the canonical committed payload and version.
    if(c.entity_type==='payments'&&change){const p=change.payload||{};
     if(['booking_id','customer_id','currency','direction','amount_minor'].some(k=>String(p[k]??'')!==String(current[k]??''))||(['voided','reversed'].includes(p.status)!==['voided','reversed'].includes(current.status)))throw Error('V2_ACK_FINANCIAL_MISMATCH');}
    let next;
    if(mixed&&c.entity_type==='booking_items'){
     const transport=window.MyfntCatalogTransportFactory;
     const validated=transport.ack(c,ack,current,now());
     const received=transport.change(change,company),expected=transport.change(ack.catalog_change,company);
     if(received.operation!==expected.operation||received.server_version!==expected.server_version||JSON.stringify(received.payload)!==JSON.stringify(expected.payload))throw Error('V2_MIXED_ACK_ITEM_MISMATCH');
     next=validated.row;
    }else next=withFingerprint({...current,...(change?.payload||{}),id:c.entity_id,company_id:company,table:c.entity_type,server_version:ack.server_version,...(c.entity_type==='bookings'?{paid_minor:current.paid_minor}: {})});
    if(['customers','bookings','payments'].includes(c.entity_type))assertCoreRow(c.entity_type,next);
    for(const f of UNIQUE_BUSINESS_FIELDS[c.entity_type]||[])if(businessNumber(next[f])!==businessNumber(current[f]))throw Error('V2_UNEXPECTED_NUMBER_CHANGE');
    if(!ackMetadataOnly(c.entity_type,current,next))metadataOnly=false;
    if(c.entity_type==='bookings'){
     noteAckDate(current);noteAckDate(next);if(['event_date','status','confirmation'].some(k=>current[k]!==next[k]))ackMarkers=true;
    }else if(c.entity_type==='customers'){
     ackCustomerUuids.add(c.entity_id);ackCustomers.add(String(current.legacy_id||c.entity_id));ackCustomers.add(String(next.legacy_id||c.entity_id));
    }else if(c.entity_type==='payments'){
     ackPayments=true;for(const payment of [current,next]){if(payment.booking_id)ackParents.add(String(payment.booking_id));else scopeKnown=false;}
    }else if(!['booking_audit','payment_audit'].includes(c.entity_type))scopeKnown=false;
    store.put(next);q.delete(c.id);
    // The last member schedules these reads after all entity writes, in the same IDB transaction.
    if(--remaining===0){
     // All member writes have been queued before these indexed relationship reads.
     if(scopeKnown){
      for(const id of ackParents){const read=tx.objectStore('bookings').get(id);read.onsuccess=()=>{try{assertGroup();noteAckDate(read.result);}catch(e){abort(e);}};}
      for(const id of ackCustomerUuids){const read=tx.objectStore('bookings').index('company_customer').getAll([company,id]);read.onsuccess=()=>{try{assertGroup();for(const row of read.result||[])noteAckDate(row);}catch(e){abort(e);}};}
     }
     for(const checkpoint of checkpoints){const bs=tx.objectStore('bookings'),br=bs.get(checkpoint.entity_id);br.onsuccess=()=>{try{assertGroup();
     const b=br.result;if(!b||b.company_id!==company||Number(b.server_version||0)<checkpoint.server_version)throw Error('V2_ACK_BOOKING_CHECKPOINT_MISSING');
     const merged=mergeFinancialCheckpoint(b,checkpoint);if(merged!==b)bs.put(withFingerprint(merged));
     noteAckDate(b);
    }catch(e){abort(e);}};}}
   }catch(e){abort(e);}};}catch(e){abort(e);}};}
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('V2_ACK_LOCAL_COMMIT_FAILED'));tx.onerror=()=>{};
  });
  const currentOwner=owner();
  const committedScope=scopeKnown&&ackDates.size>0&&getWorkspace()===workspace&&String(currentOwner.sessionId||'')===sessionId
   ?{owner:JSON.stringify([currentOwner.companyId||'',currentOwner.userId||'',currentOwner.sessionId||'']),dates:[...ackDates],markers:ackMarkers,payments:ackPayments,customers:[...ackCustomers]}:null;
  const ackScope=metadataOnly?committedScope:null;
  document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('v2-group-ack');document.dispatchEvent(new CustomEvent('myfnt:remote-applied',{detail:{source:'v2-group-ack',ackScope,pullScope:committedScope}}));return members.length;
 }
 async function claimNext(options={}){const rows=await claimBatch({...options,limit:1});return rows[0]||null;}
 // A stale response must not settle a lease claimed by another attempt or workspace.
 function matchesSendingAttempt(row,attempt,workspace){
  return Boolean(row&&row.status==='sending'&&row.workspace===workspace&&Number.isSafeInteger(attempt)&&Number(row.attempts)===attempt);
 }
 function enqueueCommandAck(tx,id,{attempt=null,workspace=null,entityType=null,serverVersion=null,response=null,sideChanges=[],businessNumberAdjustment=null,businessNumberAdjustments=[]},setError,guard=null,scopeGuard=null){
    const scoped=TABLES.includes(entityType),q=tx.objectStore('sync_queue'),r=q.get(id);let done=null;
    const abortAck=(code,message)=>{setError(Object.assign(Error(message),{code}));try{tx.abort();}catch{}};
    r.onsuccess=()=>{const row=r.result;if(guard&&!guard(row)){abortAck('ACK_BATCH_CHANGED','تغيرت العملية أو الجلسة أثناء اعتماد المجموعة');return;}if(CATALOG_STORES.includes(row?.entity_type)||row?.transaction_id||!matchesSendingAttempt(row,attempt,workspace)){done={ignored:true,reason:'stale_ack',id};return;}if(scoped&&row.entity_type!==entityType){abortAck('ACK_LOCAL_COMMIT_FAILED','نوع السجل لا يطابق الإقرار');return;}row.status='synced';row.last_status='sending';row.synced_at=now();row.updated_at=row.synced_at;row.lease_until=null;row.next_attempt_at=null;row.last_error=null;row.last_error_code=null;row.last_dependency=null;
      if(response!==null)row.response_meta=response;done={...row};
      // Step 21N: a successfully acknowledged command is no longer work. Keep the
      // entity server_version/tombstone state, but remove the transient queue row immediately.
      q.delete(id);
      if(serverVersion!==null && tx.objectStoreNames.contains(row.entity_type)){
       const store=tx.objectStore(row.entity_type),er=store.get(row.entity_id);er.onsuccess=()=>{if(scopeGuard&&!scopeGuard()){abortAck('ACK_BATCH_CHANGED','تغير نطاق الإقرار');return;}if(er.result){
        const entity=er.result;
        if(entity.company_id!==row.company_id){abortAck('ACK_LOCAL_COMMIT_FAILED','معرف الشركة في السجل المحلي لا يطابق الإقرار');return;}
        // RC79: server-confirmed visible number changes, never change entity UUID.
        // The original local number is checked to avoid overwriting a newer local edit.
        const adjustments=Number(entity.server_version||0)>Number(serverVersion)?[]:(Array.isArray(businessNumberAdjustments)&&businessNumberAdjustments.length
         ?businessNumberAdjustments:(businessNumberAdjustment?[businessNumberAdjustment]:[]));
        const allowedFields=row.entity_type==='customers'?['customer_no']:
         row.entity_type==='bookings'?['booking_no']:
         row.entity_type==='payments'?['receipt_no','movement_no']:[];
        const seen=new Set();
        for(const a of adjustments){
         const field=String(a?.field||''),assigned=String(a?.assigned||'').trim();
         const previous=String(a?.previous||'');
         const current=businessNumber(entity[field+'_key']??entity[field]);
         if(!allowedFields.includes(field)||seen.has(field)||!assigned||assigned.length>80||
            (current!==businessNumber(previous)&&current!==businessNumber(assigned))){
          abortAck('ACK_NUMBER_REVIEW_REQUIRED','رقم السجل المحلي تغير منذ الإرسال؛ محفوظ للمراجعة.');return;
         }
         seen.add(field);
        }
        for(const a of adjustments){
         const field=a.field;
         entity[field]=String(a.assigned);entity[field+'_key']=businessNumber(a.assigned);
        }
        if(adjustments.length){
         entity.search_text=normalizeSearchText([entity.search_text,...adjustments.map(a=>a.assigned)]);
         row.businessNumberAdjusted=true;
         row.businessNumberAdjustments=adjustments.map(a=>({field:a.field,previous:a.previous,assigned:a.assigned}));
         row.assignedBusinessNumber=adjustments[0].assigned;
        }
        entity.server_version=Math.max(Number(entity.server_version)||0,Number(serverVersion)||0);row.legacy_id=entity.legacy_id||null;done=row;
        // RC127: check the unique keys inside the SAME transaction as ACK settlement.
        // A different local receipt may still occupy the allocated number. Do not
        // renumber or overwrite that receipt; other ACKs can free it first.
        const indexes={customers:{customer_no:'company_customer_no_unique'},bookings:{booking_no:'company_booking_no_unique'},payments:{receipt_no:'company_receipt_no_unique',movement_no:'company_movement_no_unique'}};
        let remaining=adjustments.length,blocked=false;
        const commit=()=>{if(blocked)return;const write=store.put(withFingerprint(entity));write.onerror=()=>{setError(Object.assign(Error(write.error?.message||'تعذر تثبيت الإقرار المحلي'),{code:write.error?.name==='ConstraintError'?'ACK_NUMBER_OCCUPIED':'ACK_LOCAL_COMMIT_FAILED'}));};
         // Close only the collision created by this exact command and same ACK version.
         // Approve only the exact configuration draft acknowledged by this operation.
         if(CONFIGURATION_TABLES.has(row.entity_type)&&row.config_revision_id&&Number(serverVersion)>0){
          const meta=tx.objectStore('local_meta'),key='config-entity-revision:'+row.company_id+':'+row.entity_type+':'+row.entity_id,rev=meta.get(key);
          rev.onsuccess=()=>{const entry=rev.result;if(entry?.value?.status==='pending'&&entry.value.localRevision===row.config_revision_id&&JSON.stringify(stableValue(apiPayload(entity)))===JSON.stringify(stableValue(row.payload))){entry.value={...entry.value,status:'approved',serverVersion:Number(serverVersion),updatedAt:now()};entry.updated_at=now();meta.put(entry);}};
          rev.onerror=()=>abortAck('ACK_LOCAL_COMMIT_FAILED','تعذر تثبيت مراجعة الإعدادات');
         }
         const conflicts=tx.objectStore('sync_conflicts');for(const cid of [`${row.id}:conflict`,`pull:${row.entity_key}:${serverVersion}`]){const cr=conflicts.get(cid);cr.onsuccess=()=>{const c=cr.result;if(c?.status==='open'&&c.company_id===row.company_id&&c.local_command_id===row.id&&Number(c.remote_version)===Number(serverVersion)&&['push_409','pull_collision'].includes(c.source)){conflicts.put({...c,status:'resolved_server_receipt',resolved_at:now(),updated_at:now()});}};}
        };
        if(!remaining){commit();return;}
        for(const a of adjustments){const check=store.index(indexes[row.entity_type][a.field]).get([row.company_id,businessNumber(a.assigned)]);
         check.onsuccess=()=>{if(check.result&&String(check.result.id)!==String(entity.id)){blocked=true;abortAck('ACK_NUMBER_OCCUPIED','رقم معتمد مشغول بسجل محلي آخر؛ سيعاد تثبيت الإقرار بعد مزامنته.');return;}if(--remaining===0)commit();};
         check.onerror=()=>abortAck('ACK_LOCAL_COMMIT_FAILED','تعذر فحص الرقم المعتمد محليًا');
        }
       }else if(['payments','bookings','customers'].includes(row.entity_type)&&!['delete','archive'].includes(row.operation)){abortAck('ACK_LOCAL_COMMIT_FAILED','السجل المحلي غير موجود لتثبيت إقرار الخادم؛ يلزم استعادته من الخادم.');}};
      }
      // RC112: receipt ACK never establishes a commercial booking revision.
      // Only a booking ACK or its complete commercial Pull snapshot can do so.
      // The local ledger owns its checkpoint; ordered Pull carries remote balances.
      const tombs=tx.objectStore('entity_tombstones'),tr=tombs.get(row.entity_key);tr.onsuccess=()=>{if(scopeGuard&&!scopeGuard()){abortAck('ACK_BATCH_CHANGED','تغير نطاق الإقرار');return;}if(tr.result&&['delete','archive'].includes(row.operation)){tr.result.remote_required=false;tr.result.synced_at=row.synced_at;tombs.put(tr.result);}};
    };
    return ()=>done;
 }
 async function finishCommand(id,{attempt=null,workspace=null,entityType=null,serverVersion=null,response=null,sideChanges=[],businessNumberAdjustment=null,businessNumberAdjustments=[]}={}){
   const db=await open();return new Promise((resolve,reject)=>{
    const scoped=TABLES.includes(entityType);
    const stores=scoped?[...new Set(['sync_queue','entity_tombstones','local_meta','sync_conflicts',entityType])]:['sync_queue','entity_tombstones','local_meta','sync_conflicts',...TABLES];
    const tx=db.transaction(stores,'readwrite');let ackError=null;
    const done=enqueueCommandAck(tx,id,{attempt,workspace,entityType,serverVersion,response,sideChanges,businessNumberAdjustment,businessNumberAdjustments},e=>{ackError=e;});
    tx.oncomplete=()=>resolve(done());tx.onabort=()=>reject(ackError||tx.error||Error('تعذر إنهاء عملية المزامنة'));tx.onerror=()=>{};
   });
 }
 // Narrow batch: distinct ordinary financial/audit entities, no number adjustments,
 // no local receipt replay, no catalog or atomic group. Failure rolls back all.
 async function finishCommandBatch(entries,scopeGuard){
  const allowed=new Set(['customers','bookings','payments','booking_audit','payment_audit']);
  if(!Array.isArray(entries)||entries.length<2||entries.length>50||typeof scopeGuard!=='function'||!scopeGuard())throw Error('ACK_BATCH_SCOPE');
  const ids=new Set(),keys=new Set();const first=entries[0].command;
  for(const {command:c,options:o} of entries){
   if(!c||!o||!allowed.has(c.entity_type)||c.transaction_id||c.local_ack||!c.id||!c.entity_key||ids.has(c.id)||keys.has(c.entity_key)||c.company_id!==first.company_id||c.workspace!==first.workspace||o.entityType!==c.entity_type||o.attempt!==c.attempts||o.workspace!==c.workspace||!Number.isSafeInteger(o.serverVersion)||o.serverVersion<1||o.businessNumberAdjustment||o.businessNumberAdjustments?.length||o.sideChanges?.length)throw Error('ACK_BATCH_INELIGIBLE');
   ids.add(c.id);keys.add(c.entity_key);
  }
  const db=await open();if(!scopeGuard())throw Error('ACK_BATCH_SCOPE');
  return new Promise((resolve,reject)=>{
   const tx=db.transaction([...new Set(['sync_queue','entity_tombstones','local_meta','sync_conflicts',...entries.map(e=>e.command.entity_type)])],'readwrite');let ackError=null;
   tx.onabort=()=>reject(ackError||tx.error||Error('ACK_BATCH_ABORT'));tx.onerror=()=>{};
   const done=[];
   try{for(const {command:c,options:o} of entries)done.push(enqueueCommandAck(tx,c.id,o,e=>{ackError=e;},row=>scopeGuard()&&matchesSendingAttempt(row,c.attempts,c.workspace)&&row.company_id===c.company_id&&row.entity_type===c.entity_type&&row.entity_id===c.entity_id&&row.entity_key===c.entity_key&&row.op_id===c.op_id&&row.operation===c.operation&&row.base_version===c.base_version&&!row.transaction_id&&!row.local_ack&&JSON.stringify(stableValue(row.payload))===JSON.stringify(stableValue(c.payload)),scopeGuard));}catch(e){ackError=e;tx.abort();return;}
   tx.oncomplete=()=>resolve(done.map(f=>f()));
  });
 }
 async function failCommand(id,error,{attempt=null,workspace=null,conflict=false,retryable=true,retryAfterMs=null,httpStatus=null,serverVersion=null,remotePayload=null,diffFields=null,localAck=null}={}){
   const db=await open(),at=Date.now();return new Promise((resolve,reject)=>{
    const stores=['sync_queue','sync_conflicts',...TABLES.filter(t=>t!=='sync_conflicts')];const tx=db.transaction([...new Set(stores)],'readwrite'),q=tx.objectStore('sync_queue'),r=q.get(id);let failed=null;
    r.onsuccess=()=>{const row=r.result;if(CATALOG_STORES.includes(row?.entity_type)||row?.transaction_id||!matchesSendingAttempt(row,attempt,workspace)){failed={ignored:true,reason:'stale_failure',id};return;}row.last_status=row.status;row.status=conflict?'conflict':'failed';row.last_error=String(error?.message||error||'تعذر إرسال التغيير');
      row.last_error_code=String(typeof error?.code==='string'&&error.code?error.code:error?.name==='ConstraintError'?'ACK_NUMBER_OCCUPIED':error?.name==='InvalidStateError'?'LOCAL_STORAGE_UNAVAILABLE':error?.name==='AbortError'?'REQUEST_TIMEOUT':'UNKNOWN').slice(0,80);
      if(localAck!==null)row.local_ack=clone(localAck);
      row.last_dependency=error?.dependency&&typeof error.dependency==='object'?{entity_type:String(error.dependency.entity_type||''),entity_id:String(error.dependency.entity_id||'')}:null;
      row.recovered_expired_lease=false;row.last_http_status=httpStatus==null?null:Number(httpStatus);row.last_diff_fields=Array.isArray(diffFields)?diffFields.slice(0,12):null;row.updated_at=now();row.lease_until=null;
      row.retryable=!conflict&&Boolean(retryable);const specified=Number(retryAfterMs);
      const delay=Math.max(row.local_ack&&row.last_error_code==='ACK_NUMBER_OCCUPIED'?5000:retryDelay(row.attempts),Number(httpStatus)===429?60000:0,Number.isFinite(specified)&&specified>0?specified:0);
      row.next_attempt_at=row.retryable?new Date(at+Math.min(delay,8640000000000000-at)).toISOString():null;q.put(row);failed=row;
      const entityStore=tx.objectStoreNames.contains(row.entity_type)?tx.objectStore(row.entity_type):null;
      const attachLegacy=localRow=>{if(localRow?.legacy_id){row.legacy_id=localRow.legacy_id;failed=row;}return localRow;};
      if(entityStore&&!conflict){const er=entityStore.get(row.entity_id);er.onsuccess=()=>attachLegacy(er.result||null);}
      if(conflict){const cs=tx.objectStore('sync_conflicts'),cid=`${row.id}:conflict`,store=entityStore;
       const putConflict=localRow=>{localRow=attachLegacy(localRow);return cs.put({id:cid,company_id:row.company_id,entity_type:row.entity_type,entity_id:row.entity_id,operation:row.operation,
        local_command_id:row.id,base_version:Number(row.base_version)||0,local_payload:clone(row.payload||{}),latest_local_payload:clone(row.latest_local_payload||row.payload||{}),
        remote_version:serverVersion==null?null:Number(serverVersion)||0,remote_payload:remotePayload==null?null:clone(remotePayload),local_snapshot:localRow?clone(localRow):null,
        error:row.last_error,http_status:row.last_http_status,created_at:row.updated_at,updated_at:row.updated_at,status:'open',source:'push_409'});};
       if(store){const er=store.get(row.entity_id);er.onsuccess=()=>putConflict(er.result||null);}else putConflict(null);}
    };
    tx.oncomplete=()=>resolve(failed);tx.onabort=()=>reject(tx.error||Error('تعذر تحديث حالة فشل المزامنة'));tx.onerror=()=>{};
   });
 }

 // RC109: Explicitly close a historical conflict record WITHOUT touching its subject,
 // its queued commands, ledger, or remote change. The full evidence remains in IDB.
 // User intent is display cleanup, not proof of successful server reconciliation.
 async function dismissSavedConflicts(ids,{reason='إغلاق يدوي بعد المراجعة'}={}){
  if(!Array.isArray(ids)||ids.length<1||ids.length>100)throw Error('حدد من 1 إلى 100 تعارض محفوظ');
  const distinct=[...new Set(ids.map(String))];
  const db=await open(),company_id=await uuidFor('companies',owner().companyId);
  const updated=await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sync_conflicts','readwrite'),store=tx.objectStore('sync_conflicts');let count=0;
   for(const id of distinct){
    const request=store.get(id);
    request.onsuccess=()=>{
     const row=request.result;
     if(!row||row.status!=='open'||row.company_id!==company_id||CATALOG_STORES.includes(row.entity_type)||String(row.source||'').startsWith('catalog_')||['pull_deferred_rc81','v2_group_deferred'].includes(row.source))return;
     store.put({...row,status:'dismissed_user',dismissed_at:now(),updated_at:now(),
      dismissal_reason:String(reason||'إغلاق يدوي').slice(0,180),
      dismissal_policy:'evidence_retained_no_financial_mutation_rc109'});
     count++;
    };
   }
   tx.oncomplete=()=>resolve(count);
   tx.onabort=()=>reject(tx.error||Error('تعذر إغلاق سجلات التعارض'));
   tx.onerror=()=>{};
  }));
  return {dismissed:updated,remaining:(await conflicts({status:'open'})).length};
 }
 async function conflicts({status='open'}={}){
  const db=await open(),company_id=await uuidFor('companies',owner().companyId);
  const rows=await once(db.transaction('sync_conflicts','readonly').objectStore('sync_conflicts').index('company_id').getAll(company_id));
  return rows.filter(row=>!status||row.status===status).sort((a,b)=>String(b.updated_at||b.created_at||'').localeCompare(String(a.updated_at||a.created_at||'')));
 }
 function remoteRow(type,id,company_id,payload,serverVersion){
  const canonical=canonicalUuid(id);if(CANONICAL_ID_TABLES.has(type)&&!canonical)throw identityError(`تحديث الخادم لـ ${type} لا يحمل UUID قانونيًا.`,{table:type,entity_id:String(id||'')});
  const body=clone(payload||{});
  if(type==='booking_packages' && body.price_revision!=null){body.package_version=Number(body.price_revision)||1;delete body.price_revision;}
  if(body.id&&canonicalUuid(body.id)!==canonical)throw identityError(`payload.id لا يطابق entity_id في ${type}.`,{table:type,entity_id:canonical,payload_id:String(body.id)});
  delete body.id;delete body.entity_id;const base={id:canonical||String(id),table:type,company_id,...body,server_version:Number(serverVersion)||0};
  return withFingerprint(base);
 }
 // Fix56: reject malformed or empty server cursors, including on zero-change pages.
 // Treat cursors as opaque server tokens; NEVER compare their text lexicographically.
 const assertPullCursor=cursor=>{
  if(cursor===null)return null;
  if(typeof cursor!=='string'&&typeof cursor!=='number')throw Object.assign(Error('مؤشر Pull يحمل نوعًا غير صالح.'),{code:'INVALID_PULL_CURSOR'});
  const value=String(cursor);
  if(!value.trim()||value.length>2048||/[\u0000-\u001f\u007f]/.test(value))throw Object.assign(Error('مؤشر Pull غير صالح أو فارغ.'),{code:'INVALID_PULL_CURSOR'});
  return value;
 };
 function advancePullCursor(tx,workspace,cursor){
  if(cursor===null)return;const meta=tx.objectStore('local_meta'),id=`pull_cursor:${workspace}`,r=meta.get(id);
  r.onsuccess=()=>{const old=String(r.result?.value??'');if(/^\d+$/.test(old)&&/^\d+$/.test(String(cursor))&&BigInt(old)>=BigInt(String(cursor)))return;meta.put({id,workspace,value:String(cursor),updated_at:now()});};
 }
 async function applyRemoteChanges(changes,{cursor=null,atomic=false,notify=true,deferredId=null,scopeCheck=()=>{}}={}){
  scopeCheck();
  const pullOwner=JSON.stringify([owner().companyId||'',owner().userId||'',owner().sessionId||'']);
  cursor=assertPullCursor(cursor);
  if(!Array.isArray(changes)||!changes.length){
   if(cursor!==null){const workspace=getWorkspace(),db=await open();scopeCheck();if(getWorkspace()!==workspace)throw Error('SYNC_WORKSPACE_CHANGED');await new Promise((resolve,reject)=>{const tx=db.transaction('local_meta','readwrite');advancePullCursor(tx,workspace,cursor);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});}
   return {applied:0,conflicts:0,ignored:0,cursor};
  }
  const db=await open(),workspace=getWorkspace(),expectedCompany=await uuidFor('companies',owner().companyId);
  scopeCheck();
  const mixed=changes.some(c=>c?.entity_type==='booking_items');
  if(mixed){if(!MIXED_SYNC_ENABLED||!atomic)throw Error('V2_MIXED_SYNC_NOT_READY');window.MyfntCatalogTransportFactory.validateMixedGroup(changes,expectedCompany,window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite));}
  // Fix54: reject an invalid page BEFORE writing any of its earlier changes.
  // The cursor must never advance past a page with unsupported identities/tenants.
  for(const change of changes){
   const type=String(change?.entity_type||change?.table||''),rawId=String(change?.entity_id||change?.id||''),id=canonicalUuid(rawId);
   if(type==='cashbox_controls')throw Object.assign(Error('جرد الصندوق يتطلب عقدًا ماليًا خادميًا.'),{code:'CASHBOX_SYNC_CONTRACT_REQUIRED'});
   if((!TABLES.includes(type)&&!(mixed&&type==='booking_items'))||type==='sync_conflicts'||!rawId)throw Object.assign(Error('دفعة Pull تحتوي سجلًا غير مدعوم.'),{code:'UNSUPPORTED_PULL_CHANGE',entity_type:type});
   if(CANONICAL_ID_TABLES.has(type)&&!id)throw identityError('معرف Pull غير قانوني',{table:type,entity_id:rawId});
   if(String(change?.company_id||expectedCompany)!==expectedCompany)throw Object.assign(Error('دفعة Pull تحتوي شركة مختلفة.'),{code:'PULL_TENANT_MISMATCH'});
   const operation=String(change?.operation||'update').toLowerCase();
   if(operation==='archive'&&(type!=='bookings'||change?.deleted===true))throw Object.assign(Error('عملية أرشفة غير صالحة.'),{code:'INVALID_PULL_ARCHIVE'});
   if(!Boolean(change?.deleted)&&operation!=='delete'){
    const payload=change?.payload||change?.entity||{};
    if(payload.company_id!=null&&String(payload.company_id)!==expectedCompany)throw Error('PULL_TENANT_MISMATCH');
    if(operation!=='archive'||Object.keys(payload).length){
     const candidate=remoteRow(type,id,expectedCompany,payload,change?.server_version??change?.version);
     if(operation!=='archive'&&['customers','bookings','payments'].includes(type))assertCoreRow(type,candidate);
    }
   }
  }
  // RC81: A business-number collision is an isolated, durable Pull conflict.
  // Persist the COMPLETE event and the Pull cursor atomically; never drop an
  // unrelated booking/payment because a different customer has the same number.
  const deferred=new Map(),batchNumbers=new Map();
  const blockedCustomers=new Set(),blockedBookings=new Set(),blockedPayments=new Set();
  const numberedFields={customers:[['customer_no','company_customer_no_unique']],
   bookings:[['booking_no','company_booking_no_unique']],
   payments:[['receipt_no','company_receipt_no_unique'],['movement_no','company_movement_no_unique']]};
  for(const [position,change] of changes.entries()){
   const type=String(change?.entity_type||change?.table||'');
   if(!numberedFields[type]||change?.deleted===true||change?.operation==='delete')continue;
   const payload=change?.payload||change?.entity||{};
   const incomingId=String(change.entity_id||change.id).toLowerCase();
   for(const [field,idx] of numberedFields[type]){
    const number=businessNumber(payload[field+'_key']??payload[field]);
    if(!number)continue;
    const numberKey=[expectedCompany,type,field,number].join('|');
    const prior=batchNumbers.get(numberKey);
    const checkTx=db.transaction(type,'readonly');
    const other=await once(checkTx.objectStore(type).index(idx).get([expectedCompany,number]));
    const collision=other&&String(other.id).toLowerCase()!==incomingId;
    const batchCollision=prior&&prior!==incomingId;
    if(collision||batchCollision){
     const localId=collision?String(other.id):String(prior);
     deferred.set(position,{code:'PULL_BUSINESS_NUMBER_COLLISION',number,number_field:field,local_id:localId,
      message:`رقم ${type==='customers'?'العميل':type==='bookings'?'الحجز':'السند'} ${number} مستخدم لسجل آخر؛ أُجّل هذا السجل فقط مع استمرار بقية المزامنة.`});
     if(type==='customers')blockedCustomers.add(incomingId);
     if(type==='bookings')blockedBookings.add(incomingId);
     if(type==='payments')blockedPayments.add(incomingId);
     break;
    }
    batchNumbers.set(numberKey,incomingId);
   }
  }
  // Repeat to a fixed point: page order is not guaranteed to place parents first.
  // E.g. payment -> booking -> customer must all defer when the customer collides.
  let markedDependency=true;
  while(markedDependency){
   markedDependency=false;
   for(const [position,change] of changes.entries()){
    if(deferred.has(position))continue;
    const type=String(change?.entity_type||change?.table||'');
    const payload=change?.payload||change?.entity||{};
    const customerId=String(payload.customer_id||'').toLowerCase();
    const bookingId=String(payload.booking_id||'').toLowerCase();
    const paymentId=String(payload.payment_id||'').toLowerCase();
    const blocker=blockedCustomers.has(customerId)?{type:'customers',id:customerId}:
     blockedBookings.has(bookingId)?{type:'bookings',id:bookingId}:
     blockedPayments.has(paymentId)?{type:'payments',id:paymentId}:null;
    if(!blocker)continue;
    deferred.set(position,{code:'PULL_DEPENDENCY_DEFERRED',blocking_entity_type:blocker.type,
     blocking_entity_id:blocker.id,message:'أُجّل السجل التابع إلى حين حل تعارض مرجعه؛ بقية التحديثات مستمرة.'});
    const incomingId=String(change.entity_id||change.id).toLowerCase();
    if(type==='bookings')blockedBookings.add(incomingId);
    if(type==='customers')blockedCustomers.add(incomingId);
    if(type==='payments')blockedPayments.add(incomingId);
    markedDependency=true;
   }
  }
  // Fix55: one IndexedDB transaction covers the entire Pull page AND its cursor.
  // Any asynchronous request failure aborts all page writes, including conflict records.
  const result=await new Promise((resolve,reject)=>{
   const stores=[...new Set([...changes.map(c=>String(c?.entity_type||c?.table||'')),
    'sync_queue','sync_conflicts','entity_tombstones','local_meta',
    ...(changes.some(c=>['bookings','payments','customers'].includes(String(c?.entity_type||c?.table||'')))?['bookings','payments']:[]),
    ...(changes.some(c=>String(c?.entity_type||c?.table||'')==='payments')?['cashbox_controls']:[]),...(atomic?['customers','bookings','payments','booking_packages']:[]),...(mixed?['products','addons']:[])])];
   if(getWorkspace()!==workspace){reject(Error('SYNC_WORKSPACE_CHANGED'));return;}
   scopeCheck();const tx=db.transaction(stores,'readwrite');
   let applied=0,conflictCount=0,ignored=0,checkpointWrites=0,resolvedDeferred=0;
   const affectedBookings=new Set();
   const appliedChanges=[],scopeDates=new Set(),scopeCustomers=new Set(),changedCustomerUuids=new Set();
   let pullMarkers=false;
   const pullPayments=changes.some(c=>['payments','payment_audit'].includes(String(c?.entity_type||c?.table||'')));
   let scopedPull=changes.every(c=>['bookings','booking_audit','payments','payment_audit','customers'].includes(String(c?.entity_type||c?.table||'')));
   const noteDate=row=>{if(!row)return;const d=String(row.event_date||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(d))scopedPull=false;else scopeDates.add(d);};
   let failed=false,failure=null;
   const fail=(error)=>{failed=true;failure=error;try{tx.abort();}catch(_){};};
   let position=0;
   const nextChange=()=>{
    if(mixed)try{scopeCheck();if(getWorkspace()!==workspace||JSON.stringify([owner().companyId||'',owner().userId||'',owner().sessionId||''])!==pullOwner)throw Error('SYNC_WORKSPACE_CHANGED');}catch(e){fail(e);return;}
    if(position>=changes.length){
     if(atomic&&conflictCount){fail(Object.assign(Error('معاملة واردة تنتظر حسم السجل المرتبط؛ لم تُطبق جزئيًا.'),{code:'V2_PULL_GROUP_BLOCKED'}));return;}
     if(atomic){const parents=new Map();for(const change of changes){if(change.deleted||change.operation==='delete'||change.operation==='derived_financial')continue;const p=change.payload||{},t=change.entity_type;
      const refs=t==='bookings'?[['customers',p.customer_id],['booking_packages',p.package_id]]:t==='payments'?[['bookings',p.booking_id],['customers',p.customer_id]]:t==='booking_audit'?[['bookings',p.booking_id]]:t==='payment_audit'?[['payments',p.payment_id]]:t==='booking_items'?[['bookings',p.booking_id],[p.item_type==='product'?'products':'addons',p.product_id??p.addon_id]]:[];
      for(const [type,id] of refs)if(id)parents.set(type+'|'+id,[type,id]);}
      for(const [type,id] of parents.values()){const req=tx.objectStore(type).get(id);req.onsuccess=()=>{if(!req.result||req.result.company_id!==expectedCompany)fail(Object.assign(Error('لم يصل المرجع المرتبط بالمعاملة بعد'),{code:'V2_PULL_DEPENDENCY_BLOCKED'}));};}
     }
     if(deferredId){const cs=tx.objectStore('sync_conflicts'),read=cs.get(deferredId);read.onsuccess=()=>{if(read.result?.status==='open'&&read.result.company_id===expectedCompany){cs.put({...read.result,status:'resolved_remote',resolved_at:now(),updated_at:now()});resolvedDeferred++;}};}
     // RC173: resolve every booking dependent on a changed customer, including
     // historical months, within this committed transaction. No new index.
     if(scopedPull)for(const id of changedCustomerUuids){const req=tx.objectStore('bookings').index('company_customer').getAll([expectedCompany,id]);req.onsuccess=()=>{try{for(const row of req.result||[])noteDate(row);}catch(e){fail(e);}};}
     // Only touched bookings; indexed ledger, same transaction and no commercial version bump.
     for(const bookingId of affectedBookings){const br=tx.objectStore('bookings').get(bookingId),pr=tx.objectStore('payments').index('company_booking').getAll([expectedCompany,bookingId]);let b,rows,ready=0;
      const project=()=>{if(++ready!==2)return;if(!b||b.company_id!==expectedCompany){scopedPull=false;return;}noteDate(b);try{const paid=window.MyfntSecurityDepositPolicy.sumBookingPaid(rows,bookingId,{minor:true});
       if(!Number.isSafeInteger(paid)||paid<0){if(atomic)fail(Error('V2_INVALID_LEDGER'));return;} // preserve evidence for invalid/incomplete ledger
       if(b.paid_minor!==paid)tx.objectStore('bookings').put(withFingerprint(mergeDerivedFinancial(b,paid,b.server_version)));
      }catch(e){if(atomic)fail(e);else console.warn('[MYFNT ledger projection]',e?.name||'ERROR');}};
      br.onsuccess=()=>{b=br.result;project();};pr.onsuccess=()=>{rows=pr.result||[];project();};
     }return;
    }
    const change=changes[position];
    const type=String(change?.entity_type||change?.table||''),rawId=String(change?.entity_id||change?.id||''),id=canonicalUuid(rawId);
    const company_id=expectedCompany,entityKey=[company_id,type,id].join('|'),remoteVersion=Number(change?.server_version??change?.version??0)||0;
    const store=tx.objectStore(type),q=tx.objectStore('sync_queue'),cs=tx.objectStore('sync_conflicts'),tombs=tx.objectStore('entity_tombstones');
    const qr=q.index('entity_key').getAll(entityKey),tr=tombs.get(entityKey),lr=store.get(id);
    let commands=null,tomb=null,local=null,controls=type==='payments'?null:[];
    const decide=()=>{if(commands===null||tomb===null||local===null||controls===null)return;
     try {
     const active=(commands||[]).filter(x=>SYNC_ACTIVE.has(queueDefaults(x).status));const localDirty=active.length>0||Boolean(tomb?.remote_required)||Boolean(local&&ADOPTION_TABLES.includes(type)&&!serverEvidence(local));
     const operation=String(change?.operation||'update').toLowerCase();
     const staged=deferred.get(position);
     if(staged){
      const cid=`pull-deferred:${entityKey}:${remoteVersion}:${String(change?.sequence??position)}`;
      cs.put({id:cid,company_id,entity_type:type,entity_id:id,
       operation:change?.operation||'update',remote_version:remoteVersion,
       remote_payload:clone(change?.payload||change?.entity||{}),remote_change:clone(change),
       remote_deleted:Boolean(change?.deleted),local_snapshot:local?clone(local):null,
       local_command_id:active[0]?.id||null,local_payload:clone(active[0]?.payload||{}),
       base_version:Number(local?.server_version||0),status:'open',source:'pull_deferred_rc81',
       last_error_code:staged.code,number:staged.number||null,number_field:staged.number_field||null,
       conflicting_local_id:staged.local_id||null,
       blocking_entity_type:staged.blocking_entity_type||null,
       blocking_entity_id:staged.blocking_entity_id||null,
       error:staged.message,created_at:now(),updated_at:now()});
      conflictCount++;return;
     }
     // Archiving is not deletion: archived bookings must remain for reports and receipts.
     if(operation==='archive'&&type!=='bookings')throw Error('أرشفة غير مسموحة لهذا النوع من السجلات');
     if(operation==='archive'&&change?.deleted===true)throw Error('الخادم أرسل أرشفة متناقضة مع علم الحذف');
     const deleted=Boolean(change?.deleted)||operation==='delete';
     if(mixed&&changes.some(x=>x.entity_type==='bookings'&&x.operation==='update')){
      const parent=changes.find(x=>x.entity_type==='bookings'),audit=changes.find(x=>x.entity_type==='booking_audit');
      if(type==='booking_items'&&local&&local.booking_id!==parent.entity_id)throw Error('V2_DETAIL_EDIT_RELATION');
      if(remoteVersion>Number(local?.server_version||0)){
       if(remoteVersion!==Number(local?.server_version||0)+1||type==='bookings'&&!local)throw Object.assign(Error('V2_PULL_DEPENDENCY_BLOCKED'),{code:'V2_PULL_DEPENDENCY_BLOCKED'});
       if(type==='bookings'&&!localDirty&&local.agreed_total_minor!==audit.payload.previous_total_minor)throw Object.assign(Error('V2_PULL_GROUP_BLOCKED'),{code:'V2_PULL_GROUP_BLOCKED'});
      }
     }
     if(type==='bookings')noteDate(local);
     // RC108: derived_financial uses the change-log sequence, NOT a commercial version bump.
     // Process even when server_version equals local.server_version. Never overwrite pending
     // local financial edits; never merge a stale commercial payload into the booking.
     if(type==='bookings' && operation==='derived_financial'){
      const incoming=change?.payload||{},amount=Number(incoming.paid_minor);
      if(deleted||!Number.isSafeInteger(incoming.paid_minor)||amount<0||!Number.isSafeInteger(remoteVersion)||remoteVersion<1)throw Object.assign(Error('حدث رصيد غير صالح؛ لم يُقدّم المؤشر.'),{code:'INVALID_FINANCIAL_CHECKPOINT'});
      if(!local){throw Object.assign(Error('لم يصل الحجز المرتبط بالرصيد بعد'),{code:'V2_PULL_DEPENDENCY_BLOCKED'});}
      if(remoteVersion>Number(local.server_version||0))throw Object.assign(Error('لم تصل نسخة الحجز المرتبطة بالرصيد بعد'),{code:'V2_PULL_DEPENDENCY_BLOCKED'});
      // A later commercial edit does not invalidate an independently ordered balance event.
      const merged=mergeFinancialCheckpoint(local,change);
      if(merged===local){ignored++;return;}
      store.put(withFingerprint(merged));affectedBookings.add(id);applied++;
      appliedChanges.push({sequence:change.sequence,entity_type:type,entity_id:id,operation,deleted:false});return;
     }
     if(type==='booking_items'&&mixed){
      if(tomb?.remote_required)throw Object.assign(Error('V2_PULL_GROUP_BLOCKED'),{code:'V2_PULL_GROUP_BLOCKED'});
      let next;try{next=window.MyfntCatalogTransportFactory.mergeRemote(window.MyfntCatalogTransportFactory.change(change,company_id),local||null,active,now());}catch(e){if(e.code==='CATALOG_PULL_COLLISION')throw Object.assign(Error('V2_PULL_GROUP_BLOCKED'),{code:'V2_PULL_GROUP_BLOCKED'});throw e;}
      if(!next){ignored++;return;}store.put(next);applied++;appliedChanges.push({sequence:change.sequence,entity_type:type,entity_id:id,operation,deleted});return;
     }
     // Already acknowledged or older commercial events cannot conflict with a newer draft.
     if(local&&remoteVersion>0&&Number(local.server_version||0)>=remoteVersion){
      if(type==='bookings'&&!deleted&&Number.isSafeInteger(change.payload?.paid_minor)&&change.payload.paid_minor>=0){
       const merged=mergeFinancialCheckpoint(local,change);if(merged!==local){store.put(withFingerprint(merged));affectedBookings.add(id);checkpointWrites++;}
      }
      ignored++;return;
     }
     if(localDirty){
      const cid=`pull:${entityKey}:${remoteVersion||'unknown'}`;cs.put({id:cid,company_id,entity_type:type,entity_id:id,operation:change?.operation||'pull_update',
       local_command_id:active[0]?.id||null,base_version:Number(local?.server_version||active[0]?.base_version||tomb?.base_version||0),
       local_payload:clone(active[0]?.latest_local_payload||active[0]?.payload||(tomb?{id}:{})),latest_local_operation:active[0]?.latest_local_operation||active[0]?.operation||tomb?.operation||'upsert',
       local_snapshot:local?clone(local):(tomb?.snapshot?clone(tomb.snapshot):null),remote_version:remoteVersion,remote_payload:clone(change?.payload||change?.entity||{}),remote_deleted:deleted,
       error:'وصل تحديث من الخادم بينما توجد تعديلات محلية غير محسومة.',created_at:now(),updated_at:now(),status:'open',source:'pull_collision'});conflictCount++;return;
     }
     // Stale commercial events were filtered before conflict detection.
     // Never silently change cash receipts for a locally closed accounting period.
     // The server must reconcile the close first; retain the remote change as a conflict.
     if(type==='payments'){
      const incoming=change?.payload||change?.entity||{};
      const target={...(local||{}),...incoming};
      const activeCloses=controls.filter(c=>c.kind==='close'&&!controls.some(r=>r.kind==='reopen'&&r.close_id===c.id));
      const touchesClosed=r=>r&&r.payment_method==='cash'&&activeCloses.some(c=>c.currency===r.currency&&
       String(r.posted_at||'').slice(0,10)&&c.effective_date>=String(r.posted_at||'').slice(0,10));
      // An empty deleted payload may only be classified from the local payment.
      if(touchesClosed(local)||touchesClosed(target)){
       const cid=`cashbox-pull:${entityKey}:${remoteVersion||'unknown'}`;
       cs.put({id:cid,company_id,entity_type:type,entity_id:id,operation:change?.operation||'pull_update',
        local_command_id:null,base_version:Number(local?.server_version||0),local_payload:local?clone(local):{},
        local_snapshot:local?clone(local):null,remote_version:remoteVersion,remote_payload:clone(incoming),
        remote_deleted:deleted,error:'تغيير حركة نقدية في فترة مغلقة؛ يلزم مراجعة وتسوية الصندوق قبل تطبيق التحديث.',
        created_at:now(),updated_at:now(),status:'open',source:'cashbox_period_collision'});
       conflictCount++;return;
      }
     }
     if(deleted){
      if(type==='customers'){changedCustomerUuids.add(id);scopeCustomers.add(String(local?.legacy_id||id));}
      // Bookings are historical business records: a remote delete must never
      // physically remove the parent row while booking/payment audit may refer to it.
      if(type==='bookings'){pullMarkers=true;}
      if(type==='bookings'&&local){
       const retained=withFingerprint({...local,status:'archived',remote_deleted:true,remote_deleted_at:now(),local_updated_at:now()});
       store.put(retained);
      }else if(type!=='bookings'){if(type==='payments'){if(local?.booking_id)affectedBookings.add(String(local.booking_id));else scopedPull=false;}store.delete(id);}
      tombs.put({id:entityKey,workspace,company_id,entity_key:entityKey,entity_type:type,entity_id:id,legacy_id:local?.legacy_id||null,
       operation:type==='bookings'?'archive':'delete',reason:'remote_pull',deleted_at:now(),base_version:remoteVersion,snapshot:local?clone(local):null,remote_required:false,synced_at:now()});applied++;appliedChanges.push({sequence:change.sequence,entity_type:type,entity_id:id,operation,deleted:true});return;
     }
     const payload=change?.payload||change?.entity||{};
     // Archive events may contain only an entity ID; retain the existing integrated booking.
     // An absent row without full payload is left for normal history hydration.
     if(operation==='archive'&&!local&&!Object.keys(payload).length){ignored++;return;}
     let next=remoteRow(type,id,company_id,operation==='archive'?{...(local||{}),...payload,status:'archived'}:payload,remoteVersion);
     if(type==='bookings'){
      // Preserve an already received later checkpoint when replaying an older commercial snapshot.
      if(local?.remote_paid_minor!=null){next.remote_paid_minor=local.remote_paid_minor;next.remote_financial_sequence=local.remote_financial_sequence;}
      if(Number.isSafeInteger(next.paid_minor)&&next.paid_minor>=0)next=withFingerprint(mergeFinancialCheckpoint(next,change));affectedBookings.add(id);
     }
     if(type==='payments'){if(local?.booking_id)affectedBookings.add(String(local.booking_id));else if(local)scopedPull=false;if(next.booking_id)affectedBookings.add(String(next.booking_id));else scopedPull=false;}
     if(['customers','bookings','payments'].includes(type))assertCoreRow(type,next);
     if(type==='bookings'){noteDate(next);if(!local||['event_date','status','confirmation'].some(k=>local[k]!==next[k]))pullMarkers=true;}
     if(type==='customers'){changedCustomerUuids.add(id);if(local)scopeCustomers.add(String(local.legacy_id||id));scopeCustomers.add(String(next.legacy_id||id));}
     store.put(next);if(tomb&&!tomb.remote_required)tombs.delete(entityKey);applied++;
     appliedChanges.push({sequence:change.sequence,entity_type:type,entity_id:id,operation,deleted:false});
     } catch(error){fail(error);return;} finally {
      // Queue the next read only AFTER this event queued its writes. IDB request order
      // guarantees the next event sees the previous state within this same transaction.
      position++; if(!failed)nextChange();
     }
    };
    qr.onsuccess=()=>{commands=qr.result||[];decide();};tr.onsuccess=()=>{tomb=tr.result||false;decide();};lr.onsuccess=()=>{local=lr.result||false;decide();};
    if(type==='payments'){
     const cr=tx.objectStore('cashbox_controls').index('company_id').getAll(company_id);
     cr.onsuccess=()=>{controls=cr.result||[];decide();};
     cr.onerror=()=>tx.abort();
    }
   };
   nextChange();
   advancePullCursor(tx,workspace,cursor);
   if(mixed){const tid=changes[0].transaction_id;tx.objectStore('local_meta').put({id:'mixed_creation:'+workspace+':'+tid,workspace,value:{company_id:expectedCompany,boundary:String(changes.at(-1).sequence),items:changes.filter(c=>c.entity_type==='booking_items').length},updated_at:now()});}
   tx.oncomplete=()=>resolve({applied,conflicts:conflictCount,ignored,cursor,appliedChanges,pullMarkers,pullPayments,checkpointWrites,resolvedDeferred,pullCustomers:[...scopeCustomers],pullDates:scopedPull&&!conflictCount&&(scopeDates.size||scopeCustomers.size)?[...scopeDates]:null});
   tx.onabort=()=>reject(failure||tx.error||Error('تعذر تطبيق دفعة Pull؛ تم التراجع عن جميع التغييرات والمؤشر'));
   tx.onerror=()=>{};
  });
  const {applied,conflicts:conflictCount,ignored,appliedChanges,pullDates,pullMarkers,pullPayments,checkpointWrites,resolvedDeferred,pullCustomers}=result;
  if(notify&&(applied||checkpointWrites||conflictCount||resolvedDeferred)){scopeCheck();document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-remote-apply');document.dispatchEvent(new CustomEvent('myfnt:remote-applied',{detail:{applied,cursor,checkpointWrites,pullScope:pullDates?{owner:pullOwner,dates:pullDates,markers:pullMarkers,payments:pullPayments,customers:pullCustomers}:null}}));}
  if(notify&&conflictCount)document.dispatchEvent(new CustomEvent('myfnt:sync-conflict',{detail:{source:'pull',count:conflictCount}}));
  return {applied,conflicts:conflictCount,ignored,cursor,appliedChanges,pullDates,pullMarkers,pullPayments,checkpointWrites,resolvedDeferred,pullCustomers};
 }

 // RC131: preserve an entire blocked group and advance its cursor in the same transaction.
 const groupChangeKey=c=>`${c.entity_type}|${c.entity_id}`;
 const groupRefs=c=>[groupChangeKey(c),...(queueParents({company_id:'',entity_type:c.entity_type,payload:c.payload||{}}).map(x=>x.slice(1)))];
 const groupBlocked=(changes,keys)=>changes.some(c=>groupRefs(c).some(k=>keys.has(k)));
 const addGroupKeys=(changes,keys)=>{for(const c of changes)keys.add(groupChangeKey(c));};
 async function deferPullGroup(group,reason,scopeCheck=()=>{}){
  scopeCheck();
  const db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId),changes=group.changes,cursor=String(changes.at(-1).sequence),id=`v2group:${workspace}:${cursor}`,first=changes.find(c=>c.entity_type==='bookings')||changes[0];
  const mixed=changes.some(c=>c.entity_type==='booking_items');if(mixed){if(!MIXED_SYNC_ENABLED)throw Error('V2_MIXED_SYNC_NOT_READY');window.MyfntCatalogTransportFactory.validateMixedGroup(changes,company_id,window.MyfntBookingCreationDraft(window.MyfntCatalogLocalWrite));}
  if(!/^\d+$/.test(cursor)||changes.some(c=>(!TABLES.includes(c.entity_type)&&!(mixed&&c.entity_type==='booking_items'))||c.entity_type==='sync_conflicts'||!canonicalUuid(c.entity_id)||!/^\d+$/.test(String(c.sequence))||c.company_id&&c.company_id!==company_id||c.payload?.company_id&&c.payload.company_id!==company_id))throw Error('V2_INVALID_DEFERRED_GROUP');
  scopeCheck();return new Promise((resolve,reject)=>{const tx=db.transaction(['sync_conflicts','local_meta'],'readwrite'),cs=tx.objectStore('sync_conflicts'),r=cs.get(id);
   r.onsuccess=()=>{if(r.result?.status==='resolved_remote')return;cs.put({...r.result,id,workspace,company_id,entity_type:first.entity_type,entity_id:first.entity_id,source:'v2_group_deferred',status:'open',transaction_id:group.transaction_id||null,remote_group:clone(group),sequence:cursor,last_error_code:reason,error:'المعاملة كاملة محفوظة حتى يكتمل المرجع أو يُحسم التعارض.',created_at:r.result?.created_at||now(),updated_at:now()});};
   advancePullCursor(tx,workspace,cursor);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('V2_DEFER_GROUP_FAILED'));tx.onerror=()=>{};
  });
 }
 async function applyV2PullGroups(groups,{recoveryLimit=12,expectedCompany,expectedSession}={}){
  const scopeCheck=()=>{const s=owner();if(expectedCompany!==undefined&&String(s.companyId)!==expectedCompany||expectedSession!==undefined&&String(s.sessionId||'')!==expectedSession)throw Error('SYNC_WORKSPACE_CHANGED');};scopeCheck();
  const pullOwner=JSON.stringify([owner().companyId||'',owner().userId||'',owner().sessionId||'']);
  const workspace=getWorkspace();const pending=(await conflicts()).filter(c=>c.source==='v2_group_deferred'&&c.workspace===workspace&&c.remote_group).sort((a,b)=>BigInt(a.sequence)<BigInt(b.sequence)?-1:BigInt(a.sequence)>BigInt(b.sequence)?1:0);
  const keys=new Set(),changes=[],accepted={applied:0,conflicts:0,ignored:0,appliedChanges:[],recovered:0,checkpointWrites:0,resolvedDeferred:0};let nextCursor=null;const pullDates=new Set(),pullCustomers=new Set();let scopedPull=true,pullMarkers=false,pullPayments=false;
  const collect=(g,r)=>{const changed=Boolean(r.applied||r.checkpointWrites||r.conflicts||r.resolvedDeferred);const auditOnly=!r.conflicts&&!r.resolvedDeferred&&!r.checkpointWrites&&g.changes.every(c=>['booking_audit','payment_audit'].includes(c.entity_type||c.table));
   // A replay with no durable domain change or an audit-only group cannot
   // broaden the booking scope of a different committed group in this page.
   if(changed&&!auditOnly){if(r.pullPayments===true)pullPayments=true;if(r.pullMarkers!==false)pullMarkers=true;if(!r.pullDates)scopedPull=false;else for(const d of r.pullDates)pullDates.add(d);for(const id of r.pullCustomers||[])pullCustomers.add(id);}changes.push(...g.changes);for(const k of ['applied','conflicts','ignored','checkpointWrites','resolvedDeferred'])accepted[k]+=Number(r[k]||0);accepted.appliedChanges.push(...(r.appliedChanges||[]));};
  const canDefer=e=>['V2_PULL_GROUP_BLOCKED','V2_PULL_DEPENDENCY_BLOCKED'].includes(e?.code)||e?.name==='ConstraintError';
  for(const [i,item] of pending.entries()){if(getWorkspace()!==workspace)throw Error('SYNC_WORKSPACE_CHANGED');const g=item.remote_group;if(i>=recoveryLimit||groupBlocked(g.changes,keys)){addGroupKeys(g.changes,keys);continue;}
   try{const result=await applyRemoteChanges(g.changes,{atomic:true,notify:false,deferredId:item.id,scopeCheck});collect(g,result);accepted.recovered++;}catch(e){if(!canDefer(e))throw e;addGroupKeys(g.changes,keys);}}
  for(const group of groups){if(getWorkspace()!==workspace)throw Error('SYNC_WORKSPACE_CHANGED');const events=group.changes;
   if(!Array.isArray(events)||!events.length||events.some(c=>(c.transaction_id??null)!==(group.transaction_id??null)))throw Error('V2_INVALID_PULL_GROUP');
   const cursor=String(events.at(-1).sequence);if(!/^\d+$/.test(cursor))throw Error('V2_INVALID_CURSOR');
   let reason=groupBlocked(events,keys)?'V2_PULL_DEPENDENCY_BLOCKED':null;
   if(!reason)try{const result=await applyRemoteChanges(events,{cursor,atomic:!!group.transaction_id,notify:false,scopeCheck});collect(group,result);}catch(e){if(!canDefer(e))throw e;reason=e.code||'V2_PULL_NUMBER_COLLISION';}
   if(reason){await deferPullGroup(group,reason,scopeCheck);addGroupKeys(events,keys);accepted.conflicts++;}
   nextCursor=cursor;
  }
  if(accepted.applied||accepted.checkpointWrites||accepted.conflicts||accepted.resolvedDeferred){scopeCheck();document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-v2-pull');document.dispatchEvent(new CustomEvent('myfnt:remote-applied',{detail:{applied:accepted.applied,cursor:nextCursor,checkpointWrites:accepted.checkpointWrites,pullScope:scopedPull&&!accepted.conflicts&&(pullDates.size||pullCustomers.size)?{owner:pullOwner,dates:[...pullDates],markers:pullMarkers,payments:pullPayments,customers:[...pullCustomers]}:null}}));}
  if(accepted.conflicts)document.dispatchEvent(new CustomEvent('myfnt:sync-conflict',{detail:{source:'v2-pull',count:accepted.conflicts}}));
  return {...accepted,cursor:nextCursor,changes};
 }
 // RC81: Retest deferred server events after independent operations change the
 // local numbering state. Replaying never advances the server cursor and never
 // overwrites another UUID; the same collision checks still apply.
 async function recoverDeferredPull({limit=12}={}){
  const db=await open(),company_id=await uuidFor('companies',owner().companyId);
  const rows=await once(db.transaction('sync_conflicts','readonly').objectStore('sync_conflicts').index('company_id').getAll(company_id));
  let recovered=0,waiting=0,obsolete=0;
  // Rotate pending records so one permanently conflicting number cannot starve
  // newly received, independently resolvable updates.
  const pending=rows.filter(x=>x.source==='pull_deferred_rc81'&&x.status==='open')
   .sort((a,b)=>String(a.last_checked_at||a.created_at||'').localeCompare(String(b.last_checked_at||b.created_at||'')));
  const pendingKeys=new Set((await queue()).filter(x=>SYNC_ACTIVE.has(x.status))
   .map(x=>`${x.entity_type}|${String(x.entity_id||'').toLowerCase()}`));
  for(const item of pending.slice(0,Math.max(1,Math.min(30,Number(limit)||12)))){
   // Update the scheduling watermark BEFORE checking dependencies or numbers,
   // so an old never-resolvable record cannot starve the other deferred rows.
   await new Promise((resolve,reject)=>{
    const tx=db.transaction('sync_conflicts','readwrite'),store=tx.objectStore('sync_conflicts'),req=store.get(item.id);
    req.onsuccess=()=>{if(req.result?.status==='open')store.put({...req.result,last_checked_at:now(),retry_checks:Number(req.result.retry_checks||0)+1,updated_at:now()});};
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};
   });
   const change=item.remote_change;
   if(!change){waiting++;continue;}
   const type=item.entity_type,id=String(item.entity_id||'').toLowerCase();
   // A newer committed version must never be replaced by an older deferred event.
   const current=await once(db.transaction(type,'readonly').objectStore(type).get(id));
   const pendingLocal=pendingKeys.has(`${type}|${id}`);
   if(current&&!pendingLocal&&(change.operation==='derived_financial'?/^\d+$/.test(String(current.remote_financial_sequence??'0'))&&/^\d+$/.test(String(change.sequence??''))&&BigInt(current.remote_financial_sequence??'0')>=BigInt(change.sequence)&&BigInt(change.sequence)>0n:Number(current.server_version||0)>=Number(item.remote_version||0))){
    await new Promise((resolve,reject)=>{
     const tx=db.transaction('sync_conflicts','readwrite'),store=tx.objectStore('sync_conflicts'),req=store.get(item.id);
     req.onsuccess=()=>{if(req.result?.status==='open')store.put({...req.result,status:'resolved_obsolete',resolved_at:now(),updated_at:now()});};
     tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};
    });obsolete++;continue;
   }
   if(item.blocking_entity_type&&item.blocking_entity_id){
    const check=await once(db.transaction(item.blocking_entity_type,'readonly').objectStore(item.blocking_entity_type).get(item.blocking_entity_id));
    if(!check){waiting++;continue;}
   }
   if(item.number&&['customers','bookings','payments'].includes(type)){
    const idx=type==='customers'?'company_customer_no_unique':type==='bookings'?'company_booking_no_unique':
     item.number_field==='movement_no'?'company_movement_no_unique':'company_receipt_no_unique';
    const existing=await once(db.transaction(type,'readonly').objectStore(type).index(idx).get([company_id,String(item.number)]));
    if(existing&&String(existing.id).toLowerCase()!==id){waiting++;continue;}
   }
   try{
    const result=await applyRemoteChanges([change],{cursor:null});
    if(result.conflicts){waiting++;continue;}
    if(result.applied||result.ignored){
     await new Promise((resolve,reject)=>{
      const tx=db.transaction('sync_conflicts','readwrite'),store=tx.objectStore('sync_conflicts'),req=store.get(item.id);
      req.onsuccess=()=>{if(req.result?.status==='open')store.put({...req.result,status:'resolved_remote',resolved_at:now(),updated_at:now()});};
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};
     });recovered++;
    }
   }catch(error){console.warn('[MYFNT deferred Pull recovery]',String(error?.code||error?.message||error).slice(0,160));waiting++;}
  }
  return {recovered,waiting,obsolete};
 }

 // Optional reconciliation evidence must never abort the essential ledger snapshot.
 function readFinancialEvidence(tx,workspace,company,out){
  out.available=true;
  const unavailable=(error)=>{out.available=false;out.ready=false;out.error=String(error?.name||'EVIDENCE_READ_FAILED');};
  const read=(start,consume)=>{try{const r=start();r.onsuccess=()=>{try{consume(r.result);}catch(error){unavailable(error);}};
   r.onerror=event=>{event.preventDefault();event.stopPropagation();unavailable(r.error);};}catch(error){unavailable(error);}};
  read(()=>tx.objectStore('local_meta').get(`ui:${workspace}:initial-company-bootstrap-v4-audit`),row=>{out.ready=out.available&&row?.value?.workingReady===true&&row?.value?.workspace===workspace;});
  read(()=>tx.objectStore('local_meta').get(`pull_cursor:${workspace}`),row=>{out.cursor=String(row?.value??'0');});
  // RC164: count deferred financial conflicts while walking the existing index.
  // Do not materialize every conflict body at once. Optional evidence still fails closed.
  read(()=>tx.objectStore('sync_conflicts').index('company_id').openCursor(company),cursor=>{
   if(!cursor)return;
   const c=cursor.value;
   if(c&&c.status==='open'){
    const changes=c.remote_group?.changes??[c.remote_change||c];
    if(!Array.isArray(changes))unavailable(Error('INVALID_DEFERRED_GROUP'));
    else if(changes.some(x=>!x||typeof x!=='object'))unavailable(Error('INVALID_DEFERRED_CHANGE'));
    else if(changes.some(x=>['bookings','payments','booking_audit','payment_audit'].includes(x.entity_type)))out.deferred++;
   }
   cursor.continue();
  });
 }
 function readFinancialQueue(tx,workspace,out){
  const idx=tx.objectStore('sync_queue').index('workspace_status');
  // RC165: stream full queue rows rather than materializing command payloads.
  // Sequential cursors preserve status ordering and retain only audit descriptors.
  const statuses=[...SYNC_ACTIVE];let position=0;
  function next(){if(position>=statuses.length)return;const r=idx.openCursor(IDBKeyRange.only([workspace,statuses[position++]]));r.onsuccess=()=>{const cursor=r.result;if(!cursor){next();return;}const q=cursor.value;if(['payments','payment_audit','bookings'].includes(q.entity_type))out.push({entity_type:q.entity_type,status:q.status,last_error_code:q.last_error_code||''});cursor.continue();};}
  next();
 }
 // RC177: V19 fences out previous writers. No new object stores or indexes.
 const READ_JOURNAL_ID='__myfnt_atomic_read_journal_v1__';
 const JOURNAL_TABLES=['companies','company_settings','booking_packages','calendar_blocks','alert_rules','bookings','customers','payments'];
 const JOURNAL_MAX_COMMITS=24,JOURNAL_MAX_KEYS=128,JOURNAL_ROW_LIMIT=2400;
 const journalConnections=new WeakSet();let journalCache=null;
 const journalToken=()=>crypto.randomUUID();
 const journalRoot=()=>({id:READ_JOURNAL_ID,workspace:'__internal__',value:{v:1,head:journalToken(),entries:[]}});
 function validJournal(row){
  const j=row?.value;if(row?.id!==READ_JOURNAL_ID||j?.v!==1||typeof j.head!=='string'||!j.head||!Array.isArray(j.entries)||j.entries.length>JOURNAL_MAX_COMMITS)return null;
  let prev=null;const seen=new Set();
  for(const e of j.entries){
   if(!e||typeof e.token!=='string'||!e.token||typeof e.prev!=='string'||!e.prev||e.token===e.prev||seen.has(e.token)||(prev!==null&&e.prev!==prev)||!e.changes||typeof e.changes!=='object'||Array.isArray(e.changes))return null;
   for(const [name,keys] of Object.entries(e.changes))if(!JOURNAL_TABLES.includes(name)||(keys!==null&&(!Array.isArray(keys)||keys.length>JOURNAL_MAX_KEYS||keys.some(k=>typeof k!=='string'||!k))))return null;
   seen.add(e.token);prev=e.token;
  }
  if(prev!==null&&prev!==j.head)return null;return j;
 }
 function journalChanges(j,base){
  if(!j||!base)return null;if(j.head===base)return {};
  const start=j.entries.findIndex(e=>e.prev===base);if(start<0)return null;
  const changes={};for(const e of j.entries.slice(start))for(const [name,keys] of Object.entries(e.changes)){
   if(changes[name]===null||keys===null){changes[name]=null;continue;}
   const merged=[...new Set([...(changes[name]||[]),...keys])];changes[name]=merged.length>JOURNAL_MAX_KEYS?null:merged;
  }return changes;
 }
 // Wrap this database connection only; every production caller receives it from open().
 // Requests remain native objects, so existing onsuccess/onerror and abort semantics stay intact.
 function attachReadJournal(db){
  if(journalConnections.has(db))return db;
  const nativeTransaction=db.transaction.bind(db);
  const replace=(object,name,fn)=>Object.defineProperty(object,name,{value:fn,configurable:true,writable:true});
  replace(db,'transaction',function(names,mode,...options){
   const list=typeof names==='string'?[names]:Array.from(names);
   if(mode!=='readwrite'||!list.some(n=>n==='local_meta'||JOURNAL_TABLES.includes(n)))return nativeTransaction(names,mode,...options);
   const tx=nativeTransaction([...new Set([...list,'local_meta'])],mode,...options),nativeStore=tx.objectStore.bind(tx);
   try{
    const meta=nativeStore('local_meta'),rawGet=meta.get.bind(meta),rawPut=meta.put.bind(meta),wrapped=new WeakSet(),wrappedIndexes=new WeakSet(),changes={};
    let scheduled=false,token=null;
    function fail(error){try{tx.abort();}catch{}throw error;}
    function flush(){
     if(scheduled)return;scheduled=true;
     const req=rawGet(READ_JOURNAL_ID);
     req.onerror=()=>{try{tx.abort();}catch{}};
     req.onsuccess=()=>{scheduled=false;try{
      const prior=validJournal(req.result)||journalRoot().value;token=token||journalToken();
      const entries=prior.entries.slice();const snapshot=Object.fromEntries(Object.entries(changes).map(([n,keys])=>[n,keys===null?null:[...keys]]));
      if(prior.head===token&&entries.length&&entries.at(-1).token===token)entries[entries.length-1]={...entries.at(-1),changes:snapshot};
      else entries.push({prev:prior.head,token,changes:snapshot});
      const saved=rawPut({id:READ_JOURNAL_ID,workspace:'__internal__',value:{v:1,head:token,entries:entries.slice(-JOURNAL_MAX_COMMITS)}});
      saved.onerror=()=>{try{tx.abort();}catch{}};
     }catch(error){try{tx.abort();}catch{}console.error('[MYFNT atomic read journal]',error);}};
    }
    function mark(name,key){
     if(changes[name]===null)return;
     if(typeof key!=='string'||!key)changes[name]=null;
     else{const set=changes[name]||new Set();set.add(key);changes[name]=set.size>JOURNAL_MAX_KEYS?null:set;}
     try{flush();}catch(e){fail(e);}
    }
    function all(){for(const name of JOURNAL_TABLES)changes[name]=null;try{flush();}catch(e){fail(e);}}
    function wrapCursor(object,name,dirty){
     if(typeof object[name]!=='function')return;const raw=object[name].bind(object);
     replace(object,name,(...args)=>{const request=raw(...args);dirty();return request;});
    }
    function wrapStore(store,name){
     if(wrapped.has(store))return store;wrapped.add(store);
     const tracked=JOURNAL_TABLES.includes(name);if(!tracked&&name!=='local_meta')return store;
     for(const op of ['put','add','delete','clear']){
      const raw=store[op].bind(store);replace(store,op,(...args)=>{
       const key=(op==='put'||op==='add')?args[0]?.id:args[0];
       if(name==='local_meta'&&key===READ_JOURNAL_ID)throw Error('RESERVED_LOCAL_READ_JOURNAL');
       const request=raw(...args);
       if(tracked)mark(name,op==='clear'?null:key);
       else if(op==='clear'||(op==='delete'&&typeof key!=='string'))all();
       return request;
      });
     }
     const dirty=()=>tracked?mark(name,null):all();
     wrapCursor(store,'openCursor',dirty);wrapCursor(store,'openKeyCursor',dirty);
     const rawIndex=store.index.bind(store);replace(store,'index',indexName=>{const index=rawIndex(indexName);if(!wrappedIndexes.has(index)){wrappedIndexes.add(index);wrapCursor(index,'openCursor',dirty);wrapCursor(index,'openKeyCursor',dirty);}return index;});
     return store;
    }
    // Prevent access to the added internal metadata store unless it was in the caller's original scope.
    replace(tx,'objectStore',name=>{if(!list.includes(name))throw new DOMException('Store outside caller transaction','NotFoundError');return wrapStore(nativeStore(name),name);});
    return tx;
   }catch(error){try{tx.abort();}catch{}throw error;}
  });
  journalConnections.add(db);return db;
 }
 const journalSort=(a,b)=>a<b?-1:a>b?1:0;
 function projectJournalTables(maps,fromIso,toIso){
  const rows=name=>[...maps[name].values()].sort((a,b)=>journalSort(a.id,b.id));
  const tables={};for(const name of JOURNAL_TABLES.slice(0,5))tables[name]=rows(name);
  const bookings=rows('bookings').filter(r=>typeof r.event_date==='string'&&r.event_date>=fromIso&&r.event_date<=toIso).sort((a,b)=>journalSort(a.event_date,b.event_date)||journalSort(a.id,b.id));
  const payments=rows('payments'),dated=payments.filter(p=>typeof p.posted_at==='string'&&p.posted_at>=fromIso&&p.posted_at<=`${toIso}\uffff`).sort((a,b)=>journalSort(a.posted_at,b.posted_at)||journalSort(a.id,b.id));
  const linked=new Map(),ids=new Set(bookings.map(r=>r.id));for(const p of payments)if(ids.has(p.booking_id)){if(!linked.has(p.booking_id))linked.set(p.booking_id,[]);linked.get(p.booking_id).push(p);}
  const customers=new Map(),ledger=new Map();const addCustomer=r=>{const id=String(r?.customer_id||''),c=maps.customers.get(id);if(c)customers.set(id,c);};
  const addPayment=p=>{if(!ledger.has(p.id)){ledger.set(p.id,p);addCustomer(p);}};
  for(const b of bookings)addCustomer(b);if(dated.length)addPayment(dated[0]);
  for(const b of bookings)for(const p of linked.get(b.id)||[])addPayment(p);for(const p of dated.slice(1))addPayment(p);
  tables.bookings=bookings;tables.customers=[...customers.values()];tables.payments=[...ledger.values()];return tables;
 }
 async function journalHydrationSnapshot(db,company_id,workspace,identity,fromIso,toIso,currentYear,fence){
  if(!journalConnections.has(db)||typeof structuredClone!=='function')return null;
  const started=performance.now(),base=journalCache?.db===db&&journalCache.identity===identity&&journalCache.company_id===company_id?journalCache:null;
  let maps={},head=null,usable=true,mode='journal-baseline',requests=0,bodies=0,changedKeys=0,reloaded=0,paymentBodies=0,customerBodies=0,paymentRequests=0,customerRequests=0;
  const ui_meta=[],financialQueue=[],financialEvidence={ready:false,cursor:'0',deferred:0};
  await new Promise((resolve,reject)=>{
   const tx=db.transaction([...JOURNAL_TABLES,'local_meta','sync_queue','sync_conflicts'],'readonly');let failure=null;
   const abort=e=>{failure=e;try{tx.abort();}catch{}};
   const read=(req,fn)=>{requests++;req.onsuccess=()=>{try{fn(req.result);}catch(e){abort(e);}};};
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('JOURNAL_SNAPSHOT_READ_FAILED'));tx.onerror=()=>{};
   try{
    readFinancialQueue(tx,workspace,financialQueue);readFinancialEvidence(tx,workspace,company_id,financialEvidence);
    const meta=tx.objectStore('local_meta'),prefix=`ui:${workspace}:`,end=prefix.slice(0,-1)+';';
    read(meta.getAll(IDBKeyRange.bound(prefix,end,false,true)),rows=>{for(const row of rows||[])if(row?.workspace===workspace&&String(row.id||'').startsWith(prefix))ui_meta.push({...row,key:String(row.id).slice(prefix.length)});});
    read(meta.get(READ_JOURNAL_ID),row=>{
     const journal=validJournal(row);if(!journal){usable=false;return;}head=journal.head;
     const delta=base?journalChanges(journal,base.head):null;mode=delta===null?'journal-baseline':'journal-delta';
     const load=()=>{
     for(const name of JOURNAL_TABLES){
      const store=tx.objectStore(name),countBody=n=>{bodies+=n;if(name==='payments')paymentBodies+=n;if(name==='customers')customerBodies+=n;};
      const readRow=(req,fn)=>{if(name==='payments')paymentRequests++;if(name==='customers')customerRequests++;read(req,fn);};
      const owns=r=>name==='companies'?r?.id===company_id:r?.company_id===company_id;
      const add=(m,r)=>{if(!r||typeof r.id!=='string'||!r.id||!owns(r)){usable=false;return;}m.set(r.id,r);};
      if(delta!==null&&!Object.hasOwn(delta,name)){maps[name]=base.maps[name];continue;}
      if(delta===null||delta[name]===null){
       reloaded++;maps[name]=new Map();readRow(name==='companies'?store.get(company_id):store.index('company_id').getAll(company_id,JOURNAL_ROW_LIMIT+1),result=>{
        const rows=name==='companies'?(result?[result]:[]):(result||[]);countBody(rows.length);if(rows.length>JOURNAL_ROW_LIMIT){usable=false;return;}for(const r of rows)add(maps[name],r);
       });continue;
      }
      const keys=delta[name];changedKeys+=keys.length;const m=maps[name]=new Map(base.maps[name]);
      for(const key of keys)readRow(store.get(key),r=>{m.delete(key);if(r){countBody(1);if(owns(r))add(m,r);}});
     }
     };
     if(delta===null){let remaining=JOURNAL_TABLES.length-1,total=0;for(const name of JOURNAL_TABLES.slice(1))read(tx.objectStore(name).index('company_id').count(company_id),n=>{total+=n;if(--remaining===0){if(total+1>JOURNAL_ROW_LIMIT)usable=false;else load();}});}else load();
    });
   }catch(e){abort(e);}
  });
  fence();if(!usable||JOURNAL_TABLES.some(n=>!(maps[n] instanceof Map))||JOURNAL_TABLES.reduce((n,k)=>n+maps[k].size,0)>JOURNAL_ROW_LIMIT){journalCache=null;return null;}
  const tables=projectJournalTables(maps,fromIso,toIso),counts=Object.fromEntries(['bookings','customers','payments'].map(n=>[n,maps[n].size]));
  // Return an independent structured clone; callers cannot mutate the journal baseline.
  const completeTables=Object.fromEntries(JOURNAL_TABLES.map(n=>[n,[...maps[n].values()].sort((a,b)=>journalSort(a.id,b.id))]));
  const result=structuredClone({company_id,workspace,tables,completeTables,ui_meta,financialQueue,financialEvidence,lazy:{enabled:true,policy:'current-and-next-calendar-year',counts,working:{bookings:tables.bookings.length,customers:tables.customers.length,payments:tables.payments.length},range:{from:fromIso,to:toIso,years:[currentYear,currentYear+1]}}});
  journalCache={db,identity,company_id,head,maps};
  try{window.MyfntPerf?.recordHydrationRead?.({durationMs:Math.round((performance.now()-started)*10)/10,dataRequests:requests,paymentStrategy:mode,customerStrategy:mode,paymentRequests,paymentBodies,paymentKeys:0,customerRequests,customerBodies,bookings:tables.bookings.length,customers:tables.customers.length,payments:tables.payments.length,journalReadMode:mode,journalBodyReads:bodies,journalChangedKeys:changedKeys,journalStoresReloaded:reloaded},identity);}catch{}
  return result;
 }

 async function hydrationSnapshot({forceFull=false}={}){
  // RC153-C: one consistent readonly snapshot including relations, settings,
  // ledger, counts and UI metadata. Never mix commits or workspace identities.
  const start=owner(),identity=JSON.stringify([start.companyId,start.userId,start.sessionId||'']),workspace=getWorkspace();
  const fence=()=>{const s=owner();if(JSON.stringify([s.companyId,s.userId,s.sessionId||''])!==identity)throw Error('WORKSPACE_CHANGED_DURING_HYDRATION');};
  const clock=()=>typeof performance!=='undefined'?performance.now():Date.now(),started=clock();
  let dataRequests=0,paymentRequests=0,paymentBodies=0,paymentKeys=0,customerRequests=0,customerBodies=0,paymentStrategy='full-export',customerStrategy='full-export';
  const db=await open();fence();const company_id=await uuidFor('companies',start.companyId);fence();
  const baseNames=['companies','company_settings','booking_packages','calendar_blocks','alert_rules'],countNames=['bookings','customers','payments'];
  let currentYear;try{currentYear=Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Aden',year:'numeric'}).format(new Date()));}catch{currentYear=new Date().getFullYear();}
  if(!Number.isInteger(currentYear)||currentYear<2000)currentYear=new Date().getFullYear();
  const fromIso=`${currentYear}-01-01`,toIso=`${currentYear+1}-12-31`;
  let journalFallbackReason='';
  if(!forceFull&&journalConnections.has(db)){
   let disabled=false;try{disabled=localStorage.getItem('myfnt:read-journal:safe-mode')==='1';}catch{}
   if(disabled){journalCache=null;journalFallbackReason='manual-safe-mode';}
   else try{
    const differential=await journalHydrationSnapshot(db,company_id,workspace,identity,fromIso,toIso,currentYear,fence);
    if(differential)return differential;
    journalFallbackReason='missing-invalid-or-oversized-journal';
   }catch(error){fence();journalCache=null;journalFallbackReason='journal-read-failed';}
  }
  const tables={},counts={},ui_meta=[],financialQueue=[],financialEvidence={ready:false,cursor:'0',deferred:0},paymentMap=new Map(),customerIds=new Set();
  await new Promise((resolve,reject)=>{
   const tx=db.transaction([...baseNames,...countNames,'local_meta','sync_queue','sync_conflicts'],'readonly');let failure=null;
   const abort=e=>{failure=e;try{tx.abort();}catch{}};
   const read=(req,consume)=>{dataRequests++;req.onsuccess=()=>{try{consume(req.result);}catch(e){abort(e);}};};
   tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('تعذر قراءة بيانات التحديث المحلي'));tx.onerror=()=>{};
   try{
    readFinancialQueue(tx,workspace,financialQueue);readFinancialEvidence(tx,workspace,company_id,financialEvidence);
    // RC164: full snapshots already read all company rows; their lengths are exact counts.
    if(!forceFull)for(const name of countNames)read(tx.objectStore(name).index('company_id').count(company_id),n=>{counts[name]=n;});
    for(const name of forceFull?[...baseNames,...countNames]:baseNames){const store=tx.objectStore(name);read(name==='companies'?store.get(company_id):store.index('company_id').getAll(company_id),rows=>{tables[name]=name==='companies'?(rows?[rows]:[]):(rows||[]);if(forceFull&&countNames.includes(name))counts[name]=tables[name].length;});}
    // local_meta has primary key id. ':' -> ';' gives the exact exclusive prefix end,
    // including IDs containing high Unicode code units. Preserve the workspace check.
    const prefix=`ui:${workspace}:`,end=prefix.slice(0,-1)+';';
    read(tx.objectStore('local_meta').getAll(IDBKeyRange.bound(prefix,end,false,true)),rows=>{for(const row of rows||[])if(row?.workspace===workspace&&String(row.id||'').startsWith(prefix))ui_meta.push({...row,key:String(row.id).slice(prefix.length)});});
    if(!forceFull){
     tables.bookings=[];tables.customers=[];
     const ps=tx.objectStore('payments'),cs=tx.objectStore('customers');
     const bodyCount=value=>Array.isArray(value)?value.length:(value?1:0);
     const readPayment=(req,consume,keys=false)=>{paymentRequests++;read(req,value=>{if(keys)paymentKeys+=bodyCount(value);else paymentBodies+=bodyCount(value);consume(value);});};
     const readCustomer=(req,consume)=>{customerRequests++;read(req,value=>{customerBodies+=bodyCount(value);consume(value);});};
     // Collect exact relationship IDs; read once after the ledger union is known.
     // If most customer records are needed, one bounded company read is cheaper
     // than hundreds of individual IDB request dispatches. Preserve first-use order.
     let deferCustomers=false;
     customerStrategy='indexed-relationships';
     const getCustomer=id=>readCustomer(cs.get(id),customer=>{if(customer&&customer.company_id===company_id)tables.customers.push(customer);});
     const addCustomer=row=>{const id=String(row?.customer_id||'');if(!id||customerIds.has(id))return;customerIds.add(id);if(!deferCustomers)getCustomer(id);};
     const addPayment=p=>{if(!paymentMap.has(String(p.id))){paymentMap.set(String(p.id),p);addCustomer(p);}};
     function finishCustomers(){
      if(!deferCustomers)return;
      const n=customerIds.size;
      if(n>=64&&Number.isSafeInteger(counts.customers)&&counts.customers<=Math.min(10000,n*2)){
       customerStrategy='bounded-company-bulk';
       readCustomer(cs.index('company_id').getAll(company_id),rows=>{
        const byId=new Map((rows||[]).filter(c=>c.company_id===company_id).map(c=>[c.id,c]));
        for(const id of customerIds){const c=byId.get(id);if(c)tables.customers.push(c);}
       });
      }else{
       customerStrategy='indexed-relationships';
       for(const id of customerIds)getCustomer(id);
      }
     }
     // RC166: every working booking's complete ledger is still read in the same
     // transaction. The overlapping posted-date query first reads primary keys;
     // only rows absent from those ledgers need an additional body read.
     // No cached balance, checkpoint or cross-transaction state is trusted.
     const postedRange=IDBKeyRange.bound([company_id,fromIso],[company_id,`${toIso}\uffff`]);
     const posted=ps.index('company_posted');
     read(tx.objectStore('bookings').index('company_date').getAll(IDBKeyRange.bound([company_id,fromIso],[company_id,toIso])),rows=>{
      tables.bookings=rows||[];
      deferCustomers=tables.bookings.length>=64&&Number.isSafeInteger(counts.customers)&&counts.customers<=Math.min(10000,tables.bookings.length*2);
      for(const row of tables.bookings)addCustomer(row);
      // With no working bookings, there is no overlap to remove.
      if(!tables.bookings.length){paymentStrategy='date-only';readPayment(posted.getAll(postedRange),dated=>{for(const p of dated||[])addPayment(p);finishCustomers();});return;}
      const ledgers=new Array(tables.bookings.length),byId=new Map();let pending=tables.bookings.length,datedKeys=null,datedRows=null;
      function finish(dated){
       // Preserve the previous traversal order: first dated row, linked ledgers,
       // remaining dated rows. Linked payments without a posted date are kept.
       if(dated.length)addPayment(dated[0]);
       for(const ledger of ledgers)for(const p of ledger)addPayment(p);
       for(let i=1;i<dated.length;i++)addPayment(dated[i]);
       finishCustomers();
      }
      function join(){
       if(pending!==0||(datedKeys===null&&datedRows===null))return;
       if(datedRows!==null){finish(datedRows);return;}
       const missing=[];
       for(let i=0;i<datedKeys.length;i++)if(!byId.has(datedKeys[i])){missing.push(i);if(missing.length>128)break;}
       // Many independent movements? A bulk read is preferable to hundreds of
       // individual IDB requests. This bounded fallback sacrifices deduplication
       // for the original safe bulk-read behavior, not financial completeness.
       if(missing.length>128){readPayment(posted.getAll(postedRange),dated=>finish(dated||[]));return;}
       const dated=datedKeys.map(key=>byId.get(key));
       if(!missing.length){finish(dated);return;}
       let left=missing.length;
       for(const i of missing)readPayment(ps.get(datedKeys[i]),p=>{
        if(!p||p.company_id!==company_id||p.id!==datedKeys[i])throw Error('HYDRATION_LEDGER_RELATION_MISMATCH');
        dated[i]=p;if(--left===0)finish(dated);
       });
      }
      // RC171: for a bounded workspace with at least 90% of its bookings in the
      // working range, replace N booking-ledger requests with one tenant-index
      // body read plus one date-index key read. The date index preserves exact
      // IndexedDB ordering, including timestamp ties; the company index returns
      // primary-key order, identical to each equality company_booking lookup.
      // Historical-heavy, sparse, oversized, and older-browser workspaces keep
      // the existing selective path. Financial evidence is unchanged.
      const bookingCount=tables.bookings.length;
      if(bookingCount>=64&&Number.isSafeInteger(counts.bookings)&&counts.bookings>=bookingCount&&bookingCount>=counts.bookings*0.9&&Number.isSafeInteger(counts.payments)&&counts.payments<=Math.min(20000,Math.max(512,bookingCount*24))&&typeof posted.getAllKeys==='function'){
       paymentStrategy='bounded-company-bulk';
       const positions=new Map(tables.bookings.map((row,i)=>[String(row.id),i]));
       for(let i=0;i<bookingCount;i++)ledgers[i]=[];
       let keys=null,bodies=null;
       function finishBulk(){
        if(keys===null||bodies===null)return;
        for(const p of bodies){
         if(p.company_id!==company_id)throw Error('HYDRATION_LEDGER_RELATION_MISMATCH');
         byId.set(p.id,p);const i=positions.get(p.booking_id);if(i!==undefined)ledgers[i].push(p);
        }
        const dated=keys.map(key=>{const p=byId.get(key);if(!p)throw Error('HYDRATION_LEDGER_RELATION_MISMATCH');return p;});
        finish(dated);
       }
       readPayment(posted.getAllKeys(postedRange),result=>{keys=result||[];finishBulk();},true);
       readPayment(ps.index('company_id').getAll(company_id),result=>{bodies=result||[];finishBulk();});
       return;
      }
      paymentStrategy='indexed-relationships';
      if(typeof posted.getAllKeys==='function')readPayment(posted.getAllKeys(postedRange),keys=>{datedKeys=keys||[];join();},true);
      else readPayment(posted.getAll(postedRange),rows=>{datedRows=rows||[];join();});
      const linked=ps.index('company_booking');
      tables.bookings.forEach((row,i)=>readPayment(linked.getAll(IDBKeyRange.only([company_id,String(row.id)])),ledger=>{
       ledgers[i]=ledger||[];for(const p of ledgers[i])byId.set(p.id,p);pending--;join();
      }));
     });
    }
   }catch(error){abort(error);}
  });
  fence();
  try{window.MyfntPerf?.recordHydrationRead?.({durationMs:Math.round((clock()-started)*10)/10,dataRequests,paymentStrategy,customerStrategy,...(journalFallbackReason?{journalFallbackReason}:{}),paymentRequests:forceFull?null:paymentRequests,paymentBodies:forceFull?null:paymentBodies,paymentKeys:forceFull?null:paymentKeys,customerRequests:forceFull?null:customerRequests,customerBodies:forceFull?null:customerBodies,bookings:tables.bookings?.length||0,customers:tables.customers?.length||0,payments:forceFull?(tables.payments?.length||0):paymentMap.size},identity);}catch{}
  if(forceFull)return {company_id,workspace,tables,ui_meta,financialQueue,financialEvidence,lazy:{enabled:false,forcedFull:true,counts}};
  tables.payments=[...paymentMap.values()];
  return {company_id,workspace,tables,ui_meta,financialQueue,financialEvidence,lazy:{enabled:true,policy:'current-and-next-calendar-year',counts,working:{bookings:tables.bookings.length,customers:tables.customers.length,payments:tables.payments.length},range:{from:fromIso,to:toIso,years:[currentYear,currentYear+1]}}};
 }
 async function setUiMeta(key,value){
  const workspace=getWorkspace(),db=await open(),id=`ui:${workspace}:${String(key||'')}`;if(getWorkspace()!==workspace)throw Error('UI_META_WORKSPACE_CHANGED');
  await new Promise((resolve,reject)=>{const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),req=store.get(id);req.onsuccess=()=>{if(getWorkspace()!==workspace){tx.abort();return;}const next=clone(value),prev=req.result;if(prev&&JSON.stringify(prev.value)===JSON.stringify(next))return;store.put({id,workspace,value:next,updated_at:now()});};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر حفظ بيانات الواجهة المحلية'));tx.onerror=()=>{};});
  return true;
 }
 async function getUiMeta(key){
  const workspace=getWorkspace(),db=await open(),id=`ui:${workspace}:${String(key||'')}`;
  const row=await once(db.transaction('local_meta','readonly').objectStore('local_meta').get(id));return row?.value??null;
 }
 // RC234: a terminal unified marker belongs to the atomic domain commit, not a UI runner.
 // A stale tab, pause/reset, or post-commit UI failure must never replace it with progress.
 const isUnifiedTerminal=(v,w)=>v?.workspace===w&&v.unifiedRecovery===1&&v.configReady===true&&v.workingReady===true&&v.complete===true&&v.bootstrapId==='unified-'+w.split(':')[0]&&typeof v.manifestRevision==='string'&&/^[1-9][0-9]{0,18}$/.test(v.manifestRevision);
 async function writeBootstrapProgress(value,expected){
  const w=expected?.companyId+':'+expected?.userId,id='ui:'+w+':initial-company-bootstrap-v4-audit';
  const same=()=>{const a=scope();return !!expected?.companyId&&!!expected?.userId&&a?.companyId===expected.companyId&&a?.userId===expected.userId&&a?.sessionId===expected.sessionId;};
  if(!same()||value?.workspace!==w)throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  const db=await open();if(!same())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  return new Promise((resolve,reject)=>{const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),r=store.get(id);let result,err;
   r.onsuccess=()=>{try{if(!same())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});const old=r.result?.value;
    if(isUnifiedTerminal(old,w)){result={protected:true,state:old};return;}
    // Terminal unified state can only be created by ingestUnifiedRecovery, in its full transaction.
    if(isUnifiedTerminal(value,w))throw Object.assign(Error('UNIFIED_RECOVERY_COMMIT_REQUIRED'),{code:'UNIFIED_RECOVERY_COMMIT_REQUIRED'});
    const next=clone(value);result={protected:false,state:next};if(JSON.stringify(old)!==JSON.stringify(next))store.put({id,workspace:w,value:next,updated_at:now()});
   }catch(e){err=e;tx.abort();}};
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(err||tx.error||Error('BOOTSTRAP_PROGRESS_WRITE_FAILED'));tx.onerror=()=>{};
  });
 }
 // Re-read the atomic marker and both cursor anchors together. Never fabricate a
 // completion marker from row counts or a cursor alone. Advanced cursors are valid.
 async function readUnifiedRecoveryCheckpoint(expected){
  const w=expected?.companyId+':'+expected?.userId,c=expected?.companyId;
  const same=()=>{const a=scope();return !!c&&!!expected?.userId&&a?.companyId===c&&a?.userId===expected.userId&&a?.sessionId===expected.sessionId;};
  if(!same())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  const db=await open();if(!same())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  const tx=db.transaction('local_meta','readonly'),store=tx.objectStore('local_meta');
  const [m,core,cat,anchor,epoch]=await Promise.all(['ui:'+w+':initial-company-bootstrap-v4-audit','pull_cursor:'+w,'catalog_pull_cursor:v1:'+w,'catalog_pull_bootstrap:v1:'+w,'catalog_epoch:v1:'+c].map(k=>once(store.get(k)).then(r=>r?.value)));
  if(!same())throw Object.assign(Error('BOOTSTRAP_SCOPE_CHANGED'),{code:'BOOTSTRAP_SCOPE_CHANGED'});
  if(!isUnifiedTerminal(m,w))return null;
  const seq=x=>typeof x==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n;
  if(!seq(core)||!seq(m.manifestRevision)||BigInt(core)<BigInt(m.manifestRevision)||!seq(cat)||!seq(anchor?.cursor)||BigInt(cat)<BigInt(anchor.cursor)||anchor.company_id!==c||anchor.workspace!==w||!(/^[a-f0-9]{64}$/.test(epoch||''))||anchor.epoch!==epoch)return null;
  return m;
 }
 // RC118: receipt union is atomic across tabs. Never overwrite a concurrent read/dismissal.
 async function mergeNotificationReceipts(value,expectedWorkspace){
  const workspace=getWorkspace();if(workspace!==expectedWorkspace)throw Error('NOTIFICATION_WORKSPACE_CHANGED');
  const db=await open(),id=`ui:${workspace}:notification-read-receipts-v1`;
  if(getWorkspace()!==workspace)throw Error('NOTIFICATION_WORKSPACE_CHANGED');
  return new Promise((resolve,reject)=>{
   const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),req=store.get(id);let next;
   req.onsuccess=()=>{const prev=req.result?.value||{},valid=x=>typeof x==='string'&&x.length>0&&x.length<=256,arr=x=>Array.isArray(x)?x:[];
    const ids=[...new Set([...arr(prev.ids),...arr(value.ids)].filter(valid))],dismissedIds=[...new Set([...arr(prev.dismissedIds),...arr(value.dismissedIds)].filter(valid))];
    const readAt=Object.fromEntries(ids.map(k=>{const times=[prev.readAt?.[k],value.readAt?.[k]].map(Number).filter(t=>Number.isFinite(t)&&t>0);return [k,times.length?Math.min(...times):Date.now()];}));
    next={schema:2,ids,readAt,dismissedIds};store.put({id,workspace,value:next,updated_at:now()});
   };tx.oncomplete=()=>resolve(next);tx.onabort=()=>reject(tx.error||Error('NOTIFICATION_RECEIPT_WRITE_FAILED'));tx.onerror=()=>{};
  });
 }
 async function applyWorkspaceCurrency(code){
  code=cc(code);const db=await open(),company_id=await uuidFor('companies',owner().companyId);
  const current=await once(db.transaction('company_settings','readonly').objectStore('company_settings').get(company_id));
  if(current?.currency&&current.currency!==code){
    const paymentCount=await once(db.transaction('payments','readonly').objectStore('payments').index('company_id').count(company_id));
    if(paymentCount>0)throw Error('لا يمكن تغيير عملة الشركة بعد تسجيل حركات مالية؛ لا يجوز تبديل تسميات العملة على المبالغ السابقة.');
  }
  const stores=['company_settings','booking_packages','bookings','payments'];
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(stores,'readwrite');
   const settings=tx.objectStore('company_settings'),sr=settings.get(company_id);
   sr.onsuccess=()=>{const row=sr.result||{id:company_id,company_id};if(row.currency===code&&sr.result)return;row.currency=code;row.updated_at=now();settings.put(withFingerprint(row));};
   for(const name of stores.slice(1)){
    const store=tx.objectStore(name),req=store.index('company_id').getAll(company_id);
    req.onsuccess=()=>{for(const row of req.result||[]){if(row.currency===code)continue;row.currency=code;row.updated_at=now();store.put(withFingerprint(row));}};
   }
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر توحيد العملة في قاعدة البيانات المحلية'));tx.onerror=()=>{};
  }));
  return code;
 }
 async function pullCursor(){const db=await open(),row=await once(db.transaction('local_meta','readonly').objectStore('local_meta').get(`pull_cursor:${getWorkspace()}`));return row?.value||null;}
 // RC234B: a review is diagnostic, not an authorization to overwrite data.
 const recoveryScopeMatches=s=>{const a=scope();return Boolean(a&&s&&a.companyId===s.companyId&&a.userId===s.userId&&String(a.sessionId||'')===String(s.sessionId||''));};
 const reviewProtectedTypes=new Set(['bookings','payments','booking_audit','payment_audit','company_cashboxes','cashbox_controls',...CATALOG_STORES]);
 async function reviewLocalRecovery(){
  const s={...owner()},company=await uuidFor('companies',s.companyId),workspace=s.companyId+':'+s.userId,db=await open();
  if(!recoveryScopeMatches(s))throw Error('RECOVERY_SCOPE_CHANGED');
  const tx=db.transaction(['bookings','payments','booking_audit','payment_audit','sync_queue','sync_conflicts','entity_tombstones','local_meta'],'readonly');
  const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('RECOVERY_REVIEW_ABORTED'));tx.onerror=()=>{};});
  try{
   const index=(t,key)=>tx.objectStore(t).index(key),counts=['bookings','payments','booking_audit','payment_audit'];
   const [n,q,c,t,marker,bookings,payments]=await Promise.all([Promise.all(counts.map(name=>once(index(name,'company_id').count(company)))),once(index('sync_queue','workspace').getAll(workspace)),once(index('sync_conflicts','company_id').getAll(company)),once(index('entity_tombstones','company_id').count(company)),once(tx.objectStore('local_meta').get('ui:'+workspace+':initial-company-bootstrap-v4-audit')),once(index('bookings','company_id').getAll(company,10001)),once(index('payments','company_id').getAll(company,10001))]);
   await done;if(!recoveryScopeMatches(s))throw Error('RECOVERY_SCOPE_CHANGED');
   const active=q.filter(r=>!['synced','superseded','cancelled'].includes(r.status));
   const open=c.filter(r=>r.status==='open');
   const byType={};for(const r of open){const k=String(r.entity_type||'unknown');if(!Object.hasOwn(byType,k))Object.defineProperty(byType,k,{value:0,writable:true,enumerable:true});byType[k]++;}
   const financial={mode:'advisory-local-only',checked:false,bookingPaidMismatch:0,missingBookingParent:0,currencyMismatch:0,invalidDelta:0};
   const policy=window.MyfntSecurityDepositPolicy;
   if(n[0]<=10000&&n[1]<=10000&&policy?.bookingDeltaMinor){
    financial.checked=true;const ledger=new Map(bookings.map(b=>[b.id,{row:b,sum:0}]));
    for(const pay of payments){if(!pay.booking_id||['voided','reversed'].includes(pay.status))continue;const parent=ledger.get(pay.booking_id);if(!parent){financial.missingBookingParent++;continue;}if(parent.row.currency!==pay.currency){financial.currencyMismatch++;continue;}try{const d=policy.bookingDeltaMinor(pay);if(!Number.isSafeInteger(d)||!Number.isSafeInteger(parent.sum+d))throw Error();parent.sum+=d;}catch{financial.invalidDelta++;}}
    for(const {row,sum} of ledger.values())if(!Number.isSafeInteger(row.paid_minor)||row.paid_minor!==sum)financial.bookingPaidMismatch++;
   }
   return {version:1,mode:'read-only',scope:'current-workspace',financial,rows:Object.fromEntries(counts.map((k,i)=>[k,n[i]])),pendingCommands:active.length,financialCommands:active.filter(r=>r.transaction_id||reviewProtectedTypes.has(r.entity_type)).length,openConflicts:open.length,financialConflicts:open.filter(r=>reviewProtectedTypes.has(r.entity_type)||String(r.source||'').startsWith('catalog_')).length,conflictsByType:byType,tombstones:t,bootstrapPhase:marker?.value?.phase||null,requiresReview:!!(!financial.checked||active.length||open.length||t||financial.bookingPaidMismatch||financial.missingBookingParent||financial.currencyMismatch||financial.invalidDelta||marker?.value?.phase==='reconciliation-required')};
  }catch(e){try{tx.abort()}catch{}await done.catch(()=>{});throw e;}
 }
 async function resolveConflict(conflictId,strategy){
  if(!['keep_local','accept_remote'].includes(strategy))throw Error('طريقة حل التعارض غير معروفة');
  // قرار مالي لا يُحسم من نافذة اختيار النسخ؛ يحتاج معاملة موثقة في Laravel.
  if(strategy==='keep_local'&&!syncQueueEnabled())throw Error('لا يمكن إعادة إرسال النسخة المحلية قبل ربط Laravel/API حقيقي. لم يتم إنشاء Sync Queue جديدة.');
  const captured={...owner()},company=await uuidFor('companies',captured.companyId),db=await open(),workspace=captured.companyId+':'+captured.userId;
  if(!recoveryScopeMatches(captured))throw Error('RECOVERY_SCOPE_CHANGED');
  const candidate=await once(db.transaction('sync_conflicts','readonly').objectStore('sync_conflicts').get(conflictId));
  if(!recoveryScopeMatches(captured)||!candidate||candidate.company_id!==company||(candidate.workspace&&candidate.workspace!==workspace))throw Error('RECOVERY_SCOPE_MISMATCH');
  if(candidate && (reviewProtectedTypes.has(candidate.entity_type)||CATALOG_STORES.includes(candidate.entity_type)||String(candidate.source||'').startsWith('catalog_')||MANUAL_RETRY_FORBIDDEN.has(String(candidate.entity_type||''))))
   throw Error('التعارض المالي لا يُحل باختيار نسخة؛ افتح مركز المعالجة لفحص إقرار الخادم أو تسوية السند.');
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['sync_conflicts','sync_queue','entity_tombstones',...TABLES.filter(t=>t!=='sync_conflicts')],'readwrite'),cs=tx.objectStore('sync_conflicts'),cr=cs.get(conflictId);let result=null;
   cr.onsuccess=()=>{const c=cr.result;if(!c||c.status!=='open'||!recoveryScopeMatches(captured)||c.company_id!==company||(c.workspace&&c.workspace!==workspace)){tx.abort();return;}if(['pull_deferred_rc81','v2_group_deferred'].includes(c.source)){tx.abort();return;}const type=c.entity_type;if(reviewProtectedTypes.has(type)||CATALOG_STORES.includes(type)||String(c.source||'').startsWith('catalog_')||MANUAL_RETRY_FORBIDDEN.has(type)){tx.abort();return;}if(!tx.objectStoreNames.contains(type)){tx.abort();return;}const store=tx.objectStore(type),q=tx.objectStore('sync_queue'),key=[c.company_id,type,c.entity_id].join('|');
    if((c.remote_payload?.company_id&&c.remote_payload.company_id!==company)||(c.remote_payload?.table&&c.remote_payload.table!==type)){tx.abort();return;}
    const checkCommands=q.index('entity_key').getAll(key);checkCommands.onsuccess=()=>{if(!recoveryScopeMatches(captured)||(checkCommands.result||[]).some(x=>SYNC_ACTIVE.has(x.status)&&(x.id!==c.local_command_id||x.transaction_id||x.workspace!==workspace))){tx.abort();return;}
    const checkRow=store.get(c.entity_id);checkRow.onsuccess=()=>{const latest=checkRow.result;if(!recoveryScopeMatches(captured)||(latest&&latest.company_id!==company)||Boolean(latest)!==Boolean(c.local_snapshot)||(latest&&reconcileSignature(type,latest)!==reconcileSignature(type,c.local_snapshot))||(latest&&(Number(latest.server_version||0)!==Number(c.local_snapshot.server_version||0)||Number(latest.local_version||0)!==Number(c.local_snapshot.local_version||0)))){tx.abort();return;}
    const close=status=>{c.status=status;c.resolved_at=now();c.updated_at=c.resolved_at;cs.put(c);};
    if(strategy==='accept_remote'){
     const cmdReq=c.local_command_id?q.get(c.local_command_id):null;if(cmdReq)cmdReq.onsuccess=()=>{if(cmdReq.result){if(!recoveryScopeMatches(captured)||cmdReq.result.company_id!==company||cmdReq.result.workspace!==workspace||cmdReq.result.entity_key!==key||cmdReq.result.transaction_id){tx.abort();return;}cmdReq.result.status='superseded';cmdReq.result.updated_at=now();q.put(cmdReq.result);}};
     if(c.remote_deleted){
      if(type==='bookings'){
       const retained=c.local_snapshot?withFingerprint({...c.local_snapshot,status:'archived',remote_deleted:true,remote_deleted_at:now(),local_updated_at:now()}):null;
       if(retained)store.put(retained);
      }else store.delete(c.entity_id);
      tx.objectStore('entity_tombstones').put({id:key,workspace,company_id:c.company_id,entity_key:key,entity_type:type,entity_id:c.entity_id,legacy_id:c.local_snapshot?.legacy_id||null,
       operation:type==='bookings'?'archive':(c.operation==='archive'?'archive':'delete'),reason:'conflict_accept_remote',deleted_at:now(),base_version:Number(c.remote_version||0),snapshot:c.local_snapshot?clone(c.local_snapshot):null,remote_required:false,synced_at:now()});}
     else if(c.remote_payload){store.put(remoteRow(type,c.entity_id,c.company_id,c.remote_payload,c.remote_version));const tr=tx.objectStore('entity_tombstones').get(key);tr.onsuccess=()=>{if(tr.result)tx.objectStore('entity_tombstones').delete(key);};}
     close('resolved_remote');result={strategy,status:'resolved_remote'};return;
    }
    const er=store.get(c.entity_id);er.onsuccess=()=>{const localRow=er.result||c.local_snapshot;if(!recoveryScopeMatches(captured)||!localRow||localRow.company_id!==company||localRow.id!==c.entity_id){tx.abort();return;}const payload=Object.keys(c.latest_local_payload||{}).length?c.latest_local_payload:apiPayload(localRow),op=c.latest_local_operation||c.operation||'upsert';
     if(c.local_command_id){const old=q.get(c.local_command_id);old.onsuccess=()=>{if(old.result){if(!recoveryScopeMatches(captured)||old.result.company_id!==company||old.result.workspace!==workspace||old.result.entity_key!==key||old.result.transaction_id){tx.abort();return;}old.result.status='superseded';old.result.updated_at=now();q.put(old.result);}};}
     const id=crypto.randomUUID();q.put({id,op_id:id,workspace,company_id:c.company_id,entity_key:key,entity_type:type,entity_id:c.entity_id,operation:op,payload:clone(payload),
      base_version:Number(c.remote_version||0),created_at:now(),updated_at:now(),status:'pending',attempts:0,next_attempt_at:null,last_error:null,retryable:true});
     if(c.remote_version!=null){localRow.server_version=Number(c.remote_version)||0;store.put(withFingerprint(localRow));}close('resolved_local');result={strategy,status:'resolved_local',command_id:id};
    };
    };
    };
   };
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('تعذر حل تعارض المزامنة'));tx.onerror=()=>{};
  }));
 }

 function stableValue(v){
  if(Array.isArray(v))return v.map(stableValue);
  if(v&&typeof v==='object'){const out={};for(const k of Object.keys(v).sort())out[k]=stableValue(v[k]);return out;}
  return v;
 }
 const RECONCILE_FIELDS={...API_FIELDS,companies:['name','description','address','phone_1','phone_2','sms_phone','whatsapp_phone','booking_receipt_terms','receipt_notes']};
 // SQL timestamps in this API are written in UTC (PaymentCorrectionNormalizer).
 // Never let the browser interpret timezone-less SQL dates in the device timezone.
 // Strict validation keeps invalid dates, date-only values and real time differences distinct.
 function reconcileUtcInstant(value){
  if(typeof value!=='string')return value;
  const m=/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})?$/.exec(value);
  if(!m||!validDay(m[1])||+m[2]>23||+m[3]>59||+m[4]>59)return value;
  const zone=m[6]||'Z';if(zone!=='Z'&&(+zone.slice(1,3)>23||+zone.slice(-2)>59))return value;
  const fraction=(m[5]||'').padEnd(6,'0');
  const ms=Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${fraction.slice(0,3)}${zone}`);
  if(!Number.isFinite(ms))return value;
  return new Date(ms).toISOString().replace(/Z$/,fraction.slice(3)+'Z');
 }
 const RECONCILE_INSTANTS={payments:new Set(['posted_at']),bookings:new Set(['temporary_expires_at']),booking_audit:new Set(['happened_at']),payment_audit:new Set(['happened_at']),sms_approvals:new Set(['scheduled_at','approved_at'])};
 function reconcileComparable(table,row){
  const fields=RECONCILE_FIELDS[table];if(fields)return Object.fromEntries(fields.map(k=>{
   const v=table==='booking_packages'&&k==='package_version'?(row?.price_revision??row?.package_version??null):(row?.[k]??null);
   return [k,stableValue(RECONCILE_INSTANTS[table]?.has(k)?reconcileUtcInstant(v):v)];
  }));
  const omit=new Set(['fingerprint','table','company_id','server_company_id','workspace','syncStatus','sync_status','pending_sync','outbox_id',
   'bootstrap_source','bootstrap_received_at','bootstrap_id_seen','bootstrap_revision_seen','server_adopted','server_origin','server_version','adoption_id','adopted_at',
   'local_updated_at','server_updated_at','search_text','name_key','phone_key','updated_at','created_at','legacy_id','source']);
  const out={};for(const [k,v] of Object.entries(row||{})){if(!omit.has(k))out[k]=stableValue(v);}return out;
 }
 function reconcileSignature(table,row){try{return JSON.stringify(stableValue(reconcileComparable(table,row)));}catch{return '';}}
 // Only pre-RC136 synthetic configuration rows with positive identity and no
 // evidence of an edit are eligible. A bootstrap fingerprint is never discarded.
 function isUntouchedProvisionProjection(table,local,remote,commands,tomb,companyId){
  if(!local||!remote||local.id!==String(remote.id||remote.entity_id||'')||local.company_id!==companyId||local.server_origin!==true||local.fingerprint||local.bootstrap_source||local.server_adopted||Number(local.local_version||0)!==0||!local.created_at||local.created_at!==local.updated_at||(commands||[]).length||tomb||remoteDeleted(remote))return false;
  const lv=Number(local.server_version||0),rv=Number(remote.server_version??remote.version??0);
  if(!Number.isSafeInteger(lv)||lv<1||!Number.isSafeInteger(rv)||rv<lv)return false;
  if(table==='booking_packages')return local.built_in_local===true&&/^p[1-5]$/.test(String(local.legacy_id||''))&&local.legacy_id===remote.legacy_id&&remote.built_in===true&&Number(local.package_version)===1&&local.allow_double_booking===false&&local.allow_discount===true;
  if(table==='company_settings')return local.id===companyId&&lv===1&&Object.hasOwn(local,'profile_snapshot')&&Object.hasOwn(local,'language_tag')&&Object.hasOwn(local,'season_start_mmdd');
  if(table==='alert_rules')return lv===1&&local.event_code==='booking_reminder'&&local.name==='تذكيرات الشركة الافتراضية'&&local.enabled===false;
  return false;
 }
 // Identity-only rows from auth/me are not a full server company profile. RC136
 // and earlier omitted company_id on the tenant root. Recognize only the exact
 // unedited seed shape, with the verified owner, no revision and no queue.
 function isCompanyIdentityProjection(local,remote,commands,tomb,companyId,userId,revision){
  if(!local||!remote||local.id!==companyId||String(remote.id||remote.entity_id||'')!==companyId||local.owner_user_id!==userId||String(remote.owner_user_id||'')!==userId||local.legacy_id!==companyId||(local.company_id!=null&&local.company_id!==companyId)||local.fingerprint||local.bootstrap_source||local.server_adopted||Number(local.server_version||0)!==0||Number(local.local_version||0)!==0||!local.created_at||(commands||[]).length||tomb||revision||remoteDeleted(remote))return false;
  if(!Number.isSafeInteger(Number(remote.server_version??remote.version??0))||Number(remote.server_version??remote.version??0)<1)return false;
  const seedFields=new Set(['id','company_id','identity_projection','legacy_id','owner_user_id','name','type','currency','phone_1','logo_url','logo_object_key','description','address','created_at','updated_at']);
  if(!Object.keys(local).every(k=>seedFields.has(k)))return false;
  return local.created_at===local.updated_at||(local.logo_object_key==='media:company-logo'&&(local.identity_projection===true||Object.hasOwn(local,'logo_url'))&&local.name===remote.name&&['description','address'].every(k=>!Object.hasOwn(local,k)||String(local[k]??'')===String(remote[k]??'')));
 }
 function remoteDeleted(raw){return Boolean(raw&&(raw._deleted===true||raw.deleted===true||raw.tombstone===true||String(raw.operation||'').toLowerCase()==='delete'));}
 function normalizeBootstrapRow(table,raw,{company_id,serverCompanyId=null,source='bootstrap',bootstrapId=null,revision=null}={}){
  const rawId=String(raw?.id||''),entityId=String(raw?.entity_id||'');
  if(rawId&&entityId&&canonicalUuid(rawId)!==canonicalUuid(entityId))throw identityError(`الخادم أرسل معرفين مختلفين لنفس سجل ${table}.`,{table,raw_id:rawId,entity_id:entityId});
  const id=canonicalUuid(rawId||entityId);if(!id){if(!rawId&&!entityId)return null;throw identityError(`معرف الخادم في ${table} ليس UUID قانونيًا.`,{table,entity_id:rawId||entityId});}
  const row=clone(raw);row.id=id;row.table=table;row.company_id=company_id;
  if(table==='companies'){row.legacy_id=company_id;delete row.identity_projection;}
  if(table==='booking_packages' && row.price_revision!=null){row.package_version=Number(row.price_revision)||1;delete row.price_revision;}
  if(row.legacy_id!=null)row.legacy_id=String(row.legacy_id);
  if(serverCompanyId)row.server_company_id=String(serverCompanyId);row.bootstrap_source=source;row.bootstrap_received_at=now();
  if(bootstrapId!=null)row.bootstrap_id_seen=String(bootstrapId);if(revision!=null)row.bootstrap_revision_seen=String(revision);
  delete row.syncStatus;delete row.sync_status;delete row.pending_sync;delete row.outbox_id;delete row._deleted;delete row.deleted;delete row.tombstone;delete row.operation;
  if(row.server_version!=null)row.server_version=Number(row.server_version)||0;
  if(['customers','bookings','payments'].includes(table))assertCoreRow(table,row);
  return withFingerprint(row);
 }
 // Unified seed, deliberately limited to a workspace without any operational
 // history. No clear, delete, adoption, queue generation or database migration.
 async function ingestUnifiedRecovery(data,state,expectedScope,scopeCheck=()=>{}){
  const bad=code=>{throw Object.assign(Error(code),{code});};
  const company=expectedScope.companyId,user=expectedScope.userId,workspace=company+':'+user;
  const same=()=>{scopeCheck();const a=scope();if(!a?.serverVerified||a.companyId!==company||a.userId!==user||a.sessionId!==expectedScope.sessionId)bad('BOOTSTRAP_SCOPE_CHANGED');};
  const coreTables=['companies','company_settings','booking_packages','booking_types','company_cashboxes','alert_rules','calendar_blocks','customers','bookings','payments','booking_audit','payment_audit','sms_templates','sms_approvals','sms_messages'];
  const policy=()=>window.MyfntBookingDetailsFeatures?.snapshot?.();
  same();const p=policy(),epoch=data?.catalog_epoch,rev=p?.revision;
  const fence=()=>{same();const a=policy();if(!(a?.enabled||a?.history_recovery===true)||a.company_id!==company||a.catalog_epoch!==epoch||a.revision!==rev)bad('CATALOG_POLICY_CHANGED');};
  if(!data||data.ok!==true||data.unified_recovery!==1||data.company_id!==company||data.ledger_verified!==true||!(p?.enabled||p?.history_recovery===true)||p.company_id!==company||!(/^[a-f0-9]{64}$/.test(epoch||''))||p.catalog_epoch!==epoch||!/^([1-9][0-9]{0,18})$/.test(data.core_cursor||'')||BigInt(data.core_cursor)>9223372036854775807n)bad('UNIFIED_RECOVERY_CONTRACT_INVALID');
  const tables=data.tables,counts=data.counts;
  if(!tables||!counts||Object.keys(tables).length!==coreTables.length||Object.keys(counts).length!==coreTables.length||coreTables.some(t=>!Array.isArray(tables[t])||!Number.isSafeInteger(counts[t])||counts[t]!==tables[t].length)||Object.values(counts).reduce((a,b)=>a+b,0)>10000||counts.companies!==1||counts.company_settings!==1)bad('UNIFIED_RECOVERY_COUNTS_INVALID');
  if(state?.workspace!==workspace||state?.workingReady!==true||state?.configReady!==true||state?.complete!==true||state?.manifestRevision!==data.core_cursor||state?.unifiedRecovery!==1)bad('UNIFIED_RECOVERY_STATE_INVALID');
  const catalog=window.MyfntCatalogTransportFactory;if(!catalog)bad('UNIFIED_RECOVERY_TRANSPORT_MISSING');
  const cat=catalog.validateSnapshot(data.catalog,company,'0',rev),proof=catalog.recoveryProof(data.catalog,cat);
  if(!proof||proof.cursor!==data.core_cursor)bad('UNIFIED_RECOVERY_CURSOR_INVALID');
  const rows={},maps={},smsKeys=new Set();let legacyIds;
  for(const table of coreTables){rows[table]=[];maps[table]=new Map();legacyIds=new Set();
   for(const raw of tables[table]){
    if(!raw||raw.company_id!==company||raw.id!==raw.entity_id||!isCanonicalUuid(raw.id)||canonicalUuid(raw.id)!==raw.id||!Number.isSafeInteger(raw.server_version)||raw.server_version<1||remoteDeleted(raw)||maps[table].has(raw.id))bad('UNIFIED_RECOVERY_ROW_INVALID');
    if(raw.legacy_id!=null&&String(raw.legacy_id)!==''){const l=String(raw.legacy_id);if(legacyIds.has(l))bad('UNIFIED_RECOVERY_IDENTITY_CONFLICT');legacyIds.add(l);}
    if(table==='sms_messages'){
     if(raw.status!=='imported_local'||raw.historical_import!==true||raw.server_version!==1||raw.serverMessageId!==raw.id||typeof raw.idempotencyKey!=='string'||!raw.idempotencyKey.trim()||raw.idempotencyKey!==raw.idempotency_key||smsKeys.has(raw.idempotencyKey)||raw.requiresApproval||raw.approvedAt||raw.consentConfirmed||raw.scheduledAt)bad('UNIFIED_RECOVERY_SMS_HISTORY_INVALID');
     smsKeys.add(raw.idempotencyKey);
    }
    let row=normalizeBootstrapRow(table,raw,{company_id:company,serverCompanyId:company,source:'bootstrap:unified',bootstrapId:state.bootstrapId,revision:data.core_cursor});
    if(table==='bookings'){
     if(!isMinor(row.paid_minor)||!isMinor(row.agreed_total_minor)||row.amount_minor!==row.agreed_total_minor||row.paid_minor>row.agreed_total_minor)bad('UNIFIED_RECOVERY_BOOKING_INVALID');
     // The verified canonical ledger is the authority at this exact core cut,
     // not a fabricated acknowledgement or historical receipt.
     row=withFingerprint({...row,remote_paid_minor:row.paid_minor,remote_financial_sequence:data.core_cursor});
    }
    maps[table].set(row.id,row);rows[table].push(row);
   }
  }
  if(rows.companies[0].id!==company||rows.companies[0].owner_user_id!==user||rows.company_settings[0].id!==company)bad('UNIFIED_RECOVERY_IDENTITY_CONFLICT');
  for(const b of rows.bookings){if(!maps.customers.has(b.customer_id)||b.package_id&&!maps.booking_packages.has(b.package_id))bad('UNIFIED_RECOVERY_BOOKING_PARENT_INVALID');}
  const ledgerPolicy=window.MyfntSecurityDepositPolicy;if(!ledgerPolicy?.bookingDeltaMinor)bad('UNIFIED_RECOVERY_LEDGER_POLICY_MISSING');
  const paid=new Map(rows.bookings.map(b=>[b.id,0]));
  for(const pay of rows.payments){if(!pay.booking_id||['voided','reversed'].includes(pay.status))continue;
   if(pay.status!=='posted'||!maps.bookings.has(pay.booking_id)||maps.bookings.get(pay.booking_id).currency!==pay.currency)bad('UNIFIED_RECOVERY_PAYMENT_PARENT_INVALID');
   const n=paid.get(pay.booking_id)+ledgerPolicy.bookingDeltaMinor(pay);if(!Number.isSafeInteger(n))bad('UNIFIED_RECOVERY_LEDGER_INVALID');paid.set(pay.booking_id,n);
  }
  for(const b of rows.bookings)if(paid.get(b.id)!==b.paid_minor)bad('UNIFIED_RECOVERY_LEDGER_MISMATCH');
  for(const [id,b] of proof.parents)if(!catalog.recoveryParentMatches(maps.bookings.get(id),b,company))bad('UNIFIED_RECOVERY_PARENT_MISMATCH');
  assertBatchBusinessNumbers(coreTables.flatMap(t=>rows[t]));
  const stamp=now();for(const t of CATALOG_STORES)rows[t]=[];
  for(const x of cat)rows[x.entity_type].push(x.deleted?{id:x.entity_id,table:x.entity_type,company_id:company,server_version:x.server_version,local_version:1,deleted:true,created_at:stamp,updated_at:stamp,deleted_at:stamp}:catalog.mergeRemote(x,null,[],stamp));
  const names=[...coreTables,...CATALOG_STORES],db=await open();fence();
  return serialWrite(async()=>{
   fence();const tx=db.transaction([...names,'users','sync_queue','sync_conflicts','entity_tombstones','local_meta','outbox','cashbox_controls'],'readwrite');
   let failure;const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(failure||tx.error||Error('UNIFIED_RECOVERY_ABORTED'));tx.onerror=()=>{};});
   const store=t=>tx.objectStore(t),get=(t,id)=>once(store(t).get(id)),index=(t,i,key)=>once(store(t).index(i).getAll(key)),meta=store('local_meta');
   const putMeta=(id,value,extra={})=>once(meta.put({id,workspace,value,updated_at:stamp,...extra}));
   try{
    const count=(t,i,key)=>once(store(t).index(i).count(key));
    // Only existence is needed for the refusal gate. Do not materialize all old financial rows.
    const [oldRoot,localUser,queue,conflicts,tombs,outbox,controls,metadata,oldCounts]=await Promise.all([get('companies',company),get('users',user),once(store('sync_queue').getAll()),count('sync_conflicts','company_id',company),count('entity_tombstones','company_id',company),count('outbox','workspace',workspace),count('cashbox_controls','company_id',company),once(meta.getAll()),Promise.all(names.map(t=>count(t,'company_id',company)))]);
    fence();const prior=new Map(metadata.map(x=>[x.id,x.value]));
    if(!localUser||localUser.company_id!==company||!oldRoot||oldRoot.owner_user_id!==user)bad('UNIFIED_RECOVERY_IDENTITY_CONFLICT');
    if(queue.some(x=>x.company_id===company||x.workspace===workspace)||conflicts||tombs||outbox||controls)bad('UNIFIED_RECOVERY_LOCAL_WORK_PENDING');
    if(String(prior.get('pull_cursor:'+workspace)??'0')!=='0'||String(prior.get('catalog_pull_cursor:v1:'+workspace)??'0')!=='0'||prior.get('catalog_pull_bootstrap:v1:'+workspace)||prior.get('catalog_pull_review:v1:'+workspace)||prior.get('ui:'+workspace+':initial-company-bootstrap-v4-audit')?.workingReady)bad('UNIFIED_RECOVERY_EXISTING_HISTORY');
    if(prior.get('catalog_epoch:v1:'+company)!==epoch)bad('CATALOG_EPOCH_MISMATCH');
    if(metadata.some(x=>(x.id==='config-revision:'+company||x.id?.startsWith('config-entity-revision:'+company+':'))&&x.value?.status==='pending'))bad('UNIFIED_RECOVERY_LOCAL_WORK_PENDING');
    // Only the exact identity projection produced during authenticated provisioning
    // may be replaced. All other existing domain rows are preserved by refusal.
    if(oldCounts.some((n,i)=>names[i]!=='companies'&&n)||oldCounts[0]>(oldRoot.company_id===company?1:0))bad('UNIFIED_RECOVERY_EXISTING_HISTORY');
    if(!isCompanyIdentityProjection(oldRoot,tables.companies[0],[],null,company,user,prior.get('config-revision:'+company)))bad('UNIFIED_RECOVERY_IDENTITY_CONFLICT');
    if(oldRoot.logo_object_key==='media:company-logo')rows.companies[0]=withFingerprint({...rows.companies[0],logo_object_key:oldRoot.logo_object_key});
    // Global key collision must be checked inside the same transaction. Add
    // rather than put for every non-root row; any collision aborts all writes.
    fence();await once(store('companies').put(rows.companies[0]));
    for(const t of names.filter(x=>x!=='companies')){
     for(let i=0;i<rows[t].length;i+=100){fence();await Promise.all(rows[t].slice(i,i+100).map(row=>once(store(t).add(row))));}
    }
    fence();await Promise.all([putMeta('pull_cursor:'+workspace,data.core_cursor),putMeta('catalog_pull_cursor:v1:'+workspace,data.catalog.next_cursor),putMeta('catalog_pull_bootstrap:v1:'+workspace,{company_id:company,workspace,epoch,cursor:data.catalog.next_cursor,counts:{...data.catalog.counts}},{company_id:company}),putMeta('ui:'+workspace+':initial-company-bootstrap-v4-audit',state)]);
    fence();await done;return {committed:true,rows:names.reduce((n,t)=>n+rows[t].length,0)};
   }catch(e){failure=e;try{tx.abort();}catch{}try{await done;}catch{}throw e;}
  });
 }
 async function ingestReconciledBootstrapBatch(table,rows,{serverCompanyId=null,source='bootstrap',bootstrapId=null,revision=null}={}){
  if(String(table)==='cashbox_controls')throw Object.assign(Error('سجل الصندوق يتطلب عقد مزامنة خادميًا معتمدًا قبل الدمج.'),{code:'CASHBOX_SYNC_CONTRACT_REQUIRED'});
  table=String(table||'');if(!TABLES.includes(table)||table==='sync_conflicts')throw Error('جدول Bootstrap غير مسموح: '+table);
  if(!Array.isArray(rows)||!rows.length)return {table,received:0,written:0,deleted:0,counts:{same:0,'server-newer':0,'local-newer':0,conflict:0,'identity-conflict':0,deleted:0},blocked:false,issues:[]};
  // Fail before opening the write transaction if the server violates canonical identity.
  for(const raw of rows){if(!raw||typeof raw!=='object')continue;const a=String(raw.id||''),b=String(raw.entity_id||'');if(a&&b&&canonicalUuid(a)!==canonicalUuid(b))throw identityError(`Bootstrap أرسل id و entity_id مختلفين في ${table}.`,{table,raw_id:a,entity_id:b});const v=a||b;if(v&&!canonicalUuid(v))throw identityError(`Bootstrap أرسل معرفًا غير UUID في ${table}.`,{table,entity_id:v});}
  const sessionOwner={...owner()},company_id=await uuidFor('companies',sessionOwner.companyId),workspace=sessionOwner.companyId+':'+sessionOwner.userId,db=await open();
  if(!recoveryScopeMatches(sessionOwner))throw Error('BOOTSTRAP_SCOPE_CHANGED');
  const seen=new Set();for(const raw of rows){const id=canonicalUuid(raw?.id||raw?.entity_id);const v=Number(raw?.server_version??raw?.version);if(!id||seen.has(id)||!Number.isSafeInteger(v)||v<1)throw Error('BOOTSTRAP_RECONCILIATION_ROW_INVALID');seen.add(id);}
  if(serverCompanyId&&String(serverCompanyId)!==company_id)throw Error('BOOTSTRAP_TENANT_MISMATCH');
  if(rows.some(raw=>raw?.company_id&&String(raw.company_id)!==company_id))throw Error('BOOTSTRAP_TENANT_MISMATCH');
  return serialWrite(()=>new Promise((resolve,reject)=>{
   if(!recoveryScopeMatches(sessionOwner))throw Error('BOOTSTRAP_SCOPE_CHANGED');
   const profileTable=['companies','company_settings'].includes(table);
   const configTable=CONFIGURATION_TABLES.has(table);
   const stores=[table,'sync_queue','entity_tombstones',...(profileTable||configTable?['local_meta']:[])],tx=db.transaction(stores,'readwrite'),store=tx.objectStore(table),q=tx.objectStore('sync_queue'),tombs=tx.objectStore('entity_tombstones');
   const data=[];let remaining=0,finished=false,profileRevision=null;
   const counts={same:0,'server-newer':0,'local-newer':0,conflict:0,'identity-conflict':0,deleted:0},issues=[];let written=0,deleted=0,identityReady=false;const legacyOwners=new Map();
   const finishReads=()=>{if(finished||remaining!==0||!identityReady)return;finished=true;if(!recoveryScopeMatches(sessionOwner)){tx.abort();return;}
    for(const item of data){const {raw,id,local,commands,tomb,entityRevision}=item,remoteVersion=Number(raw?.server_version??raw?.version??0)||0,localVersion=Number(local?.server_version||0),isDeleted=remoteDeleted(raw);
     const active=(commands||[]).filter(x=>['pending','sending','failed','conflict','review_held'].includes(String(x?.status||''))),unsynced=active.length>0||Boolean(tomb?.remote_required===true&&!tomb?.adoption_settled);
     const incomingLegacy=raw?.legacy_id==null?'':String(raw.legacy_id),legacyOwner=incomingLegacy?legacyOwners.get(incomingLegacy):null;
     let cls='';
     const root=table==='companies',userId=sessionOwner.userId;
     const identityProjection=root&&isCompanyIdentityProjection(local,raw,commands,tomb,company_id,userId,profileRevision);
     const legacyRoot=identityProjection&&local.company_id==null;
     if((root&&(id!==company_id||String(raw.owner_user_id||'')!==String(userId)||(local&&local.owner_user_id!==userId)))||(local&&local.company_id!==company_id&&!legacyRoot)||(legacyOwner&&legacyOwner!==id)||(local&&incomingLegacy&&local.legacy_id!=null&&String(local.legacy_id)!==incomingLegacy))cls='identity-conflict';
     if(!cls&&local&&isDeleted&&reviewProtectedTypes.has(table))cls='conflict';
     const sameApprovedConfig=table==='booking_packages'&&local&&remoteVersion>0&&remoteVersion>=localVersion&&!unsynced&&!tomb&&!isDeleted&&entityRevision?.status==='pending'&&reconcileSignature(table,local)===reconcileSignature(table,raw);
     if(!cls&&sameApprovedConfig){cls='same';item.approveRevision=true;}
     else if(!cls&&((profileTable&&profileRevision?.status==='pending')||entityRevision?.status==='pending')){cls='local-newer';}
     else if(!cls&&!local){cls=isDeleted?'deleted':'server-newer';}
     else if(!cls&&unsynced){if(isDeleted||remoteVersion>localVersion)cls='conflict';else cls='local-newer';}
     else if(!cls&&isDeleted){cls='deleted';}
     else if(!cls){
      const remote=normalizeBootstrapRow(table,raw,{company_id});
      const same=reconcileSignature(table,local)===reconcileSignature(table,remote);
      // Previously downloaded or server-seeded package rows are read models, not independent drafts.
      // An equal server version is authoritative only with positive provenance, exact identity,
      // no pending entity revision, no active command, no tombstone, and no unproved local edit.
      const cleanServerPackage=table==='booking_packages'&&localVersion>0&&remoteVersion===localVersion&&serverEvidence(local)&&!tomb&&!active.length&&entityRevision?.status!=='pending'&&
       (Number(local.local_version||0)===0||['approved','rejected'].includes(entityRevision?.status)||commands.some(c=>c.status==='synced'&&Number(c.server_version||c.result?.server_version||0)===localVersion))&&
       (!local.legacy_id||!incomingLegacy||String(local.legacy_id)===incomingLegacy);
      // RC136: RC135 provisionWorkspace manufactured a lossy projection before
      // Bootstrap. Recover only its exact unedited shape, never a real local edit.
      const pristineSeed=identityProjection||isUntouchedProvisionProjection(table,local,raw,commands,tomb,company_id);
      if(same&&localVersion>remoteVersion)cls='local-newer';
      else if(same)cls='same';
      else if(pristineSeed||cleanServerPackage)cls='server-newer';
      else if(ADOPTION_TABLES.includes(table)&&!serverEvidence(local))cls='conflict';
      else if(remoteVersion>localVersion&&!(root&&localVersion===0&&!local.bootstrap_source&&!local.server_adopted))cls='server-newer';
      else if(localVersion>remoteVersion)cls='local-newer';
      else cls='conflict';
     }
     counts[cls]++;
     if(cls==='local-newer'||cls==='conflict'||cls==='identity-conflict')issues.push({table,entity_id:id,legacy_id:incomingLegacy||null,existing_identity:legacyOwner||null,classification:cls,local_version:localVersion,server_version:remoteVersion,active_commands:active.length,local_revision_status:entityRevision?.status||null,local_origin:local?.bootstrap_source|| (local?.server_origin?'server-seed':local?.server_adopted?'adopted':'unknown'),fields:Object.keys(reconcileComparable(table,local)).filter(k=>JSON.stringify(reconcileComparable(table,local)[k])!==JSON.stringify(reconcileComparable(table,raw)[k])),local_fingerprint:String(local?.fingerprint||''),server_signature:reconcileSignature(table,raw)});
     item.classification=cls;
    }
    if(issues.length)return; // transaction completes read-only; caller receives a blocking report.
    for(const item of data){const cls=item.classification;if(cls==='deleted'){if(item.local){
     // لا نحذف أب سجلات المراجعة عند استلام حذف خادمي؛ الأرشفة تحفظ الأثر المالي والتاريخي.
     if(table==='bookings')store.put(withFingerprint({...item.local,status:'archived',remote_deleted:true,remote_deleted_at:now()}));
     else{store.delete(item.id);deleted++;}
    }const tr=tombs.get([company_id,table,item.id].join('|'));tr.onsuccess=()=>{if(tr.result)tombs.delete(tr.result.id);};continue;}
     if(cls==='same'||cls==='server-newer'){const row=normalizeBootstrapRow(table,item.raw,{company_id,serverCompanyId,source,bootstrapId,revision});if(row){if(table==='companies'&&item.local?.logo_object_key==='media:company-logo'){row.logo_object_key='media:company-logo';row.fingerprint=withFingerprint(row).fingerprint;}if(table==='bookings'&&Number.isSafeInteger(item.local?.remote_paid_minor)&&/^\d+$/.test(String(item.local?.remote_financial_sequence??''))&&BigInt(item.local.remote_financial_sequence)>0n){row.remote_paid_minor=item.local.remote_paid_minor;row.remote_financial_sequence=item.local.remote_financial_sequence;}store.put(withFingerprint(row));written++;
      if(item.approveRevision){const key='config-entity-revision:'+company_id+':'+table+':'+item.id;tx.objectStore('local_meta').put({id:key,workspace,updated_at:now(),value:{...item.entityRevision,status:'approved',serverVersion:Number(item.raw.server_version??item.raw.version),updatedAt:now(),reason:'exact-bootstrap-match'}});}
     }}
    }
   };
   if(profileTable){remaining++;const pr=tx.objectStore('local_meta').get('config-revision:'+company_id);pr.onsuccess=()=>{profileRevision=pr.result?.value||null;remaining--;finishReads();};pr.onerror=()=>tx.abort();}
   for(const raw of rows){if(!raw||typeof raw!=='object')continue;const rawId=String(raw.id||raw.entity_id||''),id=canonicalUuid(rawId);if(!rawId)continue;if(!id){tx.abort();throw identityError(`Bootstrap أرسل معرفًا غير قانوني في ${table}.`,{table,entity_id:rawId});}const entityKey=[company_id,table,id].join('|'),item={raw,id,local:null,commands:[],tomb:null,entityRevision:null};data.push(item);remaining+=3;
    if(configTable){remaining++;const er=tx.objectStore('local_meta').get('config-entity-revision:'+company_id+':'+table+':'+id);er.onsuccess=()=>{item.entityRevision=er.result?.value||null;remaining--;finishReads();};er.onerror=()=>tx.abort();}
    const lr=store.get(id);lr.onsuccess=()=>{item.local=lr.result||null;remaining--;finishReads();};lr.onerror=()=>tx.abort();
    const qr=q.index('entity_key').getAll(entityKey);qr.onsuccess=()=>{item.commands=qr.result||[];remaining--;finishReads();};qr.onerror=()=>tx.abort();
    const tr=tombs.get(entityKey);tr.onsuccess=()=>{item.tomb=tr.result||null;remaining--;finishReads();};tr.onerror=()=>tx.abort();
   }
   const identityCursor=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
   identityCursor.onsuccess=()=>{const c=identityCursor.result;if(!c){identityReady=true;finishReads();return;}const r=c.value||{};if(r.legacy_id!=null){const k=String(r.legacy_id);if(k&&!legacyOwners.has(k))legacyOwners.set(k,String(r.id||c.primaryKey||''));}c.continue();};
   identityCursor.onerror=()=>{tx.abort();};
   if(!data.length){identityReady=true;finished=true;}
   tx.oncomplete=()=>resolve({table,received:rows.length,written,deleted,counts,blocked:issues.length>0,issues});
   tx.onabort=()=>reject(tx.error||Error('تعذر تنفيذ بوابة Reconciliation للجدول '+table));tx.onerror=()=>{};
  }));
 }
 // Integration 18B: legacy destructive actions must not detach catalog history.
 // Read the guard in the SAME readwrite transaction as the proposed legacy writes.
 const CATALOG_LEGACY_GUARD_STORES=Object.freeze([...CATALOG_STORES,'sync_queue','entity_tombstones','sync_conflicts','local_meta']);
 const catalogGuardScope=names=>[...new Set([...names,...CATALOG_LEGACY_GUARD_STORES])];
 async function assertCatalogLegacyWriteSafe(tx,company_id,workspace){
  const prefix=String(workspace).split(':')[0]+':';
  const range=p=>IDBKeyRange.bound(p,p+'\uffff');
  const isCatalog=row=>CATALOG_STORES.includes(row?.entity_type||row?.entityType)||String(row?.source||'').startsWith('catalog_');
  const catalogMeta=row=>String(row?.id||'').startsWith('catalog_pull_')||String(row?.id||'').startsWith('catalog_epoch:');
  const rawCompany=prefix.slice(0,-1),prefixes=[...new Set([String(company_id)+':',prefix])];
  // Scope all potentially large reads to the company. Any existing catalog row,
  // receipt, tombstone, conflict, or pinned cursor requires explicit reconciliation.
  const checks=[...CATALOG_STORES.map(name=>once(tx.objectStore(name).index('company_id').count(company_id)).then(n=>n>0)),
   ...['entity_tombstones','sync_conflicts'].map(name=>once(tx.objectStore(name).index('company_id').getAll(company_id)).then(rows=>rows.some(isCatalog))),
   ...prefixes.flatMap(p=>[once(tx.objectStore('sync_queue').index('workspace').getAll(range(p))).then(rows=>rows.some(isCatalog)),
     once(tx.objectStore('local_meta').index('workspace').getAll(range(p))).then(rows=>rows.some(catalogMeta))]),
   ...[...new Set([String(company_id),rawCompany])].map(id=>once(tx.objectStore('local_meta').get('catalog_epoch:v1:'+id)).then(Boolean))];
  const blocked=(await Promise.all(checks)).some(Boolean);
  if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء فحص سلامة الكتالوج');
  if(blocked)throw Object.assign(Error('توجد بيانات أو أدلة مزامنة للأصناف؛ أُوقف الاستبدال القديم لحمايتها.'),{code:'CATALOG_LEGACY_REPLACE_BLOCKED'});
 }
 function guardedCatalogLegacyWrite(tx,company_id,workspace,start,onFailure){
  assertCatalogLegacyWriteSafe(tx,company_id,workspace).then(start).catch(error=>{onFailure(error);try{tx.abort()}catch{}});
 }
 async function finalizeBootstrapReplacement({tables=[],bootstrapId=null}={}){
  const verified=await assertBootstrapReplaceSafe();if(!bootstrapId)throw Error('bootstrapId مطلوب لإنهاء الاستبدال الآمن.');
  const db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId),allowed=[...new Set((tables||[]).map(String).filter(t=>TABLES.includes(t)&&!DEVICE_ONLY_TABLES.has(t)))];
  if(verified.company_id!==company_id||verified.workspace!==workspace)throw Error('فحص الاستبدال لا يطابق الشركة الحالية');
  let deleted=0;const byTable={};
  if(!allowed.length)return {deleted,byTable};
  let archived=0;
  await serialWrite(()=>new Promise((resolve,reject)=>{const tx=db.transaction(catalogGuardScope(allowed),'readwrite');let guardFailure=null;guardedCatalogLegacyWrite(tx,company_id,workspace,()=>{for(const name of allowed){const store=tx.objectStore(name),req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));byTable[name]=0;
    req.onsuccess=()=>{const c=req.result;if(!c)return;const row=c.value||{};if(String(row.bootstrap_id_seen||'')!==String(bootstrapId)){
     if(name==='bookings'){
      // RC86: الاستبدال الخادمي لا يزيل أبًا تاريخيًا لسجلات الحجز أو السندات.
      // الأرشفة تبقي UUID والعلاقات ولا تعيد الحجز إلى التقويم، ولا تنشئ سندًا.
      if(row.status!=='archived'||row.bootstrap_missing!==true){
       c.update(withFingerprint({...row,status:'archived',bootstrap_missing:true,
        archived_at:row.archived_at||now()}));archived++;
      }
     }else{c.delete();deleted++;byTable[name]++;}
    }c.continue();};}},error=>{guardFailure=error;});
    tx.oncomplete=resolve;tx.onabort=()=>reject(guardFailure||tx.error||Error('تعذر إنهاء استبدال Bootstrap'));tx.onerror=()=>{};}));
  return {deleted,archived,byTable,bootstrapId:String(bootstrapId),checkedAt:now()};
 }
 async function ingestBootstrapBatch(table,rows,{serverCompanyId=null,source="bootstrap"}={}){
  table=String(table||"");if(table==='cashbox_controls')throw Object.assign(Error('استيراد الجرد من Bootstrap غير مسموح قبل عقد Laravel المالي.'),{code:'CASHBOX_SYNC_CONTRACT_REQUIRED'});
  if(!TABLES.includes(table)||table==="sync_conflicts")throw Error("جدول Bootstrap غير مسموح: "+table);
  if(!Array.isArray(rows)||!rows.length)return {table,received:0,written:0};
  const expectedCompany=await uuidFor('companies',owner().companyId),db=await open();let written=0;
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(table,'readwrite'),store=tx.objectStore(table);
   for(const raw of rows){
    if(!raw||typeof raw!=="object")continue;const row=normalizeBootstrapRow(table,raw,{company_id:expectedCompany,serverCompanyId,source});if(!row)continue;
    store.put(row);written++;
   }
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر إدخال دفعة Bootstrap إلى '+table));tx.onerror=()=>{};
  }));
  return {table,received:rows.length,written};
 }
 function serverEvidence(row){return Boolean(
   String(row?.bootstrap_source||'').startsWith('bootstrap:') ||
   Number(row?.server_version||0)>0 || row?.server_adopted===true || row?.server_origin===true
  );}
 function adoptionPayload(row){
  const omit=new Set(['fingerprint','table','company_id','workspace','syncStatus','sync_status','pending_sync','outbox_id',
   'bootstrap_source','bootstrap_received_at','server_adopted','server_origin','server_version','adoption_id','adopted_at','remote_paid_minor','remote_financial_sequence']);
  const out={};for(const [k,v] of Object.entries(row||{})){if(!omit.has(k))out[k]=clone(v);}return out;
 }
 function smsAdoptionSnapshot(row){return JSON.stringify(stableValue(adoptionPayload(row)));}
 async function localAdoptionSummary(){
  const db=await open(),company_id=await uuidFor('companies',owner().companyId),tables={};let total=0;
  for(const table of ADOPTION_TABLES){
   if(!db.objectStoreNames.contains(table))continue;
   const count=await new Promise((resolve,reject)=>{
    const tx=db.transaction(table,'readonly'),store=tx.objectStore(table);let n=0;
    if(!store.indexNames.contains('company_id')){resolve(0);return;}
    const req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
    req.onsuccess=()=>{const c=req.result;if(!c){resolve(n);return;}if(!serverEvidence(c.value||{}))n++;c.continue();};
    req.onerror=()=>reject(req.error||Error('تعذر فحص '+table));tx.onabort=()=>reject(tx.error||Error('تعذر فحص '+table));tx.onerror=()=>{};
   });
   if(count){tables[table]=count;total+=count;}
  }
  return {company_id,workspace:getWorkspace(),tables,total,checked_at:now()};
 }
 async function localAdoptionBatch(table,{afterId='',limit=100}={}){
  table=String(table||'');if(!ADOPTION_TABLES.includes(table))throw Error('جدول Adoption غير مسموح: '+table);
  const db=await open(),company_id=await uuidFor('companies',owner().companyId),rows=[];let lastId=String(afterId||''),scannedTo=lastId,done=true;
  await new Promise((resolve,reject)=>{
   const tx=db.transaction([table,'sync_queue'],'readonly'),store=tx.objectStore(table);if(!store.indexNames.contains('company_id')){resolve();return;}
   const q=tx.objectStore('sync_queue').index('workspace').getAll(getWorkspace());
   q.onsuccess=()=>{if((q.result||[]).some(c=>c.transaction_id&&SYNC_ACTIVE.has(c.status))){reject(Object.assign(Error('المعاملات اليومية لا تُعتمد عبر الاستيراد التاريخي'),{code:'V2_GROUP_PENDING'}));return;}
   const req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
   req.onsuccess=()=>{const c=req.result;if(!c){done=true;resolve();return;}const id=String(c.primaryKey||c.value?.id||'');scannedTo=id;
    if(lastId&&id<=lastId){c.continue();return;}const row=c.value||{};
    if(!serverEvidence(row))rows.push({entity_id:id,legacy_id:row.legacy_id==null?null:String(row.legacy_id),local_fingerprint:table==='sms_messages'?smsAdoptionSnapshot(row):String(row.fingerprint||''),local_updated_at:row.local_updated_at||row.updated_at||row.created_at||null,payload:adoptionPayload(row)});
    if(rows.length>=Math.max(1,Math.min(250,Number(limit)||100))){done=false;resolve();return;}c.continue();};
   req.onerror=()=>reject(req.error||Error('تعذر قراءة دفعة Adoption من '+table));};q.onerror=()=>reject(q.error);tx.onabort=()=>reject(tx.error||Error('تعذر قراءة دفعة Adoption من '+table));tx.onerror=()=>{};
  });
  // PHP SyncEngine::hash hashes canonical payload (not the local JSON fingerprint).
  // Keep the local snapshot separately to protect edits made during the network request.
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
  for(const item of rows){
   item.local_snapshot=item.local_fingerprint;
   const canonicalJson=JSON.stringify(canonical(item.payload));
   const bytes=new TextEncoder().encode(canonicalJson);
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
   item.local_fingerprint=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
   item.canonical_json=canonicalJson; // exact bytes hashed by the browser
  }
  return {table,rows,next_after_id:done?null:scannedTo,done};
 }
 async function markAdoptionResults(table,results,{adoptionId=null}={}){
  table=String(table||'');if(!ADOPTION_TABLES.includes(table))throw Error('جدول Adoption غير مسموح: '+table);
  if(!Array.isArray(results)||!results.length)return {accepted:0,conflicts:0,rejected:0,stale:0};
  const db=await open(),companyId=await uuidFor('companies',owner().companyId);let accepted=0,conflicts=0,rejected=0,stale=0;
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction([table,'sync_queue'],'readwrite'),store=tx.objectStore(table),syncQueue=tx.objectStore('sync_queue');
   for(const result of results){const id=String(result?.entity_id||result?.id||'');if(!id)continue;const status=String(result?.status||'').toLowerCase();
    if(status==='conflict'){conflicts++;continue;}if(!['adopted','already_exists','accepted'].includes(status)){rejected++;continue;}
    // Fix50: Never accept a stale, cross-company or unversioned adoption ACK.
    // Fingerprint is mandatory: an ACK for an earlier local snapshot must not mark a newer edit as synced.
    const expected=String(result?.local_fingerprint||'');
    const snapshot=String(result?.local_snapshot||'');
    const version=Number(result?.server_version);
    if(!/^[a-f0-9]{64}$/i.test(expected)||!snapshot||!Number.isSafeInteger(version)||version<1||
       (result?.company_id!=null&&String(result.company_id)!==companyId)){rejected++;continue;}
    const req=store.get(id);req.onsuccess=()=>{const row=req.result;
      if(!row||String(row.company_id||'')!==companyId||(table==='sms_messages'?smsAdoptionSnapshot(row):String(row.fingerprint||''))!==snapshot||serverEvidence(row)){stale++;return;}
      row.server_adopted=true;row.server_origin=false;row.adoption_id=adoptionId==null?null:String(adoptionId);row.adopted_at=now();
      row.server_version=version;
      store.put(withFingerprint(row));accepted++;
      // An exact local snapshot acknowledged through Adoption need not be
      // re-created by an older queued command. Never retire a correction,
      // reversal, archive or delete; do not touch in-flight commands.
      const key=[companyId,table,id].join('|');
      const qr=syncQueue.index('entity_key').getAll(key);
      qr.onsuccess=()=>{
       const current=apiPayload(row);
       for(const command of qr.result||[]){
        const op=String(command.operation||'');
        if(command.transaction_id||!['pending','failed','conflict','review_held'].includes(String(command.status||'')))continue;
        if(!(op==='upsert'||(table==='payments'&&op==='create')))continue;
        const fields=Object.keys(command.payload||{});
        if(!fields.length||!fields.every(k=>JSON.stringify(stableValue(command.payload[k]))===JSON.stringify(stableValue(current[k]))))continue;
        command.status='superseded';command.updated_at=now();command.superseded_reason='adoption_exact_snapshot';
        syncQueue.put(command);
       }
      };
     };
   }
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر تثبيت إقرار Adoption للجدول '+table));tx.onerror=()=>{};
  }));
  return {accepted,conflicts,rejected,stale};
 }
 async function settleLocalOnlyTombstones({adoptionId=null}={}){
  const db=await open(),workspace=getWorkspace();if(!db.objectStoreNames.contains('entity_tombstones'))return 0;let settled=0;
  await serialWrite(()=>new Promise((resolve,reject)=>{const tx=db.transaction('entity_tombstones','readwrite'),store=tx.objectStore('entity_tombstones'),req=store.index('workspace').openCursor(IDBKeyRange.only(workspace));
   req.onsuccess=()=>{const c=req.result;if(!c)return;const row=c.value||{};if(row.remote_required===false&&Number(row.base_version||0)===0){row.adoption_settled=true;row.adoption_id=adoptionId==null?null:String(adoptionId);row.adoption_settled_at=now();store.put(row);settled++;}c.continue();};
   tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('تعذر تسوية علامات الحذف المحلية'));tx.onerror=()=>{};}));return settled;
 }
 async function localAdoptionGuard(){
  const db=await open(),company_id=await uuidFor('companies',owner().companyId),workspace=getWorkspace();
  // Step 22A.1: replaceLocal must never infer safety from an empty sync_queue.
  // Before Laravel existed, legitimate local rows were intentionally written without queue commands.
  // A row is considered server-adopted only when we have positive evidence from bootstrap/push/pull.
  const protectedTables=ADOPTION_TABLES;
  const localTables={},samples={};let localRowsDetected=0;
  for(const table of protectedTables){
    if(!db.objectStoreNames.contains(table))continue;
    const found=await new Promise((resolve,reject)=>{
      const tx=db.transaction(table,'readonly'),store=tx.objectStore(table);
      if(!store.indexNames.contains('company_id')){resolve(null);return;}
      const req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
      req.onsuccess=()=>{const c=req.result;if(!c){resolve(null);return;}const row=c.value||{};if(!serverEvidence(row)){resolve({id:String(row.id||''),legacy_id:row.legacy_id==null?null:String(row.legacy_id),source:String(row.source||''),server_version:Number(row.server_version||0)});return;}c.continue();};
      req.onerror=()=>reject(req.error||Error('تعذر فحص '+table));
      tx.onabort=()=>reject(tx.error||Error('تعذر فحص '+table));tx.onerror=()=>{};
    });
    if(found){localTables[table]=true;samples[table]=found;localRowsDetected++;}
  }
  const queueRows=await queue().catch(()=>[]),unsafeQueue=(queueRows||[]).filter(x=>['pending','sending','failed','conflict','review_held'].includes(String(x?.status||'')));
  const tombRows=db.objectStoreNames.contains('entity_tombstones')?await once(db.transaction('entity_tombstones','readonly').objectStore('entity_tombstones').index('workspace').getAll(workspace)).catch(()=>[]):[];
  const localTombstones=(tombRows||[]).filter(x=>x?.remote_required===true&&!x?.adoption_settled);
  const deferredGroups=(await conflicts()).filter(c=>c.source==='v2_group_deferred');
  const unsafe=localRowsDetected>0||unsafeQueue.length>0||localTombstones.length>0||deferredGroups.length>0;
  return {
    safeToReplace:!unsafe,workspace,company_id,
    reasons:{localRows:localRowsDetected>0,activeQueue:unsafeQueue.length>0,localTombstones:localTombstones.length>0},
    localTables:Object.keys(localTables),samples,activeQueueCount:unsafeQueue.length,localTombstoneCount:localTombstones.length,deferredGroupCount:deferredGroups.length,
    checkedAt:now(),policy:'step22a1-positive-server-evidence-only'
  };
 }
 async function assertBootstrapReplaceSafe(){
  const report=await localAdoptionGuard();
  if(report.safeToReplace)return report;
  const e=Object.assign(Error('تم إيقاف استبدال البيانات لحماية بيانات هذا الجهاز. توجد بيانات محلية لم تُعتمد على الخادم بعد.'),{code:'LOCAL_ADOPTION_REQUIRED',adoption:report});
  throw e;
 }
 async function clearBootstrapCompanyData({keepConfiguration=false,guardReport=null}={}){
  const verified=guardReport?.safeToReplace===true?guardReport:await assertBootstrapReplaceSafe();
  if(!verified?.safeToReplace)throw Object.assign(Error('رفض تنظيف البيانات المحلية بدون فحص اعتماد ناجح.'),{code:'LOCAL_ADOPTION_REQUIRED',adoption:verified||null});
  const db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId);
  if(verified.company_id!==company_id||verified.workspace!==workspace)throw Error('فحص الاستبدال لا يطابق الشركة الحالية');
  const keep=new Set(keepConfiguration?['companies','company_settings','booking_packages','plans','company_subscriptions']:[]);
  const stores=TABLES.filter(t=>!DEVICE_ONLY_TABLES.has(t)&&!keep.has(t));
  await serialWrite(()=>new Promise((resolve,reject)=>{const tx=db.transaction(catalogGuardScope(stores),'readwrite');let guardFailure=null;guardedCatalogLegacyWrite(tx,company_id,workspace,()=>{for(const name of stores){const st=tx.objectStore(name),idx=st.index('company_id'),req=idx.openCursor(IDBKeyRange.only(company_id));req.onsuccess=()=>{const c=req.result;if(!c)return;c.delete();c.continue();};req.onerror=()=>tx.abort();}},error=>{guardFailure=error;});tx.oncomplete=resolve;tx.onabort=()=>reject(guardFailure||tx.error||Error('تعذر تنظيف بيانات الشركة قبل Bootstrap'));tx.onerror=()=>{};}));
  return true;
 }
 async function identityAudit(){
  const db=await open(),company_id=await uuidFor('companies',owner().companyId),issues=[],tables={};
  const inspect=[...new Set([...ADOPTION_TABLES,'companies','users','company_settings'])].filter(t=>db.objectStoreNames.contains(t));
  const rowsByTable={};
  for(const table of inspect){const store=db.transaction(table,'readonly').objectStore(table);let rows=[];
   if(store.indexNames.contains('company_id'))rows=await once(store.index('company_id').getAll(company_id)).catch(()=>[]);
   else if(table==='companies'){const one=await once(store.get(company_id)).catch(()=>null);rows=one?[one]:[];}
   rowsByTable[table]=rows;const legacyOwners=new Map(),numberOwners=new Map();let invalid=0,duplicateLegacy=0,duplicateBusiness=0;
   for(const row of rows){const id=String(row?.id||'');// These two historical local identifier formats are stable persisted references.
    // Do not mutate existing message identifiers or natural-key alert rules during diagnosis.
    const legacyMessageId=table==='sms_messages'&&/^msg-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
    const alertNaturalKey=table==='alert_rules'&&id===company_id+':default-reminders';
    if(CANONICAL_ID_TABLES.has(table)&&!isCanonicalUuid(id)&&!legacyMessageId&&!alertNaturalKey){invalid++;issues.push({type:'invalid-id',table,id});}
    if(row?.legacy_id!=null){const key=String(row.legacy_id),previous=legacyOwners.get(key);if(previous&&previous!==id){duplicateLegacy++;issues.push({type:'duplicate-legacy-identity',table,legacy_id:key,ids:[previous,id]});}else if(key)legacyOwners.set(key,id);}
    for(const field of UNIQUE_BUSINESS_FIELDS[table]||[]){const number=businessNumber(row[field]);if(!number)continue;
     const key=field+'|'+number,previous=numberOwners.get(key);
     if(previous&&previous!==id){duplicateBusiness++;issues.push({type:'duplicate-business-number',table,field,number,ids:[previous,id]});}
     else numberOwners.set(key,id);
    }
   }
   tables[table]={rows:rows.length,invalid_id:invalid,duplicate_legacy_identity:duplicateLegacy,duplicate_business_number:duplicateBusiness};
  }
  const ids=table=>new Set((rowsByTable[table]||[]).map(r=>String(r.id||'')));
  const bookingIds=ids('bookings'),customerIds=ids('customers'),packageIds=ids('booking_packages'),paymentIds=ids('payments');
  for(const row of rowsByTable.bookings||[]){if(row.customer_id&&!customerIds.has(String(row.customer_id)))issues.push({type:'orphan-reference',table:'bookings',id:row.id,field:'customer_id',target:String(row.customer_id)});}
  for(const row of rowsByTable.payments||[]){if(row.booking_id&&!bookingIds.has(String(row.booking_id)))issues.push({type:'orphan-reference',table:'payments',id:row.id,field:'booking_id',target:String(row.booking_id)});if(row.customer_id&&!customerIds.has(String(row.customer_id)))issues.push({type:'orphan-reference',table:'payments',id:row.id,field:'customer_id',target:String(row.customer_id)});}
  for(const row of rowsByTable.payment_audit||[]){if(row.payment_id&&!paymentIds.has(String(row.payment_id)))issues.push({type:'orphan-reference',table:'payment_audit',id:row.id,field:'payment_id',target:String(row.payment_id)});}
  for(const row of rowsByTable.booking_audit||[]){if(row.booking_id&&!bookingIds.has(String(row.booking_id)))issues.push({type:'historical-orphan-audit',table:'booking_audit',id:row.id,field:'booking_id',target:String(row.booking_id)});}
  // تحذير الأثر التاريخي لا يُساوي تلف السند؛ بقية مخالفات الهوية مانعة للاعتماد.
  const warnings=issues.filter(x=>x.type==='historical-orphan-audit');
  const blockingIssues=issues.filter(x=>x.type!=='historical-orphan-audit');
  // An audit reference missing from the currently loaded working set is not
  // proof the payment never existed: it may be archived, reversed or deleted.
  // Never fabricate payments, delete immutable audit history or declare healthy
  // until the original server/archive can be checked.
  const auditReferencesRequiringServerReview=issues.filter(x=>['payment_audit','booking_audit'].includes(x.table)&&['orphan-reference','historical-orphan-audit'].includes(x.type)).map(x=>({...x,verification:'requires-server-archive-review',automaticRepair:false}));
  return {contract_version:IDENTITY_CONTRACT_VERSION,company_id,tables,issues,warnings,blockingIssues,auditReferencesRequiringServerReview,healthy:blockingIssues.length===0,checked_at:now()};
 }
 // RC183: observability registry; does not participate in sync writes or schema upgrades.
 const ENTITY_REGISTRY=Object.freeze(Object.fromEntries([
  ['products','الأصناف',['company_id']],['addons','الإضافات',['company_id']],
  ['booking_items','تفاصيل الحجوزات',['company_id','company_booking','company_product','company_addon']]
 ].map(([table,label,indexes])=>[table,Object.freeze({table,label,indexes:Object.freeze(indexes),transport:'catalog_delta'})])));
 function catalogInventorySummary(rows){
  const out={total:rows.length,active:0,disabled:0,deleted:0};
  for(const r of rows){if(r.deleted||r.deleted_at)out.deleted++;else if(r.enabled===true)out.active++;else out.disabled++;}return out;
 }
 async function exportOperationalCatalog(){
  const s={...owner()},company=await uuidFor('companies',s.companyId),db=await open(),names=['products','addons'];
  const same=()=>{const n=scope();return n?.companyId===s.companyId&&n?.userId===s.userId&&n?.sessionId===s.sessionId&&window.OzanPermissions?.can?.('exports.read')===true;};
  if(!same())throw Error('CATALOG_EXPORT_SCOPE_OR_PERMISSION');
  const tx=db.transaction(names,'readonly');const done=new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error||Error('CATALOG_EXPORT_ABORTED'));tx.onerror=()=>{};});done.catch(()=>{});
  try{const records=await Promise.all(names.map(t=>once(tx.objectStore(t).index('company_id').getAll(company))));await done;if(!same()||records.some(rows=>rows.some(r=>r.company_id!==company)))throw Error('CATALOG_EXPORT_SCOPE_OR_PERMISSION');
   const fields={products:['id','catalog_no','name','enabled','category_id','currency','unit','regular_price_minor','season_price_minor','daily_booking_limit','description','icon'],addons:['id','catalog_no','name','enabled','currency','price_minor','icon']};
   return {schema:'myfnt-operational-catalog-v1',company_id:company,exported_at:now(),restorable_backup:false,scope:'non_deleted_local_catalog',counts:Object.fromEntries(names.map((t,i)=>[t,catalogInventorySummary(records[i])])),tables:Object.fromEntries(names.map((t,i)=>[t,records[i].filter(r=>!r.deleted&&!r.deleted_at).map(r=>Object.fromEntries(fields[t].filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]])))]))};
  }catch(e){try{tx.abort();}catch{}try{await done;}catch{}throw e;}
 }
 async function catalogAudit({metadataOnly=false}={}){
  const s={...owner()},company=await uuidFor('companies',s.companyId),workspace=s.companyId+':'+s.userId,db=await open(),limit=metadataOnly?0:2000;
  const same=()=>{const n=owner();return n.companyId===s.companyId&&n.userId===s.userId&&n.sessionId===s.sessionId;};
  if(!same())throw Error('CATALOG_SCOPE_CHANGED');
  const names=Object.keys(ENTITY_REGISTRY),tx=db.transaction([...names,'bookings','local_meta'],'readonly');
  const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('CATALOG_AUDIT_ABORT'));tx.onerror=()=>{};});
  const get=(t,k)=>once(tx.objectStore(t).get(k)), idx=t=>tx.objectStore(t).index('company_id');
  try{
   const [products,addons,detailCount]=await Promise.all([once(idx('products').getAll(company)),once(idx('addons').getAll(company)),once(idx('booking_items').count(company))]);
   const inventory={products:catalogInventorySummary(products),addons:catalogInventorySummary(addons)};
   const counts={products:inventory.products.total,addons:inventory.addons.total,booking_items:detailCount};
   const issues=[];for(const t of names){const store=tx.objectStore(t);for(const i of ENTITY_REGISTRY[t].indexes)if(!store.indexNames.contains(i))issues.push({table:t,code:'INDEX_MISSING',index:i});}
   const [items,cursor,review,epoch]=await Promise.all([once(idx('booking_items').getAll(company,limit+1)),get('local_meta','catalog_pull_cursor:v1:'+workspace),get('local_meta','catalog_pull_review:v1:'+workspace),get('local_meta','catalog_epoch:v1:'+s.companyId)]);
   const sample=items.slice(0,limit),refs=new Map();
   for(const row of sample){if(row.deleted)continue;for(const [t,k] of [['bookings',row.booking_id],[row.item_type==='product'?'products':'addons',row.item_type==='product'?row.product_id:row.addon_id]])if(k&&!refs.has(t+'|'+k))refs.set(t+'|'+k,get(t,k));}
   await Promise.all([...refs].map(async ([k,v])=>refs.set(k,await v)));
   const errors={booking:0,reference:0,relation:0,currency:0,amount:0};const popularity=new Map();let activeDetails=0;
   for(const row of sample){if(row.deleted)continue;activeDetails++;
    const kind=row.item_type,t=kind==='product'?'products':'addons',id=kind==='product'?row.product_id:row.addon_id;
    const b=refs.get('bookings|'+row.booking_id),r=refs.get(t+'|'+id);
    if(!b||b.company_id!==company)errors.booking++;
    if(!r||r.company_id!==company)errors.reference++;
    if(!['product','addon'].includes(kind)||!id||(kind==='product'?row.addon_id:row.product_id))errors.relation++;
    if(b&&b.currency!==row.currency)errors.currency++;
    const q=Number(row.quantity),price=Number(row.unit_price_minor),total=Number(row.total_minor);
    const decimal=String(row.quantity??'');let amountOk=false;if(/^\d{1,6}(\.\d{1,3})?$/.test(decimal)&&Number.isSafeInteger(price)&&price>=0&&Number.isSafeInteger(total)&&total>=0){const [whole,frac='']=decimal.split('.'),milli=BigInt(whole)*1000n+BigInt(frac.padEnd(3,'0'));amountOk=milli>0n&&(BigInt(price)*milli+500n)/1000n===BigInt(total);}if(!amountOk)errors.amount++;
    if(id&&b&&!b.deleted&&b.company_id===company&&r&&r.company_id===company&&!r.deleted&&!r.deleted_at&&r.enabled===true&&['product','addon'].includes(kind)){const key=t+'|'+id;let x=popularity.get(key);if(!x){x={table:t,name:String(r.name||row.name_snapshot||'').slice(0,180),bookings:new Set(),quantity:0};popularity.set(key,x);}x.bookings.add(row.booking_id);x.quantity+=Number.isFinite(q)?q:0;}
   }
   const top={};for(const t of ['products','addons'])top[t]=[...popularity.values()].filter(x=>x.table===t).map(x=>({name:x.name,bookings:x.bookings.size,quantity:x.quantity})).sort((a,b)=>b.bookings-a.bookings||b.quantity-a.quantity).slice(0,5);
   await done;if(!same())throw Error('CATALOG_SCOPE_CHANGED');
   const truncated=items.length>limit;const cursorValue=cursor?.value??null;const cursorValid=cursorValue===null||typeof cursorValue==='string'&&/^\d+$/.test(cursorValue);if(!cursorValid)issues.push({table:'local_meta',code:'INVALID_CATALOG_CURSOR'});
   return {counts,inventory,metadataOnly,checkedItems:sample.length,activeDetails,truncated,limit,issues,errors,ok:metadataOnly?null:!truncated&&!issues.length&&!Object.values(errors).some(Boolean),cursor:cursorValid?cursorValue:null,reviewPresent:!!review?.value,epochPresent:typeof epoch?.value==='string'&&/^[a-f0-9]{64}$/.test(epoch.value),top,scope:'current_company_local',checkedAt:now()};
  }catch(e){try{tx.abort();}catch(_){}try{await done;}catch(_){}throw e;}
 }
 async function stats(){const db=await open(),s=owner();const company_id=await uuidFor('companies',s.companyId);
  const names=['companies','booking_packages','customers','bookings','payments','payment_audit','alert_rules','sms_approvals','entity_tombstones','sync_conflicts',...Object.keys(ENTITY_REGISTRY)];
  const out=await new Promise((resolve,reject)=>{
   const tx=db.transaction(names,'readonly'),counts={};
   for(const table of names){
    const req=tx.objectStore(table).index('company_id').count(company_id);
    req.onsuccess=()=>{counts[table]=req.result;};
   }
   tx.oncomplete=()=>resolve(counts);
   tx.onabort=()=>reject(tx.error||Error('تعذر قراءة إحصائيات التخزين'));
  });
  const check=()=>{const c=scope();if(c?.companyId!==s.companyId||c?.userId!==s.userId||c?.sessionId!==s.sessionId)throw Error('STATS_SCOPE_CHANGED');};check();out.sync_queue=(await queueStateCounts()).total;check();return out;
 }

 async function authorityAudit(){
  const durable=await stats(),cache={
   bookings:Array.isArray(state?.bookings)?state.bookings.length:0,
   customers:Array.isArray(state?.customers)?state.customers.length:0,
   payments:Array.isArray(state?.receipts)?state.receipts.length:0,
   booking_packages:Array.isArray(state?.packages)?state.packages.length:0
  };
  const differences=[],violations=[];
  for(const [table,count] of Object.entries(cache)){
   const cacheCount=Number(count),durableCount=Number(durable?.[table]||0);
   if(cacheCount!==durableCount)differences.push({table,cache:cacheCount,durable:durableCount,kind:cacheCount<durableCount?'cache-subset':'cache-ahead'});
   // Lazy Hydration intentionally keeps only a working subset in RAM. The unsafe state is
   // the reverse: RAM contains rows that do not exist in the canonical durable store.
   if(cacheCount>durableCount)violations.push({table,cache:cacheCount,durable:durableCount,kind:'cache-ahead'});
  }
  return {healthy:violations.length===0,authority:'indexeddb',cacheRole:'ui-compatibility-subset',lazy:Boolean(window.MyfntDomainRuntime?.lazy),cache,durable,differences,violations,bulkStateWrites:'explicit-reason-only'};
 }
 async function exportRows(){const db=await open(),company_id=await uuidFor('companies',owner().companyId);
   // One consistent read transaction; include tombstones so a diagnostic export preserves delete intent.
   const exportStores=[...TABLES,'entity_tombstones'];
   const tables=await new Promise((resolve,reject)=>{
    const tx=db.transaction(exportStores,'readonly'),result={};
    for(const name of exportStores){
     const req=tx.objectStore(name).index('company_id').getAll(company_id);
     req.onsuccess=()=>{
      // Empty tables are part of the snapshot: restoring them must clear stale rows.
      result[name]=(req.result||[]).map(({fingerprint,...row})=>row);
     };
    }
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error||Error('تعذر تصدير بيانات الجداول المحلية'));
   });
   return {schema:'myfnt-unified-local-v3.1',company_id,owner_workspace:getWorkspace(),
     exported_at:now(),WARNING:'ملف حساس يحتوي بيانات عملاء؛ ليس ترخيصًا للرفع أو للاستعادة عبر شركة أخرى.',tables};
 }
 // Read-only release gate: verify the exact store/index inventory and financial graph.
 // Can be invoked after signing in, before entering the first real booking.
 // فحص قراءة فقط: جميع الجداول والفهارس والقيم المالية قبل الاعتماد الإنتاجي.
 // نفس تعريف الفهارس مستخدم في إنشاء قاعدة البيانات؛ لا توجد قائمتان متعارضتان.
 async function databaseIntegrityAudit(){
  const db=await open(),indexIssues=[];
  for(const table of EXPECTED_STORES){
   if(!db.objectStoreNames.contains(table)){indexIssues.push(table+': missing store');continue;}
   const store=db.transaction(table,'readonly').objectStore(table);
   for(const [name,path,unique=false] of expectedIndexesFor(table)){
    if(!store.indexNames.contains(name)){indexIssues.push(table+'.'+name+': missing');continue;}
    const index=store.index(name);
    if(JSON.stringify(index.keyPath)!==JSON.stringify(path)||Boolean(index.unique)!==Boolean(unique))
     indexIssues.push(table+'.'+name+': incompatible path/uniqueness');
   }
  }
  if(indexIssues.length)throw Error('عدم تطابق فهارس IndexedDB: '+indexIssues.join('، '));
  const snap=await exportRows(),tables=snap.tables;
  if(!window.MyfntCashboxSnapshotVerifier?.validate)throw Error('محرك فحص العلاقات المالية غير محمل');
  // RC86/87 — سجل تاريخي بلا حجز يعطي تحذيرًا، ولا يخفي فقدان سند أو فساد رصيد.
  const financial=window.MyfntCashboxSnapshotVerifier.validate(tables,{historicalAuditMode:'preserve'});
  for(const table of ['customers','bookings','payments']){
   const source=tables[table]||[];
   assertBatchBusinessNumbers(source.map(row=>({...row,table})));
   for(const row of source)assertCoreRow(table,row);
  }
  const companySettings=tables.company_settings||[];
  for(const row of companySettings){
   for(const field of ['season_start_mmdd','season_end_mmdd']){
    const value=String(row[field]||'');
    if(!/^\d{2}-\d{2}$/.test(value)||!validDay('2024-'+value))throw Error('حدود الموسم غير صالحة: '+field);
   }
   if(!VALID_CURRENCIES.has(row.currency))throw Error('عملة إعدادات الشركة غير صالحة');
   if(row.local_version!=null&&(!Number.isSafeInteger(row.local_version)||row.local_version<0))throw Error('إصدار إعدادات غير صالح');
  }
  for(const row of tables.booking_packages||[]){
   for(const field of ['regular_price_minor','season_price_minor','default_deposit_minor'])
    if(row[field]!=null&&!isMinor(row[field]))throw Error('مبلغ باقة غير صالح: '+field);
   if(!Number.isSafeInteger(Number(row.package_version))||Number(row.package_version)<1)throw Error('إصدار باقة غير صالح');
  }
  const warnings=financial?.auditWarnings||[];
  return {healthy:true,db:NAME,version:VERSION,domainStores:TABLES.length,runtimeStores:RUNTIME_STORES.length,
   indexesChecked:EXPECTED_STORES.reduce((n,t)=>n+expectedIndexesFor(t).length,0),
   uniqueIndexesChecked:EXPECTED_STORES.reduce((n,t)=>n+expectedIndexesFor(t).filter(x=>x[2]===true).length,0),
   counts:Object.fromEntries(TABLES.map(t=>[t,tables[t]?.length||0])),financialGraph:'verified',
   historicalAuditWarnings:warnings.length,historicalAuditSample:warnings.slice(0,10)};
 }
 // RC119: use the same guard stores inside preview and commit transactions.
 const backupGuardSources=[['sync_queue','workspace'],['sync_conflicts','company_id'],['outbox','workspace'],['entity_tombstones','company_id']];
 function backupGuardCounts(found){
  const queue=(found.sync_queue||[]).filter(x=>!SYNC_TERMINAL.has(String(x.status||'')));
  const conflicts=(found.sync_conflicts||[]).filter(x=>!['resolved','closed','dismissed','dismissed_user','resolved_remote','resolved_local','resolved_obsolete','resolved_server_receipt'].includes(String(x.status||'')));
  const outbox=(found.outbox||[]).filter(x=>!['sent','done','cancelled','delivered'].includes(String(x.status||'')));
  const tombstones=(found.entity_tombstones||[]).filter(x=>x.remote_required===true&&!x.synced_at);
  const counts={queue:queue.length,conflicts:conflicts.length,outbox:outbox.length,tombstones:tombstones.length};
  return {safe:Object.values(counts).every(v=>v===0),counts};
 }
 async function backupGuardInTransaction(tx,workspace,company_id){
  const result=Object.fromEntries(await Promise.all(backupGuardSources.map(async ([name,field])=>[name,await once(tx.objectStore(name).index(field).getAll(field==='workspace'?workspace:company_id))])));
  return backupGuardCounts(result);
 }
 async function backupRestoreGuard(){
  const workspace=getWorkspace(),db=await open(),company_id=await uuidFor('companies',owner().companyId);
  if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء فحص الاستعادة');
  const result=await backupGuardInTransaction(db.transaction(backupGuardSources.map(x=>x[0]),'readonly'),workspace,company_id);
  if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء فحص الاستعادة');
  return result;
 }
 async function assertBackupRestoreSafe(){const result=await backupRestoreGuard();if(!result.safe){const err=Error('الاستعادة موقوفة: توجد عمليات معلقة أو تعارضات لم تُحسم. لن تُمس البيانات الحالية.');err.code='MYFNT_RESTORE_PENDING_OPERATIONS';err.counts=result.counts;throw err;}return result;}
 // A local-only demo may contain legacy commands generated by old builds in mock mode.
 // Snapshot export captures their committed domain rows; commands never reached any server.
 // Never waive conflicts, pending outbox messages, or remote tombstones, and NEVER waive the restore guard.
 async function assertBackupExportSafe(){const result=await backupRestoreGuard();if(result.safe)return result;
  const session=window.OzanScope?.read?.(),mock=window.OzanApi?.config?.mode==='mock';
  if(mock&&session?.demo===true&&!result.counts.conflicts&&!result.counts.outbox&&!result.counts.tombstones)
   return {...result,safe:true,legacyMockQueueExcluded:result.counts.queue};
  const err=Error('توجد عمليات معلقة أو تعارضات قد تجعل النسخة غير مكتملة؛ لم يتم إنشاء الملف.');err.code='MYFNT_BACKUP_PENDING_OPERATIONS';err.counts=result.counts;throw err;
 }
 async function restoreBackupTables(input){
  await assertBackupRestoreSafe();
  const workspace=getWorkspace();
  const tables=input&&typeof input==='object'?Object.fromEntries(Object.entries(input).map(([k,v])=>[k,Array.isArray(v)?v.map(item=>canonicalRow(k,clone(item))):v])):{};const db=await open(),company_id=await uuidFor('companies',owner().companyId);
  const blocked=new Set(['users','plans','company_subscriptions','notifications','notification_jobs','error_logs','sync_conflicts','company_backups']);
  // Only the canonical schema is accepted; any retired/unknown table fails closed.
  const required=['bookings','payments','customers','cashbox_controls','booking_audit','payment_audit'];
  for(const name of required)if(!Array.isArray(tables[name]))throw Error('النسخة لا تحتوي جدول '+name+'؛ أُوقفت الاستعادة قبل أي تعديل');
  const unknown=Object.keys(tables).filter(name=>!TABLES.includes(name)&&name!=='entity_tombstones');
  if(unknown.length)throw Error('النسخة تحتوي جداول غير معروفة: '+unknown.join(', '));
  const names=Object.keys(tables).filter(name=>TABLES.includes(name)&&!blocked.has(name)&&db.objectStoreNames.contains(name)&&Array.isArray(tables[name]));
  if(!names.length)throw Error('لا توجد جداول صالحة للاستعادة');
  // Restoring an older archive that omits an audit store MUST NOT leave
  // receipts/history from the current dataset attached to the new bookings.
  // An omitted empty store is backward compatible; an omitted populated one
  // is rejected before the first destructive write, never silently retained.
  for(const name of ['booking_audit','payment_audit']){
    if(Array.isArray(tables[name]))continue;
    const count=await once(db.transaction(name,'readonly').objectStore(name).index('company_id').count(company_id));
    if(count>0)throw Error('النسخة لا تتضمن جدول '+name+' الموجود فيه سجل مراجعات سابق؛ أُوقفت الاستعادة حتى لا تختلط تواريخ وسندات نسختين');
  }
  // Opening and physical-count evidence must never survive a restore of older
  // financial rows silently. Reject unsafe older archives before writing anything.
  if(!Array.isArray(tables.cashbox_controls)){
    const count=await once(db.transaction('cashbox_controls','readonly').objectStore('cashbox_controls').index('company_id').count(company_id));
    if(count>0)throw Error('هذه النسخة قديمة ولا تحتوي سجل الرصيد الافتتاحي والجرد الحالي. صدّر نسخة حديثة قبل الاستعادة؛ لا يمكن تجاهل سجلات الجرد.');
  }else{
    const openingCurrencies=new Set(),closedDays=new Set(),ids=new Set(),closes=new Map(),reopened=new Set();
    const validDay=value=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||'')))return false;const d=new Date(value+'T00:00:00Z');return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;};
    for(const row of tables.cashbox_controls){
      if(!row||!['opening','count','close','reopen'].includes(row.kind)||!['YER','SAR','USD'].includes(row.currency)||!validDay(row.effective_date)||!Number.isSafeInteger(row.amount_minor)||row.amount_minor<0||!row.id||ids.has(row.id))throw Error('سجل رصيد افتتاحي أو جرد غير صالح داخل النسخة');
      ids.add(row.id);
      if(row.kind==='close'){const key=row.currency+'|'+row.effective_date;if(closedDays.has(key))throw Error('النسخة تحتوي إغلاق صندوق مكررًا لنفس اليوم والعملة');closedDays.add(key);closes.set(String(row.id),row);}
      if(row.kind==='opening'){if(openingCurrencies.has(row.currency)||row.expected_minor!=null||row.difference_minor!=null)throw Error('النسخة تحتوي رصيدًا افتتاحيًا مكررًا أو غير سليم');openingCurrencies.add(row.currency);}
      else if(row.kind==='reopen'){if(row.amount_minor!==0||row.expected_minor!=null||row.difference_minor!=null||!row.close_id||String(row.reason||'').trim().length<10||reopened.has(row.close_id))throw Error('بيانات إعادة فتح الفترة غير صحيحة');reopened.add(row.close_id);}
      else if(!Number.isSafeInteger(row.expected_minor)||!Number.isSafeInteger(row.difference_minor)||row.amount_minor-row.expected_minor!==row.difference_minor)throw Error('فرق جرد غير متطابق داخل النسخة؛ أُوقفت الاستعادة');
    }
    for(const row of tables.cashbox_controls){if(row.kind!=='reopen')continue;const close=closes.get(String(row.close_id));if(!close||close.currency!==row.currency||close.effective_date!==row.effective_date||String(row.created_at||'')<String(close.created_at||''))throw Error('إعادة فتح غير مرتبطة بإغلاق أصلي صحيح');}
  }
  if(!window.MyfntCashboxSnapshotVerifier?.validate)throw Error('محرك مطابقة النسخة المالية غير متاح؛ أُوقفت الاستعادة');
  window.MyfntCashboxSnapshotVerifier.validate(tables);
  // A restored archive might predate persisted movement checkpoints, or contain
  // checkpoints computed before a historical correction. Rebuild all of them
  // from authoritative movements + opening evidence BEFORE the atomic restore.
  // This reconstruction is also the expected read-back data for verification.
  if(Array.isArray(tables.payments)&&Array.isArray(tables.cashbox_controls)){
    const openings=new Map();
    for(const row of tables.cashbox_controls){
      if(row.kind==='opening')openings.set(String(row.company_id)+'|'+row.currency,row);
    }
    const groups=new Map();
    for(const row of tables.payments){
      const key=String(row.company_id)+'|'+row.currency;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
    const stamp=now();
    for(const [key,group] of groups){
      group.sort((a,b)=>String(a.posted_at||'').localeCompare(String(b.posted_at||''))||
        compareMovementReferences(a.movement_no,b.movement_no)||String(a.id).localeCompare(String(b.id)));
      const opening=openings.get(key);let ledger=Number(opening?.amount_minor||0),cash=ledger;
      if(!Number.isSafeInteger(ledger))throw Error('رصيد افتتاحي غير صالح في النسخة المستعادة');
      for(const r of group){
        const date=String(r.posted_at||'').slice(0,10);
        const active=!['reversed','voided'].includes(r.status);
        const delta=(!active||(opening&&date<opening.effective_date))?0:
          (window.MyfntSecurityDepositPolicy?.cashDeltaMinor?.(r)??
            (r.tag_code==='security_forfeit'?0:(r.direction==='out'?-1:1)*Number(r.amount_minor||0)));
        if(!Number.isSafeInteger(delta))throw Error('حركة مالية غير صالحة في النسخة المستعادة');
        ledger+=delta;if(r.payment_method==='cash')cash+=delta;
        if(!Number.isSafeInteger(ledger)||!Number.isSafeInteger(cash))throw Error('رصيد النسخة يتجاوز الدقة المالية');
        r.balance_after_minor=ledger;r.cash_after_minor=cash;
        r.balance_calculated_at=stamp;
      }
    }
  }
  let rows=0;
  // Preflight ID, ownership and business references BEFORE any destructive write.
  // A duplicate/missing key in the last table must not corrupt previous tables.
  for(const name of names){const ids=new Set();for(const row of tables[name]){
   if(!row||String(row.company_id||'')!==String(company_id))throw Error(`جدول ${name} يحتوي سجلًا لا يخص الشركة الحالية`);
   if(row.id===null||row.id===undefined||String(row.id).trim()===''||ids.has(String(row.id)))
    throw Error(`النسخة تحتوي معرّفات مفقودة أو مكررة في ${name}`);
   ids.add(String(row.id));
  }}
  assertBatchBusinessNumbers([...['customers','bookings','payments'].flatMap(table=>Array.isArray(tables[table])?tables[table].map(row=>({...row,table})):[])]);
  for(const name of ['customers','bookings','payments'])for(const row of tables[name])assertCoreRow(name,row);
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(catalogGuardScope(names),'readwrite');let remaining=names.length,guardFailure=null;
   const doneOne=()=>{remaining--;if(remaining===0){} };
   guardedCatalogLegacyWrite(tx,company_id,workspace,()=>{for(const name of names){const store=tx.objectStore(name),source=tables[name].map(item=>{const row=clone(item);row.fingerprint=withFingerprint({...row,table:name}).fingerprint;return row;}),idx=store.index('company_id'),cursor=idx.openCursor(IDBKeyRange.only(company_id));
    cursor.onsuccess=()=>{const c=cursor.result;if(c){c.delete();c.continue();return;}for(const row of source){store.put(row);rows++;}doneOne();};
    cursor.onerror=()=>tx.abort();
   }},error=>{guardFailure=error;});
   tx.oncomplete=()=>resolve(true);tx.onabort=()=>reject(guardFailure||tx.error||Error('تعذر استعادة الجداول الدائمة من النسخة'));tx.onerror=()=>{};
  }));
  // Read-after-write verification: successful transaction completion is not proof that
  // the restored logical dataset matches the requested archive. A mismatch rejects
  // the restore so the caller can roll back both IndexedDB and the UI cache.
  const stableJson=value=>{
   const canonical=x=>{
    if(Array.isArray(x))return x.map(canonical);
    if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
    return x;
   };
   return JSON.stringify(canonical(value));
  };
  for(const name of names){
   const expected=tables[name],ids=new Set();
   for(const row of expected)ids.add(String(row.id)); // Already validated before the write transaction.
   const tx=db.transaction(name,'readonly');
   const actual=await once(tx.objectStore(name).index('company_id').getAll(company_id));
   if(actual.length!==expected.length)throw Error(`فشل التحقق بعد الاستعادة: عدد سجلات ${name} غير مطابق`);
   const byId=new Map(actual.map(row=>[String(row.id),row]));
   for(const row of expected){
    const stored=byId.get(String(row.id));
    // Export intentionally excludes derived fingerprints. Verify logical data
    // separately, and require the restored fingerprint to match the data that
    // the regular saveBatch writer will compare after the next hydration.
    const stripFingerprint=record=>{const {fingerprint,...data}=record;return data;};
    if(!stored||stableJson(stripFingerprint(stored))!==stableJson(stripFingerprint(row))||
       stored.fingerprint!==withFingerprint({...stored,table:name}).fingerprint)
      throw Error(`فشل التحقق بعد الاستعادة: بيانات ${name} أو بصمة التغيير غير مطابقة`);
   }
  }
  document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('backup-durable-restore');
  return {tables:names.length,rows};
 }
 // Safe, non-destructive restore: preflight first; all additions in one IndexedDB transaction.
 // No deletions, no overwrites, no sync queue, and no schema upgrade.
 const SAFE_MERGE_TABLES=new Set(['companies','company_settings','booking_packages','booking_types','customers','bookings','payments','cashbox_controls','booking_audit','payment_audit','sms_templates','sms_messages','alert_rules','support_tickets','calendar_blocks','sms_approvals']);
 const sameBackupRow=(a,b)=>{
  const normalize=v=>{if(Array.isArray(v))return v.map(normalize);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).filter(k=>!['fingerprint','table'].includes(k)).sort().map(k=>[k,normalize(v[k])]));return v;};
  return JSON.stringify(normalize(a))===JSON.stringify(normalize(b));
 };
 async function safeMergeBackupTables(incoming,{commit=false,expectedToken=null}={}){
  const workspace=getWorkspace(),db=await open(),company_id=await uuidFor('companies',owner().companyId);
  if(getWorkspace()!==workspace)throw Error('تغير الحساب قبل الدمج');
  if(!incoming||typeof incoming!=='object')throw Error('ملف النسخة لا يحتوي جداول معتمدة');
  const names=Object.keys(incoming).filter(k=>Array.isArray(incoming[k])&&SAFE_MERGE_TABLES.has(k)&&db.objectStoreNames.contains(k));
  const required=['companies','company_settings','booking_packages','customers','bookings','payments','cashbox_controls','booking_audit','payment_audit'];
  for(const k of required)if(!names.includes(k))throw Error('النسخة لا تحتوي الجدول المطلوب '+k);
  if(Object.keys(incoming).some(k=>!SAFE_MERGE_TABLES.has(k)))throw Error('النسخة تحتوي جدولًا خارج عقد الدمج الآمن');
  const tx=db.transaction([...new Set([...names,...backupGuardSources.map(x=>x[0])])],commit?'readwrite':'readonly');
  const before=Object.create(null),toAdd=Object.create(null),report={},conflicts=[];
  const getAll=store=>new Promise((resolve,reject)=>{const req=store.getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});
  try{
   const guard=await backupGuardInTransaction(tx,workspace,company_id);
   if(!guard.safe)throw Error('الاستعادة موقوفة: توجد عمليات معلقة أو تعارضات لم تحسم');
   if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء الدمج');
   for(const name of names){
    const all=await getAll(tx.objectStore(name));
    const rows=all.filter(r=>r.company_id===company_id||(name==='companies'&&r.id===company_id));
    const byId=new Map(rows.map(r=>[String(r.id),r]));before[name]=rows;toAdd[name]=[];
    const seen=new Set();let equal=0;
    for(const raw of incoming[name]){
     if(!raw||typeof raw!=='object'||!raw.id||seen.has(String(raw.id)))throw Error('معرف مفقود أو مكرر في '+name);
     seen.add(String(raw.id));
     const row=canonicalRow(name,raw);
     if((name==='companies'&&row.id!==company_id)||(name!=='companies'&&row.company_id!==company_id))throw Error('اختلاف معرف الشركة داخل '+name);
     const previous=byId.get(String(row.id));
     if(previous){if(sameBackupRow(previous,row))equal++;else conflicts.push({table:name,id:String(row.id),reason:'existing_record_differs'});}
     else{if(['customers','bookings','payments'].includes(name))assertCoreRow(name,row);toAdd[name].push(row);}
    }
    report[name]={equal,new:toAdd[name].length,localOnly:rows.filter(r=>!seen.has(String(r.id))).length,conflicts:conflicts.filter(c=>c.table===name).length};
   }
   // Protect all financial relationships in the combined graph, before any additions.
   const merged=name=>[...(before[name]||[]),...(toAdd[name]||[])];
   const customers=new Map(merged('customers').map(r=>[String(r.id),r]));
   const bookings=new Map(merged('bookings').map(r=>[String(r.id),r]));
   for(const b of bookings.values())if(!customers.has(String(b.customer_id)))conflicts.push({table:'bookings',id:b.id,reason:'missing_customer'});
   for(const r of merged('payments')){
    if(r.customer_id&&!customers.has(String(r.customer_id)))conflicts.push({table:'payments',id:r.id,reason:'missing_customer'});
    if(r.booking_id){const b=bookings.get(String(r.booking_id));if(!b||r.customer_id&&b.customer_id!==r.customer_id)conflicts.push({table:'payments',id:r.id,reason:'booking_customer_mismatch'});}
   }
   // Unique human-visible references must remain unique across local + incoming rows.
   for(const [name,keys] of [['customers',['customer_no','customer_no_key']],['bookings',['booking_no','booking_no_key']],['payments',['receipt_no','receipt_no_key']]]){
    const used=new Map();for(const row of merged(name)){
     const value=keys.map(k=>row[k]).find(v=>v!=null&&String(v).trim());if(!value)continue;
     const number=String(value).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).trim();
     if(used.has(number)&&used.get(number)!==row.id)conflicts.push({table:name,id:row.id,reason:'duplicate_business_number'});
     used.set(number,row.id);
    }
   }
   // Keep audit and package linkage complete; never import orphan records.
   const packages=new Set(merged('booking_packages').map(r=>String(r.id)));
   for(const b of merged('bookings'))if(b.package_id&&!packages.has(String(b.package_id)))conflicts.push({table:'bookings',id:b.id,reason:'missing_package'});
   const historicalAuditWarnings=[];
   const existingHistoricalAuditIds=new Set((before.booking_audit||[]).map(r=>String(r.id)));
   for(const [name,target] of [['booking_audit',bookings],['payment_audit',new Map(merged('payments').map(r=>[String(r.id),r]))]]){
    for(const row of merged(name)){
     const foreign=name==='booking_audit'?(row.booking_id||row.entity_id):(row.payment_id||row.entity_id);
     if(!foreign||target.has(String(foreign)))continue;
     // RC87: بيانات التاريخ الموجودة أصلًا على الجهاز لا يجب أن توقف دمجًا سليماً.
     // السماح محصور بمراجعة حجز موجودة محليًا قبل الدمج؛ أي مراجعة وافدة يتيمة
     // أو مراجعة سند يتيم تبقى تعارضًا مانعًا ولا ينشأ سجل وهمي لإرضائها.
     const isExistingHistorical=name==='booking_audit'&&existingHistoricalAuditIds.has(String(row.id))&&
      String(row.company_id)===company_id&&String(row.action||'').trim()&&String(row.happened_at||'').trim();
     if(isExistingHistorical){historicalAuditWarnings.push({table:name,id:row.id,reason:'existing_historical_orphan'});continue;}
     conflicts.push({table:name,id:row.id,reason:'missing_audit_parent'});
    }
   }
   // RC75: The safe merge must validate the *combined* financial ledger, not only FK
   // presence. This runs during read-only preview and again inside the commit transaction.
   // Never repair paid_minor, discard receipts or overwrite local rows automatically.
   if(conflicts.length===0){
    const verifier=window.MyfntCashboxSnapshotVerifier?.validate;
    if(typeof verifier!=='function')throw Error('مدقق الأرصدة المالي غير محمل؛ أُوقفت الاستعادة الآمنة');
    verifier({customers:merged('customers'),bookings:merged('bookings'),payments:merged('payments'),
     cashbox_controls:merged('cashbox_controls'),booking_audit:merged('booking_audit'),payment_audit:merged('payment_audit')},
     {historicalAuditMode:'preserve'});
   }
   if(getWorkspace()!==workspace)throw Error('تغير الحساب أثناء الدمج');
   const token=JSON.stringify([workspace,Object.entries(before).map(([n,rows])=>[n,rows.map(r=>[r.id,r.fingerprint||JSON.stringify(r)])]),incoming]);
   if(commit){
    if(expectedToken!==token)throw Error('تغيّرت بيانات الجهاز بعد الفحص؛ أعد الفحص قبل الدمج');
    if(conflicts.length)throw Error('توجد تعارضات تحتاج مراجعة؛ لم يُغيّر النظام أي سجل');
    for(const name of names)for(const row of toAdd[name])tx.objectStore(name).add(withFingerprint({...row,table:name}));
   }
   await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('أُلغيت معاملة الدمج'));tx.onerror=()=>{};});
   return {report,conflicts,historicalAuditWarnings,token,added:commit?Object.values(toAdd).reduce((n,a)=>n+a.length,0):0};
  }catch(error){try{tx.abort();}catch{}throw error;}
 }
 async function resetOperationalData(){
  const db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId);
  // Reset only booking/finance operational data. Company/account/configuration/packages stay intact.
  // Related child/audit/runtime rows are removed in the same serialized operation so Hydration
  // cannot resurrect deleted bookings, customers or payments on the next launch.
  const companyStores=['customers','bookings','payments','cashbox_controls','booking_audit','payment_audit','notifications','notification_jobs','sms_approvals'];
  const scopedStores=['sync_queue','entity_tombstones','sync_conflicts'];
  const targetEntities=new Set(['customers','bookings','payments','booking_audit','payment_audit','notifications','notification_jobs','sms_approvals']);
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const stores=[...companyStores,...scopedStores,'snapshots'].filter(name=>db.objectStoreNames.contains(name));
   const tx=db.transaction(catalogGuardScope(stores),'readwrite');let deleted=0,guardFailure=null;
   const deleteCompanyRows=name=>{
    const store=tx.objectStore(name);if(!store.indexNames.contains('company_id'))return;
    const req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
    req.onsuccess=()=>{const c=req.result;if(!c)return;c.delete();deleted++;c.continue();};req.onerror=()=>tx.abort();
   };
   guardedCatalogLegacyWrite(tx,company_id,workspace,()=>{for(const name of companyStores)if(stores.includes(name))deleteCompanyRows(name);
   for(const name of scopedStores){if(!stores.includes(name))continue;const store=tx.objectStore(name);
    const indexName=store.indexNames.contains('workspace')?'workspace':(store.indexNames.contains('company_id')?'company_id':'');if(!indexName)continue;
    const key=indexName==='workspace'?workspace:company_id,req=store.index(indexName).openCursor(IDBKeyRange.only(key));
    req.onsuccess=()=>{const c=req.result;if(!c)return;const row=c.value||{},type=String(row.entity_type||row.entityType||'');
      if(targetEntities.has(type)){c.delete();deleted++;}c.continue();};req.onerror=()=>tx.abort();
   }
   if(stores.includes('snapshots')){tx.objectStore('snapshots').delete(workspace);deleted++;}},error=>{guardFailure=error;});
   tx.oncomplete=()=>{document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-operational-reset');resolve({deleted,workspace,company_id});};
   tx.onabort=()=>reject(guardFailure||tx.error||Error('تعذر حذف البيانات التشغيلية من IndexedDB'));tx.onerror=()=>{};
  }));
 }
 async function tombstone(entity,legacyId,{operation='delete',reason='',keepLive=false}={}){
  const aliases={package:'booking_packages',packages:'booking_packages',booking:'bookings',customer:'customers',specialDay:'calendar_blocks',calendarBlock:'calendar_blocks',alertRule:'alert_rules'};
  const type=aliases[entity]||entity;
  if(!SYNCABLE.has(type)&&type!=='bookings')throw Error('هذا النوع لا يدعم الحذف المتزامن');
  if(type==='bookings')throw Error('لا يُحذف الحجز من قاعدة البيانات. استخدم إلغاء الحجز لتغيير حالته مع الاحتفاظ بالدفعات وسجل المراجعات.');
  const id=await uuidFor(type,legacyId),db=await open(),workspace=getWorkspace(),queueEnabled=syncQueueEnabled();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const stores=[type,'entity_tombstones',...(queueEnabled?['sync_queue']:[])];
   const tx=db.transaction(stores,'readwrite');
   const store=tx.objectStore(type),tombs=tx.objectStore('entity_tombstones'),q=queueEnabled?tx.objectStore('sync_queue'):null;
   const req=store.get(id);
   req.onsuccess=()=>{
    const old=req.result||null,company_id=old?.company_id;
    if(!company_id){tx.abort();return;}
    const at=now(),entity_key=[company_id,type,id].join('|');
    const finishWithoutQueue=()=>{
     tombs.put({id:entity_key,workspace,company_id,entity_key,entity_type:type,entity_id:id,legacy_id:String(legacyId),
      operation,reason:String(reason||''),deleted_at:at,base_version:Number(old.server_version)||0,
      snapshot:clone(old),remote_required:false});
     if(!keepLive)store.delete(id);
    };
    if(!queueEnabled){finishWithoutQueue();return;}
    const lookup=q.index('entity_key').getAll(entity_key);
    lookup.onsuccess=()=>{
     const existing=lookup.result||[];if(existing.some(x=>x.transaction_id&&SYNC_ACTIVE.has(x.status))){tx.abort();return;}const pending=existing.filter(x=>x.status==='pending'||x.status==='failed'),openConflict=existing.find(x=>x.status==='conflict');
     const pendingCreate=pending.some(x=>x.operation==='create'||(x.operation==='upsert'&&Number(x.base_version||0)===0));
     for(const command of pending){command.status='superseded';command.updated_at=at;q.put(command);}
     const tomb={id:entity_key,workspace,company_id,entity_key,entity_type:type,entity_id:id,legacy_id:String(legacyId),
      operation,reason:String(reason||''),deleted_at:at,base_version:Number(old.server_version)||0,
      snapshot:clone(old),remote_required:!(pendingCreate&&Number(old.server_version||0)===0)};
     tombs.put(tomb);
     if(!keepLive)store.delete(id);
     if(tomb.remote_required){
      if(openConflict){openConflict.latest_local_operation=operation;openConflict.latest_local_payload={id};openConflict.local_changed_at=at;openConflict.updated_at=at;q.put(openConflict);return;}
      const opId=crypto.randomUUID();
      q.put({id:opId,op_id:opId,workspace,company_id,entity_key,entity_type:type,entity_id:id,
       operation,payload:{id},base_version:tomb.base_version,created_at:at,updated_at:at,status:'pending',attempts:0,next_attempt_at:null,last_error:null});
     }
    };
   };
   tx.oncomplete=()=>{document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-delete');resolve(true);};
   tx.onerror=()=>{};tx.onabort=()=>reject(tx.error||Error('تعذر إنشاء علامة الحذف المحلية'));
  }));
 }
 async function tombstones(){
  const db=await open(),workspace=getWorkspace();
  return once(db.transaction('entity_tombstones','readonly').objectStore('entity_tombstones').index('workspace').getAll(workspace));
 }
 async function archiveBooking(legacyId,reason){
  // Resolve imported/legacy identifiers to the actual durable UUID before
  // touching bookings, payments, audit rows, or tombstones. uuidFor() alone
  // can point at a different key for pre-existing imported records.
  const durable=await resolveDurableBookingId(legacyId);
  const id=String(durable.id),db=await open(),queueEnabled=syncQueueEnabled();
  return new Promise((resolve,reject)=>{
   // P0: The archive precondition is checked INSIDE the same readwrite transaction.
   // UI caches may be partial and a different caller can bypass the trash view.
   const stores=['bookings','payments','booking_audit','entity_tombstones',...(queueEnabled?['sync_queue']:[])];
   const tx=db.transaction(stores,'readwrite');
   const bookings=tx.objectStore('bookings'),q=queueEnabled?tx.objectStore('sync_queue'):null;
   let rejectReason=null;
   const r=bookings.get(id);
   r.onsuccess=()=>{
     const old=r.result;if(!old){rejectReason=Error('لا يوجد حجز محفوظ لأرشفته');tx.abort();return;}
     const paymentLookup=tx.objectStore('payments').index('company_booking').getAll([old.company_id,id]);
     paymentLookup.onerror=()=>{rejectReason=Error('تعذر التحقق من السندات المرتبطة بالحجز');tx.abort();};
     paymentLookup.onsuccess=()=>{
       // Include voided/reversed payments: the accounting history is immutable.
       if((paymentLookup.result||[]).length){rejectReason=Error('لا يمكن أرشفة حجز مرتبط بسندات مالية تاريخية، حتى لو ألغيت محاسبيًا.');tx.abort();return;}
     const at=now(),updated=withFingerprint({...old,status:'archived',archived_at:at,archive_reason:reason});bookings.put(updated);
     const auditId=crypto.randomUUID();
     tx.objectStore('booking_audit').put({id:auditId,company_id:old.company_id,booking_id:id,
      action:'archive',reason,happened_at:at,source:'offline_demo',before_json:{status:old.status},
      after_json:{status:'archived'},fingerprint:JSON.stringify({id:auditId,action:'archive',at})});
     // سجل التدقيق يحتفظ بسبب الأرشفة وحالة الحجز؛ لا تُنشأ نسخة كاملة مكررة في مخزن آخر.
     const key=changeKey(updated);
     tx.objectStore('entity_tombstones').put({id:key,workspace:getWorkspace(),company_id:old.company_id,entity_key:key,entity_type:'bookings',entity_id:id,legacy_id:String(legacyId),operation:'archive',reason:String(reason||''),deleted_at:at,base_version:Number(old.server_version)||0,snapshot:clone(old),remote_required:queueEnabled});
     if(!queueEnabled)return;
     const lookup=q.index('entity_key').getAll(key);
     lookup.onsuccess=()=>{
      const existing=lookup.result||[];if(existing.some(x=>x.transaction_id&&SYNC_ACTIVE.has(x.status))){rejectReason=Error('الحجز ينتظر اعتماد المعاملة كاملة');tx.abort();return;}const pending=existing.filter(command=>command.status==='pending'||command.status==='failed'),openConflict=existing.find(command=>command.status==='conflict');
      const pendingCreate=pending.some(command=>command.operation==='create'||(command.operation==='upsert'&&Number(command.base_version||0)===0));
      for(const command of pending){command.status='superseded';command.updated_at=at;q.put(command);}
      const remoteRequired=!(pendingCreate&&Number(old.server_version||0)===0);
      const tombStore=tx.objectStore('entity_tombstones'),tombReq=tombStore.get(key);
      tombReq.onsuccess=()=>{if(tombReq.result){tombReq.result.remote_required=remoteRequired;tombStore.put(tombReq.result);}};
      if(!remoteRequired)return;
      if(openConflict){openConflict.latest_local_operation='archive';openConflict.latest_local_payload=apiPayload(updated);openConflict.local_changed_at=at;openConflict.updated_at=at;q.put(openConflict);return;}
      const op=crypto.randomUUID();q.put({id:op,op_id:op,workspace:getWorkspace(),company_id:old.company_id,entity_key:key,entity_type:'bookings',entity_id:id,operation:'archive',payload:apiPayload(updated),base_version:Number(old.server_version)||0,status:'pending',created_at:at,updated_at:at,attempts:0,next_attempt_at:null,last_error:null});
     };
     }; // paymentLookup.onsuccess
   };
   tx.oncomplete=()=>{document.dispatchEvent(new Event('myfnt:finance-data-committed'));window.MyfntTabGuard?.announce?.('indexeddb-archive');resolve(true);};
   tx.onerror=()=>{};tx.onabort=()=>reject(rejectReason||tx.error||Error('تعذرت أرشفة الحجز في الجداول المحلية'));
  });
 }
 async function reactivateDependencyFailures(){
  const db=await open(),workspace=getWorkspace();let reactivated=0;
  const rows=await once(db.transaction('sync_queue','readonly').objectStore('sync_queue').index('workspace_status').getAll(IDBKeyRange.only([workspace,'failed'])));
  for(const row of rows){
   if(CATALOG_STORES.includes(row.entity_type)||row.retryable!==false||row.dependency_requeued===true)continue;
   const code=String(row.last_error_code||row.last_error||'');
   const auditMissing=code.includes('AUDIT_PARENT_NOT_FOUND')&&['payment_audit','booking_audit'].includes(String(row.entity_type||''));
   const parentType=auditMissing?(row.entity_type==='payment_audit'?'payments':'bookings'):
     (code.includes('CUSTOMER_NOT_FOUND')?'customers':code.includes('BOOKING_NOT_FOUND')?'bookings':code.includes('PACKAGE_NOT_FOUND')?'booking_packages':null);
   if(!parentType)continue;
   const parentField=auditMissing?(parentType==='payments'?'payment_id':'booking_id'):
     (parentType==='customers'?'customer_id':parentType==='bookings'?'booking_id':'package_id');
   const parentId=row.last_dependency?.entity_id||row.payload?.[parentField];
   if(!parentId)continue;
   const parent=await once(db.transaction(parentType,'readonly').objectStore(parentType).get(parentId));
   if(!parent||String(parent.company_id)!==String(row.company_id))continue;
   // Never retry audit evidence based solely on an offline parent row. Proof of
   // an accepted parent comes only from the persisted server acknowledgement.
   if(auditMissing&&(!Number.isSafeInteger(Number(parent.server_version))||Number(parent.server_version)<1))continue;
   await serialWrite(()=>new Promise((resolve,reject)=>{
    const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.get(row.id);
    req.onsuccess=()=>{const current=req.result;
     if(current?.status!=='failed'||current.retryable!==false||current.dependency_requeued===true)return;
     const expectedCode=auditMissing?'AUDIT_PARENT_NOT_FOUND':
       parentType==='customers'?'CUSTOMER_NOT_FOUND':parentType==='bookings'?'BOOKING_NOT_FOUND':'PACKAGE_NOT_FOUND';
     if(String(current.last_error_code||'')!==expectedCode && !String(current.last_error||'').includes(expectedCode))return;
     current.status='pending';current.retryable=true;current.next_attempt_at=null;
     current.dependency_requeued=true;current.last_status='failed';current.updated_at=now();store.put(current);reactivated++;
    };
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر إعادة جدولة تبعية فاشلة'));
   }));
  }
  return reactivated;
 }
 // RC18: retry exactly one failed operation, preserving the original op_id
 // for idempotent server acknowledgement. Never bypass non-retryable conflicts.
 async function prepareSafeAckRecovery(){
  const recovered=await recoverStaleSending({immediate:true}),db=await open(),workspace=getWorkspace();
  return new Promise((resolve,reject)=>{const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.index('workspace_status').getAll([workspace,'failed']);let ready=0;
   req.onsuccess=()=>{for(const row of req.result||[]){if(CATALOG_STORES.includes(row.entity_type)||row.retryable!==true||!(row.local_ack||['REQUEST_TIMEOUT','NETWORK_ERROR','OFFLINE','MISSING_ACK','RECEIPT_CHECK_FAILED','V2_GROUP_RETRY','V2_REQUEST_FAILED','V2_RECEIPT_CHECK_FAILED'].includes(row.last_error_code)||row.recovered_expired_lease===true&&row.last_status==='sending'&&!row.last_http_status&&!row.last_error_code))continue;row.next_attempt_at=null;row.updated_at=now();store.put(row);ready++;}};
   tx.oncomplete=()=>resolve({recovered,ready});tx.onabort=()=>reject(tx.error||Error('تعذر تجهيز الإقرارات المحلية'));tx.onerror=()=>{};
  });
 }
 async function retryFailedCommand(id){
  id=String(id||'');if(!id)return false;
  const db=await open(),workspace=getWorkspace();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.get(id);let updated=false;
   req.onsuccess=()=>{const row=req.result;
    if(!row||row.workspace!==workspace||!safeManualRetry(row))return;
    row.status='pending';row.next_attempt_at=null;row.lease_until=null;row.updated_at=now();
    // Retain last_error for diagnostics until Laravel confirms this command.
    store.put(row);updated=true;
   };
   tx.oncomplete=()=>resolve(updated);tx.onabort=()=>reject(tx.error||Error('تعذر إعادة جدولة العملية'));tx.onerror=()=>{};
  }));
 }
 async function retryFailedCommands(){
  const db=await open(),workspace=getWorkspace();let changed=0;
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.index('workspace_status').getAll(IDBKeyRange.only([workspace,'failed']));
   req.onsuccess=()=>{for(const row of req.result||[]){if(!safeManualRetry(row))continue;row.status='pending';row.next_attempt_at=null;row.lease_until=null;row.last_error=null;row.updated_at=now();store.put(row);changed++;}};
   tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('تعذر إعادة تجهيز عمليات المزامنة'));
  }));return changed;
 }
 // RC107: لا نعتمد عملية محلية بقرار UI؛ هذا فقط لتسجيل إقرار مطابق لصادر MySQL.
 async function confirmRecoveredCommand(commandId,proof,expectedCommand){
  const captured={...owner()};
  const id=String(commandId||''),receipt=proof?.receipt||{};
  if(!id||proof?.state!=='matched'||String(proof.op_id||'')!==String(receipt.op_id||'')||
     receipt.status!=='synced'||!Number.isSafeInteger(Number(receipt.server_version))||Number(receipt.server_version)<1)
    throw Error('لا يوجد إقرار مطابق من الخادم لهذه العملية.');
  const snapshot=r=>JSON.stringify([r.op_id||r.id,r.entity_id,r.entity_type,r.operation,r.base_version,r.payload,r.workspace,r.company_id]);
  if(!expectedCommand)throw Error('يلزم فحص محتوى العملية الحالي.');
  if(!window.MyfntSync?.verifiedRecoveryProof?.(proof,expectedCommand))throw Error('RECOVERY_PROOF_NOT_VERIFIED');
  const db=await open(),workspace=captured.companyId+':'+captured.userId;
  if(!recoveryScopeMatches(captured))throw Error('RECOVERY_SCOPE_CHANGED');
  return serialWrite(()=>new Promise((resolve,reject)=>{
   if(!recoveryScopeMatches(captured)||!window.MyfntSync?.verifiedRecoveryProof?.(proof,expectedCommand)){reject(Error('RECOVERY_SCOPE_CHANGED'));return;}
   const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.get(id);let ok=false;
   req.onsuccess=()=>{const row=req.result;
    if(!recoveryScopeMatches(captured)||!window.MyfntSync?.verifiedRecoveryProof?.(proof,expectedCommand)){tx.abort();return;}
    if(!row||CATALOG_STORES.includes(row.entity_type)||row.transaction_id||row.workspace!==workspace||!['failed','conflict','review_held','pending'].includes(row.status)||
       String(row.op_id||row.id)!==String(receipt.op_id)||String(row.entity_id)!==String(receipt.entity_id)||snapshot(row)!==snapshot(expectedCommand))return;
    // Use the normal ACK transaction for every type, including immutable audit rows.
    row.last_status=row.status;row.status='failed';row.retryable=true;row.next_attempt_at=null;row.lease_until=null;row.updated_at=now();
    row.local_ack=clone(receipt);row.last_error_code='ACK_LOCAL_COMMIT_FAILED';row.last_error='تمت مطابقة الإقرار؛ ينتظر تثبيته محليًا.';store.put(row);ok=true;
   };
   tx.oncomplete=()=>resolve(ok);tx.onabort=()=>reject(tx.error||Error('تعذر تسجيل إقرار الخادم'));tx.onerror=()=>{};
  }));
 }
 // رفض HTTP 422 لا يعني حذف سند. نقل الطلب من (فشل) إلى (مراجعة محفوظة)
 // يمنع إعادة الإرسال تلقائيًا، ويحافظ على نفس op_id والمبلغ وأثر التدقيق.
 async function holdRejectedCommand(commandId,proof){
  const id=String(commandId||'');
  if(proof?.state!=='unconfirmed'||String(proof.op_id||'')==='')throw Error('تحقق أولًا من حالة العملية في Laravel.');
  const db=await open(),workspace=getWorkspace();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sync_queue','readwrite'),store=tx.objectStore('sync_queue'),req=store.get(id);let ok=false;
   req.onsuccess=()=>{const row=req.result;
    if(!row||CATALOG_STORES.includes(row.entity_type)||row.transaction_id||row.workspace!==workspace||row.status!=='failed'||row.retryable!==false||
      Number(row.last_http_status)!==422||String(row.op_id||row.id)!==String(proof.op_id))return;
    row.last_status='failed';row.status='review_held';row.recovery={action:'held_for_review',op_id:row.op_id||row.id,
     code:row.last_error_code||'UNKNOWN',at:now(),reason:'final_rejection_no_server_ack'};
    row.updated_at=now();row.next_attempt_at=null;row.lease_until=null;store.put(row);ok=true;
   };
   tx.oncomplete=()=>resolve(ok);tx.onabort=()=>reject(tx.error||Error('تعذر حفظ طلب المراجعة'));tx.onerror=()=>{};
  }));
 }
 // RC108: close the rejected *request* after a distinct server-committed keep-cancellation.
 // It is NOT a recovered receipt for the original op_id; preserve evidence and audit history.
 // Pure reducer for an ordered balance event. Cannot change commercial fields.
 function mergeDerivedFinancial(row,amount,commercialVersion){
  const updated={...row,paid_minor:amount,server_version:commercialVersion};
  if(updated.raw&&typeof updated.raw==='object')
   updated.raw={...updated.raw,paid:amount/100};
  return updated;
 }
 async function settleRejectedCancellation(commandId,confirmation){
  const id=String(commandId||''),result=confirmation?.result||{};
  if(!confirmation?.ok||!['synced','already_kept'].includes(String(result.status||''))||
     !canonicalUuid(result.entity_id)||!Number.isSafeInteger(Number(result.server_version))||
     Number(result.server_version)<1||result.server_payload?.status!=='cancelled'||
     result.server_payload?.cancellation_settlement!=='keep'||
     !Number.isSafeInteger(Number(result.paid_minor))||Number(result.paid_minor)<0)
   throw Error('لم يصل إقرار خادمي صحيح لتسوية الاحتفاظ.');
  const db=await open(),workspace=getWorkspace();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['sync_queue','bookings'],'readwrite'),q=tx.objectStore('sync_queue'),b=tx.objectStore('bookings');
   let row=null,others=null,booking=null,ok=false;
   const verify=()=>{
    if(row===null||others===null||booking===null)return;
    if(!row||row.transaction_id||row.workspace!==workspace||row.entity_type!=='bookings'||
       row.entity_id!==result.entity_id||row.status!=='failed'||
       row.last_error_code!=='REFUND_REQUIRED_BEFORE_CANCELLATION'||Number(row.last_http_status)!==422)return;
    // Never reconcile while another local booking command is still active.
    if(others.some(x=>x.id!==row.id&&SYNC_ACTIVE.has(x.status)))return;
    if(!booking||booking.company_id!==row.company_id)return;
    // Never advance a stale local commercial snapshot to a newer server version.
    // If another device changed a real booking field, leave the request for review.
    const commercialFields=['booking_no','event_date','customer_id','package_id','currency','agreed_total_minor'];
    if(commercialFields.some(k=>String(booking[k]??'')!==String(result.server_payload[k]??'')))return;
    const updated={...booking,status:'cancelled',cancellation_settlement:'keep',
       cancellation_reason:result.server_payload.cancellation_reason,
       paid_minor:Number(result.paid_minor),server_version:Number(result.server_version)};
    if(updated.raw&&typeof updated.raw==='object')updated.raw={...updated.raw,status:'cancelled',paid:Number(result.paid_minor)/100,
       cancellationSettlement:'keep',cancellationReason:result.server_payload.cancellation_reason};
    b.put(withFingerprint(updated));
    row.last_status=row.status;row.status='superseded';row.synced_at=now();row.updated_at=row.synced_at;
    row.retryable=false;row.next_attempt_at=null;row.recovery={action:'superseded_by_server_keep',
     old_op_id:row.op_id||row.id,confirmed_op_id:result.op_id||null,
     server_version:Number(result.server_version),at:row.synced_at};q.put(row);ok=true;
   };
   const qr=q.get(id);
   const br=b.get(result.entity_id);br.onsuccess=()=>{booking=br.result||false;verify();};
   // Query matching booking commands with the durable company identity after finding the row.
   qr.onsuccess=()=>{row=qr.result||false;if(!row){others=[];verify();return;}
    const list=q.index('workspace').getAll(workspace);
    list.onsuccess=()=>{others=(list.result||[]).filter(x=>{
      if(!SYNC_ACTIVE.has(x.status)||x.id===row.id)return false;
      if(x.entity_type==='bookings'&&x.entity_id===result.entity_id)return true;
      return ['payments','payment_audit'].includes(x.entity_type)&&
       String(x.payload?.booking_id||x.payload?.bookingId||'')===result.entity_id;
    });verify();};list.onerror=()=>tx.abort();};
   tx.oncomplete=()=>resolve(ok);tx.onabort=()=>reject(tx.error||Error('فشل توثيق التسوية المحلية'));tx.onerror=()=>{};
  }));
 }
 async function compactLocal({terminalKeep=0,terminalDays=1,notificationDays=30,jobDays=7,errorDays=14}={}){
  const db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId),keep=Math.max(0,Number(terminalKeep)||0),at=Date.now();
  const report={syncQueue:0,notifications:0,notificationJobs:0,errorLogs:0};
  const cutoff=days=>at-Math.max(0,Number(days)||0)*86400000;
  const stamp=row=>{for(const key of ['resolved_at','completed_at','sent_at','read_at','updated_at','created_at','happened_at']){const n=Date.parse(row?.[key]||'');if(Number.isFinite(n))return n;}return 0;};
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const stores=['sync_queue','notifications','notification_jobs','error_logs'].filter(name=>db.objectStoreNames.contains(name));
   const tx=db.transaction(stores,'readwrite');
   const q=tx.objectStore('sync_queue'),idx=q.index('workspace_updated'),range=IDBKeyRange.bound([workspace,''],[workspace,'\uffff']);let seenTerminal=0;
   const qr=idx.openCursor(range,'prev');qr.onsuccess=()=>{const c=qr.result;if(!c)return;const row=c.value||{};if(SYNC_TERMINAL.has(row.status)&&!String(row.recovery?.action||'').startsWith('rejected_creation_')&&!(CATALOG_STORES.includes(row.entity_type)&&(row.recovery?.action==='catalog_accept_remote'||row.recovery?.action==='catalog_receipt_recovered'))){seenTerminal++;if(seenTerminal>keep && stamp(row)>0 && stamp(row)<cutoff(terminalDays)){c.delete();report.syncQueue++;}}c.continue();};
   // Device-only stores are small and may not always carry company_id in historical builds,
   // so scan only these transient stores and delete rows by age/status. Domain/accounting tables are untouched.
   for(const [name,days,statuses] of [['notifications',notificationDays,null],['notification_jobs',jobDays,new Set(['done','sent','completed','cancelled','expired','failed'])],['error_logs',errorDays,null]]){
    const store=tx.objectStore(name),req=store.openCursor();req.onsuccess=()=>{const c=req.result;if(!c)return;const row=c.value||{},owned=!row.company_id||String(row.company_id)===String(company_id),t=stamp(row),old=t>0&&t<cutoff(days),terminal=!statuses||statuses.has(String(row.status||'').toLowerCase());if(owned&&old&&terminal){c.delete();if(name==='notifications')report.notifications++;else if(name==='notification_jobs')report.notificationJobs++;else report.errorLogs++;}c.continue();};
   }
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('تعذر تنظيف البيانات المؤقتة المحلية'));tx.onerror=()=>{};
  }));
  return {...report,terminalKeep:keep};
 }
 // RC103: ephemeral-only compaction. Must never touch domain, finance or sync_queue tables.
 async function purgeNotificationTransients({readDays=1,unreadDays=30,jobDays=7}={}){
  const db=await open(),o=owner(),workspace=getWorkspace(),company_id=await uuidFor('companies',o.companyId),at=Date.now();
  const receipt=await getUiMeta('notification-read-receipts-v1');if(getWorkspace()!==workspace)throw Error('NOTIFICATION_WORKSPACE_CHANGED');
  const readTimes=receipt?.readAt||{};
  const report={readNotifications:0,expiredNotifications:0,terminalJobs:0};
  const ms=(days)=>Math.max(1,Number(days)||1)*86400000;
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const names=['notifications','notification_jobs'].filter(n=>db.objectStoreNames.contains(n));
   if(!names.length)return resolve(report);
   const tx=db.transaction(names,'readwrite');
   const timestamp=row=>{for(const k of ['read_at','dismissed_at','updated_at','created_at']){const v=row?.[k];const t=typeof v==='number'?v:Date.parse(v||'');if(Number.isFinite(t)&&t>0)return t;}return 0;};
   for(const name of names){const req=tx.objectStore(name).openCursor();req.onsuccess=()=>{const cursor=req.result;if(!cursor)return;const row=cursor.value||{};
    // Historical records without a tenant identifier are left intact to avoid cross-company deletion.
    const owned=String(row.company_id||'')===String(company_id)&&(!row.user_id||String(row.user_id)===String(o.userId));
    if(getWorkspace()!==workspace){tx.abort();return;}
    const stamp=timestamp(row),status=String(row.status||'').toLowerCase();
    if(name==='notifications'){
     // Keep onboarding sentinel used by local workspace verification.
     const protectedRow=row.type==='account_created'||String(row.id||'').endsWith(':welcome');
     const rawRead=typeof row.read_at==='number'?row.read_at:Date.parse(row.read_at||'');
     const receiptAt=[row.id,row.dedupeKey?'dedupe:'+row.dedupeKey:null].filter(Boolean).map(k=>Number(readTimes[k]||0)).filter(t=>Number.isFinite(t)&&t>0);
     const readAt=Math.min(...[rawRead,...receiptAt].filter(t=>Number.isFinite(t)&&t>0));
     const finalized=Boolean(row.read||row.read_at||row.dismissed||row.dismissed_at||row.deleted_at)||['read','dismissed','deleted','expired'].includes(status)||Number.isFinite(readAt);
     const cutoffStamp=Number.isFinite(readAt)?readAt:stamp;
     if(owned&&!protectedRow&&cutoffStamp&&at-cutoffStamp>=ms(finalized?readDays:unreadDays)){
      cursor.delete();if(finalized)report.readNotifications++;else report.expiredNotifications++;
     }
    }else{
     const terminal=['done','sent','completed','cancelled','expired','failed'].includes(status);
     if(owned&&terminal&&stamp&&at-stamp>ms(jobDays)){cursor.delete();report.terminalJobs++;}
    }
    cursor.continue();};}
   tx.oncomplete=()=>resolve(report);
   tx.onabort=()=>reject(tx.error||Error('فشل تنظيف سجلات الإشعارات المؤقتة'));
   tx.onerror=()=>{};
  }));
 }
 async function nextLegacyDisplaySequence(kind){
  const config={booking:['bookings','booking_no'],customer:['customers','customer_no'],receipt:['payments','receipt_no'],movement:['payments','movement_no']}[String(kind||'')];
  if(!config)throw Error('نوع التسلسل غير معروف');
  const [table,field]=config,db=await open(),workspace=getWorkspace(),company_id=await uuidFor('companies',owner().companyId),id=`seq:${workspace}:${kind}`;
  // Reservation and database scan share ONE write transaction, serialized also
  // across browser tabs. This prevents stale local_meta after restore/import/pull.
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['local_meta',table],'readwrite'),meta=tx.objectStore('local_meta'),store=tx.objectStore(table),mr=meta.get(id);let value=null;
   mr.onsuccess=()=>{
    const current=Number(mr.result?.value||0);
    if(current&&!Number.isSafeInteger(current)){tx.abort();return;}
    let max=Number.isSafeInteger(current)?current:0;
    const req=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
    req.onsuccess=()=>{const c=req.result;if(!c){
     if(max>=Number.MAX_SAFE_INTEGER){tx.abort();return;}
     value=String(max+1);meta.put({id,workspace,value:max+1,updated_at:now()});return;
    }
     const token=businessNumber(c.value?.[field]);
     if(/^[1-9]\d*$/.test(token)){const n=Number(token);if(Number.isSafeInteger(n)&&n>max)max=n;}
     c.continue();
    };
    req.onerror=()=>tx.abort();
   };
   tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error||Error('تعذر حجز الرقم التسلسلي المحلي'));tx.onerror=()=>{};
  }));
 }
 // V2: namespace provisioned once online per browser installation; no scan of all company records.
 const seriesFlights=new Map();
 const numberSeriesKey=(company,device)=>`number-series-v2:${company}:${device}`;
 const validSeriesPrefix=value=>/^D[1-9][0-9]{0,17}$/.test(String(value||''));
 function formatSeriesNumber(prefix,counter){
  if(!validSeriesPrefix(prefix)||!Number.isSafeInteger(counter)||counter<1||counter>999999999999999)throw Error('NUMBER_SERIES_EXHAUSTED');
  return prefix+'-'+String(counter);
 }
 async function prepareNumberSeries(){
  const s=owner(),company=String(s.companyId),device=String(s.deviceId||'');
  if(s.demo===true)return null;
  if(!device)throw Error('تعذر التحقق من الجهاز لتجهيز سلسلة الأرقام');
  const id=numberSeriesKey(company,device),workspace=getWorkspace();
  if(seriesFlights.has(id))return seriesFlights.get(id);
  const task=(async()=>{
   const db=await open();
   // Allocate a new installation identity ONLY if no durable record exists.
   const seed=await serialWrite(()=>new Promise((resolve,reject)=>{
    const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),req=store.get(id);let row;
    req.onsuccess=()=>{row=req.result||{id,workspace,installation_id:crypto.randomUUID(),prefix:null,counters:{},updated_at:now()};if(!req.result)store.put(row);};
    tx.oncomplete=()=>resolve(row);tx.onabort=()=>reject(tx.error||Error('تعذر حفظ سلسلة الجهاز'));tx.onerror=()=>{};
   }));
   if(validSeriesPrefix(seed.prefix))return seed;
   if(navigator.onLine===false)throw Error('يلزم الاتصال مرة واحدة لتجهيز سلسلة أرقام هذا الجهاز. البيانات الحالية محفوظة.');
   const response=await window.OzanApi.request('/devices/number-series',{method:'POST',body:{installation_id:seed.installation_id}});
   if(!response?.ok||!validSeriesPrefix(response.prefix)||response.installation_id!==seed.installation_id||response.company_id!==company||response.device_id!==device)
     throw Error('تعذر تأكيد سلسلة الأرقام من الخادم');
   const active=owner();if(String(active.companyId)!==company||String(active.deviceId)!==device)throw Error('SYNC_WORKSPACE_CHANGED');
   return serialWrite(()=>new Promise((resolve,reject)=>{
    const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),req=store.get(id);let row;
    req.onsuccess=()=>{row=req.result;if(!row||row.installation_id!==seed.installation_id||(row.prefix&&row.prefix!==response.prefix)){tx.abort();return;}row={...row,prefix:response.prefix,updated_at:now()};store.put(row);};
    tx.oncomplete=()=>resolve(row);tx.onabort=()=>reject(tx.error||Error('NUMBER_SERIES_CHANGED'));tx.onerror=()=>{};
   }));
  })();
  seriesFlights.set(id,task);try{return await task;}finally{if(seriesFlights.get(id)===task)seriesFlights.delete(id);}
 }
 async function nextDisplaySequence(kind){
  const config={booking:['bookings','booking_no'],customer:['customers','customer_no'],receipt:['payments','receipt_no'],movement:['payments','movement_no'],product:['products','catalog_no'],addon:['addons','catalog_no']}[String(kind||'')];
  if(!config)throw Error('نوع التسلسل غير معروف');
  const s=owner();if(s.demo===true){if(['product','addon'].includes(kind))throw Error('NUMBER_SERIES_REQUIRES_ACCOUNT');return nextLegacyDisplaySequence(kind);}
  const company=String(s.companyId),device=String(s.deviceId||''),[table,field]=config,series=await prepareNumberSeries();
  const active=owner();if(String(active.companyId)!==company||String(active.deviceId)!==device)throw Error('SYNC_WORKSPACE_CHANGED');
  const db=await open(),company_id=await uuidFor('companies',company),id=numberSeriesKey(company,device);
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['local_meta',table],'readwrite'),meta=tx.objectStore('local_meta'),store=tx.objectStore(table),catalog=field==='catalog_no',index=store.index(catalog?'company_id':'company_'+field+'_unique'),req=meta.get(id);let value=null,failure=null;
   const abort=e=>{failure=e;tx.abort();};
   req.onsuccess=()=>{
    const row=req.result;if(!row||row.installation_id!==series.installation_id||row.prefix!==series.prefix){abort(Error('NUMBER_SERIES_CHANGED'));return;}
    let counter=row.counters?.[kind]??0;if(!Number.isSafeInteger(counter)||counter<0){abort(Error('NUMBER_SERIES_COUNTER_INVALID'));return;}
    const reserve=()=>{row.counters={...(row.counters||{}),[kind]:counter};row.updated_at=now();meta.put(row);};
    if(catalog){const prefix=row.prefix+'-',scan=index.openCursor(IDBKeyRange.only(company_id));scan.onsuccess=()=>{const cursor=scan.result;if(cursor){const number=String(cursor.value?.catalog_no||'');if(number.startsWith(prefix)&&/^[1-9]\d{0,14}$/.test(number.slice(prefix.length)))counter=Math.max(counter,Number(number.slice(prefix.length)));cursor.continue();return;}try{value=formatSeriesNumber(row.prefix,++counter);reserve();}catch(e){abort(e);}};return;}
    const tryNext=()=>{try{value=formatSeriesNumber(row.prefix,++counter);}catch(e){abort(e);return;}
     const check=index.getKey([company_id,value]);check.onsuccess=()=>{if(check.result!==undefined){tryNext();return;}reserve();};
    };tryNext();
   };
   tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(failure||tx.error||Error('تعذر حجز الرقم المحلي'));tx.onerror=()=>{};
  }));
 }
 async function saveSmsApproval({id,bookingId,ruleId,scheduledAt,recipient,actorId}){
  const s=owner(),company_id=await uuidFor('companies',s.companyId),approval_id=await uuidFor('sms_approvals',id);
  const booking_id=await uuidFor('bookings',bookingId),alert_rule_id=await uuidFor('alert_rules',ruleId);
  const requested_by_user_id=await uuidFor('users',actorId||s.userId);
  const row={id:approval_id,table:'sms_approvals',company_id,legacy_id:id,booking_id,alert_rule_id,
    requested_by_user_id,recipient_preview:String(recipient||'').replace(/.(?=.{3})/g,'*'),
    scheduled_at:scheduledAt,status:'approved_pending_gateway',approved_at:now(),
    idempotency_key:approval_id,local_only:false,sync_scope:'company'};
  // While Laravel/API is disconnected this remains a local approval record only; saveBatch will not create sync_queue.
  return saveBatch([row]);
 }
 // الفهرس القائم idempotency_key كان لا يرى السجلات ذات idempotencyKey.
 // نفحص سجل الشركة داخل معاملة واحدة، ونضيف الاسم المفهرس فقط مع حفظ الأصل؛
 // لا حذف ولا تبديل معرفات ولا دمج صامت لرسائل مكررة.
 const smsAliasReady=new Set();
 async function ensureSmsIdempotencyAlias(db,company_id){
  if(smsAliasReady.has(company_id))return;
  await serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sms_messages','readwrite'),store=tx.objectStore('sms_messages'),seen=new Map();
   let problem=null;
   const abort=message=>{if(problem)return;problem=Error(message);try{tx.abort()}catch{}};
   const cursor=store.index('company_id').openCursor(IDBKeyRange.only(company_id));
   cursor.onsuccess=()=>{
    const cur=cursor.result;if(!cur)return;
    const row=cur.value||{},legacy=String(row.idempotencyKey||'').trim(),indexed=String(row.idempotency_key||'').trim();
    if(legacy&&indexed&&legacy!==indexed){abort('مفتاح منع تكرار الرسالة غير متطابق: '+row.id);return;}
    const key=indexed||legacy;
    if(key){
     const previous=seen.get(key);
     if(previous&&previous!==String(row.id)){abort('يوجد مفتاح رسالة مكرر، لم تُعدّل البيانات: '+key);return;}
     seen.set(key,String(row.id));
     if(!indexed)cur.update({...row,idempotency_key:key});
    }
    cur.continue();
   };
   cursor.onerror=()=>abort('تعذرت مراجعة فهرس الرسائل');
   tx.oncomplete=()=>resolve();
   tx.onabort=()=>reject(problem||tx.error||Error('فشلت تهيئة فهرس الرسائل، لم يُحذف أي سجل'));
   tx.onerror=()=>{};
  }));
  smsAliasReady.add(company_id);
 }
 async function saveSmsMessage(message,options={}){
  const s={...owner()},company_id=await uuidFor('companies',s.companyId),db=await open();
  const guard=()=>recoveryScopeMatches(s)&&(!options.scope||recoveryScopeMatches(options.scope));
  if(!guard())throw Error('SMS_SCOPE_CHANGED');
  await ensureSmsIdempotencyAlias(db,company_id);
  const originalKey=String(message.idempotencyKey||'').trim(),indexedKey=String(message.idempotency_key||'').trim();
  if(originalKey&&indexedKey&&originalKey!==indexedKey)throw Error('مفتاح منع تكرار الرسالة غير متطابق');
  const key=indexedKey||originalKey;
  const row={...clone(message),company_id,table:'sms_messages',created_at:message.createdAt||message.created_at||now(),updated_at:message.updatedAt||message.updated_at||now(),scheduled_at:message.scheduledAt||message.scheduled_at||null,sent_at:message.sentAt||message.sent_at||null};
  if(key)row.idempotency_key=key;
  if(!String(row.id||''))throw Error('معرف سجل الرسالة مفقود');
  await serialWrite(()=>new Promise((resolve,reject)=>{
   if(!guard())throw Error('SMS_SCOPE_CHANGED');
   const tx=db.transaction('sms_messages','readwrite'),store=tx.objectStore('sms_messages');
   let failure=null;
   const abort=error=>{if(failure)return;failure=Error(error);try{tx.abort()}catch{}};
   const previous=store.get(row.id);
   previous.onsuccess=()=>{
    if(previous.result&&String(previous.result.company_id)!==company_id){abort('لا يمكن نقل رسالة إلى شركة أخرى');return;}
    if(!guard()){abort('SMS_SCOPE_CHANGED');return;}
    const old=previous.result;
    if(old&&(old.historical_import===true||old.status==='imported_local')){abort('SMS_HISTORY_IMMUTABLE');return;}
    if(Object.hasOwn(options,'expected')){
     const expected=options.expected;
     if(expected===null?Boolean(old):(!old||!expected||String(old.id)!==String(expected.id)||['status','updatedAt','attempts','idempotencyKey','channel','phone','message','approvedAt','consentConfirmed','serverMessageId','dispatchUncertain'].some(k=>JSON.stringify(old[k]??null)!==JSON.stringify(expected[k]??null)))){abort('SMS_STALE_WRITE');return;}
    }
    if(old&&['sent','cancelled'].includes(old.status)&&row.status!==old.status){abort('SMS_TERMINAL_STATE');return;}
    // Preserve positive server evidence from the durable row, not a stale UI copy.
    const metadata=['server_adopted','server_origin','server_version','adoption_id','adopted_at','bootstrap_source','bootstrap_received_at','bootstrap_id_seen','bootstrap_revision_seen','server_company_id'];
    for(const field of metadata){delete row[field];if(previous.result&&Object.hasOwn(previous.result,field))row[field]=previous.result[field];}
    const write=()=>{if(!guard()){abort('SMS_SCOPE_CHANGED');return;}const saved=withFingerprint(row);Object.assign(row,saved);store.put(saved);};
    if(!key){write();return;}
    const lookup=store.index('idempotency_key').getAll(key);
    lookup.onsuccess=()=>{
     if((lookup.result||[]).some(other=>String(other.company_id)===company_id&&String(other.id)!==String(row.id))){
      abort('منع تكرار الرسالة: مفتاح الطلب مستخدم في سجل آخر');return;
     }
     write();
    };
    lookup.onerror=()=>abort('تعذرت مطابقة مفتاح منع تكرار الرسالة');
   };
   previous.onerror=()=>abort('تعذرت مراجعة سجل الرسالة قبل الحفظ');
   tx.oncomplete=()=>resolve(true);
   tx.onabort=()=>reject(failure||tx.error||Error('تعذر حفظ طلب الرسالة'));
   tx.onerror=()=>{};
  }));return row;
 }
 async function listSmsMessages(){
  const s=owner(),company_id=await uuidFor('companies',s.companyId),db=await open();
  await ensureSmsIdempotencyAlias(db,company_id);
  return new Promise((resolve,reject)=>{
   const tx=db.transaction('sms_messages','readonly'),store=tx.objectStore('sms_messages'),req=store.index('company_id').getAll(company_id);
   req.onsuccess=()=>resolve((req.result||[]).sort((a,b)=>String(b.createdAt||b.created_at||'').localeCompare(String(a.createdAt||a.created_at||''))));
   req.onerror=()=>reject(req.error||Error('تعذرت قراءة سجل الرسائل'));
  });
 }
 async function storageProfile(){
  const db=await open(),encoder=new TextEncoder(),stores=[...db.objectStoreNames],details=[];
  const jsonBytes=value=>{
   let blobBytes=0;const seen=new WeakSet();
   const walk=v=>{if(!v||typeof v!=='object')return;if(v instanceof Blob){blobBytes+=Number(v.size||0);return;}if(seen.has(v))return;seen.add(v);if(Array.isArray(v)){for(const x of v)walk(x);}else for(const x of Object.values(v))walk(x);};
   walk(value);let text='';try{text=JSON.stringify(value,(k,v)=>v instanceof Blob?{__blob:true,size:v.size,type:v.type}:v)||'';}catch{text='';}
   return encoder.encode(text).byteLength+blobBytes;
  };
  for(const name of stores){
   const result=await new Promise((resolve,reject)=>{let count=0,bytes=0;const tx=db.transaction(name,'readonly'),store=tx.objectStore(name),req=store.openCursor();
    req.onsuccess=()=>{const c=req.result;if(!c)return;count++;bytes+=jsonBytes(c.value);c.continue();};req.onerror=()=>reject(req.error||Error('تعذر تحليل '+name));tx.oncomplete=()=>resolve({name,count,bytes});tx.onabort=()=>reject(tx.error||Error('تعذر تحليل '+name));tx.onerror=()=>{};});
   details.push(result);
  }
  details.sort((a,b)=>b.bytes-a.bytes);
  return {dbName:NAME,dbVersion:VERSION,queueEnabled:syncQueueEnabled(),stores:details,totalBytes:details.reduce((n,x)=>n+x.bytes,0),totalRecords:details.reduce((n,x)=>n+x.count,0)};
 }
 // CORE02F: read-only, scoped classification; never infer a server receipt.
 function classifyRecoveryRows(q,c){
  const states=new Set(['pending','sending','failed','conflict','review_held','synced','superseded','cancelled']);
  const resolved=new Set(['resolved','closed','dismissed','dismissed_user','resolved_remote','resolved_local','resolved_obsolete','resolved_server_receipt']);
  const counts=Object.create(null),errors=Object.create(null),conflictStates=Object.create(null);
  const bump=(o,k)=>{o[k]=(o[k]||0)+1;};
  const safeCode=v=>typeof v==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(v)?v:'UNKNOWN';
  const active=q.filter(r=>SYNC_ACTIVE.has(r.status));
  const activeIds=new Set(active.map(r=>r.id).filter(Boolean));
  for(const r of q){bump(counts,states.has(r.status)?r.status:'unknown');if(['failed','conflict','review_held'].includes(r.status))bump(errors,safeCode(r.last_error_code));}
  let open=0,unlinkedOpen=0,unknown=0;
  for(const r of c){const status=r.status==='open'?'open':resolved.has(r.status)?r.status:'unknown';bump(conflictStates,status);if(status==='unknown')unknown++;if(status==='open'){open++;if(!r.local_command_id||!activeIds.has(r.local_command_id))unlinkedOpen++;}}
  return {mode:'read-only',queueScope:'current-workspace',conflictScope:'current-company',queueTotal:q.length,queueStates:counts,active:active.length,activeErrors:errors,conflictTotal:c.length,conflictStates,open,unlinkedOpen,unknown,serverVerified:false,requiresReview:open>0||unknown>0||Boolean(counts.unknown)||active.some(r=>['failed','conflict','review_held'].includes(r.status))};
 }
 async function recoveryInventory(){
  const s={...owner()},company=await uuidFor('companies',s.companyId),workspace=s.companyId+':'+s.userId,db=await open();
  if(!recoveryScopeMatches(s))throw Error('RECOVERY_SCOPE_CHANGED');
  const tx=db.transaction(['sync_queue','sync_conflicts'],'readonly');
  const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('RECOVERY_READ_ABORTED'));tx.onerror=()=>{};});
  try{const [q,c]=await Promise.all([once(tx.objectStore('sync_queue').index('workspace').getAll(workspace)),once(tx.objectStore('sync_conflicts').index('company_id').getAll(company))]);await done;if(!recoveryScopeMatches(s))throw Error('RECOVERY_SCOPE_CHANGED');return classifyRecoveryRows(q,c);}catch(e){try{tx.abort()}catch{}await done.catch(()=>{});throw e;}
 }
 // CORE02G: aggregate-only measurement; never modify rows or operation payloads.
 function payloadOverlapRow(row){
  const result={rows:1,payloadRows:0,invalidPayloads:0,payloadBytes:0,matchingFields:0,differingFields:0,matchingMemberBytes:0};
  if(!row||row.payload==null)return result;
  let value=row.payload;
  try{if(typeof value==='string')value=JSON.parse(value);if(!value||typeof value!=='object'||Array.isArray(value))throw Error('shape');
   const bytes=v=>new TextEncoder().encode(v).length;
   const stable=v=>{if(v===null||typeof v!=='object')return JSON.stringify(v);if(Array.isArray(v))return '['+v.map(stable).join(',')+']';if(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)throw Error('shape');return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';};
   result.payloadRows=1;result.payloadBytes=bytes(typeof row.payload==='string'?row.payload:JSON.stringify(value));
   for(const k of Object.keys(value)){if(k==='payload'||!Object.prototype.hasOwnProperty.call(row,k))continue;
    try{if(stable(row[k])===stable(value[k])){result.matchingFields++;result.matchingMemberBytes+=bytes(JSON.stringify(k)+':'+JSON.stringify(value[k]));}else result.differingFields++;}catch{result.differingFields++;}
   }
  }catch{result.invalidPayloads=1;}
  return result;
 }
 async function payloadOverlapInventory(){
  const s={...owner()},company=await uuidFor('companies',s.companyId),db=await open();
  if(!recoveryScopeMatches(s))throw Error('PAYLOAD_SCOPE_CHANGED');
  const names=['bookings','payments','booking_audit','payment_audit','customers','booking_items','products','addons'];
  const tables=await new Promise((resolve,reject)=>{const tx=db.transaction(names,'readonly'),out={};
   for(const name of names){const sums=out[name]={rows:0,payloadRows:0,invalidPayloads:0,payloadBytes:0,matchingFields:0,differingFields:0,matchingMemberBytes:0};
    const req=tx.objectStore(name).index('company_id').openCursor(company);
    req.onsuccess=()=>{const c=req.result;if(!c)return;const m=payloadOverlapRow(c.value);for(const k of Object.keys(sums))sums[k]+=m[k];c.continue();};
   }tx.oncomplete=()=>resolve(out);tx.onabort=()=>reject(tx.error||Error('PAYLOAD_READ_ABORTED'));tx.onerror=()=>{};
  });
  if(!recoveryScopeMatches(s))throw Error('PAYLOAD_SCOPE_CHANGED');
  return {mode:'read-only',scope:'current-company',schema:1,metric:'UTF-8 JSON member bytes; excludes commas; not recoverable disk space',tables};
 }
 async function storageHealth(){
  const [profile,identity,authority,queueRows]=await Promise.all([storageProfile(),identityAudit(),authorityAudit(),queue({includeTerminal:true})]);
  let recovery=null;try{recovery=await recoveryInventory();}catch{recovery={mode:"read-only",error:"RECOVERY_INVENTORY_UNAVAILABLE",serverVerified:false};}
  let payloadOverlap=null;try{payloadOverlap=await payloadOverlapInventory();}catch{payloadOverlap={mode:"read-only",error:"PAYLOAD_INVENTORY_UNAVAILABLE"};}
  let estimate=null,persisted=null;
  try{estimate=await navigator.storage?.estimate?.()||null;}catch{}
  try{persisted=await navigator.storage?.persisted?.();}catch{}
  const quota=Number(estimate?.quota||0),usage=Number(estimate?.usage||0),ratio=quota>0?usage/quota:0;
  const activeQueue=(queueRows||[]).filter(x=>['pending','sending','failed','conflict','review_held'].includes(String(x.status||'')));
  const warnings=[];
  if(!identity.healthy)warnings.push('identity');
  if(!authority.healthy)warnings.push('authority');
  if(ratio>=0.85)warnings.push('quota');
  if(activeQueue.some(x=>x.status==='conflict'))warnings.push('sync-conflict');
  if(recovery.requiresReview)warnings.push('recovery-review');
  if(recovery.error)warnings.push('recovery-inventory-unavailable');
  return {healthy:warnings.length===0,warnings,profile,identity,authority,recovery,payloadOverlap,queue:{total:(queueRows||[]).length,active:activeQueue.length,conflicts:activeQueue.filter(x=>x.status==='conflict').length,failed:activeQueue.filter(x=>x.status==='failed').length},browserStorage:{usage,quota,ratio:quota?Number((ratio*100).toFixed(2)):null,persisted}};
 }
 async function migrationReport(){const s=await stats();return {mirror:{total:0,changed:0,blocked:true,authority:'indexeddb'},tables:s,error:lastError};}
 // Stage 12: verify every foundational row before treating a retry as success.
 // A reused company ID or an incomplete workspace must never silently become another account.
 // Existing pre-2.15.78 startups: repair ONLY untouched generated packages.
 // Never rewrite a booking-linked, priced, renamed or manually hidden package.
 async function repairLegacyOnboardingPackages({company,activity,planned}={}){
  const session=scope();
  if(session?.demo!==true)return false;
  if(!session||session.companyId!==company?.id||!Array.isArray(planned)||planned.length!==5||!Array.isArray(company.selectedPackages)||!activity)return false;
  const catalog=Array.isArray(activity.packages)?activity.packages:[];
  const legacy=Array.from({length:5},(_,i)=>{const item=catalog[i]||{name:'الباقة '+(i+1),icon:'fa-star'};return typeof item==='string'?{name:item,icon:'fa-star'}:item;});
  const fallback=['العرض الأول','العرض الثاني','العرض الثالث','العرض الرابع','العرض الخامس'];
  const selections=new Set(company.selectedPackages.map(Number));
  const db=await open(),companyId=company.id;
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['booking_packages','bookings'],'readwrite');
   const store=tx.objectStore('booking_packages');
   let rows=null,bookings=null,changed=false;
   const check=()=>{
    if(rows===null||bookings===null)return;
    if(bookings!==0||rows.length!==5)return;
    const byLegacy=new Map(rows.map(r=>[r.legacy_id,r]));
    const sorted=legacy.map((_,i)=>byLegacy.get('p'+(i+1)));
    if(sorted.some((row,i)=>!row||row.company_id!==companyId||!row.built_in_local||Number(row.regular_price_minor)!==0||Number(row.season_price_minor)!==0||Number(row.default_deposit_minor)!==0||Number(row.package_version||1)!==1))return;
    const expectedStatuses=legacy.map((_,i)=>selections.has(i)?'active':'hidden');
    const isOldActivity=sorted.every((row,i)=>row.name===legacy[i].name&&row.status===expectedStatuses[i]);
    const isFallback=sorted.every((row,i)=>row.name===fallback[i]&&row.status==='active');
    if(!isOldActivity&&!isFallback)return;
    if(sorted.every((row,i)=>row.name===planned[i].name&&row.status===planned[i].status))return;
    const stamp=now();
    for(let i=0;i<5;i++){
     const row=sorted[i],item=planned[i];
     row.name=item.name;row.icon=item.icon||'fa-star';row.status=item.status;row.updated_at=stamp;
     store.put(row);
    }
    changed=true;
   };
   store.index('company_id').getAll(companyId).onsuccess=e=>{rows=e.target.result||[];check();};
   tx.objectStore('bookings').index('company_id').count(companyId).onsuccess=e=>{bookings=e.target.result;check();};
   tx.oncomplete=()=>resolve(changed);
   tx.onabort=()=>reject(tx.error||Error('تعذر إصلاح الباقات الأولية'));
   tx.onerror=()=>{};
  }));
 }
 // Recover a missing canonical package set only when all five cache entries belong
 // to the current workspace and existing bookings refer exclusively to those IDs.
 // Never overwrite, merge, delete, or reset existing durable packages.
 async function recoverMissingWorkspacePackages(){
  const session=scope();
  if(session?.demo!==true)return {recovered:false,reason:"server-catalog-only"};
  const candidates=typeof state!=='undefined'&&Array.isArray(state.packages)?state.packages:[];
  if(!session||candidates.length!==5||new Set(candidates.map(p=>String(p?.id))).size!==5)return {recovered:false,reason:'invalid-cache'};
  const companyId=await uuidFor('companies',session.companyId);
  const rows=[];
  for(const candidate of candidates){
   if(!candidate?.id||!String(candidate.name||'').trim())return {recovered:false,reason:'invalid-package'};
   const mapped=(await rowsFromState({entity:'booking_packages',id:candidate.id})).filter(r=>r.table==='booking_packages');
   if(mapped.length!==1||mapped[0].company_id!==companyId)return {recovered:false,reason:'invalid-mapping'};
   rows.push(mapped[0]);
  }
  if(new Set(rows.map(r=>r.id)).size!==5)return {recovered:false,reason:'duplicate-package-id'};
  const db=await open();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['companies','booking_packages','bookings'],'readwrite');
   let existing=null,bookings=null,company=null,failed=null,decided=false;
   const abort=message=>{failed=Error(message);try{tx.abort()}catch{}};
   const check=()=>{
    if(decided||existing===null||bookings===null||company===null)return;
    decided=true;
    if(!company||company.id!==companyId)return abort('هوية الشركة غير موجودة في قاعدة البيانات');
    if(existing.length)return; // never touch existing durable data
    const ids=new Set(rows.map(r=>r.id));
    if(bookings.some(b=>b.package_id&&!ids.has(b.package_id)))return abort('الحجوزات ترتبط بباقات مختلفة؛ يتطلب الأمر مراجعة البيانات');
    for(const row of rows)tx.objectStore('booking_packages').add(row);
   };
   tx.objectStore('companies').get(companyId).onsuccess=e=>{company=e.target.result||false;check();};
   tx.objectStore('booking_packages').index('company_id').getAll(companyId).onsuccess=e=>{existing=e.target.result||[];check();};
   tx.objectStore('bookings').index('company_id').getAll(companyId).onsuccess=e=>{bookings=e.target.result||[];check();};
   tx.oncomplete=()=>resolve({recovered:!!existing&&!existing.length,reason:existing?.length?'already-durable':'recovered'});
   tx.onabort=()=>reject(failed||tx.error||Error('تعذر حفظ الباقات الدائمة'));
  }));
 }
 async function setCompanyLogoObjectKey({companyId,userId,objectKey}={}){
  const session=window.OzanScope?.read?.();
  if(!session||session.companyId!==companyId||session.userId!==userId)throw Error('لا يمكن ربط شعار شركة أخرى بهذا الحساب');
  if(objectKey!=='media:company-logo')throw Error('مرجع الشعار غير معتمد');
  companyId=await uuidFor('companies',companyId);userId=await uuidFor('users',userId);
  const db=await open();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies'],'readwrite');
   const users=tx.objectStore('users'),companies=tx.objectStore('companies');
   let u=null,c=null;
   function commit(){
    if(!u||!c)return;
    if(u.company_id!==companyId||c.owner_user_id!==userId){try{tx.abort();}catch{};return;}
    c.logo_object_key=objectKey;if(c.identity_projection!==true)c.updated_at=now();companies.put(c);
   }
   users.get(userId).onsuccess=e=>{u=e.target.result;if(!u){tx.abort();return;}if(c)commit();};
   companies.get(companyId).onsuccess=e=>{c=e.target.result;if(!c){tx.abort();return;}if(u)commit();};
   tx.oncomplete=()=>resolve(true);
   tx.onabort=()=>reject(tx.error||Error('فشل توثيق شعار الشركة في قاعدة البيانات'));
  }));
 }
 async function onboardingUuid(companyId,table,legacy){
  const message='MYFNT-OFFLINE-ID-v2|'+[companyId,table,legacy].join('|');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(message)));
  const bytes=digest.slice(0,16);bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
  const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
 }
 async function provisionWorkspace({user,company,initialPackages,initialSettings={},serverIdentityOnly=false}={}){
  if(!user?.id||!company?.id||company.userId!==user.id||user.companyId!==company.id)throw Error('بيانات الحساب والشركة غير مترابطة');
  if(!isCanonicalUuid(user.id)||!isCanonicalUuid(company.id))throw Error('معرف المستخدم أو الشركة ليس UUID صالحًا؛ لم يبدأ إنشاء حساب غير قابل لحفظ الحجوزات');
  const db=await open(),company_id=company.id,user_id=user.id,stamp=now();
  // Laravel has already created the company and its complete configuration. A new
  // browser is NOT a new company. Do not manufacture catalog/settings/alert rows.
  if(serverIdentityOnly){
   return serialWrite(()=>new Promise((resolve,reject)=>{
    const tx=db.transaction(['users','companies'],'readwrite'),us=tx.objectStore('users'),cs=tx.objectStore('companies');
    const ur=us.get(user_id),cr=cs.get(company_id),all=us.getAll();let remaining=3,created=false,reason=null;
    function done(){if(--remaining)return;const u=ur.result,c=cr.result,phone=normalizedPhone(user.phone);
     const fail=message=>{reason=Error(message);tx.abort();};
     if(!phone||all.result.some(x=>x.id!==user_id&&normalizedPhone(x.phone_e164)===phone))return fail('رقم الهاتف مرتبط بالفعل بمساحة عمل محلية أخرى');
     if(u||c){if(!u||!c||u.company_id!==company_id||c.owner_user_id!==user_id||normalizedPhone(u.phone_e164)!==phone)return fail('تعارض في هوية الشركة المحلية');return;}
     us.add({id:user_id,company_id,legacy_id:user_id,name:user.name,phone_e164:user.phone,created_at:stamp,updated_at:stamp});
     cs.add({id:company_id,company_id,identity_projection:true,legacy_id:company_id,owner_user_id:user_id,name:company.name,type:company.type,currency:cc(company.currency),phone_1:String(company.phone_1??user.phone),logo_url:company.logo||null,created_at:stamp,updated_at:stamp});created=true;
    }
    for(const r of [ur,cr,all])r.onsuccess=done;
    tx.oncomplete=()=>resolve({created,company_id,user_id});tx.onabort=()=>reject(reason||tx.error||Error('تعذر حفظ هوية الشركة'));tx.onerror=()=>{};
   }));
  }
  const defaultAlertId=await onboardingUuid(company_id,'alert_rules','default-reminders');
  // All five slots are created in the SAME transaction as the user and company.
  // No login session exists here yet; derive canonical IDs from the explicit
  // company ID using the same UUIDv8 algorithm as uuidFor('booking_packages',id).
  const picked=initialPackages;
  if(!Array.isArray(picked)||picked.length!==5||picked.some((pkg,i)=>pkg?.id!=='p'+(i+1)||!['active','hidden'].includes(pkg.status)))
   throw Error('يجب تأسيس خمس باقات صالحة بحالاتها المختارة والمخفية');
  const packageRows=await Promise.all(picked.map(async pkg=>{
   const message='MYFNT-OFFLINE-ID-v2|'+[company_id,'booking_packages',pkg.id].join('|');
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(message)));
   const bytes=digest.slice(0,16);bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
   const h=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
   const id=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
   return {id,company_id,legacy_id:pkg.id,name:String(pkg.name||'').trim(),icon:String(pkg.icon||'fa-star'),
    regular_price_minor:Number.isSafeInteger(pkg.regular_price_minor)&&pkg.regular_price_minor>=0?pkg.regular_price_minor:0,season_price_minor:pkg.season_price_minor===null?null:(Number.isSafeInteger(pkg.season_price_minor)&&pkg.season_price_minor>=0?pkg.season_price_minor:0),default_deposit_minor:Number.isSafeInteger(pkg.default_deposit_minor)&&pkg.default_deposit_minor>=0?pkg.default_deposit_minor:0,currency:cc(company.currency),status:pkg.status,
    allow_double_booking:false,allow_discount:true,package_version:1,built_in_local:true,
    server_origin:true,server_version:Number.isSafeInteger(pkg.server_version)&&pkg.server_version>0?pkg.server_version:1,price_revision:Number.isSafeInteger(pkg.price_revision)&&pkg.price_revision>0?pkg.price_revision:1,created_at:stamp,updated_at:stamp};
  }));
  if(new Set(packageRows.map(p=>p.id)).size!==5||packageRows.some(p=>!p.name))throw Error('بيانات الباقات غير صالحة');
  let timedOut=false,liveTx=null;
  const work=serialWrite(()=>{
   if(timedOut)throw Error('انتهت مهلة إنشاء الحساب قبل بدء المعاملة');
   return new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies','company_settings','alert_rules','notifications','booking_packages'],'readwrite');liveTx=tx;
   const users=tx.objectStore('users'),companies=tx.objectStore('companies'),settings=tx.objectStore('company_settings'),alerts=tx.objectStore('alert_rules'),notifications=tx.objectStore('notifications'),packages=tx.objectStore('booking_packages');
   let created=false,abortReason=null;
   const fail=message=>{abortReason=Error(message);try{tx.abort()}catch{}};
   const ruleId=defaultAlertId,welcomeId=company_id+':welcome';
   const requests=[users.get(user_id),companies.get(company_id),settings.get(company_id),alerts.get(ruleId),notifications.get(welcomeId),users.getAll(),...packageRows.map(row=>packages.get(row.id))];
   const results=new Array(requests.length);let remaining=requests.length;
   requests.forEach((req,i)=>{req.onsuccess=()=>{
    results[i]=req.result;
    if(--remaining!==0)return;
    const [existingUser,existingCompany,existingSettings,existingRule,existingWelcome,allUsers,...existingPackages]=results;
    const normalizedPhone=String(user.phone||'').replace(/\s+/g,'');
    if((allUsers||[]).some(row=>row.id!==user_id&&String(row.phone_e164||'').replace(/\s+/g,'')===normalizedPhone))return fail('رقم الهاتف مرتبط بالفعل بمساحة عمل محلية أخرى');
    if(existingCompany||existingUser){
     if(!existingCompany||!existingUser||existingCompany.owner_user_id!==user_id||existingUser.company_id!==company_id||String(existingUser.phone_e164||'').replace(/\s+/g,'')!==normalizedPhone)return fail('تعارض في هوية الحساب والشركة؛ لم تُنشأ بيانات جديدة');
     if(!existingSettings||!existingRule||!existingWelcome||existingPackages.some((row,i)=>!row||row.company_id!==company_id||row.legacy_id!==packageRows[i].legacy_id))
      return fail('مساحة العمل السابقة غير مكتملة؛ يلزم إصلاحها دون إعادة التسجيل');
     return;
    }
    if(existingSettings||existingRule||existingWelcome||existingPackages.some(Boolean))return fail('وجدت سجلات تأسيس غير مرتبطة بحساب صالح');
    created=true;
    users.put({id:user_id,company_id,legacy_id:user.id,name:user.name,phone_e164:user.phone,created_at:stamp,updated_at:stamp});
    companies.put({id:company_id,company_id,identity_projection:true,legacy_id:company.id,owner_user_id:user_id,name:company.name,type:company.type,description:String(company.description||''),address:company.city?'الجمهورية اليمنية '+company.city:'',phone_1:String(company.phone_1??user.phone),logo_object_key:null,created_at:stamp,updated_at:stamp});
    // Local first-run defaults must agree with the values actually saved in MySQL.
    settings.put({id:company_id,company_id,
      language_tag:initialSettings.language_tag||'ar',
      calendar_kind:initialSettings.calendar_kind||'gregorian',
      currency:cc(company.currency),
      preferred_notification_time:initialSettings.preferred_notification_time||'09:00',
      season_enabled:initialSettings.season_enabled!==false,
      season_name:initialSettings.season_name||'موسم',
      season_start_mmdd:initialSettings.season_start_mmdd||'03-10',
      season_end_mmdd:initialSettings.season_end_mmdd||'09-30',
      reminder_days:initialSettings.reminder_days||[10,7,3,1,0],
      timezone_name:initialSettings.timezone_name||'Asia/Aden',
      profile_snapshot:initialSettings.profile_snapshot||{},
      sync_mode:initialSettings.sync_mode||'manual',server_origin:true,server_version:1,created_at:stamp,updated_at:stamp});
    alerts.put({id:ruleId,company_id,name:'تذكيرات الشركة الافتراضية',event_code:'booking_reminder',enabled:false,server_origin:true,server_version:1,created_at:stamp,updated_at:stamp});
    notifications.put({id:welcomeId,company_id,user_id,type:'account_created',title:'تم إنشاء مساحة العمل',body:'يمكنك تخصيص بيانات الشركة وإعدادات التنبيهات الآن',read:false,created_at:stamp,updated_at:stamp});
    for(const row of packageRows)packages.put(row);
   };});
   tx.oncomplete=()=>resolve({created,company_id,user_id});
   tx.onabort=()=>reject(abortReason||tx.error||Error('تعذر إكمال تهيئة الشركة محليًا'));
  });
  });
  let timer=null;
  try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;try{liveTx?.abort();}catch{}reject(Error('تأخر حفظ الحساب في IndexedDB. أُلغيت المحاولة؛ أغلق تبويبات مايفنت الأخرى وأعد المحاولة.'));},22000);})]);}
  finally{clearTimeout(timer);}
 }
 // Offline workspace access requires durable tenant identity only, NOT onboarding artifacts.
 // The welcome notification can expire, alert rules can be edited or removed, and
 // neither of these operations is allowed to lock a valid company out of its bookings.
 async function inspectOfflineWorkspaceAccess({userId,companyId}={}){
  if(!userId||!companyId||!isCanonicalUuid(userId)||!isCanonicalUuid(companyId))
   return {state:'needs_review',reason:'INVALID_WORKSPACE_IDENTITY'};
  const db=await open();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies'],'readonly');
   let user=null,company=null;
   tx.objectStore('users').get(userId).onsuccess=e=>{user=e.target.result||null;};
   tx.objectStore('companies').get(companyId).onsuccess=e=>{company=e.target.result||null;};
   tx.oncomplete=()=>{
    if(!user&&!company){resolve({state:'absent',reason:'IDENTITY_ROWS_ABSENT'});return;}
    if(!user||!company||String(user.company_id)!==String(companyId)||
       String(company.owner_user_id)!==String(userId)){
     resolve({state:'needs_review',reason:'WORKSPACE_IDENTITY_MISMATCH'});return;
    }
    resolve({state:'ready',reason:'IDENTITY_MATCHED',companyId,userId});
   };
   tx.onerror=()=>reject(tx.error||Error('تعذر قراءة هوية الشركة المحلية'));
   tx.onabort=()=>reject(tx.error||Error('تعذر فحص هوية الشركة المحلية'));
  });
 }
 // Stage 16: inspect an interrupted signup read-only; never infer ownership from localStorage alone.
 async function inspectWorkspaceProvision({userId,companyId,phone}={}){
  if(!userId||!companyId||!phone)throw Error('بيانات فحص التأسيس غير مكتملة');
  const db=await open(),defaultAlertId=await onboardingUuid(companyId,'alert_rules','default-reminders');
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies','company_settings','alert_rules','notifications'],'readonly');
   const keys={users:userId,companies:companyId,company_settings:companyId,alert_rules:defaultAlertId,notifications:companyId+':welcome'};
   const rows={};let failed=false;
   Object.entries(keys).forEach(([name,key])=>{const req=tx.objectStore(name).get(key);req.onsuccess=()=>{rows[name]=req.result||null;};});
   tx.onerror=()=>{failed=true;reject(tx.error||Error('تعذر فحص سجلات التأسيس'));};
   tx.oncomplete=()=>{if(failed)return;
    const u=rows.users,c=rows.companies;
    const present=Object.values(rows).filter(Boolean).length;
    const ownerMatches=Boolean(u&&c&&u.company_id===companyId&&c.owner_user_id===userId&&String(u.phone_e164||'').replace(/\s+/g,'')===String(phone).replace(/\s+/g,''));
    const associated=['company_settings','alert_rules','notifications'].every(k=>rows[k]&&rows[k].company_id===companyId);
    const welcomeMatches=rows.notifications?.user_id===userId;
    resolve({state:present===0?'absent':ownerMatches&&associated&&welcomeMatches&&present===5?'complete':'needs_review',present,total:5,ownerMatches,associated,welcomeMatches});
   };
  });
 }
 // Stage 14: rollback an unpublished brand-new workspace only after verifying every
 // provisioned row still belongs to the exact signup attempt. Never delete existing data.
 async function rollbackUnpublishedWorkspace({userId,companyId,phone}={}){
  if(!userId||!companyId||!phone)throw Error('بيانات التراجع غير مكتملة');
  const db=await open(),ruleId=await onboardingUuid(companyId,'alert_rules','default-reminders');return serialWrite(()=>new Promise((resolve,reject)=>{
   const names=['users','companies','company_settings','alert_rules','notifications','booking_packages'];
   const tx=db.transaction(names,'readwrite');let reason=null,read=0,rows={};
   const welcomeId=companyId+':welcome';
   const keys={users:userId,companies:companyId,company_settings:companyId,alert_rules:ruleId,notifications:welcomeId};
   const fail=msg=>{reason=Error(msg);try{tx.abort()}catch{}};
   const pkgRows=[];
   const pkgReq=tx.objectStore('booking_packages').index('company_id').getAll(companyId);
   pkgReq.onsuccess=()=>{pkgRows.push(...(pkgReq.result||[]));check();};
   const check=()=>{
    if(read!==5||!pkgReq.readyState||pkgReq.readyState!=='done')return;
    const u=rows.users,c=rows.companies,settings=rows.company_settings,alert=rows.alert_rules,note=rows.notifications;
    if(!u||!c||!settings||!alert||!note||u.company_id!==companyId||c.owner_user_id!==userId||u.phone_e164!==phone||settings.company_id!==companyId||alert.company_id!==companyId||note.company_id!==companyId||note.user_id!==userId)return fail('لا يمكن التراجع: تغيرت سجلات التأسيس');
    if(pkgRows.length!==5||pkgRows.some(p=>p.company_id!==companyId||!/^p[1-5]$/.test(p.legacy_id)||Number(p.regular_price_minor)!==0||Number(p.season_price_minor)!==0)||new Set(pkgRows.map(p=>p.legacy_id)).size!==5)return fail('لا يمكن التراجع عن باقات تغيّرت بعد تأسيسها');
    for(const [name,key] of Object.entries(keys))tx.objectStore(name).delete(key);
    for(const p of pkgRows)tx.objectStore('booking_packages').delete(p.id);
   };
   for(const name of ['users','companies','company_settings','alert_rules','notifications']){tx.objectStore(name).get(keys[name]).onsuccess=e=>{rows[name]=e.target.result;read++;check();};}
   tx.oncomplete=()=>resolve({rolledBack:true});
   tx.onabort=()=>reject(reason||tx.error||Error('تعذر التراجع عن التأسيس'));
  }));
 }
 // Keep locally authenticated profile identity rows consistent with the company settings repository.
 async function updateIdentityProfile({userId,companyId,userName,companyName}={}){
  if(!userId||!companyId||!String(userName||'').trim()||!String(companyName||'').trim())throw Error('بيانات الهوية غير مكتملة');
  companyId=await uuidFor('companies',companyId);userId=await uuidFor('users',userId);
  const db=await open();return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies'],'readwrite');let result=null;
   const ur=tx.objectStore('users').get(userId),cr=tx.objectStore('companies').get(companyId);
   let u,c;const commit=()=>{if(!u||!c)return;if(u.company_id!==companyId||c.owner_user_id!==userId){tx.abort();return;}const updated_at=now();u.name=userName;u.updated_at=updated_at;c.name=companyName;c.updated_at=updated_at;tx.objectStore('users').put(u);tx.objectStore('companies').put(c);result=true;};
   ur.onsuccess=()=>{u=ur.result;if(!u){tx.abort();return;}if(c)commit();};
   cr.onsuccess=()=>{c=cr.result;if(!c){tx.abort();return;}if(u)commit();};
   tx.oncomplete=()=>resolve(result);
   tx.onabort=()=>reject(tx.error||Error('تعذر تحديث هوية الشركة'));
   tx.onerror=()=>{};
  }));
 }
 // Stage 07: keep the canonical company identity in step with company settings edits.
 async function updateCompanyName({companyId,userId,name}={}){
  name=String(name||'').trim();
  if(!companyId||!userId||!name)throw Error('اسم الشركة أو جلسة المستخدم غير صالحة');
  companyId=await uuidFor('companies',companyId);userId=await uuidFor('users',userId);
  const db=await open();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('companies','readwrite');const store=tx.objectStore('companies');
   let changed=false,abortReason=null;
   const req=store.get(companyId);
   req.onsuccess=()=>{
    const row=req.result;
    if(!row||row.owner_user_id!==userId){abortReason=Error('الشركة لا تطابق مالك الجلسة');tx.abort();return;}
    if(row.name===name)return;
    row.name=name;row.updated_at=now();store.put(row);changed=true;
   };
   tx.oncomplete=()=>resolve({changed,company_id:companyId});
   tx.onabort=()=>reject(abortReason||tx.error||Error('تعذر تحديث سجل الشركة'));
  }));
 }
 // Stage 13: reconcile missing local identity rows for pre-provision accounts only.
 // Never overwrite an existing owner or silently transfer a company to another user.
 async function ensureWorkspaceIdentity({companyId,userId}={}){
  const session=scope(),auth=window.OzanAuth?.data;
  if(!session||session.companyId!==companyId||session.userId!==userId)throw Error('جلسة الشركة تغيرت؛ أعد تسجيل الدخول');
  const user=auth?.users?.find(x=>x.id===userId&&x.companyId===companyId);
  const company=auth?.companies?.find(x=>x.id===companyId&&x.userId===userId);
  if(!user||!company)throw Error('تعذر مطابقة الحساب والشركة في سجل الهوية المحلي');
  // Browser/preview IDs (including demo fixture IDs) are NOT database keys.
  // Always resolve the canonical UUID through the same mapper used for bookings.
  const companyUuid=await uuidFor('companies',companyId),userUuid=await uuidFor('users',userId);
  const db=await open();
  // RC175: established workspace need not queue an exclusive write transaction.
  // Exact existing identity only; repairs and alias/ownership cases retain the old write path.
  const fast=await new Promise((resolve,reject)=>{const tx=db.transaction(['users','companies'],'readonly');let u,c;
   tx.objectStore('users').get(userUuid).onsuccess=e=>{u=e.target.result;};tx.objectStore('companies').get(companyUuid).onsuccess=e=>{c=e.target.result;};
   tx.oncomplete=()=>resolve(Boolean(u&&c&&u.company_id===companyUuid&&String(u.legacy_id||'')===String(userId)&&normalizedPhone(u.phone_e164)===normalizedPhone(user.phone)&&c.owner_user_id===userUuid&&String(c.legacy_id||'')===String(companyId)));
   tx.onabort=()=>reject(tx.error||Error('فشل فحص هوية الشركة المحلية'));tx.onerror=()=>{};
  });
  const current=scope();if(!current||current.companyId!==companyId||current.userId!==userId||String(current.sessionId||'')!==String(session.sessionId||''))throw Error('جلسة الشركة تغيرت؛ أعد تسجيل الدخول');
  if(fast)return {created:0,company_id:companyUuid,user_id:userUuid};
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['users','companies'],'readwrite'),us=tx.objectStore('users'),cs=tx.objectStore('companies');
   let u,c,reads=0,created=0,reason=null;
   const fail=message=>{reason=Error(message);try{tx.abort();}catch{}};
   const reconcile=()=>{
    if(++reads!==2)return;
    if(u&&(u.company_id!==companyUuid||String(u.legacy_id||'')!==String(userId)||normalizedPhone(u.phone_e164)!==normalizedPhone(user.phone)))
     return fail('تعارض في هوية المستخدم المحفوظة؛ لم يُغيّر أي سجل');
    // Legacy aliases can differ after the same canonical company UUID was
    // provisioned locally and later confirmed by Laravel. Do not reject solely
    // on that alias: the canonical company key, verified phone, current owner
    // (or a separately verified previous owner below) establish identity.
    const aliasMismatch=Boolean(c&&String(c.legacy_id||'')!==String(companyId));
    const verifiedCurrentOwner=Boolean(u&&c&&u.company_id===companyUuid&&
     c.owner_user_id===userUuid&&
     normalizedPhone(u.phone_e164)&&
     normalizedPhone(u.phone_e164)===normalizedPhone(user.phone));
    if(aliasMismatch&&c?.owner_user_id===userUuid&&!verifiedCurrentOwner)
     return fail('اسم الشركة المرجعي مختلف والمالك/الهاتف غير متطابقين؛ لم يُعدّل أي سجل');
    if(aliasMismatch&&c&&!c.owner_user_id)
     return fail('مرجع الشركة مختلف ولا يوجد مالك محلي موثّق؛ لم يُعدّل أي سجل');
    // اختلاف UUID للمالك بعد ترحيل الهوية لا يعني بالضرورة نقل الملكية.
    // لا نصالحه إلا إن كان سجل المالك القديم في الشركة نفسها وبرقم الهاتف نفسه.
    // أي اختلاف شركة أو هاتف يمنع الكتابة، ولا يتم حذف المالك القديم.
    if(c?.owner_user_id&&c.owner_user_id!==userUuid){
     const oldRequest=us.get(c.owner_user_id);
     oldRequest.onsuccess=e=>{
      const previous=e.target.result;
      const safe=previous&&previous.company_id===companyUuid&&
       normalizedPhone(previous.phone_e164)&&
       normalizedPhone(previous.phone_e164)===normalizedPhone(user.phone)&&
       (!u||u.company_id===companyUuid);
      if(!safe)return fail('تعارض ملكية الشركة: المالك القديم لا يطابق الشركة والهاتف الموثقين محليًا؛ لم يُغيّر أي سجل');
      const stamp=now();
      cs.put({...c,owner_user_id:userUuid,...(aliasMismatch?{legacy_id:companyId}:{}),updated_at:stamp});created++;
      if(!u){us.put({id:userUuid,company_id:companyUuid,legacy_id:userId,name:user.name||'',phone_e164:user.phone||'',created_at:stamp,updated_at:stamp});created++;}
     };
     oldRequest.onerror=()=>fail('تعذر التحقق من سجل المالك القديم؛ لم تتغير الملكية');
     return;
    }
    const stamp=now();
    if(!u){us.put({id:userUuid,company_id:companyUuid,legacy_id:userId,name:user.name||'',phone_e164:user.phone||'',created_at:stamp,updated_at:stamp});created++;}
    if(!c){cs.put({id:companyUuid,company_id:companyUuid,identity_projection:true,legacy_id:companyId,owner_user_id:userUuid,name:company.name||'',type:company.type||'',logo_object_key:null,created_at:stamp,updated_at:stamp});created++;}
    else if(!c.owner_user_id){cs.put({...c,owner_user_id:userUuid,updated_at:stamp});created++;}
    else if(aliasMismatch&&verifiedCurrentOwner){cs.put({...c,legacy_id:companyId,updated_at:stamp});created++;}
   };
   us.get(userUuid).onsuccess=e=>{u=e.target.result;reconcile();};
   cs.get(companyUuid).onsuccess=e=>{c=e.target.result;reconcile();};
   tx.oncomplete=()=>resolve({created,company_id:companyUuid,user_id:userUuid});
   tx.onabort=()=>reject(reason||tx.error||Error('فشل توحيد هوية الشركة المحلية'));
  }));
 }
 // RC249: initialize only an explicitly new local visitor, never overwrite an existing tenant.
 async function seedVisitorPackages({companyId,userId,preset}={}){
  const initial=scope(),same=()=>{const n=scope();return n?.demo===true&&n.companyId===companyId&&n.userId===userId&&n.sessionId===initial?.sessionId&&!n.serverVerified;};
  const company=window.OzanAuth?.data?.companies?.find(c=>c.id===companyId&&c.userId===userId&&c.isVisitorTrial===true&&[1,2].includes(c.visitorPresetVersion));
  if(!same()||!company)throw Error('تهيئة الباقات متاحة لمساحة زائر محلية جديدة فقط');
  const validPreset=Array.isArray(preset)&&preset.length===5&&preset.every(p=>p&&typeof p.name==='string'&&p.name.trim().length>0&&p.name.length<=180&&typeof p.icon==='string'&&/^fa-[a-z0-9-]{1,60}$/.test(p.icon));
  if(company.visitorPresetVersion===2&&!validPreset)throw Error('قالب الزائر المحفوظ غير صالح');
  const activity=company.visitorPresetVersion===2?{id:company.type,packages:preset}:window.MyfntVisitorActivityCatalog?.find(x=>x.id===company.type);
  if(!activity||activity.packages.length!==5)throw Error('قالب نشاط الزائر غير متاح');
  const identity=await ensureWorkspaceIdentity({companyId,userId});
  if(!same())throw Error('تغيرت مساحة الزائر');
  const cid=identity.company_id,uid=identity.user_id,stamp=now();
  const plan=window.MyfntOnboardingPackages.build(activity,company.developerLocal===true?[0,1,2,3,4]:[0]);
  const rows=await Promise.all(plan.map(async p=>{const r=await window.MyfntMappers.package.toRow(p,{uuidFor,company_id:cid,currency:'YER'});assertCoreRow('booking_packages',r);if(r.company_id!==cid)throw Error('نطاق الباقة غير صالح');return withFingerprint({...r,local_version:1,server_version:0,server_origin:false,created_at:stamp,updated_at:stamp});}));
  if(!same()||new Set(rows.map(r=>r.id)).size!==5)throw Error('تغيرت مساحة الزائر أو تكررت معرفات الباقات');
  const db=await open();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   if(!same())return reject(Error('تغيرت مساحة الزائر'));
   const tx=db.transaction(['companies','users','booking_packages','bookings','payments'],'readwrite'),ps=tx.objectStore('booking_packages');
   const requests=[tx.objectStore('companies').get(cid),tx.objectStore('users').get(uid),ps.index('company_id').count(cid),tx.objectStore('bookings').index('company_id').count(cid),tx.objectStore('payments').index('company_id').count(cid),...rows.map(r=>ps.get(r.id))];
   let remaining=requests.length,result=null,error=null;
   const fail=message=>{error=Error(message);try{tx.abort();}catch(_){}};
   for(const request of requests)request.onsuccess=()=>{if(--remaining)return;
    const [c,u,packages,bookings,payments,...existing]=requests.map(r=>r.result);
    if(!same()||!c||!u||c.owner_user_id!==uid||u.company_id!==cid)return fail('تغيرت هوية مساحة الزائر');
    if(packages||bookings||payments){result={seeded:false,reason:'existing-data-preserved'};return;}
    if(existing.some(Boolean))return fail('وجد تعارض في معرفات الباقات');
    for(const r of rows)ps.add(r);result={seeded:true,count:5};
   };
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(error||tx.error||Error('تعذر إنشاء الباقات التجريبية'));tx.onerror=()=>{};
  }));
 }
 // Stage 19: configuration revision ledger. Local drafts are never misrepresented as server-approved.
 // The server must return an authenticated, versioned canonical snapshot before rejection rollback.
 async function configurationEntityRevision(companyId,entityType,entityId){
  if(!companyId||String(owner().companyId)!==String(companyId))throw Error('نطاق الشركة غير صحيح');
  if(!CONFIGURATION_TABLES.has(entityType)||!entityId)throw Error('نوع أو معرف الإعداد غير صالح');
  const db=await open(),key='config-entity-revision:'+companyId+':'+entityType+':'+entityId;
  return (await once(db.transaction('local_meta','readonly').objectStore('local_meta').get(key)))?.value||null;
 }
 async function configurationRevision(companyId){
  if(!companyId || String(owner().companyId)!==String(companyId))throw Error('نطاق الشركة غير صحيح');
  const db=await open();return (await once(db.transaction('local_meta','readonly').objectStore('local_meta').get('config-revision:'+companyId)))?.value||null;
 }
 async function applyServerConfigurationDecision({companyId,decision,serverVersion,serverSettings,serverCompany,reason,localRevision}={}){
  if(!companyId||String(owner().companyId)!==String(companyId))throw Error('نطاق الشركة غير صحيح');
  if(!['approved','rejected'].includes(decision)||!Number.isSafeInteger(serverVersion)||serverVersion<1)throw Error('قرار الخادم أو رقم النسخة غير صالح');
  if(!serverSettings||serverSettings.company_id!==companyId||serverSettings.id!==companyId)throw Error('يلزم سجل إعدادات معتمد من الخادم ومطابق للشركة');
  if(!serverCompany||serverCompany.id!==companyId||String(serverCompany.owner_user_id||'')!==String(owner().userId))throw Error('يلزم سجل شركة معتمد ومطابق للمالك');
  const db=await open();return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['local_meta','company_settings','companies'],'readwrite');
   const meta=tx.objectStore('local_meta'),settings=tx.objectStore('company_settings'),companies=tx.objectStore('companies');
   const key='config-revision:'+companyId,req=meta.get(key);let result=null;
   req.onsuccess=()=>{
    const previous=req.result?.value||null;
    if(previous?.serverVersion && serverVersion<previous.serverVersion){tx.abort();return;}
    // Never roll back or overwrite edits made after the submitted revision.
    if(previous?.status!=='pending'||!localRevision||localRevision!==previous.localRevision){tx.abort();return;}
    const value={status:decision==='approved'?'approved':'rejected',serverVersion,updatedAt:now(),reason:decision==='rejected'?String(reason||'server_rejected').slice(0,300):null,
      previousLocalRevision:previous?.localRevision||null};
    settings.put(withFingerprint({...clone(serverSettings)}));companies.put({...clone(serverCompany)});
    meta.put({id:key,workspace:getWorkspace(),value,updated_at:now()});result=value;
   };
   tx.oncomplete=()=>resolve(result);
   tx.onabort=()=>reject(tx.error||Error('تعذر اعتماد قرار الخادم؛ احتفظنا بالإعدادات المحلية'));
  }));
 }
 // Stage 08: company identity and company settings commit in one IDB transaction.
 // Only the exact durable revision accepted by Laravel can become approved.
 // A newer local edit stays pending even when an older request returns late.
 async function acknowledgeCompanyProfileRevision({companyId,localRevision,serverVersion}={}){
  companyId=await uuidFor('companies',companyId);
  if(!localRevision||!Number.isSafeInteger(serverVersion)||serverVersion<1)throw Error('إقرار إعدادات الشركة غير مكتمل');
  const db=await open(),key='config-revision:'+companyId;
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction('local_meta','readwrite'),store=tx.objectStore('local_meta'),req=store.get(key);let result=false;
   req.onsuccess=()=>{const old=req.result?.value;
    if(old?.status!=='pending'||old.localRevision!==localRevision)return;
    store.put({id:key,workspace:getWorkspace(),updated_at:now(),value:{...old,status:'approved',serverVersion,updatedAt:now()}});
    result=true;
   };
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('تعذر حفظ إقرار إعدادات الشركة'));
  }));
 }
 async function commitCompanyProfile({companyId,userId,profile}={}){
  if(!companyId||!userId||!profile||typeof profile!=='object')throw Error('بيانات الشركة أو الجلسة غير مكتملة');
  const c=profile.company||{};
  if(Object.prototype.hasOwnProperty.call(c,'name')&&!String(c.name||'').trim())throw Error('اسم الشركة مطلوب');
  companyId=await uuidFor('companies',companyId);userId=await uuidFor('users',userId);
  const db=await open();
  return serialWrite(()=>new Promise((resolve,reject)=>{
   const tx=db.transaction(['companies','company_settings','local_meta'],'readwrite');
   const companyStore=tx.objectStore('companies'),settingsStore=tx.objectStore('company_settings');
   let abortReason=null,company=null,settings=null,companyLoaded=false,settingsLoaded=false,changed=false;
   const abort=message=>{abortReason=Error(message);tx.abort();};
   const write=()=>{
    if(!companyLoaded||!settingsLoaded)return;
    if(!company||company.owner_user_id!==userId){abort('الشركة لا تطابق صاحب الحساب');return;}
    if(settings&&settings.company_id!==companyId){abort('سجل الإعدادات مرتبط بشركة أخرى');return;}
    const stamp=now();
    const name=Object.prototype.hasOwnProperty.call(c,'name')?String(c.name).trim():String(company.name||'').trim();
    if(!name){abort('اسم الشركة مطلوب');return;}
    const nextCompany={...company,name};
    for(const [field,source] of [['description','description'],['address','addresses'],['phone_1','phone'],['phone_2','phone2'],['booking_receipt_terms','terms'],['receipt_notes','receiptNotes']]){
      if(Object.prototype.hasOwnProperty.call(c,source))nextCompany[field]=c[source]??'';
    }
    // Save partial profile edits without resetting unrelated company settings.
    // Explicit false, empty strings and null are preserved when supplied by the caller.
    const previousSnapshot=(settings?.profile_snapshot&&typeof settings.profile_snapshot==='object')?settings.profile_snapshot:{};
    const mergeProfile=(oldPart,newPart)=>{
      if(!newPart||typeof newPart!=='object'||Array.isArray(newPart))return newPart===undefined?(oldPart===undefined?undefined:clone(oldPart)):clone(newPart);
      const result=(oldPart&&typeof oldPart==='object'&&!Array.isArray(oldPart))?clone(oldPart):{};
      for(const [key,value] of Object.entries(newPart))result[key]=mergeProfile(result[key],value);
      return result;
    };
    const snapshot=mergeProfile(previousSnapshot,profile);
    const previousSettings=settings||{id:companyId,company_id:companyId,created_at:stamp};
    const preferences=snapshot.preferences||{},season=snapshot.season||{};
    const own=(object,key)=>Object.prototype.hasOwnProperty.call(object||{},key);
    const nextSettings={...previousSettings,profile_snapshot:snapshot};
    if(own(preferences,'language'))nextSettings.language_tag=preferences.language;
    if(own(preferences,'calendar'))nextSettings.calendar_kind=preferences.calendar;
    if(own(preferences,'currency'))nextSettings.currency=String(preferences.currency);
    if(own(preferences,'syncMode'))nextSettings.sync_mode=preferences.syncMode;
    if(own(season,'enabled'))nextSettings.season_enabled=Boolean(season.enabled);
    if(own(season,'name'))nextSettings.season_name=season.name;
    if(own(season,'start'))nextSettings.season_start_mmdd=String(season.start||'').slice(5);
    if(own(season,'end'))nextSettings.season_end_mmdd=String(season.end||'').slice(5);
    if(own(snapshot,'communication'))nextSettings.communication_policy=clone(snapshot.communication||{});
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(!equal(Object.fromEntries(Object.keys(nextCompany).filter(k=>k!=='updated_at').map(k=>[k,company[k]])),Object.fromEntries(Object.keys(nextCompany).filter(k=>k!=='updated_at').map(k=>[k,nextCompany[k]])))){nextCompany.updated_at=stamp;companyStore.put(nextCompany);changed=true;}
    if(!settings||Object.keys(nextSettings).some(k=>k!=='local_version'&&!equal(settings[k],nextSettings[k]))){
      // تزداد مراجعة الإعدادات فقط عند تغير المحتوى، وتثبت في نفس معاملة الشركة.
      nextSettings.updated_at=stamp;
      nextSettings.local_version=Number(settings?.local_version||0)+1;
      if(!Number.isSafeInteger(nextSettings.local_version)){abort('رقم إصدار الإعدادات تجاوز حدود الدقة');return;}
      settingsStore.put(withFingerprint(nextSettings));changed=true;
    }
    if(changed){const meta=tx.objectStore('local_meta'),key='config-revision:'+companyId,request=meta.get(key);
      request.onsuccess=()=>{const previous=request.result?.value||{};meta.put({id:key,workspace:getWorkspace(),updated_at:stamp,
        value:{status:'pending',localRevision:crypto.randomUUID(),serverVersion:previous.serverVersion||Number(settings?.server_version||0),updatedAt:stamp}});};}
   };
   companyStore.get(companyId).onsuccess=e=>{company=e.target.result;companyLoaded=true;write();};
   settingsStore.get(companyId).onsuccess=e=>{settings=e.target.result;settingsLoaded=true;write();};
   tx.oncomplete=()=>resolve({company_id:companyId,changed});
   tx.onabort=()=>reject(abortReason||tx.error||Error('فشل حفظ هوية الشركة وإعداداتها معًا'));
  }));
 }
 // The normal writer owns restore serialization. No UI or automatic
 // dispatcher may enable this entry point before the edit lifecycle is ready.
 function productionPricingReady(){const s=scope(),p=window.MyfntBookingDetailsFeatures?.snapshot?.();return !!s?.companyId&&p?.company_id===s.companyId&&(typeof p.pricing_enabled==='boolean'?p.pricing_enabled:p.pricing_pilot===true)&&p.features?.details===true;}
 function creationDetailsReady(){return CREATION_DETAILS_LOCAL_ENABLED&&MIXED_SYNC_ENABLED&&productionPricingReady();}
 function detailEditReady(){return DETAIL_EDIT_LOCAL_ENABLED&&MIXED_SYNC_ENABLED&&productionPricingReady();}
 async function commitFinancialDetails(bookingId,inputs,options){
  if(!detailEditReady())throw Object.assign(Error('التعديل المالي للتفاصيل غير جاهز.'),{code:'DETAIL_EDIT_NOT_READY'});
  return serialWrite(async()=>{const s=owner(),same=()=>scope()?.companyId===s.companyId&&scope()?.userId===s.userId&&scope()?.sessionId===s.sessionId;
   if(s.serverVerified&&!(await window.MyfntBootstrap?.status?.())?.workingReady)throw Error('BOOTSTRAP_NOT_READY');
   if(!same())throw Error('CATALOG_SCOPE_CHANGED');
   const rules=window.MyfntCatalogLocalWrite,pricing=window.MyfntBookingCreationDraft?.(rules);if(typeof window.MyfntSyncGuard?.prepareDetailEdit!=='function')throw Error('DETAIL_EDIT_NOT_READY');
   const repo=rules.repository({scope,open,uuid:()=>crypto.randomUUID(),now,transportReady:()=>CATALOG_CAPABILITY.transportReady,detailEditReady,pricing,validateEditCommands:commands=>window.MyfntSyncGuard.prepareDetailEdit(commands,{companyId:s.companyId}),prepareBooking:r=>{assertCoreRow('bookings',r);return withFingerprint(r);},flags:s=>Object.fromEntries(['details','products','addons','duplicate_check'].map(f=>[f,window.MyfntBookingDetailsFeatures?.allows?.(f,s.companyId)===true]))});
   const result=await repo.saveFinancialEdit(bookingId,inputs,options);
   if(result.committed&&!result.scopeChanged&&same()){document.dispatchEvent(new CustomEvent('myfnt:finance-data-committed',{detail:{bookingId,details:true}}));document.dispatchEvent(new CustomEvent('myfnt:catalog-local-committed'));document.dispatchEvent(new CustomEvent('myfnt:local-sync-queued',{detail:{details:true}}));}return result;
  });
 }
 window.MyfntLocal=Object.freeze({open,requeueReviewedMixedCatalog,detailEditReady,commitFinancialDetails,entityRegistry:ENTITY_REGISTRY,catalogAudit,exportOperationalCatalog,inspectFinancialQueue:async()=>{const rows=await queue();return rows.map(c=>({transaction:c.transaction_id||null,op_id:c.op_id,table:c.entity_type,id:c.entity_id,booking:c.entity_type==='bookings'?c.entity_id:c.payload?.booking_id||c.queue_booking_id||null,payment:c.payload?.payment_id||(c.entity_type==='payments'?c.entity_id:null),operation:c.operation,amount:c.payload?.amount_minor??c.payload?.corrected_amount_minor??null,direction:c.payload?.direction??null,created:c.created_at,order:c.queue_group_order??null,base_version:c.base_version,status:c.status,attempts:c.attempts,error:c.last_error_code??null,http_status:c.last_http_status??null,retryable:c.retryable}));},reopenForStartup:async()=>{const old=connection;connection=null;try{(await old)?.close?.();}catch{}return open();},safeMergeBackupTables,canonicalRow,assertCoreRow,expectedStores:()=>[...EXPECTED_STORES],catalogSchema:()=>({version:20,stores:[...CATALOG_STORES],...CATALOG_CAPABILITY}),creationDetailsReady,mixedSyncReady:()=>MIXED_SYNC_ENABLED,databaseIntegrityAudit,configurationEntityRevision,configurationRevision,acknowledgeCompanyProfileRevision,applyServerConfigurationDecision,setCompanyLogoObjectKey,provisionWorkspace,repairLegacyOnboardingPackages,recoverMissingWorkspacePackages,inspectWorkspaceProvision,inspectOfflineWorkspaceAccess,rollbackUnpublishedWorkspace,ensureWorkspaceIdentity,seedVisitorPackages,updateIdentityProfile,updateCompanyName,commitCompanyProfile,uuidFor,isCanonicalUuid,canonicalUuid,identityContract:()=>({version:IDENTITY_CONTRACT_VERSION,format:'uuid',clientGenerated:true,serverMustPreserve:true,legacyIdRole:'migration-reference-only'}),databaseContract:()=>({version:DATABASE_CONTRACT_VERSION,tenantScoped:[...TENANT_SCOPED_TABLES],global:[...GLOBAL_TABLES],tenantRoots:[...TENANT_ROOT_TABLES],rule:'tenant rows require company_id'}),identityAudit,mirrorAll,recordOne,canonicalFinancialCustomer,resolveDurableBookingId,updateBookingStatus,commitBookingAggregate,scheduleMirror,queue,queueStateCounts,inspectQueueGuard,badgeProofSnapshot,claimAtomicBooking,failAtomicBooking,finishAtomicBooking,inspectRejectedBooking,resolveRejectedBooking,inspectRejectedCreation,resolveRejectedCreation,retryQuotaRejectedCreation,claimBatch,claimNext,finishCommand,finishCommandBatch,failCommand,recoverStaleSending,reactivateDependencyFailures,stats,prepareSafeAckRecovery,exportRows,restoreBackupTables,backupRestoreGuard,assertBackupRestoreSafe,assertBackupExportSafe,storageProfile,storageHealth,migrationReport,
  importBookingBatch,archiveBooking,resetOperationalData,tombstone,tombstones,conflicts,dismissSavedConflicts,resolveConflict,reviewLocalRecovery,recoveryInventory,applyRemoteChanges,applyV2PullGroups,recoverDeferredPull,ingestUnifiedRecovery,ingestBootstrapBatch,ingestReconciledBootstrapBatch,finalizeBootstrapReplacement,localAdoptionSummary,localAdoptionBatch,markAdoptionResults,settleLocalOnlyTombstones,localAdoptionGuard,assertBootstrapReplaceSafe,clearBootstrapCompanyData,hydrationSnapshot,pullCursor,retryFailedCommand,retryFailedCommands,confirmRecoveredCommand,holdRejectedCommand,settleRejectedCancellation,compactLocal,purgeNotificationTransients,nextDisplaySequence,prepareNumberSeries,compareMovementReferences,saveSmsApproval,saveSmsMessage,listSmsMessages,setUiMeta,getUiMeta,writeBootstrapProgress,readUnifiedRecoveryCheckpoint,mergeNotificationReceipts,applyWorkspaceCurrency,getLastError:()=>lastError,getLastWriteDiagnostic:()=>{try{return window.__MYFNT_LAST_WRITE_DIAGNOSTIC||JSON.parse(sessionStorage.getItem('myfnt:last-write-diagnostic')||'null');}catch{return window.__MYFNT_LAST_WRITE_DIAGNOSTIC||null;}},localDbName:NAME,localDbVersion:VERSION,
  // Pure helpers available to automated tests:
  authority:()=>({domain:'indexeddb',uiCache:'state',bulkStateWrites:'explicit-reason-only',bulkReasons:[...BULK_STATE_WRITE_REASONS]}),authorityAudit,
  toMinor:num,compactPaymentOperation,syncQueueEnabled,legacyPricing:(b)=>b.pricingSnapshot||null});
})();
