// Estrutura comum: menu lateral, barra superior, barra móvel e diálogos de conta.
import {button, glyph, html, icon, tid} from './ui.js';
import {initials, ROLE_LABELS} from './model.js';

export const nav = {
  inicio:['Painel','LayoutGrid'], encomendas:['Encomendas','Package'], entregas:['Entregas','MapPin'], compras:['Encomendar para clientes','Truck'], clientes:['Clientes','Contact'],
  fornecedores:['Fornecedores','Building2'], produtos:['Produtos','Tag'], stock:['Stock','Box'], servicos:['Serviços','Wrench'], equipa:['Equipa','Users'],
  balcao:['Balcão','Store'], posvenda:['Pós-venda','LifeBuoy'], contas:['Contas','Wallet'], analise:['Análise','ChartNoAxesColumn'],
  pedidos:['Pedidos','Inbox'], seguimento:['Seguimento','Megaphone'],
  definicoes:['Definições','Settings']
};
const pagePermissions={inicio:'dashboard:read',encomendas:'order:read',entregas:'order:read',compras:'catalog:read',stock:'catalog:read',clientes:'catalog:read',fornecedores:'catalog:read',produtos:'catalog:read',servicos:'catalog:read',equipa:'team:read',balcao:'order:create',posvenda:'order:read',contas:'payment:manage',analise:'order:read',pedidos:'order:read',seguimento:'order:read'};
const strict={balcao:true,contas:true};
export const canPage=(app,key)=>strict[key.split('/')[0]]&&app.session&&!app.can(pagePermissions[key.split('/')[0]])?false:!app.session?.user?.custom_role_id||!pagePermissions[key.split('/')[0]]||app.can(pagePermissions[key.split('/')[0]]);
// Entre as páginas permitidas abre-se primeiro a de uso mais geral.
export const firstPage=app=>['inicio','encomendas','clientes',...Object.keys(nav)].find(key=>canPage(app,key))||'definicoes';
// No menu cabe o nome curto; o completo fica no título da página e nas leituras assistidas.
const short = {compras:'Encomendar'};
const active = on => on ? ' active' : '';

function sideMenu(app) {
  const {page, theme} = app.ui;
  const quotes = page === 'encomendas' && app.ui.params[0] === 'orcamentos';
  const link = key => {
    if (!canPage(app,key==='orcamentos'?'encomendas':key)) return '';
    const isQuote = key === 'orcamentos';
    const [title,ic] = isQuote ? ['Orçamentos','FileText'] : nav[key];
    const path = isQuote ? 'encomendas/orcamentos' : key;
    const selected = quotes ? isQuote : page===key || key==='compras' && page==='fornecedores';
    const count = key==='encomendas' && app.openCount ? `<b>${app.openCount>99?'99+':app.openCount}</b>` : '';
    return `<a class="nav-link${active(selected)}" href="#${path}" data-act="go" data-value="${path}" data-testid="nav-${key}" title="${title}" aria-label="${title}" ${selected?'aria-current="page"':''}>${icon(ic,20)}<span>${short[key]||title}</span>${count}</a>`;
  };
  const dark = theme==='dark';
  const group=(title,keys)=>{const links=keys.map(link).join('');return links?`<div class="group"><div class="section-label">${title}</div>${links}</div>`:'';};
  return `<nav class="links" aria-label="Navegação principal">
      ${group('Trabalho diário',['inicio','pedidos','balcao','encomendas','orcamentos','entregas'])}
      ${group('Clientes',['clientes','seguimento','contas','posvenda'])}
      ${group('Catálogo e stock',['produtos','servicos','stock','compras'])}
      ${group('Equipa e gestão',['analise','equipa'])}
      <div class="group utility">
        ${button('help','Ajuda','CircleHelp','nav-link','','','aria-label="Ajuda" title="Ajuda"')}
        ${button('theme',dark?'Modo claro':'Modo escuro',dark?'Sun':'Moon','nav-link theme-toggle','','',`aria-label="Modo escuro" title="Alternar tema" aria-pressed="${dark}"`)}
        ${link('definicoes')}
        ${button('sign-out',app.demo?'Sair da demonstração':'Terminar sessão','LogOut','nav-link','','','aria-label="Sair" title="Sair"')}
      </div>
    </nav>`;
}
function brand(app) {
  if (app.demo) return '<img src="/assets/icone.svg" width="36" height="36" alt=""><img class="wordmark" src="/assets/nome-claro.svg" width="62" height="26" alt="Cais">';
  const name = app.session.tenant.name;
  return app.logo ? `<img class="brand-logo" src="${app.logo}" alt="${html(name)}">` :
    `<img src="/assets/icone.svg" width="36" height="36" alt=""><span class="brand-name">${html(name)}<small>Cais · Gestão de encomendas</small></span>`;
}
export function mobileBar(app) {
  const items = [['inicio','Painel','LayoutGrid'],['encomendas','Encomendas','Package'],['add'],['clientes','Clientes','Contact'],['menu','Menu','Menu']];
  if (!['order:create','catalog:write','customer:create'].some(key=>app.can(key))) items.splice(2,1);
  const allowed=items.filter(([key])=>canPage(app,key));
  const listed = allowed.map(item=>item[0]);
  return `<nav class="mobile${allowed.length===4?' without-create':''}" ${allowed.length!==items.length?`style="grid-template-columns:repeat(${allowed.length},minmax(0,1fr))"`:''} aria-label="Acessos principais">${allowed.map(([key,name,ic])=>{
    if (key==='add') return glyph('quick','Criar registo','Plus','fab');
    const current = app.ui.page===key;
    const selected = current || (key==='menu' && !listed.includes(app.ui.page));
    return `<button class="mobile-link${active(selected)}" data-act="${key==='menu'?'menu':'go'}" data-value="${key}" data-testid="mobile-${key}" ${current?'aria-current="page"':''}>${icon(ic,22)}${name}</button>`;
  }).join('')}</nav>`;
}
export const bell = count =>
  `<button class="icon-btn bell" data-act="notifications" data-testid="notifications-button" aria-label="Notificações (${count} por ler)">${icon('Bell',22)}${count?`<i data-testid="notifications-count">${count>99?'99+':count}</i>`:''}</button>`;

