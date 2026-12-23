import {localDate, orderLabel} from '../model.js';
import {button, html, icon} from '../ui.js';
import {decisionSummary} from './order-decision.js';

const task = (count, label, filter, value, test, symbol, note = '') => count ?
  `<button type="button" class="attention-link" data-act="dashboard-filter" data-filter="${filter}" data-value="${value}" data-testid="guidance-${test}">
    ${icon(symbol,18)}<span>${label}${note ? `<small>${html(note)}</small>` : ''}</span><b data-testid="guidance-${test}-count">${count}</b>${icon('ChevronRight',16)}</button>` : '';

const alertIcons = {approval:'ShieldCheck',failed:'TriangleAlert',forgotten:'Store',delivery:'MapPin',purchase_late:'Truck',claims:'TriangleAlert',low_stock:'Box',overdue:'Wallet',quiet:'Contact',messages:'Mail',cases:'LifeBuoy',reviews:'Star',requests:'Inbox',waitlist:'Package',client:'Clock3'};
// Os sinais da empresa inteira, em grupos curtos do mais urgente para o menos.
const signal = a =>`<button type="button" class="attention-link" data-tone="${html(a.tone)}" data-act="go" data-value="${html(a.target)}" data-testid="alert-${html(a.kind)}">
    ${icon(alertIcons[a.kind] || 'Flag',18)}<span>${html(a.title)}${a.detail ? `<small>${html(a.detail)}</small>` : ''}</span><b>${a.count}</b>${icon('ChevronRight',16)}</button>`;
const GROUPS = [['Resolver primeiro',tone => tone === 'red'],['A acompanhar',tone => tone === 'amber'],['Para hoje',tone => !['red','amber'].includes(tone)]];
const group = (title, rows) => rows ? `<div class="attention-group"><h3>${title}</h3>${rows}</div>` : '';
export const signals = alerts => GROUPS.map(([title,belongs]) => group(title,alerts.filter(a => belongs(a.tone)).map(signal).join(''))).join('');
function ownTasks(tasks, today) {
  if (!tasks.length) return '';
  return `<details class="risk-list"><summary>${icon('ListChecks',18)}<span>${tasks.length===1?'Tarefa minha':'Tarefas minhas'}</span><b>${tasks.length}</b>${icon('ChevronDown',16)}</summary>
    ${tasks.map(t=>`<button type="button" data-act="go" data-value="encomendas/${html(t.order_id)}"><strong>${html(t.title)}</strong><span class="${t.due&&t.due<today?'due-late':''}">${html([t.number,t.due?'até '+localDate(t.due):''].filter(Boolean).join(' · '))}</span></button>`).join('')}</details>`;
}

export function guidance(app, data) {
  const {counts} = data;
  if (!counts.total) return `<section class="attention" data-testid="daily-guidance">
    <h2 data-testid="guidance-title">Ainda não há encomendas</h2>
    ${app.can('order:create') ? button('order-new','Criar primeira encomenda','Plus','secondary','first-order') : ''}
  </section>`;
  const alerts = signals(app.alerts || []);
  const tasks = [
    task(counts.stale,'Sem atividade','period','stale','stale','Clock3'),
    task(counts.unassigned,'Por atribuir','unassigned','none','unassigned','UserRound', counts.unassigned && data.by_assignee?.find(p=>!p.assignee_id)?.late ? data.by_assignee.find(p=>!p.assignee_id).late+' em atraso' : ''),
    task(counts.no_due,'Sem prazo','period','no_due','no-due','CalendarDays'),
    ownTasks(app.myTasks || [], data.today)
  ].join('');
  const risks = (data.risk_orders || []).filter(r => r.reason !== 'Prazo ultrapassado');
  if (!alerts && !tasks && !risks.length) return '';
  return `<section class="attention" data-testid="daily-guidance" aria-labelledby="guidance-title">
    <h2 id="guidance-title" data-testid="guidance-title">A tratar</h2>
    ${alerts}
    ${group('Por organizar',tasks + (risks.length ? `<details class="risk-list"><summary>${icon('TriangleAlert',18)}<span>Sugestões</span><b>${risks.length}</b>${icon('ChevronDown',16)}</summary>
      ${risks.map(r=>`<button type="button" data-act="go" data-value="encomendas/${html(r.id)}">
        <strong>${html(orderLabel(r))}</strong><span>${html(decisionSummary(r)?.action || r.action)}</span></button>`).join('')}</details>` : ''))}
  </section>`;
}
