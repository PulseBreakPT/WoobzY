import {api, download} from '../api.js';
import {badge, button, createButton, html, icon, moreActions} from '../ui.js';
import {ago, duePeriod, dueText, initials, label, money} from '../model.js';
import {deadlineChart, statusChart, workload} from './dashboard-charts.js';
import {parcels} from './parcels.js';
import {guidance} from './dashboard-guidance.js';

// A pontuação e até a ordem dos campos em Intl variam entre navegadores.
const months = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
function calendarDate(iso) {
  if (!iso) return ['—',''];
  return [iso.slice(8,10), months[Number(iso.slice(5,7))-1] || ''];
}
const sectionHead = (title, action = '') => `<div class="section-heading"><h2>${title}</h2>${action}</div>`;
function metrics(data) {
  const items = [['today','Para hoje','CalendarDays'], ['late','Em atraso','Clock3'], ['blocked','Bloqueadas','Lock']];
  return `<section class="dispatch-totals" aria-label="Encomendas">
    <button class="dispatch-open" data-act="dashboard-filter" data-filter="period" data-value="open" data-testid="dashboard-open">
      <span>Encomendas em aberto</span><strong>${data.counts.open}</strong>
      <span data-testid="dashboard-value">${money(data.open_value)} ${icon('ArrowUpRight',18)}</span>
      ${parcels}
    </button>
    ${items.map(([period,title,symbol])=>`<button type="button" class="dispatch-count ${period}" data-act="dashboard-filter" data-filter="period" data-value="${period}" data-testid="dashboard-${period}">
      <span class="metric-icon">${icon(symbol,19)}</span><span class="metric-title">${title}</span>
      <strong>${data.counts[period] ?? 0}</strong>${icon('ArrowUpRight',18)}
    </button>`).join('')}
  </section>`;
}

function balances(data) {
  const financial = data.financial;
  return `<section class="dashboard-section balances">${sectionHead('Valores e fechos')}
    ${financial ? `<dl><div><dt>Por receber em aberto</dt><dd>${money(financial.open_balance / 100)}</dd></div>
      <div><dt>Total recebido</dt><dd>${money(financial.paid_cents / 100)}</dd></div></dl>` : ''}
    <button class="month-count" data-act="dashboard-filter" data-filter="period" data-value="closed_month" data-testid="dashboard-closed_month">
      <span>Fechadas este mês<small>${data.counts.created_month} criadas este mês</small></span><strong>${data.counts.closed_month}</strong>${icon('ChevronRight',16)}
    </button></section>`;
}

function upcoming(app, data) {
  const action = button('dashboard-filter', 'Ver todas', 'ArrowUpRight', 'text-btn', '', 'all', 'data-filter="period"');
  const rows = data.upcoming.map(order => {
    const period = duePeriod(order, data.today);
    const date = calendarDate(order.due_date);
    const status = app.status(order.status_id);
    const due = dueText(order, data.today).split(' · ')[0];
    return `<button class="schedule-row ${period}" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="upcoming-${html(order.id)}">
      <time datetime="${html(order.due_date)}"><b>${date[0]}</b>${date[1]}</time>
      <span class="schedule-order"><small><b>${html(order.number)}</b> ${html(order.customer_name || 'Sem cliente')}</small>
        <strong>${html(order.title)}</strong></span>
      <span class="schedule-state">${order.blocked ? badge('Bloqueada','red') : badge(status?.name || '',status?.tone)}<small>${period === 'late' ? icon('Clock3',13) : ''}${html(due)}</small></span>
      <span class="schedule-price">${money(order.total)}</span>${icon('ChevronRight',16)}
    </button>`;
  }).join('');
  return `<section class="dashboard-section deadline-section">${sectionHead('Agenda de entregas', action)}<div class="deadline-table">${rows || `<div class="compact-empty" data-testid="dashboard-deadlines-empty">${icon('CalendarDays',28)}<strong>Nenhum prazo pendente</strong><p>Os pedidos com data de entrega ou levantamento aparecem aqui.</p></div>`}</div></section>`;
}
function activity(data) {
  return `<section class="dashboard-section activity-section">${sectionHead('Últimos movimentos')}<div class="activity-feed">${data.recent.slice(0,5).map(event => `<button class="activity-entry" data-act="go" data-value="encomendas/${html(event.order_id)}" data-testid="activity-${html(event.id)}"><span class="activity-avatar">${html(initials(event.user_name))}</span><span><strong>${html(event.user_name)}</strong><span class="activity-text">${html(event.text)}</span><small><b>${html(event.number)}</b> · ${ago(event.at)}</small></span></button>`).join('') || `<div class="compact-empty" data-testid="dashboard-activity-empty">${icon('History',28)}<strong>A história começa aqui</strong><p>As alterações da equipa ficam registadas neste espaço.</p></div>`}</div></section>`;
}
export default {
  async load(app) { app.dashboard = await api('/dashboard'); app.openCount = app.dashboard.counts.open; },
  view(app) {
    const data = app.dashboard;
    const actions = (app.can('order:create') ? createButton('order-new','encomenda') : '') +
      moreActions(button('shift-summary','Passagem de turno','FileText') +
        (app.can('order:export') ? button('dashboard-export','Exportar em aberto','Download') : ''), 'Ações do painel');
    const date = label(data.today,{weekday:'long'}).split('-')[0];
    return `<div class="page-heading shift-heading">
        <div class="page-title"><h1 data-testid="page-title">Painel</h1>
          <time datetime="${data.today}" data-testid="dashboard-date"><span>${date}, ${calendarDate(data.today).join(' ')}</span><span>${label(data.today,{weekday:'long',day:'numeric',month:'long'})}</span></time>
          <span data-testid="dashboard-company">${html(app.session.tenant.name)}</span></div>
        <div class="heading-actions">${actions}</div>
      </div>
      ${!app.demo && app.session.tenant.has_demo ? '<div class="demo-indicator" data-testid="demo-data-indicator">'+icon('Layers',14)+'Este espaço inclui dados de demonstração.</div>' : ''}
      ${metrics(data)}
      <div class="dispatch-layout">
        <div class="dispatch-schedule">${upcoming(app,data)}</div>
        <div class="dispatch-insights">
          <section class="dashboard-section">${sectionHead('Próximos 7 dias',`<button class="week-count" data-testid="dashboard-week" data-act="dashboard-filter" data-filter="period" data-value="week">${data.counts.week} ${data.counts.week===1?'entrega':'entregas'} ${icon('ArrowUpRight',16)}</button>`)}${deadlineChart(data)}</section>
          ${guidance(app,data)}
          ${balances(data)}
        </div>
      </div>
      <div class="dashboard-analysis"><section class="dashboard-section">${sectionHead('Encomendas por estado',`<span class="section-tag">${data.counts.total} no total</span>`)}${statusChart(app, data)}</section>${activity(data)}</div>
      ${workload(data)}`;
  },
  actions: {
    'dashboard-export': () => download('/export/orders.csv?period=open', 'encomendas-em-aberto.csv'),
    'dashboard-filter'(app, el) {
      const {filter, value} = el.dataset;
      app.orderFilters = {q:'',period:'',status:'',priority:'',assignee:'',due_from:'',due_to:'',sort:'due',offset:0};
      if (filter === 'date') Object.assign(app.orderFilters, {due_from:value,due_to:value,period:'pending'});
      else if (filter === 'unassigned') Object.assign(app.orderFilters, {assignee:'none',period:'open'});
      else if (['period','status','assignee'].includes(filter)) app.orderFilters[filter] = value;
      return app.go('encomendas');
    }
  }
};