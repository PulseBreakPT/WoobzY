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
        <span class="bar-day">${index === 0 ? 'Hoje' : label(day.date,{weekday:'long'}).slice(0,3)}</span>
        <time datetime="${day.date}">${day.date.slice(8)}</time>
        <strong>${day.count}</strong>
        <span class="bar-track" aria-hidden="true"><span style="--bar:${Math.round(day.count / max * 100)}%" class="bar-fill"></span></span>
      </button>`;
    }).join('')}
  </div>`;
}
export function statusChart(app, data) {
  const statuses = app.session.tenant.statuses, {total,open} = data.counts;
  const summary = (value,period,title) => `<button data-act="dashboard-filter" data-filter="period" data-value="${period}"
    data-testid="status-summary-${period}"><span>${title}</span><b>${value}</b>${icon('ChevronRight',15)}</button>`;
  let offset=0;
  const segments=statuses.map(status=>{
    const value=data.by_status[status.id] || 0;
    if (!total || !value) return '';
    const length=value/total*100;
    const arc=`<circle cx="60" cy="60" r="52" pathLength="100" class="${html(status.tone || 'neutral')}"
      stroke-dasharray="${length===100 ? 100 : length-Math.min(0.65,length*.1)} 100" stroke-dashoffset="${-offset}"/>`;
    offset+=length;
    return arc;
  }).join('');
  const legend=statuses.map(status=>{
    const count=data.by_status[status.id] || 0;
    return `<button class="status-legend-row ${html(status.tone || 'neutral')}" data-act="dashboard-filter"
      data-filter="status" data-value="${html(status.id)}" data-testid="dashboard-status-${html(status.id)}">
      <span class="status-dot"></span><span>${html(status.name)}</span><strong>${count}</strong>
      <small>${total ? Math.round(count/total * 100) : 0}%</small>${icon('ChevronRight',14)}</button>`;
  }).join('');
  return `<div class="status-analysis" data-testid="status-distribution">
    <div class="status-overview">
      <button class="status-ring" data-act="dashboard-filter" data-filter="period" data-value="" aria-label="Ver todas as encomendas, ${total} no total">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/>${segments}</svg>
        <strong>${total}</strong><small>Total</small>
      </button>
      <div class="status-pair">${summary(Math.max(total-open,0),'closed','Fechadas')}</div>
    </div>
    <div class="status-legend">${legend}</div>
  </div>`;
}
export function workload(data) {
  const assigned = data.by_assignee.filter(person => person.assignee_id);
  const max = Math.max(1, ...assigned.map(person => person.open));
  return `<section class="dashboard-section workload-section">
    <div class="section-heading"><h2>Carga da equipa</h2>${icon('Users',20)}</div>
    <div class="workload-grid">${assigned.map(person => `
      <button type="button" class="workload-person${person.late ? ' has-delay' : ''}" data-act="dashboard-filter"
          data-filter="assignee" data-value="${html(person.assignee_id)}" data-testid="workload-${html(person.assignee_id)}">
        <span class="activity-avatar" aria-hidden="true">${html(initials(person.name))}</span>
        <span class="workload-info"><strong>${html(person.name)}</strong>
          <span class="workload-track" aria-hidden="true"><span style="width:${Math.round(person.open/max*100)}%;--late:${person.open ? Math.round(person.late/person.open*100) : 0}%"></span></span>
          <small>${person.late ? `${person.late} em atraso` : 'Sem atrasos'}</small>
        </span>
        <b>${person.open}<span class="sr-only"> em aberto</span></b>${icon('ChevronRight',15)}
      </button>`).join('') || '<p class="muted" data-testid="workload-empty">Sem encomendas em aberto atribuídas à equipa.</p>'}
    </div>
  </section>`;
}
