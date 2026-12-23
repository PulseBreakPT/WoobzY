import {button,html} from '../ui.js';
import {localDate,money,orderGoods,validDate} from '../model.js';

const simple = value=>String(value ?? '').replace(/\s+/gu,' ').trim();
const get = (app,id)=>app.ui.params[0]===id && app.orderDetail?.order?.id===id && app.can('order:read') ? app.orderDetail.order : null;

export function internalSummary(order,{status='',includeFinance=false}={}) {
  const items=order.items || [];
  const visible=item=>Number(item.qty)>Number(item.delivered_qty || 0);
  return [
    [simple(order.number),simple(orderGoods(order))].filter(Boolean).join(' · '),
    'Estado: '+(simple(status) || 'Não indicado'),
    'Responsável: '+(simple(order.assignee_name) || 'Por atribuir'),
    validDate(order.due_date) ? 'Prazo previsto: '+localDate(order.due_date) : '',
    items.length ? 'Linhas com unidades por entregar ou levantar: '+items.filter(visible).length+' de '+items.length : '',
    !order.is_closed && simple(order.decision?.focus?.title) ? 'Próxima ação: '+simple(order.decision.focus.title) : '',
    includeFinance && Number.isFinite(order.payment?.outstanding_cents) ? 'Saldo por receber: '+money(order.payment.outstanding_cents/100) : ''
  ].filter(Boolean).join('\n');
}

export const orderSummaryActions={
  'order-summary-open'(app,el) {
    const order=get(app,el.dataset.value);
    if (!order) return;
    const text=internalSummary(order,{status:app.status(order.status_id)?.name,includeFinance:app.can('payment:manage')});
    app.pop('Resumo interno',`<div data-testid="order-summary-dialog">
      <p>Resumo da ficha atual, para uso interno. O Cais não o envia a ninguém.</p>
      <label>Resumo da encomenda<textarea readonly rows="8" data-order-summary>${html(text)}</textarea></label>
      <div class="actions">${button('order-summary-copy','Copiar resumo','Copy','secondary',order.id)}</div></div>`,'state-dialog');
  },
  async 'order-summary-copy'(app,el) {
    if (!get(app,el.dataset.value)) return;
    const summary=el.closest('[data-testid="order-summary-dialog"]')?.querySelector('[data-order-summary]');
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary.value);
      app.toast('Resumo copiado.');
    } catch {
      summary.focus(); summary.select();
      app.toast('Texto selecionado. Use a opção Copiar do dispositivo.');
    }
  }
};
