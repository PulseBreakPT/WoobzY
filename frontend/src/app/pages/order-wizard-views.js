import {deliveryWindowFields, deliveryWindowLabel} from './order-delivery-window.js';
import {orderContactFields, orderContactName} from './order-customer-contact.js';
import {isCancellationStatus} from './order-cancellation.js';
import {itemTable, numberText} from './order-item-table.js';
import {planView} from './order-plan.js';
import {button, field, html, icon, select, submit} from '../ui.js';
import {blankChoice, checkbox, choices, errorBox, textarea, textField} from './shared.js';
import {money, quantity} from '../model.js';
import {canCreateAnother, completionFromDraft, completionRequired, suggestedPriority, titleSuggestion, totals, lineRoundingNote, warnings, wizardOwner} from './order-wizard-model.js';

const customerOf = w => w.customers.find(c => c.id === w.draft.customer_id);
export function customerField(app) {
  const w = app.orderWizard, d = w.draft;
  if (w.newCustomerOpen) return `<section class="order-new-customer" data-testid="wizard-inline-customer" aria-label="Novo cliente">
    ${field('new_customer_name','Nome do novo cliente','','maxlength="120"')}${field('new_customer_phone','Telefone (opcional)','','type="tel" maxlength="32"')}${field('new_customer_email','Email (opcional)','','type="email" maxlength="120"')}
    <div class="actions">${button('order-customer-toggle','Cancelar','','text-btn')}${button('order-customer-create','Guardar cliente','Check','secondary')}</div></section>`;
  return `${select('customer_id','Cliente',blankChoice(w.customers,'Definir mais tarde'),d.customer_id,'data-change="order-customer"')}
    ${app.can?.('customer:create') ? button('order-customer-toggle','Novo cliente','UserPlus','text-btn') : ''}`;
}
export function deliveryFields(app) {
  const w = app.orderWizard, d = w.draft;
  const option = (value,title,name,active,testid) => `<label><input type="radio" name="delivery_mode" value="${value}" ${active ? 'checked' : ''} data-change="order-delivery-mode" data-testid="${testid}">${icon(name,18)}<span>${title}</span></label>`;
  return `<fieldset class="order-mode"><legend>Como segue</legend><div>${option('pickup','Levantamento','Store',!d.delivery_required,'delivery-mode-no')}${option('delivery','Entrega','Truck',d.delivery_required,'delivery-mode-yes')}</div></fieldset>
    ${d.delivery_required && customerOf(w)?.addresses?.length > 1 ? select('saved_address','Morada guardada',[['','Outra morada'],...customerOf(w).addresses.map(a => [a.address,`${a.label || 'Morada'} · ${a.address}`])],customerOf(w).addresses.some(a => a.address === d.delivery_address) ? d.delivery_address : '','data-change="order-address"') : ''}
    ${d.delivery_required ? field('delivery_address','Morada de entrega',d.delivery_address,'required maxlength="500" autocomplete="street-address"') : ''}`;
}
export function contactFields(app) {
  const w = app.orderWizard, customer = customerOf(w);
  const people = [['','Contacto principal'],...(customer?.contacts || []).map((entry,index) => [String(index),entry.name])];
  return `${orderContactFields(w.draft.customer_contact)}${customer ? `<div class="order-contact-copy">${people.length > 1 ? select('directory_contact','Contacto do diretório',people,'') : ''}${button('order-copy-contact','Usar dados do cliente','Copy','secondary')}</div>` : ''}`;
}
export function moreSummary(app) {
  const d = app.orderWizard.draft;
  return [wizardOwner(app),app.orderWizard.quote ? '' : app.status(d.status_id)?.name,app.priority(d.priority_id)?.name && `Prioridade ${app.priority(d.priority_id).name}`,
    d.reference && `Ref. ${d.reference}`,!app.orderWizard.quote && deliveryWindowLabel(d),orderContactName(d.customer_contact)].filter(Boolean).join(' · ');
}
// Avisos vivos: aparecem quando fazem falta e desaparecem quando o motivo se resolve.
export function notices(app) {
  const w = app.orderWizard, d = w.draft, priority = suggestedPriority(app);
  const list = warnings(app).map(([tone,title,text],index) => `<div class="wizard-notice ${tone}" data-testid="wizard-warning-${index}">${icon(tone === 'blue' ? 'CircleHelp' : 'TriangleAlert',20)}<div><strong>${html(title)}</strong><p>${html(text)}</p></div></div>`);
  if (priority) list.push(`<div class="wizard-suggestion amber" data-testid="wizard-priority-suggestion">${icon('Flag',20)}<span><strong>O prazo está próximo</strong><small>A prioridade atual é «${html(app.priority(d.priority_id)?.name)}».</small></span>${button('order-use-priority',`Passar a «${priority.name}»`,'Check','text-btn',priority.id)}</div>`);
  if (w.assistance.duplicates.length && !w.duplicateConfirmed) list.push(`<div class="wizard-notice amber" data-testid="wizard-duplicates">${icon('Copy',20)}<div><strong>${w.assistance.duplicates.length === 1 ? 'Já existe um pedido semelhante' : 'Já existem pedidos semelhantes'}${d.customer_id ? ' para este cliente' : ' sem cliente'}</strong>
    <ul>${w.assistance.duplicates.map(order => `<li>${html(order.number)} · ${html(order.title)}</li>`).join('')}</ul></div>
    <button type="submit" class="btn secondary" data-confirm-duplicate data-testid="confirm-duplicate">${icon('Check',18)}${d.id ? 'Guardar mesmo assim' : 'É outro pedido, criar'}</button></div>`);
  return list.join('');
}
export function totalView(app) {
  const w = app.orderWizard, d = w.draft, amount = totals(d);
  const units = d.items.reduce((sum,item) => sum + (Number(item.qty) || 0),0);
  const count = d.items.length ? `${d.items.length} ${d.items.length === 1 ? 'artigo' : 'artigos'} · ${quantity(units)} ${units === 1 ? 'unidade' : 'unidades'}` : w.manualTotal ? 'Valor registado sem artigos' : 'Ainda sem artigos';
  const saved = amount.valid && d.items.length ? totals({...d,discount_pct:0,items:d.items.map(item => ({...item,discount_pct:0}))}).value - amount.value : 0;
  return `<span>Total ${w.quote ? 'do orçamento' : 'da encomenda'}</span><strong data-testid="wizard-summary-total">${amount.valid ? money(amount.value) : 'Reveja os valores'}</strong><small data-testid="wizard-summary-lines">${count}${saved > 0 ? ` · desconto ${money(saved)}` : ''}</small>`;
}
function linesSection(app) {
  const w = app.orderWizard, d = w.draft, fields = app.session.tenant.fields;
  if (!fields.items) return `<section class="order-lines">${fields.total ? field('total','Valor total (€)',d.total,'type="number" min="0" max="10000000000" step="0.01" data-input="order-live"') : ''}</section>`;
  return `<section class="order-lines" aria-labelledby="order-lines-title">
    <div class="order-lines-head"><h3 id="order-lines-title">Artigos</h3><p>Leia o EAN ou procure pelo nome. Também pode colar linhas do Excel.</p></div>
    ${w.manualTotal ? `<div class="wizard-notice blue" data-testid="wizard-manual-total">${icon('CircleHelp',20)}<div><strong>Este pedido tem ${money(d.total)} registados sem artigos.</strong><p>Assim que juntar o primeiro artigo, o total passa a ser a soma da tabela.</p></div></div>` : ''}
    ${itemTable(app)}
    <div class="order-adjust"><label>Desconto na encomenda (%)<input name="discount_pct" value="${html(d.discount_pct ? numberText(d.discount_pct) : '')}" inputmode="decimal" maxlength="6" placeholder="0" autocomplete="off" data-input="order-live" data-testid="input-discount_pct"></label></div>
    <div id="wizard-line-rounding-note" role="status">${lineRoundingNote(d.items)}</div>
  </section>`;
}
function moreSection(app) {
  const w = app.orderWizard, d = w.draft, tenant = app.session.tenant, user = app.session.user;
  const customFields = tenant.custom_fields || [];
  const custom = customFields.map(f => {
    const name = 'custom_' + f.id, value = d.custom[f.id] ?? '', required = f.required ? 'required' : '';
    return f.type === 'select' ? select(name,html(f.label),[['','Selecionar'],...f.options.map(o => [o,o])],value,required) : field(name,html(f.label),value,`type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" ${required} ${f.type === 'number' ? 'step="any"' : 'maxlength="300"'}`);
  }).join('');
  const members = w.assistance.members?.length ? w.assistance.members.map(m => [m.user_id,`${m.name} · ${m.open_count} em aberto`]) :
    (app.members || []).filter(m => m.can_receive_orders !== false || m.user_id === d.assignee_id).map(m => [m.user_id,m.name]);
  const automatic = wizardOwner({...app,orderWizard:{...w,draft:{...d,assignee_id:''}}});
  // Sem escolha, a encomenda nova fica com quem o servidor indicar: a pessoa atual ou a de menor carga.
  const owner = w.assistance.can_assign ? select('assignee_id','Responsável',[...(d.id && d.assignee_id ? [] : [['',automatic === user.name ? `${automatic} (eu)` : automatic]]),...members],d.assignee_id,'data-change="order-live"') :
    `<p class="field-help">Responsável: <strong>${html(wizardOwner(app))}</strong></p>`;
  const statuses = (tenant.statuses || []).filter(s => s.id === d.status_id || !isCancellationStatus(s) && (!completionRequired(s) || completionFromDraft(d) || !d.items.length && d.id));
  const locations = (tenant.locations || []).filter(s => app.session.role !== 'member' || !user.location_ids?.length || user.location_ids.includes(s.id));
  const open = w.moreOpen ?? customFields.some(f => f.required && !d.custom[f.id]);
  return `<details class="order-more" id="order-more" ${open ? 'open' : ''}><summary data-testid="order-more-toggle"><span><strong>Mais opções</strong><small id="order-more-summary">${html(moreSummary(app))}</small></span>${icon('ChevronDown',18)}</summary>
    <div class="order-more-body">
      <div class="form-grid">${owner}${w.quote ? '' : select('status_id','Estado',choices(statuses),d.status_id,'data-change="order-live"')}${select('priority_id','Prioridade',choices(tenant.priorities || []),d.priority_id,'data-change="order-live"')}
        ${tenant.fields.reference ? textField('reference','Referência do cliente',d.reference,80) : ''}${tenant.locations?.length ? select('location_id','Estabelecimento',[['','Sem estabelecimento'],...choices(locations)],d.location_id,'data-change="order-live"') : ''}${custom}</div>
      ${w.quote ? '' : checkbox('commercial_commitment','O prazo já foi prometido ao cliente',d.commercial_commitment)}
      ${!w.quote && !d.items.length && (w.manualTotal || !tenant.fields.items) ? checkbox('delivery_completed',d.delivery_required ? 'A encomenda já foi entregue ao cliente' : 'A encomenda já foi levantada pelo cliente',d.delivery_completed) : ''}
      ${w.quote ? '' : deliveryWindowFields(d)}
      <div id="order-contact">${contactFields(app)}</div>
      ${textarea('notes','Observações para a equipa',d.notes)}
      ${button('draft-backup','Guardar rascunho neste dispositivo','FileText','text-btn')}
    </div></details>`;
}
export function wizardView(app) {
  const w = app.orderWizard, d = w.draft, suggestion = titleSuggestion(d);
  const final = d.id ? 'Guardar alterações' : w.quote ? 'Criar orçamento' : 'Criar encomenda';
  return `<form id="order-save" data-guard data-testid="order-save">
    <div class="order-sheet">
      <section class="order-basics" aria-label="Pedido">
        <div class="order-customer" id="order-customer">${customerField(app)}</div>
        <div class="order-date">${field('due_date','Prazo',d.due_date || '','type="date" data-change="order-live"')}<div class="order-date-shortcuts" aria-label="Sugestões de prazo">${button('order-date','Hoje','','text-btn',0)}${button('order-date','Amanhã','','text-btn',1)}${button('order-date','7 dias','','text-btn',7)}</div></div>
        ${w.quote ? `<div class="order-validity">${field('valid_until','Proposta válida até',d.valid_until || '','type="date"')}</div>` : ''}
        <div class="order-delivery" id="order-delivery">${deliveryFields(app)}</div>
      </section>
      ${linesSection(app)}
      <div class="order-plan" id="order-plan" aria-live="polite">${planView(app)}</div>
      <div class="order-title">${field('title','Título (opcional)',d.title,`maxlength="160" autocomplete="off" placeholder="${html(suggestion || 'Preenchido a partir dos artigos')}" data-input="order-live"`)}</div>
      ${moreSection(app)}
      <div class="order-notices" id="order-notices" aria-live="polite">${notices(app)}</div>
    </div>
    <footer class="order-footer">
      ${errorBox('order-save')}
      <output class="order-total" id="order-total" data-testid="order-total">${totalView(app)}</output>
      <div class="order-footer-actions">
        <span class="saving-message" role="status" data-testid="wizard-saving">A guardar…</span>
        ${canCreateAnother(w,app.can?.('order:create')) ? `<button type="submit" class="btn secondary" data-after-save="another" data-testid="order-save-another">${icon('Plus',18)}Criar e abrir outra</button>` : ''}
        ${submit(final,'Check','order-save-submit')}
      </div>
    </footer>
  </form>`;
}
