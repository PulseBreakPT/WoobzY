import {api, download, query} from '../api.js';
import {button, field, glyph, html, icon, select, createButton, searchBox, pageHeading} from '../ui.js';
import {customerContactHistory} from './customer-contact-history.js';
import {dateTime, initials, money} from '../model.js';
import {blankChoice, form, pager, recordList, textarea, textField} from './shared.js';

const specs = {
  clientes: {kind: 'customers', title: 'Clientes', singular: 'cliente', icon: 'Contact', create: 'customer:create'},
  fornecedores: {kind: 'suppliers', title: 'Fornecedores', singular: 'fornecedor', icon: 'Truck', create: 'catalog:write'},
  produtos: {kind: 'products', title: 'Produtos', singular: 'produto', icon: 'Tag', create: 'catalog:write'}
};
const descriptions = {
  clientes: 'Consulta contactos e abre as encomendas de cada cliente.',
  fornecedores: 'Consulta contactos, encomendas e pontualidade de entregas.',
  produtos: 'Encontra artigos por nome, referência ou código de barras.'
};
const state = (app, key) => (app.catalog ??= {})[key] ??= {q: '', offset: 0, items: [], total: 0};
async function editor(app, page, id = '') {
  const spec = specs[page], row = state(app, page).items.find(r => r.id === id) || {};
  if (id && !row.id) throw new Error('Registo não encontrado nesta página.');
  const writable = id ? app.can('catalog:write') : app.can(spec.create);
  let content = textField('name', 'Nome', row.name, 120, true);
  if (page === 'produtos') {
    const suppliers = await app.lookup('suppliers');
    content += `<div class="form-grid">${textField('sku', 'SKU / referência', row.sku, 40)}${field('ean13','EAN13',row.ean13,'inputmode="numeric" pattern="[0-9]{13}" maxlength="13"')}${textField('unit', 'Unidade', row.unit, 20)}${field('price', 'Preço (€)', row.price ?? 0, 'type="number" min="0" step="0.01" max="1000000000"')}${select('supplier_id', 'Fornecedor', blankChoice(suppliers), row.supplier_id)}</div>`;
  } else {
    content += `<div class="form-grid">${field('email', 'Email', row.email, 'type="email" maxlength="120"')}${textField('phone', 'Telefone', row.phone, 32)}${textField('tax_id', 'NIF', row.tax_id, 20)}${textField('address', 'Morada', row.address, 200)}${page === 'fornecedores' ? textField('contact_person', 'Pessoa de contacto', row.contact_person, 80) : ''}</div>`;
  }
  content += textarea('notes', 'Notas', row.notes, 1000);
  app.catalogEditor = {page, id};
  if (page==='clientes' && id && app.can('payment:manage') && app.can('order:read')) content+=button('catalog-debt','Ver saldo por receber','FileText','secondary','clientes',id);
  if (page==='clientes' && id && app.can('catalog:write')) content+=button('consent-open','Consentimentos','ShieldCheck','secondary',id);
  if (page==='clientes' && id && app.can('catalog:export')) content+=button('privacy-export','Exportar dados do cliente','Download','secondary',id);
  app.pop(`${id ? 'Ficha de' : 'Novo'} ${spec.singular}`, writable ? form('catalog-save', content) : `<fieldset disabled>${content}</fieldset>`);
}
function rowActions(app,page,row) {
  const links = [];
  if (page==='produtos' && app.session.tenant.shared_inventory===true) links.push(button('stock-product','Stock','Package','catalog-orders','',row.id));
  if (app.can('order:read') && page!=='produtos') {
    const title = html('Ver encomendas de '+row.name);
    links.push(`<button type="button" class="catalog-orders" data-act="catalog-orders" data-value="${page}"
      data-id="${html(row.id)}" data-testid="catalog-orders-${html(row.id)}" title="${title}" aria-label="${title}">
      ${icon('Package',18)}<span>Encomendas</span>${icon('ArrowUpRight',15)}</button>`);
  }
  if (page==='clientes' && app.can('order:read') && app.can('catalog:read')) {
    const label='Tentativas de contacto de '+row.name;
    links.push(button('customer-contact-history','', 'Phone','icon-btn',row.id,'',
      `aria-label="${html(label)}" title="${html(label)}" aria-haspopup="dialog"`));
  }
  if (page==='fornecedores' && app.can('catalog:read')) {
    const label=html('Desempenho de '+row.name);
    links.push(`<button type="button" class="catalog-orders" data-act="supplier-performance"
      data-value="${html(row.id)}" data-testid="supplier-performance-${html(row.id)}" title="${label}" aria-label="${label}" aria-haspopup="dialog">
      ${icon('ChartNoAxesCombined',18)}<span>Desempenho</span>${icon('ArrowUpRight',15)}</button>`);
  }
  if (app.can('catalog:delete')) links.push(glyph('catalog-delete','Eliminar registo','Trash2','catalog-remove',row.id,page));
  return links.length ? `<div class="catalog-links">${links.join('')}</div>` : '';
}

