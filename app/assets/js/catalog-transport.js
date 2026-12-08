/* Development transport. Shared sync_queue, isolated catalog read cursor. No activation. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./catalog-local-write.js'));else root.MyfntCatalogTransportFactory=factory(root.MyfntCatalogLocalWrite);})(globalThis,function(R){'use strict';
 const tables=['products','addons','booking_items'],active=['pending','sending','failed','conflict','review_held'],uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
 const fail=code=>{throw Object.assign(Error(code),{code});},validId=v=>typeof v==='string'&&uuid.test(v),isVersion=v=>Number.isSafeInteger(v)&&v>=1;
 const seq=v=>{if(typeof v!=='string'||!/^(0|[1-9]\d{0,18})$/.test(v)||BigInt(v)>9223372036854775807n)fail('CATALOG_INVALID_CURSOR');return BigInt(v);};
 const price=v=>Number.isSafeInteger(v)&&v>=0,hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),icon=v=>v===null||typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v),text=(v,n,required=false)=>typeof v==='string'&&Array.from(v).length<=n&&(!required||!!v.trim());
 const fields={products:['id','company_id','name','icon','currency','enabled','description','images','regular_price_minor','season_price_minor','unit','daily_booking_limit'],addons:['id','company_id','name','icon','currency','enabled','image_sha256','price_minor'],booking_items:['id','company_id','booking_id','item_type','product_id','addon_id','name_snapshot','icon_snapshot','image_sha256_snapshot','image_name_snapshot','unit','quantity','unit_price_minor','total_minor','currency','notes']};
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const numbered=t=>t==='products'||t==='addons';
 const canonicalFields=(t,p)=>{const out=Object.fromEntries(fields[t].map(k=>[k,p[k]]));if(numbered(t)&&p.catalog_no!=null)out.catalog_no=p.catalog_no;if(t==='products'&&Object.hasOwn(p,'category_id'))out.category_id=p.category_id;return out;};
 function payload(t,p,id,c){if(!p||typeof p!=='object'||Array.isArray(p)||p.id!==id||p.company_id!==c||!['YER','SAR','USD'].includes(p.currency)||!fields[t].every(k=>Object.hasOwn(p,k))||Object.keys(p).some(k=>!fields[t].includes(k)&&!(numbered(t)&&k==='catalog_no')&&!(t==='products'&&k==='category_id')))fail('CATALOG_INVALID_REMOTE_PAYLOAD');
  if(t!=='booking_items'){if(Object.hasOwn(p,'catalog_no')&&(typeof p.catalog_no!=='string'||!/^D[1-9]\d{0,17}-[1-9]\d{0,14}$/.test(p.catalog_no)))fail('CATALOG_INVALID_NUMBER');if(!text(p.name,180,true)||!icon(p.icon)||typeof p.enabled!=='boolean')fail('CATALOG_INVALID_REMOTE_PAYLOAD');
   if(t==='products'){if(Object.hasOwn(p,'category_id')&&(typeof p.category_id!=='string'||!/^C[1-5]$/.test(p.category_id)))fail('CATALOG_INVALID_CATEGORY');if(!text(p.description,2000)||!text(p.unit,30,true)||!price(p.regular_price_minor)||!price(p.season_price_minor)||!Array.isArray(p.images)||p.images.length>5||p.images.some(x=>!hash(x))||new Set(p.images).size!==p.images.length||p.daily_booking_limit!==null&&(!Number.isInteger(p.daily_booking_limit)||p.daily_booking_limit<1||p.daily_booking_limit>10000))fail('CATALOG_INVALID_REMOTE_PAYLOAD');}
   else if(!price(p.price_minor)||p.image_sha256!==null&&!hash(p.image_sha256))fail('CATALOG_INVALID_REMOTE_PAYLOAD');
  }else{const k=p.item_type;if(!validId(p.booking_id)||!(k==='product'&&validId(p.product_id)&&p.addon_id===null||k==='addon'&&validId(p.addon_id)&&p.product_id===null)||!text(p.name_snapshot,180,true)||!icon(p.icon_snapshot)||p.image_sha256_snapshot!==null&&!hash(p.image_sha256_snapshot)||p.image_name_snapshot!==(p.image_sha256_snapshot===null?null:'catalog:'+p.image_sha256_snapshot)||!text(p.unit,30,true)||!text(p.notes,1000)||!price(p.unit_price_minor)||!price(p.total_minor))fail('CATALOG_INVALID_REMOTE_PAYLOAD');const q=R.quantity(p.quantity);if(q.value!==p.quantity||R.total(p.unit_price_minor,q.q)!==p.total_minor)fail('CATALOG_INVALID_REMOTE_TOTAL');}
  return canonicalFields(t,p);
 }
 function change(x,c){if(!x||x.company_id!==c||!tables.includes(x.entity_type)||!validId(x.entity_id)||!isVersion(x.server_version)||typeof x.deleted!=='boolean'||!['create','update','delete'].includes(x.operation)||x.deleted!==(x.operation==='delete'))fail('CATALOG_INVALID_CHANGE');
  if(x.deleted){if(x.payload!==null)fail('CATALOG_INVALID_DELETE');return x;}
  return {...x,payload:payload(x.entity_type,x.payload,x.entity_id,c)};
 }
 function validateMixedCreation(rows,company,pricing){
  if(!Array.isArray(rows)||rows.length<3||rows.length>106||!validId(company)||typeof pricing?.calculate!=='function')fail('V2_INVALID_MIXED_PULL');
  const tid=rows[0]?.transaction_id;if(!validId(tid))fail('V2_INVALID_MIXED_PULL');let last=0n;
  const normal=[],seen=new Set();for(const x of rows){if(x.company_id!==company||x.transaction_id!==tid||!validId(x.entity_id)||x.deleted!==false||!isVersion(x.server_version)||seq(x.sequence)<=last||!x.payload||x.payload.id!==x.entity_id||x.payload.company_id!==company||!['customers','bookings','booking_items','payments','booking_audit','payment_audit'].includes(x.entity_type))fail('V2_INVALID_MIXED_PULL');last=seq(x.sequence);if(x.operation==='derived_financial'){if(x.entity_type!=='bookings')fail('V2_INVALID_MIXED_PULL');continue;}const k=x.entity_type+'|'+x.entity_id;if(seen.has(k))fail('V2_INVALID_MIXED_PULL');seen.add(k);normal.push(x);}
  const pick=t=>normal.filter(x=>x.entity_type===t),bs=pick('bookings'),items=pick('booking_items'),audits=pick('booking_audit'),pays=pick('payments'),pas=pick('payment_audit'),cs=pick('customers');
  if(bs.length!==1||!items.length||items.length>100||audits.length!==1||pays.length>1||pas.length!==pays.length||cs.length>1)fail('V2_INVALID_MIXED_PULL');
  const b=bs[0],p=b.payload,pay=pays[0],a=audits[0];if(b.operation!=='create'||b.server_version!==1||a.operation!=='create'||a.server_version!==1||a.payload.booking_id!==b.entity_id||a.payload.action!=='create'||cs.some(x=>x.entity_id!==p.customer_id)||pay&&(pay.operation!=='create'||pay.server_version!==1||pay.payload.booking_id!==b.entity_id||pay.payload.customer_id!==p.customer_id||pay.payload.currency!==p.currency||pay.payload.direction!=='in'||pay.payload.tag_code!=='booking_payment'||pas[0].operation!=='create'||pas[0].server_version!==1||pas[0].payload.payment_id!==pay.entity_id||pas[0].payload.action!=='create'))fail('V2_INVALID_MIXED_PULL');
  const payloads=items.map(x=>{const r=change(x,company);if(r.operation!=='create'||r.server_version!==1||r.payload.booking_id!==b.entity_id)fail('V2_INVALID_MIXED_PULL');return r.payload;});
  const value=pricing.calculate(p.creation_base_minor,p.surcharge_minor,p.discount_minor,payloads,p.currency),paid=pay?.payload.amount_minor??0;
  if(p.amount_minor!==value.agreed_total_minor||p.agreed_total_minor!==value.agreed_total_minor||!price(paid)||paid>p.agreed_total_minor||rows.some(x=>x.operation==='derived_financial'&&(x.entity_id!==b.entity_id||x.server_version!==1||x.payload.paid_minor!==paid)))fail('V2_INVALID_MIXED_PULL');
  return true;
 }
 // A committed detail edit is distinct from creation: no ledger changes,
 // one commercial booking revision, immutable audit and exact item revisions.
 function validateMixedEdit(rows,company){
  const bad=()=>fail('V2_INVALID_DETAIL_EDIT_PULL');
  if(!Array.isArray(rows)||rows.length<3||rows.length>102||!validId(company)||!validId(rows[0]?.transaction_id))bad();
  const tid=rows[0].transaction_id,seen=new Set();let last=0n;
  for(const x of rows){if(x.company_id!==company||x.transaction_id!==tid||!validId(x.entity_id)||!isVersion(x.server_version)||seq(x.sequence)<=last||!['bookings','booking_items','booking_audit'].includes(x.entity_type))bad();last=seq(x.sequence);const k=x.entity_type+'|'+x.entity_id;if(seen.has(k))bad();seen.add(k);}
  const bs=rows.filter(x=>x.entity_type==='bookings'),as=rows.filter(x=>x.entity_type==='booking_audit'),items=rows.filter(x=>x.entity_type==='booking_items');
  if(bs.length!==1||as.length!==1||!items.length||items.length>100)bad();
  const b=bs[0],a=as[0],p=b.payload,q=a.payload;
  if(b.operation!=='update'||b.deleted!==false||b.server_version<2||a.operation!=='create'||a.deleted!==false||a.server_version!==1||!p||!q||p.id!==b.entity_id||p.company_id!==company||q.id!==a.entity_id||q.company_id!==company||q.booking_id!==b.entity_id||q.action!=='details_edit'||q.pricing_baseline!=='preserve_current_agreement'||!price(p.agreed_total_minor)||p.amount_minor!==p.agreed_total_minor||!price(p.paid_minor)||p.paid_minor>p.agreed_total_minor||!['YER','SAR','USD'].includes(p.currency)||!price(q.previous_total_minor)||q.new_total_minor!==p.agreed_total_minor||q.details_delta_minor!==q.new_total_minor-q.previous_total_minor||!text(q.reason,1000,true))bad();
  for(const x of items){const y=change(x,company);if((y.operation==='create')!==(y.server_version===1)||!y.deleted&&(y.payload.booking_id!==b.entity_id||y.payload.currency!==p.currency))bad();}
  return {booking:b,audit:a,items};
 }
 function validateMixedGroup(rows,company,pricing){if(rows?.some(x=>x.entity_type==='bookings'&&x.operation==='update')){validateMixedEdit(rows,company);return true;}return validateMixedCreation(rows,company,pricing);}
 function validateDetailEditAck(members,result,company){
  const bad=()=>fail('V2_DETAIL_EDIT_ACK_MISMATCH'),{booking:b,audit:a,items}=validateMixedEdit(result.changes,company);
  const bc=members.find(x=>x.entity_type==='bookings'),ac=members.find(x=>x.entity_type==='booking_audit'),p=result.detail_edit_pricing,q=a.payload;
  if(!bc||!ac||members.length!==result.changes.length||b.entity_id!==bc.entity_id||a.entity_id!==ac.entity_id||b.transaction_id!==result.transaction_id||b.server_version!==bc.base_version+1||b.payload.agreed_total_minor!==bc.payload.agreed_total_minor||!p||p.previous_total_minor!==q.previous_total_minor||p.agreed_total_minor!==q.new_total_minor||p.delta_minor!==q.details_delta_minor||p.paid_minor!==b.payload.paid_minor||p.remaining_minor!==p.agreed_total_minor-p.paid_minor||!price(p.products_minor)||!price(p.addons_minor))bad();
  for(const k of ['booking_id','action','reason','pricing_baseline','previous_total_minor','new_total_minor','details_delta_minor'])if(q[k]!==ac.payload[k])bad();
  for(const x of items){const m=members.find(c=>c.entity_type==='booking_items'&&c.entity_id===x.entity_id);if(!m||x.server_version!==m.base_version+1||x.operation!==(m.operation==='delete'?'delete':m.base_version?'update':'create')||!x.deleted&&!equal(change(x,company).payload,payload('booking_items',m.payload,m.entity_id,company)))bad();}
  return true;
 }
 function rowFor(x,old,stamp){if(old&&old.company_id!==x.company_id)fail('CATALOG_TENANT_MISMATCH');const lv=old?.local_version??0;if(!Number.isSafeInteger(lv)||lv<0||lv===Number.MAX_SAFE_INTEGER)fail('CATALOG_INVALID_LOCAL_VERSION');
  return {...(x.deleted?old||{}:x.payload),id:x.entity_id,table:x.entity_type,company_id:x.company_id,server_version:x.server_version,local_version:lv+1,deleted:x.deleted,created_at:old?.created_at??stamp,updated_at:stamp,...(x.deleted?{deleted_at:stamp}:{})};
 }
 function validatePage(data,c,cursor,revision){if(!data||data.ok!==true||data.company_id!==c||data.policy_revision!==revision||!Array.isArray(data.changes)||data.changes.length>199||typeof data.has_more!=='boolean')fail('CATALOG_INVALID_PAGE');let last=seq(cursor);
  const rows=data.changes.map(x=>{const n=seq(x.sequence);if(n<=last)fail('CATALOG_CURSOR_ORDER');last=n;return change(x,c);});if(seq(data.next_cursor)!==last||data.has_more&&!rows.length)fail('CATALOG_CURSOR_MISMATCH');const seen=new Set();for(let i=0;i<rows.length;){const x=rows[i],g=x.transaction_id;if(g==null){if(x.group_size!=null||x.group_index!=null||x.core_boundary!=null)fail('CATALOG_INVALID_GROUP_PAGE');i++;continue;}const size=x.group_size;if(!validId(g)||seen.has(g)||!Number.isInteger(size)||size<1||size>100||i+size>rows.length)fail('CATALOG_INVALID_GROUP_PAGE');const ids=new Set();if(x.core_boundary!=null&&seq(x.core_boundary)<seq(rows[i+size-1].sequence))fail('CATALOG_INVALID_GROUP_PAGE');for(let j=0;j<size;j++){const y=rows[i+j];if(y.transaction_id!==g||y.group_size!==size||y.group_index!==j+1||y.entity_type!=='booking_items'||ids.has(y.entity_id)||(y.core_boundary??null)!==(x.core_boundary??null))fail('CATALOG_INVALID_GROUP_PAGE');ids.add(y.entity_id);}seen.add(g);i+=size;}return rows;}
 // Page buffers are isolated from IndexedDB; only a fully verified assembly can be applied.
 const SNAPSHOT_PAGE_ROWS=200,SNAPSHOT_MAX_ROWS=10000,SNAPSHOT_PAGE_BYTES=2097152,SNAPSHOT_TOTAL_BYTES=33554432;
 function jsonBytes(v){const str=JSON.stringify(v);let bytes=0;for(const c of str){const n=c.codePointAt(0);bytes+=n<128?1:n<2048?2:n<65536?3:4;}return bytes;}
 function snapshotCounts(v){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==tables.length||tables.some(t=>!Object.hasOwn(v,t)||!Number.isSafeInteger(v[t])||v[t]<0||v[t]>SNAPSHOT_MAX_ROWS))fail('CATALOG_INVALID_SNAPSHOT');const total=tables.reduce((n,t)=>n+v[t],0);if(total>SNAPSHOT_MAX_ROWS)fail('CATALOG_INVALID_SNAPSHOT');return total;}
 function snapshotAssembler(c,expected,revision){
  const base=seq(expected);let identity=null,anchor=null,counts=null,total=0,pages=0,next=0,bytes=0,lastId=null,lastTable=null;const rows=[];
  function append(page){
   if(!page||page.ok!==true||page.company_id!==c||page.policy_revision!==revision||page.snapshot_version!==2||page.requested_cursor!==expected||!hash(page.snapshot_id)||page.page_size!==SNAPSHOT_PAGE_ROWS||page.page_index!==next||!Array.isArray(page.rows))fail('CATALOG_INVALID_SNAPSHOT_PAGE');
   const n=snapshotCounts(page.counts),num=Math.max(1,Math.ceil(n/SNAPSHOT_PAGE_ROWS));
   if(seq(page.next_cursor)<base||page.next_cursor==='0'&&n)fail('CATALOG_SNAPSHOT_CURSOR_REGRESSED');
   if(page.page_count!==num||next>=num||page.complete!==(next===num-1)||page.rows.length!==Math.min(SNAPSHOT_PAGE_ROWS,n-next*SNAPSHOT_PAGE_ROWS))fail('CATALOG_INVALID_SNAPSHOT_PAGE');
   if(identity!==null&&(page.snapshot_id!==identity||page.next_cursor!==anchor||num!==pages||tables.some(t=>page.counts[t]!==counts[t])))fail('CATALOG_SNAPSHOT_CHANGED');
   const size=jsonBytes(page.rows);if(size>SNAPSHOT_PAGE_BYTES||bytes+size>SNAPSHOT_TOTAL_BYTES)fail('CATALOG_SNAPSHOT_TOO_LARGE');
   let priorId=lastId,priorTable=lastTable;
   const staged=page.rows.map((raw,i)=>{const x=change(raw,c);let pos=next*SNAPSHOT_PAGE_ROWS+i;const table=tables.find(t=>{if(pos<page.counts[t])return true;pos-=page.counts[t];return false;});
    if(x.entity_type!==table||x.sequence!=null||x.transaction_id!=null||x.group_size!=null||x.group_index!=null||priorTable===table&&x.entity_id<=priorId)fail('CATALOG_INVALID_SNAPSHOT_PAGE');priorId=x.entity_id;priorTable=table;return x;});
   if(identity===null){identity=page.snapshot_id;anchor=page.next_cursor;counts=Object.fromEntries(tables.map(t=>[t,page.counts[t]]));total=n;pages=num;}
   rows.push(...staged);bytes+=size;lastId=priorId;lastTable=priorTable;next++;
   return next===pages;
  }
  function finish(){if(identity===null||next!==pages||rows.length!==total)fail('CATALOG_SNAPSHOT_INCOMPLETE');const data={ok:true,company_id:c,policy_revision:revision,snapshot_version:2,snapshot_id:identity,requested_cursor:expected,next_cursor:anchor,complete:true,counts:{...counts},rows:rows.slice()};validateSnapshot(data,c,expected,revision);return data;}
  return {append,finish,nextPage:()=>next,id:()=>identity};
 }
 // Complete, bounded snapshot, never treated as a page or as an ACK.
 function validateSnapshot(data,c,expected,revision){
  const base=seq(expected);
  if(!data||data.ok!==true||data.company_id!==c||data.policy_revision!==revision||![1,2].includes(data.snapshot_version)||data.complete!==true||data.requested_cursor!==expected||!data.counts||typeof data.counts!=='object'||Object.keys(data.counts).length!==tables.length||!Array.isArray(data.rows)||data.rows.length>(data.snapshot_version===1?1000:SNAPSHOT_MAX_ROWS))fail('CATALOG_INVALID_SNAPSHOT');
  if(data.snapshot_version===2&&(!hash(data.snapshot_id)||snapshotCounts(data.counts)!==data.rows.length||jsonBytes(data.rows)>SNAPSHOT_TOTAL_BYTES))fail('CATALOG_INVALID_SNAPSHOT');
  if(seq(data.next_cursor)<base||data.next_cursor==='0'&&data.rows.length)fail('CATALOG_SNAPSHOT_CURSOR_REGRESSED');
  const counts=Object.fromEntries(tables.map(t=>[t,0])),ids=new Map();
  let lastTable=-1,lastId=null;
  const rows=data.rows.map(raw=>{const x=change(raw,c),k=x.entity_type+':'+x.entity_id;if(ids.has(k)||x.transaction_id!=null||x.sequence!=null)fail('CATALOG_INVALID_SNAPSHOT');
   if(data.snapshot_version===2){const t=tables.indexOf(x.entity_type);if(x.group_size!=null||x.group_index!=null||t<lastTable||t===lastTable&&x.entity_id<=lastId)fail('CATALOG_INVALID_SNAPSHOT');lastTable=t;lastId=x.entity_id;}
   ids.set(k,x);counts[x.entity_type]++;return x;});
  if(tables.some(t=>!Number.isSafeInteger(data.counts[t])||data.counts[t]!==counts[t]))fail('CATALOG_INVALID_SNAPSHOT');
  for(const x of rows)if(x.entity_type==='booking_items'&&!x.deleted){const p=x.payload,k=p.item_type==='product'?'products:'+p.product_id:'addons:'+p.addon_id;if(!ids.has(k))fail('CATALOG_SNAPSHOT_RELATION_MISSING');}
  return rows;
 }
 // A recovery snapshot is not an ACK and cannot advance either cursor until
 // the existing core workspace has reached the exact server cut and every
 // detail parent is verified. References can be installed separately to unblock Pull.
 function recoveryProof(data,rows){
  const p=data.core_recovery;if(p==null)return null;
  if(data.snapshot_version!==1||p.contract!==1||seq(p.cursor)===0n||!Array.isArray(p.parents)||p.parents.length>1000)fail('CATALOG_RECOVERY_PROOF_INVALID');
  const ids=new Set(rows.filter(x=>x.entity_type==='booking_items'&&!x.deleted).map(x=>x.payload.booking_id)),map=new Map();
  for(const b of p.parents){if(!validId(b.id)||!ids.has(b.id)||map.has(b.id)||!isVersion(b.version)||!price(b.agreed_total_minor)||!price(b.paid_minor)||b.paid_minor>b.agreed_total_minor||!['YER','SAR','USD'].includes(b.currency)||typeof b.deleted!=='boolean')fail('CATALOG_RECOVERY_PROOF_INVALID');map.set(b.id,b);}
  if(map.size!==ids.size)fail('CATALOG_RECOVERY_PROOF_INVALID');
  for(const x of rows)if(x.entity_type==='booking_items'&&!x.deleted&&map.get(x.payload.booking_id).currency!==x.payload.currency)fail('CATALOG_RECOVERY_PROOF_INVALID');
  return {cursor:p.cursor,parents:map};
 }
 function recoveryParentMatches(local,b,company){return !!local&&local.company_id===company&&local.server_version===b.version&&local.agreed_total_minor===b.agreed_total_minor&&local.paid_minor===b.paid_minor&&local.currency===b.currency&&Boolean(local.deleted)===b.deleted;}
 function mergeRemote(x,old,commands,stamp){if(old&&old.company_id!==x.company_id)fail('CATALOG_TENANT_MISMATCH');const v=old?.server_version??0;if(!Number.isSafeInteger(v)||v<0)fail('CATALOG_INVALID_LOCAL_VERSION');
  if(v>x.server_version)return null;
  if(old?.catalog_no!=null&&numbered(x.entity_type)&&!x.deleted&&x.payload.catalog_no!==old.catalog_no)fail('CATALOG_NUMBER_IMMUTABLE');
  if(v===x.server_version){if(commands.some(c=>active.includes(c.status)))return null; if(old.deleted!==x.deleted||!x.deleted&&!equal(canonicalFields(x.entity_type,old),x.payload))fail('CATALOG_SAME_VERSION_DIVERGED');return null;}
  if(commands.some(c=>active.includes(c.status))||old&&v===0&&!old.deleted)fail('CATALOG_PULL_COLLISION');if(x.deleted&&!old)fail('CATALOG_HISTORY_INCOMPLETE');return rowFor(x,old,stamp);
 }
 function ack(command,receipt,old,stamp){if(!receipt||receipt.status!=='synced'||receipt.op_id!==command.op_id||receipt.entity_id!==command.entity_id||receipt.server_version!==command.base_version+1)fail('CATALOG_INVALID_ACK');const x=change(receipt.catalog_change,command.company_id);
  if(x.entity_type!==command.entity_type||x.entity_id!==command.entity_id||x.server_version!==receipt.server_version||x.deleted!==(command.operation==='delete')||!old||old.id!==command.entity_id||old.company_id!==command.company_id||old.server_version!==command.base_version||old.deleted!==x.deleted)fail('CATALOG_ACK_MISMATCH');
  if(!x.deleted&&(!equal(x.payload,payload(command.entity_type,command.payload,command.entity_id,command.company_id))||!equal(x.payload,canonicalFields(command.entity_type,old))))fail('CATALOG_ACK_CANONICAL_MISMATCH');
  return {row:rowFor(x,old,stamp),queue:{...command,status:'synced',server_version:x.server_version,result:receipt,lease_until:null,synced_at:stamp,updated_at:stamp,last_error:null}};
 }
 const workspace=s=>s.companyId+':'+s.userId;
 function flagFor(c){return c.entity_type==='booking_items'?'details':c.entity_type;}
 function candidates(rows,s,flags,at){const ordered=rows.filter(c=>c.company_id===s.companyId&&c.workspace===workspace(s)&&active.includes(c.status)&&tables.includes(c.entity_type)).sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||String(a.id).localeCompare(String(b.id)));const seen=new Set();return ordered.filter(c=>{if(seen.has(c.entity_key))return false;seen.add(c.entity_key);if(flags[flagFor(c)]!==true||c.catalog_media_hashes?.length&&flags.images!==true||c.transaction_id||c.retryable===false||R.deferDisableBlocked(c,rows))return false;return ['pending','failed'].includes(c.status)&&!(Date.parse(c.next_attempt_at||'')>at)||c.status==='sending'&&Date.parse(c.lease_until||'')<=at;});}
 // RC191 groups rejected after Laravel normalized empty notes may be replayed once.
 // Same immutable operation IDs and payload; never override genuine version conflicts.
 function emptyNotesRepair(group){const f=group[0]?.catalog_group_failure;return !!f&&f.code==='CATALOG_SNAPSHOT_CHANGED'&&f.http_status===409&&f.retryable===false&&group.some(c=>c.op_id===f.op_id&&c.operation==='upsert'&&c.payload?.notes==='')&&group.every(c=>c.status==='conflict'&&c.retryable===false&&c.last_http_status===409&&c.last_error_code===f.code&&equal(c.catalog_group_failure,f)&&!c.catalog_empty_notes_replayed&&!c.local_ack&&c.lease_until==null&&Number.isSafeInteger(c.attempts)&&c.attempts>=1);}
 function groupCandidates(rows,s,flags,at){const groups=new Map(),mixedIds=new Set(rows.filter(c=>c.transaction_id&&(c.creation_details_contract!=null||c.detail_edit_contract!=null||c.group_types?.includes('bookings')||c.entity_type!=='booking_items')).map(c=>c.transaction_id));for(const c of rows){if(c.company_id!==s.companyId||c.workspace!==workspace(s)||!active.includes(c.status)||!c.transaction_id||c.entity_type!=='booking_items')continue;const g=c.transaction_id;if(!groups.has(g))groups.set(g,[]);groups.get(g).push(c);}
  const out=[];for(const [g,found] of groups){if(mixedIds.has(g))continue;const first=found[0],members=first.catalog_group_members,b=first.catalog_group_booking;if(!validId(g)||!validId(b)||!Array.isArray(members)||members.length<1||members.length>100||members.length!==found.length||new Set(members).size!==members.length||members.includes(g)||members.some(x=>!validId(x)))continue;const ordered=members.map(i=>found.find(c=>c.id===i)),repair=ordered.every(Boolean)&&emptyNotesRepair(ordered);if(ordered.some(c=>!c||c.op_id!==c.id||!equal(c.catalog_group_members,members)||c.catalog_group_booking!==b||c.status!==first.status||c.attempts!==first.attempts||flags.details!==true||c.catalog_media_hashes?.length||(!repair&&(c.retryable===false||!(['pending','failed'].includes(c.status)&&!(Date.parse(c.next_attempt_at||'')>at)||c.status==='sending'&&Date.parse(c.lease_until||'')<=at)))))continue;
   if(new Set(ordered.map(c=>c.entity_key)).size!==ordered.length||ordered.some(c=>rows.some(x=>x.id!==c.id&&x.entity_key===c.entity_key&&active.includes(x.status))))continue;out.push({transaction_id:g,booking_id:b,members:ordered,...(repair?{emptyNotesRepair:true}:{})});}return out;}
 function groupReceipt(group,result){if(!result||result.status!=='committed'||result.transaction_id!==group.transaction_id||result.booking_id!==group.booking_id||!Array.isArray(result.receipts)||result.receipts.length!==group.members.length||result.receipts.some((r,i)=>r.op_id!==group.members[i].op_id||r.entity_id!==group.members[i].entity_id))fail('CATALOG_INVALID_GROUP_ACK');return result.receipts;}
 const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('CATALOG_IDB_ERROR'));});
 let guardScope=null,guardIssues=new Map();
 function repository(d){const capture=()=>{const s=d.scope();if(!d.ready()||!s?.companyId||!s.userId||!s.sessionId)fail('CATALOG_TRANSPORT_NOT_READY');return {...s};};const current=s=>{const a=d.scope();if(!d.ready()||!a||a.companyId!==s.companyId||a.userId!==s.userId||a.sessionId!==s.sessionId)fail('CATALOG_SCOPE_CHANGED');};
  async function transaction(s,names,mode,fn){current(s);const db=await d.open();current(s);const tx=db.transaction(names,mode);let err;const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(err||tx.error||Error('CATALOG_TX_ABORT'));tx.onerror=()=>{};});const get=(t,k)=>request(tx.objectStore(t).get(k)),index=(t,i,k)=>request(tx.objectStore(t).index(i).getAll(k)),put=(t,v)=>request(tx.objectStore(t).put(v));try{const out=await fn({get,index,put,check:()=>current(s)});current(s);await done;current(s);return out;}catch(e){err=e;try{tx.abort();}catch{}try{await done;}catch{}throw e;}}
  const key=s=>'catalog_pull_cursor:v1:'+workspace(s);
  async function cursor(s=capture()){return transaction(s,['local_meta'],'readonly',async({get})=>{const r=await get('local_meta',key(s));const v=r?.value??'0';seq(v);return v;});}
  const reviewKey=s=>'catalog_pull_review:v1:'+workspace(s);
  const bootstrapKey=s=>'catalog_pull_bootstrap:v1:'+workspace(s);
  const epochValid=e=>typeof e==='string'&&/^[a-f0-9]{64}$/.test(e)&&e!=='0'.repeat(64);
  const verifyEpoch=e=>{if(!epochValid(e)||d.epoch?.()!==e)fail('CATALOG_EPOCH_MISMATCH');};
  // Persist the enrollment only with the complete, verified snapshot and cursor.
  // The marker is scoped like the cursor and recognized by existing backup/restore guards.
  async function bootstrapInfo(s=capture(),epoch){
   verifyEpoch(epoch);
   return transaction(s,['local_meta','sync_queue'],'readonly',async({get,index})=>{
    const [cursorRow,markerRow]=await Promise.all([get('local_meta',key(s)),get('local_meta',bootstrapKey(s))]);
    const at=cursorRow?.value??'0',m=markerRow?.value;seq(at);verifyEpoch(epoch);
    if(m?.epoch===epoch&&m.company_id===s.companyId&&m.workspace===workspace(s)&&typeof m.cursor==='string'&&seq(m.cursor)<=seq(at)&&cursorRow){snapshotCounts(m.counts);return {ready:true,cursor:at,anchor:m.cursor,counts:m.counts};}
    const [review,queue]=await Promise.all([get('local_meta',reviewKey(s)),Promise.all(active.map(status=>index('sync_queue','status',status)))]);
    verifyEpoch(epoch);
    const blocked=review?.value?'CATALOG_SNAPSHOT_REVIEW_PENDING':queue.flat().some(c=>c.company_id===s.companyId&&tables.includes(c.entity_type))?'CATALOG_SNAPSHOT_DRAFTS_PENDING':null;
    return {ready:false,cursor:at,blocked};
   });
  }
  const policyCheck=(s,revision)=>{if(d.policyRevision&&d.policyRevision(s)!==revision)fail('CATALOG_POLICY_CHANGED');};
  const reviewAllowed=(s,x)=>d.flags(s)[flagFor(x)]===true&&(x.entity_type!=='booking_items'||d.flags(s)[x.payload?.item_type==='product'?'products':'addons']===true);
  function canAccept(x,old,commands,s){
   const live=commands.filter(c=>active.includes(c.status));if(x.deleted||!old||old.company_id!==s.companyId||live.length!==1)return false;
   const c=live[0];if(c.workspace!==workspace(s)||c.company_id!==s.companyId||c.entity_type!==x.entity_type||c.entity_id!==x.entity_id||c.entity_key!==R.entityKey(s.companyId,x.entity_type,x.entity_id)||c.transaction_id||c.local_ack||c.base_version!==old.server_version||x.server_version<=c.base_version||old.deleted!==(c.operation==='delete'))return false;
   // A sent operation must have an explicit version rejection; an expired lease or network failure is not proof.
   if(!(c.status==='pending'&&c.attempts===0)&&!(c.status==='conflict'&&c.last_http_status===409&&c.last_error_code==='VERSION_CONFLICT'&&c.retryable===false&&c.remote_version>c.base_version))return false;
   if(!['upsert','delete'].includes(c.operation)||!validId(c.op_id)||c.id!==c.op_id)return false;
   try{if(c.operation==='upsert'&&!equal(payload(c.entity_type,c.payload,c.entity_id,s.companyId),canonicalFields(c.entity_type,old)))return false;}catch{return false;}
   return true;
  }
  async function applyPage(data,expected,revision,s=capture()){
   const rows=validatePage(data,s.companyId,expected,revision);
   const result=await transaction(s,[...tables,'sync_queue','local_meta'],'readwrite',async({get,index,put,check})=>{
    policyCheck(s,revision);const stored=await get('local_meta',key(s));if((stored?.value??'0')!==expected)fail('CATALOG_CURSOR_CHANGED');
    // Validate the whole page first, then stage complete journal units only.
    // A collision cannot discard an unrelated, fully validated prefix or split a group.
    const staged=new Map();let prefix=0;
    for(let offset=0;offset<rows.length;){
     const size=rows[offset].transaction_id==null?1:rows[offset].group_size;
     const first=rows[offset];
     if(first.core_boundary!=null){
      if(d.mixedReady?.()!==true)fail('V2_MIXED_SYNC_NOT_READY');
      const proof=await get('local_meta','mixed_creation:'+workspace(s)+':'+first.transaction_id);
      if(proof?.value?.company_id!==s.companyId||proof.value.boundary!==first.core_boundary||proof.value.items!==size){
       // Commit only preceding catalog groups. Never apply a mixed member here.
       const boundary=prefix?rows[prefix-1].sequence:expected;check();policyCheck(s,revision);
       for(const entry of staged.values())await put(entry.table,entry.row);
       if(prefix)await put('local_meta',{id:key(s),workspace:workspace(s),value:boundary,updated_at:d.now()});
       return {applied:prefix,next:boundary,blocked:'V2_MIXED_CORE_PENDING'};
      }
      offset+=size;prefix=offset;continue;
     }
     const unit=new Map();
     for(let i=offset;i<offset+size;i++){
      const x=rows[i],k=R.entityKey(s.companyId,x.entity_type,x.entity_id);
      const [saved,commands]=await Promise.all([get(x.entity_type,x.entity_id),index('sync_queue','entity_key',k)]);
      const old=unit.get(k)?.row??staged.get(k)?.row??saved;check();
      try{const next=mergeRemote(x,old,commands,d.now());if(next)unit.set(k,{table:x.entity_type,row:next});}
      catch(e){if(e.code!=='CATALOG_PULL_COLLISION')throw e;
       // Only the completed prefix may commit. No row from the conflicting unit is staged globally.
       const boundary=prefix?rows[prefix-1].sequence:expected;
       const live=commands.filter(c=>active.includes(c.status));const remote=rows.filter(r=>r.entity_type===x.entity_type&&r.entity_id===x.entity_id).at(-1);
       const evidence=live.length&&live.every(c=>c.workspace===workspace(s)&&c.company_id===s.companyId)?{cursor:boundary,revision,remote,local:saved??null,commands:live,sessionId:s.sessionId}:null;
       check();policyCheck(s,revision);
       for(const entry of staged.values())await put(entry.table,entry.row);
       await put('local_meta',{id:reviewKey(s),workspace:workspace(s),value:evidence,updated_at:d.now()});
       if(prefix)await put('local_meta',{id:key(s),workspace:workspace(s),value:boundary,updated_at:d.now()});
       check();policyCheck(s,revision);
       return prefix?{applied:prefix,next:boundary,blocked:'CATALOG_PULL_COLLISION'}:{collision:true};
      }
     }
     for(const [k,entry] of unit)staged.set(k,entry);
     offset+=size;prefix=offset;
    }
    for(const entry of staged.values())await put(entry.table,entry.row);check();policyCheck(s,revision);
    await put('local_meta',{id:reviewKey(s),workspace:workspace(s),value:null,updated_at:d.now()});
    await put('local_meta',{id:key(s),workspace:workspace(s),value:data.next_cursor,updated_at:d.now()});return {applied:rows.length,next:data.next_cursor};
   });if(result.collision)fail('CATALOG_PULL_COLLISION');return result;
  }
  async function seedRecoveryReferences(data,expected,revision,s=capture(),epoch){
   const rows=validateSnapshot(data,s.companyId,expected,revision),proof=recoveryProof(data,rows);
   if(!proof||d.mixedReady?.()!==true)fail('CATALOG_RECOVERY_PROOF_INVALID');
   return transaction(s,['products','addons','local_meta','sync_queue','sync_conflicts'],'readwrite',async({get,index,put,check})=>{
    policyCheck(s,revision);verifyEpoch(epoch);
    if(((await get('local_meta',key(s)))?.value??'0')!==expected)fail('CATALOG_CURSOR_CHANGED');
    const queue=(await Promise.all(active.map(status=>index('sync_queue','status',status)))).flat();
    const conflicts=await index('sync_conflicts','company_id',s.companyId);
    if((await get('local_meta',reviewKey(s)))?.value)fail('CATALOG_SNAPSHOT_REVIEW_PENDING');
    if(queue.some(c=>c.company_id===s.companyId&&numbered(c.entity_type))||conflicts.some(c=>c.status==='open'&&numbered(c.entity_type)))fail('CATALOG_SNAPSHOT_DRAFTS_PENDING');
    const refs=rows.filter(x=>numbered(x.entity_type));let seeded=0;
    for(const x of refs){check();policyCheck(s,revision);verifyEpoch(epoch);const old=await get(x.entity_type,x.entity_id);
     if(old&&(!isVersion(old.server_version)||old.server_version>x.server_version))fail('CATALOG_SNAPSHOT_VERSION_REGRESSED');
     const next=x.deleted&&!old?rowFor(x,null,d.now()):mergeRemote(x,old,[],d.now());if(next){await put(x.entity_type,next);seeded++;}
    }
    check();policyCheck(s,revision);verifyEpoch(epoch);return seeded;
   });
  }
  async function applySnapshot(data,expected,revision,s=capture(),enrollmentEpoch=null){
   const rows=validateSnapshot(data,s.companyId,expected,revision),proof=recoveryProof(data,rows);
   if(proof&&(d.mixedReady?.()!==true||enrollmentEpoch===null))fail('CATALOG_RECOVERY_PROOF_INVALID');
   return transaction(s,[...tables,'bookings','sync_queue','local_meta',...(proof?['sync_conflicts']:[])],'readwrite',async({get,index,put,check})=>{
    policyCheck(s,revision);if(enrollmentEpoch!==null)verifyEpoch(enrollmentEpoch);const stored=await get('local_meta',key(s));if((stored?.value??'0')!==expected)fail('CATALOG_CURSOR_CHANGED');
    const queue=(await Promise.all(active.map(status=>index('sync_queue','status',status)))).flat();
    if(queue.some(c=>c.company_id===s.companyId&&tables.includes(c.entity_type)))fail('CATALOG_SNAPSHOT_DRAFTS_PENDING');
    if(proof){
     const core=(await get('local_meta','pull_cursor:'+workspace(s)))?.value??'0';
     if(core!==proof.cursor)fail('CATALOG_RECOVERY_CORE_CURSOR_PENDING');
     if(queue.some(c=>c.company_id===s.companyId))fail('CATALOG_RECOVERY_CORE_DRAFTS_PENDING');
     const conflicts=await index('sync_conflicts','company_id',s.companyId);
     if(conflicts.some(c=>c.status==='open'))fail('CATALOG_RECOVERY_CORE_CONFLICT_PENDING');
     for(const [id,b] of proof.parents){const parent=await get('bookings',id);if(!recoveryParentMatches(parent,b,s.companyId))fail('CATALOG_RECOVERY_PARENT_PENDING');}
    }
    if((await get('local_meta',reviewKey(s)))?.value)fail('CATALOG_SNAPSHOT_REVIEW_PENDING');
    const byKey=new Map(rows.map(x=>[x.entity_type+':'+x.entity_id,x]));
    for(const t of tables){const local=await index(t,'company_id',s.companyId);for(const old of local){
     if(!Number.isSafeInteger(old.server_version)||old.server_version<1)fail('CATALOG_SNAPSHOT_DRAFTS_PENDING');
     if(!byKey.has(t+':'+old.id))fail('CATALOG_SNAPSHOT_LOCAL_ROW_MISSING');
    }}
    const staged=[],verifiedParents=new Set(),batchSize=100;
    // Bounded parallel IDB requests, still one transaction (never commit individual pages).
    for(let i=0;i<rows.length;i+=batchSize){const batch=rows.slice(i,i+batchSize);const oldRows=await Promise.all(batch.map(x=>get(x.entity_type,x.entity_id)));check();policyCheck(s,revision);
     const parents=[...new Set(batch.filter(x=>x.entity_type==='booking_items'&&!x.deleted&&!verifiedParents.has(x.payload.booking_id)).map(x=>x.payload.booking_id))];
     const savedParents=await Promise.all(parents.map(id=>get('bookings',id)));for(let j=0;j<parents.length;j++){const parent=savedParents[j];if(!parent||parent.company_id!==s.companyId||!isVersion(parent.server_version))fail('CATALOG_SNAPSHOT_RELATION_MISSING');verifiedParents.add(parents[j]);}
     for(let j=0;j<batch.length;j++){const x=batch[j],old=oldRows[j];if(old&&old.company_id!==s.companyId)fail('CATALOG_TENANT_MISMATCH');
      if(old&&old.server_version>x.server_version)fail('CATALOG_SNAPSHOT_VERSION_REGRESSED');
      const next=x.deleted&&!old?rowFor(x,null,d.now()):mergeRemote(x,old,[],d.now());if(next)staged.push({table:x.entity_type,row:next});
     }
    }
    for(let i=0;i<staged.length;i+=batchSize){check();policyCheck(s,revision);await Promise.all(staged.slice(i,i+batchSize).map(entry=>put(entry.table,entry.row)));}
    check();policyCheck(s,revision);
    await put('local_meta',{id:key(s),workspace:workspace(s),value:data.next_cursor,updated_at:d.now()});check();policyCheck(s,revision);
    if(enrollmentEpoch!==null){verifyEpoch(enrollmentEpoch);await put('local_meta',{id:bootstrapKey(s),company_id:s.companyId,workspace:workspace(s),value:{company_id:s.companyId,workspace:workspace(s),epoch:enrollmentEpoch,cursor:data.next_cursor,counts:{...data.counts}},updated_at:d.now()});check();policyCheck(s,revision);verifyEpoch(enrollmentEpoch);}
    return {applied:staged.length,next:data.next_cursor,snapshot:true,counts:{...data.counts}};
   });
  }
  async function readReview(s=capture()){
   return transaction(s,[...tables,'sync_queue','local_meta'],'readonly',async({get,index})=>{
    const e=(await get('local_meta',reviewKey(s)))?.value;if(!e||e.sessionId!==s.sessionId||d.policyRevision&&d.policyRevision(s)!==e.revision)return null;
    const x=change(e.remote,s.companyId),old=await get(x.entity_type,x.entity_id),commands=await index('sync_queue','entity_key',R.entityKey(s.companyId,x.entity_type,x.entity_id));
    const live=commands.filter(c=>active.includes(c.status));const cursorValue=(await get('local_meta',key(s)))?.value??'0';
    const fresh=cursorValue===e.cursor&&equal(old,e.local)&&equal(live,e.commands);
    if(!fresh||!reviewAllowed(s,x))return null;return {...e,canAccept:canAccept(x,old,live,s)};
   });
  }
  async function acceptReview(expected,reason,s=capture()){
   if(typeof reason!=='string'||!reason.trim()||reason.trim().length>500)fail('CATALOG_REVIEW_REASON_REQUIRED');
   return transaction(s,[...tables,'sync_queue','local_meta'],'readwrite',async({get,index,put,check})=>{
    const e=(await get('local_meta',reviewKey(s)))?.value;if(!e||e.sessionId!==s.sessionId||!expected||!equal(e,Object.fromEntries(Object.keys(e).map(k=>[k,expected[k]]))))fail('CATALOG_REVIEW_STALE');
    policyCheck(s,e.revision);const x=change(e.remote,s.companyId),old=await get(x.entity_type,x.entity_id),commands=await index('sync_queue','entity_key',R.entityKey(s.companyId,x.entity_type,x.entity_id));const live=commands.filter(c=>active.includes(c.status));
    if(((await get('local_meta',key(s)))?.value??'0')!==e.cursor)fail('CATALOG_CURSOR_CHANGED');
    if(!equal(old,e.local)||!equal(live,e.commands))fail('CATALOG_REVIEW_STALE');
    if(!reviewAllowed(s,x)||!canAccept(x,old,live,s))fail('CATALOG_REVIEW_UNSAFE');
    const c=live[0],at=d.now();check();policyCheck(s,e.revision);
    await put(x.entity_type,rowFor(x,old,at));
    await put('sync_queue',{...c,status:'superseded',retryable:false,lease_until:null,next_attempt_at:null,updated_at:at,recovery:{action:'catalog_accept_remote',reason:reason.trim(),at,remote:x,local:old,previous_status:c.status}});
    await put('local_meta',{id:reviewKey(s),workspace:workspace(s),value:null,updated_at:at});check();policyCheck(s,e.revision);
    // Cursor remains unchanged; the ordinary validated pull must replay the entire page.
    return {accepted:true,entityId:x.entity_id,serverVersion:x.server_version};
   });
  }
  // Explicit version rejection only; never infer rejection from a lost network response.
  async function groupEvidence(tx,s,groupId=null){
   const {get,index}=tx,all=await index('sync_queue','workspace_status',[workspace(s),'conflict']);
   const ids=[...new Set(all.map(c=>c.transaction_id).filter(validId))];
   for(const g of (groupId?[groupId]:ids)){
    const found=all.filter(c=>c.transaction_id===g),first=found[0],ids=first?.catalog_group_members,b=first?.catalog_group_booking;
    if(!validId(g)||!validId(b)||!Array.isArray(ids)||!ids.length||ids.length>100||ids.length!==found.length||new Set(ids).size!==ids.length||ids.includes(g)||ids.some(x=>!validId(x)))continue;
    const members=ids.map(id=>found.find(c=>c.id===id)),failure=first.catalog_group_failure;
    if(!failure||failure.code!=='VERSION_CONFLICT'||failure.http_status!==409||failure.retryable!==false||!d.flags(s).details)continue;
    const failed=members.find(c=>c?.op_id===failure.op_id&&c.entity_id===failure.entity_id);
    if(!failed||!isVersion(failure.server_version)||failure.server_version<=failed.base_version)continue;
    const locals=[];let safe=true;
    for(const c of members){
     if(!c||c.id!==c.op_id||c.company_id!==s.companyId||c.workspace!==workspace(s)||c.entity_type!=='booking_items'||!validId(c.entity_id)||c.entity_key!==R.entityKey(s.companyId,'booking_items',c.entity_id)||c.catalog_group_booking!==b||!equal(c.catalog_group_members,ids)||!equal(c.catalog_group_failure,failure)||c.retryable!==false||c.last_http_status!==409||c.last_error_code!=='VERSION_CONFLICT'||c.local_ack||c.lease_until!=null||!Number.isSafeInteger(c.attempts)||c.attempts<1||c.attempts!==first.attempts||!isVersion(c.base_version)||!['upsert','delete'].includes(c.operation)){safe=false;break;}
     const [old,commands]=await Promise.all([get('booking_items',c.entity_id),index('sync_queue','entity_key',c.entity_key)]);
     if(!old||old.company_id!==s.companyId||old.booking_id!==b||old.server_version!==c.base_version||old.deleted!==(c.operation==='delete')||!['product','addon'].includes(old.item_type)||d.flags(s)[old.item_type==='product'?'products':'addons']!==true||commands.filter(x=>active.includes(x.status)).length!==1||!commands.some(x=>equal(x,c))){safe=false;break;}
     try{if(c.operation==='upsert'&&!equal(payload('booking_items',c.payload,c.entity_id,s.companyId),Object.fromEntries(fields.booking_items.map(k=>[k,old[k]])))){safe=false;break;}}catch{safe=false;break;}
     locals.push(old);
    }
    if(safe&&new Set(members.map(c=>c.entity_id)).size===members.length)return {transaction_id:g,booking_id:b,members,locals,sessionId:s.sessionId,revision:d.policyRevision?.(s)??-1};
   }return null;
  }
  async function readGroupEvidence(s=capture(),groupId=null){return transaction(s,['booking_items','sync_queue'],'readonly',tx=>groupEvidence(tx,s,groupId));}
  function validateGroupReview(e,response,s){
   if(!e||e.sessionId!==s.sessionId||response?.ok!==true||response.company_id!==s.companyId)fail('CATALOG_INVALID_GROUP_REVIEW');
   const x=response.result;if(!x||x.transaction_id!==e.transaction_id||x.booking_id!==e.booking_id)fail('CATALOG_INVALID_GROUP_REVIEW');
   if(x.status!=='review')return {kind:'group',evidence:e,canAccept:false,code:x.code||x.status};
   if(x.policy_revision!==e.revision||!Array.isArray(x.changes)||x.changes.length!==e.members.length)fail('CATALOG_INVALID_GROUP_REVIEW');
   const rows=x.changes.map((r,i)=>{const c=e.members[i],old=e.locals[i],v=change(r,s.companyId);if(v.entity_type!=='booking_items'||v.entity_id!==c.entity_id||v.deleted||v.payload.booking_id!==e.booking_id||v.server_version<c.base_version||v.payload.item_type!==old.item_type||v.payload.product_id!==old.product_id||v.payload.addon_id!==old.addon_id||d.flags(s)[v.payload.item_type==='product'?'products':'addons']!==true)fail('CATALOG_INVALID_GROUP_REVIEW');return v;});
   const failure=e.members[0].catalog_group_failure,i=e.members.findIndex(c=>c.op_id===failure.op_id);
   if(i<0||rows[i].server_version<failure.server_version||rows[i].server_version<=e.members[i].base_version)fail('CATALOG_INVALID_GROUP_REVIEW');
   return {kind:'group',evidence:e,rows,canAccept:true};
  }
  async function acceptGroupReview(expected,response,reason,s=capture()){
   if(typeof reason!=='string'||!reason.trim()||reason.trim().length>500)fail('CATALOG_REVIEW_REASON_REQUIRED');
   return transaction(s,[...tables,'sync_queue','local_meta','bookings'],'readwrite',async tx=>{
    const {get,put,check}=tx,e=expected?.evidence;if(!e||expected.kind!=='group'||expected.canAccept!==true)fail('CATALOG_GROUP_REVIEW_UNSAFE');
    policyCheck(s,e.revision);const fresh=await groupEvidence(tx,s,e.transaction_id);if(!equal(fresh,e))fail('CATALOG_REVIEW_STALE');
    const verified=validateGroupReview(fresh,response,s);if(!verified.canAccept||!equal(verified.rows,expected.rows))fail('CATALOG_REVIEW_STALE');
    const booking=await get('bookings',e.booking_id);if(!booking||booking.company_id!==s.companyId)fail('CATALOG_GROUP_REVIEW_UNSAFE');
    const at=d.now(),writes=[];
    for(let i=0;i<fresh.members.length;i++){const c=fresh.members[i],old=fresh.locals[i],x=verified.rows[i],p=x.payload,ref=await get(p.item_type==='product'?'products':'addons',p.product_id??p.addon_id);if(!ref||ref.company_id!==s.companyId||booking.currency!==p.currency)fail('CATALOG_GROUP_REVIEW_UNSAFE');
     writes.push({row:rowFor(x,old,at),command:{...c,status:'superseded',retryable:false,lease_until:null,next_attempt_at:null,updated_at:at,recovery:{action:'catalog_accept_remote',transaction_id:e.transaction_id,reason:reason.trim(),at,remote:x,local:old,previous_status:c.status,delivery_history:'not_asserted'}}});}
    check();policyCheck(s,e.revision);for(const w of writes){await put('booking_items',w.row);await put('sync_queue',w.command);}
    const review=await get('local_meta',reviewKey(s));if(review?.value?.commands?.some(c=>c.transaction_id===e.transaction_id))await put('local_meta',{id:reviewKey(s),workspace:workspace(s),value:null,updated_at:at});
    check();policyCheck(s,e.revision);return {accepted:true,transaction_id:e.transaction_id,count:writes.length};
   });
  }
  async function activeRows(s){return transaction(s,['sync_queue'],'readonly',async({index})=>(await Promise.all(active.map(a=>index('sync_queue','workspace_status',[workspace(s),a])))).flat());}
  // Read only: choose blocked groups with a prior delivery attempt; do not resurrect unsent drafts.
  async function recoveryCandidate(tx,s,after=null,exact=null){
   const {get,index}=tx,all=(await Promise.all(active.map(a=>index('sync_queue','workspace_status',[workspace(s),a])))).flat(),groups=new Map();
   if(!d.flags(s).details)return null;
   for(const c of all){if(c.transaction_id&&validId(c.transaction_id)){if(!groups.has(c.transaction_id))groups.set(c.transaction_id,[]);groups.get(c.transaction_id).push(c);}}
   const keys=[...groups.keys()].sort();const ordered=exact?[exact]:[...keys.filter(k=>after==null||k>after),...keys.filter(k=>after!=null&&k<=after)];
   for(const g of ordered){const found=groups.get(g);if(!found?.length)continue;const first=found[0],ids=first.catalog_group_members,b=first.catalog_group_booking;
    if(!validId(b)||!Array.isArray(ids)||ids.length<1||ids.length>100||ids.length!==found.length||new Set(ids).size!==ids.length||ids.includes(g)||ids.some(i=>!validId(i))||!Number.isSafeInteger(first.attempts)||first.attempts<1||!(['conflict','review_held'].includes(first.status)||first.status==='failed'&&first.retryable===false))continue;
    const members=ids.map(id=>found.find(c=>c.id===id)),locals=[];let safe=true;
    for(const c of members){if(!c||c.id!==c.op_id||c.entity_type!=='booking_items'||!validId(c.entity_id)||c.company_id!==s.companyId||c.workspace!==workspace(s)||c.catalog_group_booking!==b||!equal(c.catalog_group_members,ids)||c.status!==first.status||c.attempts!==first.attempts||c.retryable!==first.retryable||c.lease_until!=null||!['upsert','delete'].includes(c.operation)||!Number.isSafeInteger(c.base_version)||c.base_version<0||c.payload?.id!==c.entity_id||c.payload?.company_id!==s.companyId||c.local_ack||c.entity_key!==R.entityKey(s.companyId,'booking_items',c.entity_id)||all.filter(x=>x.entity_key===c.entity_key).length!==1){safe=false;break;}
     const old=await get('booking_items',c.entity_id);if(!old||old.company_id!==s.companyId||old.booking_id!==b||old.server_version!==c.base_version||old.deleted!==(c.operation==='delete')||!['product','addon'].includes(old.item_type)||!d.flags(s)[old.item_type==='product'?'products':'addons']){safe=false;break;}
     try{if(c.operation==='upsert'&&(c.payload.booking_id!==b||!equal(payload('booking_items',c.payload,c.entity_id,s.companyId),Object.fromEntries(fields.booking_items.map(k=>[k,old[k]])))))safe=false;}catch{safe=false;}
     if(!safe)break;locals.push(old);
    }
    if(safe&&new Set(members.map(c=>c.entity_id)).size===members.length)return {transaction_id:g,booking_id:b,members,locals,revision:d.policyRevision?.(s),sessionId:s.sessionId};
   }return null;
  }
  async function readReceiptCandidate(after=null,s=capture()){return transaction(s,['booking_items','sync_queue'],'readonly',tx=>recoveryCandidate(tx,s,after));}
  async function recoverGroupReceipt(expected,response,s=capture()){
   if(!expected||expected.sessionId!==s.sessionId||!validId(expected.transaction_id)||response?.ok!==true||response.company_id!==s.companyId)fail('CATALOG_INVALID_GROUP_ACK');
   const result=response.result,receipts=groupReceipt(expected,result);
   return transaction(s,['booking_items','sync_queue','local_meta'],'readwrite',async tx=>{
    const {get,put,check}=tx;policyCheck(s,expected.revision);const fresh=await recoveryCandidate(tx,s,null,expected.transaction_id);if(!equal(fresh,expected))fail('CATALOG_REVIEW_STALE');
    const at=d.now(),writes=fresh.members.map((c,i)=>ack(c,receipts[i],fresh.locals[i],at));check();policyCheck(s,expected.revision);
    for(const w of writes){await put('booking_items',w.row);await put('sync_queue',{...w.queue,retryable:false,next_attempt_at:null,recovery:{action:'catalog_receipt_recovered',at,previous_status:w.queue.last_status??fresh.members.find(c=>c.id===w.queue.id).status}});}
    const review=await get('local_meta',reviewKey(s));if(review?.value?.commands?.some(c=>c.transaction_id===expected.transaction_id))await put('local_meta',{id:reviewKey(s),workspace:workspace(s),value:null,updated_at:at});
    check();policyCheck(s,expected.revision);return writes.length;
   });
  }
  // RC240: read-only diagnostic memory, scoped to the authenticated owner, never a queue status.
  function noteGuard(s,id,code,parents=[]){const scopeKey=JSON.stringify([s.companyId,workspace(s),s.sessionId]);if(guardScope!==scopeKey){guardScope=scopeKey;guardIssues=new Map();}guardIssues.set(id,{id,code,parents,at:d.now()});if(guardIssues.size>300)guardIssues.delete(guardIssues.keys().next().value);}
  function guardReport(s=capture()){current(s);return guardScope===JSON.stringify([s.companyId,workspace(s),s.sessionId])?[...guardIssues.values()]:[];}
  function clearGuard(s,id){if(guardScope===JSON.stringify([s.companyId,workspace(s),s.sessionId]))guardIssues.delete(id);}
  async function claim(s=capture()){const possible=candidates(await activeRows(s),s,d.flags(s),Date.parse(d.now()));for(const candidate of possible){if(!await d.mediaReady(candidate.catalog_media_hashes||[],s))continue;current(s);
   let got;try{got=await transaction(s,[...tables,'bookings','sync_queue'],'readwrite',async({get,index,put,check})=>{const all=await Promise.all(active.map(a=>index('sync_queue','workspace_status',[workspace(s),a])));const c=candidates(all.flat(),s,d.flags(s),Date.parse(d.now())).find(x=>x.id===candidate.id);if(!c||!equal(c.payload,candidate.payload)||!equal(c.catalog_media_hashes,candidate.catalog_media_hashes)||c.attempts!==candidate.attempts||c.status!==candidate.status)return null;
    // Recheck ALL workspaces under the same write transaction before claiming a disable.
    if(R.deferredDisable(c)){const refs=(await Promise.all(active.map(a=>index('sync_queue','status',a)))).flat();if(R.deferDisableBlocked(c,refs))return null;}
    const entity=await get(c.entity_type,c.entity_id);if(!entity||entity.company_id!==s.companyId||entity.server_version!==c.base_version||entity.deleted!==(c.operation==='delete'))fail('CATALOG_LOCAL_COMMAND_MISMATCH');const parentKeys=c.catalog_parent_keys||[];if(c.entity_type==='booking_items'){const b=entity.item_type==='product'?'products':'addons';const required=[R.entityKey(s.companyId,'bookings',entity.booking_id),R.entityKey(s.companyId,b,entity.product_id??entity.addon_id)];if(!equal(parentKeys,required))fail('CATALOG_INVALID_PARENT');}else if(parentKeys.length)fail('CATALOG_INVALID_PARENT');for(const k of parentKeys){const [co,t,id]=k.split('|');if(co!==s.companyId||!['bookings','products','addons'].includes(t)||!validId(id))fail('CATALOG_INVALID_PARENT');const [row,commands]=await Promise.all([get(t,id),index('sync_queue','entity_key',k)]);if(!row||row.company_id!==co||!isVersion(row.server_version)||commands.some(x=>active.includes(x.status)&&!(R.allowsDeferredParent(x,c)&&row.server_version===x.base_version&&row.enabled===false&&!row.deleted))){noteGuard(s,c.id,'CATALOG_PARENT_BLOCKED',[k]);return null;}}
    check();const next={...c,status:'sending',last_status:c.status,attempts:(c.attempts||0)+1,started_at:d.now(),lease_until:new Date(Date.parse(d.now())+180000).toISOString(),updated_at:d.now()};await put('sync_queue',next);return next;});}catch(e){if(!['CATALOG_LOCAL_COMMAND_MISMATCH','CATALOG_INVALID_PARENT'].includes(e?.code))throw e;current(s);noteGuard(s,candidate.id,e.code);continue;}if(got){clearGuard(s,candidate.id);return got;}}return null;}
  async function claimGroup(s=capture()){return transaction(s,[...tables,'bookings','sync_queue'],'readwrite',async({get,index,put,check})=>{const all=(await Promise.all(active.map(a=>index('sync_queue','workspace_status',[workspace(s),a])))).flat();const groups=groupCandidates(all,s,d.flags(s),Date.parse(d.now())),invalidBookings=new Set();for(const group of groups){if(invalidBookings.has(group.booking_id)){noteGuard(s,group.transaction_id,'CATALOG_EARLIER_BOOKING_GROUP_INVALID');continue;}let allowed=true;try{for(const c of group.members){const entity=await get('booking_items',c.entity_id);if(!entity||entity.company_id!==s.companyId||entity.booking_id!==group.booking_id||entity.server_version!==c.base_version||entity.deleted!==(c.operation==='delete')||c.entity_key!==R.entityKey(s.companyId,'booking_items',c.entity_id))fail('CATALOG_LOCAL_COMMAND_MISMATCH');const t=entity.item_type==='product'?'products':'addons',pid=entity.product_id??entity.addon_id;if(d.flags(s)[t]!==true){allowed=false;break;}const required=[R.entityKey(s.companyId,'bookings',group.booking_id),R.entityKey(s.companyId,t,pid)];if(!equal(c.catalog_parent_keys,required)||!validId(pid))fail('CATALOG_INVALID_PARENT');for(const k of required){const [co,type,id]=k.split('|');const [row,commands]=await Promise.all([get(type,id),index('sync_queue','entity_key',k)]);if(!row||row.company_id!==co||!isVersion(row.server_version)||commands.some(x=>active.includes(x.status)&&!(R.allowsDeferredParent(x,c)&&row.server_version===x.base_version&&row.enabled===false&&!row.deleted))){allowed=false;break;}}if(!allowed)break;}}catch(e){if(!['CATALOG_LOCAL_COMMAND_MISMATCH','CATALOG_INVALID_PARENT'].includes(e?.code))throw e;invalidBookings.add(group.booking_id);noteGuard(s,group.transaction_id,e.code);continue;}
   if(!allowed){noteGuard(s,group.transaction_id,'CATALOG_PARENT_OR_POLICY_BLOCKED',group.members.flatMap(c=>c.catalog_parent_keys||[]));continue;}clearGuard(s,group.transaction_id);check();const at=d.now(),members=group.members.map(c=>({...c,...(group.emptyNotesRepair?{catalog_empty_notes_replayed:true,retryable:true}:{}),status:'sending',last_status:c.status,attempts:(c.attempts||0)+1,started_at:at,lease_until:new Date(Date.parse(at)+180000).toISOString(),updated_at:at}));for(const c of members)await put('sync_queue',c);return {...group,members};}return null;});}
  async function settleGroup(group,result,s=capture()){const receipts=groupReceipt(group,result);return transaction(s,['booking_items','sync_queue'],'readwrite',async({get,put,check})=>{const writes=[];for(let i=0;i<group.members.length;i++){const x=group.members[i],[c,old]=await Promise.all([get('sync_queue',x.id),get('booking_items',x.entity_id)]);if(!sameLease(c,x,s)||c.transaction_id!==group.transaction_id||!equal(c.catalog_group_members,x.catalog_group_members)||c.catalog_group_booking!==group.booking_id)fail('CATALOG_STALE_LEASE');writes.push(ack(c,receipts[i],old,d.now()));}check();for(const w of writes){await put('booking_items',w.row);await put('sync_queue',w.queue);}return writes.length;});}
  async function deferGroup(group,failure,s=capture()){return transaction(s,['sync_queue'],'readwrite',async({get,put,check})=>{const rows=[];for(const x of group.members){const c=await get('sync_queue',x.id);if(!sameLease(c,x,s)||c.transaction_id!==group.transaction_id||!equal(c.catalog_group_members,x.catalog_group_members))return false;rows.push(c);}const conflict=failure.http_status===409,retryable=!conflict&&(failure.retryable!==false||['CATALOG_FEATURE_DISABLED','CATALOG_MEDIA_NOT_READY'].includes(failure.code));const at=d.now();check();for(const c of rows)await put('sync_queue',{...c,status:conflict?'conflict':'failed',retryable,lease_until:null,last_error_code:String(failure.code||'CATALOG_GROUP_TRANSPORT_ERROR'),last_http_status:failure.http_status??null,catalog_group_failure:failure,next_attempt_at:retryable?new Date(Date.parse(at)+Math.min(900000,5000*2**Math.min(8,c.attempts))).toISOString():null,updated_at:at});return true;});}
  function sameLease(c,x,s){return c&&c.id===x.id&&c.op_id===x.op_id&&c.company_id===s.companyId&&c.workspace===workspace(s)&&c.status==='sending'&&c.attempts===x.attempts&&c.entity_type===x.entity_type&&c.entity_id===x.entity_id&&c.operation===x.operation&&c.base_version===x.base_version&&equal(c.payload,x.payload);}
  async function settle(command,receipt,s=capture()){return transaction(s,[command.entity_type,'sync_queue'],'readwrite',async({get,put,check})=>{if(!tables.includes(command.entity_type))fail('CATALOG_INVALID_COMMAND');const [c,old]=await Promise.all([get('sync_queue',command.id),get(command.entity_type,command.entity_id)]);if(!sameLease(c,command,s))fail('CATALOG_STALE_LEASE');const next=ack(c,receipt,old,d.now());check();await put(c.entity_type,next.row);await put('sync_queue',next.queue);return next.row;});}
  async function defer(command,failure,s=capture()){return transaction(s,['sync_queue'],'readwrite',async({get,put})=>{const c=await get('sync_queue',command.id);if(!sameLease(c,command,s))return false;const conflict=failure.http_status===409;const retryable=!conflict&&(failure.retryable!==false||['CATALOG_FEATURE_DISABLED','CATALOG_MEDIA_NOT_READY'].includes(failure.code));await put('sync_queue',{...c,status:conflict?'conflict':'failed',retryable,lease_until:null,last_error_code:String(failure.code||'CATALOG_TRANSPORT_ERROR'),last_http_status:failure.http_status??null,remote_payload:failure.entity??null,remote_version:failure.server_version??null,next_attempt_at:retryable?new Date(Date.parse(d.now())+Math.min(900000,5000*2**Math.min(8,c.attempts))).toISOString():null,updated_at:d.now()});return true;});}
  return {capture,guardReport,cursor,bootstrapInfo,applyPage,applySnapshot,seedRecoveryReferences,claim,settle,defer,claimGroup,settleGroup,deferGroup,readReview,acceptReview,readGroupEvidence,validateGroupReview,acceptGroupReview,readReceiptCandidate,recoverGroupReceipt};
 }
 return {repository,change,validateMixedCreation,validateMixedGroup,validateDetailEditAck,validatePage,validateSnapshot,snapshotAssembler,recoveryProof,recoveryParentMatches,mergeRemote,ack,candidates,groupCandidates,groupReceipt};
});
