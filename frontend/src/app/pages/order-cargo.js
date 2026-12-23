// Leva a encomenda para o Cais Carga, onde se escolhe o veículo e se arruma a carga. Quem está lá confirma antes de entrar.
import {button, field, html} from '../ui.js';
import {form} from './shared.js';

const PLACE = 'cais.carga.endereco';
const saved = () => { try { return localStorage.getItem(PLACE) || ''; } catch { return ''; } };
const goods = order => (order.items || []).filter(i => !i.shipping && !i.service && Number(i.qty) > Number(i.delivered_qty || 0));
export const canCarry = (app,order) => Boolean(app.can('order:read') && !order.is_closed && !order.cancellation && goods(order).length);
export const cargoButton = (app,order) => canCarry(app,order) ? button('order-cargo','Levar para o Cais Carga','Truck','secondary',order.id,'','aria-haspopup="dialog"') : '';

// Só segue o que falta entregar.
export function cargoOrder(order,customer) {
  const contact = order.customer_contact || {}, short = (value,max) => String(value ?? '').trim().slice(0,max);
  return {source:'woobzy',orders:[{number:short(order.number,40),customer:short(order.customer_name || customer?.name || order.number,80),phone:short(contact.phone || customer?.phone,30),address:short(order.delivery_address,300),from:order.delivery_from || '',to:order.delivery_to || '',date:/^\d{4}-\d{2}-\d{2}/.test(order.due_date || '') ? order.due_date.slice(0,10) : '',
    items:goods(order).map(i => ({code:short(i.ean13,40),name:short(i.name,80),quantity:Math.min(600,Math.max(1,Math.ceil(Number(i.qty) - Number(i.delivered_qty || 0))))}))}]};
}
export function cargoLink(place,payload) {
  let base;
  try { base = new URL(/^https?:\/\//i.test(place.trim()) ? place.trim() : 'https://' + place.trim()); } catch { throw new Error('Este endereço não é válido.'); }
  if (!base.hostname) throw new Error('Este endereço não é válido.');
  base.hash = ''; base.search = '';
  let text = ''; new TextEncoder().encode(JSON.stringify(payload)).forEach(b => { text += String.fromCharCode(b); });
  return base.href + '#receber-' + btoa(text).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
const get = (app,id) => { const order = app.orderDetail?.order; return order && order.id === id && canCarry(app,order) ? order : null; };
export const orderCargoActions = {
  'order-cargo'(app,el) {
    const order = get(app,el.dataset.value);
    if (!order) return;
    const list = goods(order);
    app.pop('Levar para o Cais Carga',form('order-cargo-send',`<input type="hidden" name="order_id" value="${html(order.id)}">
      <p>Vão ${list.length === 1 ? 'o artigo por entregar' : `os ${list.length} artigos por entregar`}, o cliente e a morada. O Cais Carga abre noutro separador e pede confirmação.</p>
      ${field('place','Endereço do Cais Carga',saved(),'required maxlength="200" inputmode="url" placeholder="carga.a-sua-empresa.pt"')}<p class="field-help">Fica guardado neste aparelho.</p>`,'Abrir no Cais Carga'),'state-dialog');
  }
};
export const orderCargoForms = {
  async 'order-cargo-send'(app,_form,data) {
    const order = get(app,data.order_id);
    if (!order) throw new Error('A encomenda mudou. Abra novamente a ficha.');
    const link = cargoLink(data.place,cargoOrder(order,app.orderDetail.customer));
    try { localStorage.setItem(PLACE,data.place.trim()); } catch { /* só desta vez */ }
    if (!window.open(link,'_blank')) throw new Error('O navegador bloqueou o novo separador. Permita-o e tente de novo.');
    app.dismiss();
  }
};
