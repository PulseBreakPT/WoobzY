import {contactFactValue} from './order-customer-contact.js';
import {api, download, query} from '../api.js';
import {button, field, glyph, html, icon, select, createButton, searchBox, pageHeading} from '../ui.js';
import {changeContactHistoryView,customerContactHistory} from './customer-contact-history.js';
import {dateTime, fold, initials, money} from '../model.js';
import {findByCode} from './order-item-table.js';
import {productFacts} from './ean-link.js';
import {cameraAvailable, openScanner} from '../scanner.js';
import {entryActions, entryChanges, openEntries, saveEntries} from './catalog-table.js';
import {customerSummary, extraFields, extraPayload, mergeForm, priceHistory} from './catalog-fields.js';
import {buyTabs, cents, moneyField, repeat, readRepeat} from './kit.js';
import {customerTools} from './customer-tools.js';
import {openOrderEditor} from './order-editor.js';
import {blankChoice, checkbox, form, pager, recordList, textarea, textField} from './shared.js';

const specs = {
  clientes: {kind: 'customers', title: 'Clientes', singular: 'cliente', icon: 'Contact', create: 'customer:create'},
  fornecedores: {kind: 'suppliers', title: 'Fornecedores', singular: 'fornecedor', icon: 'Truck', create: 'catalog:write'},
  produtos: {kind: 'products', title: 'Produtos', singular: 'produto', icon: 'Tag', create: 'catalog:write', type: 'product'},
  servicos: {kind: 'products', title: 'Serviços', singular: 'serviço', icon: 'Wrench', create: 'catalog:write', type: 'service'}
};
const descriptions = {
  clientes: 'Contactos, moradas e encomendas de cada cliente.',
  fornecedores: 'Contactos, encomendas e pontualidade de cada fornecedor.',
  produtos: 'Os artigos que vende, com referência, categoria e preço.',
  servicos: 'O trabalho que vende, sem stock nem receção de fornecedor.'
};
const state = (app, key) => (app.catalog ??= {})[key] ??= {q: '', offset: 0, items: [], total: 0};
const MAX_CONTACTS = 20;
const contactFields = row => `<div class="form-grid">${field('email','Email',row.email,'type="email" maxlength="120" autocomplete="email"')}${field('phone','Telemóvel / telefone',row.phone,'type="tel" maxlength="32" autocomplete="tel"')}</div>`;

export function namedContact(row,index,writable=true,company=false) {
  return `<fieldset data-named-contact="${index}"><legend>Contacto adicional</legend><div class="form-grid">
    ${textField('extra_'+index+'_name','Nome do contacto',row.name,120,true)}
    ${field('extra_'+index+'_email','Email',row.email,'type="email" maxlength="120"')}
    ${field('extra_'+index+'_phone','Telemóvel / telefone',row.phone,'type="tel" maxlength="32"')}
    </div>${company ? `<div class="form-grid contact-powers">${textField('extra_'+index+'_role','Função',row.role,60)}${moneyField('extra_'+index+'_limit','Limite por encomenda (€)',row.limit_cents)}</div>${checkbox('extra_'+index+'_orders','Pode pedir em nome da empresa',row.orders !== false)}${checkbox('extra_'+index+'_approves','Autoriza as encomendas dos outros',row.approves)}` : ''}${writable ? button('catalog-contact-remove','Remover contacto','X','text-btn') : ''}</fieldset>`;
}

function namedContacts(row,writable,enabled,company=false) {
  const entries = Array.isArray(row.contacts) ? row.contacts.slice(0,MAX_CONTACTS) : [];
  return `<fieldset data-company-contacts ${enabled?'':'hidden disabled'}><legend>Contactos adicionais</legend>
    <div data-contact-list data-next="${entries.length}">${entries.map((person,index)=>namedContact(person,index,writable,company)).join('')}</div>
    ${writable?button('catalog-contact-add','Adicionar contacto','Plus','secondary','','',entries.length===MAX_CONTACTS?'disabled':''):''}</fieldset>`;
}

function clientFields(row,writable) {
  const company=row.is_company===true, legacy=row.id && typeof row.is_company!=='boolean';
  const kind=company?'yes':legacy?'unknown':'no';
  const types=[['no','Não, particular'],['yes','Sim, empresa'],...(legacy?[['unknown','Por definir']]:[])];
  return `<input type="hidden" name="name" value="${html(row.name)}">
    ${legacy?`<p><strong>Nome registado:</strong> ${html(row.name)}</p>`:''}
    <fieldset class="choice-row"><legend>Cliente empresa?</legend>${types.map(([key,title])=>`<label class="check-line"><input type="radio" name="company_type" value="${key}" ${kind===key?'checked':''} data-change="catalog-customer-kind">${title}</label>`).join('')}</fieldset>
    <div class="form-grid">${textField('first_name','Primeiro nome',row.first_name,120)}${textField('last_name','Último nome',row.last_name,120)}</div>
    <fieldset data-company-fields ${company?'':'hidden disabled'}><legend>Empresa</legend>${textField('company_name','Nome da empresa',row.company_name,120,true)}</fieldset>
    <fieldset><legend>Contacto principal</legend>${contactFields(row)}</fieldset>${namedContacts(row,writable,company,true)}`;
}

