// Compras: das faltas nas encomendas ao pedido, à receção e às reclamações.
import {api, query} from '../api.js';
import {badge, button, createButton, empty, field, html, icon, moreActions, pageHeading, searchBox, select, submit} from '../ui.js';
import {dateTime, money, quantity} from '../model.js';
import {checkbox, errorBox, form, recordList, textarea, textField} from './shared.js';
import {decimal, cents, day, euro, facts, moneyField, note, uid, buyTabs} from './kit.js';
import {numberText, productsByCode} from './order-item-table.js';

const TONES = {draft:'neutral',sent:'blue',confirmed:'blue',partial:'amber',received:'green',cancelled:'neutral'};
const KINDS = {damaged:'Danificado',wrong:'Artigo errado',surplus:'A mais',short:'Em falta'};
const OUTCOMES = {credit:'Crédito',replacement:'Substituição',kept:'Ficámos com o artigo',dismissed:'Sem seguimento'};
const FILTERS = {'em-curso':'open',recebidas:'received',reclamacoes:'claims',canceladas:'cancelled'};
const writable = app => app.can('catalog:write');
const place = (app, id) => app.session.tenant.locations?.find(l => l.id === id)?.name || '';
const mode = app => { const first = app.ui.params[0] || ''; return !first || first === 'faltas' ? (writable(app) ? 'faltas' : 'em-curso') : first in FILTERS ? first : 'detail'; };
const row = app => app.purchase;

