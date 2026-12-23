import {actionTone,submitTone} from './action-colors.js';

// Componentes partilhados por todas as páginas.
export const html = str => String(str??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const icon = (name,size=20) => `<svg class="icon" aria-hidden="true" width="${size}" height="${size}"><use href="#i-${name === 'SquarePen' ? 'SquarePen' : name}"/></svg>`;
const slug = value => String(value??'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
// Identificador estável para testes: ação, valor e registo.
export const tid = (...parts) => parts.map(slug).filter(Boolean).join('-');
export function button(act,title,ic='',style='secondary',value='',id='',attrs='') {
  const tone=actionTone(act,value);
  return `<button type="button" class="btn ${style}" data-act="${act}"${tone?` data-action-tone="${tone}"`:''} data-value="${html(value)}" data-id="${html(id)}" data-testid="${tid(act,value,id)}" ${attrs}>${ic?icon(ic):''}${html(title)}</button>`;
}
export const glyph = (act,title,ic,style='',id='',value='') =>
  button(act,'',ic,'icon-btn '+style,value,id,`aria-label="${html(title)}" title="${html(title)}"`);
export const badge = (text,tone='neutral',dot=true) => `<span class="badge ${tone}">${dot?'<i></i>':''}${html(text)}</span>`;
export const options = (list,value) => list.map(([val,text])=>
  `<option value="${html(val)}" ${String(value??'')===String(val)?'selected':''}>${html(text)}</option>`).join('');
export const select = (name,title,entries,value,attrs='') =>
  `<label>${title}<span class="select"><select name="${name}" data-testid="${tid('select',name)}" ${attrs}>${options(entries,value)}</select>${icon('ChevronDown',16)}</span></label>`;
export const field = (name,title,value='',attrs='') =>
  `<label>${title}<input name="${name}" value="${html(value)}" data-testid="${tid('input',name)}" ${attrs}></label>`;
export const cardTitle = (text,right='') => `<div class="card-title"><h2>${text}</h2>${right}</div>`;
const headingContext = {
  Encomendas: ['Package','Trabalho diário'], Orçamentos: ['FileText','Trabalho diário'], Entregas: ['MapPin','Trabalho diário'], Balcão: ['Store','Trabalho diário'],
  Pedidos: ['Inbox','Trabalho diário'], Seguimento: ['Megaphone','Clientes'], Contas: ['Wallet','Clientes'], 'Pós-venda': ['LifeBuoy','Clientes'], 'Encomendar para clientes': ['Truck','Catálogo e stock'], Stock: ['Box','Catálogo e stock'], Análise: ['ChartNoAxesColumn','Equipa e gestão'],
  Clientes: ['Contact','Clientes'], Fornecedores: ['Building2','Catálogo e stock'], Produtos: ['Tag','Catálogo e stock'],
  Equipa: ['Users','Equipa e gestão'], Definições: ['Settings','Equipa e gestão']
};
export function pageHeading(title, note='', actions='', options={}) {
  const section=options.section || title;
  const context=options.noContext ? null : Object.hasOwn(headingContext,section) ? headingContext[section] : null;
  const scene=section.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  return `<header class="page-heading editorial-heading hierarchy-heading ${html(options.variant || '')}"${options.plain?'':` data-scene="${html(scene)}"`}>
    <div class="page-title">
      ${context?`<span class="expedition-kicker" data-testid="page-eyebrow">${icon(context[0],14)}${context[1]}</span>`:''}
      <h1 data-testid="page-title">${html(title)}${options.accent ? ` <span aria-hidden="true">·</span> <b>${html(options.accent)}</b>` : ''}</h1>
      ${note?`<p data-testid="page-description">${html(note)}</p>`:''}
      ${options.meta || ''}
    </div>
    ${actions?`<div class="heading-actions">${actions}</div>`:''}
    ${options.rail || ''}
  </header>`;
}
export const segments = (label,act,current,items) =>
  `<div class="segments" role="group" aria-label="${label}">${items.map(([value,title,ic])=>
    button(act,title,ic,'segment'+(value===current?' active':''),value,'',`aria-pressed="${value===current}"`)).join('')}</div>`;
export const loading = () => `<section class="loading-card" role="status" data-testid="loading">
  <span class="sr-only">A carregar…</span>
  <div class="bone-head" aria-hidden="true"><i></i><i></i><i></i></div>
  <div class="bone-list" aria-hidden="true">${'<div><i></i><span><i></i><i></i></span><i></i></div>'.repeat(5)}</div>
</section>`;
export const submit = (title,ic='Check',testid='form-submit') => {
  const tone=submitTone(testid);
  return `<button class="btn primary" type="submit" data-testid="${testid}"${tone?` data-action-tone="${tone}"`:''}>${ic?icon(ic):''}${html(title)}</button>`;
};
export function empty(ic,title,text,cta='') {
  return `<div class="empty"><span class="empty-icon">${icon(ic,32)}</span><h3>${html(title)}</h3><p>${html(text)}</p>${cta}</div>`;
}

// Os atributos e variantes são definidos pelas vistas. Os dados são sempre texto.
export function metric(title,ic,value,tone,attrs,suffix='',extra='') {
  return `<button type="button" class="metric ${tone}${String(value).length+suffix.length>5?' dense':''}" ${attrs}>
    <span class="stat-label">${html(title)}</span>${icon(ic,19)}
    <strong>${html(value)}${suffix?`<small>${html(suffix)}</small>`:''}</strong>
    ${extra?`<span class="percentage">${html(extra)}</span>`:''}
  </button>`;
}

// A percentagem é legível mesmo sem ver a cor ou o arco.
export function dial({percent}) {
  return `<span class="dial"><svg viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="32" r="28"/>
    <circle cx="32" cy="32" r="28" pathLength="100" stroke-dasharray="${percent} 100"/>
  </svg><strong>${percent}%</strong></span>`;
}

// No Android o teclado e o zoom podem reduzir só a janela visual.
export function positionPopup(trigger,panel,kind) {
  const box=trigger.getBoundingClientRect();
  const viewport=window.visualViewport;
  const left=(viewport?.offsetLeft||0)+8, top=(viewport?.offsetTop||0)+8;
  const width=(viewport?.width||window.innerWidth)-16, height=(viewport?.height||window.innerHeight)-16;
  const picker=kind==='picker';
  const w=Math.min(width,picker?340:kind==='finder'?460:Math.max(kind==='products'?340:200,box.width));
  panel.style.width=w+'px';
  panel.style.left=Math.max(left,Math.min(box.left,left+width-w))+'px';
  const below=top+height-box.bottom-6,above=box.top-6-top;
  const side=Math.max(above,below);
  // Um calendário pode ocupar o centro. Uma lista curta fica junto ao campo.
  panel.style.maxHeight=(picker?height:Math.min(height,kind==='finder'?420:320,side<100?height:side))+'px';
  const need=panel.offsetHeight;
  const y=below>=need?box.bottom+6:above>=need?box.top-6-need:top+(height-need)/2;
  panel.style.top=Math.max(top,Math.min(y,top+height-need))+'px';
}

export function onViewportChange(reposition) {
  window.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('resize',reposition);
  window.visualViewport?.addEventListener('scroll',reposition);
}

// Ferramentas secundárias abrem no diálogo comum. A lista mantém as permissões da vista.
export function moreActions(contents, title = 'Mais ações') {
  if (!contents) return '';
  return `<span class="action-menu">${button('show-tools','Mais','Ellipsis','secondary tools-trigger','','',`title="${html(title)}" aria-label="${html(title)}" aria-haspopup="dialog"`)}<template>${contents}</template></span>`;
}

export function createButton(action, noun, item = '') {
  const title = `${['encomenda','compra'].includes(noun) ? 'Nova' : 'Novo'} ${noun}`;
  return `<button type="button" class="btn primary create-record" data-act="${action}" data-value="${html(item)}" data-testid="${tid(action,item)}" aria-label="${title}">${icon('Plus')}<span>${title.split(' ')[0]}<span class="create-noun"> ${noun}</span></span></button>`;
}

export function searchBox(label, value, placeholder, id) {
  return `<div class="record-search" role="search" aria-label="${html(label)}">
    <input type="search" name="q" aria-label="${html(label)}" data-testid="input-q" value="${html(value)}" placeholder="${html(placeholder)}" maxlength="120" enterkeyhint="search">
    <button class="btn search-send" type="submit" data-testid="${id}" aria-label="${html(label)}">${icon('Search')}</button>
  </div>`;
}