export function menuBody(app) {
  return `<button class="menu-search" data-act="search" data-testid="menu-search">${icon('Search')}Pesquisar encomendas, clientes…</button>${sideMenu(app).replaceAll('data-testid="','data-testid="drawer-')}`;
}
export function shell(app, body) {
  const {user, tenant, role} = app.session;
  const title = app.ui.page === 'encomendas' && app.ui.params[0] === 'orcamentos' ? 'Orçamentos' : nav[app.ui.page][0];
  return `<div class="workspace${app.ui.collapsed?' collapsed':''}">
    <aside class="sidebar">
      <a class="brand" href="#inicio" data-act="go" data-value="inicio" data-testid="brand-link" aria-label="${html(tenant.name)} · Painel">${brand(app)}</a>
      ${sideMenu(app)}
    </aside>
    <div class="workspace-main">
      <header class="topbar">
        <div class="top-left">
          ${glyph('collapse',app.ui.collapsed?'Expandir menu':'Recolher menu','PanelLeft','collapse')}
          <span class="divider"></span>
          <div class="location"><a href="#inicio" data-act="go" data-value="inicio" data-testid="breadcrumb-home">${icon('Building2',19)}${html(tenant.name)}</a>${icon('ChevronRight',15)}<strong data-testid="breadcrumb-current">${title}</strong></div>
          <a class="mobile-home" href="#inicio" data-act="go" data-value="inicio" data-testid="mobile-home" aria-label="${html(tenant.name)} · Painel">${brand(app)}</a>
          ${app.demo ? `<button type="button" class="demo-badge" data-act="demo-info" data-testid="demo-banner" aria-label="Demonstração com dados fictícios. Opções"><span>Dados fictícios</span>${icon('ChevronDown',14)}</button>` : ''}
        </div>
        <div class="tools">
          <button class="search" data-act="search" data-testid="search-button" aria-label="Pesquisar">${icon('Search',19)}<span>Pesquisar no Cais</span><kbd>Ctrl K</kbd></button>
          <button class="reading-toggle" type="button" data-act="text-size" data-testid="text-size-button" aria-label="Texto maior" title="Aumentar ou repor o tamanho do texto" aria-pressed="${app.ui.textSize === 'large'}"><b aria-hidden="true">A${app.ui.textSize === 'large' ? '−' : '+'}</b><span>Texto</span></button>
          ${glyph('help','Ajuda rápida','CircleHelp','header-help','header')}
          ${bell(app.unread)}
          <span class="divider"></span>
          <button class="profile" title="A minha conta" data-act="account" data-testid="account-button" aria-label="A minha conta">
            <span class="avatar">${html(initials(user.name))}</span><span class="identity"><strong>${html(user.name)}</strong><small>${html(app.session.role_label||ROLE_LABELS[role])}</small></span>${icon('ChevronDown',16)}
          </button>
        </div>
      </header>
      <main id="main" data-page="${app.ui.page}" tabindex="-1">${body}</main>
    </div>${mobileBar(app)}</div>`;
}
export function dialogFrame(title, body) {
  return `<div class="modal-head"><h2 id="modal-heading" data-testid="modal-title">${html(title)}</h2>${glyph('close','Fechar','X')}</div>
    <div class="discard" hidden><span id="discard-question">Sair sem guardar as alterações?</span><div class="actions">${button('stay','Continuar a editar','','secondary','','','aria-describedby="discard-question"')+button('discard','Sair','','primary','','','aria-describedby="discard-question"')}</div></div>
    <div class="modal-body">${body}</div>`;
}
export function accountBody(app) {
  const {user, tenant, role} = app.session;
  return `<div class="account-card"><span class="avatar">${html(initials(user.name))}</span>
      <div><strong data-testid="account-name">${html(user.name)}</strong><small data-testid="account-email">${html(user.email)}</small>
      <small>${html(app.session.role_label||ROLE_LABELS[role])} · ${html(tenant.name)}</small></div></div>
    <div class="quick menu-quick">
      ${button('go','Preferências e notificações','Settings','quick-btn neutral','definicoes/conta')}
      ${app.demo ? button('demo-info','Opções da demonstração','Layers','quick-btn neutral') : button('manage-account','Email, palavra-passe e segurança','Shield','quick-btn neutral')}
      ${button('sign-out',app.demo?'Sair da demonstração':'Terminar sessão','LogOut','quick-btn red','','account')}
    </div>`;
}
export function quickBody(app) {
  const operation = app.can('order:create') ? `<div class="make-docs">
    <button type="button" class="make-order" data-act="order-new" data-testid="order-new-quick">
      ${icon('Package',24)}<strong>Nova encomenda</strong>${icon('ArrowUpRight',17)}
    </button>
    <button type="button" data-act="quote-new" data-testid="quote-new-quick">
      ${icon('FileText',24)}<strong>Novo orçamento</strong>${icon('ArrowUpRight',17)}
    </button>
    <button type="button" data-act="go" data-value="balcao" data-testid="sale-quick">
      ${icon('Store',24)}<strong>Venda ao balcão</strong>${icon('ArrowUpRight',17)}
    </button>
    <button type="button" data-act="request-new" data-testid="request-new-quick">
      ${icon('Inbox',24)}<strong>Pedido de cliente</strong>${icon('ArrowUpRight',17)}
    </button>
  </div>` : '';
  const row = (key,title,ic) => `<button type="button" data-act="catalog-new" data-value="${key}" data-testid="catalog-new-${key}-quick">
    ${icon(ic,19)}<strong>${title}</strong>${icon('ChevronRight',16)}</button>`;
  const records = (app.can('customer:create') ? row('clientes','Novo cliente','Contact') : '') +
    (app.can('catalog:write') ? row('fornecedores','Novo fornecedor','Truck') + row('produtos','Novo produto','Tag') + row('servicos','Novo serviço','Wrench') : '');
  return operation + (records ? `<div class="make-records">${records}</div>` : '');
}
export const helpBody = `<div class="help">
  <h3 data-testid="help-priorities-title">Saiba o que tratar primeiro</h3><p data-testid="help-priorities-copy">No painel, escolha um dia da agenda para ver as entregas e os levantamentos. Em «A tratar» encontra pedidos sem atividade, sem responsável ou sem prazo.</p>
  <h3 data-testid="help-orders-title">Crie e acompanhe um pedido</h3><p data-testid="help-orders-copy">Escolha «Nova encomenda» e leia o EAN ou procure cada artigo na tabela. O total é a soma dos artigos. Na ficha, consulte a próxima ação, atualize o estado ou acrescente uma nota. As ações disponíveis respeitam as suas permissões.</p>
  <h3 data-testid="help-search-title">Encontre o que procura</h3><p data-testid="help-search-copy">A pesquisa no topo encontra números, títulos, clientes e referências. Na lista de encomendas, combine os filtros de prazo, estado e responsável. A vista compacta permite comparar mais pedidos de uma só vez.</p>
  <h3 data-testid="help-team-title">Trabalhe com a equipa</h3><p data-testid="help-team-copy">O administrador cria o convite na página Equipa. A pessoa entra com o email indicado e aceita-o no Cais. As notificações ficam na aplicação.</p>
  <h3 data-testid="help-reading-title">Leia com mais conforto</h3><p data-testid="help-reading-copy">Use «A+» para aumentar o texto e escolha o modo claro ou escuro no menu. No telemóvel, a barra inferior dá acesso às áreas principais; «Menu» mostra as restantes.</p>
  <h3 data-testid="help-export-title">Leve os dados consigo</h3><p data-testid="help-export-copy">Quando tem permissão, pode exportar listas para CSV através de «Mais» ou do botão de exportação. A exportação de encomendas respeita os filtros selecionados.</p>
</div>`;
export {tid};
