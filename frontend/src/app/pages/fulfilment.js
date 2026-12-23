import {button, html, icon} from '../ui.js';
import {quantity, orderClient} from '../model.js';

// Só comparar quantidades do mesmo artigo. Um rolo não equivale a uma caixa.
export function fulfilment(order) {
  if (order.delivery_completed || order.is_closed) return '';
  const lines = (order.items || []).filter(item=>item.qty>0);
  if (!lines.some(line=>line.received_qty>0 || line.delivered_qty>0)) return '';
  const started = lines.some(item=>item.delivered_qty>0);
  const missing = lines.filter(item=>(item.delivered_qty || 0)<item.qty);
  if (!missing.length) return '';
  const ready = lines.every(item=>item.received_qty>=item.qty);
  const stage = started ? (order.delivery_required===false?'Levantamento parcial':'Entrega parcial')
    : ready ? 'Receção completa' : 'Receção parcial';
  const action = order.delivery_required===false ? 'levantar' : 'entregar';
  const label = (missing.length===1 ? '1 artigo' : missing.length+' artigos')+' por '+action;
  return `<button type="button" class="fulfilment ${ready&&!started?'green':'amber'}" data-act="order-inspect"
    data-value="${html(order.id)}" data-testid="order-inspect-${html(order.id)}" aria-haspopup="dialog">
    ${icon('Package',16)}<strong>${stage}</strong><span>${label}</span>${icon('ChevronRight',15)}
  </button>`;
}

function itemRow(line, pickup) {
  const count=Number(line.qty), received=Number(line.received_qty || 0), done=Number(line.delivered_qty || 0);
  const meter=(title,value)=>`<div><dt>${title}</dt><dd>${quantity(value)} / ${quantity(count)}</dd>
    <progress aria-label="${title}" aria-valuetext="${quantity(value)} / ${quantity(count)}" value="${value}" max="${count}"></progress></div>`;
  return `<li><strong>${html(line.name)}</strong>
    <dl>${meter('Recebido',received)}${meter(pickup?'Levantado':'Entregue',done)}</dl>
    <small>${done>=count ? 'Concluído' : 'Falta '+(pickup?'levantar ':'entregar ')+quantity(count-done)}
    ${received<count ? ' · Por receber '+quantity(count-received) : ''}
    ${done<received && received<count ? ' · Disponível para '+(pickup?'levantar ':'entregar ')+quantity(received-done) : ''}</small>
  </li>`;
}

export function previewItems(order) {
  const rows=order.items.filter(item=>item.qty>0).map(item=>itemRow(item,order.delivery_required===false));
  return `<p class="state-caption"><b>${html(order.number)}</b> · ${html(orderClient(order))}</p>
    <ul class="quantity-preview">${rows.join('')}</ul>
    <div class="actions">${button('order-inspect-open','Abrir encomenda','ArrowUpRight','primary',order.id)}</div>`;
}
