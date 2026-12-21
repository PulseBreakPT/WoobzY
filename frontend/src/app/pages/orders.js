import {api, download, query} from '../api.js';
import {badge, button, field, html, icon, pageHeading, select, submit} from '../ui.js';
import {duePeriod, dueText, initials, money} from '../model.js';
import {choices, errorBox, form, pager, recordList} from './shared.js';
import {editorActions, editorChanges, editorInputs, saveOrder} from './order-editor.js';
import {orderDetail} from './order-detail.js';
import {commercialActions,commercialForms,quoteList,quoteDetail} from './commercial.js';
import {advancedActions,advancedForms} from './advanced.js';

const state = app => app.orderFilters ??= {q: '', period: '', status: '', priority: '', assignee: '', due_from: '', due_to: '', sort: 'due', offset: 0};
function list(app) {
  const filters = state(app), data = app.orderList, tenant = app.session.tenant;
  const controls = button('go','Orçamentos','FileText','secondary','encomendas/orcamentos') + (app.can('order:export') ? button('order-export', 'Exportar', 'Download') : '') + (app.can('order:create') ? button('order-new', 'Nova encomenda', 'Plus', 'primary') : '');
  const advanced = filters.location || filters.status || filters.priority || filters.assignee || filters.due_from || filters.due_to || ['pending','week','closed','no_due','closed_month','blocked','stale'].includes(filters.period);
  const tabs = [['','Todas',data.counts.all],['open','Em aberto',data.counts.open],['today','Para hoje',data.counts.today],['late','Em atraso',data.counts.late]];
  return pageHeading('Encomendas', 'Da entrada do pedido à entrega. Tudo no mesmo lugar.', controls) +
    `<div class="heading-actions">${app.can('order:create')?button('templates-open','Modelos','FileText','secondary')+button('draft-restore','Rascunho local','History','secondary'):''}${app.can('order:assign')?(tenant.module_flags?.imports!==false?button('order-import','Importar','Upload','secondary'):'')+button('order-bulk','Ações em massa','ListChecks','secondary')+(tenant.module_flags?.recurrences!==false?button('recurrences','Recorrentes','CalendarDays','secondary'):''):''}${app.can('order:export')?button('custom-report','Relatório','Download','secondary'):''}</div><div class="order-tabs" role="group" aria-label="Filtrar por situação">${tabs.map(([value,title,count]) => `<button class="order-tab ${filters.period === value ? 'selected' : ''}" data-act="order-period" data-value="${value}" aria-pressed="${filters.period === value}" data-testid="order-period-${value || 'all'}">${title}<span>${count}</span></button>`).join('')}</div>
    <form id="order-filter" class="order-filter-form" data-testid="order-filter"><div class="search-toolbar">${field('q', 'Pesquisar encomendas', filters.q, 'type="search" maxlength="120" placeholder="Número, título, cliente ou referência…"')}${select('sort', 'Ordenar por', [['due', 'Prazo'], ['updated', 'Última alteração'], ['priority', 'Prioridade'], ['created', 'Criação'], ['number', 'Número']], filters.sort)}${submit('Pesquisar', 'Search', 'order-filter-submit')}</div><details class="advanced-filters" ${advanced ? 'open' : ''}><summary data-testid="advanced-filters-toggle">${icon('SlidersHorizontal',16)}Mais filtros${advanced ? '<span class="filter-applied">Ativos</span>' : ''}${icon('ChevronDown',14)}</summary><div class="filter-grid">${select('period', 'Prazo', [['', 'Todas'], ['open', 'Em aberto'], ['pending', 'Por entregar / levantar'], ['today', 'Hoje'], ['late', 'Em atraso'], ['week', 'Próximos 7 dias'], ['no_due', 'Em aberto sem prazo'], ['closed', 'Fechadas'], ['blocked','Bloqueadas'], ['stale','Sem atividade'], ['closed_month', 'Fechadas este mês']], filters.period)}${app.session.tenant.locations?.length ? select('location','Estabelecimento',[['','Todos'],['none','Sem estabelecimento'],...app.session.tenant.locations.map(s=>[s.id,s.name])],filters.location || '') : ''}${select('status', 'Estado', [['', 'Todos'], ...choices(tenant.statuses)], filters.status)}${select('priority', 'Prioridade', [['', 'Todas'], ...choices(tenant.priorities)], filters.priority)}${select('assignee', 'Responsável', [['', 'Todos'], ['none', 'Sem responsável'], ...app.members.map(m => [m.user_id, m.name])], filters.assignee)}${field('due_from', 'Prazo desde', filters.due_from, 'type="date"')}${field('due_to', 'Prazo até', filters.due_to, 'type="date"')}</div><div class="actions">${button('order-reset', 'Limpar filtros', 'X')}${submit('Aplicar filtros', 'Check', 'advanced-filter-submit')}</div></details>${errorBox('order-filter')}</form>
    <div class="list-caption"><span>${icon('ListChecks',16)}<b data-testid="order-result-count">${data.total} encomenda(s)</b></span><span>Estado · Prazo · Valor</span></div>` +
    recordList(data.items, order => `<button class="record-row order-data-row" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="order-row-${html(order.id)}"><span class="record-symbol neutral">${icon('Package',20)}</span><span class="record-main"><span class="order-reference">${html(order.number)}${badge(app.priority(order.priority_id)?.name,app.priority(order.priority_id)?.tone)}</span><strong>${html(order.title)}</strong>${order.blocked ? badge('Bloqueada','red') : ''}${order.operational?.level==='high' ? badge('Risco elevado','red') : ''}<small>${html(order.customer_name || 'Sem cliente')}${order.location_name ? ' · '+html(order.location_name) : ''}</small></span><span class="assignee-cell"><span class="person-initials">${html(initials(order.assignee_name))}</span><small>${html(order.assignee_name || 'Por atribuir')}</small></span><span class="order-state-cell">${badge(app.status(order.status_id)?.name, app.status(order.status_id)?.tone)}<small class="${duePeriod(order,app.clock.date)==='late' ? 'due-late' : ''}">${html(dueText(order, app.clock.date))}</small></span><strong class="order-amount">${money(order.total)}</strong>${icon('ChevronRight',16)}</button>`, 'encomendas') + pager('order-page', filters.offset, data.total);
}
export default {
  async load(app) {
    if (app.ui.params[0]==='orcamentos') {
      if (app.ui.params[1]) app.quoteDetail=await api('/quotes/'+encodeURIComponent(app.ui.params[1]));
      else app.quoteList=await api('/quotes'+query(app.quoteFilters || {}));
    } else if (app.ui.params[0]) app.orderDetail = await api('/orders/' + encodeURIComponent(app.ui.params[0]));
    else { app.orderList = await api('/orders' + query({...state(app), limit: 30})); app.openCount = app.orderList.counts.open; }
  },
  view: app => app.ui.params[0]==='orcamentos' ? (app.ui.params[1]?quoteDetail(app):quoteList(app)) : app.ui.params[0] ? orderDetail(app) : list(app),
  actions: {
    ...editorActions,
    ...commercialActions,
    ...advancedActions,
    'order-period': (app, el) => { Object.assign(state(app), {period:el.dataset.value, offset:0}); return app.reload(); },
    'order-reset': app => { delete app.orderFilters; return app.reload(); },
    'order-page': (app, el) => { state(app).offset = Number(el.dataset.value); return app.reload(); },
    'order-export': app => download('/export/orders.csv' + query(state(app)), 'encomendas.csv'),
    'order-progress'(app,el) { const i=Number(el.dataset.value), order=app.orderDetail.order, item=order.items[i]; app.progressEdit={index:i,version:order.updated_at,id:order.id}; app.pop('Receção e entrega',form('progress-save',`<p>${html(item.name)} · ${item.qty} encomendadas</p>${field('received_qty','Quantidade recebida',item.received_qty || 0,`type="number" min="0" max="${item.qty}" step="any" required`)}${field('delivered_qty','Quantidade entregue',item.delivered_qty || 0,`type="number" min="0" max="${item.qty}" step="any" required`)}`)); },
    'document-remove'(app,el) { app.confirm({title:'Remover documento',text:'Remover este ficheiro da encomenda?',label:'Remover',run:async()=>{await api('/documents/'+el.dataset.id,{method:'DELETE'}); await app.reload();}}); },
    'document-download': (app, el) => download('/documents/' + el.dataset.id + '/download', el.dataset.value),
    'order-delete'(app, el) { app.confirm({title: 'Eliminar encomenda', text: 'A encomenda deixará de aparecer nas listas. Confirmar?', label: 'Eliminar', run: async () => { await api('/orders/' + el.dataset.id, {method: 'DELETE'}); await app.go('encomendas'); }}); }
  },
  changes: editorChanges,
  inputs: editorInputs,
  forms: {
    ...commercialForms,
    ...advancedForms,
    'order-filter': (app, el, data) => {
      if (data.due_from && data.due_to && data.due_from > data.due_to) throw new Error('A data inicial não pode ser posterior à data final. Reveja «Prazo desde» e «Prazo até».');
      Object.assign(state(app), data, {offset: 0}); return app.reload();
    },
    'order-save': saveOrder,
    async 'progress-save'(app,el,data) { const p=app.progressEdit; await api(`/orders/${p.id}/progress`,{method:'POST',body:{index:p.index,received_qty:Number(data.received_qty),delivered_qty:Number(data.delivered_qty),expected_updated_at:p.version}}); app.dismiss(); await app.reload(); app.toast('Quantidades atualizadas.'); },
    async 'document-upload'(app,el) { const data=new FormData(el); await api(`/orders/${app.orderDetail.order.id}/documents`,{method:'POST',form:data}); await app.reload(); app.toast('Documento carregado.'); },
    async 'order-note'(app, el, data) { if (!data.text.trim()) throw new Error('Escreva uma nota.'); await api(`/orders/${app.orderDetail.order.id}/notes`, {method: 'POST', body: {text: data.text}}); await app.reload(); app.toast('Nota adicionada.'); }
  }
};