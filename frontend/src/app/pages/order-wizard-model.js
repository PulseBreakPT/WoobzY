import {captureOrderContact} from './order-customer-contact.js';
import {fold, money, shift} from '../model.js';

export function canCreateAnother(wizard, canCreate) {
  return !!(wizard && !wizard.quote && !wizard.draft?.id && canCreate);
}

// Criar é um percurso; editar mostra tudo na mesma folha.
export const STEPS = [['Cliente','Contact'],['Artigos','Package'],['Entrega','Truck'],['Rever','ListChecks']];
export const stepped = wizard => !wizard.draft.id;
export const lastStep = wizard => !stepped(wizard) || (wizard.step || 0) === STEPS.length - 1;
export function customerIssue({draft,newCustomerOpen}) {
  if (newCustomerOpen) return {field:'new_customer_name',text:'Guarde o novo cliente ou cancele a criação.'};
  if (!draft.customer_id) return {field:'customer_id',text:'Escolha o cliente.'};
  const contact = draft.customer_contact || {};
  if (![contact.phone,contact.email].some(value => String(value || '').trim())) return {field:'order_contact_phone',text:'Indique o telemóvel ou o email do contacto.'};
  return null;
}

export function initialDraft(app, old) {
  const tenant = app.session.tenant;
  return {location_id:!old?.id && tenant.locations?.length === 1 ? tenant.locations[0].id : '',title:'',customer_id:'',supplier_id:'',reference:'',items:[],total:0,discount_pct:0,use_stock:undefined,
    status_id:tenant.statuses.find(s => !s.closed)?.id || tenant.statuses[0].id,
    priority_id:tenant.priorities.find(p => p.name.toLowerCase() === 'normal')?.id || tenant.priorities[0].id,
    assignee_id:'',due_date:'',delivery_required:false,delivery_completed:false,commercial_commitment:false,delivery_address:'',notes:'',custom:{}, ...structuredClone(old),
    items:(old.items || []).map(item => ({sku:'',ean13:'',supplier_id:'',...structuredClone(item)}))};
}
function decimalParts(value) {
  const number=Number(value || 0);
  if (!Number.isFinite(number) || number<0) return null;
  // A API também calcula a partir da representação decimal dos números enviados.
  const [mantissa,exponent='0']=String(number).split('e');
  const [whole,fraction='']=mantissa.split('.');
  return {coefficient:BigInt(whole+fraction),scale:fraction.length-Number(exponent)};
}
const power10=exponent=>10n**BigInt(exponent);
// 12,5% de desconto deixa 0,875 do valor, sem erros de vírgula flutuante.
function keptShare(percent) {
  if (!Number(percent)) return {coefficient:1n,scale:0};
  const part=decimalParts(percent);
  if (!part || Number(percent)>100) return null;
  const scale=Math.max(0,part.scale);
  return {coefficient:100n*power10(scale)-part.coefficient*power10(scale-part.scale),scale:scale+2};
}

export function totals(draft) {
  const lines=draft.items || [];
  const quantity=lines.reduce((sum,item)=>sum+Number(item.qty || 0),0);
  const terms=lines.length?lines.map(({qty,unit_price,discount_pct,shipping})=>{
    // Quantidade × PVP, com o desconto da linha e depois o da encomenda. Os portes ficam fora do desconto geral.
    const factors=[decimalParts(qty),decimalParts(unit_price),keptShare(discount_pct),keptShare(shipping?0:draft.discount_pct)];
    return factors.every(Boolean)?factors.reduce((a,b)=>({coefficient:a.coefficient*b.coefficient,scale:a.scale+b.scale})):null;
  }):[decimalParts(draft.total)];
  if (terms.some(term=>!term)) return {lines:lines.length,quantity,value:NaN,valid:false};
  const scale=Math.max(2,...terms.map(term=>term.scale));
  const sum=terms.reduce((total,term)=>total+term.coefficient*power10(scale-term.scale),0n);
  const divisor=power10(scale-2);
  // Soma todas as linhas primeiro; arredonda só o total, com meio cêntimo para cima.
  const cents=(sum+divisor/2n)/divisor;
  return {lines:lines.length,quantity,value:Number(cents)/100,valid:cents<=1_000_000_000_000n};
}
export function lineSubtotal(item) {
  const result=totals({items:[item]});
  return result.valid ? money(result.value) : '—';
}

export function lineRoundingNote(items) {
  if (!Array.isArray(items) || items.length<2) return '';
  const lines=items.map(item=>totals({items:[item]})), total=totals({items});
  if (!total.valid || lines.some(line=>!line.valid)) return '';
  return lines.reduce((sum,line)=>sum+Math.round(line.value*100),0)!==Math.round(total.value*100)
    ? '<p class="field-help">O total é arredondado depois de somar os artigos; a soma dos subtotais apresentados pode diferir alguns cêntimos.</p>' : '';
}

