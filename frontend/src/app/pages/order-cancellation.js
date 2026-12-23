import {api} from '../api.js';
import {fold, money, orderClient} from '../model.js';
import {button,html,select,submit} from '../ui.js';
import {DESTINATIONS,METHODS} from './order-flow.js';
import {errorBox} from './shared.js';

export function isCancellationStatus(status) {
  return !!status?.closed && ['cancelada','cancelado'].includes(fold(status.name));
}

export function canCancelOrder(app,order) {
  return !!(order?.can_edit && !order.is_closed && !order.cancellation && app.can('order:cancel'));
}

export function cancellationForm(app,order) {
  const delivered=order.delivery_completed || order.items?.some(line=>!line.shipping && line.delivered_qty>0);
  const warning=!app.session.tenant.statuses.some(isCancellationStatus) ?
    'Sem estado final de cancelamento. Configure um estado fechado chamado «Cancelada» ou «Cancelado».' :
    delivered ? 'Já houve artigos entregues. Use «Cancelar artigos» para o que falta, ou registe uma devolução.' : '';
  const canSubmit=!warning, paid=order.payment?.paid_cents>0;
  const arrived=order.items?.some(line=>!line.service && line.received_qty>0);
  return `<form id="order-cancel-save" data-record="${html(order.id)}" data-version="${html(order.updated_at)}" data-testid="order-cancel-form">
    <p class="state-caption"><b>${html(order.number)}</b> · ${html(orderClient(order))}</p>
    <p>A encomenda passa para o arquivo. O motivo, os artigos e o histórico ficam guardados. Entregas marcadas e reservas são libertadas.</p>
    ${canSubmit ? `<label>Motivo do cancelamento<textarea required name="reason" rows="3" maxlength="400" data-testid="order-cancel-reason"></textarea></label>
    ${arrived ? select('destination','Artigos já recebidos',DESTINATIONS,'stock') : ''}
    ${paid ? `<fieldset><legend>Valor já pago: ${money(order.payment.paid_cents/100)}</legend><div class="form-grid">${select('settlement','O que devolver',[['refund','Reembolsar'],...(order.customer_id?[['credit','Guardar em crédito do cliente']]:[])],'refund')}${select('method','Meio do reembolso',METHODS,'transfer')}</div><p class="field-help">O Cais regista o movimento. O dinheiro é devolvido por ti.</p></fieldset>` : ''}` : `<p>${html(warning)}</p>`}
    ${errorBox('order-cancel-save')}
    <div class="actions">${button('close','Voltar','ArrowLeft','secondary')}${canSubmit ? submit('Confirmar cancelamento','Check','order-cancel-submit') : ''}</div>
  </form>`;
}

export const orderCancellationActions={
  'order-cancel-open'(app,el) {
    const order=app.orderDetail?.order;
    if (!order || el.dataset.value!==order.id || app.ui.params[0]!==order.id || !canCancelOrder(app,order)) return;
    app.pop('Cancelar encomenda',cancellationForm(app,order),'state-dialog');
  }
};

export const orderCancellationForms={
  async 'order-cancel-save'(app,form,data) {
    const order=app.orderDetail?.order, id=form.dataset.record;
    if (!order || id!==order.id || app.ui.params[0]!==id || !canCancelOrder(app,order)) return;
    const reason=data.reason?.trim();
    if (!reason) throw new Error('Indique o motivo do cancelamento.');
    await api('/orders/'+encodeURIComponent(id)+'/cancel',{method:'POST',
      body:{reason,destination:data.destination||null,settlement:data.settlement||null,...(data.method?{method:data.method}:{}),expected_updated_at:form.dataset.version}});
    if (form.isConnected) app.dismiss();
    if (app.ui.page==='encomendas' && app.ui.params[0]===id) {
      await app.reload();
      app.toast('Encomenda cancelada. O registo ficou guardado.');
    }
  }
};
