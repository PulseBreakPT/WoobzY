import {pageHeading,badge, button, createButton, empty, field, html, icon, moreActions, searchBox, select, submit} from '../ui.js';
import {duePeriod, dueText, initials, localDate, money} from '../model.js';
import {choices, errorBox, pager, recordList} from './shared.js';
import {fulfilment} from './fulfilment.js';
import {decisionSummary} from './order-decision.js';

const periods = [['','Todas'],['open','Em aberto'],['pending','Por entregar / levantar'],['today','Hoje'],
  ['late','Em atraso'],['week','Próximos 7 dias'],['no_due','Em aberto sem prazo'],['closed','Fechadas'],
  ['blocked','Bloqueadas'],['stale','Sem atividade'],['closed_month','Fechadas este mês'],['cancelled','Canceladas'],['unpaid_open','Saldo por receber']];
const sorts = [['due','Prazo'], ['updated','Última alteração'], ['priority','Prioridade'], ['created','Criação'], ['number','Número']];
export const orderQuickTabs = [['','Todas'],['open','Abertas'],['today','Hoje'],['late','Atraso']];

const tabs = orderQuickTabs;

export function submittedPeriod(current, value) {
  return value || (tabs.some(([quick])=>quick===current) ? current : '');
}

function tools(app) {
  const modules = app.session.tenant.module_flags || {};
  const actions = [button('go','Orçamentos','FileText','secondary','encomendas/orcamentos')];
  if (app.can('order:create')) actions.push(button('templates-open','Modelos','Layers'),button('draft-restore','Rascunho local','History'));
  if (app.can('order:assign')) {
    if (modules.imports !== false) actions.push(button('order-import','Importar','Upload'));
    actions.push(button('order-bulk','Ações em massa','ListChecks'));
    if (modules.recurrences !== false) actions.push(button('recurrences','Recorrentes','CalendarDays'));
  }
  if (app.can('order:export')) actions.push(button('order-export','Exportar','Download'),button('custom-report','Relatório','ChartBar'));
  return (app.can('order:create') ? createButton('order-new','encomenda') : '') + moreActions(actions.join(''),'Ações de encomendas');
}

export function removeFilter(selection,key) {
  const next = {...selection,offset:0};
  if (key==='date') {
    next.due_from=''; next.due_to='';
  } else if (['sort','period','location','status','priority','assignee','team','due_from','due_to','customer','supplier','q'].includes(key)) {
    next[key]=key==='sort'?'due':'';
  }
  return next;
}

function filterChip([key,label]) {
  return `<button type="button" class="remove-choice" data-act="order-unfilter" data-value="${key}" data-testid="remove-${key}" aria-label="Retirar filtro. ${html(label)}">
    <span class="active-choice">${html(label)}</span>${icon('X',15)}</button>`;
}

function filters(app, selection, total, scoped) {
  const extraPeriods = [['','Usar seleção da lista'],...periods.filter(([id])=>!tabs.some(([quick])=>quick===id) && (id!=='unpaid_open' || app.can('payment:manage')))];
  const tenant = app.session.tenant;
  const fields = [
    ['sort','Ordenar por',sorts],
    ['period','Outras situações',extraPeriods],
    ...(tenant.locations?.length ? [['location','Estabelecimento',[['','Todos'],['none','Sem estabelecimento'],...choices(tenant.locations)]]] : []),
    ['status','Estado',[['','Todos'], ...choices(tenant.statuses)]],
    ['priority','Prioridade',[['','Todas'], ...choices(tenant.priorities)]],
    ['assignee','Responsável',[['','Todos'], ['none','Sem responsável'], ...app.members.map(m => [m.user_id,m.name])]],
    ...(app.teams?.length ? [['team','Equipa',[['','Todas'],...choices(app.teams)]]] : [])
  ];
  const selected = fields.flatMap(([key,label,options]) => {
    const value = selection[key];
    if (!value || (key === 'sort' && value === 'due') || (key === 'period' && tabs.some(([v]) => v === value))) return [];
    const name = options.find(([id]) => id === value)?.[1];
    return name ? [[key, key==='sort' ? 'Por ' + name.toLowerCase() : key==='team' ? 'Equipa · '+name : name]] : [];
  });
  const party = app.orderParty;
  if (party && selection[party.key]===party.id) selected.unshift([party.key, (party.key==='customer'?'Cliente · ':'Fornecedor · ')+party.name]);
  if (selection.due_from && selection.due_from===selection.due_to) selected.push(['date',localDate(selection.due_from)]);
  else {
    if (selection.due_from) selected.push(['due_from','Desde ' + localDate(selection.due_from)]);
    if (selection.due_to) selected.push(['due_to','Até ' + localDate(selection.due_to)]);
  }
  const active = selected.length || selection.q;
  return `<form id="order-filter" class="list-controls" data-testid="order-filter">
    ${searchBox('Pesquisar encomendas por número, cliente, telefone ou email',selection.q,'N.º ou cliente','order-filter-submit')}
    <button type="button" class="filter-options" title="Filtros" data-act="toggle-filters" aria-expanded="false" aria-controls="order-fields" data-testid="advanced-filters-toggle">
      ${icon('SlidersHorizontal',18)}Filtros${selected.length ? `<b>${selected.length}</b>` : ''}</button>
    ${button('order-density','Compacta','ListChecks','density-toggle','','',`aria-label="Vista compacta" title="Vista compacta" aria-pressed="${!!app.ui.compactOrders}"`)}
    <div class="filter-fields" id="order-fields" hidden><div class="filter-grid">
        ${fields.map(([name,label,options]) => select(name,label,options,name==='period' && tabs.some(([v])=>v===selection.period) ? '' : selection[name]||'')).join('')}
        ${field('due_from','Data prevista desde',selection.due_from,'type="date"')}
        ${field('due_to','Data prevista até',selection.due_to,'type="date"')}
      </div><div class="actions">${button('order-reset','Limpar filtros','X')}${submit('Aplicar filtros','Check','advanced-filter-submit')}</div></div>
    ${errorBox('order-filter')}
    ${active ? `<div class="active-filters" role="group" aria-label="Filtros aplicados">
      ${selected.map(filterChip).join('')}
      ${selection.q ? filterChip(['q','Pesquisa · '+selection.q]) : ''}
      ${selected.length + Number(!!selection.q)>1 ? button('order-reset','Limpar tudo','','text-btn','all') : ''}
    </div>` : ''}
    ${scoped || !tabs.some(([id])=>id===selection.period) ?
      `<span class="results-line" role="status" data-testid="order-result-count">${total} ${total===1?'encomenda':'encomendas'}</span>` : ''}
  </form>`;
}

