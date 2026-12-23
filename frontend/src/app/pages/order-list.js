import {pageHeading,badge, button, createButton, empty, field, html, icon, moreActions, searchBox, select, submit} from '../ui.js';
import {duePeriod, dueText, initials, label, localDate, money, shift, validDate, orderClient, orderGoods} from '../model.js';
import {choices, errorBox, pager, recordList} from './shared.js';
import {fulfilment} from './fulfilment.js';
import {deliveryWindowLabel} from './order-delivery-window.js';
import {decisionSummary} from './order-decision.js';

const periods = [['','Todas'],['open','Em aberto'],['pending','Por entregar / levantar'],['today','Hoje'],
  ['late','Em atraso'],['week','Próximos 7 dias'],['no_due','Em aberto sem prazo'],['closed','Fechadas'],
  ['blocked','Bloqueadas'],['stale','Sem atividade'],['closed_month','Fechadas este mês'],['cancelled','Canceladas'],['unpaid_open','Saldo por receber']];
const sorts = [['due','Prazo'], ['updated','Última alteração'], ['priority','Prioridade'], ['created','Criação'], ['number','Número']];
export const orderQuickTabs = [['','Todas'],['open','Abertas'],['today','Hoje'],['late','Em atraso']];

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
    ['period','Outras situações',extraPeriods],
    ...(tenant.locations?.length ? [['location','Estabelecimento',[['','Todos'],['none','Sem estabelecimento'],...choices(tenant.locations)]]] : []),
    ['status','Estado',[['','Todos'], ...choices(tenant.statuses)]],
    ['priority','Prioridade',[['','Todas'], ...choices(tenant.priorities)]],
    ['assignee','Responsável',[['','Todos'], ['none','Sem responsável'], ...app.members.map(m => [m.user_id,m.name])]],
    ...(app.teams?.length ? [['team','Equipa',[['','Todas'],...choices(app.teams)]]] : [])
  ];
  const selected = fields.flatMap(([key,label,options]) => {
    const value = selection[key];
    if (!value || (key === 'period' && tabs.some(([v]) => v === value))) return [];
    const name = options.find(([id]) => id === value)?.[1];
    return name ? [[key, key==='team' ? 'Equipa · '+name : name]] : [];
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
    ${searchBox('Pesquisar encomendas por número, cliente, telefone ou email',selection.q,'N.º, cliente ou contacto','order-filter-submit')}
    <div class="queue-sort">${select('sort','Ordenar por',sorts,selection.sort||'due','data-change="order-sort"')}</div>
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

const periodIcons = {all:'Layers',open:'Package',today:'CalendarDays',late:'Clock3'};

function situations(selection, counts, scoped) {
  return `<div class="queue-situations flow-tabs" role="group" aria-label="Filtrar por situação">
    ${tabs.map(([value,title]) => {
      const key=value || 'all';
      const active=selection.period===value;
      const count=counts[key];
      return `<button type="button" data-act="order-period" data-value="${value}" ${!scoped && count===0?'data-empty':''} aria-pressed="${active}" data-testid="order-period-${key}">
        <span class="situation-title">${icon(periodIcons[key],19)}${key==='late'?'<span><span class="situation-prefix">Em </span>atraso</span>':title}</span>
        ${!scoped && Number.isInteger(count) ? `<strong>${count}</strong>` : ''}
        <span class="situation-mark" aria-hidden="true">${icon(active?'Check':'ArrowUpRight',17)}</span>
      </button>`;
    }).join('')}
  </div>`;
}

function deadlineCell(order,today) {
  const full=dueText(order,today);
  const [relative,date]=full.split(' · ');
  const scheduled=validDate(order.due_date) && !order.delivery_completed;
  const display=scheduled && !date && order.due_date.slice(0,4)===today?.slice(0,4)
    ? label(order.due_date,{weekday:'long'}) : relative;
  const extraDate=date || (display!==relative ? relative : '');
  const pickup=order.delivery_required===false;
  const method=pickup?'Levantamento':order.delivery_required?'Entrega':'';
  const slot=order.delivery_completed || order.is_closed ? '' : deliveryWindowLabel(order);
  const stamp=scheduled ? `<time datetime="${order.due_date}" aria-hidden="true">
    <strong>${order.due_date.slice(8)}</strong>${label(order.due_date,{month:'short'}).replace('.','')}
  </time>` : `<span class="deadline-symbol">${icon('CalendarDays',20)}</span>`;
  if (order.delivery_completed) return `<span class="order-due" title="${html(full)}">${icon('CircleCheck',18)}<span class="sr-only">${html(full)}</span>
    <span aria-hidden="true">${pickup?'Levantada':'Entregue'}${order.delivered_at?' '+label(order.delivered_at.slice(0,10),{day:'numeric',month:'short'}).replace('.',''):''}</span></span>`;
  return `<span class="order-due" title="${html(full)}">
    ${stamp}
    <span class="deadline-copy">
      <span class="sr-only">${html(full)}</span>
      <strong aria-hidden="true">${html(display)}${extraDate ? `<span class="due-date"> · ${html(extraDate)}</span>` : ''}</strong>
      ${method && !order.delivery_completed && !order.is_closed ? `<span>${icon(pickup?'Package':'Truck',14)}${method}</span>` : ''}
      ${slot ? `<span class="order-window">${icon('Clock3',14)}${html(slot)}</span>` : ''}
    </span>
  </span>`;
}

// Cada grupo responde a uma pergunta: o que já falhou, o que é hoje, o que vem a seguir.
function groupOf(order,today) {
  const period=duePeriod(order,today);
  if (period==='delivered' || period==='closed') return 'done';
  if (period!=='open') return period;
  if (!order.due_date) return 'none';
  return order.due_date<=shift(today,7) ? 'week' : 'later';
}
const groupTitles={late:'Em atraso',today:'Hoje',week:'Próximos 7 dias',later:'Mais tarde',none:'Sem prazo',done:'Fechadas'};
function grouped(app,items,{offset=0,total=items.length,financial}) {
  const groups=[];
  for (const order of items) {
    const key=groupOf(order,app.clock.date);
    if (groups.at(-1)?.key!==key) groups.push({key,items:[]});
    groups.at(-1).items.push(order);
  }
  return groups.map(({key,items:list},index)=>{
    // O número só aparece quando o grupo está inteiro nesta página.
    const whole=(index>0 || !offset) && (index<groups.length-1 || offset+items.length>=total);
    return `<section class="order-group" data-group="${key}"><h2>${groupTitles[key]}${whole?`<b>${list.length}</b>`:''}</h2>
      ${recordList(list,order=>row(app,order,financial),'encomendas')}</section>`;
  }).join('');
}

function row(app, order, financial) {
  const priority=app.priority(order.priority_id), status=app.status(order.status_id);
  const due=duePeriod(order, app.clock.date);
  const decision=!order.is_closed && decisionSummary(order);
  const risk=order.blocked ? 'Bloqueada' : order.operational?.level==='high' && due!=='late' ? 'Risco elevado' : '';
  const score=decision?.priority;
  const several=new Set(app.orderList.items.map(entry=>entry.location_name).filter(Boolean)).size>1;
  const price=financial ? order.payment?.outstanding_cents : order.total;
  return `<div class="order-entry"><button type="button" class="order-line ${due}${order.is_closed || due==='delivered'?' is-done':''}" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="order-row-${html(order.id)}">
    ${deadlineCell(order,app.clock.date)}
    <span class="order-id"><b>${html(order.number)}</b>${priority && !order.is_closed && due!=='delivered' ? badge(priority.name,priority.tone) : ''}</span>
    <strong class="order-name">${html(orderClient(order))}</strong>
    <span class="order-client">${html(orderGoods(order))}${several && order.location_name ? `<span class="order-location"> · ${html(order.location_name)}</span>` : ''}</span>
    <span class="order-tracking">
      <span class="order-state">${risk ? badge(risk,'red') : ''}${status && status.name !== risk ? badge(status.name,status.tone) : ''}</span>
      <span class="order-owner"><b aria-hidden="true">${order.assignee_name ? html(initials(order.assignee_name)) : icon('UserRound',15)}</b><span class="sr-only">Responsável </span>${html(order.assignee_name || 'Por atribuir')}</span>
    </span>
    ${decision ? `<span class="order-next-action" data-ink="${order.blocked ? 'red' : score?.tone || 'neutral'}" data-testid="next-action-${html(order.id)}">
      ${icon('ListChecks',16)}<span><span class="sr-only">Próxima ação </span>${html(decision.action)}</span>
      ${score ? `<span class="action-score" title="Prioridade automática · ${html(score.label)}"><span class="sr-only">Prioridade automática </span>${score.score}/100</span>` : ''}
    </span>` : ''}
    <strong class="order-price">${financial?'<small>Por receber</small>':''}${Number.isFinite(price)?money(financial?price/100:price):'—'}</strong>
    ${icon('ChevronRight',17)}
  </button>${fulfilment(order)}</div>`;
}

export function orderList(app, selection) {
  const {items,counts={},total} = app.orderList;
  const scoped = ['due_from','due_to','q','priority','status','assignee','team','location','customer','supplier'].some(key=>selection[key]);
  const filtered = scoped || selection.period;
  const financial = selection.period==='unpaid_open' && app.can('payment:manage');
  const today=app.clock?.date;
  const meta=validDate(today) ? `<time datetime="${today}">${icon('CalendarDays',16)}${label(today,{weekday:'long',day:'numeric',month:'long'})}</time>` : '';
  const heading=pageHeading('Encomendas','',tools(app),{variant:'queue-heading',noContext:true,meta,rail:situations(selection,counts,scoped)});
  const list=items.length ? (selection.sort||'due')==='due' && !financial ? grouped(app,items,{offset:selection.offset,total}) : recordList(items,order=>row(app,order,financial),'encomendas') :
    filtered ? empty('SearchX','Sem correspondências','Experimente retirar um filtro ou ver todas as encomendas.',
      button('order-reset','Ver todas as encomendas','RotateCcw','secondary','empty')) :
      empty('Package','Ainda não há encomendas','As encomendas ficam organizadas aqui por prazo.',
        app.can('order:create')?button('order-new','Criar a primeira encomenda','Plus','primary','first-order'):'');
  return heading +
    `<section class="order-controls" aria-label="Consulta e organização">
      ${filters(app,selection,total,scoped)}
    </section>
    <div class="order-book${app.ui.compactOrders?' is-compact':''}">
      ${items.length ? `<div class="book-head" aria-hidden="true">
        <span>Prazo</span><span>Cliente e artigos</span><span>Estado e responsável</span>
        <span>Próxima ação</span><span>${financial?'Por receber':'Total'}</span>
      </div>` : ''}
      ${list}
    </div>` +
    pager('order-page', selection.offset, total);
}
