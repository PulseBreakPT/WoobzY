import {settleDossier} from './dossier-layout.js';
import {discardGuard} from './discard-guard.js';
import {movedHash, parseWorkspaceHash} from './workspace-route.js';
// Controlador: sessão, rotas, diálogo partilhado, avisos e encaminhamento de eventos para as páginas.
import {installSiteSelects} from './ui-select.js';
import {installSiteDateTime} from './ui-date-time.js';
import {api, blob, setBridge} from './api.js';
import {bootClose, bootDone, bootStep} from '../boot.js';
import {button, html, loading, empty} from './ui.js';
import {brandCss, now} from './model.js';
import {accountBody, bell, dialogFrame, helpBody, menuBody, nav, quickBody, shell, canPage, firstPage} from './shell.js';
import overlays from './overlays.js';
import home from './pages/home.js';
import orders from './pages/orders.js';
import catalog from './pages/catalog.js';
import inventory from './pages/inventory-stock.js';
import team from './pages/team.js';
import shipments from './pages/shipments.js';
import purchases from './pages/purchases.js';
import stock from './pages/stock.js';
import {kit} from './pages/kit.js';
import settings from './pages/settings.js';
import counterSale from './pages/counter-sale.js';
import afterSales from './pages/after-sales.js';
import {withLabels} from './pages/labels.js';
import accounts from './pages/accounts.js';
import analysis from './pages/analysis.js';
import requests from './pages/requests.js';
import relations from './pages/relations.js';
import customerTools from './pages/customer-tools.js';
import orderExtras from './pages/order-extras.js';
import clientArea from './pages/client-area-dialog.js';
import {forget, pending, savedSession, sync} from './offline.js';
import onboarding from './pages/onboarding.js';

const DENSITY_KEY = 'cais.orderDensity';
const THEME_KEY = 'cais.theme', MENU_KEY = 'cais.menu', TEXT_KEY = 'cais.text-size';
const stored = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* preferência só nesta janela */ } };
let controlsInstalled = false;

