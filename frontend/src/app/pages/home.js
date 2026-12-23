import {deliveryWindowLabel} from './order-delivery-window.js';
import {api, download, query} from '../api.js';
import {badge, button, createButton, html, icon, moreActions, pageHeading} from '../ui.js';
import {ago, duePeriod, dueText, initials, label, money, orderClient, orderGoods} from '../model.js';
import {deadlineChart, statusChart, workload} from './dashboard-charts.js';
import {guidance} from './dashboard-guidance.js';

// A pontuação e até a ordem dos campos em Intl variam entre navegadores.
const months = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
function calendarDate(iso) {
  if (!iso) return ['—',''];
  return [iso.slice(8,10), months[Number(iso.slice(5,7))-1] || ''];
}
const sectionHead = (title, action = '') => `<div class="section-heading"><h2 data-testid="section-${title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-')}">${title}</h2>${action}</div>`;
function metrics({counts,open_value}) {
  const tiles = [
    ['late','Em atraso','Clock3'],
    ['blocked','Bloqueadas','Lock'],
    ['open','Em aberto','Package']
  ];
  return `<section class="operations-strip" aria-label="Resumo de encomendas">
    ${tiles.map(([period,title,symbol])=>{
      const count = counts[period] ?? 0;
      const amount = period==='open' && Number.isFinite(open_value);
      return `<button type="button" class="operations-indicator ${period}${count ? '' : ' is-empty'}" data-act="dashboard-filter"
          data-filter="period" data-value="${period}" data-testid="dashboard-${period}">
        <span class="operations-indicator-label" data-testid="dashboard-${period}-label">${icon(symbol,20)}${title}</span>
        ${icon('ArrowUpRight',19)}
        <span class="metric-reading">
          <strong data-testid="dashboard-${period}-count">${count}</strong>
          <span data-testid="dashboard-${period}-caption" ${amount?'class="sr-only"':''}>${count===1?'encomenda':'encomendas'}</span>
          ${amount ? `<span class="metric-amount"><small>Valor total</small><b data-testid="dashboard-value">${money(open_value)}</b></span>` : ''}
        </span>
      </button>`;
    }).join('')}
  </section>`;
}

function balances({financial,counts}) {
  const outstanding = financial?.open_balance_count;
  return `<section class="operations-financial" aria-label="Valores e fechos">
    ${financial ? `<div class="balance-amount"><h3>Saldo por receber</h3><strong>${money(financial.open_balance / 100)}</strong>
      ${outstanding ? button('dashboard-filter',outstanding===1?'Ver 1 encomenda':`Ver ${outstanding} encomendas`,'ArrowUpRight','text-btn','unpaid_open','open-balance','data-filter="period"') : '<small>Sem saldo em aberto</small>'}</div>
      <div class="balance-amount"><h3>Total recebido</h3><strong>${money(financial.paid_cents / 100)}</strong><small>Pagamentos registados</small></div>` : ''}
    <button type="button" class="balance-month" data-act="dashboard-filter" data-filter="period" data-value="closed_month" data-testid="dashboard-closed_month">
      <span>Fechadas este mês</span>${icon('ArrowUpRight',19)}<strong>${counts.closed_month}</strong>
      <small>${counts.created_month} ${counts.created_month===1?'criada':'criadas'} este mês</small>
    </button>
  </section>`;
}

