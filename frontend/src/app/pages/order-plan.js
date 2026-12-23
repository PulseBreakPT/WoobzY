// O que o servidor sabe antes de gravar: stock, chegada do fornecedor, portes e situação do cliente.
import {api} from '../api.js';
import {button, html} from '../ui.js';
import {quantity} from '../model.js';
import {day, euro, note} from './kit.js';
import {isFilled} from './order-wizard-model.js';
import {nearView} from './cargo-runs.js';
import {repaintRow} from './order-item-table.js';

let timer;
const payload = w => ({items:w.draft.items.filter(item => item.name && Number(item.qty) > 0 && !item.shipping).map(item => ({product_id:item.product_id,supplier_id:item.supplier_id || null,name:item.name,qty:Number(item.qty),unit_price:Number(item.unit_price) || 0,discount_pct:Number(item.discount_pct) || 0})),
  location_id:w.draft.location_id || null,customer_id:w.draft.customer_id || null,delivery_required:!!w.draft.delivery_required,delivery_address:w.draft.delivery_address || ''});
export function requestPlan(app, changed, wait = 450) {
  const w = app.orderWizard;
  if (w.quote || !app.can?.('order:create')) return;
  const body = payload(w), key = JSON.stringify(body);
  if (key === w.planKey) return;
  clearTimeout(timer);
  if (!body.items.length && !body.customer_id) { w.planKey = key; w.plan = null; return changed(); }
  timer = setTimeout(async () => {
    w.planKey = key;
    try {
      const plan = await api('/order-assistance/plan',{method:'POST',body});
      if (app.orderWizard !== w || w.planKey !== key) return;
      w.plan = plan;
      if (plan.can_use_stock && w.draft.use_stock === undefined) w.draft.use_stock = !w.draft.id;
    } catch { if (w.planKey === key) { w.plan = null; w.planKey = ''; } return; }
    const rows = (w.rows || []).filter(row => isFilled(row) && row.name?.trim() && Number(row.qty) > 0 && !row.shipping);
    for (const [index,row] of rows.entries()) {
      const line = w.plan.lines.find(x => x.index === index), text = line ? lineText(line) : '';
      if (row.stock !== text) { row.stock = text; repaintRow(app,row); }
    }
    changed();
  },wait);
}
export function lineText(line) {
  const parts = [];
  if (line.in_stock) parts.push(line.to_buy ? `${quantity(line.in_stock)} em stock` : 'Em stock');
  if (line.to_buy) parts.push(line.eta ? `${line.in_stock ? quantity(line.to_buy) + ' a comprar, chega' : 'Chega'} a ${day(line.eta)}` : line.in_stock ? `${quantity(line.to_buy)} a comprar` : '');
  if (line.alternative) parts.push(`mais cedo em ${line.alternative.name}: ${day(line.alternative.eta)}`);
  return parts.filter(Boolean).join(' · ');
}
const PREFERENCES = {phone:'telefone',email:'email',sms:'SMS'};
export function planView(app) {
  const w = app.orderWizard, d = w.draft, plan = w.plan, out = [];
  if (w.last && !d.items.length && !d.id) out.push(note('blue',`Última encomenda: ${w.last.number}`,'Pode começar com os mesmos artigos e quantidades.',button('order-repeat-last','Repetir','Copy','secondary')));
  const c = plan?.customer;
  if (c) {
    const amounts = c.outstanding_cents !== undefined;
    if (c.warning === 'overdue') out.push(note('red','Este cliente tem valores vencidos',amounts ? `${euro(c.overdue_cents)} fora do prazo, ${euro(c.outstanding_cents)} por pagar no total.` : 'Confirme com um gestor antes de avançar.'));
    if (c.warning === 'limit' || c.warning === 'exceeded') out.push(note(c.warning === 'limit' ? 'amber' : 'red',c.warning === 'limit' ? 'Perto do limite de crédito' : 'Limite de crédito ultrapassado',`${amounts ? `${euro(c.outstanding_cents)} de ${euro(c.credit_limit_cents)}. ` : ''}Acima do limite, a encomenda fica à espera de aprovação.`));
    if (c.credit_cents > 0) out.push(note('green',`Tem ${euro(c.credit_cents)} de crédito`,'Pode usá-lo como pagamento na ficha da encomenda.'));
    const habits = [c.preferences?.channel === 'none' ? 'Não quer receber avisos' : c.preferences?.channel && `Prefere contacto por ${PREFERENCES[c.preferences.channel] || c.preferences.channel}`,c.preferences?.hours && `horário: ${c.preferences.hours}`].filter(Boolean).join(' · ');
    if (habits) out.push(`<p class="field-help">${html(habits)}</p>`);
  }
  if (plan?.suggested_due && d.items.length && (!d.due_date || d.due_date < plan.suggested_due) && (plan.suggested_due > app.clock.date || !d.due_date))
    out.push(note(d.due_date ? 'amber' : 'blue',d.due_date ? `Só conseguimos a ${day(plan.suggested_due)}` : `Prazo sugerido: ${day(plan.suggested_due)}`,plan.due_reasons?.length ? plan.due_reasons.join(' ') : 'Calculado com o stock e o prazo habitual dos fornecedores.',button('order-use-date',d.due_date ? 'Mudar prazo' : 'Usar','CalendarDays','secondary',plan.suggested_due)));
  out.push(nearView(plan,d));
  if (plan?.can_use_stock) out.push(`<label class="check-line"><input type="checkbox" name="use_stock" ${d.use_stock ? 'checked' : ''} data-change="order-live" data-testid="input-use_stock">Reservar já o que há em stock</label>`);
  if (plan?.zone && !d.items.some(item => item.shipping)) out.push(note('blue',plan.zone.fee_cents ? `Portes da zona ${plan.zone.name}: ${euro(plan.zone.fee_cents)}` : `Zona ${plan.zone.name}: portes grátis`,'',plan.zone.fee_cents ? button('order-add-shipping','Juntar portes','Plus','secondary',plan.zone.fee_cents) : ''));
  return out.join('');
}
