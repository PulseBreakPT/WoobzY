import {api} from '../api.js';
import {badge, button, html, icon, submit} from '../ui.js';
import {fold, orderClient} from '../model.js';
import {isCancellationStatus} from './order-cancellation.js';
import {errorBox} from './shared.js';

export function transitionHint(order, status) {
  if (status.id === order.status_id) return {text:'Estado atual', disabled:true};
  const delivery = status.closed && (status.requires_delivery || ['entregue','levantado','levantada'].includes(fold(status.name).trim()));
  if (delivery && order.blocked) return {text:'Resolva primeiro o bloqueio',disabled:true};
  if (delivery && !order.delivery_completed) return {text:'Falta confirmar a entrega ou o levantamento',disabled:true};
  if (delivery && !order.is_closed && Number(order.payment?.outstanding_cents)>0)
    return {text:'Regularize o saldo antes de concluir',disabled:true};
  if (status.closed && !order.is_closed) return {text:'Fecha a encomenda'};
  if (!status.closed && order.is_closed) return {text:'Reabre a encomenda'};
  return {text:status.closed ? 'Mantém a encomenda fechada' : ''};
}

function canChange(app, order) {
  return order.can_edit && !order.cancellation && app.can('order:update') && app.session.tenant.statuses.some(status=>status.id!==order.status_id && !isCancellationStatus(status));
}

export function statusControl(app, order, status) {
  const title = status?.name || 'Sem estado';
  if (!canChange(app,order)) return badge(title,status?.tone);
  return `<button type="button" class="state-control" data-act="status-choose" data-testid="status-choose" aria-label="Alterar estado. Estado atual, ${html(title)}" aria-haspopup="dialog">
    <span class="badge ${html(status?.tone || 'neutral')}"><i></i>${html(title)}${icon('ChevronDown',16)}</span>
  </button>`;
}

export function statusChooser(app) {
  const {order} = app.orderDetail;
  if (!canChange(app,order)) return;
  const options = app.session.tenant.statuses.filter(status=>status.id===order.status_id || !isCancellationStatus(status)).map(status=>{
    const {text,disabled} = transitionHint(order,status);
    const current = status.id === order.status_id;
    return `<label class="state-option${current?' is-current':''}">
      <span class="state-indicator ${html(status.tone || 'neutral')}"></span>
      <span>${html(status.name)}${text?`<small>${html(text)}</small>`:''}</span>
      ${disabled ? icon(current?'Check':'Lock',18) : `<input type="radio" name="status_id" value="${html(status.id)}" required data-change="status-select">`}
    </label>`;
  }).join('');
  app.pop('Alterar estado', `<form id="status-save" data-record="${html(order.id)}" data-version="${html(order.updated_at)}">
    <p class="state-caption"><b>${html(order.number)}</b> · ${html(orderClient(order))}</p>
    <fieldset class="state-options"><legend class="sr-only">Novo estado</legend>${options}</fieldset>
    ${errorBox('status-save')}
    <div class="actions">${button('close','Cancelar')}${submit('Guardar estado','Check','status-save-submit')}</div>
  </form>`,'state-dialog');
  document.querySelector('#status-save [type=submit]').disabled=true;
}

export async function saveStatus(app, form, data) {
  const {order} = app.orderDetail;
  const target = app.status(data.status_id);
  if (!target || !canChange(app,order) || transitionHint(order,target).disabled ||
      order.id !== form.dataset.record || !form.dataset.version) return;
  await api('/orders/'+encodeURIComponent(order.id)+'/status', {method:'POST',
    body:{status_id:target.id,expected_updated_at:form.dataset.version}});
  if (form.isConnected) app.dismiss();
  if (app.ui.page==='encomendas' && app.ui.params[0]===order.id) {
    await app.reload();
    app.toast('Estado atualizado para «'+target.name+'».');
  }
}

export function documentShortcut(app, sequence) {
  if (app.demo || !sequence.includes('attachments')) return '';
  return `<nav class="order-jumps order-jumps-documents" aria-label="Atalho para documentos">
    <button type="button" data-act="section-jump" data-value="attachments" data-testid="section-jump-attachments">
      ${icon('Paperclip',19)}<span><strong>Documentos</strong></span>${icon('ChevronDown',15)}
    </button></nav>`;
}
