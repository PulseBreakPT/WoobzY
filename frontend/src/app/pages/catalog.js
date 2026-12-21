import {api, download, query} from '../api.js';
import {button, field, glyph, html, icon, pageHeading, select, submit} from '../ui.js';
import {dateTime, initials, money} from '../model.js';
import {blankChoice, form, pager, recordList, textarea, textField} from './shared.js';

const specs = {
  clientes: {kind: 'customers', title: 'Clientes', singular: 'cliente', create: 'customer:create'},
  fornecedores: {kind: 'suppliers', title: 'Fornecedores', singular: 'fornecedor', create: 'catalog:write'},
  produtos: {kind: 'products', title: 'Produtos', singular: 'produto', create: 'catalog:write'}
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
  if (page==='fornecedores' && id) content+=button('supplier-performance','Desempenho','ChartNoAxesCombined','secondary',id);
  if (page==='clientes' && id && app.can('catalog:write')) content+=button('consent-open','Consentimentos','ShieldCheck','secondary',id);
  if (page==='clientes' && id && app.can('catalog:export')) content+=button('privacy-export','Exportar dados do cliente','Download','secondary',id);
  app.pop(`${id ? 'Ficha de' : 'Novo'} ${spec.singular}`, writable ? form('catalog-save', content) : `<fieldset disabled>${content}</fieldset>`);
}
function makePage(page) {
  const spec = specs[page];
  return {
    async load(app) { const current = state(app, page); Object.assign(current, await api(`/${spec.kind}` + query({q: current.q, offset: current.offset, limit: 30}))); },
    view(app) {
      const current = state(app, page);
      const note = {clientes:'As pessoas e empresas com quem o seu negócio cresce.',fornecedores:'Os parceiros que mantêm a sua operação em movimento.',produtos:'O catálogo da sua empresa, sempre organizado.'}[page];
      return pageHeading(spec.title, note, (app.can('catalog:export') ? button('catalog-export', 'Exportar', 'Download', 'secondary', page) : '') + (app.can(spec.create) ? button('catalog-new', `Novo ${spec.singular}`, 'Plus', 'primary', page) : '')) +
        `<form id="catalog-search" class="filter-line catalog-searchbar" data-testid="catalog-search">${field('q', 'Pesquisar', current.q, 'type="search" maxlength="120" placeholder="Nome, referência ou contacto…"')}${submit('Pesquisar', 'Search', 'catalog-search-submit')}<span class="catalog-count" data-testid="catalog-total">${current.total}<small>${spec.title.toLowerCase()}</small></span></form>
        <div class="list-caption"><span>${icon(page === 'produtos' ? 'Tag' : page === 'clientes' ? 'Contact' : 'Truck',16)}Registos da empresa</span><span>${page === 'produtos' ? 'Referência · Unidade · Preço' : 'Contactos · Informação'}</span></div>` +
        recordList(current.items, row => `<div class="record-row catalog-data-row" data-testid="catalog-row-${html(row.id)}"><span class="record-symbol ${page === 'produtos' ? 'amber' : page === 'fornecedores' ? 'blue' : 'neutral'}">${page === 'produtos' ? icon('Box',22) : html(initials(row.name))}</span><button class="record-main" data-act="catalog-edit" data-value="${page}" data-id="${html(row.id)}" data-testid="catalog-edit-${html(row.id)}"><strong>${html(row.name)}</strong><small>${html(page === 'produtos' ? row.sku || 'Sem referência' : row.address || (row.tax_id ? 'NIF ' + row.tax_id : 'Sem morada definida'))}</small></button>${page === 'produtos' ? `<span class="product-price" data-testid="product-price-${html(row.id)}"><strong>${money(row.price)}</strong><small>por ${html(row.unit || 'unidade')}</small></span>` : `<span class="catalog-contacts">${row.email ? `<a href="mailto:${encodeURIComponent(row.email)}" data-testid="catalog-email-${html(row.id)}">${icon('Mail',14)}${html(row.email)}</a>` : ''}${row.phone ? `<a href="tel:${encodeURIComponent(row.phone)}" data-testid="catalog-phone-${html(row.id)}">${icon('Phone',14)}${html(row.phone)}</a>` : ''}</span>`}${app.can('catalog:delete') ? glyph('catalog-delete', 'Eliminar registo', 'Trash2', 'catalog-remove', row.id, page) : ''}</div>`, spec.title.toLowerCase()) + pager('catalog-page', current.offset, current.total);
    }
  };
}
export default {
  clientes: makePage('clientes'), fornecedores: makePage('fornecedores'), produtos: makePage('produtos'),
  shared: {
    actions: {
      async 'supplier-performance'(app,el){const d=await api('/suppliers/'+el.dataset.value+'/performance');app.pop('Desempenho do fornecedor',`<dl class="detail-grid"><div><dt>Tempo médio desde criação até receção completa</dt><dd>${d.lead_sample?(d.lead_days_total/d.lead_sample).toFixed(1)+' dias':'Sem dados'}</dd></div><div><dt>Receções com prazo registado</dt><dd>${d.sample}</dd></div><div><dt>Receções fora do prazo</dt><dd>${d.late}</dd></div></dl><p>Amostra: ${d.lead_sample} receções completas. ${d.limited?'Até 1 000 encomendas recentes.':''} Indicadores baseados em registos reais de receção, não em previsões.</p>`);},
      'privacy-export':(app,el)=>download('/customers/'+el.dataset.value+'/privacy-export','dados-cliente.json'),
      async 'consent-open'(app,el){const id=el.dataset.value;app.consentCustomer=id;const d=await api('/customers/'+id+'/consent');app.pop('Consentimentos',form('consent-save',select('status','Decisão',[['granted','Concedido'],['withdrawn','Retirado'],['unknown','Desconhecido']],'unknown')+textField('purpose','Finalidade','','120',true)+textField('source','Origem / prova','','240',true)+'<p class="field-help">Registe a decisão real do cliente e a respetiva prova. O registo não substitui a avaliação de conformidade.</p>')+recordList(d.items.slice().reverse(),e=>`<div class="record-row"><span><strong>${html(e.purpose)} · ${html({granted:'Concedido',withdrawn:'Retirado',unknown:'Desconhecido'}[e.status])}</strong><small>${html(e.source)} · ${dateTime(e.at)}</small></span></div>`,'consentimentos'));},
      'catalog-new': (app, el) => editor(app, el.dataset.value),
      'catalog-edit': (app, el) => editor(app, el.dataset.value, el.dataset.id),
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