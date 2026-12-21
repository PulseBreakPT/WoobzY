import {api, download} from '../api.js';
import {badge, button, html, icon} from '../ui.js';
import {ago, dueText, initials, label, money} from '../model.js';
import {deadlineChart, statusChart, workload} from './dashboard-charts.js';
import {guidance} from './dashboard-guidance.js';

const sectionHead = (title, subtitle, action = '') => `<div class="section-heading"><div><h2>${title}</h2><p>${subtitle}</p></div>${action}</div>`;
function metrics(data) {
  const items = [
    ['open', 'Em aberto', 'Package', 'blue', 'Encomendas em curso', 'open'],
    ['today', 'Para hoje', 'CalendarDays', 'amber', 'Prioridade do dia', 'today'],
    ['late', 'Em atraso', 'TriangleAlert', 'red', data.counts.late ? 'Precisam de atenção' : 'Todos os prazos em dia', 'late'],
    ['closed_month', 'Fechadas este mês', 'CircleCheck', 'green', `${data.counts.created_month} criadas este mês`, 'closed_month']
  ];
  return `<section class="summary-grid" aria-label="Indicadores operacionais">${items.map(([key, title, ic, tone, note, period]) => {
    const tag = period ? 'button' : 'div';
    return `<${tag} ${period ? `type="button" data-act="dashboard-filter" data-filter="period" data-value="${period}"` : ''} class="summary-stat ${tone}" data-testid="dashboard-${key}"><span class="stat-top"><span>${title}</span><span class="stat-icon">${icon(ic,19)}</span></span><strong>${data.counts[key]}</strong><span class="stat-bottom">${note}${period ? icon('ArrowUpRight',15) : icon('Check',15)}</span></${tag}>`;
  }).join('')}</section>`;
}
function upcoming(app, data) {
  const action = button('go', 'Ver todas', 'ArrowUpRight', 'text-btn', 'encomendas');
  const rows = data.upcoming.map(order => {
    const late = order.due_date < data.today;
    return `<button class="deadline-row" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="upcoming-${html(order.id)}"><span class="record-symbol ${late ? 'red' : 'neutral'}">${icon(late ? 'Clock3' : 'Package',19)}</span><span class="deadline-name"><small>${html(order.number)} · ${html(order.customer_name || 'Sem cliente')}</small><strong>${html(order.title)}</strong></span><span class="deadline-state">${badge(app.status(order.status_id)?.name || '', app.status(order.status_id)?.tone)}<small class="${late ? 'due-late' : ''}">${html(dueText(order, data.today))}</small></span><span class="deadline-value">${money(order.total)}${icon('ChevronRight',16)}</span></button>`;
  }).join('');
  return `<section class="dashboard-section deadline-section">${sectionHead('Próximos prazos', 'O que precisa da sua equipa', action)}<div class="deadline-table">${rows || `<div class="compact-empty" data-testid="dashboard-deadlines-empty">${icon('CalendarDays',28)}<strong>Nenhum prazo pendente</strong><p>As encomendas com data de entrega aparecem aqui.</p>${app.can('order:create') ? button('order-new', 'Criar encomenda', 'Plus', 'secondary', 'empty') : ''}</div>`}</div></section>`;
}
function activity(data) {
  return `<section class="dashboard-section activity-section">${sectionHead('Últimos movimentos', 'Histórico da operação')}<div class="activity-feed">${data.recent.slice(0,5).map(event => `<button class="activity-entry" data-act="go" data-value="encomendas/${html(event.order_id)}" data-testid="activity-${html(event.id)}"><span class="activity-avatar">${html(initials(event.user_name))}</span><span><strong>${html(event.user_name)}</strong><span class="activity-text">${html(event.text)}</span><small><b>${html(event.number)}</b> · ${ago(event.at)}</small></span></button>`).join('') || `<div class="compact-empty" data-testid="dashboard-activity-empty">${icon('History',28)}<strong>A história começa aqui</strong><p>As alterações da equipa ficam registadas neste espaço.</p></div>`}</div></section>`;
}
export default {
  async load(app) { app.dashboard = await api('/dashboard'); app.openCount = app.dashboard.counts.open; },
  view(app) {
    const data = app.dashboard;
    return `<div class="page-heading dashboard-heading"><div class="page-title"><span class="eyebrow">CENTRO DE OPERAÇÕES</span><h1 data-testid="page-title">O seu dia, <b>sob controlo.</b></h1><p>Olá, ${html(app.session.user.name.split(' ')[0])}. Aqui está o ponto de situação.</p></div><div class="heading-actions">${app.can('order:export') ? button('dashboard-export', 'Exportar', 'Download') : ''}${app.can('order:create') ? button('order-new', 'Nova encomenda', 'Plus', 'primary') : ''}</div></div>
      <section class="operation-band" aria-label="Resumo da operação"><div class="operation-context"><span class="operation-icon">${icon('Building2',24)}</span><div><strong data-testid="dashboard-company">${html(app.session.tenant.name)}</strong><span data-testid="dashboard-date">${label(data.today, {weekday:'long',day:'numeric',month:'long'})}</span></div></div><div class="operation-value" data-testid="dashboard-value"><span>VALOR EM ABERTO</span><strong>${money(data.open_value)}</strong></div><div class="operation-week" data-testid="dashboard-week"><strong>${data.counts.week}</strong><span>entregas nos<br>próximos 7 dias</span>${icon('CalendarDays',22)}</div></section>
      ${!app.demo && app.session.tenant.has_demo ? '<div class="demo-indicator" data-testid="demo-data-indicator">'+icon('Layers',14)+'Este espaço inclui dados de demonstração.</div>' : ''}
      ${metrics(data)}<section class="dashboard-section">${sectionHead('Continuidade da operação','')}${button('shift-summary','Passagem de turno','FileText','secondary')}${data.counts.stale?`<button class="btn secondary" data-act="dashboard-filter" data-filter="period" data-value="stale">${data.counts.stale} sem atividade</button>`:''}</section>
      ${data.counts.blocked ? `<section class="dashboard-section">${sectionHead('Encomendas bloqueadas',`${data.counts.blocked} por desbloquear`)}<button class="btn secondary" data-act="dashboard-filter" data-filter="period" data-value="blocked">Ver bloqueios</button></section>` : ''}
      ${data.financial ? `<section class="dashboard-section">${sectionHead('Valores comerciais','Registos manuais de pagamento')}<div class="detail-grid"><div><dt>Recebido (total)</dt><dd>${money(data.financial.paid_cents/100)}</dd></div><div><dt>Por receber em encomendas abertas</dt><dd>${money(data.financial.open_balance/100)}</dd></div></div></section>` : ''}
      ${guidance(app, data)}
      <div class="dashboard-analysis"><section class="dashboard-section">${sectionHead('A semana à vista', 'Encomendas em aberto por data de entrega', '<span class="section-tag">7 DIAS</span>')}${deadlineChart(data)}</section><section class="dashboard-section">${sectionHead('Ritmo da operação', `${data.counts.total} encomendas no total`)}${statusChart(app, data)}</section></div>
      <div class="dashboard-feeds">${upcoming(app, data)}${activity(data)}</div>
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