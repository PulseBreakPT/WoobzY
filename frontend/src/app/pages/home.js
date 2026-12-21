import {api, download, query} from '../api.js';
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
const sectionHead = (title,action = '',symbol = '') => `<div class="section-heading"><h2 data-testid="section-${title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-')}">${symbol?icon(symbol,20):''}${title}</h2>${action}</div>`;

function metrics({counts,open_value,upcoming,today}) {
  const oldest = upcoming.find(order => duePeriod(order,today)==='late');
  const lateSince = oldest ? calendarDate(oldest.due_date).join(' ') : '';
  const items = [
    ['today','Para hoje','CalendarDays','amber',counts.today?'Entregas e levantamentos':'Sem prazos para hoje'],
    ['late','Em atraso','Clock3','red',counts.late ? (lateSince ? 'Desde '+lateSince : 'Prazos ultrapassados') : 'Prazos em dia'],
    ['blocked','Bloqueadas','Lock','blue',counts.blocked ? 'A aguardar resolução' : 'Sem bloqueios']
  ];
  return `<section class="dispatch-totals" aria-label="Resumo de encomendas">
    <button class="dispatch-open" data-act="dashboard-filter" data-filter="period" data-value="open" data-testid="dashboard-open">
      <span data-testid="dashboard-open-label">Encomendas em aberto</span>
      <strong data-testid="dashboard-open-count">${counts.open}</strong>
      <span data-testid="dashboard-value">${money(open_value)} ${icon('ArrowUpRight',18)}</span>
      ${parcels}
    </button>
    ${items.map(([period,title,symbol,tone,caption])=>`<button type="button" class="dispatch-count ${period}" data-act="dashboard-filter" data-filter="period" data-value="${period}" data-testid="dashboard-${period}" data-ink="${counts[period] > 0 ? tone : 'neutral'}">
      <span class="metric-icon">${icon(symbol,20)}</span><span class="metric-title">${title}</span>
      <strong data-testid="dashboard-${period}-count">${counts[period] ?? 0}</strong>${icon('ArrowUpRight',17)}
      <small class="metric-caption" data-testid="dashboard-${period}-caption">${caption}</small>
    </button>`).join('')}
  </section>`;
}

function balances(data) {
  const financial = data.financial;
  return `<section class="dashboard-section balances">${sectionHead('Resumo financeiro','','ChartBar')}
    ${financial ? `<dl><div data-ink="${financial.open_balance>0?'amber':'neutral'}"><dt>Por receber</dt><dd>${money(financial.open_balance / 100)}</dd></div>
      <div data-ink="${financial.paid_cents>0?'green':'neutral'}"><dt>Recebido</dt><dd>${money(financial.paid_cents / 100)}</dd></div></dl>` : ''}
    <button class="month-count" data-act="dashboard-filter" data-filter="period" data-value="closed_month" data-testid="dashboard-closed_month">
      <span>Fechadas este mês<small>${data.counts.created_month} ${data.counts.created_month===1?'criada':'criadas'} no mesmo período</small></span><strong>${data.counts.closed_month}</strong>${icon('ChevronRight',16)}
    </button></section>`;
}

function upcoming(app, data) {
  const {date:selected,items,total,busy,error} = app.agenda || {};
  const action = selected ? button('dashboard-filter','Ver dia','ArrowUpRight','text-btn',selected,'day','data-filter="date"')
    : button('dashboard-filter', 'Ver todas', 'ArrowUpRight', 'text-btn', '', 'all', 'data-filter="period"');
  const filter = selected ? `<div class="agenda-filter">
    <strong>${label(selected,{weekday:'long',day:'numeric',month:'short'})}${busy || error ? '' : ' · '+total}</strong>
    ${button('agenda-date','Limpar','X','text-btn')}
  </div>` : '';
  const rows = (selected ? items : data.upcoming).map(order => {
    const period = duePeriod(order, data.today);
    const date = calendarDate(order.due_date);
    const status = app.status(order.status_id);
    const due = selected ? (order.delivery_required?'Entrega':order.delivery_required===false?'Levantamento':'Por definir') :
      dueText(order, data.today).split(' · ')[0];
    return `<button class="schedule-row ${period}" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="upcoming-${html(order.id)}">
      ${selected ? `<span class="agenda-method">${icon(order.delivery_required?'Truck':'Package',19)}</span>` :
        `<time datetime="${html(order.due_date)}"><b>${date[0]}</b>${date[1]}</time>`}
      <span class="schedule-order"><small><b>${html(order.number)}</b> ${html(order.customer_name || 'Sem cliente')}</small>
        <strong>${html(order.title)}</strong></span>
      <span class="schedule-state">${order.blocked ? badge('Bloqueada','red') : badge(status?.name || '',status?.tone)}<small>${period === 'late' ? icon('Clock3',13) : ''}${html(due)}</small></span>
      <span class="schedule-price">${money(order.total)}</span>${icon('ChevronRight',16)}
    </button>`;
  }).join('');
  let contents = rows;
  if (busy) contents = '<div class="compact-empty"><span class="spinner"></span>A carregar o dia…</div>';
  else if (error) contents = `<div class="compact-empty"><p>${html(error)}</p>${button('agenda-date','Tentar novamente','RotateCcw','secondary',selected)}</div>`;
  else if (!rows) contents = `<div class="compact-empty" data-testid="dashboard-deadlines-empty">${icon('CalendarDays',28)}
    <strong>${selected?'Sem entregas ou levantamentos pendentes neste dia':'Nenhum prazo pendente'}</strong>
    ${selected?'':'<p>Os pedidos com data de entrega ou levantamento aparecem aqui.</p>'}
  </div>`;
  else if (selected && total>items.length) contents += button('dashboard-filter','Ver as '+total+' encomendas','ArrowUpRight','text-btn',selected,'more','data-filter="date"');
  return `<section class="dashboard-section deadline-section">
    ${sectionHead('Agenda',action,'CalendarDays')}
    <div class="deadline-table" id="agenda-table" aria-live="polite" aria-busy="${!!busy}">${filter}${contents}</div>
  </section>`;
}

