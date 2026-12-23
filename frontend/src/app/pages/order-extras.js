// O que acompanha uma encomenda depois de feita: pedido de pagamento, fatura, avaliação, reclamação e garantia.
import {api, query} from '../api.js';
import {badge, button, field, html, select} from '../ui.js';
import {contactLinks, mobileNumber} from '../contact.js';
import {form, textField} from './shared.js';
import {cents, day, euro, moneyField, note} from './kit.js';
import {caseRow, openCase, stars} from './after-sales.js';
import {requestRow} from './accounts.js';

// Botões para o menu da encomenda, por assunto.
export function extraTools(app) {
  const {order:o} = app.orderDetail, manage = o.can_edit && !o.cancellation, done = o.delivery_completed || o.is_closed;
  return {
    money:[manage && app.can('payment:manage') && o.payment?.outstanding_cents > 0 ? button('pay-request','Pedir por MB Way ou Multibanco','Smartphone') : '',
      app.can('payment:manage') && done && !o.cancellation ? button('invoice-number',o.invoice ? 'Corrigir n.º da fatura' : 'Guardar n.º da fatura','Receipt','secondary',o.number,o.id) : ''],
    after:[manage && done && !o.review ? button('review-new','Registar avaliação','Star','secondary',o.number,o.id) : '',
      app.can('order:note') && !o.cancellation ? button('order-cases','Reclamações e garantia','LifeBuoy') : '']
  };
}
export function extraFacts(order) {
  return `${order.review ? `<div><dt>Avaliação do cliente</dt><dd>${stars(order.review.score)}${order.review.comment ? `<small>${html(order.review.comment)}</small>` : ''}</dd></div>` : ''}${order.invoice ? `<div><dt>Fatura</dt><dd>${html(order.invoice.number)} · ${day(order.invoice.date)}</dd></div>` : ''}`;
}
export default {
  actions: {
    async 'pay-request'(app) {
      const {order,customer} = app.orderDetail, d = await api('/payment-requests' + query({order_id:order.id})), auto = d.automatic;
      app.payRequest = {order,auto};
      const method = 'mbway';
      app.pop('Pedir pagamento',(d.items.length ? `<div class="record-list">${d.items.map(r => requestRow(r,{order:false})).join('')}</div>` : '') + form('pay-request-save',`${auto.mbway || auto.multibanco ? '' : note('blue','Sem ligação automática','Envie o pedido pela aplicação do seu banco ou escreva a referência que ele lhe deu. Marque como pago quando entrar.')}
        <div class="form-grid">${select('method','Meio',[['mbway','MB Way'],['multibanco','Referência Multibanco']],method,'data-change="pay-method"')}${moneyField('amount','Valor (€)',order.payment.outstanding_cents,'required')}</div>
        <div data-pay="mbway">${field('phone','Telemóvel do cliente',[order.customer_contact?.phone,customer?.phone].find(p => /^3519/.test(mobileNumber(p))) || '','type="tel" placeholder="9 algarismos" maxlength="20" autocomplete="off"')}</div>
        <div data-pay="multibanco" class="form-grid" hidden>${auto.multibanco ? '' : field('entity','Entidade','','inputmode="numeric" maxlength="5" placeholder="5 algarismos"') + field('reference','Referência','','inputmode="numeric" maxlength="11" placeholder="9 algarismos"')}${field('days','Válida durante (dias)',5,'type="number" min="1" max="60"')}</div>`,'Criar pedido'),'wide-dialog');
    },
    async 'order-cases'(app) {
      const {order} = app.orderDetail, id = encodeURIComponent(order.id), [open,closed,cover] = await Promise.all([api('/cases' + query({state:'open',order_id:order.id})),api('/cases' + query({state:'closed',order_id:order.id})),api(`/orders/${id}/warranty`)]);
      app.orderCases = [...open.items,...closed.items];
      app.pop('Reclamações e garantia',(app.orderCases.length ? `<div class="record-list">${app.orderCases.map(c => caseRow(c,{link:false})).join('')}</div>` : '') +
        `<h3>Garantia dos artigos</h3><div class="record-list">${cover.items.map(i => `<div class="record-row"><span class="record-main"><strong>${html(i.name)}</strong><small>${i.months ? `${i.months} meses` : 'Sem garantia definida'}</small></span>${i.until ? badge(i.valid ? `Até ${day(i.until)}` : `Terminou ${day(i.until)}`,i.valid ? 'green' : 'neutral') : badge('Conta desde a entrega','neutral')}</div>`).join('')}</div>
        <div class="actions">${button('case-new','Abrir caso','Plus','primary')}</div>`,'wide-dialog');
    }
  },
  changes: {'pay-method'(app,el) { el.closest('form').querySelectorAll('[data-pay]').forEach(box => { box.hidden = box.dataset.pay !== el.value; }); }},
  forms: {
    async 'pay-request-save'(app,el,data) {
      const {order} = app.payRequest, digits = text => String(text || '').replace(/\D/g,'');
      const r = await api(`/orders/${encodeURIComponent(order.id)}/payment-requests`,{method:'POST',body:{method:data.method,amount_cents:cents(data.amount) || 0,phone:data.method === 'mbway' ? data.phone : '',entity:data.method === 'multibanco' ? digits(data.entity) : '',reference:data.method === 'multibanco' ? digits(data.reference) : '',days:Number(data.days) || 5}});
      await app.reload();
      const {customer} = app.orderDetail, contact = order.customer_contact || customer || {};
      app.pop('Pedido criado',`<div class="record-list">${requestRow(r,{order:false})}</div><p class="message-text preserve-lines">${html(r.text)}</p>${contactLinks({phone:contact.phone,email:contact.email,subject:`Pagamento ${order.number}`,text:r.text},'pay')}`);
    }
  }
};
