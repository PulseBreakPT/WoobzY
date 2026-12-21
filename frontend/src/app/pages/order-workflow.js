import {api} from '../api.js';
import {badge, button, html, icon, submit} from '../ui.js';
import {fold, money} from '../model.js';
import {errorBox} from './shared.js';

export function transitionHint(order, status) {
  if (status.id === order.status_id) return {text:'Estado atual', disabled:true};
  const delivery = status.closed && (status.requires_delivery || ['entregue','levantado','levantada'].includes(fold(status.name).trim()));
  if (delivery && order.blocked) return {text:'Resolva primeiro o bloqueio',disabled:true};
  if (delivery && !order.delivery_completed) return {text:'Falta confirmar a entrega ou o levantamento',disabled:true};
  if (status.closed && !order.is_closed) return {text:'Fecha a encomenda'};
  if (!status.closed && order.is_closed) return {text:'Reabre a encomenda'};
  return {text:status.closed ? 'Mantém a encomenda fechada' : ''};
}

function canChange(app, order) {
  return order.can_edit && app.can('order:update') && app.session.tenant.statuses.length > 1;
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
  const options = app.session.tenant.statuses.map(status=>{
    const {text,disabled} = transitionHint(order,status);
    const current = status.id === order.status_id;
    return `<label class="state-option${current?' is-current':''}">
      <span class="state-indicator ${html(status.tone || 'neutral')}"></span>
      <span>${html(status.name)}${text?`<small>${html(text)}</small>`:''}</span>
      ${disabled ? icon(current?'Check':'Lock',18) : `<input type="radio" name="status_id" value="${html(status.id)}" required data-change="status-select">`}
    </label>`;
  }).join('');
  app.pop('Alterar estado', `<form id="status-save" data-record="${html(order.id)}" data-version="${html(order.updated_at)}">
    <p class="state-caption"><b>${html(order.number)}</b> · ${html(order.title)}</p>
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

export function orderSections(app, sequence = null) {
  const {order, events, documents} = app.orderDetail;
  let links = [];
  if (order.items?.length) {
    const complete = order.items.every(item=>item.qty>0 && item.delivered_qty>=item.qty);
    const started = order.items.some(item=>item.delivered_qty>0);
    const label = complete ? 'Tudo entregue' : started ? 'Entrega parcial' : order.items.length===1 ? '1 artigo' : order.items.length+' artigos';
    links.push(['items','Artigos','Package',label]);
  }
  if (order.payment) {
    const remaining = order.payment.outstanding_cents;
    const caption = remaining > 0 ? money(remaining/100)+' em falta' : remaining < 0 ? 'Crédito' : 'Sem saldo em falta';
    links.push(['payments','Pagamentos','FileText',caption]);
  }
  if (!app.demo) links.push(['attachments','Documentos','Paperclip',documents.length===1?'1 ficheiro':documents.length+' ficheiros']);
  links.push(['history','Histórico','History',events.length===1?'1 registo':events.length+' registos']);
  if (sequence) {
    const all = new Map(links.map(link=>[link[0],link]));
    all.set('context',['context','Acompanhamento','ListChecks','Risco e contexto']);
    all.set('data',['data','Dados','Tag','Referências e morada']);
    links = sequence.map(key=>all.get(key)).filter(Boolean);
  }
  if (links.length < 2) return '';
  return `<nav class="order-jumps" aria-label="Ir para a secção">${links.map(([id,text,symbol,caption])=>
    `<button type="button" data-act="section-jump" data-value="${id}" data-testid="section-jump-${id}">
      ${icon(symbol,19)}<span><strong>${text}</strong><small>${html(caption)}</small></span>${icon('ChevronDown',15)}
    </button>`).join('')}</nav>`;
}