export function supplierPerformance(name, d) {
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
  return `<div data-testid="supplier-performance-dialog"><p class="state-caption"><b>${html(name)}</b></p>
  <dl class="detail-grid">${stats.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
  <p>${completed ? 'Prazos de entrega calculados desde a criação da encomenda: '+completed+(completed===1?' receção completa.':' receções completas.') : 'Ainda não há receções completas com datas válidas para calcular o tempo de entrega.'} ${d.limited ? 'Consulta limitada às 1 000 encomendas recentes a que tens acesso. ' : ''}As métricas contam linhas recebidas na totalidade, não encomendas. Os prazos em falta não contam como cumpridos ou atrasados.</p></div>`;
}

function makePage(page) {
  const spec = specs[page];
  return {
    async load(app, current) {
      const list = state(app, page);
      const result = await api(`/${spec.kind}` + query({q:list.q, offset:list.offset, limit:30}));
      if (current()) Object.assign(list, result);
    },
    view(app) {
      const current = state(app, page);
      const add = app.can(spec.create) ? createButton('catalog-new', spec.singular, page) : '';
      const download = app.can('catalog:export') ? glyph('catalog-export', 'Exportar ' + spec.title.toLowerCase(), 'Download', 'secondary', '', page) : '';
      return pageHeading(spec.title,descriptions[page],add+download,{variant:'directory-heading'}) +
        `<form id="catalog-search" class="catalog-lookup" data-testid="catalog-search">
          ${searchBox('Pesquisar '+spec.title.toLowerCase(),current.q,page==='produtos'?'Nome ou referência':'Nome, email, telefone ou NIF','catalog-search-submit')}
          <span data-testid="catalog-total" role="status">${current.total} ${current.total===1 ? spec.singular : spec.title.toLowerCase()}</span>
        </form>` + (current.items.length ? `<div class="directory-table-head" data-testid="catalog-table-heading"><span data-testid="catalog-name-heading">${page==='produtos'?'Artigo e referência':'Nome e identificação'}</span><span data-testid="catalog-contact-heading">${page==='produtos'?'Preço por unidade':'Contactos'}</span><span data-testid="catalog-actions-heading">Ações</span></div>` : '') +
        recordList(current.items, row => { const identification = page==='produtos' ? row.sku || 'Sem referência' : row.address || (row.tax_id ? 'NIF '+row.tax_id : ''); return `<div class="record-row catalog-data-row" data-testid="catalog-row-${html(row.id)}"><span class="record-symbol ${page === 'produtos' ? 'amber' : page === 'fornecedores' ? 'blue' : 'neutral'}">${page === 'produtos' ? icon('Box',22) : html(initials(row.name))}</span><button class="record-main" data-act="catalog-edit" data-value="${page}" data-id="${html(row.id)}" data-testid="catalog-edit-${html(row.id)}"><strong>${html(row.name)}</strong>${identification ? `<small>${html(identification)}</small>` : ''}</button>${page === 'produtos' ? `<span class="product-price" data-testid="product-price-${html(row.id)}"><strong>${money(row.price)}</strong><small>por ${html(row.unit || 'unidade')}</small></span>` : `<span class="catalog-contacts">${row.email ? `<a href="mailto:${encodeURIComponent(row.email)}" data-testid="catalog-email-${html(row.id)}">${icon('Mail',14)}<span title="${html(row.email)}">${html(row.email)}</span></a>` : ''}${row.phone ? `<a href="tel:${encodeURIComponent(row.phone)}" data-testid="catalog-phone-${html(row.id)}">${icon('Phone',14)}<span>${html(row.phone)}</span></a>` : ''}</span>`}${rowActions(app,page,row)}</div>`; }, spec.title.toLowerCase()) + pager('catalog-page', current.offset, current.total);
    }
  };
}
export default {
  clientes: makePage('clientes'), fornecedores: makePage('fornecedores'), produtos: makePage('produtos'),
  shared: {
    actions: {
      async 'customer-contact-history'(app,el) {
        if (app.ui.page!=='clientes' || !app.can('catalog:read') || !app.can('order:read')) return;
        const row=state(app,'clientes').items.find(item=>item.id===el.dataset.value);
        if (!row || el.disabled) return;
        el.disabled=true;
        try {
          const data=await api('/customers/'+encodeURIComponent(row.id)+'/contact-attempts');
          if (app.ui.page==='clientes' && el.isConnected && app.can('catalog:read') && app.can('order:read'))
            app.pop('Tentativas de contacto',customerContactHistory(row.name,data),'state-dialog');
        } finally {el.disabled=false;}
      },
      async 'supplier-performance'(app,el) {
        if (app.ui.page!=='fornecedores' || !app.can('catalog:read')) return;
        const row=state(app,'fornecedores').items.find(item=>item.id===el.dataset.value);
        if (!row) return;
        const data=await api('/suppliers/'+encodeURIComponent(row.id)+'/performance');
        if (app.ui.page==='fornecedores' && el.isConnected && app.can('catalog:read'))
          app.pop('Desempenho do fornecedor', supplierPerformance(row.name,data),'state-dialog');
      },
      'privacy-export':(app,el)=>download('/customers/'+el.dataset.value+'/privacy-export','dados-cliente.json'),
      async 'consent-open'(app,el){const id=el.dataset.value;app.consentCustomer=id;const d=await api('/customers/'+id+'/consent');app.pop('Consentimentos',form('consent-save',select('status','Decisão',[['granted','Concedido'],['withdrawn','Retirado'],['unknown','Desconhecido']],'unknown')+textField('purpose','Finalidade','','120',true)+textField('source','Origem / prova','','240',true)+'<p class="field-help">Registe a decisão real do cliente e a respetiva prova. O registo não substitui a avaliação de conformidade.</p>')+recordList(d.items.slice().reverse(),e=>`<div class="record-row"><span><strong>${html(e.purpose)} · ${html({granted:'Concedido',withdrawn:'Retirado',unknown:'Desconhecido'}[e.status])}</strong><small>${html(e.source)} · ${dateTime(e.at)}</small></span></div>`,'consentimentos'));},
      'catalog-new': (app, el) => editor(app, el.dataset.value),
      'catalog-edit': (app, el) => editor(app, el.dataset.value, el.dataset.id),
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
        app.orderFilters = {[key]:item.id,q:'',period:'',sort:'due',offset:0};
        return app.go('encomendas');
      },
      'catalog-page': (app, el) => { state(app, app.ui.page).offset = Number(el.dataset.value); return app.reload(); },
      'catalog-export': (app, el) => download(`/export/${specs[el.dataset.value].kind}.csv` + query({q: state(app, el.dataset.value).q}), `${el.dataset.value}.csv`),
      'catalog-delete'(app, el) {
        const {kind, singular} = specs[el.dataset.value];
        app.confirm({title: `Eliminar ${singular}`, text: 'Este registo deixará de aparecer nas listas. Confirmar?', label: 'Eliminar', run: async () => { await api(`/${kind}/${el.dataset.id}`, {method: 'DELETE'}); app.invalidate(kind); await app.reload(); }});
      }
    },
    forms: {
      async 'consent-save'(app,el,data){await api('/customers/'+app.consentCustomer+'/consent',{method:'POST',body:data});app.dismiss();await app.reload();app.toast('Consentimento registado.');},
      'catalog-search': (app, el, data) => { Object.assign(state(app, app.ui.page), {q: data.q, offset: 0}); return app.reload(); },
      async 'catalog-save'(app, el, data) {
        const {page, id} = app.catalogEditor, {kind} = specs[page];
        await api(`/${kind}${id ? '/' + id : ''}`, {method: id ? 'PUT' : 'POST', body: {...data, ...(kind === 'products' ? {price: Number(data.price), supplier_id: data.supplier_id || null} : {})}});
        app.invalidate(kind); app.dismiss(); await app.reload(); app.toast('Registo guardado.');
      }
    }
  }
};