// Balcão: ler, cobrar e entregar no mesmo ecrã. O servidor cria, paga, dá baixa e fecha de uma vez.
import {api, query} from '../api.js';
import {badge, button, empty, glyph, html, icon, pageHeading, select} from '../ui.js';
import {money, quantity} from '../model.js';
import {dealFor, priceFor} from '../pricing.js';
import {cameraAvailable, openScanner} from '../scanner.js';
import {printSheet} from '../print.js';
import {decimal, euro, cents, note, uid} from './kit.js';
import {findByCode, numberText, searchProducts, sharedCode} from './order-item-table.js';

const METHODS = [['cash','Numerário','Banknote'],['card','Cartão','CreditCard'],['mbway','MB Way','Smartphone'],['transfer','Transferência','Send']];
const fresh = () => ({lines:[],customer:'',method:'cash',discount:0,received:'',voucher:'',request:uid(),related:[],force:false,done:null,problem:''});
const sale = app => app.sale ||= fresh();
const places = app => { const {tenant,user,role} = app.session, all = tenant.locations || []; return role === 'member' && user.location_ids?.length ? all.filter(l => user.location_ids.includes(l.id)) : all; };
const products = app => app.cache.products || [];
const saleDeal = app => dealFor((app.cache.customers || []).find(c => c.id === sale(app).customer),app.session.tenant.price_groups);
const priced = (app, line) => priceFor(line.product,line.qty,app.clock.date,saleDeal(app));
const gross = (app, line) => Math.round(priced(app,line).price * line.qty * 100);
export function saleTotals(lines, discount, today, deal = null) {
  const sum = lines.reduce((total,line) => total + Math.round(priceFor(line.product,line.qty,today,deal).price * line.qty * 100),0);
  const saved = lines.reduce((total,line) => { const p = priceFor(line.product,line.qty,today,deal); return total + Math.round((p.base - p.price) * line.qty * 100); },0);
  return {sum,saved,total:Math.round(sum * (1 - (Number(discount) || 0) / 100))};
}
const totals = app => saleTotals(sale(app).lines,sale(app).discount,app.clock.date,saleDeal(app));

function add(app, product, qty = 1) {
  const s = sale(app), line = s.lines.find(x => x.product.id === product.id);
  if (line) line.qty = Math.round((line.qty + qty) * 1000) / 1000; else s.lines.push({product,qty});
  // A última mexida fica em cima, à vista de quem lê.
  s.last = product.id; s.problem = ''; s.force = false; s.done = null;
  findRelated(app);
}
let waiting;
function findRelated(app) {
  clearTimeout(waiting);
  waiting = setTimeout(async () => {
    const s = sale(app), ids = s.lines.map(x => x.product.id).slice(0,20).join(',');
    if (!ids) { s.related = []; return; }
    try { const {items} = await api('/sales/related' + query({ids})); if (app.sale === s) { s.related = items; paintRelated(app); } } catch { /* são só sugestões */ }
  },500);
}
const relatedHtml = s => s.related.length ? `<h3>Costuma ir junto</h3><div class="chip-row">${s.related.map(r => button('sale-add',`${r.name} · ${money(r.price)}`,'Plus','chip',r.id)).join('')}</div>` : '';
function paintRelated(app) { const box = document.getElementById('sale-related'); if (box) box.innerHTML = relatedHtml(sale(app)); }

const byCode = async (app, code) => (await findByCode(products(app),code)).filter(p => !p.discontinued);
const foundRows = (app, rows) => rows.map(p => `<button type="button" role="option" data-act="sale-add" data-value="${html(p.id)}" data-testid="sale-found-${html(p.id)}"><span><strong>${html(p.name)}</strong><small>${html([p.ean13,p.sku].filter(Boolean).join(' · '))}</small></span><b>${money(priceFor(p,1,app.clock.date,saleDeal(app)).price)}</b></button>`).join('');

