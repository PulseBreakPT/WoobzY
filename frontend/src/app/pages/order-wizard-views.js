import {cameraAvailable} from '../scanner.js';
import {deliveryWindowFields, deliveryWindowLabel} from './order-delivery-window.js';
import {orderContactFields, orderContactName} from './order-customer-contact.js';
import {isCancellationStatus} from './order-cancellation.js';
import {itemTable, numberText} from './order-item-table.js';
import {planView} from './order-plan.js';
import {button, field, html, icon, select, submit} from '../ui.js';
import {blankChoice, checkbox, choices, errorBox, textarea, textField} from './shared.js';
import {money, quantity} from '../model.js';
import {canCreateAnother, completionFromDraft, completionRequired, suggestedPriority, STEPS, lastStep, stepped, titleSuggestion, totals, lineRoundingNote, lineSubtotal, warnings, wizardOwner} from './order-wizard-model.js';

const customerOf = w => w.customers.find(c => c.id === w.draft.customer_id);
export function customerField(app) {
  const w = app.orderWizard, d = w.draft;
  if (w.newCustomerOpen) return `<section class="order-new-customer" data-testid="wizard-inline-customer" aria-label="Novo cliente">
    ${field('new_customer_name','Nome do novo cliente',w.newCustomer?.name || '','maxlength="120" required')}${field('new_customer_phone','Telemóvel',w.newCustomer?.phone || '','type="tel" maxlength="32"')}${field('new_customer_email','Email',w.newCustomer?.email || '','type="email" maxlength="120"')}
    <p class="field-help">Indique o telemóvel, o email ou ambos.</p>
    <div class="actions">${button('order-customer-toggle','Cancelar','','text-btn')}${button('order-customer-create','Guardar cliente','Check','secondary')}</div></section>`;
  return `${select('customer_id','Cliente',blankChoice(w.customers,d.id ? 'Sem cliente' : 'Escolher cliente'),d.customer_id,'data-change="order-customer"')}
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
  return `${orderContactFields(w.draft.customer_contact)}${customer ? `<div class="order-contact-copy">${people.length > 1 ? select('directory_contact','Contacto do diretório',people,'') : ''}${button('order-copy-contact','Usar dados do cliente','Copy','text-btn')}</div>` : ''}`;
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
    <ul>${w.assistance.duplicates.map(order => `<li>${html(order.number)}</li>`).join('')}</ul></div>
    <button type="submit" class="btn secondary" data-confirm-duplicate data-testid="confirm-duplicate">${icon('Check',18)}${d.id ? 'Guardar mesmo assim' : 'É outro pedido, criar'}</button></div>`);
  return list.join('');
}
export function totalView(app) {
  const w = app.orderWizard, d = w.draft, amount = totals(d);
  const units = d.items.reduce((sum,item) => sum + (Number(item.qty) || 0),0);
  const count = d.items.length ? `${d.items.length} ${d.items.length === 1 ? 'artigo' : 'artigos'} · ${quantity(units)} ${units === 1 ? 'unidade' : 'unidades'}` : w.manualTotal ? 'Valor registado sem artigos' : 'Ainda sem artigos';
  const saved = amount.valid && d.items.length ? totals({...d,discount_pct:0,items:d.items.map(item => ({...item,discount_pct:0}))}).value - amount.value : 0;
  return `<span>Total ${w.quote ? 'do orçamento' : 'da encomenda'}</span><strong data-testid="wizard-summary-total">${amount.valid ? money(amount.value) : 'Reveja os valores'}</strong><small data-testid="wizard-summary-lines">${count}${w.before !== null && w.before !== undefined && amount.valid && Math.abs(w.before - amount.value) >= .005 ? ` · antes ${money(w.before)}` : ''}${saved > 0 ? ` · desconto ${money(saved)}` : ''}</small>`;
}
function linesSection(app) {
  const w = app.orderWizard, d = w.draft, fields = app.session.tenant.fields;
  if (!fields.items) return `<section class="order-lines">${fields.total ? field('total','Valor total (€)',d.total,'type="number" min="0" max="10000000000" step="0.01" data-input="order-live"') : ''}</section>`;
  return `<section class="order-lines" aria-labelledby="order-lines-title">
    <div class="order-lines-head"><h3 id="order-lines-title">Artigos</h3><p>Escreva o EAN ou a designação e escolha o artigo. O PVP entra sozinho.</p>${cameraAvailable() ? button('order-scan','Ler com a câmara','Camera','secondary') : ''}</div>
    ${w.manualTotal ? `<div class="wizard-notice blue" data-testid="wizard-manual-total">${icon('CircleHelp',20)}<div><strong>Este pedido tem ${money(d.total)} registados sem artigos.</strong><p>Assim que juntar o primeiro artigo, o total passa a ser a soma da tabela.</p></div></div>` : ''}
    ${itemTable(app)}
    <div id="order-related" class="sale-related" aria-live="polite"></div>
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
  // A editar, tudo fica à vista em ecrãs largos; num telemóvel abre-se quando faz falta.
  const open = w.moreOpen ?? (Boolean(d.id && globalThis.matchMedia?.('(min-width:760px)').matches) || customFields.some(f => f.required && !d.custom[f.id]));
  return `<details class="order-more" id="order-more" ${open ? 'open' : ''}><summary data-testid="order-more-toggle"><span><strong>${d.id ? 'Restantes dados' : 'Mais opções'}</strong><small id="order-more-summary">${html(moreSummary(app))}</small></span>${icon('ChevronDown',18)}</summary>
    <div class="order-more-body">
      <section class="order-group"><h3>Organização</h3><div class="form-grid">${owner}${w.quote ? '' : select('status_id','Estado',choices(statuses),d.status_id,'data-change="order-live"')}${select('priority_id','Prioridade',choices(tenant.priorities || []),d.priority_id,'data-change="order-live"')}
        ${tenant.fields.reference ? textField('reference','Referência do cliente',d.reference,80) : ''}${tenant.locations?.length ? select('location_id','Estabelecimento',[['','Sem estabelecimento'],...choices(locations)],d.location_id,'data-change="order-live"') : ''}${custom}</div></section>
      ${w.quote || stepped(w) ? '' : `<section class="order-group"><h3>Prazo e horário</h3><div>${checkbox('commercial_commitment','O prazo já foi prometido ao cliente',d.commercial_commitment)}
      ${!d.items.length && (w.manualTotal || !tenant.fields.items) ? checkbox('delivery_completed',d.delivery_required ? 'A encomenda já foi entregue ao cliente' : 'A encomenda já foi levantada pelo cliente',d.delivery_completed) : ''}
      ${deliveryWindowFields(d)}</div></section>`}
      ${stepped(w) ? '' : `<section class="order-group"><h3>Contacto</h3><div id="order-contact">${contactFields(app)}</div></section>
      <section class="order-group"><h3>Observações</h3><div>${textarea('notes','Observações para a equipa',d.notes)}</div></section>`}
      ${button('draft-backup','Guardar rascunho neste dispositivo','FileText','text-btn')}
    </div></details>`;
}
const dateField = d => `<div class="order-date">${field('due_date','Prazo',d.due_date || '','type="date" data-change="order-live"')}<div class="order-date-shortcuts" aria-label="Sugestões de prazo">${button('order-date','Hoje','','text-btn',0)}${button('order-date','Amanhã','','text-btn',1)}${button('order-date','7 dias','','text-btn',7)}</div></div>`;
const validityField = w => w.quote ? `<div class="order-validity">${field('valid_until','Proposta válida até',w.draft.valid_until || '','type="date"')}</div>` : '';
const planZone = app => `<div class="order-plan" id="order-plan" aria-live="polite">${planView(app)}</div>`;
const noticeZone = app => `<div class="order-notices" id="order-notices" aria-live="polite">${notices(app)}</div>`;

export function stepRail(w) {
  const now = w.step || 0;
  return STEPS.map(([title,name],index) => `<li class="${index < now ? 'is-done' : ''}"><button type="button" data-act="order-step" data-value="${index}" data-testid="order-step-${index}" ${index === now ? 'aria-current="step"' : ''} ${index > Math.max(now,w.reached || 0) ? 'disabled' : ''}><span class="step-mark">${index < now ? icon('Check',16) : index + 1}</span><span class="step-name">${title}</span></button></li>`).join('');
}
// O resumo final: tudo o que vai ser criado, com um atalho para corrigir cada parte.
export function reviewView(app) {
  const w = app.orderWizard, d = w.draft, c = d.customer_contact || {}, customer = customerOf(w), amount = totals(d);
  const block = (step,title,contents) => `<section class="review-block"><div class="review-head"><h3>${title}</h3>${button('order-step','Alterar','SquarePen','text-btn',step,'review-' + step,`aria-label="Alterar ${title.toLowerCase()}"`)}</div>${contents}</section>`;
  const name = orderContactName(c), reach = [c.phone || customer?.phone,c.email || customer?.email].filter(Boolean).join(' · ');
  const when = d.due_date ? `${d.due_date.split('-').reverse().join('/')}${!w.quote && deliveryWindowLabel(d) ? ', ' + deliveryWindowLabel(d) : ''}` : 'Sem prazo definido';
  return `<div class="review-pair">${block(0,'Cliente',`<p><strong>${html(customer?.name || 'Sem cliente')}</strong></p>${name && name !== customer?.name ? `<p>${html(name)}</p>` : ''}<p>${html(reach)}</p>`)}
    ${block(2,'Entrega',`<p><strong>${d.delivery_required ? 'Entrega ao cliente' : 'Levantamento'}</strong></p>${d.delivery_required ? `<p>${html(d.delivery_address)}</p>` : ''}<p>${html(when)}</p>`)}</div>
    ${block(1,'Artigos',`<ul class="review-lines">${d.items.map(item => `<li><span><strong>${html(item.name)}</strong><small>${html([item.ean13,...(item.details || []).map(d => `${d.label}: ${d.value}`)].join(' · '))}</small></span><span>${quantity(item.qty)} × ${money(item.unit_price)}</span><b>${lineSubtotal(item)}</b></li>`).join('')}</ul>
      <p class="review-total"><span>Total${Number(d.discount_pct) > 0 ? ` com ${quantity(String(d.discount_pct).replace(',','.'))}% de desconto` : ''}</span><b>${amount.valid ? money(amount.value) : '—'}</b></p>`)}`;
}
export function footerActions(app) {
  const w = app.orderWizard, d = w.draft, last = lastStep(w), create = w.quote ? 'Criar orçamento' : 'Criar encomenda';
  return `<span class="saving-message" role="status" data-testid="wizard-saving">A guardar…</span>
    ${last && canCreateAnother(w,app.can?.('order:create')) ? `<button type="submit" class="btn secondary order-another" data-after-save="another" data-testid="order-save-another">${icon('Plus',18)}Criar e abrir outra</button>` : ''}
    ${stepped(w) ? w.step ? button('order-step','Voltar','ChevronLeft','secondary',w.step - 1,'back') : '' : button('close','Cancelar','','secondary')}
    ${submit(stepped(w) ? last ? create : 'Continuar' : 'Guardar alterações',last ? 'Check' : 'ArrowRight','order-save-submit')}`;
}
function steps(app) {
  const w = app.orderWizard, d = w.draft, now = w.step || 0;
  const step = (index,title,help,contents) => `<section class="order-step" data-step="${index}" aria-label="${title}" ${index === now ? '' : 'hidden'}>${help ? `<header><h3 tabindex="-1">${title}</h3><p>${help}</p></header>` : ''}${contents}</section>`;
  return `<ol class="order-steps" id="order-steps" aria-label="Etapas">${stepRail(w)}</ol>
    <div class="order-sheet">
      ${step(0,'Para quem é?','O cliente e um contacto são obrigatórios.',`<div class="order-customer" id="order-customer">${customerField(app)}</div><div id="order-contact">${contactFields(app)}</div>`)}
      ${step(1,'Artigos','',linesSection(app))}
      ${step(2,'Quando e como segue?','Escolha o prazo e a forma de entrega.',`<div class="order-basics">${dateField(d)}${validityField(w)}<div class="order-delivery" id="order-delivery">${deliveryFields(app)}</div></div>
        ${w.quote ? '' : `${deliveryWindowFields(d)}${checkbox('commercial_commitment','O prazo já foi prometido ao cliente',d.commercial_commitment)}`}`)}
      <div data-steps="1 2" ${now === 1 || now === 2 ? '' : 'hidden'}>${planZone(app)}</div>
      ${step(3,'Está tudo certo?','Confirme antes de criar.',`<div id="order-review">${now === 3 ? reviewView(app) : ''}</div>
        ${w.quote ? `<div class="order-title">${field('title','Título (opcional)',d.title,`maxlength="160" autocomplete="off" placeholder="${html(titleSuggestion(d) || 'Preenchido a partir dos artigos')}" data-input="order-live"`)}</div>` : ''}
        ${textarea('notes','Observações para a equipa',d.notes)}
        ${moreSection(app)}`)}
      <div data-steps="2 3" ${now > 1 ? '' : 'hidden'}>${noticeZone(app)}</div>
    </div>`;
}
function sheet(app) {
  const w = app.orderWizard, d = w.draft;
  return `<div class="order-sheet">
      <section class="order-basics" aria-label="Pedido">
        <div class="order-customer" id="order-customer">${customerField(app)}</div>
        ${dateField(d)}${validityField(w)}
        <div class="order-delivery" id="order-delivery">${deliveryFields(app)}</div>
      </section>
      ${linesSection(app)}
      ${planZone(app)}
      ${w.quote ? `<div class="order-title">${field('title','Título (opcional)',d.title,`maxlength="160" autocomplete="off" placeholder="${html(titleSuggestion(d) || 'Preenchido a partir dos artigos')}" data-input="order-live"`)}</div>` : ''}
      ${moreSection(app)}
      ${noticeZone(app)}
    </div>`;
}
export function wizardView(app) {
  const w = app.orderWizard;
  return `<form id="order-save" data-guard data-testid="order-save" novalidate class="${stepped(w) ? 'is-stepped' : ''}">
    ${stepped(w) ? steps(app) : sheet(app)}
    <footer class="order-footer">
      ${errorBox('order-save')}
      <output class="order-total" id="order-total" data-testid="order-total">${totalView(app)}</output>
      <div class="order-footer-actions" id="order-actions">${footerActions(app)}</div>
    </footer>
  </form>`;
}