function needsView(app) {
  const groups = app.needs?.items || [];
  if (!groups.length) return empty('CircleCheck','Nada em falta','Todas as encomendas em aberto têm os artigos recebidos ou já encomendados.');
  return groups.map((g,index) => `<form class="page-section need-group" id="need-${index}" data-form="purchase-needs" data-testid="need-group-${index}">
    <div class="section-heading"><h2>${html(g.supplier_name)}</h2>${place(app,g.location_id) ? `<span class="dossier-section-count">${html(place(app,g.location_id))}</span>` : ''}<strong class="need-total">${money(g.value_cents / 100)}</strong></div>
    ${!g.supplier_id ? note('amber','Escolha o fornecedor','Defina o fornecedor do artigo no catálogo, ou indique-o aqui.') + select('supplier_id','Fornecedor',[['','Selecionar'],...(app.purchaseSuppliers || []).map(s => [s.id,s.name])],'') : ''}
    ${g.below_minimum_cents ? note('amber',`Faltam ${euro(g.below_minimum_cents)} para a encomenda mínima`,g.shipping_cents ? `Portes do fornecedor: ${euro(g.shipping_cents)}.` : '') : ''}
    <div class="buy-lines">${g.lines.map((line,i) => `<div class="buy-line" data-testid="need-line-${index}-${i}"><label class="buy-pick"><input type="checkbox" name="pick_${i}" checked><span><strong>${html(line.name)}</strong><small>${html([line.ref || line.sku,line.pack > 1 ? `embalagem de ${quantity(line.pack)}` : '',line.min_qty ? `mínimo ${quantity(line.min_qty)}` : ''].filter(Boolean).join(' · '))}</small></span></label>
      <span class="buy-orders">${line.allocations.map(a => `<a href="#encomendas/${html(a.order_id)}" data-act="go" data-value="encomendas/${html(a.order_id)}">${html(a.number)} <b>${quantity(a.qty)}</b></a>`).join('')}${line.for_stock ? `<em>Stock <b>${quantity(line.for_stock)}</b></em>` : ''}</span>
      <label>Comprar<input name="qty_${i}" value="${numberText(line.qty)}" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>Custo (€)<input name="cost_${i}" value="${line.cost ? numberText(line.cost,true) : ''}" inputmode="decimal" maxlength="12" placeholder="0,00" autocomplete="off"></label></div>`).join('')}</div>
    <p class="form-error" role="alert"></p><div class="actions"><span class="field-help">${g.eta ? `Chegada prevista: ${html(day(g.eta))}` : 'Sem prazo habitual do fornecedor'}</span>${submit('Criar compra','Check','purchase-create-' + index)}</div></form>`).join('');
}
function listView(app) {
  const {items = [],late,today} = app.purchases || {}, claims = app.ui.params[0] === 'reclamacoes';
  return (late && mode(app) === 'em-curso' ? note('red',late === 1 ? '1 compra em atraso' : `${late} compras em atraso`,'Peça uma nova data ao fornecedor: as encomendas afetadas são recalculadas.') : '') +
    `<form id="purchase-search" class="catalog-lookup">${searchBox('Pesquisar compras',app.purchaseQuery || '','Número, fornecedor ou artigo','purchase-search-submit')}<span role="status">${items.length} ${items.length === 1 ? 'compra' : 'compras'}</span></form>` +
    (items.length ? '<div class="list-head purchase-grid" aria-hidden="true"><span>Compra e fornecedor</span><span>Recebido</span><span>Chegada prevista</span><span>Estado</span><span class="is-number">Total</span></div>' : '') +
    recordList(items,r => {
      const got = r.lines.reduce((sum,l) => sum + l.received,0), all = r.lines.reduce((sum,l) => sum + l.qty,0), open = r.claims.filter(c => c.state === 'open');
      return `<button class="record-row purchase-row purchase-grid" data-act="go" data-value="compras/${html(r.id)}" data-testid="purchase-${html(r.id)}"><span class="record-symbol blue">${icon('Truck',20)}</span><span class="record-main"><small>${html(r.number)}${place(app,r.location_id) ? ' · ' + html(place(app,r.location_id)) : ''}</small><strong>${html(r.supplier_name)}</strong><small>${html(claims ? open.map(c => `${KINDS[c.kind]}: ${quantity(c.qty)} × ${c.name}`).join(' · ') : r.lines.slice(0,3).map(l => l.name).join(', '))}</small></span>
        <span class="purchase-progress"><small>${quantity(got)} / ${quantity(all)}</small><progress max="${all}" value="${Math.min(got,all)}" aria-label="Recebido"></progress></span>
        <span class="purchase-when ${r.expected_on && r.expected_on < today && ['sent','confirmed','partial'].includes(r.state) ? 'due-late' : ''}"><small>Prevista</small>${html(day(r.expected_on) || '—')}</span>${badge(r.state_name,TONES[r.state])}<strong class="purchase-total">${r.total_cents !== undefined ? euro(r.total_cents) : ''}</strong>${icon('ChevronRight',16)}</button>`;
    },claims ? 'reclamações por resolver' : 'compras',{symbol:'Truck',text:claims ? 'As diferenças registadas na receção aparecem aqui até serem resolvidas.' : 'Comece pelas faltas: juntam por fornecedor o que as encomendas precisam.'});
}
function detailView(app) {
  const r = row(app), can = writable(app), step = (action,title,symbol,style = 'secondary') => button('purchase-step',title,symbol,style,action);
  const main = !can ? '' : r.state === 'draft' ? step('send','Marcar como enviada','Mail','primary') : r.state === 'sent' ? step('confirm','Fornecedor confirmou','Check','primary') + button('purchase-receive','Receber','Package','secondary') : ['confirmed','partial'].includes(r.state) ? button('purchase-receive','Receber','Package','primary') : '';
  const more = can && ['draft','sent','confirmed','partial'].includes(r.state) ? step('reschedule','Mudar data prevista','CalendarDays') + step('cancel',r.state === 'partial' ? 'Cancelar o que falta' : 'Cancelar compra','X') : '';
  const open = r.claims.filter(c => c.state === 'open'), closed = r.claims.filter(c => c.state !== 'open');
  return `<div class="record-actions order-toolbar">${button('go','Compras','ArrowLeft','text-btn','compras/em-curso')}${main}${moreActions((can ? button('purchase-copy','Copiar pedido','Copy','secondary') : '') + more,'Ações da compra')}</div>
    ${pageHeading(r.supplier_name,'',badge(r.state_name,TONES[r.state]),{noContext:true,section:'Compras',variant:'detail-heading',meta:`<p class="muted"><b>${html(r.number)}</b> · criada por ${html(r.created_by_name)}</p>`})}
    ${facts([['Chegada prevista',html(day(r.expected_on) || 'Por definir')],place(app,r.location_id) && ['Estabelecimento',html(place(app,r.location_id))],r.total_cents !== undefined && ['Total ao custo',euro(r.total_cents)],r.cancel_reason && ['Motivo do cancelamento',html(r.cancel_reason)]])}
    ${r.notes ? `<p class="preserve-lines">${html(r.notes)}</p>` : ''}
    ${open.length ? `<section class="page-section"><h2>Diferenças por resolver</h2>${recordList(open,c => `<div class="record-row" data-testid="claim-${html(c.id)}"><span class="record-main"><strong>${html(KINDS[c.kind])}: ${quantity(c.qty)} × ${html(c.name)}</strong><small>${html(c.note || '')} ${dateTime(c.at)}</small></span>${can ? button('purchase-claim','Resolver','Check','secondary',c.id) : ''}</div>`,'diferenças')}</section>` : ''}
    <div class="quote-body"><section class="page-section"><div class="section-heading"><h2>Artigos</h2><span class="field-help">${r.lines.length} ${r.lines.length === 1 ? 'linha' : 'linhas'}</span></div>${recordList(r.lines,l => `<div class="record-row purchase-line"><span class="record-main"><strong>${html(l.name)}</strong><small>${html([l.ref,l.pack > 1 ? `embalagem de ${quantity(l.pack)}` : '',l.cost !== undefined ? `${money(l.cost)} cada` : ''].filter(Boolean).join(' · '))}</small>
      ${l.allocations.length ? `<span class="buy-orders">${l.allocations.map(a => `<a href="#encomendas/${html(a.order_id)}" data-act="go" data-value="encomendas/${html(a.order_id)}">${html(a.number)} <b>${quantity(a.received || 0)}/${quantity(a.qty)}</b></a>`).join('')}</span>` : '<small>Para stock</small>'}</span>
      <span class="purchase-progress"><small>${quantity(l.received)} / ${quantity(l.qty)} ${l.received >= l.qty ? 'recebido' : 'por receber'}</small><progress max="${l.qty}" value="${Math.min(l.received,l.qty)}" aria-label="Recebido de ${html(l.name)}"></progress></span></div>`,'artigos')}</section>
    <section class="page-section trail"><h2>Histórico</h2>${recordList([...(r.history || [])].reverse(),h => `<div class="record-row"><span class="record-main"><strong>${html(h.text)}</strong><small>${html(h.by)} · ${dateTime(h.at)}</small></span></div>`,'registos')}</section></div>
    ${closed.length ? `<section class="page-section"><h2>Diferenças resolvidas</h2>${recordList(closed,c => `<div class="record-row"><span class="record-main"><strong>${html(KINDS[c.kind])}: ${quantity(c.qty)} × ${html(c.name)}</strong><small>${html([OUTCOMES[c.outcome],c.credit_cents ? euro(c.credit_cents) : '',c.resolution].filter(Boolean).join(' · '))}</small></span></div>`,'diferenças')}</section>` : ''}`;
}
async function openNew(app) {
  const [suppliers,products] = await Promise.all([app.lookup('suppliers'),app.lookup('products')]);
  app.purchaseDraft = {products:products.filter(p => p.type !== 'service' && !p.components?.length),lines:[],request:uid()};
  app.pop('Nova compra',`<form id="purchase-new" data-guard data-testid="purchase-new"><div class="form-grid">${select('supplier_id','Fornecedor',[['','Selecionar'],...suppliers.map(s => [s.id,s.name])],'')}${app.session.tenant.locations?.length ? select('location_id','Receber em',app.session.tenant.locations.map(l => [l.id,l.name]),app.session.tenant.locations[0].id) : ''}${field('expected_on','Chegada prevista','','type="date"')}</div>
    <fieldset><legend>Artigos</legend><label>Juntar artigo<input name="product_find" list="purchase-products" autocomplete="off" placeholder="Nome, EAN ou referência" data-change="purchase-product" data-testid="input-product_find"></label><datalist id="purchase-products">${app.purchaseDraft.products.slice(0,500).map(p => `<option value="${html(p.name)}">${html([p.sku,p.ean13].filter(Boolean).join(' · '))}</option>`).join('')}</datalist><div class="buy-lines" id="purchase-new-lines"></div></fieldset>
    ${textarea('notes','Notas para o fornecedor','',1000)}${errorBox('purchase-new')}<div class="actions">${button('close','Voltar','','secondary')}${submit('Criar compra','Check','purchase-new-submit')}</div></form>`,'wide-dialog');
}
const actions = {
  'purchase-new': openNew,
  async 'purchase-step'(app,el) {
    const r = row(app), action = el.dataset.value;
    app.purchaseAction = action;
    if (action === 'cancel') return app.pop('Cancelar compra',form('purchase-act',textarea('reason','Motivo','',300) + '<p class="field-help">O que faltava volta à lista de faltas.</p>','Cancelar compra'));
    app.pop({send:'Marcar como enviada',confirm:'Confirmação do fornecedor',reschedule:'Mudar data prevista'}[action],form('purchase-act',field('expected_on','Chegada prevista',r.expected_on || '',`type="date" ${action === 'reschedule' ? 'required' : ''}`) +
      `<p class="field-help">${action === 'send' ? 'O Cais não envia o pedido por si. Use «Copiar pedido» para o enviar.' : 'A data passa para as encomendas que dependem desta compra e avisa quem as trata.'}</p>`));
  },
  'purchase-receive'(app) {
    const r = row(app);
    app.purchaseRequest = uid();
    app.pop('Receber ' + r.number,`<form id="purchase-receipt" data-guard data-testid="purchase-receipt"><p class="field-help">O que chegar é entregue primeiro às encomendas com prazo mais próximo. O resto entra em stock.</p>
      <div class="buy-lines">${r.lines.map((l,i) => { const left = Math.max(0,l.qty - l.received); return `<div class="receive-line" data-testid="receive-line-${i}"><span class="record-main"><strong>${html(l.name)}</strong><small>Faltam ${quantity(left)}${l.pack > 1 ? ` embalagens de ${quantity(l.pack)}` : ''}</small></span>
        <label>Bons<input name="qty_${i}" value="${numberText(left)}" inputmode="decimal" autocomplete="off" maxlength="12"></label><label>Danificados<input name="damaged_${i}" value="0" inputmode="decimal" autocomplete="off" maxlength="12"></label><label>Errados<input name="wrong_${i}" value="0" inputmode="decimal" autocomplete="off" maxlength="12"></label><label>Custo (€)<input name="cost_${i}" value="${l.cost ? numberText(l.cost,true) : ''}" inputmode="decimal" autocomplete="off" maxlength="14"></label>
        <details class="other-details"><summary>Lote e validade ${icon('ChevronDown',16)}</summary><div class="form-grid">${textField('lot_' + i,'Lote','',60)}${field('expiry_' + i,'Validade','','type="date"')}</div></details></div>`; }).join('')}</div>
      ${textField('note','Nota da receção','',300)}${checkbox('finish','É a última receção: o que falta não vai chegar')}${errorBox('purchase-receipt')}<div class="actions">${button('close','Voltar','','secondary')}${submit('Registar receção','Check','purchase-receipt-submit')}</div></form>`,'wide-dialog');
  },
  'purchase-claim'(app,el) {
    const claim = app.purchaseClaim = row(app).claims.find(c => c.id === el.dataset.value);
    app.pop('Resolver diferença',form('purchase-claim-save',`<p class="state-caption"><b>${html(KINDS[claim.kind])}</b> · ${quantity(claim.qty)} × ${html(claim.name)}</p>` + select('outcome','Resultado',Object.entries(OUTCOMES),'credit') + moneyField('credit','Valor do crédito (€)',null) + textField('note','Nota','',300)));
  },
  async 'purchase-copy'(app) {
    const r = row(app), text = [`Pedido ${r.number} · ${app.session.tenant.name}`,'',...r.lines.map(l => `${quantity(l.qty)} × ${l.name}${l.ref ? ` (ref. ${l.ref})` : ''}${l.pack > 1 ? ` · embalagem de ${quantity(l.pack)}` : ''}`),'',r.expected_on ? `Entrega pretendida até ${day(r.expected_on)}` : '',place(app,r.location_id) ? `Entregar em ${place(app,r.location_id)}` : '',r.notes].filter((line,i,all) => line || all[i - 1]).join('\n').trim();
    app.pop('Pedido para o fornecedor',`<label>Texto<textarea readonly rows="12" data-testid="purchase-text">${html(text)}</textarea></label><div class="actions">${button('purchase-copy-text','Copiar','Copy','primary')}</div>`);
  },
  async 'purchase-copy-text'(app) {
    const area = document.querySelector('#modal textarea, dialog textarea');
    area.select();
    try { await navigator.clipboard.writeText(area.value); app.toast('Pedido copiado.'); } catch { app.toast('Selecione o texto e copie com Ctrl C.'); }
  },
  'purchase-line-remove'(app,el) { app.purchaseDraft.lines.splice(Number(el.dataset.value),1); drawLines(app); }
};
function drawLines(app) {
  document.getElementById('purchase-new-lines').innerHTML = app.purchaseDraft.lines.map((l,i) => `<div class="buy-line"><span class="record-main"><strong>${html(l.name)}</strong><small>${html(l.ref || '')}</small></span><label>${l.pack > 1 ? `Embalagens de ${quantity(l.pack)}` : 'Quantidade'}<input name="qty_${i}" data-input="purchase-line" value="${html(l.qty)}" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>Custo (€)<input name="cost_${i}" data-input="purchase-line" value="${html(l.cost)}" inputmode="decimal" maxlength="14" placeholder="0,00" autocomplete="off"></label>${button('purchase-line-remove','','Trash2','icon-btn',i,'','aria-label="Remover artigo"')}</div>`).join('') || '<p class="muted">Ainda sem artigos.</p>';
}
const act = (app, path, body) => api(`/purchases/${encodeURIComponent(row(app).id)}/${path}`,{method:'POST',body:{...body,expected_updated_at:row(app).updated_at}});
const forms = {
  'purchase-search'(app,el,data) { app.purchaseQuery = data.q; return app.reload(); },
  async 'purchase-needs'(app,el,data) {
    const group = app.needs.items[Number(el.id.slice(5))], supplier = group.supplier_id || data.supplier_id;
    if (!supplier) throw new Error('Escolha o fornecedor.');
    const lines = group.lines.map((line,i) => ({line,qty:decimal(data['qty_' + i],line.name),cost:decimal(data['cost_' + i],'Custo'),on:data['pick_' + i] === 'on'})).filter(x => x.on && x.qty > 0).map(({line,qty,cost}) => {
      let left = qty;
      const allocations = line.allocations.map(a => { const give = Math.min(left,a.qty); left = Math.round((left - give) * 1000) / 1000; return {order_id:a.order_id,line_id:a.line_id,qty:give}; }).filter(a => a.qty > 0);
      return {product_id:line.product_id,name:line.name,ref:line.ref || '',qty,cost:cost || 0,pack:line.pack || 1,allocations};
    });
    if (!lines.length) throw new Error('Escolha pelo menos um artigo.');
    group.request ||= uid();
    const saved = await api('/purchases',{method:'POST',body:{supplier_id:supplier,location_id:group.location_id,lines,request_id:group.request}});
    await app.go('compras/' + saved.id);
    app.toast(`Compra ${saved.number} criada.`);
  },
  async 'purchase-new'(app,el,data) {
    const d = app.purchaseDraft;
    if (!data.supplier_id) throw new Error('Escolha o fornecedor.');
    if (!d.lines.length) throw new Error('Junte pelo menos um artigo.');
    const lines = d.lines.map((l,i) => ({product_id:l.id,name:l.name,ref:l.ref || '',pack:l.pack,qty:decimal(data['qty_' + i],l.name),cost:decimal(data['cost_' + i],'Custo') || 0,allocations:[]}));
    if (lines.some(l => !l.qty)) throw new Error('Indique a quantidade de cada artigo.');
    const saved = await api('/purchases',{method:'POST',body:{supplier_id:data.supplier_id,location_id:data.location_id || null,expected_on:data.expected_on || null,notes:data.notes,lines,request_id:d.request}});
    app.dismiss(); await app.go('compras/' + saved.id); app.toast(`Compra ${saved.number} criada.`);
  },
  async 'purchase-act'(app,el,data) {
    const result = await act(app,'action',{action:app.purchaseAction,expected_on:data.expected_on || null,reason:data.reason || ''});
    app.dismiss(); await app.reload();
    app.toast(result.late_orders ? `Data atualizada. ${result.late_orders} ${result.late_orders === 1 ? 'encomenda passa' : 'encomendas passam'} do prazo.` : 'Compra atualizada.');
  },
  async 'purchase-receipt'(app,el,data) {
    const lines = row(app).lines.map((l,i) => ({id:l.id,qty:decimal(data['qty_' + i],l.name) || 0,damaged:decimal(data['damaged_' + i],l.name) || 0,wrong:decimal(data['wrong_' + i],l.name) || 0,cost:decimal(data['cost_' + i],'Custo'),lot:data['lot_' + i] || '',expiry:data['expiry_' + i] || null})).filter(l => l.qty || l.damaged || l.wrong);
    if (!lines.length) throw new Error('Indique as quantidades recebidas.');
    const result = await act(app,'receive',{lines,note:data.note,finish:data.finish === 'on',request_id:app.purchaseRequest});
    app.dismiss(); await app.reload();
    app.toast([`Receção registada. ${result.served ? `${result.served} ${result.served === 1 ? 'encomenda servida' : 'encomendas servidas'}.` : ''}`.trim(),...result.alerts].join(' '));
  },
  async 'purchase-claim-save'(app,el,data) {
    if (data.outcome === 'credit' && !cents(data.credit,'Crédito')) throw new Error('Indique o valor do crédito, ou escolha outro resultado.');
    await act(app,'claims/' + encodeURIComponent(app.purchaseClaim.id),{outcome:data.outcome,credit_cents:data.outcome === 'credit' ? cents(data.credit,'Crédito') || 0 : 0,note:data.note});
    app.dismiss(); await app.reload(); app.toast('Diferença resolvida.');
  }
};
export default {
  async load(app,isCurrent) {
    const which = mode(app);
    if (which === 'detail') { const found = await api('/purchases/' + encodeURIComponent(app.ui.params[0])); if (isCurrent()) app.purchase = found; return; }
    const [data,suppliers] = await Promise.all([which === 'faltas' ? api('/purchases/needs') : api('/purchases' + query({state:FILTERS[which],q:app.purchaseQuery})),which === 'faltas' ? app.lookup('suppliers') : []]);
    if (!isCurrent()) return;
    if (which === 'faltas') { app.needs = data; app.purchaseSuppliers = suppliers; } else app.purchases = data;
  },
  view(app) {
    const which = mode(app);
    if (which === 'detail') return detailView(app);
    return pageHeading('Encomendar para clientes','O que falta nas encomendas em aberto, o que vem a caminho e a quem se compra.',writable(app) ? createButton('purchase-new','compra') : '',{rail:buyTabs(app,which === 'faltas' ? 'compras' : 'compras/' + which)}) + (which === 'faltas' ? needsView(app) : listView(app));
  },
  actions, forms,
  inputs: {'purchase-line'(app,el) { const [key,index] = el.name.split('_'); app.purchaseDraft.lines[Number(index)][key] = el.value; }},
  changes: {'purchase-product'(app,el) {
    const text = el.value.trim().toLowerCase(), d = app.purchaseDraft;
    if (!text) return;
    const coded = productsByCode(d.products,text);
    if (coded.length > 1) return app.toast('Vários artigos têm este código. Escreva a designação.');
    const found = coded[0] || d.products.find(p => p.name.toLowerCase() === text) || (list => list.length === 1 ? list[0] : null)(d.products.filter(p => p.name.toLowerCase().includes(text)));
    if (!found) return app.toast('Artigo não encontrado. Crie-o primeiro no catálogo.');
    el.value = '';
    if (d.lines.some(l => l.id === found.id)) return app.toast('Esse artigo já está na lista.');
    const pack = found.pack_size > 1 ? found.pack_size : 1, supplier = el.form.elements.supplier_id;
    if (!supplier.value && found.supplier_id) { supplier.value = found.supplier_id; supplier.dispatchEvent(new Event('change',{bubbles:true})); }
    const source = found.sources?.find(s => s.supplier_id === supplier.value), cost = source?.cost ?? found.cost;
    d.lines.push({id:found.id,name:found.name,ref:source?.ref || found.sku,pack,qty:'1',cost:cost ? numberText(Math.round(cost * pack * 10000) / 10000,true) : ''});
    drawLines(app);
    document.querySelector(`#purchase-new-lines [name=qty_${d.lines.length - 1}]`)?.select();
  }}
};
