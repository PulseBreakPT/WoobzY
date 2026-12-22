import {captureOrderContact} from './order-customer-contact.js';
import {fold, money, shift} from '../model.js';

export function canCreateAnother(wizard, canCreate) {
  return !!(wizard && wizard.step===3 && !wizard.quote && !wizard.draft?.id && canCreate);
}

export const STEP_LABELS = ['Pedido', 'Artigos e valor', 'Entrega', 'Revisão'];
export const STEP_ICONS = ['Contact', 'Package', 'CalendarDays', 'CircleCheck'];
export const STEP_TONES = ['blue', 'amber', 'teal', 'green'];

export function initialDraft(app, old) {
  const tenant = app.session.tenant;
  return {location_id:'',title:'',customer_id:'',supplier_id:'',reference:'',items:[],total:0,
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

export function totals(draft) {
  const lines=draft.items || [];
  const quantity=lines.reduce((sum,item)=>sum+Number(item.qty || 0),0);
  const terms=lines.length?lines.map(({qty,unit_price})=>{
    const a=decimalParts(qty), b=decimalParts(unit_price);
    return a&&b?{coefficient:a.coefficient*b.coefficient,scale:a.scale+b.scale}:null;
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
export function capture(app, form) {
  const w = app.orderWizard, values = Object.fromEntries(new FormData(form));
  for (const key of ['location_id','title','customer_id','supplier_id','reference','total','status_id','priority_id','assignee_id','due_date','valid_until','delivery_from','delivery_to','delivery_address','notes']) {
    if (key in values) w.draft[key] = values[key];
  }
  if (w.step===0) captureOrderContact(w.draft,values);
  if (w.step === 1 && app.session.tenant.fields.items) {
    w.draft.items = [...form.querySelectorAll('[data-item]')].map(row => {
      const value = key => values[`item_${row.dataset.item}_${key}`];
      return {line_id:w.draft.items[Number(row.dataset.item)]?.line_id || null,delivered_qty:w.draft.items[Number(row.dataset.item)]?.delivered_qty || 0,product_id:value('product_id') || null,name:value('name') || '',sku:value('sku') || '',ean13:value('ean13') || '',supplier_id:value('supplier_id') || null,supplier_due:value('supplier_due') || null,qty:value('qty'),unit_price:value('unit_price')};
    });
  }
  if (w.step === 2) {
    if ('delivery_mode' in values) w.draft.delivery_required = values.delivery_mode === 'delivery';
    if (!w.quote) w.draft.commercial_commitment = values.commercial_commitment === 'on';
    if (!w.draft.items.length) w.draft.delivery_completed = values.delivery_completed === 'on';
  }
  for (const f of app.session.tenant.custom_fields || []) if ('custom_' + f.id in values) w.draft.custom[f.id] = values['custom_' + f.id];
  if (w.step === 3) w.duplicateConfirmed = values.confirm_duplicate === 'on';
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

export function warnings(app) {
  const w = app.orderWizard, d = w.draft, result = [];
  if (!d.customer_id && !d.customer_contact) result.push(['blue','Cliente não definido','Pode associar um cliente mais tarde.']);
  const complete = completionFromDraft(d);
  if (!complete && !d.due_date) result.push(['amber','Sem prazo de entrega ou levantamento','A encomenda não aparecerá no calendário de entregas.']);
  else if (!complete && d.due_date < app.clock.date) result.push(['red','A data prevista já passou','A encomenda ficará assinalada como atrasada se estiver em aberto.']);
  if (!w.assistance.can_assign && d.id && !d.assignee_id) result.push(['amber','Sem responsável','Ninguém fica diretamente responsável por acompanhar este pedido.']);
  if (!w.quote && completionRequired(app.status(d.status_id)) && !complete) result.push(['red','Confirmação de entrega em falta','Registe a entrega ou levantamento antes de escolher este estado.']);
  if (!w.quote && app.status(d.status_id)?.closed) result.push(['blue','Está selecionado um estado final','A encomenda ficará fechada e não contará nos pedidos em aberto.']);
  return result;
}
export function titleSuggestion(draft) {
  const named = draft.items.filter(item => item.name.trim());
  if (!named.length) return '';
  return (named[0].name + (named.length > 1 ? ` + ${named.length - 1} artigo(s)` : '')).slice(0,160);
}
export function suggestedPriority(app) {
  const d = app.orderWizard.draft, priorities = app.session.tenant.priorities;
  if (completionFromDraft(d) || !d.due_date || d.due_date > shift(app.clock.date,1) || app.status(d.status_id)?.closed) return null;
  const candidate = priorities.at(-1);
  return candidate.id !== d.priority_id ? candidate : null;
}
export function duplicateItems(draft) {
  const seen = new Set(), repeated = [];
  for (const item of draft.items) {
    const key = [item.ean13 || item.sku?.toLowerCase() || item.product_id,item.supplier_id || ''].join('|');
    if (key === '|') continue;
    if (seen.has(key)) repeated.push(item.name);
    seen.add(key);
  }
  return [...new Set(repeated)];
}
export function summaryText(draft) {
  const result = totals(draft);
  return result.valid ? money(result.value) : 'Reveja os valores';
}