function upcoming(app, data) {
  const {date:selected,items,total,busy,error} = app.agenda || {};
  const action = selected ? button('dashboard-filter','Ver dia','ArrowUpRight','text-btn',selected,'day','data-filter="date"')
    : button('dashboard-filter', 'Ver 7 dias', 'ArrowUpRight', 'text-btn', 'week', '', 'data-filter="period"');
  const filter = selected ? `<div class="agenda-filter">
    <strong>${label(selected,{weekday:'long',day:'numeric',month:'short'})}</strong>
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
      <span class="schedule-order"><small><b>${html(order.number)}</b> ${html(orderGoods(order))}</small>
        <strong>${html(orderClient(order))}</strong></span>
      <span class="schedule-state">${order.blocked ? badge('Bloqueada','red') : badge(status?.name || '',status?.tone)}<small>${period === 'late' ? icon('Clock3',13) : ''}${html(due)}${deliveryWindowLabel(order)?' · '+html(deliveryWindowLabel(order)):''}</small></span>
      <span class="schedule-price">${money(order.total)}</span>${icon('ChevronRight',16)}
    </button>`;
  }).join('');
  const columns = `<div class="agenda-columns" aria-hidden="true">
    <span>${selected?'Tipo':'Prazo'}</span><span>Cliente e artigos</span><span>Estado</span><span>Total</span>
  </div>`;
  let contents = columns + rows;
  if (busy) contents = '<div class="compact-empty"><span class="spinner"></span>A carregar o dia…</div>';
  else if (error) contents = `<div class="compact-empty"><p>${html(error)}</p>${button('agenda-date','Tentar novamente','RotateCcw','secondary',selected)}</div>`;
  else if (!rows) contents = `<div class="compact-empty" data-testid="dashboard-deadlines-empty">${icon('CalendarDays',28)}
    <strong>${selected?'Sem entregas ou levantamentos pendentes neste dia':'Nenhum prazo pendente'}</strong>
    ${selected?'':'<p>Os pedidos com data de entrega ou levantamento aparecem aqui.</p>'}
  </div>`;
  else if (selected && total>items.length) contents += button('dashboard-filter','Ver as '+total+' encomendas','ArrowUpRight','text-btn',selected,'more','data-filter="date"');
  return `<section class="dashboard-section deadline-section operations-agenda">
    ${sectionHead('Agenda', action)}
    ${deadlineChart(data,selected)}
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
  return `<section class="dashboard-section activity-section">${sectionHead('Últimos movimentos')}
    <div class="activity-feed">${rows || `<div class="compact-empty" data-testid="dashboard-activity-empty">
      ${icon('History',28)}<strong>A história começa aqui</strong><p>As alterações da equipa ficam registadas neste espaço.</p>
    </div>`}</div></section>`;
}
const alertIcons={approval:'ShieldCheck',failed:'TriangleAlert',forgotten:'Store',delivery:'MapPin',purchase_late:'Truck',claims:'TriangleAlert',low_stock:'Box',overdue:'Tag',quiet:'Contact',messages:'Mail'};
function alertStrip(app) {
  const alerts=app.alerts||[], tasks=app.myTasks||[], today=app.dashboard.today;
  if (!alerts.length && !tasks.length) return '';
  return `<section class="alert-strip" aria-label="Precisa de atenção" data-testid="operations-alerts">${alerts.map(a=>`<button type="button" class="alert-tile" data-tone="${html(a.tone)}" data-act="go" data-value="${html(a.target)}" data-testid="alert-${html(a.kind)}">${icon(alertIcons[a.kind]||'Flag',18)}<b>${a.count}</b><span>${html(a.title)}${a.detail?`<small>${html(a.detail)}</small>`:''}</span></button>`).join('')}
    ${tasks.length?`<details class="alert-tasks"><summary>${icon('ListChecks',18)}<b>${tasks.length}</b><span>${tasks.length===1?'Tarefa minha':'Tarefas minhas'}</span>${icon('ChevronDown',16)}</summary><div class="record-list">${tasks.map(t=>`<div class="record-row"><button type="button" class="record-main" data-act="go" data-value="encomendas/${html(t.order_id)}"><strong>${html(t.title)}</strong><small class="${t.due&&t.due<today?'due-late':''}">${html([t.number,t.due?'até '+t.due.split('-').reverse().join('/'):''].filter(Boolean).join(' · '))}</small></button>${button('task-toggle','Feita','Check','secondary','done',t.id)}</div>`).join('')}</div></details>`:''}</section>`;
}
export default {
  async load(app, current) {
    const allowed = app.can('order:read');
    const [data,alerts,tasks] = await Promise.all([api('/dashboard'),allowed ? api('/operations/alerts').then(d=>d.items,()=>[]) : [],allowed ? api('/tasks').then(d=>d.items,()=>[]) : []]);
    if (!current()) return;
    app.alerts = alerts; app.myTasks = tasks;
    app.dashboard = data;
    app.openCount = data.counts.open;
    if (app.agenda?.date) await selectDay(app,app.agenda.date,true);
  },
  view(app) {
    const data = app.dashboard;
    const actions = (app.can('order:create') ? createButton('order-new','encomenda') : '') +
      moreActions(button('shift-summary','Passagem de turno','FileText') +
        (app.can('order:export') ? button('dashboard-export','Exportar em aberto','Download') : ''), 'Ações do painel');
    const expanded=app.ui.dashboardOverview===true;
    const queue=guidance(app,data) || '<section class="attention operations-quiet" data-testid="daily-guidance"><h2>Sem outras pendências</h2><p>Consulte a agenda para preparar as próximas entregas e levantamentos.</p></section>';
    const dateMeta=`<time datetime="${data.today}" data-testid="dashboard-date">${icon('CalendarDays',16)}${label(data.today,{weekday:'long',day:'numeric',month:'long'})}</time>`;
    return `${pageHeading('Painel','',actions,{variant:'operations-heading',accent:'Hoje',noContext:true,meta:dateMeta,rail:metrics(data)})}
      ${!app.demo && app.session.tenant.has_demo ? '<div class="demo-indicator" data-testid="demo-data-indicator">'+icon('Layers',14)+'Este espaço inclui dados de demonstração.</div>' : ''}
      ${alertStrip(app)}
      <div class="operations-today" data-testid="operations-today">
        ${queue}
        ${upcoming(app,data)}
        ${workload(data)}
      </div>
      <section class="operations-overview" aria-labelledby="operations-overview-heading">
        <h2 id="operations-overview-heading">
          <button type="button" data-act="dashboard-overview" aria-expanded="${expanded}" aria-controls="operations-overview" data-testid="dashboard-overview">
            ${icon('ChartBar',21)}<span><strong>Indicadores e atividade</strong><small>Valores, estados e últimos movimentos</small></span>${icon('ChevronDown',19)}
          </button>
        </h2>
        <div id="operations-overview" ${expanded?'':'hidden'}>
          ${balances(data)}
          <div class="dashboard-analysis"><section class="dashboard-section">${sectionHead('Encomendas por estado')}${statusChart(app,data)}</section>${activity(data)}</div>
        </div>
      </section>`;
  },
  actions: {
    'dashboard-overview':app=>{app.ui.dashboardOverview=!app.ui.dashboardOverview; app.render();},
    'agenda-date': (app,el) => selectDay(app,el.dataset.value),
    'dashboard-export': () => download('/export/orders.csv?period=open', 'encomendas-em-aberto.csv'),
    'dashboard-filter'(app, el) {
      const {filter, value} = el.dataset;
      app.orderFilters = {q:'',period:'',status:'',priority:'',assignee:'',due_from:'',due_to:'',sort:'due',offset:0};
      if (filter === 'date') Object.assign(app.orderFilters, {due_from:value,due_to:value,period:'pending'});
      else if (filter === 'unassigned') Object.assign(app.orderFilters, {assignee:'none',period:'open'});
      else if (filter === 'assignee') Object.assign(app.orderFilters, {assignee:value,period:'open'});
      else if (['period','status'].includes(filter)) app.orderFilters[filter] = value;
      return app.go('encomendas');
    }
  }
};