// Etiquetas de preço com código de barras, em Produtos.
import {button, empty, html, pageHeading, searchBox, select} from '../ui.js';
import {money} from '../model.js';
import {ean13Svg} from '../ean13.js';
import {printSheet} from '../print.js';
import {priceFor} from '../pricing.js';
import {searchProducts} from './order-item-table.js';

function labelsBody(app) {
  const chosen = app.labels ||= {}, all = app.cache.products || [], text = app.labelQuery || '', rows = text ? searchProducts(all,text,60) : all.slice(0,60);
  const total = Object.values(chosen).reduce((sum,n) => sum + n,0), first = all.find(p => chosen[p.id]) || rows[0];
  return `<form id="label-search" class="catalog-lookup">${searchBox('Procurar artigo',text,'Nome, EAN ou referência','label-search-submit')}<span role="status">${all.length} artigos</span></form>
    <div class="label-layout"><div class="record-list">${rows.map(p => `<div class="record-row label-row" data-testid="label-${html(p.sku || p.id)}"><span class="record-main"><strong>${html(p.name)}</strong><small>${html(p.ean13 || 'Sem EAN')} · ${money(p.price)}</small></span><label><span class="sr-only">Etiquetas de ${html(p.name)}</span><input value="${chosen[p.id] || ''}" placeholder="0" inputmode="numeric" maxlength="3" data-change="label-count" data-id="${html(p.id)}" ${p.ean13 ? '' : 'disabled'} data-testid="label-count-${html(p.sku || p.id)}"></label></div>`).join('') || empty('SearchX','Nada encontrado','Experimente outra palavra.')}</div>
    <aside class="page-section label-side"><h2>Etiqueta</h2>${first?.ean13 ? labelHtml(app,first) : '<p>Escolha um artigo.</p>'}${select('size','Tamanho',[['a4','Folha A4, 24 etiquetas (70 × 37 mm)'],['roll','Rolo, 50 × 30 mm']],app.labelSize || 'a4','data-change="label-size"')}
      ${button('labels-print',total ? `Imprimir ${total} ${total === 1 ? 'etiqueta' : 'etiquetas'}` : 'Imprimir','Printer','primary','','',total ? '' : 'disabled')}${total ? button('labels-clear','Limpar escolha','X','text-btn') : ''}</aside></div>`;
}
export function labelHtml(app, product) {
  const price = priceFor(product,1,app.clock.date);
  return `<div class="price-label"><strong>${html(product.name)}</strong>${ean13Svg(product.ean13)}<span>${price.reason === 'promotion' ? `<s>${money(price.base)}</s>` : ''}<b>${money(price.price)}</b></span></div>`;
}
export const labels = {
  async load(app) { await app.lookup('products'); },
  view: app => pageHeading('Etiquetas','Escolha os artigos e imprima etiquetas com código de barras.',button('go','Produtos','ArrowLeft','secondary','produtos'),{section:'Produtos'}) + labelsBody(app),
  actions: {
    'labels-print'(app) {
      const all = app.cache.products, size = app.labelSize || 'a4';
      printSheet(`<div class="label-sheet">${Object.entries(app.labels).flatMap(([id,count]) => { const p = all.find(x => x.id === id); return p ? Array(count).fill(labelHtml(app,p)) : []; }).join('')}</div>`,{width:size});
    },
    'labels-clear'(app) { app.labels = {}; app.render(); }
  },
  changes: {
    'label-size'(app,el) { app.labelSize = el.value; },
    'label-count'(app,el) { const n = Math.min(500,Math.max(0,parseInt(el.value,10) || 0)); if (n) app.labels[el.dataset.id] = n; else delete app.labels[el.dataset.id]; app.render(); }
  },
  forms: {'label-search'(app,el,data) { app.labelQuery = data.q.trim(); app.render(); }}
};
// Produtos e etiquetas partilham a página: a segunda abre em produtos/etiquetas.
export const withLabels = page => {
  const on = app => app.ui.params[0] === 'etiquetas';
  return {...page,...labels,load:(app,current) => (on(app) ? labels : page).load(app,current),view:app => (on(app) ? labels : page).view(app)};
};