function lineRow(app, line) {
  const p = priced(app,line), id = html(line.product.id);
  return `<li class="sale-line${sale(app).last === line.product.id ? ' is-last' : ''}" data-testid="sale-line-${id}">
    <span class="sale-name"><strong>${html(line.product.name)}</strong><small>${money(p.price)}${p.reason ? ` <s>${money(p.base)}</s>` : ''}${line.product.unit ? ' / ' + html(line.product.unit) : ''}</small>${p.label ? badge(p.label,'green',false) : ''}</span>
    <span class="stepper">${glyph('sale-step','Menos uma unidade','Minus','',line.product.id,'-1')}<input name="qty" value="${html(numberText(line.qty))}" inputmode="decimal" autocomplete="off" maxlength="9" aria-label="Quantidade de ${html(line.product.name)}" data-change="sale-qty" data-id="${id}" data-testid="sale-qty-${id}">${glyph('sale-step','Mais uma unidade','Plus','',line.product.id,'1')}</span>
    <b>${euro(gross(app,line))}</b>${glyph('sale-remove','Retirar da venda','X','',line.product.id)}</li>`;
}
export function changeDue(received, total) { try { const value = cents(received); return value === null ? null : value - total; } catch { return null; } }
function changeText(app) {
  if (sale(app).voucher.trim()) return 'O troco aparece depois de descontar o vale.';
  const due = changeDue(sale(app).received,totals(app).total);
  return due === null ? '' : due >= 0 ? `Troco <strong>${euro(due)}</strong>` : `Faltam <strong>${euro(-due)}</strong>`;
}
function receipt(app, order) {
  const {tenant,user} = app.session, contact = tenant.contact || {};
  return `<div class="receipt"><h1>${html(tenant.name)}</h1><p>${[contact.address,contact.tax_id && 'NIF ' + contact.tax_id,contact.phone].filter(Boolean).map(html).join('<br>')}</p>
    <p>${html(order.number)}<br>${html(new Intl.DateTimeFormat('pt-PT',{dateStyle:'short',timeStyle:'short'}).format(new Date()))} · ${html(user.name)}</p>
    <table>${order.items.map(i => `<tr><td colspan="2">${html(i.name)}</td></tr><tr><td>${quantity(i.qty)} × ${money(i.unit_price)}</td><td>${money(i.qty * i.unit_price)}</td></tr>`).join('')}
    ${order.discount_pct ? `<tr><td>Desconto</td><td>${quantity(order.discount_pct)}%</td></tr>` : ''}<tr class="receipt-total"><td>Total</td><td>${money(order.total)}</td></tr></table>
    <p>Talão de conferência. Não serve de fatura.</p></div>`;
}
function doneView(app, {order,change,method,gift}) {
  return `<section class="sale-done" data-testid="sale-done"><span class="sale-tick">${icon('Check',34)}</span><h2>Venda concluída</h2>
    <p class="sale-done-total">${money(order.total)}</p><p>${html(order.number)} · ${gift ? `Vale ${euro(gift)}${Math.round(order.total * 100) > gift ? ` · ${html(method)} ${euro(Math.round(order.total * 100) - gift)}` : ''}` : html(method)}</p>
    ${change > 0 ? `<p class="sale-change">Troco <strong>${euro(change)}</strong></p>` : ''}
    <div class="heading-actions">${button('sale-new','Nova venda','Plus','primary','','','autofocus')}${button('sale-receipt','Talão','Printer','secondary')}${button('go','Ver encomenda','ArrowUpRight','text-btn','encomendas/' + order.id)}</div></section>`;
}
function view(app) {
  const s = sale(app), head = pageHeading('Balcão','Leia os artigos, receba e entregue. Fica tudo registado num só passo.',s.lines.length && !s.done ? button('sale-clear','Esvaziar','Trash2','secondary') : '');
  if (s.done) return head + doneView(app,s.done);
  const customers = app.cache.customers || [], customer = customers.find(c => c.id === s.customer), t = totals(app), many = places(app);
  const methods = [...METHODS,customer && customer.credit_cents >= t.total && t.total ? ['credit',`Crédito (${euro(customer.credit_cents)})`,'Wallet'] : null,customer && (customer.payment_terms_days || app.session.role !== 'member') ? ['account','Fica em conta','Clock3'] : null].filter(Boolean);
  if (!methods.some(([key]) => key === s.method)) s.method = 'cash';
  return head + `<div class="sale-layout">
    <section class="sale-desk">
      <form id="sale-code" class="sale-reader" data-testid="sale-code"><label class="sr-only" for="sale-q">EAN, referência ou nome do artigo</label>
        <span>${icon('ScanBarcode',22)}<input id="sale-q" name="q" autocomplete="off" maxlength="120" placeholder="Leia o EAN ou escreva o nome" data-input="sale-find" autofocus enterkeyhint="done"></span>
        ${cameraAvailable() ? button('sale-camera','Câmara','Camera','secondary') : ''}</form>
      <div id="sale-results" class="sale-results" role="listbox" aria-label="Artigos encontrados"></div>
      ${s.lines.length ? `<ul class="sale-lines">${[...s.lines].reverse().map(line => lineRow(app,line)).join('')}</ul>` : empty('ScanBarcode','Pronto a vender','Cada leitura junta uma unidade. Também pode procurar pelo nome.')}
      <div id="sale-related" class="sale-related">${relatedHtml(s)}</div>
    </section>
    <form id="sale-finish" class="sale-till" data-testid="sale-finish">
      <div class="sale-total"><span>Total a receber</span><strong data-testid="sale-total">${euro(t.total)}</strong><small>${s.lines.length ? `${(n => `${quantity(n)} ${n === 1 ? 'unidade' : 'unidades'}`)(s.lines.reduce((n,x) => n + x.qty,0))}` : 'Sem artigos'}${t.saved > 0 ? ` · poupa ${euro(t.saved)}` : ''}</small></div>
      <div class="form-grid">${select('customer','Cliente',[['','Consumidor final'],...customers.map(c => [c.id,c.name])],s.customer,'data-change="sale-set"')}
        <label>Desconto (%)<input name="discount" value="${html(numberText(s.discount || ''))}" inputmode="decimal" maxlength="5" placeholder="0" autocomplete="off" data-change="sale-set" data-testid="sale-discount"></label></div>
      ${many.length > 1 ? select('place','Estabelecimento',many.map(l => [l.id,l.name]),s.place || many[0].id,'data-change="sale-set"') : ''}
      <fieldset class="pay-methods"><legend>Como paga</legend>${methods.map(([key,title,symbol]) => `<label class="pay-method"><input type="radio" name="method" value="${key}" ${key === s.method ? 'checked' : ''} data-change="sale-set">${icon(symbol)}<span>${html(title)}</span></label>`).join('')}</fieldset>
      ${s.method === 'cash' ? `<div class="cash-line"><label>Valor entregue (€)<input name="received" value="${html(s.received)}" inputmode="decimal" autocomplete="off" maxlength="12" placeholder="Certo" data-input="sale-received" data-testid="sale-received"></label><p id="sale-change" class="sale-change" role="status">${changeText(app)}</p></div>` : ''}
      <details class="other-details" ${s.voucher ? 'open' : ''}><summary>Tem um vale? ${icon('ChevronDown',16)}</summary><label>Código do vale<input name="voucher" value="${html(s.voucher)}" maxlength="12" autocomplete="off" autocapitalize="characters" placeholder="ABCD-2345" data-change="sale-set" data-testid="sale-voucher"></label><p class="field-help">Desconta o saldo do vale. O resto é pago pelo meio escolhido acima.</p></details>
      ${s.problem ? note('amber',s.problem,'',s.force === null ? button('sale-force','Vender na mesma','Check','secondary') : '') : ''}
      <p class="form-error" role="alert"></p>
      <button class="btn primary sale-pay" type="submit" ${s.lines.length ? '' : 'disabled'} data-testid="sale-submit">${icon('Check')}${s.method === 'account' ? 'Entregar e pôr em conta' : 'Receber e entregar'}</button>
    </form></div>`;
}
const focusReader = () => document.getElementById('sale-q')?.focus({preventScroll:true});
const lineOf = (app, el) => sale(app).lines.find(x => x.product.id === el.dataset.id);
const touched = app => { const s = sale(app); s.problem = ''; s.force = false; app.render(); };

