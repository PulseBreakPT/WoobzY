import {button,field,html} from '../ui.js';
import {quantity} from '../model.js';
import {form} from './shared.js';

export function progressShortcuts(total,received,delivered) {
  if (![total,received,delivered].every(Number.isFinite) || !(0<=delivered && delivered<=received && received<=total)) return {};
  return {
    ...(received<total ? {receive:total} : {}),
    ...(delivered<received ? {deliver:received} : {})
  };
}

export function progressForm(item,pickup) {
  const receive=Number(item.received_qty ?? 0), done=Number(item.delivered_qty ?? 0), total=Number(item.qty);
  const shortcuts=progressShortcuts(total,receive,done);
  const attrs=`type="number" min="0" max="${Number.isFinite(total)?total:0}" step="any" required`;
  return form('progress-save',`
    <p><strong>${html(item.name)}</strong> · ${quantity(total)} encomendadas</p>
    <div class="form-grid">${field('received_qty','Total recebido',receive,attrs)}
    ${field('delivered_qty',pickup?'Total levantado':'Total entregue',done,attrs)}</div>
    ${Object.keys(shortcuts).length?`<p class="field-help">Usa os atalhos só depois de conferir as quantidades. Apenas preenchem o formulário.</p>
    <div class="actions">
      ${Object.hasOwn(shortcuts,'receive')?button('order-progress-fill','Preencher receção total','Check','secondary','receive','fill-receive'):''}
      ${Object.hasOwn(shortcuts,'deliver')?button('order-progress-fill',pickup?'Preencher levantamento do recebido':'Preencher entrega do recebido','Check','secondary','deliver','fill-deliver'):''}
    </div>`:''}`);
}

export function fillProgress(app,el) {
  const key=el.dataset.value, edit=app.progressEdit;
  const formEl=el.closest('#progress-save');
  if (!formEl || !edit || edit.id!==app.orderDetail?.order.id || !Object.hasOwn(edit.shortcuts,key)) return;
  const field=formEl.elements.namedItem(key==='receive'?'received_qty':'delivered_qty');
  const bound=formEl.elements.namedItem('received_qty');
  const value=edit.shortcuts[key];
  if (!field) return;
  // Nunca preencher a entrega com uma receção ainda por gravar.
  if (key==='deliver' && (bound?.value==='' || !Number.isFinite(Number(bound?.value)) || value>Number(bound.value)))
    throw new Error('Repõe o total recebido antes de usar este atalho.');
  field.value=String(value);
  field.dispatchEvent(new Event('input',{bubbles:true}));
  field.focus();
}

export function validateProgressDraft(total,data) {
  const received=Number(data.received_qty), delivered=Number(data.delivered_qty);
  if (!String(data.received_qty ?? '').trim() || !String(data.delivered_qty ?? '').trim() ||
      ![total,received,delivered].every(Number.isFinite) || received<0 || delivered<0)
    throw new Error('Indica quantidades válidas nos dois campos.');
  if (received>total) throw new Error('O total recebido não pode ultrapassar o total encomendado.');
  if (delivered>received) throw new Error('O total entregue ou levantado não pode ultrapassar o total recebido.');
  return {received_qty:received,delivered_qty:delivered};
}
