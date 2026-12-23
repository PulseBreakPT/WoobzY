import {api} from '../api.js';
import {field,html} from '../ui.js';
import {quantity} from '../model.js';
import {form,textField} from './shared.js';

export function availableForDamage(item) {
  const received=Number(item?.received_qty)||0, delivered=Number(item?.delivered_qty)||0;
  return Math.max(0,Number((received-delivered).toPrecision(12)));
}
export function canReportDamage(app,order,item) {
  return !!(order?.can_edit && !order.is_closed && !order.cancellation && !order.blocked &&
    app.can('order:update') && availableForDamage(item)>0);
}
export const orderDamageActions={
  'order-damage'(app,el) {
    const order=app.orderDetail?.order, index=Number(el.dataset.value), item=order?.items?.[index];
    if (!item || order.id!==app.ui.params[0] || !canReportDamage(app,order,item)) return;
    const max=availableForDamage(item);
    app.damageEdit={id:order.id,index,version:order.updated_at,max};
    app.pop('Registar dano de receção',form('order-damage-save',
      `<p><strong>${html(item.name)}</strong> · ${quantity(max)} recebidas por entregar</p>`+
      field('damage_qty','Quantidade danificada','','type="number" step="any" min="0" max="'+max+'" required')+
      textField('damage_reason','O que encontraste?','',180,true)+
      '<p class="field-help">Isto bloqueia a encomenda até resolveres o problema. Não altera stock, reservas nem quantidades recebidas.</p>',
      'Registar dano e bloquear'));
  }
};
export const orderDamageForms={
  async 'order-damage-save'(app,_el,data) {
    const edit=app.damageEdit, order=app.orderDetail?.order, qty=Number(data.damage_qty), reason=(data.damage_reason||'').trim();
    if (!edit || edit.id!==app.ui.params[0] || !canReportDamage(app,order,order?.items?.[edit.index])) return;
    if (!Number.isFinite(qty) || qty<=0 || qty>edit.max) throw new Error('Indique uma quantidade danificada válida.');
    if (!reason) throw new Error('Descreve o dano.');
    await api('/orders/'+encodeURIComponent(edit.id)+'/block',{method:'POST',
      body:{blocked:true,reason,damage:{index:edit.index,quantity:qty},expected_updated_at:edit.version}});
    app.dismiss(); await app.reload(); app.toast('Dano registado e encomenda bloqueada.');
  }
};
