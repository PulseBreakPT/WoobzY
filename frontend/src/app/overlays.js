// Pesquisa global e notificações: os dois diálogos acessíveis a partir de qualquer página.
import {api, query} from './api.js';
import {badge, button, empty, glyph, html, icon} from './ui.js';
import {ago, dueText, duePeriod, fold, orderClient, orderGoods} from './model.js';
import {nav,canPage} from './shell.js';

let timer, ticket = 0;
const kinds = {deadlines:['Clock3','red'], assigned:['UserRound','neutral'], status:['Flag','amber'], notes:['MessageSquare','neutral']};
const groups = [
  ['customers','Clientes','Contact','clientes'], ['suppliers','Fornecedores','Truck','fornecedores'], ['products','Produtos','Tag','produtos'], ['services','Serviços','Wrench','servicos']
];

function pageLinks(app,term) {
  const pages = Object.entries({...nav,'encomendas/orcamentos':['Orçamentos','FileText']})
    .filter(([key,[title]])=>canPage(app,key)&&(!term || fold(title).includes(term) || key.split('/').pop().includes(term)));
  return pages.length ? `<section class="search-group"><h3>Páginas</h3><div class="page-results" role="group" aria-label="Páginas">${pages.map(([key,[title,ic]])=>
    button('go',title,ic,'page-result',key)).join('')}</div></section>` : '';
}

function searchStart(app) {
  const shortcuts = [['today','Para hoje','CalendarDays','amber'],['late','Em atraso','Clock3','red'],['blocked','Bloqueadas','Lock','neutral']];
  const filters = app.can('order:read') ? `<section class="search-group">
    <h3>Encomendas</h3><div class="find-shortcuts">${shortcuts.map(([key,title,ic,tone])=>
      `<button type="button" class="${tone}" data-act="dashboard-filter" data-filter="period" data-value="${key}" data-testid="find-${key}">${icon(ic,19)}${title}</button>`).join('')}</div>
  </section>` : '';
  return filters+pageLinks(app,'');
}

export function searchResults(app, term, data) {
  if (!term.trim()) return searchStart(app);
  const links = pageLinks(app,fold(term.trim()));
  const orders = data.orders.length ? `<section class="search-group"><h3>Encomendas <b>${data.orders.length}</b></h3>
    ${data.orders.map(order=>{
      const state = app.status(order.status_id);
      const due = dueText(order,app.clock.date).split(' · ')[0];
      return `<button class="result find-order" data-act="go" data-value="encomendas/${html(order.id)}" data-testid="search-order-${html(order.id)}">
        <span class="find-key"><b>${html(order.number)}</b></span>
        <strong>${html(orderClient(order))}<small>${html(orderGoods(order))}</small></strong>
        <span class="find-meta">${order.blocked ? badge('Bloqueada','red') : (state ? badge(state.name,state.tone) : '')}
          <small class="${duePeriod(order,app.clock.date)}">${icon('Clock3',13)} ${html(due)}</small></span>${icon('ChevronRight',16)}</button>`;
    }).join('')}
    ${data.orders.length===8 ? button('find-all','Ver todas as encomendas encontradas','ArrowUpRight','text-btn') : ''}
  </section>` : '';
  const records = groups.map(([key,title,ic,page])=>data[key]?.length ? `<section class="search-group"><h3>${title} <b>${data[key].length}</b></h3>
    ${data[key].map(r=>`<button class="result find-record" data-act="search-record" data-value="${page}" data-id="${html(r.id)}" data-testid="search-${key}-${html(r.id)}">
      ${icon(ic,18)}<span><strong>${html(r.name)}</strong><small>${html([r.email,r.phone,r.sku].filter(Boolean).join(' · '))}</small></span>${icon('ChevronRight',16)}</button>`).join('')}</section>` : '').join('');
  return orders + records + links || empty('SearchX','Sem resultados','Experimente outro nome, número ou referência.');
}