export function completionFromDraft(draft) {
  if (!draft.items.length) return !!draft.delivery_completed;
  return !!draft.id && draft.items.every(item=>Number(item.qty)>0 && Number(item.delivered_qty || 0)>=Number(item.qty));
}
export function completionRequired(status) {
  return !!status?.closed && (status.requires_delivery === true || ['entregue','levantada','levantado'].includes(fold(status.name).trim()));
}
export const parsePercent = value => String(value ?? '').replace('%','').replace(',','.').trim() || 0;
// A última linha da tabela está sempre em branco; só conta o que foi preenchido.
export const isFilled = row => Boolean(row.name?.trim() || row.ean13?.trim() || row.sku?.trim() || row.product_id || Number(row.unit_price) > 0);
export function capture(app, form) {
  const w = app.orderWizard, values = Object.fromEntries(new FormData(form));
  for (const key of ['location_id','title','customer_id','supplier_id','reference','total','status_id','priority_id','assignee_id','due_date','valid_until','delivery_from','delivery_to','delivery_address','notes']) {
    if (key in values) w.draft[key] = values[key];
  }
  captureOrderContact(w.draft,values);
  if (w.rows) w.draft.items = w.rows.filter(isFilled)
    .map(row => ({line_id:row.line_id || null,delivered_qty:row.delivered_qty || 0,received_qty:row.received_qty || 0,product_id:row.product_id || null,name:row.name.trim(),
      sku:row.sku || '',ean13:row.ean13 || '',supplier_id:row.supplier_id || null,supplier_due:row.supplier_due || null,qty:row.qty,unit_price:row.unit_price === '' ? 0 : row.unit_price,
      discount_pct:row.discount_pct || 0,...(row.shipping ? {shipping:true} : {}),...(row.vat_rate === null || row.vat_rate === undefined || row.vat_rate === '' ? {} : {vat_rate:Number(row.vat_rate)}),...(row.performer_id ? {performer_id:row.performer_id} : {}),...(row.details?.length ? {details:row.details} : {})}));
  if (form.elements.discount_pct) w.draft.discount_pct = parsePercent(values.discount_pct);
  if (form.elements.use_stock) w.draft.use_stock = values.use_stock === 'on';
  if ('delivery_mode' in values) w.draft.delivery_required = values.delivery_mode === 'delivery';
  if (form.elements.commercial_commitment) w.draft.commercial_commitment = values.commercial_commitment === 'on';
  if (form.elements.delivery_completed) w.draft.delivery_completed = values.delivery_completed === 'on';
  for (const f of app.session.tenant.custom_fields || []) if ('custom_' + f.id in values) w.draft.custom[f.id] = values['custom_' + f.id];
  w.changed = true;
  app.markDirty();
}
// Keep order previews in sync with the assignment rules applied when saving.
export function wizardOwner(app) {
  const {draft:d,assistance} = app.orderWizard;
  const {tenant,user} = app.session;
  if (d.assignee_id) return app.member(d.assignee_id)?.name ||
    assistance.members?.find(m=>m.id===d.assignee_id || m.user_id===d.assignee_id)?.name ||
    d.assignee_name || (d.assignee_id===user.id || d.assignee_id===user.user_id ? user.name : 'Colaborador selecionado');
  if (d.id && !assistance.can_assign) return 'Por atribuir';
  if (!d.id && assistance.can_assign && tenant.operational_rules?.auto_assign) return 'A atribuir automaticamente ao guardar';
  return user.name;
}

// Só avisa do que muda uma decisão. Os campos vazios opcionais não são problemas.
export function warnings(app) {
  const w = app.orderWizard, d = w.draft, result = [], complete = completionFromDraft(d);
  if (!complete && d.due_date && d.due_date < app.clock.date) result.push(['red','O prazo já passou','A encomenda ficará em atraso assim que for guardada.']);
  if (!w.quote && completionRequired(app.status(d.status_id)) && !complete) result.push(['red','Confirmação de entrega em falta','Registe a entrega ou o levantamento na ficha antes de escolher este estado.']);
  else if (!w.quote && app.status(d.status_id)?.closed) result.push(['blue','Está selecionado um estado final','A encomenda ficará fechada e não contará nos pedidos em aberto.']);
  const repeated = duplicateItems(d);
  if (repeated.length) result.push(['amber','Há artigos repetidos',`${repeated.join(', ')}. Confirme as quantidades.`]);
  return result;
}
// O título é opcional: na falta dele, os artigos identificam o pedido.
export const effectiveTitle = draft => draft.title?.trim() || titleSuggestion(draft);
export function titleSuggestion(draft) {
  const named = draft.items.filter(item => item.name.trim());
  if (!named.length) return '';
  return (named[0].name + (named.length > 1 ? ` + ${named.length - 1} ${named.length === 2 ? 'artigo' : 'artigos'}` : '')).slice(0,160);
}
export function suggestedPriority(app) {
  const d = app.orderWizard.draft, priorities = app.session.tenant.priorities;
  if (completionFromDraft(d) || !d.due_date || d.due_date > shift(app.clock.date,1) || app.status(d.status_id)?.closed) return null;
  const candidate = priorities?.at(-1);
  return candidate && candidate.id !== d.priority_id ? candidate : null;
}
export function duplicateItems(draft) {
  const seen = new Set(), repeated = [];
  for (const item of draft.items) {
    // Dois artigos do catálogo podem partilhar o EAN sem serem o mesmo.
    const key = [item.product_id || item.ean13 || item.sku?.toLowerCase(),item.supplier_id || ''].join('|');
    if (key === '|') continue;
    if (seen.has(key)) repeated.push(item.name);
    seen.add(key);
  }
  return [...new Set(repeated)];
}
