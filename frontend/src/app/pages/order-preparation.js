import {html} from '../ui.js';
import {quantity} from '../model.js';

function units(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim()==='')) return null;
  const number=Number(value);
  const scaled=Math.round(number*1000);
  return Number.isSafeInteger(scaled) && number>=0 && Math.abs(number-scaled/1000) <= 1e-10 ? scaled : null;
}

export function preparationLines(order) {
  const available=[], waiting=[], inconsistent=[];
  if (!order || order.is_closed || order.delivery_completed) return {available, waiting, inconsistent};
  for (const [index,line] of (order.items || []).entries()) {
    const row={index, name:line.name || 'Artigo '+(index+1), code:line.sku || line.ean13 || ''};
    const ordered=units(line.qty), received=units(line.received_qty ?? 0), done=units(line.delivered_qty ?? 0);
    if (ordered===null || received===null || done===null || done>received || received>ordered) {
      inconsistent.push(row);
      continue;
    }
    if (received>done) available.push({...row,amount:(received-done)/1000});
    if (ordered>received) waiting.push({...row,amount:(ordered-received)/1000});
  }
  return {available,waiting,inconsistent};
}

export const hasPreparation = ({available,waiting,inconsistent}) => Boolean(available.length || waiting.length || inconsistent.length);
const itemName = ({name,code}) => `<strong>${html(name)}</strong>${code ? ' <small>· '+html(code)+'</small>' : ''}`;

export function preparationDialog(order, lines=preparationLines(order)) {
  const {available,waiting,inconsistent}=lines;
  return `<div data-preparation data-testid="order-preparation-dialog">
    <p class="state-caption"><b>${html(order.number)}</b> · ${order.delivery_required===false?'Levantamento':order.delivery_required===true?'Entrega':'Preparação'}</p>
    <p>As marcas duram até fechar esta lista. Não alteram stock, quantidades nem estado da encomenda.</p>
    <h3>Disponível para preparar</h3>
    ${available.length ? `<p role="status" data-preparation-count data-testid="preparation-count">0 / ${available.length} linhas conferidas</p>
    <ul class="quantity-preview">${available.map(row=>`<li><label><input type="checkbox" autocomplete="off" data-change="preparation-check" data-testid="prep-check-${row.index}"> ${itemName(row)} <b>· ${quantity(row.amount)}</b></label></li>`).join('')}</ul>` :
    '<p class="muted">Não há unidades recebidas por entregar ou levantar.</p>'}
    ${waiting.length ? `<h3>Ainda por receber</h3><ul class="quantity-preview">${waiting.map(row=>`<li data-testid="prep-pending-${row.index}">${itemName(row)} <b>· ${quantity(row.amount)}</b></li>`).join('')}</ul>` : ''}
    ${inconsistent.length ? `<h3>Quantidades a rever</h3><p>Estas linhas não são apresentadas como disponíveis.</p><ul class="quantity-preview">${inconsistent.map(row=>`<li>${itemName(row)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

export function countPrepared(_, el) {
  const panel=el.closest('[data-preparation]');
  if (!panel) return;
  const inputs=Array.from(panel.querySelectorAll('input[type="checkbox"][data-change="preparation-check"]'));
  const count=panel.querySelector('[data-preparation-count]');
  if (count) count.textContent=`${inputs.filter(input=>input.checked).length} / ${inputs.length} linhas conferidas`;
}