export function catalogueContactPayload(form,data,kind) {
  const payload=Object.fromEntries(Object.entries(data).filter(([key])=>key!=='company_type'&&!key.startsWith('extra_')&&!key.startsWith('x_')));
  if (kind==='customers' && ['yes','no'].includes(data.company_type)) payload.is_company=data.company_type==='yes';
  if (kind==='customers' && !payload.is_company && ![payload.name,payload.first_name,payload.last_name].some(v=>v?.trim()))
    throw new Error('Indique o nome do cliente.');
  const entries=Array.from(form.querySelectorAll('[data-named-contact]'));
  payload.contacts=(kind==='suppliers'||payload.is_company===true) ? entries.map(row=>{
    const prefix='extra_'+row.dataset.namedContact+'_';
    const record=Object.fromEntries(['name','email','phone'].map(key=>[key,String(data[prefix+key]||'').trim()]));
    if (!record.name || !(record.email || record.phone)) throw new Error('Indique o nome e um contacto (email ou telefone) em cada linha.');
    if (kind==='customers') Object.assign(record,{role:String(data[prefix+'role']||'').trim(),limit_cents:cents(data[prefix+'limit'],'Limite por encomenda'),orders:data[prefix+'orders']==='on',approves:data[prefix+'approves']==='on'});
    return record;
  }) : [];
  return payload;
}

async function editor(app, page, id = '') {
  const spec = specs[page], row = state(app, page).items.find(r => r.id === id) || {};
  if (id && !row.id) throw new Error('Registo não encontrado nesta página.');
  const writable = id ? app.can('catalog:write') : app.can(spec.create);
  const [suppliers,products,categories,summary] = await Promise.all([page==='produtos'?app.lookup('suppliers'):[],['produtos','clientes'].includes(page)?app.lookup('products'):[],
    page==='produtos'||page==='servicos'?api('/product-categories').then(d=>d.items.map(c=>c.name),()=>[]):[],page==='clientes'&&id?api('/customers/'+encodeURIComponent(id)+'/summary').catch(()=>null):null]);
  let content = page==='clientes' ? clientFields(row,writable) : textField('name', page==='fornecedores'?'Nome da empresa':'Nome', row.name, 120, true);
  if (page === 'servicos') content += `<div class="form-grid">${field('ean13','EAN',row.ean13,'inputmode="numeric" pattern="[0-9]{13}" maxlength="13" placeholder="Automático"')}${textField('sku','Referência',row.sku,40)}${textField('unit','Unidade',row.unit,20)}${field('price','PVP (€)',row.price ?? 0,'type="number" min="0" step="0.01" max="1000000000"')}</div>`;
  else if (page === 'produtos') {
    content += `<div class="form-grid">${textField('sku', 'SKU / referência', row.sku, 40)}${field('ean13','EAN',row.ean13,'placeholder="Automático" inputmode="numeric" pattern="[0-9]{13}" maxlength="13"')}${textField('unit', 'Unidade', row.unit, 20)}${field('price', 'Preço (€)', row.price ?? 0, 'type="number" min="0" step="0.01" max="1000000000"')}${select('supplier_id', 'Fornecedor', blankChoice(suppliers), row.supplier_id)}</div>`;
  } else {
    if (page==='fornecedores') content += `<fieldset><legend>Contacto geral</legend>${textField('contact_person','Nome da pessoa de contacto',row.contact_person,80)}${contactFields(row)}</fieldset>${namedContacts(row,writable,true)}`;
    content += `<div class="form-grid">${textField('tax_id','NIF',row.tax_id,20)}${page==='clientes'&&(row.addresses?.length||row.address) ? '' : textField('address','Morada',row.address,200)}</div>`;
  }
  if (spec.kind === 'products') content += repeat('x_codes','Outros EAN deste artigo',[{key:'code',label:'EAN',max:13,placeholder:'13 algarismos'}],(row.codes || []).map(code => ({code})),{add:'Adicionar EAN',limit:20,help:'Quando a embalagem muda ou o fornecedor usa outro código. Qualquer um deles encontra este artigo.'})
    .replace('</fieldset>',(cameraAvailable() && writable ? button('catalog-scan','Ler com a câmara','ScanBarcode','secondary') : '') + '</fieldset>');
  content += extraFields(app,page,row,{suppliers,customers:page==='clientes'?await app.lookup('customers'):[],products:products.filter(p=>p.type!=='service'),categories}) + textarea('notes', 'Notas', row.notes, 1000);
  app.catalogEditor = {page, id,row,version:row.updated_at ?? null};
  if (summary) content = customerSummary(app,row,summary,customerTools(app,row)) + content;
  const extra=[];
  if (id && writable) extra.push(button('catalog-archive',row.archived||row.discontinued?'Reativar':page==='produtos'||page==='servicos'?'Descontinuar':'Arquivar','Box','secondary',page,id));
  if (page==='clientes' && id && app.can('catalog:delete')) extra.push(button('catalog-merge','Juntar repetido','Users','secondary','',id));
  if (spec.kind==='products' && id && writable) extra.push(button('catalog-price-history','Histórico de preços','History','secondary','',id));
  if (page==='clientes' && id && app.can('payment:manage') && app.can('order:read')) content+=button('catalog-debt','Ver saldo por receber','FileText','secondary','clientes',id);
  if (page==='clientes' && id && app.can('catalog:write')) content+=button('consent-open','Consentimentos','ShieldCheck','secondary',id);
  if (page==='clientes' && id && app.can('catalog:export')) content+=button('privacy-export','Exportar dados do cliente','Download','secondary',id);
  if (page==='clientes' && id && app.can('order:read')) content+=button('client-area','Área do cliente','Eye','secondary','customer',id);
  if (page==='clientes' && id && app.can('settings:manage') && !row.anonymised_at) extra.push(button('customer-forget','Apagar dados pessoais','Trash2','secondary','',id));
  if (extra.length) content+=`<div class="heading-actions sheet-actions">${extra.join('')}</div>`;
  app.pop(`${id ? 'Ficha de' : 'Novo'} ${spec.singular}`, writable ? form('catalog-save', content) : `<fieldset disabled>${content}</fieldset>`,'record-dialog');
}
function additionalContacts(row) {
  return Array.isArray(row?.contacts) ? row.contacts.filter(c=>c?.name && (c.email||c.phone)).slice(0,20) : [];
}