function row(app, order, financial) {
  const priority = app.priority(order.priority_id), status = app.status(order.status_id);
  const due = duePeriod(order, app.clock.date);
  const customer = (order.customer_name || 'Sem cliente') + (order.location_name ? ' · '+order.location_name : '');
  const fullDeadline = dueText(order,app.clock.date);
  const [deadline,date] = fullDeadline.split(' · ');
  const decision = !order.is_closed && decisionSummary(order);
  const risk = order.blocked ? 'Bloqueada' : order.operational?.level === 'high' && due !== 'late' ? 'Risco elevado' : '';
  return `<div class="order-entry"><button type="button" class="order-line ${due}" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="order-row-${html(order.id)}">
    <span class="order-id"><b>${html(order.number)}</b>${priority ? badge(priority.name,priority.tone) : ''}</span>
    <strong class="order-name" title="${html(order.title)}">${html(order.title)}</strong>
    <span class="order-client" title="${html(customer)}">${html(customer)}</span>
    <span class="order-owner"><b aria-hidden="true">${order.assignee_name ? html(initials(order.assignee_name)) : icon('UserRound',16)}</b>${html(order.assignee_name || 'Por atribuir')}</span>
    <span class="order-timing">
      <span class="order-state">${risk ? badge(risk,'red') : ''}${status && status.name !== risk ? badge(status.name,status.tone) : ''}</span>
      <span class="order-due" title="${html(fullDeadline)}">${icon('Clock3',14)}<span>${html(deadline)}${date ? `<span class="due-date"> · ${html(date)}</span>` : ''}</span></span>
    </span>
    <strong class="order-price">${financial ? money(order.payment?.outstanding_cents/100) : money(order.total)}</strong>${icon('ChevronRight',17)}
    ${decision ? `<span class="order-next-action" data-ink="${order.blocked ? 'red' : decision.priority?.tone || 'neutral'}" data-testid="next-action-${html(order.id)}">
      ${icon('ListChecks',15)}<span><small>Próxima ação:</small> ${html(decision.action)}</span>
      ${decision.priority ? badge(decision.priority.score+'/100',decision.priority.tone,false) : ''}
    </span>` : ''}
  </button>${fulfilment(order)}</div>`;
}

export function orderList(app, selection) {
  const {items,counts,total} = app.orderList;
  const scoped = ['due_from','due_to','q','priority','status','assignee','team','location','customer','supplier'].some(key=>selection[key]);
  const filtered = scoped || selection.period;
  const financial = selection.period==='unpaid_open' && app.can('payment:manage');
  const heading = pageHeading('Encomendas','Consulta o prazo, o estado e a próxima ação de cada encomenda.',tools(app),{variant:'queue-heading'});
  return heading +
    `<section class="queue-tools" aria-label="Consulta e organização"><div class="period-switch" role="group" aria-label="Filtrar por situação">
      ${tabs.map(([value,title]) => `<button type="button" data-act="order-period" data-value="${value}" aria-pressed="${selection.period === value}" data-testid="order-period-${value || 'all'}">${title}${scoped?'':`<span>${counts[value || 'all']}</span>`}</button>`).join('')}
    </div>${filters(app,selection,total,scoped)}</section>` +
    `<div class="order-book${app.ui.compactOrders?' is-compact':''}">
      ${items.length ? '<div class="book-head" aria-hidden="true"><span>Referência</span><span>Encomenda e cliente</span><span>Responsável</span><span>Estado e prazo</span><span>'+ (financial?'Por receber':'Total')+'</span></div>' : ''}
      ${!items.length && filtered ? empty('SearchX','Sem correspondências','Retire um dos filtros ou volte à lista completa.',button('order-reset','Ver todas as encomendas','RotateCcw','secondary','empty')) : recordList(items, order=>row(app,order,financial), 'encomendas')}
    </div>` +
    pager('order-page', selection.offset, total);
}