export default {
  async load(app) { await Promise.all([app.lookup('products'),app.lookup('customers').catch(() => [])]); },
  ready: app => Boolean(app.cache.products),
  view,
  actions: {
    'sale-add'(app,el) {
      const s = sale(app), product = products(app).find(p => p.id === el.dataset.value) || s.found?.find(p => p.id === el.dataset.value);
      if (!product) return;
      add(app,product); app.render(); focusReader();
    },
    'sale-step'(app,el) {
      const line = lineOf(app,el), next = Math.round((line.qty + Number(el.dataset.value)) * 1000) / 1000;
      if (next <= 0) sale(app).lines = sale(app).lines.filter(x => x !== line); else line.qty = next;
      findRelated(app); touched(app);
    },
    'sale-remove'(app,el) { const line = lineOf(app,el); sale(app).lines = sale(app).lines.filter(x => x !== line); findRelated(app); touched(app); focusReader(); },
    'sale-clear'(app) { app.confirm({title:'Esvaziar a venda?',text:'Os artigos lidos saem da lista. Nada foi registado.',label:'Esvaziar',run:() => { app.sale = fresh(); app.render(); }}); },
    'sale-new'(app) { app.sale = fresh(); app.render(); focusReader(); },
    'sale-force'(app) { const s = sale(app); s.force = true; s.problem = ''; app.render(); document.getElementById('sale-finish').requestSubmit(); },
    'sale-receipt'(app) { printSheet(receipt(app,sale(app).done.order),{width:'receipt'}); },
    'sale-camera': app => openScanner({title:'Ler artigos',onClose:() => { app.render(); },onCode:async code => {
      const found = await byCode(app,code).catch(() => []), put = product => {
        add(app,product);
        const line = sale(app).lines.find(x => x.product.id === product.id);
        return {ok:true,title:product.name,detail:`${quantity(line.qty)} × ${money(priced(app,line).price)} · total ${euro(totals(app).total)}`};
      };
      if (!found.length) return {ok:false,title:'Artigo desconhecido',detail:code};
      return found.length > 1 ? sharedCode(found,put) : put(found[0]);
    }})
  },
  inputs: {
    'sale-find'(app,el) {
      const s = sale(app), text = el.value.trim(), box = document.getElementById('sale-results');
      const paint = rows => { s.found = rows; box.innerHTML = foundRows(app,rows) || (text.length > 1 && !/^\d+$/.test(text) ? '<p role="status">Nenhum artigo com este nome.</p>' : ''); };
      paint(text.length > 1 ? searchProducts(products(app),text,6) : []);
      clearTimeout(s.search);
      if (text.length > 2 && products(app).length >= 500) s.search = setTimeout(async () => { try { const {items} = await api('/products' + query({q:text,limit:6})); if (el.isConnected && el.value.trim() === text) paint(items); } catch { /* fica o que já está à vista */ } },220);
    },
    'sale-received'(app,el) { sale(app).received = el.value; document.getElementById('sale-change').innerHTML = changeText(app); }
  },
  changes: {
    'sale-qty'(app,el) {
      const line = lineOf(app,el);
      let qty;
      try { qty = decimal(el.value); } catch { qty = null; }
      if (!qty) { el.value = numberText(line.qty); return app.toast('Indique uma quantidade superior a zero.'); }
      line.qty = qty; touched(app);
    },
    'sale-set'(app,el) {
      const s = sale(app);
      if (el.name === 'discount') {
        let value = 0;
        try { value = decimal(el.value) || 0; } catch { value = 101; }
        if (value > 100) { el.value = ''; value = 0; app.toast('O desconto vai de 0 a 100%.'); }
        s.discount = value;
      } else s[el.name] = el.value;
      if (el.name === 'customer') s.discount = (app.cache.customers || []).find(c => c.id === el.value)?.discount_pct || 0;
      touched(app);
    }
  },
  forms: {
    async 'sale-code'(app,el,data) {
      const text = data.q.trim();
      if (!text) return;
      const s = sale(app), same = await byCode(app,text.replace(/\s/g,''));
      if (same.length > 1) {
        clearTimeout(s.search); s.found = same;
        const box = document.getElementById('sale-results');
        box.innerHTML = `<p role="status">${same.length} artigos com este EAN. Escolha o certo.</p>${foundRows(app,same)}`;
        return box.querySelector('button').focus();
      }
      const found = same[0] || (s.found?.length === 1 ? s.found[0] : null);
      if (!found) { app.toast(/^\d{8,}$/.test(text) ? 'Este código não está no catálogo.' : 'Escolha um dos artigos da lista.'); return el.elements.q.select(); }
      s.found = []; el.elements.q.value = '';
      add(app,found); app.render(); focusReader();
    },
    async 'sale-finish'(app,el,data) {
      const s = sale(app), t = totals(app), change = s.method === 'cash' ? changeDue(s.received,t.total) : null;
      if (!s.lines.length) throw new Error('Leia pelo menos um artigo.');
      if (!s.voucher.trim() && change !== null && change < 0) throw new Error(`O valor entregue não chega. Faltam ${euro(-change)}.`);
      const body = {lines:s.lines.map(x => ({product_id:x.product.id,qty:x.qty})),customer_id:s.customer || null,location_id:data.place || null,method:s.method,discount_pct:s.discount,expected_total_cents:t.total,sell_without_stock:s.force === true,request_id:s.request,...(s.voucher.trim() ? {voucher:s.voucher.trim()} : {})};
      try {
        const order = await api('/sales',{method:'POST',body});
        app.invalidate('customers');
        const gift = order.voucher_cents || 0, back = s.method === 'cash' && gift ? changeDue(s.received,t.total - gift) : change;
        s.done = {order,gift,change:back,method:{cash:'Numerário',card:'Cartão',mbway:'MB Way',transfer:'Transferência',credit:'Crédito do cliente',account:'Em conta'}[s.method]};
        app.render(); document.querySelector('[data-testid=sale-new]')?.focus();
        app.lookup('customers').catch(() => {});
      } catch (error) {
        if (error.status !== 409) throw error;
        // Preço mudado: recarrega o catálogo. Stock: a pessoa decide se confia na prateleira.
        s.force = /em stock/.test(error.message) ? null : false; s.problem = error.message;
        if (/preço/.test(error.message)) { app.invalidate('products'); await app.lookup('products'); s.lines = s.lines.map(x => ({...x,product:products(app).find(p => p.id === x.product.id) || x.product})); }
        app.render();
      }
    }
  }
};
