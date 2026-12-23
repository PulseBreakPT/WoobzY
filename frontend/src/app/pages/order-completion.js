import {orderClient} from '../model.js';
import {api} from '../api.js';
import {button,html,select,submit} from '../ui.js';
import {errorBox} from './shared.js';

export function canCompleteOrder(app,order) {
  return !!(order?.can_edit && !order.is_closed && !order.cancellation && app.can('order:update') &&
    app.orderDetail?.closure_statuses?.length);
}

export function completionForm(order, states) {
  const options=states.length===1 ? `<input type="hidden" name="status_id" value="${html(states[0].id)}">
    <p>Estado final: <strong>${html(states[0].name)}</strong></p>` :
    select('status_id','Estado final',[['','Escolher estado final'],...states.map(s=>[s.id,s.name])],'','required');
  return `<form id="order-complete-save" data-record="${html(order.id)}" data-version="${html(order.updated_at)}" data-testid="order-complete-form">
    <p class="state-caption"><b>${html(order.number)}</b> · ${html(orderClient(order))}</p>
    <p>A entrega ou o levantamento já está confirmado e não há saldo por receber. A ficha sai da lista de encomendas em aberto, mas mantém o histórico.</p>
    ${options}${errorBox('order-complete-save')}
    <div class="actions">${button('close','Voltar','ArrowLeft','secondary')}${submit('Confirmar conclusão','Check','order-complete-submit')}</div>
  </form>`;
}

export const orderCompletionActions={
  'order-complete-open'(app,el) {
    const order=app.orderDetail?.order;
    if (!order || el.dataset.value!==order.id || app.ui.params[0]!==order.id || !canCompleteOrder(app,order)) return;
    app.pop('Concluir encomenda',completionForm(order,app.orderDetail.closure_statuses),'state-dialog');
  }
};

export const orderCompletionForms={
  async 'order-complete-save'(app,form,data) {
    const order=app.orderDetail?.order, id=form.dataset.record;
    if (!order || id!==order.id || app.ui.params[0]!==id || !canCompleteOrder(app,order)) return;
    if (!app.orderDetail.closure_statuses.some(s=>s.id===data.status_id)) throw new Error('Escolha um estado final válido.');
    await api('/orders/'+encodeURIComponent(id)+'/complete',{method:'POST',
      body:{status_id:data.status_id,expected_updated_at:form.dataset.version}});
    if (form.isConnected) app.dismiss();
    if (app.ui.page==='encomendas' && app.ui.params[0]===id) {await app.reload(); app.toast('Encomenda concluída. A ficha continua no histórico.');}
  }
};
