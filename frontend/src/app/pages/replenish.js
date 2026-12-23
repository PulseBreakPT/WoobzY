// Reposição: quando acaba, o que comprar, a quem, o que está parado e as etiquetas.
import {api, query} from '../api.js';
import {badge, button, empty, html, icon, pageHeading, searchBox, select} from '../ui.js';
import {money, quantity} from '../model.js';
import {ean13Svg} from '../ean13.js';
import {printSheet} from '../print.js';
import {priceFor} from '../pricing.js';
import {day, decimal, euro, facts, note, tabs, uid} from './kit.js';
import {numberText, searchProducts} from './order-item-table.js';

const VIEWS = {'':'runout',propostas:'proposals',fornecedores:'suppliers',parados:'idle',etiquetas:'labels'};
const NOTES = {runout:'Quantos dias dura cada artigo ao ritmo das vendas, e até quando encomendar.',proposals:'O que falta comprar, já agrupado por fornecedor. Reveja e aprove.',
  suppliers:'Preço, prazo e pontualidade lado a lado.',idle:'Artigos em stock que deixaram de sair, pelo dinheiro que prendem.',labels:'Escolha os artigos e imprima etiquetas com código de barras.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'runout';
const days = n => `${quantity(n)} ${Number(n) === 1 ? 'dia' : 'dias'}`;
const places = app => app.session.tenant.locations || [];
const LEVEL = {out:['Esgotado','red'],urgent:['Encomendar já','red'],soon:['Encomendar em breve','amber'],ok:['Folgado','green']};

function runoutView(app, d) {
  const urgent = d.items.filter(r => ['out','urgent'].includes(r.level)).length;
  if (!d.items.length) return empty('Box','Ainda sem ritmo de vendas',`A previsão usa as vendas dos últimos ${d.window} dias.`);
  return (urgent ? note('red',`${urgent} ${urgent === 1 ? 'artigo precisa' : 'artigos precisam'} de encomenda já`,'A próxima entrega do fornecedor já não chega antes de acabarem.',app.can('catalog:write') ? button('go','Ver propostas','ArrowUpRight','secondary','reposicao/propostas') : '') : '') +
    `<div class="table-frame"><table class="data-table stackable is-dense" data-testid="runout-table"><thead><tr><th>Artigo</th><th>Dura</th><th>Acaba</th><th>Disponível</th><th>A chegar</th><th>Por semana</th><th>Encomendar até</th><th></th></tr></thead><tbody>${d.items.map(r => `<tr data-testid="runout-${html(r.sku || r.id)}"><th scope="row"><strong>${html(r.name)}</strong><small>${html(r.supplier_name || 'Sem fornecedor')}</small></th>
      <td data-label="Dura"><span class="runway" data-ink="${LEVEL[r.level][1]}"><b>${days(r.days_left)}</b><i style="--bar:${Math.min(100,Math.round(r.days_left / 60 * 100))}%"></i></span></td><td data-label="Acaba">${r.days_left > 365 ? 'Mais de um ano' : day(r.runs_out_on)}${r.with_incoming_on ? `<small>com o que vem: ${day(r.with_incoming_on)}</small>` : ''}</td><td data-label="Disponível">${quantity(r.available)}</td><td data-label="A chegar">${quantity(r.incoming)}</td><td data-label="Por semana">${quantity(Math.round(r.per_week * 10) / 10)}</td><td data-label="Encomendar até">${r.level === 'ok' ? day(r.order_by) : `<strong class="${r.level === 'soon' ? '' : 'due-late'}">${r.order_by <= app.clock.date ? 'Hoje' : day(r.order_by)}</strong>`}</td><td>${badge(...LEVEL[r.level])}</td></tr>`).join('')}</tbody></table></div>
    <p class="field-help">Conta com as vendas dos últimos ${d.window} dias. Sem prazo do fornecedor, assume 7 dias.</p>`;
}
function proposalsView(app, d) {
  const drafts = d.drafts.length ? `<section class="page-section"><div class="section-heading"><h2>Rascunhos preparados sozinhos</h2></div><div class="record-list">${d.drafts.map(r => `<div class="record-row"><span class="record-main"><strong>${html(r.supplier_name)}</strong><small>${html(r.number)} · ${r.lines} ${r.lines === 1 ? 'artigo' : 'artigos'}</small></span><b>${euro(r.total_cents)}</b>${button('go','Rever e enviar','ArrowUpRight','secondary','compras/' + r.id)}</div>`).join('')}</div></section>` : '';
  const auto = d.automatic ? note('green','Reposição automática ligada','Todos os dias o Cais prepara o rascunho de compra. Nada é enviado sem a sua aprovação.',app.demo ? button('replenish-run','Preparar agora','Zap','secondary') : '') :
    note('blue','Quer que o rascunho apareça feito?','Com a reposição automática, o Cais prepara todos os dias a compra do que está a acabar.',app.can('settings:manage') ? button('go','Ligar nas regras','Settings','secondary','definicoes/regras') : '');
  return auto + drafts + (d.items.length ? `<div class="card-list is-wide">${d.items.map(g => `<form class="flow-card" id="replenish-${html(g.supplier_id)}" data-form="replenish-approve" data-supplier="${html(g.supplier_id)}" data-testid="proposal-${html(g.supplier_id)}"><header><div><strong>${html(g.supplier_name)}</strong><small>Chega por volta de ${day(g.eta) || 'data por definir'}</small></div><b class="card-total">${euro(g.value_cents)}</b></header>
      ${g.below_minimum_cents ? note('amber',`Faltam ${euro(g.below_minimum_cents)} para a encomenda mínima`,g.shipping_cents ? `Abaixo do mínimo, os portes são ${euro(g.shipping_cents)}.` : '') : ''}
      <ul class="proposal-lines">${g.lines.map((l,i) => `<li><label class="check-line"><input type="checkbox" name="use_${i}" checked><span><strong>${html(l.name)}</strong><small>Há ${quantity(l.available)}${l.incoming ? `, vêm ${quantity(l.incoming)}` : ''} · saem ${quantity(Math.round(l.per_week))} por semana${l.days_left !== null ? ` · dura ${days(l.days_left)}` : ''}</small></span></label><label>${l.pack > 1 ? `Embalagens de ${quantity(l.pack)}` : 'Quantidade'}<input name="qty_${i}" value="${html(numberText(l.qty))}" inputmode="decimal" autocomplete="off" maxlength="9" data-testid="proposal-qty-${i}"></label><span>${money(l.cost)}</span></li>`).join('')}</ul>
      <p class="form-error" role="alert"></p><footer><button class="btn primary" type="submit" value="send" data-testid="proposal-send">${icon('Send')}Aprovar e encomendar</button><button class="btn secondary" type="submit" value="draft">${icon('FileText')}Guardar rascunho</button></footer></form>`).join('')}</div>` : empty('CircleCheck','Nada para repor','O que há e o que vem a caminho chega até à próxima entrega.'));
}
function suppliersView(app, d) {
  const best = (rows, key, low) => { const values = rows.map(r => r[key]).filter(v => v !== null && v !== undefined); return values.length > 1 ? (low ? Math.min(...values) : Math.max(...values)) : null; };
  const lead = best(d.suppliers,'real_days',true);
  return `<section class="page-section"><div class="section-heading"><h2>Fornecedores</h2></div><div class="table-frame"><table class="data-table stackable"><thead><tr><th>Fornecedor</th><th>Prazo prometido</th><th>Prazo real</th><th>A tempo</th><th>Reclamações</th><th>Comprado</th></tr></thead><tbody>${d.suppliers.map(s => `<tr><th scope="row"><strong>${html(s.name)}</strong><small>${s.sample ? `${s.sample} ${s.sample === 1 ? 'entrega avaliada' : 'entregas avaliadas'}` : 'Sem histórico'}</small></th><td data-label="Prometido">${s.lead_days === null ? '—' : days(s.lead_days)}</td><td data-label="Real">${s.real_days === null ? '—' : `<span class="${s.real_days === lead ? 'is-best' : ''}">${days(s.real_days)}</span>`}</td><td data-label="A tempo">${s.on_time_pct === null ? '—' : `<span class="${s.on_time_pct < 80 ? 'due-late' : ''}">${s.on_time_pct}%</span>`}</td><td data-label="Reclamações">${s.claims}</td><td data-label="Comprado">${euro(s.spent_cents)}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="page-section"><div class="section-heading"><h2>O mesmo artigo, vários fornecedores</h2></div>${d.products.length ? `<div class="compare-list">${d.products.map(p => `<article data-testid="compare-${html(p.id)}"><h3>${html(p.name)}${p.saving_cents && p.options[0].supplier_id === p.best_id && !p.options[0].current ? badge(`Poupa ${euro(p.saving_cents)} por unidade`,'green',false) : ''}</h3><div class="compare-options">${p.options.map(o => `<div class="compare-option${o.supplier_id === p.best_id ? ' is-best' : ''}"><header><strong>${html(o.name)}</strong>${o.supplier_id === p.best_id ? badge('Melhor escolha','green',false) : ''}</header>
      <dl><div><dt>Custo</dt><dd>${o.cost === null || o.cost === undefined ? '—' : money(o.cost)}</dd></div><div><dt>Prazo</dt><dd>${o.lead_days === null || o.lead_days === undefined ? '—' : days(o.lead_days)}</dd></div><div><dt>A tempo</dt><dd>${o.on_time_pct === null ? '—' : o.on_time_pct + '%'}</dd></div><div><dt>Mínimo</dt><dd>${o.min_qty ? quantity(o.min_qty) : '—'}</dd></div></dl>
      ${o.current ? '<small>Fornecedor atual</small>' : button('supplier-switch','Passar a comprar aqui','Check','secondary',o.supplier_id,p.id)}</div>`).join('')}</div></article>`).join('')}</div>` : empty('Truck','Só há um fornecedor por artigo','Junte outro fornecedor na ficha do produto para os comparar.')}</section>
    <p class="field-help">A melhor escolha pesa o preço (metade), o prazo (um quarto) e a pontualidade (um quarto).</p>`;
}
function idleView(app, d) {
  const chosen = app.idleDays || '60';
  return `<div class="segments" role="group" aria-label="Sem vender há">${['30','60','90','180'].map(n => button('idle-days',`${n} dias`,'','segment' + (n === chosen ? ' active' : ''),n,'',`aria-pressed="${n === chosen}"`)).join('')}</div>` +
    (d.items.length ? facts([['Artigos parados',String(d.items.length)],['Dinheiro preso',euro(d.tied_cents),'amber']]) + `<div class="record-list">${d.items.map(r => `<div class="record-row" data-testid="idle-${html(r.sku || r.id)}"><span class="record-main"><strong>${html(r.name)}</strong><small>${r.last_sale ? `Última venda ${day(r.last_sale)}` : 'Nunca se vendeu'} · ${quantity(r.on_hand)} em stock</small></span><span class="big-number">${r.cost_known ? euro(r.tied_cents) : '—'}<small>${r.cost_known ? `parado há ${days(r.quiet_days)}` : 'sem custo na ficha'}</small></span>${button('idle-promo','Fazer promoção','Tag','secondary','',r.id)}</div>`).join('')}</div>` : empty('CircleCheck','Tudo a sair',`Nenhum artigo está há ${chosen} dias sem vender.`));
}
function labelsView(app) {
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
export default {
  async load(app,isCurrent) {
    const which = current(app), where = {location_id:app.stockPlace};
    if (which === 'labels') { await app.lookup('products'); if (isCurrent()) app.replenish = {which,data:{}}; return; }
    const data = await api({runout:'/planning/runout' + query(where),proposals:'/planning/replenish' + query(where),suppliers:'/planning/suppliers',idle:'/planning/idle' + query({...where,days:app.idleDays || '60'})}[which]);
    if (isCurrent()) app.replenish = {which,data};
  },
  view(app) {
    const which = current(app), d = app.replenish?.which === which ? app.replenish.data : null, path = 'reposicao' + (app.ui.params[0] ? '/' + app.ui.params[0] : ''), write = app.can('catalog:write'), all = places(app);
    const head = pageHeading('Reposição',NOTES[which],'',{rail:tabs('Vistas de reposição',path,[['reposicao','Previsão'],write && ['reposicao/propostas','Propostas'],write && ['reposicao/fornecedores','Comparar fornecedores'],write && ['reposicao/parados','Parados'],['reposicao/etiquetas','Etiquetas']])});
    const place = all.length > 1 && ['runout','proposals','idle'].includes(which) ? `<div class="catalog-lookup">${select('place','Estabelecimento',all.map(l => [l.id,l.name]),d?.location_id || app.stockPlace || all[0].id,'data-change="replenish-place"')}</div>` : '';
    return d ? head + place + {runout:runoutView,proposals:proposalsView,suppliers:suppliersView,idle:idleView,labels:labelsView}[which](app,d) : head;
  },
  actions: {
    'idle-days'(app,el) { app.idleDays = el.dataset.value; return app.reload(); },
    async 'replenish-run'(app) { const {created} = await api('/planning/replenish/run',{method:'POST',body:{}}); await app.reload(); app.toast(created ? `${created} ${created === 1 ? 'rascunho preparado' : 'rascunhos preparados'}.` : 'Não há nada novo para preparar.'); },
    'supplier-switch'(app,el) {
      const p = app.replenish.data.products.find(x => x.id === el.dataset.id), o = p.options.find(x => x.supplier_id === el.dataset.value);
      app.confirm({title:'Mudar de fornecedor?',text:`${p.name} passa a ser comprado a ${o.name}${o.cost ? `, a ${money(o.cost)}` : ''}. As compras já feitas não mudam.`,label:'Mudar',run:async () => { await api(`/products/${encodeURIComponent(p.id)}/supplier`,{method:'POST',body:{supplier_id:o.supplier_id}}); app.invalidate('products'); await app.reload(); app.toast('Fornecedor atualizado.'); }});
    },
    'labels-print'(app) {
      const all = app.cache.products, size = app.labelSize || 'a4';
      printSheet(`<div class="label-sheet">${Object.entries(app.labels).flatMap(([id,count]) => { const p = all.find(x => x.id === id); return p ? Array(count).fill(labelHtml(app,p)) : []; }).join('')}</div>`,{width:size});
    },
    'labels-clear'(app) { app.labels = {}; app.render(); }
  },
  changes: {
    'replenish-place'(app,el) { app.stockPlace = el.value; return app.reload(); },
    'label-size'(app,el) { app.labelSize = el.value; },
    'label-count'(app,el) { const n = Math.min(500,Math.max(0,parseInt(el.value,10) || 0)); if (n) app.labels[el.dataset.id] = n; else delete app.labels[el.dataset.id]; app.render(); }
  },
  forms: {
    'label-search'(app,el,data) { app.labelQuery = data.q.trim(); app.render(); },
    async 'replenish-approve'(app,el,data,button) {
      const group = app.replenish.data.items.find(g => g.supplier_id === el.dataset.supplier), send = button?.value !== 'draft';
      const lines = group.lines.map((l,i) => ({product_id:l.product_id,qty:data['use_' + i] === 'on' ? decimal(data['qty_' + i],l.name) : 0})).filter(l => l.qty > 0);
      if (!lines.length) throw new Error('Escolha pelo menos um artigo.');
      group.request ||= uid();
      const saved = await api('/planning/replenish',{method:'POST',body:{supplier_id:group.supplier_id,location_id:app.replenish.data.location_id,lines,send,request_id:group.request}});
      await app.reload(); app.toast(send ? `Compra ${saved.number} registada como enviada. Envie-a ao fornecedor em Compras.` : `Rascunho ${saved.number} guardado.`);
    }
  }
};
