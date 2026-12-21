import {html, icon} from '../ui.js';
import {initials, label} from '../model.js';

export function deadlineChart(data, selected='') {
  const max = Math.max(1, ...data.next_days.map(day => day.count));
  return `<div class="deadline-chart" role="group" data-testid="deadline-chart" aria-label="Filtrar a agenda por dia">
    ${data.next_days.map((day, index) => {
      const title=label(day.date)+', '+day.count+(day.count===1?' encomenda':' encomendas');
      return `<button type="button" class="day-column ${index===0?'is-today':''}" data-act="agenda-date"
        data-value="${day.date}" data-testid="deadline-day-${day.date}" aria-label="${html(title)}"
        aria-pressed="${selected===day.date}" aria-controls="agenda-table">
        <strong>${day.count}</strong>
        <span class="bar-track"><span style="--bar:${Math.round(day.count / max * 100)}%" class="bar-fill ${day.count === 0 ? 'zero' : ''}"></span></span>
        <span class="bar-day">${index === 0 ? 'Hoje' : label(day.date,{weekday:'long'}).slice(0,3)}</span>
        <small>${day.date.slice(8)}</small>
      </button>`;
    }).join('')}
  </div>`;
}
export function statusChart(app, data) {
  const statuses = app.session.tenant.statuses, total = data.counts.total;
  return `<div class="status-analysis" data-testid="status-distribution"><div class="status-strip" aria-hidden="true">${statuses.filter(s => data.by_status[s.id]).map(s => `<span class="${s.tone}" style="flex:${data.by_status[s.id]}"></span>`).join('') || '<span class="neutral" style="flex:1"></span>'}</div><div class="status-legend">${statuses.map(s => `<button class="status-legend-row ${s.tone}" data-act="dashboard-filter" data-filter="status" data-value="${html(s.id)}" data-testid="dashboard-status-${html(s.id)}"><span class="status-dot"></span><span>${html(s.name)}</span><strong>${data.by_status[s.id] || 0}</strong><small>${total ? Math.round((data.by_status[s.id] || 0) / total * 100) : 0}%</small>${icon('ChevronRight',14)}</button>`).join('')}</div></div>`;
}
export function workload(data) {
  const max = Math.max(1, ...data.by_assignee.map(person => person.open));
  return `<section class="dashboard-section workload-section"><div class="section-heading"><div><h2>Carga da equipa</h2><p>Encomendas em aberto por responsável</p></div>${icon('Users',20)}</div><div class="workload-grid">${data.by_assignee.map(person => `<button class="workload-person" data-act="dashboard-filter" data-filter="assignee" data-value="${html(person.assignee_id || 'none')}" data-testid="workload-${html(person.assignee_id || 'unassigned')}"><span class="activity-avatar">${html(initials(person.name))}</span><span class="workload-info"><strong>${html(person.name)}</strong><span class="workload-track"><span style="width:${Math.round(person.open/max*100)}%"></span></span><small>${person.late ? `${person.late} em atraso` : 'Sem atrasos'}</small></span><b>${person.open}</b></button>`).join('') || '<p class="muted" data-testid="workload-empty">Sem encomendas em aberto atribuídas à equipa.</p>'}</div></section>`;
}