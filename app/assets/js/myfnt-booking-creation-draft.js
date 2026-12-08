/* Stage 1 adapter. Explicit mount only: not loaded by production index.html. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.MyfntBookingCreationDraft=factory;})(globalThis,function(d){
'use strict';
const max=BigInt(Number.MAX_SAFE_INTEGER), doc=d.document;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const safe=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error('CATALOG_INVALID_PRICE');return BigInt(v);};
const sum=(a,b)=>{const n=a+b;if(n>max)throw Error('CATALOG_TOTAL_OVERFLOW');return n;};
function calculate(base,increase,discount,rows,currency){
 if(!['YER','SAR','USD'].includes(currency)||!Array.isArray(rows)||rows.length>100)throw Error('CATALOG_INVALID_DRAFT');
 let p=0n,a=0n;const ids=new Set();
 for(const r of rows){if(!r||!uuid(r.id)||ids.has(r.id)||!['product','addon'].includes(r.item_type)||r.currency!==currency)throw Error('CATALOG_INVALID_DRAFT');ids.add(r.id);const field=r.item_type==='product'?'product_id':'addon_id',other=r.item_type==='product'?'addon_id':'product_id';if(!uuid(r[field])||r[other]!=null)throw Error('CATALOG_INVALID_RELATION');
  const v=d.total(r.unit_price_minor,d.quantity(r.quantity).q);if(v!==r.total_minor)throw Error('CATALOG_TOTAL_MISMATCH');if(r.item_type==='product')p=sum(p,safe(v));else a=sum(a,safe(v));}
 const details=sum(p,a),gross=sum(sum(safe(base),safe(increase)),details),disc=safe(discount);if(disc>gross)throw Error('CATALOG_INVALID_DISCOUNT');
 return {products_minor:Number(p),addons_minor:Number(a),total_minor:Number(details),agreed_total_minor:Number(gross-disc)};
}
// Preview for an existing booking; no writes and no synthetic ledger entry.
function calculateEdit(before,after,total,paid,currency){
 const a=calculate(0,0,0,before,currency),z=calculate(0,0,0,after,currency),old=safe(total),posted=safe(paid),delta=BigInt(z.total_minor)-BigInt(a.total_minor),next=old+delta;
 if(posted>old||posted>next)throw Error('PAID_OVER_TOTAL');
 if(next<0n||next>max)throw Error('CATALOG_INVALID_PRICE');
 return {previous_total_minor:total,agreed_total_minor:Number(next),paid_minor:paid,remaining_minor:Number(next-posted),delta_minor:Number(delta),products_minor:z.products_minor,addons_minor:z.addons_minor};
}
function mount({anchor,context,openEditor,onChange,format,onInvalid=()=>{}}){
 if(!anchor||typeof context!=='function'||typeof openEditor!=='function'||typeof onChange!=='function'||typeof format!=='function')throw Error('CATALOG_INVALID_MOUNT');
 let rows=[],accepted=null,disposed=false,request=0,renderedRows=null;const owner=context()?.owner;
 const node=(tag,text,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
 const panel=node('div',null,'field field--full mf-creation-draft');const button=node('button','إضافة منتجات','secondary-btn');button.type='button';const list=node('details');const summary=node('summary');const body=node('div');list.append(summary,body);panel.append(button,list);anchor.after(panel);
 function matches(c){return !disposed&&c?.owner===owner;}
 function snapshot(){const c=context();if(!matches(c))throw Error('CATALOG_SCOPE_CHANGED');if(rows.length&&(!accepted||accepted.date!==c.date||accepted.currency!==c.currency))throw Error('CATALOG_DRAFT_DATE_CHANGED');if(rows.some(r=>r.item_type==='product'?!c.products:!c.addons))throw Error('CATALOG_FEATURE_DISABLED');return {rows:rows.map(r=>({...r})),...calculate(c.base,c.increase,c.discount,rows,c.currency)};}
 function render(){const c=context();panel.hidden=!matches(c)||!c.visible||(!c.products&&!c.addons);if(panel.hidden&&rows.length)throw Error('CATALOG_FEATURE_DISABLED');list.hidden=!rows.length;const totals=calculate(c.base,c.increase,c.discount,rows,c.currency);button.textContent=rows.length?'تعديل التفاصيل':c.products?'إضافة منتجات':'إضافة إضافات';summary.textContent='المنتجات والإضافات — '+format(totals.total_minor);if(renderedRows===rows)return totals;renderedRows=rows;body.replaceChildren();list.open=false;for(const kind of ['product','addon']){const subset=rows.filter(r=>r.item_type===kind);if(!subset.length)continue;body.append(node('strong',kind==='product'?'المنتجات':'الإضافات'));for(const r of subset)body.append(node('p',r.name_snapshot+' × '+r.quantity+' — '+format(r.total_minor)));}return totals;}
 button.addEventListener('click',()=>{let c;try{c=context();}catch(e){onInvalid(e);return;}const token=++request;if(!matches(c)||panel.hidden)return;if(!/^\d{4}-\d{2}-\d{2}$/.test(c.date||'')){onInvalid(Error('حدد تاريخ المناسبة أولًا'));return;}openEditor({date:c.date,currency:c.currency,rows:rows.map(r=>({...r})),onAccept:result=>{const n=context();if(!matches(n)||token!==request||n.date!==c.date||n.currency!==c.currency||!n.visible||result.date!==n.date||result.currency!==n.currency)throw Error('CATALOG_SCOPE_CHANGED');const next=result.rows.map(r=>({...r}));if(next.some(r=>r.item_type==='product'?!n.products:!n.addons))throw Error('CATALOG_FEATURE_DISABLED');const totals=calculate(n.base,n.increase,n.discount,next,n.currency);onChange({...totals,rows:next.map(r=>({...r}))});rows=next;accepted={date:n.date,currency:n.currency};render();}});});
 render();return Object.freeze({snapshot,refresh:render,dispose(){disposed=true;request++;rows=[];panel.remove();}});
}
return Object.freeze({calculate,calculateEdit,mount});
});
