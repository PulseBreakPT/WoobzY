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

const signedQuantity=value=>Math.abs(value)<0.001?
  (value<0?'redução':'aumento')+' inferior a 0,001':(value<0?'−':'+')+quantity(Math.abs(value));

const returnMinimum=returned=>`Já há ${quantity(returned)} ${returned===1?'unidade devolvida':'unidades devolvidas'}. O total entregue ou levantado não pode ser inferior.`;

export function progressPreview(total,previous,data,pickup,returned=0) {
  let draft;
  if (returned>0 && String(data.delivered_qty ?? '').trim() && Number(data.delivered_qty)<returned)
    return returnMinimum(returned);
  try { draft=validateProgressDraft(total,data,returned); }
  catch { return 'Confere os dois totais para veres o que vai mudar.'; }
  const receive=draft.received_qty-previous.received_qty, deliver=draft.delivered_qty-previous.delivered_qty;
  if (!receive && !deliver) return 'Nenhuma alteração às quantidades.';
  const changes=[
    receive? `Receção: ${signedQuantity(receive)}`: '',
    deliver? `${pickup?'Levantamento':'Entrega'}: ${signedQuantity(deliver)}`: ''
  ].filter(Boolean);
  return (receive<0||deliver<0?'Correção de totais. ':'')+changes.join(' · ')+'.';
}

export function previewProgress(app,el) {
  const edit=app.progressEdit, fieldset=el.form;
  if (!edit || edit.id!==app.orderDetail?.order.id || fieldset?.id!=='progress-save') return;
  const preview=fieldset.querySelector('[data-progress-preview]');
  const fields=fieldset.elements;
  if (!preview) return;
  const caption=progressPreview(edit.total,edit.previous,{
    received_qty:fields.namedItem('received_qty')?.value,
    delivered_qty:fields.namedItem('delivered_qty')?.value
  },edit.pickup,edit.returned);
  if (preview.textContent!==caption) preview.textContent=caption;
}

export function progressForm(item,pickup) {
  const receive=Number(item.received_qty ?? 0), done=Number(item.delivered_qty ?? 0), total=Number(item.qty);
  const shortcuts=progressShortcuts(total,receive,done);
  const returned=Number(item.returned_qty ?? 0);
  const attrs=(min=0)=>`type="number" min="${min}" max="${Number.isFinite(total)?total:0}" step="any" required data-input="progress-preview"`;
  return form('progress-save',`
    <p><strong>${html(item.name)}</strong> · ${quantity(total)} encomendadas</p>
    <p class="field-help">Indica os totais acumulados deste artigo, não apenas a quantidade deste movimento.</p>
    <div class="form-grid">${item.service?`<input type="hidden" name="received_qty" value="${total}">`:field('received_qty','Total recebido',receive,attrs())}
    ${field('delivered_qty',item.service?'Total realizado':pickup?'Total levantado':'Total entregue',done,attrs(returned>0?returned:0))}</div>
    ${returned>0?`<p class="field-help">Devoluções já registadas neste artigo: <strong>${quantity(returned)}</strong>.</p>`:''}
    <p class="state-caption" role="status" data-progress-preview data-testid="progress-preview">Nenhuma alteração às quantidades.</p>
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

export function validateProgressDraft(total,data,returned=0) {
  const received=Number(data.received_qty), delivered=Number(data.delivered_qty);
  if (!String(data.received_qty ?? '').trim() || !String(data.delivered_qty ?? '').trim() ||
      ![total,received,delivered].every(Number.isFinite) || received<0 || delivered<0)
    throw new Error('Indica quantidades válidas nos dois campos.');
  if (received>total) throw new Error('O total recebido não pode ultrapassar o total encomendado.');
  if (delivered>received) throw new Error('O total entregue ou levantado não pode ultrapassar o total recebido.');
  if (delivered<returned) throw new Error(returnMinimum(returned));
  return {received_qty:received,delivered_qty:delivered};
}
