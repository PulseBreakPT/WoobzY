import {button,html} from '../ui.js';
import {dateTime} from '../model.js';

export function customerContactHistory(name,data) {
  const rows=(data.items || []).map(item=>`<li class="record-row">
    <span><strong>${html(item.channel || 'Canal não indicado')} · ${html(item.result || 'Sem resposta')}</strong>
    <small>${html(item.number)} · ${html(dateTime(item.at))}${item.user_name ? ' · '+html(item.user_name) : ''}</small></span>
    ${button('go','Abrir encomenda','ArrowUpRight','secondary','encomendas/'+item.order_id,'',
     `aria-label="Abrir encomenda ${html(item.number)}"`)}
  </li>`).join('');
  return `<div data-testid="customer-contact-history">
    <p class="state-caption"><b>${html(name)}</b></p>
    <p class="field-help">Mostra contactos registados nas encomendas a que tens acesso. As observações ficam na ficha da encomenda.</p>
    ${data.limited ? '<p class="field-help">Consulta limitada aos 40 contactos mais recentes em até 100 encomendas.</p>' : ''}
    ${rows ? `<ol class="record-list customer-contact-list">${rows}</ol>` : '<p class="muted" role="status">Não há contactos registados nas encomendas visíveis.</p>'}
  </div>`;
}
