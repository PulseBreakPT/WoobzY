import {deliveryWindowFields} from './order-delivery-window.js';
import {orderContactFields} from './order-customer-contact.js';
import {eanPhotoControl} from './order-ean-reader.js';
import {isCancellationStatus} from './order-cancellation.js';
import {badge, button, field, html, icon, select, submit} from '../ui.js';
import {blankChoice, checkbox, choices, errorBox, textarea, textField} from './shared.js';
import {STEP_LABELS, STEP_TONES, canCreateAnother, completionFromDraft, suggestedPriority, titleSuggestion, totals, lineSubtotal, lineRoundingNote, wizardOwner} from './order-wizard-model.js';
import {review, summary} from './order-wizard-review.js';

export function customerCard(app) {
  const customer = app.orderWizard.customers.find(c => c.id === app.orderWizard.draft.customer_id);
  if (!customer) return '';
  const choices=[['','Contacto principal'],...(customer.contacts||[]).map((entry,index)=>[String(index),entry.name])];
  return `<div class="wizard-inline-customer"><div class="form-grid">${choices.length>1 ? select('directory_contact','Contacto do diretório',choices,'') : ''}
    ${button('order-copy-contact','Usar dados do cliente','Copy','secondary')}</div></div>`;
}
function requestStep(app) {
  const w = app.orderWizard, d = w.draft, fields = app.session.tenant.fields;
  return `<div class="wizard-section-heading"><span class="wizard-step-icon blue">${icon('Contact',24)}</span><div><h3>Pedido e cliente</h3></div></div>
    ${field('title',w.quote?'Título do orçamento':'Título da encomenda',d.title,'required maxlength="160" data-input="order-live"')}<p class="field-help">Por exemplo, material para a remodelação da receção.</p>
    ${select('customer_id','Cliente',blankChoice(w.customers,'Definir mais tarde'),d.customer_id,'data-change="order-customer"')}<div id="wizard-client-card" data-testid="wizard-client-card">${customerCard(app)}</div>
    ${app.can('customer:create') ? button('order-customer-toggle',w.newCustomerOpen ? 'Cancelar novo cliente' : 'Novo cliente','UserPlus','text-btn') : ''}
    ${w.newCustomerOpen ? `<section class="wizard-inline-customer" data-testid="wizard-inline-customer"><h3>Novo cliente</h3>${field('new_customer_name','Nome do cliente','','maxlength="120"')}${field('new_customer_email','Email (opcional)','','type="email" maxlength="120"')}${field('new_customer_phone','Telefone (opcional)','','maxlength="32"')}${button('order-customer-create','Guardar cliente','Check','secondary')}</section>` : ''}
    ${orderContactFields(d.customer_contact)}
    ${fields.reference ? textField('reference','Referência do cliente (opcional)',d.reference,80) : ''}${app.session.tenant.locations?.length ? select('location_id','Estabelecimento',[['','Sem estabelecimento'],...app.session.tenant.locations.filter(s=>app.session.role!=='member'||!app.session.user.location_ids?.length||app.session.user.location_ids.includes(s.id)).map(s=>[s.id,s.name])],d.location_id) : ''}`;
}
export function itemRow(app, item, index) {
  const name = key => `item_${index}_${key}`;
  return `<div class="wizard-item" data-item="${index}" data-testid="wizard-item-${index}"><div class="wizard-item-heading"><span>${icon('Package',18)}Artigo ${index+1}</span>${button('order-item-remove','Remover','Trash2','text-btn',index)}</div>
    ${select(name('product_id'),'Produto do catálogo',blankChoice(app.orderWizard.products,'Artigo livre / serviço'),item.product_id,'data-change="order-product"')}
    <details class="item-codes" ${item.ean13 || item.sku || app.orderWizard.lookupMessages?.[index] ? 'open' : ''}>
      <summary>Pesquisar por EAN ou SKU ${icon('ChevronDown',16)}</summary>
      <div class="form-grid">${field(name('ean13'),'EAN13',item.ean13,'inputmode="numeric" pattern="[0-9]{13}" maxlength="13" placeholder="13 algarismos" data-change="order-code-edited"')}${field(name('sku'),'SKU / referência do artigo',item.sku,'maxlength="40" data-change="order-code-edited"')}</div><div class="code-lookup-line">${button('order-code-lookup','Procurar pelo código','Search','text-btn',index)}${eanPhotoControl(index)}<span role="status" data-testid="code-lookup-result-${index}">${html(app.orderWizard.lookupMessages?.[index] || '')}</span></div>
      <p class="field-help ean-read-status" role="status" data-ean-status></p>
      <div class="actions ean-read-results" data-ean-results></div>
    </details>
    ${field(name('name'),'Designação',item.name,'required maxlength="160" data-input="order-live"')}${select(name('supplier_id'),'Fornecedor deste artigo',blankChoice(app.orderWizard.suppliers,'Selecionar fornecedor'),item.supplier_id)}${field(name('supplier_due'),'Prazo previsto do fornecedor',item.supplier_due || '','type="date"')}<div class="wizard-item-numbers">${field(name('qty'),'Quantidade',item.qty,'type="number" min="0.001" max="1000000" step="any" required data-input="order-live"')}${field(name('unit_price'),'Preço unitário (€)',item.unit_price,'type="number" min="0" max="1000000000" step="0.01" required data-input="order-live"')}<div class="line-subtotal"><span>Subtotal</span><strong data-line-total="${index}" data-testid="wizard-line-total-${index}">${lineSubtotal(item)}</strong></div></div></div>`;
}
function itemsStep(app) {
  const w = app.orderWizard, d = w.draft, enabled = app.session.tenant.fields;
  return `<div class="wizard-section-heading"><span class="wizard-step-icon amber">${icon('Package',24)}</span><div><h3>${enabled.items?'Artigos e valor':'Valor e notas'}</h3></div></div>
    ${enabled.items ? `<div id="order-items" data-testid="order-items">${d.items.map((item,index) => itemRow(app,item,index)).join('')}</div><div id="wizard-line-rounding-note" role="status">${lineRoundingNote(d.items)}</div>${!d.items.length ? `<p class="field-help">Adicione um produto do catálogo ou um artigo livre.${enabled.total?' Também pode indicar só o valor total.':''}</p>` : ''}<div class="wizard-item-actions">${button('order-item-add','Adicionar artigo','Plus','secondary')}${w.products.length ? `<details class="product-shortcuts"><summary>Atalhos do catálogo ${icon('ChevronDown',16)}</summary>${w.products.slice(0,5).map(p => button('order-add-product',p.name,'Tag','product-suggestion',p.id)).join('')}</details>` : ''}</div>` : ''}
    ${enabled.total && !d.items.length ? field('total','Valor total (€)',d.total,'type="number" min="0" max="10000000000" step="0.01" data-input="order-live"') : ''}
    <div id="wizard-title-suggestion">${suggestTitle(app)}</div>${textarea('notes','Observações para a equipa (opcional)',d.notes)}`;
}
export function suggestTitle(app) {
  const suggestion = titleSuggestion(app.orderWizard.draft);
  return suggestion && suggestion !== app.orderWizard.draft.title ? `<div class="wizard-suggestion blue">${icon('FileText',20)}<span><strong>Título a partir dos artigos</strong><small>${html(suggestion)}</small></span>${button('order-use-title','Usar título','Check','text-btn')}</div>` : '';
}
export function deliveryAdvice(app) {
  const w = app.orderWizard, d = w.draft, candidate = w.assistance.members[0], priority = suggestedPriority(app);
  const pieces = [];
  if (!completionFromDraft(d) && d.due_date && d.due_date < app.clock.date) pieces.push(`<div class="wizard-notice red" data-testid="wizard-past-date">${icon('TriangleAlert',20)}<div><strong>A data selecionada já passou.</strong><p>Confirme se é intencional. Um pedido em aberto ficará em atraso.</p></div></div>`);
  if (priority) pieces.push(`<div class="wizard-suggestion amber" data-testid="wizard-priority-suggestion">${icon('Flag',20)}<span><strong>O prazo está próximo ou já passou</strong><small>Se este pedido precisa de atenção imediata, pode usar a prioridade «${html(priority.name)}».</small></span>${button('order-use-priority','Usar prioridade','Check','text-btn',priority.id)}</div>`);
  if (w.assistance.can_assign && candidate && candidate.user_id !== d.assignee_id) pieces.push(`<div class="wizard-suggestion teal" data-testid="wizard-owner-suggestion">${icon('Users',20)}<span><strong>${html(candidate.name)} tem menor carga estimada</strong><small>${candidate.open_count} pedido(s) em aberto. Considera artigos, prazos e entrega; não mede disponibilidade real.</small></span>${button('order-use-owner','Atribuir','UserPlus','text-btn',candidate.user_id)}</div>`);
  if (w.assistanceUnavailable) pieces.push('<p class="field-help">As sugestões estão temporariamente indisponíveis. Pode escolher os dados manualmente.</p>');
  return pieces.join('');
}
function deliveryStep(app) {
  const w = app.orderWizard, d = w.draft, tenant = app.session.tenant;
  const members = w.assistance.members.map(m => [m.user_id,`${m.name} · ${m.open_count} em aberto`]);
  const custom = tenant.custom_fields.map(f => {
    const name = 'custom_' + f.id, value = d.custom[f.id] ?? '', required = f.required ? 'required' : '';
    return f.type === 'select' ? select(name,html(f.label),[['','Selecionar'],...f.options.map(o => [o,o])],value,required) : field(name,html(f.label),value,`type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" ${required} ${f.type === 'number' ? 'step="any"' : 'maxlength="300"'}`);
  }).join('');
  const customer = w.customers.find(c => c.id === d.customer_id);
  const completion = w.quote ? '' : d.items.length ? `<div class="delivery-completion" data-testid="wizard-line-completion"><strong>${completionFromDraft(d) ? 'Todos os artigos foram entregues ou levantados.' : 'Confirmação por artigo'}</strong><p class="field-help">Registe as quantidades recebidas e entregues em <strong>Artigos → Atualizar quantidades</strong> na ficha da encomenda.</p></div>` :
    `<div class="delivery-completion">${checkbox('delivery_completed',d.delivery_required ? 'A encomenda já foi entregue ao cliente' : 'A encomenda já foi levantada pelo cliente',d.delivery_completed,'data-change="order-delivery"')}<p class="field-help">Pode confirmar globalmente porque não há artigos a controlar. O estado geral não é alterado por esta confirmação.</p></div>`;
  const commitment = w.quote ? '' : `<div class="delivery-completion">${checkbox('commercial_commitment','Prazo comprometido com o cliente',d.commercial_commitment,'data-change="order-delivery"')}<p class="field-help">Assinale quando já prometeu este prazo ao cliente. O Cais considera esse compromisso na prioridade automática.</p></div>`;
  const delivery = `<fieldset class="delivery-choice"><legend>Entrega ao cliente?</legend><div><label class="delivery-option ${d.delivery_required ? 'selected' : ''}"><input type="radio" name="delivery_mode" value="delivery" ${d.delivery_required ? 'checked' : ''} data-change="order-delivery-mode" data-testid="delivery-mode-yes">${icon('Truck',22)}<span><strong>Sim, entregar</strong><small>Na morada indicada</small></span></label><label class="delivery-option ${!d.delivery_required ? 'selected' : ''}"><input type="radio" name="delivery_mode" value="pickup" ${!d.delivery_required ? 'checked' : ''} data-change="order-delivery-mode" data-testid="delivery-mode-no">${icon('Store',22)}<span><strong>Não, levantamento</strong><small>O cliente recolhe</small></span></label></div></fieldset>${d.delivery_required ? field('delivery_address','Morada de entrega',d.delivery_address,'required maxlength="500" autocomplete="street-address"') + (customer?.address ? button('order-use-address','Usar morada do cliente','MapPin','text-btn') : '') : '<p class="field-help">Confirme com o cliente o local de levantamento.</p>'}${completion}`;
  return `<div class="wizard-section-heading"><span class="wizard-step-icon teal">${icon('CalendarDays',24)}</span><div><h3>Entrega e responsável</h3></div></div>${delivery}${commitment}<div class="form-grid">${w.quote ? '' : select('status_id','Estado da encomenda',choices(tenant.statuses.filter(s=>!isCancellationStatus(s) || s.id===d.status_id && d.id)),d.status_id,'data-change="order-delivery"')}${select('priority_id','Prioridade',choices(tenant.priorities),d.priority_id,'data-change="order-delivery"')}${field('due_date',d.delivery_required ? 'Data prevista de entrega' : 'Data prevista de levantamento',d.due_date,'type="date" data-change="order-delivery"')}${w.assistance.can_assign ? select('assignee_id','Colaborador responsável',[['',tenant.operational_rules?.auto_assign ? wizardOwner({...app,orderWizard:{...w,draft:{...d,assignee_id:''}}}) : 'Selecionar colaborador'],...(members.length ? members : app.members.filter(m=>m.can_receive_orders!==false||m.user_id===d.assignee_id).map(m => [m.user_id,m.name]))],d.assignee_id,(tenant.operational_rules?.auto_assign?'':'required ')+'data-change="order-delivery"') : `<p class="field-help">Colaborador responsável: <strong>${html(wizardOwner(app))}</strong></p>`}</div><div class="wizard-date-shortcuts" aria-label="Sugestões de data">${button('order-date','Hoje','CalendarDays','secondary',0)}${button('order-date','Amanhã','','secondary',1)}${button('order-date','Daqui a 7 dias','','secondary',7)}</div><div id="wizard-delivery-advice">${deliveryAdvice(app)}</div>${!w.quote?deliveryWindowFields(d):''}${w.quote?`<fieldset class="wizard-inline-customer"><legend>Validade da proposta</legend>${field('valid_until','Válida até (opcional)',d.valid_until,'type="date"')}<p class="field-help">É até quando o cliente pode aceitar o orçamento, não a data prevista de entrega ou levantamento.</p></fieldset>`:''}${custom ? `<section class="wizard-custom"><h3>Informações adicionais</h3><div class="form-grid">${custom}</div></section>` : ''}`;
}
export function wizardView(app) {
  const w = app.orderWizard, steps = [requestStep,itemsStep,deliveryStep,review], labels = [...STEP_LABELS];
  if (!app.session.tenant.fields.items) labels[1] = 'Valor e notas';
  const compact = ['Pedido',app.session.tenant.fields.items?'Artigos':'Valor','Entrega','Revisão'];
  const final = w.draft.id ? 'Guardar alterações' : w.quote ? 'Criar orçamento' : 'Criar encomenda';
  const another = canCreateAnother(w,app.can?.('order:create'));
  return `<nav class="wizard-progress" aria-label="Passos da encomenda">
    ${labels.map((title,index) => `<button type="button" class="wizard-progress-step ${STEP_TONES[index]} ${index === w.step ? 'current' : index < w.step ? 'complete' : ''}" data-act="order-step" aria-label="Passo ${index+1} de ${labels.length}, ${title}" data-value="${index}" data-testid="wizard-step-${index}" ${index > w.step ? 'disabled' : ''} ${index === w.step ? 'aria-current="step"' : ''}>
      <span aria-hidden="true">${index < w.step ? icon('Check',18) : index+1}</span><strong>${title}</strong><b>${compact[index]}</b>
    </button>`).join('')}
  </nav>
  <form id="order-save" data-guard data-testid="order-save">
    <div class="wizard-layout${w.step===3 ? ' wizard-layout-review' : ''}">
      <div class="wizard-content">
        <div class="wizard-context"><p class="wizard-step-caption" data-testid="wizard-step-caption">Passo ${w.step+1} de 4</p>
        ${button('draft-backup','Guardar rascunho','FileText','text-btn')}</div>
        ${steps[w.step](app)}${errorBox('order-save')}
      </div>
      ${w.step!==3 ? `<aside class="wizard-summary-panel">
        <button type="button" class="summary-switch" data-act="toggle-overview" aria-controls="wizard-summary" aria-expanded="false">Ver resumo ${icon('ChevronDown',17)}</button>
        <div class="wizard-summary" id="wizard-summary" data-testid="wizard-summary">${summary(app)}</div>
      </aside>` : ''}
    </div>
    <footer class="wizard-footer">
      ${w.step ? button('order-back','Voltar','ArrowLeft','secondary') : button('close','Cancelar','','secondary','wizard')}
      <span class="saving-message" role="status" data-testid="wizard-saving">A guardar…</span>
      ${another ? `<div class="wizard-submit-actions">
        ${submit(final,'Check','order-save-submit')}
        <button type="submit" class="btn secondary" data-after-save="another" data-testid="order-save-another">${icon('Plus',18)}Guardar e criar outra</button>
      </div>` : submit(w.step===3 ? final : 'Continuar',w.step===3?'Check':'ChevronRight','order-save-submit')}
    </footer>
  </form>`;
}
