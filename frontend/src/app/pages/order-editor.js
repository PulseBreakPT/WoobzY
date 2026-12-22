import {deliveryWindowError} from './order-delivery-window.js';
import {catalogContactCopy} from './order-customer-contact.js';
import {openEanPhoto,scanEanPhoto,useScannedEan} from './order-ean-reader.js';
import {api, ApiError, query} from '../api.js';
import {loading} from '../ui.js';
import {shift} from '../model.js';
import {canCreateAnother, capture, completionFromDraft, completionRequired, initialDraft, titleSuggestion, totals, lineSubtotal, lineRoundingNote} from './order-wizard-model.js';
import {customerCard, deliveryAdvice, suggestTitle, wizardView} from './order-wizard-views.js';
import {summary} from './order-wizard-review.js';

const currentForm = () => document.getElementById('order-save');
export function resumeWizard(app) { draw(app); }
function draw(app, itemIndex = null) {
  const w = app.orderWizard;
  app.pop(w.draft.id ? `Editar ${w.draft.number}` : w.quote ? 'Novo orçamento' : 'Nova encomenda',wizardView(app),'order-editor order-wizard');
  if (w.changed) app.markDirty();
  if (itemIndex !== null) {
    const row = currentForm().querySelector(`[data-item="${itemIndex}"]`);
    if (row) {
      row.tabIndex = -1;
      row.focus({preventScroll:true});
      row.scrollIntoView({block:'start'});
      return;
    }
  }
  const heading = document.querySelector('.wizard-section-heading h3');
  if (heading) { heading.tabIndex = -1; heading.focus({preventScroll:true}); }
}
async function assistance(app) {
  const w = app.orderWizard, d = w.draft;
  try {
    w.assistance = await api('/order-assistance' + query({title:d.title,reference:d.reference,customer_id:d.customer_id,exclude_id:d.id}));
    if (w.quote) w.assistance.duplicates = [];
    w.assistanceUnavailable = false;
  } catch {
    w.assistanceUnavailable = true;
    w.assistance.duplicates = [];
  }
}
function sync(app) {
  if (!currentForm()) return;
  capture(app,currentForm());
  const w = app.orderWizard;
  const panel = document.getElementById('wizard-summary');
  if (panel) panel.innerHTML = summary(app);
  if (w.step === 1) {
    w.draft.items.forEach((item,index) => { const element = document.querySelector(`[data-line-total="${index}"]`); if (element) element.textContent = lineSubtotal(item); });
    const note=document.getElementById('wizard-line-rounding-note');
    const caption=lineRoundingNote(w.draft.items);
    if (note && note.innerHTML!==caption) note.innerHTML=caption;
    document.getElementById('wizard-title-suggestion').innerHTML = suggestTitle(app);
  }
  if (w.step === 2) document.getElementById('wizard-delivery-advice').innerHTML = deliveryAdvice(app);
}
function validateStep(app, form) {
  if (!form.reportValidity()) return false;
  const w = app.orderWizard;
  if (w.step === 0 && !w.draft.title.trim()) throw new ApiError(422,'Indique um título para a encomenda.');
  if (w.step === 0 && w.newCustomerOpen) throw new ApiError(422,'Guarde o novo cliente ou cancele a sua criação antes de continuar.');
  if (w.step === 1 && !totals(w.draft).valid) throw new ApiError(422,'Reveja os valores. O total não pode ser negativo nem ultrapassar 10 mil milhões de euros.');
  if (w.step === 1 && w.draft.items.some(item => !item.name.trim())) throw new ApiError(422,'Indique uma descrição para cada artigo.');
  if (!w.quote && w.step>=2 && deliveryWindowError(w.draft)) throw new ApiError(422,deliveryWindowError(w.draft));
  if (!w.quote && w.step >= 2 && completionRequired(app.status(w.draft.status_id)) && !completionFromDraft(w.draft)) throw new ApiError(422,'Escolha um estado que não confirme a entrega. Registe primeiro as quantidades na ficha da encomenda.');
  return true;
}
export async function openOrderEditor(app, old = {}, quote = false, step = 0) {
  app.pop(old.id ? 'Editar encomenda' : 'Nova encomenda',loading(),'order-editor');
  try {
    const [customers,suppliers,products] = await Promise.all([app.lookup('customers'),app.lookup('suppliers'),app.lookup('products')]);
    app.orderWizard = {quote,requestId:crypto.randomUUID(),draft:initialDraft(app,old),step,customers,suppliers,products,changed:false,newCustomerOpen:false,saving:false,duplicateConfirmed:false,
      assistance:{can_assign:app.can('order:assign') || app.session.tenant.member_access === 'edit_all',members:[],duplicates:[]}};
    await assistance(app); draw(app);
  } catch(error) { app.dismiss(); throw error; }
}
export const editorActions = {
  'order-ean-photo': openEanPhoto,
  'order-ean-use': useScannedEan,
  'toggle-overview'(app,el) {
    const expanded = el.getAttribute('aria-expanded') === 'true';
    el.setAttribute('aria-expanded', String(!expanded));
    el.firstChild.textContent = expanded ? 'Ver resumo ' : 'Ocultar resumo ';
  },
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
  'order-back'(app) { const w = app.orderWizard; if (w.saving) return; capture(app,currentForm()); w.step = Math.max(0,w.step-1); draw(app); },
  'order-step'(app,el) { const w = app.orderWizard, target = Number(el.dataset.value); if (w.saving || target >= w.step) return; capture(app,currentForm()); w.step=target; draw(app); },
  'order-item-add'(app) { capture(app,currentForm()); const w=app.orderWizard; if (w.draft.items.length>=100) throw new ApiError(422,'Pode adicionar até 100 artigos.'); w.draft.items.push({product_id:null,name:'',sku:'',ean13:'',supplier_id:'',qty:1,unit_price:0}); draw(app,w.draft.items.length-1); },
  'order-item-remove'(app,el) { capture(app,currentForm()); app.orderWizard.draft.items.splice(Number(el.dataset.value),1); draw(app); },
  'order-add-product'(app,el) {
    capture(app,currentForm()); const w=app.orderWizard, product=w.products.find(p=>p.id===el.dataset.value);
    if (!product) return;
    if (w.draft.items.length>=100) throw new ApiError(422,'Pode adicionar até 100 artigos.');
    w.draft.items.push({product_id:product.id,name:product.name,sku:product.sku || '',ean13:product.ean13 || '',supplier_id:product.supplier_id || '',qty:1,unit_price:product.price}); draw(app,w.draft.items.length-1);
  },
  'order-use-title'(app) { capture(app,currentForm()); app.orderWizard.draft.title=titleSuggestion(app.orderWizard.draft); app.orderWizard.duplicateConfirmed=false; draw(app); app.toast('Título atualizado a partir dos artigos.'); },
  'order-date'(app,el) { capture(app,currentForm()); app.orderWizard.draft.due_date=shift(app.clock.date,Number(el.dataset.value)); draw(app); },
  'order-use-owner'(app,el) { capture(app,currentForm()); app.orderWizard.draft.assignee_id=el.dataset.value; draw(app); },
  'order-use-priority'(app,el) { capture(app,currentForm()); app.orderWizard.draft.priority_id=el.dataset.value; draw(app); },
  'order-use-address'(app) { capture(app,currentForm()); const w=app.orderWizard; w.draft.delivery_address=w.customers.find(c=>c.id===w.draft.customer_id)?.address || ''; draw(app); },
  async 'order-code-lookup'(app,el) {
    const form=currentForm(), row=el.closest('[data-item]');
    if (!form || !row || !form.contains(row) || el.disabled) return;
    capture(app,form); const w=app.orderWizard, index=Number(row.dataset.item), original=w.draft.items[index];
    if (!original?.ean13 && !original?.sku) throw new ApiError(422,'Preencha o EAN13 ou o SKU para procurar no catálogo.');
    el.disabled=true;
    let result;
    try { result=await api('/product-lookup'+query({ean13:original.ean13,sku:original.sku})); }
    finally { el.disabled=false; }
    if (app.orderWizard!==w || w.step!==1 || form!==currentForm() || !row.isConnected) return;
    capture(app,form);
    const item=w.draft.items[index];
    if (!item || ['product_id','ean13','sku','name','supplier_id','unit_price'].some(key=>item[key]!==original[key])) {
      row.querySelector('[data-ean-status]').textContent='O artigo mudou durante a pesquisa. Procure novamente para aplicar o resultado.';
      return;
    }
    w.lookupMessages ??= {};
    if (result.matches.length===1) {
      const p=result.matches[0];
      Object.assign(item,{product_id:p.id,name:p.name,sku:p.sku,ean13:p.ean13,supplier_id:p.supplier_id || '',unit_price:p.price});
      if (!w.products.some(product=>product.id===p.id)) w.products.push(p);
      w.lookupMessages[index]='Artigo preenchido a partir do catálogo.';
    } else w.lookupMessages[index]=result.matches.length ? 'Há vários produtos com esse código. Selecione o produto no catálogo.' : 'Código não encontrado. Pode preencher o artigo manualmente.';
    draw(app,index);
  },
  'order-copy-contact'(app) {
    const form=currentForm(), w=app.orderWizard;
    if (!form || w?.step!==0) return;
    capture(app,form);
    const value=form.elements.directory_contact?.value || '';
    const copy=catalogContactCopy(w.customers.find(c=>c.id===w.draft.customer_id),value===''?null:Number(value));
    if (copy) {w.draft.customer_contact=copy;draw(app);app.toast('Contacto copiado para este pedido.');}
  },
  'order-customer-toggle'(app) { capture(app,currentForm()); app.orderWizard.newCustomerOpen=!app.orderWizard.newCustomerOpen; draw(app); },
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
      app.orderWizard.newCustomerOpen=false; draw(app); app.toast('Cliente criado e associado à encomenda.');
    } finally { el.disabled=false; }
  }
};
export const editorInputs = {'order-live': app => sync(app)};
export const editorChanges = {
  'order-scan': scanEanPhoto,
  'order-contact-company'(app) { capture(app,currentForm()); draw(app); currentForm()?.elements.order_contact_company?.closest('label')?.querySelector('button')?.focus(); },
  'order-customer'(app) { sync(app); app.orderWizard.duplicateConfirmed=false; document.getElementById('wizard-client-card').innerHTML=customerCard(app); },
  'order-delivery': app => sync(app),
  'order-delivery-mode'(app) { capture(app,currentForm()); draw(app); },
  'order-code-edited'(app,el) {
    const select=el.closest('[data-item]').querySelector('[name$="_product_id"]');
    select.value=''; select.dispatchEvent(new Event('change',{bubbles:true})); sync(app);
  },
  'order-product'(app,el) {
    const product=app.orderWizard.products.find(p=>p.id===el.value);
    if (product) { const row=el.closest('[data-item]'); for (const [key,value] of Object.entries({name:product.name,unit_price:product.price,sku:product.sku || '',ean13:product.ean13 || '',supplier_id:product.supplier_id || ''})) { const input=row.querySelector(`[name$="_${key}"]`); input.value=value; if (input.tagName==='SELECT') input.dispatchEvent(new Event('change',{bubbles:true})); } }
    sync(app);
  }
};
export async function saveOrder(app, element, _values, submitter) {
  const w=app.orderWizard;
  if (w.saving) return;
  capture(app,element);
  if (!validateStep(app,element)) return;
  if (w.step<3) {
    if (w.step===1 && w.draft.items.length) { try { await api('/order-assistance/validate-items',{method:'POST',body:{items:w.draft.items.map(item=>({...item,qty:Number(item.qty),unit_price:Number(item.unit_price)}))}}); } catch(error) { if(error.status!==0)throw error; app.toast('Sem ligação. A validação final será feita ao guardar online.'); } }
    if (w.step===0 || w.step===2) await assistance(app);
    w.step++; draw(app); return;
  }
  if (w.assistance.duplicates.length && !w.duplicateConfirmed) throw new ApiError(422,w.draft.id ? 'Confirma que as alterações não duplicam outro pedido ou revê o título e a referência.' : 'Confirma que se trata de outra encomenda ou revê o título e a referência.');
  const another=canCreateAnother(w,app.can('order:create')) && submitter?.form===element && submitter.dataset.afterSave==='another';
  w.saving=true;
  const d=w.draft, amount=totals(d);
  const body={request_id:w.requestId,customer_contact:d.customer_contact || null,location_id:d.location_id || null,expected_updated_at:d.updated_at || null,title:d.title.trim(),customer_id:d.customer_id || null,supplier_id:d.items.length ? null : d.supplier_id || null,reference:d.reference || '',
    items:d.items.map(({delivered_qty, ...item})=>({...item,qty:Number(item.qty),unit_price:Number(item.unit_price)})),total:amount.value,
    status_id:d.status_id,priority_id:d.priority_id,assignee_id:d.assignee_id || null,due_date:d.due_date || null,delivery_required:!!d.delivery_required,delivery_completed:completionFromDraft(d),delivery_address:d.delivery_address || '',notes:d.notes || '',custom:d.custom,...(w.quote?{valid_until:d.valid_until || null}:{commercial_commitment:!!d.commercial_commitment,delivery_from:d.delivery_from || null,delivery_to:d.delivery_to || null})};
  try {
    const saved=await api((w.quote?'/quotes':'/orders')+(d.id?'/'+d.id:''),{method:d.id?'PUT':'POST',body});
    const success=w.quote ? 'Orçamento guardado.' : d.id ? 'Encomenda atualizada.' :
      saved.number ? `Encomenda ${saved.number} criada.` : 'Encomenda criada com sucesso.';
    if (!element.isConnected || app.orderWizard!==w) { app.toast(success); return; }
    app.dismiss();
    await app.go((w.quote?'encomendas/orcamentos/':'encomendas/')+saved.id);
    if (another && app.ui.page==='encomendas' && app.ui.params[0]===saved.id && app.orderWizard===w && app.can('order:create')) {
      try {
        await openOrderEditor(app);
        currentForm()?.elements.title?.focus();
      } catch {
        app.toast(success+' Não foi possível abrir o formulário seguinte.');
        return;
      }
    }
    app.toast(success);
  } finally { w.saving=false; }
}