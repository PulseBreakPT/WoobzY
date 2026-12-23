import {orderLabel} from '../model.js';
import {button, html, icon} from '../ui.js';
import {decisionSummary} from './order-decision.js';

const task = (count, label, filter, value, test, symbol, note = '') => count ?
  `<button type="button" class="attention-link" data-act="dashboard-filter" data-filter="${filter}" data-value="${value}" data-testid="guidance-${test}">
    ${icon(symbol,18)}<span>${label}${note ? ` <small>· ${html(note)}</small>` : ''}</span><b data-testid="guidance-${test}-count">${count}</b>${icon('ChevronRight',16)}</button>` : '';

export function guidance(app, data) {
  const {counts} = data;
  if (!counts.total) return `<section class="attention" data-testid="daily-guidance">
    <h2 data-testid="guidance-title">Ainda não há encomendas</h2>
    ${app.can('order:create') ? button('order-new','Criar primeira encomenda','Plus','secondary','first-order') : ''}
  </section>`;
  const tasks = [
    task(counts.stale,'Sem atividade','period','stale','stale','Clock3'),
    task(counts.unassigned,'Por atribuir','unassigned','none','unassigned','UserRound', counts.unassigned && data.by_assignee?.find(p=>!p.assignee_id)?.late ? data.by_assignee.find(p=>!p.assignee_id).late+' em atraso' : ''),
    task(counts.no_due,'Sem prazo','period','no_due','no-due','CalendarDays')
  ].join('');
  const risks = (data.risk_orders || []).filter(r => r.reason !== 'Prazo ultrapassado');
  if (!tasks && !risks.length) return '';
  return `<section class="attention" data-testid="daily-guidance" aria-labelledby="guidance-title">
    <h2 id="guidance-title" data-testid="guidance-title">A tratar</h2>
    ${tasks}
    ${risks.length ? `<details class="risk-list"><summary>${icon('TriangleAlert',18)}<span>Sugestões</span><b>${risks.length}</b>${icon('ChevronDown',16)}</summary>
      ${risks.map(r=>`<button type="button" data-act="go" data-value="encomendas/${html(r.id)}">
        <strong>${html(orderLabel(r))}</strong><span>${html(decisionSummary(r)?.action || r.action)}</span></button>`).join('')}</details>` : ''}
  </section>`;
}
