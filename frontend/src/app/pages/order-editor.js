import {deliveryWindowError} from './order-delivery-window.js';
import {catalogContactCopy} from './order-customer-contact.js';
import {openEanPhoto,scanEanPhoto,useScannedEan} from './order-ean-reader.js';
import {focusCell, markIssue, mountTable, removeRow, restorePrice, rowFromAction, rowIssue, toggleMore, wizardRows} from './order-item-table.js';
import {api, ApiError, query} from '../api.js';
import {html, loading} from '../ui.js';
import {shift} from '../model.js';
import {canCreateAnother, capture, completionFromDraft, completionRequired, effectiveTitle, initialDraft, isFilled, titleSuggestion, totals, lineRoundingNote} from './order-wizard-model.js';
import {contactFields, customerField, deliveryFields, moreSummary, notices, totalView, wizardView} from './order-wizard-views.js';

const currentForm = () => document.getElementById('order-save');
function redraw(id, content) {
  const element = document.getElementById(id);
  if (element) element.innerHTML = content;
}
// Zonas vivas: só mudam quando o texto muda, para não interromper leitores de ecrã nem perder o foco.
const shown = new WeakMap();
function refresh(id, content) {
  const element = document.getElementById(id);
  if (!element || shown.get(element) === content) return;
  shown.set(element,content);
  element.innerHTML = content;
}
export function resumeWizard(app) { draw(app); }
function draw(app) {
  const w = app.orderWizard;
  if (app.session.tenant.fields.items) w.rows ??= wizardRows(w.draft.items);
  app.pop(w.draft.id ? `Editar ${w.draft.number}` : w.quote ? 'Novo orçamento' : 'Nova encomenda',wizardView(app),'order-editor');
  if (w.changed) app.markDirty();
  mountTable(app,() => sync(app));
  const more = document.getElementById('order-more');
  more.addEventListener('toggle',() => { w.moreOpen = more.open; });
  // Um campo obrigatório nunca pode falhar escondido.
  currentForm().addEventListener('invalid',event => { const details = event.target.closest('details:not([open])'); if (details) details.open = true; },true);
}
// Cada formulário abre no ponto que a pessoa pediu: pedido, artigos ou prazo.
function focusStart(w, start) {
  if (start === 1 && w.rows) return focusCell(w.rows.find(row => !isFilled(row)) || w.rows[0],'ean13');
  const name = start === 2 ? (w.quote ? 'valid_until' : 'due_date') : w.draft.customer_id ? null : 'customer_id';
  if (!name) return w.rows && focusCell(w.rows.find(row => !isFilled(row)) || w.rows[0],'ean13');
  // Os seletores próprios são montados logo a seguir ao formulário.
  setTimeout(() => currentForm()?.elements[name]?.closest('label')?.querySelector('button')?.focus({preventScroll:true}),30);
}
async function assistance(app) {
  const w = app.orderWizard, d = w.draft;
  try {
    const found = await api('/order-assistance' + query({title:effectiveTitle(d),reference:d.reference,customer_id:d.customer_id,exclude_id:d.id}));
    w.assistance = found;
    // Um título automático repete-se em clientes habituais: só interessa se o outro pedido ainda está aberto.
    if (w.quote) found.duplicates = [];
    else if (!d.title.trim()) found.duplicates = found.duplicates.filter(order => !app.status(order.status_id)?.closed);
  } catch { w.assistance.duplicates = []; }
}
function sync(app) {
  const form = currentForm();
  if (!form) return;
  const w = app.orderWizard, title = w.draft.title, reference = w.draft.reference;
  capture(app,form);
  if (w.draft.items.length) w.manualTotal = false;
  else if (w.legacyTotal) w.manualTotal = true;
  if (title !== w.draft.title || reference !== w.draft.reference) { w.duplicateConfirmed = false; w.assistance.duplicates = []; }
  form.querySelector('.form-error').textContent = '';
  refresh('order-total',totalView(app));
  refresh('order-notices',notices(app));
  refresh('wizard-line-rounding-note',lineRoundingNote(w.draft.items));
  refresh('order-more-summary',html(moreSummary(app)));
  form.elements.title.placeholder = titleSuggestion(w.draft) || 'Preenchido a partir dos artigos';
}
function customerChanged(app) {
  const w = app.orderWizard, d = w.draft, address = w.customers.find(c => c.id === d.customer_id)?.address || '';
  // Só substitui uma morada que também tenha vindo do cliente.
  if (!d.delivery_address || d.delivery_address === w.filledAddress) { d.delivery_address = address; w.filledAddress = address; }
  w.assistance.duplicates = []; w.duplicateConfirmed = false;
  redraw('order-delivery',deliveryFields(app));
  redraw('order-contact',contactFields(app));
}
function validate(app, form) {
  const w = app.orderWizard, d = w.draft;
  if (w.newCustomerOpen) throw new ApiError(422,'Guarde o novo cliente ou cancele a criação.');
  if (w.rows) {
    for (const row of w.rows.filter(isFilled)) {
      const issue = rowIssue(row);
      if (issue) { markIssue(row,issue); throw new ApiError(422,`${row.name.trim() || 'Artigo '+(w.rows.indexOf(row)+1)}: ${issue.text}`); }
    }
    if (!d.items.length && !w.manualTotal) { focusCell(w.rows[0],'ean13'); throw new ApiError(422,'Junte pelo menos um artigo.'); }
  }
  if (!effectiveTitle(d)) { form.elements.title.focus(); throw new ApiError(422,'Indique um título.'); }
  if (!totals(d).valid) throw new ApiError(422,'O total não pode ultrapassar 10 mil milhões de euros. Reveja as quantidades e o PVP.');
  if (!w.quote && deliveryWindowError(d)) { document.getElementById('order-more').open = true; throw new ApiError(422,deliveryWindowError(d)); }
  if (!w.quote && completionRequired(app.status(d.status_id)) && !completionFromDraft(d)) throw new ApiError(422,'Escolha um estado que não confirme a entrega. Registe primeiro as quantidades na ficha da encomenda.');
}
export async function openOrderEditor(app, old = {}, quote = false, start = 0) {
  app.pop(old.id ? 'Editar encomenda' : quote ? 'Novo orçamento' : 'Nova encomenda',loading(),'order-editor');
  try {
    const [customers,suppliers,products] = await Promise.all([app.lookup('customers'),app.lookup('suppliers'),app.lookup('products')]);
    const draft = initialDraft(app,old);
    const legacyTotal = Boolean(old.id && !draft.items.length && Number(draft.total) > 0);
    // Sem artigos, só um pedido antigo pode manter o valor que já tinha.
    if (app.session.tenant.fields.items && !legacyTotal) draft.total = 0;
    const w = app.orderWizard = {quote,requestId:crypto.randomUUID(),draft,customers,suppliers,products:[...products],changed:false,newCustomerOpen:false,saving:false,duplicateConfirmed:false,
      legacyTotal,manualTotal:legacyTotal || Boolean(old.id && !draft.items.length),
      assistance:{can_assign:app.can('order:assign') || app.session.tenant.member_access === 'edit_all',members:[],duplicates:[]}};
    await assistance(app);
    w.assistance.duplicates = [];
    draw(app); focusStart(w,start);
  } catch(error) { app.dismiss(); throw error; }
}
export const editorActions = {
  'order-ean-photo': openEanPhoto,
  'order-ean-use': useScannedEan,
  'order-new': app => openOrderEditor(app),
  'order-edit': app => openOrderEditor(app,app.orderDetail.order),
  'order-edit-items'(app) {
    const order=app.orderDetail?.order;
    if (order?.can_edit && !order.is_closed && !order.cancellation && !order.delivery_completed && app.can('order:update') && app.session.tenant.fields?.items)
      return openOrderEditor(app,order,false,1);
  },
  'order-schedule'(app) {
    const {order} = app.orderDetail;
    if (order.can_edit && !order.is_closed) return openOrderEditor(app,order,false,2);
  },
  'order-item-remove'(app,el) { removeRow(app,rowFromAction(app,el)); sync(app); },
  'order-item-more'(app,el) { toggleMore(app,rowFromAction(app,el),el); },
  'order-item-price'(app,el) { restorePrice(app,rowFromAction(app,el),() => sync(app)); },
  'order-date'(app,el) {
    const input=currentForm()?.elements.due_date;
    if (!input) return;
    input.value=shift(app.clock.date,Number(el.dataset.value));
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },
  'order-use-priority'(app,el) {
    const input=currentForm()?.elements.priority_id;
    if (!input) return;
    input.value=el.dataset.value;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  },
  'order-copy-contact'(app) {
    const form=currentForm(), w=app.orderWizard;
    if (!form) return;
    capture(app,form);
    const value=form.elements.directory_contact?.value || '';
    const copy=catalogContactCopy(w.customers.find(c=>c.id===w.draft.customer_id),value===''?null:Number(value));
    if (copy) { w.draft.customer_contact=copy; redraw('order-contact',contactFields(app)); sync(app); app.toast('Contacto copiado para este pedido.'); }
  },
  'order-customer-toggle'(app) {
    const w=app.orderWizard;
    capture(app,currentForm()); w.newCustomerOpen=!w.newCustomerOpen;
    redraw('order-customer',customerField(app));
    currentForm().elements.new_customer_name?.focus();
  },
  async 'order-customer-create'(app,el) {
    const form=currentForm(), name=form.elements.new_customer_name, email=form.elements.new_customer_email, phone=form.elements.new_customer_phone;
    if (!name.value.trim()) { name.focus(); throw new ApiError(422,'Indique o nome do cliente.'); }
    if (!name.reportValidity() || !email.reportValidity() || !phone.reportValidity()) return;
    if (el.disabled) return;
    el.disabled=true;
    try {
      capture(app,form);
      const customer=await api('/customers',{method:'POST',body:{name:name.value.trim(),email:email.value.trim(),phone:phone.value.trim()}});
      app.invalidate('customers'); app.orderWizard.customers=[...app.orderWizard.customers,customer]; app.orderWizard.draft.customer_id=customer.id;
      app.orderWizard.newCustomerOpen=false; customerChanged(app); redraw('order-customer',customerField(app)); sync(app); app.toast('Cliente criado e associado à encomenda.');
    } finally { el.disabled=false; }
  }
};
export const editorInputs = {'order-live': app => sync(app)};
export const editorChanges = {
  'order-scan': scanEanPhoto,
  'order-live': app => sync(app),
  'order-contact-company'(app) {
    capture(app,currentForm()); redraw('order-contact',contactFields(app));
    currentForm()?.elements.order_contact_company?.closest('label')?.querySelector('button')?.focus();
  },
  'order-customer'(app) { capture(app,currentForm()); customerChanged(app); sync(app); },
  'order-delivery-mode'(app) {
    const form=currentForm(); capture(app,form);
    const w=app.orderWizard, address=w.customers.find(c=>c.id===w.draft.customer_id)?.address || '';
    if (w.draft.delivery_required && !w.draft.delivery_address) { w.draft.delivery_address=address; w.filledAddress=address; }
    redraw('order-delivery',deliveryFields(app));
    const input=form.elements.delivery_address;
    if (input && !input.value) input.focus(); else form.querySelector('[name=delivery_mode]:checked')?.focus();
  }
};
export async function saveOrder(app, element, _values, submitter) {
  const w=app.orderWizard;
  if (w.saving) return;
  capture(app,element);
  validate(app,element);
  if (submitter?.hasAttribute('data-confirm-duplicate')) w.duplicateConfirmed=true;
  else w.another=canCreateAnother(w,app.can('order:create')) && submitter?.form===element && submitter.dataset.afterSave==='another';
  const another=w.another;
  w.saving=true;
  try {
    if (!w.duplicateConfirmed) {
      await assistance(app);
      if (!element.isConnected || app.orderWizard!==w) return;
      if (w.assistance.duplicates.length) {
        refresh('order-notices',notices(app));
        const confirm=element.querySelector('[data-confirm-duplicate]');
        confirm.scrollIntoView({block:'center'}); confirm.focus({preventScroll:true});
        return;
      }
    }
    const d=w.draft, amount=totals(d);
    const body={request_id:w.requestId,customer_contact:d.customer_contact || null,location_id:d.location_id || null,expected_updated_at:d.updated_at || null,title:effectiveTitle(d),customer_id:d.customer_id || null,supplier_id:d.items.length ? null : d.supplier_id || null,reference:d.reference || '',
      items:d.items.map(({delivered_qty, received_qty, ...item})=>({...item,qty:Number(item.qty),unit_price:Number(item.unit_price)})),total:amount.value,
      status_id:d.status_id,priority_id:d.priority_id,assignee_id:d.assignee_id || null,due_date:d.due_date || null,delivery_required:!!d.delivery_required,delivery_completed:completionFromDraft(d),delivery_address:d.delivery_address || '',notes:d.notes || '',custom:d.custom,...(w.quote?{valid_until:d.valid_until || null}:{commercial_commitment:!!d.commercial_commitment,delivery_from:d.delivery_from || null,delivery_to:d.delivery_to || null})};
    const saved=await api((w.quote?'/quotes':'/orders')+(d.id?'/'+d.id:''),{method:d.id?'PUT':'POST',body});
    const success=w.quote ? 'Orçamento guardado.' : d.id ? 'Encomenda atualizada.' :
      saved.number ? `Encomenda ${saved.number} criada.` : 'Encomenda criada com sucesso.';
    if (!element.isConnected || app.orderWizard!==w) { app.toast(success); return; }
    app.dismiss();
    await app.go((w.quote?'encomendas/orcamentos/':'encomendas/')+saved.id);
    if (another && app.ui.page==='encomendas' && app.ui.params[0]===saved.id && app.orderWizard===w && app.can('order:create')) {
      try {
        await openOrderEditor(app);
      } catch {
        app.toast(success+' Não foi possível abrir o formulário seguinte.');
        return;
      }
    }
    app.toast(success);
  } finally { w.saving=false; }
}