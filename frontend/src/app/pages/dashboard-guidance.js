import {button, html, icon} from '../ui.js';

const task = (count, label, filter, value, test, symbol) => count ?
  `<button type="button" class="attention-link" data-act="dashboard-filter" data-filter="${filter}" data-value="${value}" data-testid="guidance-${test}">
    ${icon(symbol,18)}<span data-testid="guidance-${test}-count">${count} ${label}</span>${icon('ChevronRight',16)}</button>` : '';

export function guidance(app, data) {
  const {counts} = data;
  if (!counts.total) return `<section class="attention" data-testid="daily-guidance">
    <h2 data-testid="guidance-title">Ainda não há encomendas</h2>
    ${app.can('order:create') ? button('order-new','Criar primeira encomenda','Plus','secondary','first-order') : ''}
  </section>`;
  const tasks = [
    task(counts.blocked, counts.blocked===1?'bloqueada':'bloqueadas','period','blocked','blocked','Lock'),
    task(counts.stale,'sem atividade','period','stale','stale','Clock3'),
    task(counts.unassigned,'sem responsável','unassigned','none','unassigned','UserRound'),
    task(counts.no_due,'sem prazo','period','no_due','no-due','CalendarDays')
  ].join('');
  const risks = (data.risk_orders || []).filter(r => r.reason !== 'Prazo ultrapassado');
  if (!tasks && !risks.length) return '';
  return `<section class="attention" data-testid="daily-guidance" aria-labelledby="guidance-title">
    <h2 id="guidance-title" data-testid="guidance-title">Atenção</h2>
    ${tasks}
    ${risks.length ? `<details class="risk-list"><summary>${icon('TriangleAlert',18)}<span>Recomendações (${risks.length})</span>${icon('ChevronDown',16)}</summary>
      ${risks.map(r=>`<button type="button" data-act="go" data-value="encomendas/${html(r.id)}">
        <strong>${html(r.number)} · ${html(r.title)}</strong><span>${html(r.action)}</span></button>`).join('')}</details>` : ''}
  </section>`;
}
