import {button,html} from '../ui.js';
import {dateTime} from '../model.js';

export function customerContactHistory(name,data) {
  const items=data.items || [], seen=new Set();
  let hasEarlier=false, hasPending=false;
  // A resposta já vem ordenada do contacto mais recente para o mais antigo.
  const rows=items.map(item=>{
    const earlier=typeof item.order_id==='string' && item.order_id && seen.has(item.order_id);
    if (item.order_id) seen.add(item.order_id);
    hasEarlier ||= Boolean(earlier);
    const pending=Boolean(item.order_id) && !earlier && ['Sem resposta','A aguardar resposta'].includes(item.result);
    hasPending ||= pending;
    return `<li class="record-row" data-contact-row${earlier?' data-contact-earlier':''}${pending?' data-contact-pending':''}>
    <span><strong>${html(item.channel || 'Canal não indicado')} · ${html(item.result || 'Sem resposta')}</strong>
    <small>${html(item.number)} · ${html(dateTime(item.at))}${item.user_name ? ' · '+html(item.user_name) : ''}</small></span>
    ${button('go','Abrir encomenda','ArrowUpRight','secondary','encomendas/'+item.order_id,'',
     `aria-label="Abrir encomenda ${html(item.number)}"`)}
  </li>`;}).join('');
  return `<div data-testid="customer-contact-history">
    <p class="state-caption"><b>${html(name)}</b></p>
    <p class="field-help">Mostra contactos registados nas encomendas a que tens acesso. As observações ficam na ficha da encomenda.</p>
    ${data.limited ? '<p class="field-help">Consulta limitada aos 40 contactos mais recentes em até 100 encomendas.</p>' : ''}
    ${hasEarlier || hasPending ? `<div class="period-switch" role="group" aria-label="Vista do histórico">
      <button type="button" data-act="contact-history-view" data-value="all" aria-pressed="true">Todos</button>
      ${hasEarlier?'<button type="button" data-act="contact-history-view" data-value="latest" aria-pressed="false">Último por encomenda</button>':''}
      ${hasPending?'<button type="button" data-act="contact-history-view" data-value="pending" aria-pressed="false">Por responder</button>':''}
    </div><p class="muted" role="status" data-contact-view-summary>Todos os contactos desta consulta.</p>`:''}
    ${rows ? `<ol class="record-list customer-contact-list">${rows}</ol>` : '<p class="muted" role="status">Não há contactos registados nas encomendas visíveis.</p>'}
  </div>`;
}

export function changeContactHistoryView(app,button) {
  const panel=button.closest('[data-testid="customer-contact-history"]'), mode=button.dataset.value;
  if (!panel || !['all','latest','pending'].includes(mode) || !app.can('catalog:read') || !app.can('order:read')) return;
  for (const row of panel.querySelectorAll('[data-contact-row]')) {
    row.hidden=mode==='pending'?!row.hasAttribute('data-contact-pending'):mode==='latest'&&row.hasAttribute('data-contact-earlier');
  }
  for (const control of panel.querySelectorAll('[data-act="contact-history-view"]'))
    control.setAttribute('aria-pressed',String(control.dataset.value===mode));
  panel.querySelector('[data-contact-view-summary]').textContent={
    latest:'Último contacto registado por encomenda nesta consulta.',
    pending:'Mostra só o último contacto por encomenda nesta consulta, quando ficou sem resposta ou a aguardar resposta.',
    all:'Todos os contactos desta consulta.'
  }[mode];
}
