// Stock por estabelecimento: o que há, o que está reservado e o que falta.
import {api, query} from '../api.js';
import {badge, button, empty, field, html, moreActions, pageHeading, searchBox, select} from '../ui.js';
import {quantity} from '../model.js';
import {form, recordList, textField} from './shared.js';
import {day, decimal, note, readQuantities, quantityLines, tabs, uid} from './kit.js';

const VIEWS = ['low','out','expiring'];
const places = app => { const {tenant,user,role} = app.session, all = tenant.locations || []; return role === 'member' && user.location_ids?.length ? all.filter(l => user.location_ids.includes(l.id)) : all; };
const counting = app => app.ui.params[0] === 'contagem';
// Barra de leitura rápida: o disponível face ao dobro do mínimo, com a marca no próprio mínimo.
const stockLevel = r => r.min_stock > 0 ? `<i class="stock-level" aria-hidden="true" style="--level:${Math.round(Math.min(1,Math.max(0,r.available) / (r.min_stock * 2)) * 100)}%"></i>` : '';
const stockHead = '<div class="stock-head" aria-hidden="true"><span>Artigo</span><span>Disponível</span><span>Físico</span><span>Reservado</span><span>A chegar</span><span>Mínimo</span><span></span></div>';
function stockRow(app, r) {
  const can = app.can('catalog:write');
  return `<div class="record-row stock-row" data-testid="stock-${html(r.id)}"><span class="record-main"><strong>${html(r.name)}</strong><small>${html([r.sku,r.category].filter(Boolean).join(' · '))}</small>${r.low ? badge('Abaixo do mínimo','amber') : ''}
    ${r.lots.length ? `<small class="${r.expiring ? 'due-late' : ''}">${r.lots.map(l => html([l.lot && 'Lote ' + l.lot,l.expiry && 'até ' + day(l.expiry),quantity(l.quantity)].filter(Boolean).join(' · '))).join(' | ')}</small>` : ''}</span>
    <dl class="stock-numbers"><div class="stock-available" data-ink="${r.available <= 0 ? 'red' : r.low ? 'amber' : 'green'}"><dt>Disponível</dt><dd>${quantity(r.available)}</dd>${stockLevel(r)}</div><div><dt>Físico</dt><dd>${quantity(r.on_hand)}</dd></div><div><dt>Reservado</dt><dd>${quantity(r.reserved)}</dd></div><div><dt>A chegar</dt><dd>${quantity(r.incoming)}</dd></div><div><dt>Mínimo</dt><dd>${r.min_stock ? quantity(r.min_stock) : '—'}</dd></div></dl>
    <div class="heading-actions">${can ? button('stock-entry','Entrada','Plus','secondary','',r.id) : ''}${button('stock-product','Movimentos','History','secondary quiet','',r.id)}</div></div>`;
}
export default {
  async load(app,isCurrent) {
    if (!app.session.tenant.shared_inventory) return;
    const view = VIEWS.includes(app.ui.params[0]) ? app.ui.params[0] : '';
    const data = await api('/stock' + query({location_id:app.stockPlace,q:app.stockQuery,view}));
    if (isCurrent()) { app.stock = data; app.stockPlace = data.location_id; }
  },
  view(app) {
    const heading = (actions,rail) => pageHeading('Stock','O que há na prateleira, o que já está reservado e o que vem a caminho.',actions,{rail});
    if (!app.session.tenant.shared_inventory) return heading('') + empty('Package','Stock indisponível nesta instalação','O controlo de stock precisa de uma base de dados com transações, para nunca vender a mesma unidade duas vezes. O resto da aplicação funciona normalmente.');
    const all = places(app), s = app.stock || {items:[],counts:{}}, can = app.can('catalog:write');
    if (!all.length) return heading('') + empty('Building2','Crie primeiro um estabelecimento','O stock é contado em cada estabelecimento.',app.can('settings:manage') ? button('go','Criar estabelecimento','Plus','primary','definicoes/empresa') : '');
    const path = 'stock' + (app.ui.params[0] ? '/' + app.ui.params[0] : '');
    const head = heading(can && !counting(app) ? button('go','Fazer contagem','ListChecks','primary','stock/contagem') + (all.length > 1 ? moreActions(button('stock-transfer','Transferir entre estabelecimentos','Truck'),'Ações de stock') : '') : '',
      tabs('Vistas de stock',path,[['stock','Todos',s.counts.all],['stock/low','Abaixo do mínimo',s.counts.low,'amber'],['stock/out','Esgotados',s.counts.out,'red'],['stock/expiring','A expirar',s.counts.expiring,'amber'],can && ['stock/contagem','Contagem']])) +
      `<form id="stock-search" class="catalog-lookup stock-lookup">${all.length > 1 ? select('place','Estabelecimento',all.map(l => [l.id,l.name]),app.stockPlace,'data-change="stock-place"') : ''}${searchBox('Pesquisar stock',app.stockQuery || '','Nome, referência ou EAN','stock-search-submit')}<span role="status">${s.items.length} ${s.items.length === 1 ? 'artigo' : 'artigos'}</span></form>`;
    if (counting(app)) return head + (s.items.length ? form('stock-count',note('blue','Conte o que está fisicamente na prateleira','Deixe em branco o que não contou. Uma diferença precisa de motivo e fica no histórico.') + `<div class="qty-lines">${s.items.slice(0,200).map((r,i) => `<div class="qty-line count-line"><span><strong>${html(r.name)}</strong><small>Registado: ${quantity(r.on_hand)}</small></span><label>Contado<input name="counted_${i}" inputmode="decimal" autocomplete="off" maxlength="12" data-testid="count-${i}"></label><label>Motivo da diferença<input name="reason_${i}" maxlength="200" autocomplete="off"></label></div>`).join('')}</div>${s.items.length > 200 ? '<p class="field-help">Mostra os primeiros 200. Pesquise para contar os restantes.</p>' : ''}`,'Guardar contagem') : empty('SearchX','Nada para contar','Não há produtos com esta pesquisa.'));
    return head + (s.items.length ? stockHead : '') + recordList(s.items,r => stockRow(app,r),'artigos',{symbol:'Package',searched:Boolean(app.stockQuery),text:app.ui.params[0] ? 'Nenhum artigo nesta situação.' : 'Crie produtos no catálogo e registe a primeira entrada.'});
  },
  actions: {
    'stock-entry'(app,el) {
      const r = app.stock.items.find(x => x.id === el.dataset.id);
      app.stockEntry = {id:r.id,name:r.name,request:uid()};
      app.pop('Entrada em stock',form('stock-entry-save',`<p class="state-caption"><b>${html(r.name)}</b></p>` + `<div class="form-grid">${field('qty','Quantidade','','inputmode="decimal" maxlength="12" required autocomplete="off"')}${textField('lot','Lote','',60,r.track_lots)}${field('expiry','Validade','','type="date"')}</div>` + textField('note','Origem ou motivo','',200)));
    },
    'stock-transfer'(app) {
      const others = places(app).filter(l => l.id !== app.stockPlace), rows = app.stock.items.filter(r => r.available > 0).slice(0,100).map(r => ({id:r.id,name:r.name,max:r.available,value:0}));
      if (!rows.length) return app.toast('Não há unidades disponíveis neste estabelecimento.');
      app.stockMove = {rows,request:uid()};
      app.pop('Transferir stock',form('stock-transfer-save',select('to_id','Para',others.map(l => [l.id,l.name]),others[0].id) + quantityLines(rows,{label:'Transferir'}) + textField('note','Nota','',200),'Transferir'),'wide-dialog');
    }
  },
  changes: {'stock-place'(app,el) { app.stockPlace = el.value; return app.reload(); }},
  forms: {
    'stock-search'(app,el,data) { app.stockQuery = data.q; return app.reload(); },
    async 'stock-entry-save'(app,el,data) {
      const qty = decimal(data.qty);
      if (!qty) throw new Error('Indique a quantidade.');
      await api(`/stock/${encodeURIComponent(app.stockEntry.id)}/entry`,{method:'POST',body:{location_id:app.stockPlace,qty,lot:data.lot,expiry:data.expiry || null,note:data.note,request_id:app.stockEntry.request}});
      app.dismiss(); await app.reload(); app.toast('Entrada registada.');
    },
    async 'stock-transfer-save'(app,el,data) {
      const lines = readQuantities(app.stockMove.rows,data).map(({id,qty}) => ({line_id:id,qty}));
      if (!lines.length) throw new Error('Indique o que vai transferir.');
      await api('/stock/transfer',{method:'POST',body:{from_id:app.stockPlace,to_id:data.to_id,lines,note:data.note,request_id:app.stockMove.request}});
      app.dismiss(); await app.reload(); app.toast('Transferência registada.');
    },
    async 'stock-count'(app,el,data) {
      const lines = app.stock.items.slice(0,200).map((r,i) => ({product_id:r.id,counted:decimal(data['counted_' + i],r.name),expected:r.on_hand,reason:data['reason_' + i] || '',name:r.name})).filter(l => l.counted !== null);
      if (!lines.length) throw new Error('Indique pelo menos uma contagem.');
      const missing = lines.find(l => l.counted !== l.expected && !l.reason.trim());
      if (missing) throw new Error(`${missing.name}: indique o motivo da diferença.`);
      app.countRequest ||= uid();
      const result = await api('/stock/count',{method:'POST',body:{location_id:app.stockPlace,lines:lines.map(({name,...line}) => line),request_id:app.countRequest}});
      app.countRequest = null;
      await app.go('stock'); app.toast(result.changed ? `Contagem guardada: ${result.changed} ${result.changed === 1 ? 'artigo corrigido' : 'artigos corrigidos'}.` : 'Contagem guardada. Tudo certo.');
    }
  }
};
