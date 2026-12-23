import {field} from '../ui.js';

const clock=/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
export function deliveryWindowError(order) {
  const {due_date,delivery_from,delivery_to}=order;
  if (!delivery_from && !delivery_to) return '';
  if (!due_date || !clock.test(delivery_from || '') || !clock.test(delivery_to || ''))
    return 'Indique a data e as duas horas da janela.';
  return delivery_from>=delivery_to ? 'A hora final tem de ser posterior à inicial no mesmo dia.' : '';
}
export function deliveryWindowLabel(order) {
  if (order.delivery_from && order.delivery_to && !deliveryWindowError(order))
    return order.delivery_from+'–'+order.delivery_to;
  return '';
}
export function deliveryWindowFields(draft) {
  return `<fieldset class="wizard-inline-customer"><legend>Janela horária (opcional)</legend>
    <div class="form-grid">${field('delivery_from','Das',draft.delivery_from,'type="time"')}${field('delivery_to','Até',draft.delivery_to,'type="time"')}</div>
    <p class="field-help">Use a hora local do estabelecimento. Pode deixar ambas as horas em branco.</p></fieldset>`;
}