export function matchingNamedContacts(row,query='') {
  const criteria=String(query||'').trim();
  if (!criteria || /^pt[ .-]*[0-9]/i.test(criteria)) return [];
  const tokens=fold(criteria).split(/\s+/).filter(Boolean).slice(0,8);
  const number=/^\+?[0-9(][0-9 \t().-]*$/.test(criteria) ? criteria.replace(/\D/g,'') : '';
  return additionalContacts(row).filter(entry=>{
    if (number.length>=6 && number.length<=15) return String(entry.phone||'').replace(/\D/g,'').includes(number);
    const contact=fold([entry.name,entry.email,entry.phone].filter(Boolean).join(' '));
    return tokens.length>0 && tokens.every(token=>contact.includes(token));
  });
}

export function contactDirectory(row,page,query='') {
  const principal=page==='fornecedores' ? 'Contacto geral' : 'Contacto principal';
  const person=page==='fornecedores' ? row.contact_person : [row.first_name,row.last_name].filter(Boolean).join(' ');
  const card=(entry,title='')=>`<div class="record-row"><div class="record-main">
    ${title?`<small>${title}</small>`:''}<strong>${html(entry.name || principal)}</strong>
    <div class="heading-actions">${entry.phone?contactFactValue('Telemóvel',entry.phone):''}
    ${entry.email?contactFactValue('Email',entry.email):''}</div></div></div>`;
  const contacts=additionalContacts(row), matches=matchingNamedContacts(row,query);
  const other=contacts.filter(entry=>!matches.includes(entry));
  return `<div data-testid="catalog-directory-contacts"><p class="state-caption"><b>${html(row.name)}</b></p>
    ${matches.length?`<h3>Contactos encontrados na pesquisa</h3>${recordList(matches,entry=>card(entry),'contactos encontrados')}`:''}
    ${row.email||row.phone?card({name:person,phone:row.phone,email:row.email},person?principal:''):''}
    ${other.length||!matches.length?`<h3>${matches.length?'Outros contactos adicionais':'Contactos adicionais'}</h3>${recordList(other,entry=>card(entry),'contactos adicionais')}`:''}
    <p class="field-help">O telefone e o email abrem a aplicação do dispositivo. Não é feita nenhuma chamada nem enviado um email automaticamente.</p></div>`;
}

// Quantas encomendas estão em curso lê-se na lista, sem abrir cada cliente.
const openOrders = row => row.open_orders
  ? `<b class="open-count" data-ink="${row.late_orders ? 'red' : 'neutral'}">${row.open_orders}</b><span>em aberto${row.late_orders ? `<small>${row.late_orders} em atraso</small>` : ''}</span>`
  : '<span class="open-none">Sem abertas</span>';

function rowActions(app,page,row) {
  const links = [];
  if (page==='produtos' && app.session.tenant.shared_inventory===true) links.push(button('stock-product','Stock','Package','catalog-orders','',row.id));
  if (app.can('order:read') && specs[page].kind!=='products') {
    const title = html('Ver encomendas de '+row.name);
    links.push(`<button type="button" class="catalog-orders" data-act="catalog-orders" data-value="${page}"
      data-id="${html(row.id)}" data-testid="catalog-orders-${html(row.id)}" title="${title}" aria-label="${title}">
      ${Number.isInteger(row.open_orders) ? openOrders(row) : `${icon('Package',18)}<span>Encomendas</span>${icon('ArrowUpRight',15)}`}</button>`);
  }
  if (page==='clientes' && app.can('order:read') && app.can('catalog:read')) {
    const label='Histórico de contactos de '+row.name;
    links.push(button('customer-contact-history','', 'Phone','icon-btn',row.id,'',
      `aria-label="${html(label)}" title="${html(label)}" aria-haspopup="dialog"`));
  }
  if (page==='fornecedores' && app.can('catalog:read')) {
    const label=html('Desempenho de '+row.name);
    links.push(`<button type="button" class="catalog-orders" data-act="supplier-performance"
      data-value="${html(row.id)}" data-testid="supplier-performance-${html(row.id)}" title="${label}" aria-label="${label}" aria-haspopup="dialog">
      ${icon('ChartBar',18)}<span>Desempenho</span>${icon('ArrowUpRight',15)}</button>`);
  }
  if (specs[page].kind!=='products' && app.can('catalog:read') && additionalContacts(row).length) {
    const found=matchingNamedContacts(row,state(app,page).q).length;
    const label='Contactos de '+row.name+(found?' · '+found+(found===1?' contacto encontrado':' contactos encontrados'):'');
    links.push(button('catalog-directory-contacts',found?String(found):'','Contact',found?'catalog-orders':'icon-btn',page,row.id,
      `aria-label="${html(label)}" title="${html(label)}" aria-haspopup="dialog"`));
  }
  if (app.can('catalog:delete')) links.push(glyph('catalog-delete','Eliminar registo','Trash2','catalog-remove',row.id,page));
  return links.length ? `<div class="catalog-links">${links.join('')}</div>` : '';
}

export function supplierPerformance(name, d, supplierId='') {
  const count = v => Number.isSafeInteger(v) && v>=0 ? v : 0;
  const completed=count(d.lead_sample), withDue=count(d.sample), late=Math.min(count(d.late),withDue);
  const number=v=>v.toLocaleString('pt-PT',{maximumFractionDigits:1});
  const days=v=>Number.isFinite(v) && v>=0 ? number(v)+' dias' : 'Sem dados';
  const stats=[
    ['Tempo médio até à receção completa',days(completed && Number.isFinite(d.lead_days_total)?d.lead_days_total/completed:null)],
    ['Mediana até à receção completa',days(completed?d.lead_median_days:null)],
    ['Cumprimento do prazo',withDue ? number((withDue-late)*100/withDue)+'% · '+(withDue-late)+' de '+withDue+' a tempo' : 'Sem prazo registado'],
    ['Receções fora do prazo',withDue ? String(late) : 'Sem prazo registado']
  ];
  const coverage=d.complete_dated_lines;
  if (Number.isSafeInteger(coverage) && coverage > 0 && coverage >= withDue) {
    stats.push(['Cobertura dos prazos',withDue+' de '+coverage+' linhas recebidas com prazo registado']);
  }
  const pending=d.pending_receipts, lines=count(pending?.lines);
  return `<div data-testid="supplier-performance-dialog"><p class="state-caption"><b>${html(name)}</b></p>
  ${pending?`<h3>Receções pendentes</h3><dl class="detail-grid">
    <div><dt>Linhas por receber</dt><dd>${lines}</dd></div>
    <div><dt>Já fora do prazo</dt><dd>${Math.min(lines,count(pending.late))}</dd></div>
    <div><dt>Sem prazo registado</dt><dd>${Math.min(lines,count(pending.without_date))}</dd></div></dl>
    <p class="field-help">Inclui receções parciais em encomendas em aberto. Um artigo previsto para hoje ainda não está em atraso.</p>
    ${supplierId&&lines?button('catalog-orders','Ver encomendas em aberto','ArrowUpRight','secondary','fornecedores',supplierId,'data-period="open"'):''}
    <h3>Histórico de receções completas</h3>`:''}
  <dl class="detail-grid">${stats.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
  <p>${completed ? 'Prazos de entrega calculados desde a criação da encomenda: '+completed+(completed===1?' receção completa.':' receções completas.') : 'Ainda não há receções completas com datas válidas para calcular o tempo de entrega.'} ${d.limited ? 'Consulta limitada às 1 000 encomendas recentes a que tem acesso. ' : ''}As métricas contam linhas recebidas na totalidade, não encomendas. Os prazos em falta não contam como cumpridos ou atrasados.</p></div>`;
}

function makePage(page) {
  const spec = specs[page], priced = spec.kind === 'products';
  return {
    async load(app, current) {
      const list = state(app, page);
      const result = await api(`/${spec.kind}` + query({q:list.q, type:spec.type, offset:list.offset, limit:30, archived:list.archived?'true':'', category:list.category}));
      if (page==='produtos' && !list.categories) list.categories = await api('/product-categories').then(d=>d.items.map(c=>c.name),()=>[]);
      if (current()) Object.assign(list, result);
    },
    view(app) {
      const current = state(app, page);
      const add = app.can(spec.create) ? createButton('catalog-new', spec.singular, page) : '';
      const download = app.can('catalog:export') ? glyph('catalog-export', 'Exportar ' + spec.title.toLowerCase(), 'Download', 'secondary', '', page) : '';
      const shelves = [['','Ativos'],['yes',priced?'Descontinuados':'Arquivados']];
      const rail = `<div class="flow-tabs" role="group" aria-label="Mostrar">${shelves.map(([value,title])=>`<button type="button" data-act="catalog-shelf" data-value="${value}" data-testid="catalog-shelf-${value||'active'}" aria-pressed="${Boolean(current.archived)===Boolean(value)}">${title}</button>`).join('')}</div>`;
      const buying = page==='fornecedores', labels = page==='produtos' && app.can('catalog:write') ? glyph('go','Imprimir etiquetas','Printer','secondary','','produtos/etiquetas') : '';
      return pageHeading(spec.title,descriptions[page],add+labels+download,{variant:'directory-heading',rail:buying ? buyTabs(app,'fornecedores') : rail}) + (buying ? rail.replace('flow-tabs','segments').replace(/<button (.*?aria-pressed="(true|false)")/g,(_,attrs,on) => `<button class="btn segment${on==='true'?' active':''}" ${attrs}`) : '') +
        `<form id="catalog-search" class="catalog-lookup" data-testid="catalog-search">
          ${searchBox('Pesquisar '+spec.title.toLowerCase(),current.q,priced?'Nome, EAN ou referência':'Nome, email, telefone ou NIF','catalog-search-submit')}
          ${current.categories?.length ? select('category','<span class="sr-only">Categoria</span>',[['','Todas as categorias'],...current.categories.map(c=>[c,c])],current.category||'','data-change="catalog-filter" aria-label="Categoria"') : ''}
          <span data-testid="catalog-total" role="status">${current.total} ${current.total===1 ? spec.singular : spec.title.toLowerCase()}</span>
        </form>` + (current.items.length ? `<div class="directory-table-head${priced?page==="produtos"?" is-priced has-category":" is-priced":""}" data-testid="catalog-table-heading"><span data-testid="catalog-name-heading">${priced?(page==='servicos'?'Serviço e EAN':'Artigo e EAN'):'Nome e identificação'}</span>${page==='produtos' ? '<span>Categoria</span>' : ''}<span data-testid="catalog-contact-heading">${priced?'Preço por unidade':'Contactos'}</span><span data-testid="catalog-actions-heading">Ações</span></div>` : '') +
        recordList(current.items, row => { const identification = priced ? [row.ean13 && row.codes?.length ? `${row.ean13} +${row.codes.length} EAN` : row.ean13,row.sku,page==='produtos' ? '' : row.category,row.variant].filter(Boolean).join(' · ') : row.address || (row.tax_id ? 'NIF '+row.tax_id : ''); return `<div class="record-row catalog-data-row${priced?page==="produtos"?" is-priced has-category":" is-priced":""}" data-testid="catalog-row-${html(row.id)}"><span class="record-symbol ${priced ? 'amber' : page === 'fornecedores' ? 'blue' : 'neutral'}">${priced ? icon(page === 'servicos' ? 'Wrench' : 'Box',22) : html(initials(row.name))}</span><button class="record-main" data-act="catalog-edit" data-value="${page}" data-id="${html(row.id)}" data-testid="catalog-edit-${html(row.id)}"><strong>${html(row.name)}</strong>${identification ? `<small>${html(identification)}</small>` : ''}</button>${page==='produtos' ? `<span class="catalog-category">${row.category ? html(row.category) : '<span class="sr-only">Sem categoria</span>'}</span>` : ''}${priced ? `<span class="product-price" data-testid="product-price-${html(row.id)}"><strong>${money(row.price)}</strong><small>por ${html(row.unit || 'unidade')}</small></span>` : `<span class="catalog-contacts">${row.email ? `<a href="mailto:${encodeURIComponent(row.email)}" data-testid="catalog-email-${html(row.id)}">${icon('Mail',14)}<span title="${html(row.email)}">${html(row.email)}</span></a>` : ''}${row.phone ? `<a href="tel:${encodeURIComponent(row.phone)}" data-testid="catalog-phone-${html(row.id)}">${icon('Phone',14)}<span>${html(row.phone)}</span></a>` : ''}</span>`}${rowActions(app,page,row)}</div>`; }, spec.title.toLowerCase(), {symbol: spec.icon, searched: Boolean(current.q), action: current.q ? '' : add.replace('data-testid="', 'data-testid="empty-')}) + pager('catalog-page', current.offset, current.total);
    }
  };
}
export default {
  clientes: makePage('clientes'), fornecedores: makePage('fornecedores'), produtos: makePage('produtos'), servicos: makePage('servicos'),
  shared: {
    actions: {
      'contact-history-view': changeContactHistoryView,
      async 'customer-contact-history'(app,el) {
        if (app.ui.page!=='clientes' || !app.can('catalog:read') || !app.can('order:read')) return;
        const row=state(app,'clientes').items.find(item=>item.id===el.dataset.value);
        if (!row || el.disabled) return;
        el.disabled=true;
        try {
          const data=await api('/customers/'+encodeURIComponent(row.id)+'/contact-attempts');
          if (app.ui.page==='clientes' && el.isConnected && app.can('catalog:read') && app.can('order:read'))
            app.pop('Histórico de contactos',customerContactHistory(row.name,data),'state-dialog');
        } finally {el.disabled=false;}
      },
      async 'supplier-performance'(app,el) {
        if (app.ui.page!=='fornecedores' || !app.can('catalog:read')) return;
        const row=state(app,'fornecedores').items.find(item=>item.id===el.dataset.value);
        if (!row) return;
        const data=await api('/suppliers/'+encodeURIComponent(row.id)+'/performance');
        if (app.ui.page==='fornecedores' && el.isConnected && app.can('catalog:read'))
          app.pop('Desempenho do fornecedor', supplierPerformance(row.name,data,app.can('order:read')?row.id:''),'state-dialog');
      },
      'privacy-export':(app,el)=>download('/customers/'+el.dataset.value+'/privacy-export','dados-cliente.json'),
      async 'consent-open'(app,el){const id=el.dataset.value;app.consentCustomer=id;const d=await api('/customers/'+id+'/consent');app.pop('Consentimentos',form('consent-save',select('status','Decisão',[['granted','Concedido'],['withdrawn','Retirado'],['unknown','Desconhecido']],'unknown')+textField('purpose','Finalidade','','120',true)+textField('source','Origem / prova','','240',true)+'<p class="field-help">Registe a decisão real do cliente e a respetiva prova. O registo não substitui a avaliação de conformidade.</p>')+recordList(d.items.slice().reverse(),e=>`<div class="record-row"><span><strong>${html(e.purpose)} · ${html({granted:'Concedido',withdrawn:'Retirado',unknown:'Desconhecido'}[e.status])}</strong><small>${html(e.source)} · ${dateTime(e.at)}</small></span></div>`,'consentimentos'));},
      'catalog-directory-contacts'(app,el) {
        const {value:page,id}=el.dataset;
        if (!['clientes','fornecedores'].includes(page) || app.ui.page!==page || !app.can('catalog:read')) return;
        const row=state(app,page).items.find(entry=>entry.id===id);
        if (!row || !additionalContacts(row).length) return;
        app.pop('Contactos',contactDirectory(row,page,state(app,page).q),'state-dialog');
      },
      'catalog-contact-add'(app,el) {
        const form=el.closest('#catalog-save'), group=el.closest('[data-company-contacts]'), list=group?.querySelector('[data-contact-list]');
        if (!form || !list || group.disabled || list.children.length>=MAX_CONTACTS) return;
        const i=Number(list.dataset.next);
        list.insertAdjacentHTML('beforeend',namedContact({},i,true,app.catalogEditor?.page==='clientes')); list.dataset.next=String(i+1);
        el.disabled=list.children.length>=MAX_CONTACTS;
        list.lastElementChild.querySelector('input').focus();
        form.dispatchEvent(new Event('input',{bubbles:true}));
      },
      'catalog-contact-remove'(app,el) {
        const form=el.closest('#catalog-save'), row=el.closest('[data-named-contact]'), group=el.closest('[data-company-contacts]');
        if (!form || !row || !group || group.disabled) return;
        row.remove(); const add=group.querySelector('[data-act="catalog-contact-add"]');
        if (add) {add.disabled=false;add.focus();}
        form.dispatchEvent(new Event('input',{bubbles:true}));
      },
      ...entryActions,
      'catalog-new-order'(app,el) { const id=el.dataset.value; app.dismiss(); return openOrderEditor(app,{customer_id:id}); },
      async 'catalog-archive'(app,el) {
        const page=el.dataset.value, {row}=app.catalogEditor, archived=!(row.archived||row.discontinued);
        await api(`/${specs[page].kind}/${encodeURIComponent(row.id)}/archive`,{method:'POST',body:{archived}});
        app.invalidate(specs[page].kind); app.dismiss(); await app.reload(); app.toast(archived?'Deixou de aparecer nas listas. O histórico mantém-se.':'Registo reativado.');
      },
      async 'catalog-merge'(app) {
        const {row}=app.catalogEditor, others=(await app.lookup('customers')).filter(c=>c.id!==row.id);
        if (!others.length) return app.toast('Não há outro cliente para juntar.');
        app.pop('Juntar clientes repetidos',mergeForm(row,others),'state-dialog');
      },
      async 'catalog-price-history'(app) {
        const {row}=app.catalogEditor, {items}=await api('/products/'+encodeURIComponent(row.id)+'/history');
        app.pop('Histórico de preços',priceHistory(row,items),'state-dialog');
      },
      'catalog-new': (app, el) => openEntries(app, el.dataset.value),
      // Na ficha, o código lido entra no EAN principal se estiver vazio; senão, junta-se aos outros.
      'catalog-scan'(app) {
        const editing=app.catalogEditor, sheet=document.getElementById('catalog-save');
        return openScanner({title:'Ler EAN deste artigo',hint:'Aponte para o código de barras da embalagem.',onCode:async code => {
          const box=sheet.querySelector('[data-repeat="x_codes"]'), inputs=()=>[sheet.elements.ean13,...box.querySelectorAll('[data-repeat-row] input')];
          if (inputs().some(input=>input.value.trim()===code)) return {ok:false,title:'Este artigo já tem este EAN',detail:code};
          const put=async () => {
            let input=inputs().find(item=>!item.value.trim());
            if (!input) { box.querySelector('[data-act="repeat-add"]').click(); await new Promise(done=>setTimeout(done,30)); input=inputs().at(-1); }
            if (input.value.trim()) return {ok:false,title:'São 20 EAN no máximo',detail:code};
            input.value=code; input.dispatchEvent(new Event('input',{bubbles:true}));
            return {ok:true,title:'EAN lido',detail:`${code}. Guarde a ficha para ficar associado.`,close:true};
          };
          const others=(await findByCode(await app.lookup('products'),code)).filter(p=>p.id!==editing.id);
          if (!others.length) return put();
          return {ok:false,title:`Já existe: ${others.map(p=>p.name).join(', ')}`,detail:`${code} · ${productFacts(others[0])}`,
            choices:[{label:'Usar também neste artigo',detail:'Os dois ficam com o mesmo EAN',run:() => { editing.shareEan=true; return put(); }}]};
        }});
      },
      // Do aviso «já existe» na criação para a ficha do artigo.
      async 'entry-open'(app,el) {
        const w=app.entries, row=w?.rows.find(item=>String(item.key)===el.dataset.value), found=row && w.existing.find(p=>[p.ean13,...(p.codes||[])].includes(row.ean13));
        if (!found) return;
        if (w.rows.some(item=>item!==row && item.name?.trim())) return app.toast('Crie primeiro as outras linhas. A ficha fecha esta tabela.');
        const page=found.type==='service' ? 'servicos' : 'produtos';
        app.dismiss();
        Object.assign(state(app,page),{q:row.ean13,offset:0,archived:false,category:''});
        await app.go(page); await app.reload();
        await editor(app,page,found.id);
      },
      'catalog-edit': (app, el) => editor(app, el.dataset.value, el.dataset.id),
      // Abre a ficha de um artigo a partir de outra página, já com a promoção à vista.
      async 'idle-promo'(app, el) {
        const item = app.replenish.data.items.find(row => row.id === el.dataset.id);
        Object.assign(state(app,'produtos'),{q:item.sku || item.name,offset:0,archived:false,category:''});
        await app.go('produtos');
        await editor(app,'produtos',item.id);
        const box = document.querySelector('#catalog-save [data-repeat="x_promotions"]');
        if (box) { box.closest('details').open = true; box.querySelector('[data-act="repeat-add"]').click(); }
      },
      'catalog-debt'(app,el) {
        if (app.ui.page!=='clientes' || !app.can('order:read') || !app.can('payment:manage')) return;
        const item=state(app,'clientes').items.find(row=>row.id===el.dataset.id);
        if (!item) return;
        app.dismiss();
        app.orderParty = {key:'customer',id:item.id,name:item.name};
        app.orderFilters = {customer:item.id,q:'',period:'unpaid_open',sort:'due',offset:0};
        return app.go('encomendas');
      },
      'catalog-orders'(app,el) {
        const page=el.dataset.value;
        const key=page==='clientes'?'customer':page==='fornecedores'?'supplier':'';
        if (!key || !app.can('order:read')) return;
        const item=state(app,page).items.find(row=>row.id===el.dataset.id);
        if (!item) return;
        app.orderParty = {key, id:item.id, name:item.name};
        const period=page==='fornecedores' && el.dataset.period==='open' ? 'open' : '';
        if (period) app.dismiss();
        app.orderFilters = {[key]:item.id,q:'',period,sort:'due',offset:0};
        return app.go('encomendas');
      },
      'catalog-shelf'(app,el) { const list=state(app,app.ui.page); list.archived=el.dataset.value==='yes'; list.offset=0; return app.reload(); },
      'catalog-page': (app, el) => { state(app, app.ui.page).offset = Number(el.dataset.value); return app.reload(); },
      'catalog-export': (app, el) => download(`/export/${specs[el.dataset.value].kind}.csv` + query({q: state(app, el.dataset.value).q, type: specs[el.dataset.value].type}), `${el.dataset.value}.csv`),
      'catalog-delete'(app, el) {
        const {kind, singular} = specs[el.dataset.value];
        app.confirm({title: `Eliminar ${singular}`, text: 'Este registo deixará de aparecer nas listas. Confirmar?', label: 'Eliminar', run: async () => { await api(`/${kind}/${el.dataset.id}`, {method: 'DELETE'}); app.invalidate(kind); await app.reload(); }});
      }
    },
    changes: {
      ...entryChanges,
      'catalog-filter'(app,el) { const list=state(app,app.ui.page); list.category=el.value; list.offset=0; return app.reload(); },
      'catalog-customer-kind'(app,input) {
        const form=input.closest('#catalog-save'); if (!form || !input.checked) return;
        const company=input.value==='yes', fields=form.querySelector('[data-company-fields]'), group=form.querySelector('[data-company-contacts]');
        if (!fields || !group) return;
        if (!company && group.querySelector('[data-named-contact]')) {
          form.querySelector('input[name="company_type"][value="yes"]').checked=true;
          app.toast('Remova primeiro os contactos adicionais para mudar o tipo de cliente.'); return;
        }
        fields.hidden=fields.disabled=!company; group.hidden=group.disabled=!company;
      }
    },
    forms: {
      'catalog-batch': saveEntries,
      async 'catalog-merge-save'(app,el,data) {
        if (!data.source_id) throw new Error('Escolha o cliente repetido.');
        await api('/customers/'+encodeURIComponent(app.catalogEditor.id)+'/merge',{method:'POST',body:{source_id:data.source_id}});
        app.invalidate('customers'); app.dismiss(); await app.reload(); app.toast('Clientes juntos.');
      },
      async 'consent-save'(app,el,data){await api('/customers/'+app.consentCustomer+'/consent',{method:'POST',body:data});app.dismiss();await app.reload();app.toast('Consentimento registado.');},
      'catalog-search': (app, el, data) => { Object.assign(state(app, app.ui.page), {q: data.q, offset: 0}); return app.reload(); },
      async 'catalog-save'(app, el, data) {
        const {page, id,version} = app.catalogEditor, {kind} = specs[page];
        const plain=Object.fromEntries(Object.entries(data).filter(([key])=>!key.startsWith('x_')));
        const body=kind==='products' ? {...plain,price:Number(data.price),supplier_id:data.supplier_id||null,type:specs[page].type} : catalogueContactPayload(el,data,kind);
        Object.assign(body,extraPayload(el,data,page));
        if (kind==='products') body.codes=readRepeat(el,'x_codes',data).map(r=>r.code.replace(/\s/g,'')).filter(Boolean);
        if (app.catalogEditor.shareEan) body.share_ean=true;
        if (id) body.expected_updated_at=version;
        if (!app.catalogEditor.confirmed) body.check_duplicates=true;
        try {
          await api(`/${kind}${id ? '/' + encodeURIComponent(id) : ''}`,{method:id?'PUT':'POST',body});
        } catch (error) {
          if (error.status===409 && error.message.startsWith('Já existe')) { app.catalogEditor.confirmed=true; throw error; }
          if (id && kind!=='products' && error.status===409 && el.isConnected && app.ui.page===page) {
            app.invalidate(kind);
            await app.reload();
          }
          throw error;
        }
        app.invalidate(kind); app.dismiss(); await app.reload(); app.toast('Registo guardado.');
      }
    }
  }
};