async function selectDay(app,date,refresh=false) {
  const data=app.dashboard;
  if (!refresh && date===app.agenda?.date && !app.agenda.error) date='';
  if (!date || !data.next_days.some(d=>d.date===date)) {
    app.agenda=null;
    if (!refresh) app.render();
    return;
  }
  const state={date,items:[],busy:true};
  app.agenda=state;
  if (!refresh) app.render();
  try {
    const page=await api('/orders'+query({period:'pending',due_from:date,due_to:date,limit:6,sort:'due'}));
    if (state!==app.agenda || data!==app.dashboard) return;
    state.items=page.items;
    state.total=page.total;
    data.next_days.find(day=>day.date===date).count=page.total;
    if (date===data.today) data.counts.today=page.total;
    data.counts.week=data.next_days.reduce((sum,day)=>sum+day.count,0);
  } catch (error) {
    state.error=error.message || 'Não foi possível abrir o dia.';
  }
  state.busy=false;
  if (!refresh && state===app.agenda && data===app.dashboard && app.ui.page==='inicio') app.render();
}

function activity(data) {
  const rows=data.recent.slice(0,5).map(event => `<button type="button" class="activity-entry" data-act="go"
      data-value="encomendas/${html(event.order_id)}" data-testid="activity-${html(event.id)}">
      <span class="activity-avatar">${html(initials(event.user_name))}</span>
      <span class="activity-copy"><strong>${html(event.user_name)}</strong>
        <small><b>${html(event.number)}</b> · ${ago(event.at)}</small>
        <span class="activity-text">${html(event.text)}</span>
      </span>
    </button>`).join('');
  return `<section class="dashboard-section activity-section">${sectionHead('Atividade recente','','History')}
    <div class="activity-feed">${rows || `<div class="compact-empty" data-testid="dashboard-activity-empty">
      ${icon('History',28)}<strong>Sem atividade recente</strong><p>As alterações às encomendas aparecem aqui.</p>
    </div>`}</div></section>`;
}
export default {
  async load(app, current) {
    const data = await api('/dashboard');
    if (!current()) return;
    app.dashboard = data;
    app.openCount = data.counts.open;
    if (app.agenda?.date) await selectDay(app,app.agenda.date,true);
  },
  view(app) {
    const data = app.dashboard;
    const actions = (app.can('order:create') ? createButton('order-new','encomenda') : '') +
      moreActions(button('shift-summary','Passagem de turno','FileText') +
        (app.can('order:export') ? button('dashboard-export','Exportar em aberto','Download') : ''), 'Ações do painel');
    const date = label(data.today,{weekday:'long'}).split('-')[0];
    return `<div class="page-heading shift-heading">
        <div class="page-title"><h1 data-testid="page-title">Painel</h1>
          <time datetime="${data.today}" data-testid="dashboard-date">${icon('CalendarDays',16)}<span>${date}, ${calendarDate(data.today).join(' ')}</span><span>${label(data.today,{weekday:'long',day:'numeric',month:'long'})}</span></time>
          <span class="sr-only" data-testid="dashboard-company">${html(app.session.tenant.name)}</span></div>
        <div class="heading-actions">${actions}</div>
      </div>
      ${!app.demo && app.session.tenant.has_demo ? '<div class="demo-indicator" data-testid="demo-data-indicator">'+icon('Layers',14)+'Este espaço inclui dados de demonstração.</div>' : ''}
      ${metrics(data)}
      <div class="dispatch-layout${(app.agenda?.items || data.upcoming).length<5 ? ' short-agenda' : ''}">
        <div class="dispatch-schedule">
          <section class="dashboard-section week-plan">${sectionHead('Próximos 7 dias',`<button class="week-count" data-testid="dashboard-week" data-act="dashboard-filter" data-filter="period" data-value="week">${data.counts.week} ${data.counts.week===1?'prazo':'prazos'} ${icon('ArrowUpRight',16)}</button>`,'ChartBar')}${deadlineChart(data,app.agenda?.date)}</section>
          ${upcoming(app,data)}
        </div>
        <div class="dispatch-insights">
          ${guidance(app,data)}
          ${balances(data)}
        </div>
      </div>
      <div class="dashboard-analysis"><section class="dashboard-section">${sectionHead('Encomendas por estado','','ChartPie')}${statusChart(app, data)}</section>${activity(data)}</div>
      ${workload(data)}`;
  },
  actions: {
    'agenda-date': (app,el) => selectDay(app,el.dataset.value),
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
