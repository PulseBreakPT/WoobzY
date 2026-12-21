import {badge, button, createButton, field, html, icon, moreActions, pageHeading, searchBox, select, submit} from '../ui.js';
import {duePeriod, dueText, initials, localDate, money} from '../model.js';
import {choices, errorBox, pager, recordList} from './shared.js';

const periods = [['','Todas'],['open','Em aberto'],['pending','Por entregar / levantar'],['today','Hoje'],
  ['late','Em atraso'],['week','Próximos 7 dias'],['no_due','Em aberto sem prazo'],['closed','Fechadas'],
  ['blocked','Bloqueadas'],['stale','Sem atividade'],['closed_month','Fechadas este mês']];
const sorts = [['due','Prazo'], ['updated','Última alteração'], ['priority','Prioridade'], ['created','Criação'], ['number','Número']];
const tabs = [['','Todas'],['open','Abertas'],['today','Hoje'],['late','Atraso']];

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

function filters(app, selection, total) {
  const tenant = app.session.tenant;
  const fields = [
    ['sort','Ordenar por',sorts],
    ['period','Prazo',periods],
    ...(tenant.locations?.length ? [['location','Estabelecimento',[['','Todos'],['none','Sem estabelecimento'],...choices(tenant.locations)]]] : []),
    ['status','Estado',[['','Todos'], ...choices(tenant.statuses)]],
    ['priority','Prioridade',[['','Todas'], ...choices(tenant.priorities)]],
    ['assignee','Responsável',[['','Todos'], ['none','Sem responsável'], ...app.members.map(m => [m.user_id,m.name])]]
  ];
  const selected = fields.flatMap(([key,label,options]) => {
    const value = selection[key];
    if (!value || (key === 'sort' && value === 'due') || (key === 'period' && tabs.some(([v]) => v === value))) return [];
    const name = options.find(([id]) => id === value)?.[1];
    return name ? [key==='sort' ? 'Por ' + name.toLowerCase() : name] : [];
  });
  if (selection.due_from) selected.push('Desde ' + localDate(selection.due_from));
  if (selection.due_to) selected.push('Até ' + localDate(selection.due_to));
  const active = selected.length || selection.q;
  return `<form id="order-filter" class="list-controls" data-testid="order-filter">
    ${searchBox('Pesquisar encomendas',selection.q,'Pesquisar…','order-filter-submit')}
    <button type="button" class="filter-options" data-act="toggle-filters" aria-expanded="false" aria-controls="order-fields" data-testid="advanced-filters-toggle">
      ${icon('SlidersHorizontal',18)}Filtros${selected.length ? `<b>${selected.length}</b>` : ''}</button>
    <div class="filter-fields" id="order-fields" hidden><div class="filter-grid">
        ${fields.map(([name,label,options]) => select(name,label,options,selection[name]||'')).join('')}
        ${field('due_from','Prazo desde',selection.due_from,'type="date"')}
        ${field('due_to','Prazo até',selection.due_to,'type="date"')}
      </div><div class="actions">${button('order-reset','Limpar filtros','X')}${submit('Aplicar filtros','Check','advanced-filter-submit')}</div></div>
    ${errorBox('order-filter')}
    <div class="results-line"><span role="status" data-testid="order-result-count">${total} ${total===1?'encomenda':'encomendas'}</span>
      ${selected.map(label => `<span class="active-choice">${html(label)}</span>`).join('')}
      ${active ? button('order-reset','Limpar','X','text-btn','all') : ''}
      ${button('order-density','Compacta','ListChecks','density-toggle','','',`aria-label="Vista compacta" title="Vista compacta" aria-pressed="${!!app.ui.compactOrders}"`)}
    </div>
  </form>`;
}

function row(app, order) {
  const priority = app.priority(order.priority_id), status = app.status(order.status_id);
  const due = duePeriod(order, app.clock.date);
  const customer = (order.customer_name || 'Sem cliente') + (order.location_name ? ' · '+order.location_name : '');
  const fullDeadline = dueText(order,app.clock.date);
  const [deadline,date] = fullDeadline.split(' · ');
  const risk = order.blocked ? 'Bloqueada' : order.operational?.level === 'high' && due !== 'late' ? 'Risco elevado' : '';
  return `<button type="button" class="order-line ${due}" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="order-row-${html(order.id)}">
    <span class="order-id"><b>${html(order.number)}</b>${priority ? badge(priority.name,priority.tone) : ''}</span>
    <strong class="order-name" title="${html(order.title)}">${html(order.title)}</strong>
    <span class="order-client" title="${html(customer)}">${html(customer)}</span>
    <span class="order-owner"><b aria-hidden="true">${order.assignee_name ? html(initials(order.assignee_name)) : icon('UserRound',16)}</b>${html(order.assignee_name || 'Por atribuir')}</span>
    <span class="order-timing">
      <span class="order-state">${risk ? badge(risk,'red') : ''}${status && status.name !== risk ? badge(status.name,status.tone) : ''}</span>
      <span class="order-due" title="${html(fullDeadline)}">${icon('Clock3',14)}<span>${html(deadline)}${date ? `<span class="due-date"> · ${html(date)}</span>` : ''}</span></span>
    </span>
    <strong class="order-price">${money(order.total)}</strong>${icon('ChevronRight',17)}
  </button>`;
}

export function orderList(app, selection) {
  const {items,counts,total} = app.orderList;
  return pageHeading('Encomendas','',tools(app)) +
    `<div class="period-switch" role="group" aria-label="Filtrar por situação">
      ${tabs.map(([value,title]) => `<button type="button" data-act="order-period" data-value="${value}" aria-pressed="${selection.period === value}" data-testid="order-period-${value || 'all'}">${title}<span>${counts[value || 'all']}</span></button>`).join('')}
    </div>` + filters(app,selection,total) +
    `<div class="order-book${app.ui.compactOrders?' is-compact':''}">
      ${items.length ? '<div class="book-head" aria-hidden="true"><span>Referência</span><span>Encomenda e cliente</span><span>Responsável</span><span>Estado e prazo</span><span>Total</span></div>' : ''}
      ${recordList(items, order=>row(app,order), 'encomendas')}
    </div>` +
    pager('order-page', selection.offset, total);
}