export function mountApp(host, bridge) {
  setBridge(bridge);
  if (!controlsInstalled) { installSiteSelects(); installSiteDateTime(); controlsInstalled = true; }
  const modal = document.getElementById('modal'), toastBox = document.getElementById('toast');
  const unsaved = discardGuard(modal);
  const abort = new AbortController();
  const on = (target, type, fn, options) => target.addEventListener(type, fn, {...options, signal: abort.signal});
  const pages = {inicio:home, encomendas:orders, clientes:catalog.clientes, fornecedores:catalog.fornecedores,
    produtos:withLabels(catalog.produtos), servicos:catalog.servicos, entregas:shipments, compras:purchases, stock, equipa:team, definicoes:settings,
    balcao:counterSale, posvenda:afterSales, contas:accounts, analise:analysis, pedidos:requests, seguimento:relations};
  const modules = [...new Set([...Object.values(pages), catalog.shared, onboarding, overlays, inventory, kit, orderExtras, clientArea, customerTools])];
  const collect = key => Object.assign({}, ...modules.map(m => m[key] || {}));
  let routeHash;
  let timer, focusBefore, dirty = false, confirmed = null, sequence = 0, alive = true, logoRev = -1;

  const app = {
    host, bridge, demo: Boolean(bridge.demoRequest), api, session: null, members: [], teams: [], unread: 0, openCount: 0, logo: '', cache: {},
    clock: now(), ui: {page:'inicio', params:[], loading:true, error:'', theme:stored(THEME_KEY,'light')==='dark'?'dark':'light',
      compactOrders:stored(DENSITY_KEY,'normal')==='compact',
      collapsed:stored(MENU_KEY,'')==='collapsed', textSize:stored(TEXT_KEY,'normal')==='large'?'large':'normal'},
    can: action => Boolean(app.session?.permissions.includes(action)),
    status: id => app.session.tenant.statuses.find(s => s.id===id),
    priority: id => app.session.tenant.priorities.find(s => s.id===id),
    member: id => app.members.find(m => m.user_id===id),
    team: id => app.teams.find(t => t.id===id),
    async lookup(kind) { return app.cache[kind] ??= (await api(`/${kind}?limit=500`)).items; },
    invalidate(kind) { delete app.cache[kind]; },
    render, go, reload, pop, dismiss, toast, confirm, refreshSession, refreshWorkspace,
    markDirty: () => { dirty = true; }
  };
  const actions = {...collect('actions'), ...globalActions()};
  const forms = collect('forms'), changes = collect('changes'), inputs = collect('inputs');

  function restoreFocus(keep) {
    if (!keep) return;
    const target = (keep.id && host.querySelector('#'+CSS.escape(keep.id))) ||
      (keep.testid && host.querySelector(`[data-testid="${CSS.escape(keep.testid)}"]`));
    if (!target) return;
    target.focus({preventScroll:true});
    try { if (keep.start!=null) target.setSelectionRange(keep.start, keep.end); } catch { /* campo sem seleção de texto */ }
  }
  function render() {
    if (!alive || !app.session) return;
    const el = document.activeElement;
    let keep = null;
    if (host.contains(el)) {
      keep = {id: el.id, testid: el.dataset.testid};
      try { keep.start = el.selectionStart; keep.end = el.selectionEnd; } catch { /* campo sem seleção de texto */ }
    }
    if (!app.session.tenant) {
      document.title = 'Configurar empresa · Cais';
      host.innerHTML = onboarding.view(app);
    } else {
      const page = pages[app.ui.page];
      const area = app.ui.page==='encomendas' && app.ui.params[0]==='orcamentos' ? 'Orçamentos' : nav[app.ui.page][0];
      document.title = `${area} · ${app.session.tenant.name} · Cais`;
      const body = app.ui.error ? `<section class="card">${empty('TriangleAlert','Não foi possível carregar',app.ui.error,button('retry','Tentar novamente','RotateCcw','secondary'))}</section>` :
        app.ui.loading && !page.ready?.(app) ? loading() : page.view(app);
      host.innerHTML = shell(app, body);
      settleDossier(host.querySelector('.dossier-body'));
      // Em ecrãs estreitos os separadores deslizam: o atual fica sempre à vista.
      const rail = host.querySelector('.flow-tabs'), tab = rail?.querySelector('[aria-current=page],[aria-pressed=true]');
      if (tab && tab.offsetLeft + tab.offsetWidth > rail.clientWidth) rail.scrollLeft = tab.offsetLeft - (rail.clientWidth - tab.offsetWidth) / 2;
    }
    if (!app.session.tenant || !app.ui.loading) bootDone();
    restoreFocus(keep);
  }
  async function load() {
    const ticket = ++sequence;
    const current = () => alive && ticket === sequence;
    let message = '';
    try { await pages[app.ui.page].load?.(app, current); }
    catch (error) { message = error.message || 'Tente novamente dentro de momentos.'; }
    if (!current()) return;
    app.ui.error = message;
    app.ui.loading = false;
    render();
  }
  function reload() { return app.session?.tenant ? load() : render(); }
  function route() {
    if (!app.session?.tenant) return render();
    const target = movedHash(location.hash), {key,params,malformed} = parseWorkspaceHash(target);
    if (target !== location.hash) history.replaceState(null, '', target);
    let page = Object.hasOwn(pages, key) ? key : 'inicio';
    if (!canPage(app,page)) page = firstPage(app);
    if (malformed || (key && page !== key)) history.replaceState(null, '', '#' + page);
    routeHash = location.hash;
    const origin = app.orderOrigin;
    const returning = origin && app.ui.page==='encomendas' && app.ui.params[0]===origin.id && page===origin.page && !params.length;
    if (page==='inicio' && !returning) app.agenda=null;
    if (page!=='encomendas' || params[0]!==origin?.id) app.orderOrigin=null;
    Object.assign(app.ui, {page, params: page===key ? params : [], loading: true, error: ''});
    if (modal.open) dismiss();
    render();
    window.scrollTo(0, 0);
    const done = load();
    if (returning) {
      const current = sequence;
      done.then(()=>{
        if (!alive || current !== sequence || app.ui.error) return;
        const row = host.querySelector(`[data-testid="${CSS.escape(origin.row)}"]`);
        if (!row) {
          window.scrollTo(0,origin.scroll);
          return;
        }
        row.focus({preventScroll:true});
        window.scrollBy(0,row.getBoundingClientRect().top-origin.top);
      });
    }
    return done;
  }
  function go(target, mode='push') {
    if (location.hash !== '#' + target) {
      const method = mode==='replace' ? 'replaceState' : 'pushState';
      history[method](null, '', '#' + target);
    }
    const done = route();
    document.getElementById('main')?.focus({preventScroll:true});
    return done;
  }

  function toast(text) {
    clearTimeout(timer);
    toastBox.innerHTML = '<span>' + html(text) + '</span>';
    toastBox.classList.add('visible');
    timer = setTimeout(() => { toastBox.classList.remove('visible'); toastBox.innerHTML = ''; }, 4200);
  }
  function dismiss() {
    dirty = false; confirmed = null;
    unsaved.reset();
    if (modal.open) modal.close();
    modal.innerHTML = ''; modal.className = '';
    if (focusBefore?.isConnected) focusBefore.focus({preventScroll:true});
  }
  function pop(title, body, style = '') {
    if (!modal.open) focusBefore = document.activeElement;
    dirty = false;
    unsaved.reset();
    modal.className = style;
    modal.innerHTML = dialogFrame(title, body);
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    modal.querySelector('[autofocus]')?.focus({preventScroll:true});
  }
  function close() {
    if (!dirty) return dismiss();
    unsaved.show();
  }
  function confirm({title, text, label, run}) {
    pop(title, `<p class="paragraph">${html(text)}</p><div class="actions">${button('close','Cancelar','','secondary')}${button('confirm-run',label,'','primary')}</div>`);
    confirmed = run;
  }
  function report(error, form) {
    const box = form?.querySelector('.form-error');
    const text = error?.message || 'Não foi possível concluir a ação. Tente novamente.';
    if (box) { box.textContent = text; box.scrollIntoView({block:'nearest'}); } else toast(text);
    if (!error?.status && error?.status !== 0) console.error(error);
  }

  function applyBrand() {
    let style = document.getElementById('tenant-brand');
    if (!style) { style = document.createElement('style'); style.id = 'tenant-brand'; document.head.append(style); }
    style.textContent = brandCss(app.session?.tenant?.brand);
  }
  async function loadLogo() {
    const brand = app.session.tenant.brand;
    if (brand.logo_rev === logoRev) return;
    logoRev = brand.logo_rev;
    if (app.logo) URL.revokeObjectURL(app.logo);
    app.logo = '';
    if (brand.has_logo) {
      try { app.logo = URL.createObjectURL(await blob('/workspace/logo')); } catch { /* sem logótipo, fica o nome */ }
    }
    render();
  }
  async function refreshWorkspace() {
    if (!app.can('team:read')) { app.members=[]; app.teams=[]; return; }
    const data = await api('/workspace');
    app.members = data.members; app.teams = data.teams;
  }
  async function refreshSession() {
    app.session = await api('/me');
    applyBrand();
    if (app.session.tenant) loadLogo();
  }
  async function refreshNotifications() {
    if (!app.session?.tenant) return;
    try {
      const data = await api('/notifications');
      app.notifications = data.items;
      if (data.unread !== app.unread) {
        app.unread = data.unread;
        const node = host.querySelector('.bell');
        if (node) node.outerHTML = bell(app.unread);
      }
    } catch { /* volta a tentar no próximo ciclo */ }
  }
  app.refreshNotifications = refreshNotifications;
  function setTheme(theme) {
    app.ui.theme = theme;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]').content = theme==='dark' ? '#1b1819' : '#1f1b1c';
    store(THEME_KEY, theme);
  }

  function globalActions() {
    return {
      go: (_, el) => {
        if (el.matches('.order-line,.schedule-row,.activity-entry')) {
          const id = el.dataset.value.slice('encomendas/'.length);
          app.orderOrigin = {page:app.ui.page, id, row:el.dataset.testid,
            ids:el.matches('.order-line') ? app.orderList.items.map(order=>order.id) : [],
            top:el.getBoundingClientRect().top, scroll:window.scrollY};
        } else if (el.dataset.value.startsWith('encomendas/')) app.orderOrigin=null;
        return go(el.dataset.value);
      },
      'order-return': () => app.orderOrigin ? history.back() : go('encomendas'),
      'order-move': (_,el) => {
        const origin = app.orderOrigin;
        if (!origin || !origin.ids.includes(el.dataset.value)) return;
        origin.id=el.dataset.value;
        origin.row='order-row-'+origin.id;
        return go('encomendas/'+origin.id,'replace');
      },
      close, stay: () => unsaved.resume(), discard: dismiss,
      retry: () => route(),
      'confirm-run': async () => { const run = confirmed; confirmed = null; if (run) { await run(); } if (modal.open && !confirmed) dismiss(); },
      'show-tools': (_, el) => pop(el.getAttribute('aria-label'), `<div class="tool-choices">${el.nextElementSibling.innerHTML}</div>`, 'tools-dialog'),
      'order-density': (_, el) => {
        app.ui.compactOrders = !app.ui.compactOrders;
        store(DENSITY_KEY, app.ui.compactOrders ? 'compact' : 'normal');
        el.setAttribute('aria-pressed',String(app.ui.compactOrders));
        host.querySelector('.order-book')?.classList.toggle('is-compact',app.ui.compactOrders);
      },
      'section-jump': (_, el) => {
        const target = document.getElementById(el.dataset.value);
        if (!target || !host.contains(target)) return;
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'start'});
      },
      menu: () => pop('Menu', menuBody(app), 'drawer'),
      quick: () => pop('Criar registo', quickBody(app), 'create-dialog'),
      account: () => pop('A minha conta', accountBody(app)),
      help: () => pop('Ajuda rápida', helpBody),
      'text-size': () => {
        app.ui.textSize = app.ui.textSize === 'large' ? 'normal' : 'large';
        document.documentElement.dataset.textSize = app.ui.textSize;
        store(TEXT_KEY, app.ui.textSize);
        const toggle = host.querySelector('.reading-toggle');
        if (toggle) {
          toggle.setAttribute('aria-pressed',String(app.ui.textSize==='large'));
          toggle.querySelector('b').textContent = app.ui.textSize==='large'?'A−':'A+';
        }
        toast(app.ui.textSize === 'large' ? 'Texto maior ativado.' : 'Tamanho de texto normal.');
      },
      'manage-account': () => { dismiss(); bridge.openAccount?.(); },
      'demo-info': () => {
        if (!app.demo) return;
        pop('Sobre a demonstração', '<p class="paragraph">Use apenas dados fictícios. Cada navegador tem a sua cópia. As alterações são processadas no servidor e guardadas neste navegador por até 30 dias desde a última gravação. Se limpar os dados do site, perde a cópia.</p><p class="paragraph">Pode testar encomendas, pagamentos manuais e orçamentos. As áreas de cliente funcionam em pré-visualização. Os convites, as ligações externas, os anexos e os processos agendados estão desativados.</p><div class="actions">'+button('close','Fechar','','secondary')+button('demo-reset','Repor exemplos','RotateCcw','secondary')+'</div>');
      },
      'demo-reset': () => {
        if (!app.demo) return;
        confirm({title:'Repor os exemplos?', text:'Todas as alterações da demonstração neste navegador serão substituídas por uma nova cópia.', label:'Repor exemplos',run:bridge.resetDemo});
      },
      'sign-out': () => {
        const leave = () => { forget(); dismiss(); bridge.signOut(); }, count = pending(app).length;
        return count ? confirm({title:'Sair com entregas por enviar?',text:`${count === 1 ? 'Há 1 entrega guardada' : `Há ${count} entregas guardadas`} neste dispositivo. Só seguem quando voltar a entrar aqui.`,label:'Sair',run:leave}) : leave();
      },
      collapse: () => { app.ui.collapsed = !app.ui.collapsed; store(MENU_KEY, app.ui.collapsed?'collapsed':''); render(); },
      theme: () => { setTheme(app.ui.theme==='dark'?'light':'dark'); if (modal.open && modal.classList.contains('drawer')) pop('Menu', menuBody(app), 'drawer'); render(); toast(app.ui.theme==='dark'?'Modo escuro ativo.':'Modo claro ativo.'); }
    };
  }
  const inside = el => host.contains(el) || modal.contains(el);
  on(document, 'click', event => {
    if (event.target.closest('.skip')) { event.preventDefault(); document.getElementById('main')?.focus(); return; }
    const el = event.target.closest('[data-act]');
    if (el && inside(el)) {
      event.preventDefault();
      const run = actions[el.dataset.act];
      if (el.closest('.tool-choices')) dismiss();
      if (run) Promise.resolve().then(() => run(app, el)).catch(error => report(error));
    } else if (event.target === modal) {
      const r = modal.getBoundingClientRect();
      if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) close();
    }
  });
  on(modal, 'cancel', event => { event.preventDefault(); if (!unsaved.resume()) close(); });
  on(document, 'submit', async event => {
    const form = event.target;
    if (!inside(form)) return;
    event.preventDefault();
    const run = forms[form.dataset.form || form.id];
    if (!run || form.getAttribute('aria-busy')==='true') return;
    const error = form.querySelector('.form-error');
    if (error) error.textContent = '';
    form.setAttribute('aria-busy', 'true');
    try { await run(app, form, Object.fromEntries(new FormData(form)), event.submitter); }
    catch (failure) { report(failure, form); }
    finally { form.removeAttribute('aria-busy'); }
  });
  on(document, 'change', event => {
    const el = event.target;
    if (!inside(el) || !el.dataset?.change) return;
    Promise.resolve().then(() => changes[el.dataset.change]?.(app, el)).catch(error => report(error));
  });
  on(document, 'input', event => {
    const el = event.target;
    if (!inside(el)) return;
    if (el.closest('dialog form[data-guard]')) dirty = true;
    if (el.dataset?.input) inputs[el.dataset.input]?.(app, el);
  });
  on(document, 'keydown', event => {
    if (event.key==='Escape' && modal.open && dirty && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      if (!event.repeat && !unsaved.resume()) close();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k' && app.session?.tenant) {
      event.preventDefault();
      if (!modal.open) actions.search(app);
    }
    overlays.keydown?.(app, event);
  });
  // A mesma navegação do navegador pode emitir popstate e hashchange.
  const followHistory = () => { if (location.hash !== routeHash) route(); };
  on(window, 'popstate', followHistory);
  on(window, 'hashchange', followHistory);
  on(document, 'visibilitychange', () => { if (!document.hidden) tick(); });
  // O que ficou por enviar segue assim que houver ligação.
  app.syncOffline = async () => {
    if (!app.session?.tenant) return;
    const result = await sync(app);
    if (!result) return;
    if (result.sent) toast(`${result.sent} ${result.sent === 1 ? 'entrega enviada' : 'entregas enviadas'}.`);
    if (result.failed.length) toast('Há entregas guardadas que o servidor não aceitou. Reveja-as em Entregas.');
    if (!modal.open) reload();
  };
  on(window, 'online', () => { app.syncOffline(); });
  function tick() {
    const latest = now();
    const rollover = latest.date !== app.clock.date;
    app.clock = latest;
    if (navigator.onLine !== false && pending(app).some(row => !row.error)) app.syncOffline();
    if (rollover && app.session?.tenant && !modal.open) reload();
  }
  const clockTimer = setInterval(tick, 30000);
  async function refreshAccess() {
    if (!app.session?.tenant || app.demo) return refreshNotifications();
    try {
      const latest=await api('/me');
      const signature=s=>JSON.stringify([s.tenant?.id,s.role_label,s.permissions,s.user?.location_ids,s.tenant?.member_access,s.user?.team_id]);
      if (signature(latest)!==signature(app.session)) {
        app.session=latest; app.cache={}; app.members=[]; app.teams=[]; app.notifications=[]; app.unread=0;
        if (modal.open) dismiss();
        if (latest.tenant) {await refreshWorkspace();route();} else render();
      }
      await refreshNotifications();
    } catch { /* a API continua a verificar permissões em cada pedido */ }
  }
  const notifyTimer = setInterval(refreshAccess, 60000);

  setTheme(app.ui.theme);
  document.documentElement.dataset.textSize = app.ui.textSize;
  (async () => {
    try {
      let away = null;
      try { await refreshSession(); }
      catch (error) {
        away = error.status === 0 && savedSession(app.demo ? '' : bridge.userId);
        if (!away) throw error;
        app.session = away; applyBrand();
      }
      if (alive) bootStep(3);
      if (away) { history.replaceState(null,'','#entregas/minhas'); return route(); }
      if (app.session.tenant) { await refreshWorkspace(); refreshNotifications(); }
      route(); app.syncOffline();
    } catch (error) {
      if (!alive) return;
      bootClose();
      host.innerHTML = `<div class="boot-error" role="alert" data-testid="boot-error"><p class="lockup"><img src="/assets/icone.svg" width="52" height="52" alt=""><img src="/assets/nome-claro.svg" width="90" height="38" alt=""></p><h1>Não foi possível abrir o Cais</h1><p>${html(error.message || 'Verifique a ligação à internet e tente de novo.')}</p>
        <div>${app.demo && error.status === 401 ? button('demo-reset','Repor exemplos','RotateCcw','primary') : ''}
        <button type="button" class="btn secondary" data-testid="boot-retry" onclick="location.reload()">Tentar novamente</button></div></div>`;
    }
  })();
  app.start = async () => { await refreshSession(); await refreshWorkspace(); refreshNotifications(); history.replaceState(null,'','#inicio'); route(); };

  return () => {
    alive = false;
    abort.abort();
    clearInterval(clockTimer); clearInterval(notifyTimer); clearTimeout(timer);
    if (modal.open) modal.close();
    modal.innerHTML = ''; toastBox.innerHTML = ''; toastBox.classList.remove('visible');
    document.getElementById('tenant-brand')?.remove();
    if (app.logo) URL.revokeObjectURL(app.logo);
    host.innerHTML = '';
  };
}