// Invalidar a pesquisa anterior no momento em que se escreve, antes do intervalo de espera.
function prepareSearch(app, input) {
  const term = input.value.trim(), current = ++ticket;
  clearTimeout(timer);
  const panel = document.getElementById('results');
  const status = document.querySelector('.search-status');
  const valid = () => current===ticket && input.isConnected && panel.isConnected;
  delete panel.dataset.openFirst;
  panel.scrollTop = 0;
  panel.inert = false;
  panel.removeAttribute('aria-busy');
  if (!term) {
    panel.innerHTML=searchStart(app);
    status.textContent='';
    return;
  }
  panel.inert=true;
  panel.setAttribute('aria-busy','true');
  status.textContent='A pesquisar…';
  timer=setTimeout(async ()=>{
    if (!valid()) return;
    try {
      const data = await api('/search' + query({q:term}));
      if (!valid()) return;
      panel.innerHTML=searchResults(app,term,data);
      const count=panel.querySelectorAll('.result,.page-result').length;
      status.textContent=count===1 ? '1 resultado' : count+' resultados';
      panel.inert=false;
      if (panel.dataset.openFirst && document.activeElement===input) panel.querySelector('.result,.page-result')?.click();
    } catch (error) {
      if (!valid()) return;
      status.textContent='Pesquisa indisponível';
      panel.innerHTML=empty('TriangleAlert','Pesquisa indisponível',error.message);
    } finally {
      if (valid()) { panel.inert=false; panel.removeAttribute('aria-busy'); delete panel.dataset.openFirst; }
    }
  },220);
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
      clearTimeout(timer);
      ticket++;
      app.pop('Pesquisar', `<div class="search-field">${icon('Search')}<input type="search" id="query" data-input="search-query" data-testid="search-input" aria-label="Pesquisar encomendas, clientes, fornecedores, produtos e serviços" placeholder="N.º, cliente, artigo ou referência" maxlength="120" enterkeyhint="search" aria-controls="results" autocomplete="off" autofocus>
        ${glyph('search-clear','Limpar pesquisa','X','query-clear')}</div>
        <div class="search-status sr-only" role="status"></div>
        <div id="results" class="results" data-testid="search-results">${searchStart(app)}</div>
        <div class="find-keys" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> Navegar</span><span><kbd>Enter</kbd> Abrir</span><span><kbd>Esc</kbd> Fechar</span></div>`, 'search-dialog');
    },
    'search-clear'(app) {
      const input = document.getElementById('query');
      input.value = ''; input.focus();
      prepareSearch(app,input);
    },
    'find-all'(app) {
      app.orderFilters={q:document.getElementById('query').value.trim(),offset:0,period:'',sort:'due'};
      return app.go('encomendas');
    },
    async 'search-record'(app, el) {
      const page = el.dataset.value;
      app.catalog ??= {};
      app.catalog[page] = {q:document.getElementById('query').value.trim(), offset:0, items:[], total:0};
      await app.go(page);
      if (app.ui.page!==page || app.ui.loading || app.ui.error) return;
      const row = app.host.querySelector(`[data-act="catalog-edit"][data-id="${CSS.escape(el.dataset.id)}"]`);
      if (row) row.click();
      else app.toast('O registo já não está nos resultados.');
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
      prepareSearch(app,el);
    }
  },
  keydown(app, event) {
    const modal = document.getElementById('modal');
    if (!modal.open || !modal.classList.contains('search-dialog') || event.isComposing || event.defaultPrevented) return;
    if (event.key==='Escape') {
      event.preventDefault();
      clearTimeout(timer);
      ticket++;
      app.dismiss();
      return;
    }
    const panel = modal.querySelector('#results');
    if (panel?.inert) {
      if (event.key==='Enter' && event.target.id==='query') {
        event.preventDefault();
        panel.dataset.openFirst='1';
      }
      return;
    }
    if (['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const items = [document.getElementById('query'), ...modal.querySelectorAll('#results button')];
      const position = items.indexOf(event.target);
      items[Math.min(items.length-1, Math.max(0, position + (event.key==='ArrowDown'?1:-1)))].focus();
    } else if (event.key==='Enter' && event.target.id==='query') {
      event.preventDefault();
      modal.querySelector('#results .result,#results .page-result')?.click();
    }
  }
};
