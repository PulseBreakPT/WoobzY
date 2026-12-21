// Pesquisa global e notificações: os dois diálogos acessíveis a partir de qualquer página.
import {api, query} from './api.js';
import {badge, button, empty, glyph, html, icon} from './ui.js';
import {ago, dueText} from './model.js';
import {nav} from './shell.js';
import {fold} from './model.js';

let timer, ticket = 0;
const kinds = {deadlines:['Clock3','red'], assigned:['UserRound','neutral'], status:['Flag','amber'], notes:['MessageSquare','neutral']};
const groups = [
  ['customers','Clientes','Contact','clientes'], ['suppliers','Fornecedores','Truck','fornecedores'], ['products','Produtos','Tag','produtos']
];

function pageLinks(app, term) {
  const pages = Object.entries({...nav,'encomendas/orcamentos':['Orçamentos','FileText']}).filter(([key,[title]])=>!term || fold(title).includes(term) || key.includes(term));
  return pages.length ? `<div class="page-results" role="group" aria-label="Páginas">${pages.map(([key,[title,ic]])=>
    button('go',title,ic,'page-result',key)).join('')}</div>` : '';
}
function results(app, term, data) {
  const links = pageLinks(app, fold(term));
  if (!term.trim()) return links + `<p class="hint">Escreva um número, título, cliente, referência ou contacto.</p>`;
  const orders = data.orders.length ? `<section class="search-group"><h3>Encomendas <b>${data.orders.length}</b></h3>
    ${data.orders.map(o=>{
      const status = app.status(o.status_id);
      return `<button class="result" data-act="go" data-value="encomendas/${html(o.id)}" data-testid="search-order-${html(o.id)}">
        <span class="tile small neutral">${icon('Package',18)}</span>
        <span><strong>${html(o.number)} · ${html(o.title)}</strong><small>${html([o.customer_name,status?.name,dueText(o,app.clock.date)].filter(Boolean).join(' · '))}</small></span>${icon('ChevronRight',16)}</button>`;
    }).join('')}</section>` : '';
  const records = groups.map(([key,title,ic,page])=>data[key].length ? `<section class="search-group"><h3>${title} <b>${data[key].length}</b></h3>
    ${data[key].map(r=>`<button class="result" data-act="search-record" data-value="${page}" data-id="${html(r.id)}" data-testid="search-${key}-${html(r.id)}">
      <span class="tile small amber">${icon(ic,18)}</span><span><strong>${html(r.name)}</strong><small>${html([r.email,r.phone,r.sku].filter(Boolean).join(' · '))}</small></span>${icon('ChevronRight',16)}</button>`).join('')}</section>` : '').join('');
  return links + orders + records || empty('SearchX','Sem resultados','Experimente outro nome, número ou referência.');
}
async function runSearch(app, term) {
  const current = ++ticket;
  const panel = document.getElementById('results');
  if (!panel) return;
  let data = {orders:[],customers:[],suppliers:[],products:[]};
  if (term.trim()) {
    try { data = await api('/search' + query({q:term})); }
    catch (error) { if (current===ticket) panel.innerHTML = empty('TriangleAlert','Pesquisa indisponível',error.message); return; }
  }
  if (current !== ticket || !panel.isConnected) return;
  panel.innerHTML = results(app, term, data);
  panel.scrollTop = 0;
  const count = panel.querySelectorAll('.result').length;
  document.querySelector('.search-status').textContent = count===1 ? '1 resultado' : count + ' resultados';
}
function notificationList(app) {
  const items = app.notifications || [];
  if (!items.length) return empty('Bell','Sem notificações','Os avisos de atribuições, estados, notas e prazos aparecem aqui.');
  return `<div class="spread notice-tools"><p class="muted">${app.unread ? app.unread + ' por ler' : 'Tudo lido'}</p>
      ${app.unread ? button('notifications-read-all','Marcar todas como lidas','Check','text-btn') : ''}</div>
    ${items.map(n=>{
      const [ic,tone] = kinds[n.kind] || kinds.notes;
      return `<button type="button" class="alert-item${n.read?'':' unread'}" data-act="notification-open" data-id="${html(n.id)}" data-value="${html(n.order_id||'')}" data-testid="notification-${html(n.id)}">
        <strong>${html(n.text)}</strong>
        <span class="alert-meta"><span class="tile small ${tone}">${icon(ic,15)}</span>${n.read?'Lida':badge('Nova','red')}</span>
        <span class="alert-due">${ago(n.created_at)}</span>${icon('ChevronRight',16)}</button>`;
    }).join('')}`;
}

export default {
  actions: {
    search(app) {
      app.pop('Pesquisar', `<div class="search-field">${icon('Search')}<input type="search" id="query" data-input="search-query" data-testid="search-input" aria-label="Pesquisar encomendas, clientes, fornecedores e produtos" placeholder="Número, título, cliente ou referência" maxlength="120" enterkeyhint="search" aria-controls="results" autocomplete="off" autofocus>
        ${glyph('search-clear','Limpar pesquisa','X','query-clear')}</div>
        <div class="search-status sr-only" role="status"></div>
        <div id="results" class="results" data-testid="search-results">${results(app,'',{})}</div>`, 'search-dialog');
    },
    'search-clear'(app) {
      const input = document.getElementById('query');
      input.value = ''; input.focus();
      runSearch(app, '');
    },
    async 'search-record'(app, el) {
      await app.go(el.dataset.value);
      document.querySelector(`[data-act="catalog-edit"][data-id="${CSS.escape(el.dataset.id)}"]`)?.click();
    },
    async notifications(app) {
      app.pop('Notificações', '<div id="notice-list" data-testid="notifications-list">' + notificationList(app) + '</div>', 'alerts-dialog');
      await app.refreshNotifications();
      const list = document.getElementById('notice-list');
      if (list) list.innerHTML = notificationList(app);
    },
    async 'notifications-read-all'(app) {
      await api('/notifications/read', {method:'POST', body:{all:true}});
      await app.refreshNotifications();
      document.getElementById('notice-list').innerHTML = notificationList(app);
    },
    async 'notification-open'(app, el) {
      await api('/notifications/read', {method:'POST', body:{ids:[el.dataset.id]}});
      app.refreshNotifications();
      if (el.dataset.value) app.go('encomendas/' + el.dataset.value);
      else app.dismiss();
    }
  },
  inputs: {
    'search-query'(app, el) {
      clearTimeout(timer);
      timer = setTimeout(()=>runSearch(app, el.value), 220);
    }
  },
  keydown(app, event) {
    const modal = document.getElementById('modal');
    if (!modal.open || !modal.classList.contains('search-dialog') || event.isComposing) return;
    if (['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const items = [document.getElementById('query'), ...modal.querySelectorAll('#results button')];
      const position = items.indexOf(event.target);
      items[Math.min(items.length-1, Math.max(0, position + (event.key==='ArrowDown'?1:-1)))].focus();
    } else if (event.key==='Enter' && event.target.id==='query') {
      event.preventDefault();
      modal.querySelector('#results .result')?.click();
    }
  }
};
