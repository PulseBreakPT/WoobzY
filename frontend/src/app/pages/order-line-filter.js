import {html} from '../ui.js';

export const lineFilters = Object.freeze({all:'Todos',available:'Disponíveis',waiting:'Por receber',unlocated:'Sem localização',inconsistent:'A rever'});

export function filterOrderLines(order, preparation, selection) {
  const all=(order.items || []).map((item,index)=>({item,index}));
  const active=order.is_closed || order.delivery_completed || all.length<2 ? 'all' :
    selection?.id===order.id && Object.hasOwn(lineFilters,selection.filter) ? selection.filter : 'all';
  const byType={
    all,
    unlocated:preparation.available.filter(({position})=>typeof position!=='string'||!position.trim()).map(({index})=>all[index]),
    ...Object.fromEntries(['available','waiting','inconsistent'].map(type=>[
      type, preparation[type].map(({index})=>all[index])
    ]))
  };
  return {active, rows:byType[active], counts:Object.fromEntries(Object.entries(byType).map(([key,rows])=>[key,rows.length])),
    show:(all.length>5 || active!=='all') && !order.is_closed && !order.delivery_completed};
}

export function lineFilterBar(order, summary) {
  if (!summary.show) return '';
  const shown=summary.rows.length;
  return `<div class="period-switch" role="group" aria-label="Filtrar artigos">${Object.entries(lineFilters).filter(([key])=>key!=='unlocated'||summary.counts.unlocated||summary.active===key).map(([key,title])=>
    `<button type="button" data-act="order-line-filter" data-value="${key}" data-id="${html(order.id)}"
      aria-controls="order-item-list" aria-pressed="${summary.active===key}" data-testid="order-line-filter-${key}">${title}${key==='all' ? '' : `<span>${summary.counts[key]}</span>`}</button>`).join('')}</div>
    ${summary.active==='all' ? '' : `<p class="muted" role="status">${shown} de ${summary.counts.all} linhas</p>`}`;
}

export function changeLineFilter(app, el) {
  const order=app.orderDetail?.order, {id,value}=el.dataset;
  if (!order || order.id!==id || app.ui.params[0]!==id || (order.items?.length ?? 0)<2 ||
      order.is_closed || order.delivery_completed || !Object.hasOwn(lineFilters,value)) return;
  app.orderLineFilter={id,filter:value};
  app.render();
}
