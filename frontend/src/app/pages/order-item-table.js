import {api, ApiError, query} from '../api.js';
import {blankChoice} from './shared.js';
import {eanPhotoControl, internalEan, validEan13} from './order-ean-reader.js';
import {fold, money} from '../model.js';
import {button, field, glyph, html, positionPopup, select} from '../ui.js';
import {isFilled, lineSubtotal} from './order-wizard-model.js';
import {dealFor, priceFor} from '../pricing.js';

export const MAX_LINES = 100;
const CATALOG_PAGE = 500;
let nextKey = 0;

// Aceita 1234,5 · 1.234,50 · 1234.5 · "12,50 €". Devolve o número com ponto decimal; texto inválido fica por reconhecer.
export function parseDecimal(value, {price = false} = {}) {
  const text = String(value ?? '').replace(/[\s\u00a0\u202f€]/g,'');
  if (!text) return '';
  const comma = text.lastIndexOf(','), dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    const [decimal,thousands] = comma > dot ? [',','.'] : ['.',','];
    return text.replaceAll(thousands,'').replace(decimal,'.');
  }
  const mark = comma >= 0 ? ',' : dot >= 0 ? '.' : '';
  if (!mark) return text;
  if (text.split(mark).length > 2) return text.replaceAll(mark,'');
  // Um PVP não tem milésimas: 1.250 só pode ser mil duzentos e cinquenta.
  if (price && mark==='.' && /^[1-9]\d{0,2}\.\d{3}$/.test(text)) return text.replace('.','');
  return text.replace(mark,'.');
}
const plain = value => /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value ?? '')) ? Number(value) : NaN;
const decimals = value => (String(value).split('.')[1] || '').length;
export function numberText(value, price = false) {
  if (value === '' || value === null || value === undefined) return '';
  const number = plain(value);
  if (!Number.isFinite(number)) return String(value);
  return (price && decimals(value) <= 2 ? number.toFixed(2) : String(value)).replace('.',',');
}

export function newRow(item = {}) {
  return {product_id:null,name:'',sku:'',ean13:'',supplier_id:'',supplier_due:'',qty:'1',unit_price:'',details:[],questions:null,...item,key:nextKey++};
}
export function wizardRows(items = []) {
  const rows = items.map(newRow);
  if (rows.length < MAX_LINES) rows.push(newRow());
  return rows;
}
const answer = (row, label) => String((row.details || []).find(d => d.label === label)?.value ?? '');
export const dealOf = app => { const w = app.orderWizard; return dealFor(w?.customers?.find(c => c.id === w.draft?.customer_id),app.session?.tenant?.price_groups); };
const priced = (app, product, qty) => priceFor(product,qty,app.clock?.date,dealOf(app));
export function rowIssue(row) {
  if (row.ean13 && !validEan13(row.ean13)) return {field:'ean13',text:/^\d{13}$/.test(row.ean13) ? 'O EAN não confere. Verifique os algarismos.' : 'O EAN tem 13 algarismos.'};
  if (!row.name?.trim()) return {field:'name',text:'Falta a designação.'};
  // As linhas antigas sem código continuam editáveis; tudo o que entra agora tem EAN.
  if (!row.ean13 && !row.shipping && !row.line_id) return {field:'ean13',missing:true,text:'Falta o EAN.'};
  const qty = plain(row.qty), price = row.unit_price === '' ? 0 : plain(row.unit_price);
  if (!(qty > 0 && qty <= 1_000_000)) return {field:'qty',text:'Indique uma quantidade superior a zero.'};
  if (qty < committed(row)) return {field:'qty',text:`Já foram ${row.service ? 'realizadas' : 'recebidas'} ${numberText(committed(row))}. A quantidade não pode ser inferior.`};
  if (!(price >= 0 && price <= 1_000_000_000)) return {field:'unit_price',text:'Indique um PVP válido.'};
  if (row.discount_pct && !(Number(String(row.discount_pct).replace(',','.')) >= 0 && Number(String(row.discount_pct).replace(',','.')) <= 100)) return {field:'discount_pct',text:'O desconto vai de 0 a 100%.'};
  const missing = (row.questions || []).find(q => q.required && !answer(row,q.label).trim());
  if (missing) return {field:'ask',ask:missing.label,text:`Falta indicar: ${missing.label}.`};
  const wrong = (row.questions || []).find(q => q.type === 'number' && answer(row,q.label).trim() && !/^\d+([.,]\d+)?$/.test(answer(row,q.label).trim()));
  if (wrong) return {field:'ask',ask:wrong.label,text:`${wrong.label}: escreva só o número.`};
  if (!row.line_id && decimals(row.unit_price) > 2) return {field:'unit_price',text:'O PVP tem no máximo duas casas decimais.'};
  return null;
}
export function rowHint(row, products = [], today = '', deal = null) {
  if (!row.name?.trim()) return null;
  const product = row.product_id && products.find(p => p.id === row.product_id);
  const right = product && priceFor(product,Number(row.qty) || 0,today,deal);
  if (right?.price > 0 && right.price !== Number(row.unit_price || 0)) return {text:`${right.label || 'No catálogo'}: ${money(right.price)}`,restore:true};
  if (right?.label) return {text:`${right.label} · antes ${money(right.base)}`};
  return row.touched && Number(row.unit_price || 0) === 0 ? {text:'Sem PVP'} : row.stock ? {text:row.stock} : null;
}
// Um código lido aos grupos (5601 2345 …) é um só número.
const searchText = text => /^[\d\s]+$/.test(text) ? String(text).replace(/\s/g,'') : fold(text);
export function searchProducts(products, text, limit = 6) {
  const words = searchText(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return products.map(product => ({product,name:fold(product.name),all:fold([product.name,product.sku,product.ean13,...(product.codes || [])].filter(Boolean).join(' '))}))
    .filter(entry => words.every(word => entry.all.includes(word)))
    .sort((a,b) => (b.product.ean13 || '').startsWith(words[0]) - (a.product.ean13 || '').startsWith(words[0]) || b.name.startsWith(words[0]) - a.name.startsWith(words[0]) || a.name.localeCompare(b.name,'pt'))
    .slice(0,limit).map(entry => entry.product);
}
export const codesOf = product => [product.ean13,...(product.codes || [])].filter(Boolean);
// Dois artigos podem ter o mesmo EAN: quem procura recebe todos e, havendo vários, a pessoa escolhe.
export function productsByCode(products, code) {
  const value = String(code || '').trim();
  if (!value) return [];
  return validEan13(value) ? products.filter(p => codesOf(p).includes(value)) : products.filter(p => p.sku && fold(p.sku) === fold(value));
}
export function productByCode(products, code) {
  const same = productsByCode(products,code);
  return same.length === 1 ? same[0] : null;
}
// Num catálogo grande só parte está carregada: o servidor diz quem mais tem este EAN.
export async function findByCode(products, code) {
  const known = productsByCode(products,code);
  if (products.length < CATALOG_PAGE || !validEan13(code)) return known;
  const {matches} = await api('/product-lookup' + query({ean13:code})).catch(error => { if (known.length) return {matches:[]}; throw error; });
  return [...known,...matches.filter(p => !known.some(k => k.id === p.id))];
}
export const sharedCode = (products, run) => ({ok:false,title:'Vários artigos com este EAN',detail:'Escolha o que tem na mão.',
  choices:products.slice(0,8).map(p => ({label:p.name,detail:[p.sku,p.variant,money(p.price)].filter(Boolean).join(' · '),run:() => run(p)}))});
// O mesmo artigo lido duas vezes soma na linha que já existe.
export function matchingRow(rows, row, product) {
  // Dois artigos por medida raramente são iguais: cada um fica na sua linha.
  if (product.questions?.length) return null;
  return rows.find(other => other !== row && isFilled(other) &&
    (product.id && other.product_id ? other.product_id === product.id : product.ean13 && codesOf(product).includes(other.ean13)) &&
    (!product.supplier_id || !other.supplier_id || other.supplier_id === product.supplier_id)) || null;
}

const HEADER = {ean13:/^(ean|ean13|codigo|codigo de barras|cod\.?)$/,name:/^(designacao|descricao|artigo|produto|nome)$/,qty:/^(quantidade|qtd\.?|quant\.?|qt\.?|unidades)$/,
  unit_price:/^(pvp|preco|preco unitario|p\. unit\.?|valor)( \(?€\)?)?$/};
// Linhas copiadas do Excel, com ou sem cabeçalho. Sem cabeçalho: código, designação, quantidade e PVP.
export function parsePasted(text) {
  const lines = String(text || '').split(/\r?\n/).filter(line => line.trim());
  const mark = lines.some(line => line.includes('\t')) ? '\t' : ';';
  const table = lines.map(line => line.split(mark).map(cell => cell.trim().replace(/^"(.*)"$/,'$1')));
  let map = null;
  if (table.length) {
    const found = table[0].map(cell => Object.keys(HEADER).find(key => HEADER[key].test(fold(cell))));
    if (found.includes('name') || found.filter(Boolean).length > 1) { map = found; table.shift(); }
  }
  return table.map(cells => {
    const row = {};
    const put = (key,value) => { if (value && row[key] === undefined) row[key] = key === 'qty' || key === 'unit_price' ? parseDecimal(value,{price:key === 'unit_price'}) : value; };
    if (map) cells.forEach((cell,index) => map[index] && put(map[index],cell));
    else for (const cell of cells) {
      if (/^\d{13}$/.test(cell) && row.ean13 === undefined) put('ean13',cell);
      else if (row.name !== undefined && Number.isFinite(plain(parseDecimal(cell)))) put(row.qty === undefined ? 'qty' : 'unit_price',cell);
      else if (row.name === undefined && !Number.isFinite(plain(parseDecimal(cell)))) put('name',cell);
      else if (row.name === undefined && row.ean13 !== undefined) put(row.qty === undefined ? 'qty' : 'unit_price',cell);
    }
    if (row.name) row.name = row.name.slice(0,160);
    return row;
  }).filter(row => row.name || row.ean13);
}

const cell = (row, key, label, value, attrs) =>
  `<input name="item_${row}_${key}" value="${html(value)}" aria-label="${label}" data-cell="${key}" data-testid="input-item-${row}-${key.replace('_','-')}" autocomplete="off" ${attrs}>`;
// Só fica presa a linha que já se moveu: recebida ou, num serviço, realizada.
const committed = item => Number((item.service ? item.delivered_qty : item.received_qty) || 0);
const isLocked = item => committed(item) > 0;
// Artigo feito por medida: o que é preciso saber para o fazer, logo por baixo da linha.
function askRow(row) {
  if (!row.questions?.length) return '';
  const name = i => `item_${row.key}_ask_${i}`;
  return `<tr class="row-more row-ask"><td colspan="6"><div>${row.questions.map((q,i) => {
    const title = html(q.label) + (q.required ? '' : ' <small>(opcional)</small>'), attrs = `data-ask="${html(q.label)}"`;
    return q.type === 'choice' ? select(name(i),title,[['','Escolher'],...q.options.map(o => [o,o])],answer(row,q.label),attrs) : field(name(i),title,answer(row,q.label),`${attrs} maxlength="200" autocomplete="off" ${q.type === 'number' ? 'inputmode="decimal"' : ''}`);
  }).join('')}</div></td></tr>`;
}
export function itemRow(app, item, index) {
  const locked = isLocked(item);
  const fixed = locked ? `readonly title="Linha já ${item.service ? 'realizada' : 'recebida'}: só pode mudar a quantidade e o PVP"` : '';
  return `<tbody class="order-row" data-item="${index}" data-testid="wizard-item-${index}"><tr>
    <td class="cell-ean" data-label="EAN">${cell(index,'ean13','EAN',item.ean13,`inputmode="numeric" maxlength="40" placeholder="EAN" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="product-options" ${fixed}`)}${locked ? '' : eanPhotoControl(index) + button('order-item-find','Procurar','Search','text-btn ean-find',index,'','aria-haspopup="dialog" aria-label="Procurar artigo por EAN ou designação"')}</td>
    <td class="cell-name" data-label="Designação">${cell(index,'name','Designação',item.name,`maxlength="160" placeholder="Designação do artigo" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="product-options" ${fixed}`)}<div class="row-note" data-row-note></div></td>
    <td class="cell-qty" data-label="Quantidade">${cell(index,'qty','Quantidade',numberText(item.qty),'inputmode="decimal" maxlength="14"')}</td>
    <td class="cell-price" data-label="PVP">${cell(index,'unit_price','PVP em euros',numberText(item.unit_price,true),'inputmode="decimal" maxlength="16" placeholder="0,00"')}</td>
    <td class="cell-total" data-label="Total"><strong data-line-total="${index}" data-testid="wizard-line-total-${index}">${isFilled(item) ? lineSubtotal(item) : ''}</strong></td>
    <td class="cell-actions">${glyph('order-item-more','Desconto, IVA e fornecedor','ChevronDown','','',index)}${locked ? '' : glyph('order-item-remove','Remover artigo','Trash2','','',index)}</td>
  </tr>${askRow(item)}</tbody>`;
}
const isService = (app, row) => row.service || app.orderWizard.products?.find(p => p.id === row.product_id)?.type === 'service';
function moreRow(app, row) {
  const name = key => `item_${row.key}_${key}`, locked = isLocked(row);
  return `<tr class="row-more"><td colspan="6"><div>
    ${field(name('sku'),'Referência (SKU)',row.sku,`maxlength="40" data-cell="sku" ${locked ? 'readonly' : ''}`)}
    ${select(name('supplier_id'),'Fornecedor',blankChoice(app.orderWizard.suppliers,'Não definido'),row.supplier_id,`data-cell="supplier_id" ${locked ? 'disabled' : ''}`)}
    ${field(name('discount_pct'),'Desconto (%)',row.discount_pct ? numberText(row.discount_pct) : '','inputmode="decimal" maxlength="6" placeholder="0" autocomplete="off" data-cell="discount_pct"')}
    ${select(name('vat_rate'),'IVA',[['','Do produto'],['23','23%'],['13','13%'],['6','6%'],['0','Isento']],row.vat_rate ?? '','data-cell="vat_rate"')}
    ${isService(app,row) ? select(name('performer_id'),'Quem realiza',[['','Por definir'],...(app.members || []).map(m => [m.user_id,m.name])],row.performer_id,'data-cell="performer_id"') : ''}
    ${field(name('supplier_due'),'Prazo do fornecedor',row.supplier_due || '','type="date" data-cell="supplier_due"')}
  </div></td></tr>`;
}
export function itemTable(app) {
  return `<div class="order-table-frame"><table class="order-table" id="order-items" data-testid="order-items">
    <thead><tr><th scope="col">EAN</th><th scope="col">Designação</th><th scope="col">Quantidade</th><th scope="col">PVP</th><th scope="col">Total</th><th scope="col"><span class="sr-only">Ações</span></th></tr></thead>
    ${app.orderWizard.rows.map(row => itemRow(app,row,row.key)).join('')}
  </table></div>
  <div class="ui-select-content product-options" id="product-options" role="listbox" aria-label="Produtos do catálogo" popover="manual"></div>
  <div class="ui-select-content product-options product-finder" id="product-finder" role="dialog" aria-label="Procurar artigo" popover="auto">
    <label class="finder-field"><span class="sr-only">EAN ou designação</span><input type="search" placeholder="EAN ou designação" maxlength="120" autocomplete="off" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="finder-results" data-testid="input-product-finder"></label>
    <div id="finder-results" role="listbox" aria-label="Artigos encontrados"></div>
  </div>
  <p class="sr-only" role="status" id="order-table-status"></p>`;
}

const table = () => document.getElementById('order-items');
const bodyOf = row => table()?.querySelector(`[data-item="${row.key}"]`);
const inputOf = (row, key) => bodyOf(row)?.querySelector(`[data-cell="${key}"]`);
const rowOf = (w, el) => w.rows.find(row => String(row.key) === el.closest('[data-item]')?.dataset.item);
export function focusCell(row, key, all = true) {
  const input = inputOf(row,key);
  if (!input) return;
  input.focus({preventScroll:true});
  input.scrollIntoView({block:'nearest'});
  if (all && input.value) input.select?.();
}
function say(text) { const status = document.getElementById('order-table-status'); if (status) status.textContent = text; }

export function markIssue(app, row, issue) {
  row.touched = true;
  paint(app,row);
  if (issue.ask) { const input = bodyOf(row)?.querySelector(`[data-ask="${CSS.escape(issue.ask)}"]`); (input?.closest('label')?.querySelector('button') || input)?.focus(); }
  else focusCell(row,issue.field);
}
const notes = new WeakMap();
function paint(app, row) {
  const body = bodyOf(row);
  if (!body) return;
  const issue = row.touched && isFilled(row) ? rowIssue(row) : null;
  const products = app?.orderWizard.products;
  const hint = issue ? null : row.note ? {text:row.note} : products && isFilled(row) ? rowHint(row,products,app.clock?.date,dealOf(app)) : null;
  body.classList.toggle('has-issue',Boolean(issue));
  body.classList.toggle('is-blank',!isFilled(row));
  body.querySelectorAll('[data-cell]').forEach(input => {
    if (issue?.field === input.dataset.cell) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid');
  });
  body.querySelectorAll('[data-ask]').forEach(input => { if (issue?.ask === input.dataset.ask) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid'); });
  const note = body.querySelector('[data-row-note]');
  const content = issue ? html(issue.text) + (issue.missing ? ` ${button('order-item-code','Gerar EAN interno','','text-btn',row.key)}` : '') : hint ? html(hint.text) + (hint.restore ? ` ${button('order-item-price','Repor','','text-btn',row.key)}` : '') : '';
  // Refazer a nota a meio de um clique faria perder o botão que lá está.
  if (notes.get(note) !== content) { note.innerHTML = content; notes.set(note,content); }
  body.querySelector('[data-line-total]').textContent = isFilled(row) ? lineSubtotal(row) : '';
}
export const repaintRow = (app, row) => paint(app,row);
function show(row) {
  const body = bodyOf(row), old = body?.querySelector('.row-ask');
  old?.remove(); if (row.questions?.length) body?.firstElementChild.insertAdjacentHTML('afterend',askRow(row));
  for (const key of ['ean13','name','sku']) { const input = inputOf(row,key); if (input) input.value = row[key] || ''; }
  for (const key of ['qty','unit_price']) { const input = inputOf(row,key); if (input) input.value = numberText(row[key],key === 'unit_price'); }
  const supplier = inputOf(row,'supplier_id');
  if (supplier) { supplier.value = row.supplier_id || ''; supplier.dispatchEvent(new Event('change',{bubbles:true})); }
}
export function ensureBlank(app) {
  const w = app.orderWizard, last = w.rows.at(-1);
  if (last && !isFilled(last)) return last;
  if (w.rows.length >= MAX_LINES) return null;
  const row = newRow();
  w.rows.push(row);
  table()?.insertAdjacentHTML('beforeend',itemRow(app,row,row.key));
  paint(app,row);
  return row;
}
export function removeRow(app, row) {
  const w = app.orderWizard, index = w.rows.indexOf(row);
  if (index < 0) return;
  bodyOf(row)?.remove();
  w.rows.splice(index,1);
  ensureBlank(app);
  focusCell(w.rows[Math.min(index,w.rows.length-1)],'ean13');
  say(`${row.name || 'Linha'} removido.`);
}
export function toggleMore(app, row, el) {
  const body = bodyOf(row), open = body.querySelector('.row-more');
  if (open) open.remove(); else body.insertAdjacentHTML('beforeend',moreRow(app,row));
  el.setAttribute('aria-expanded',String(!open));
}
export function restorePrice(app, row, changed) {
  const product = app.orderWizard.products.find(p => p.id === row.product_id);
  if (!product) return;
  row.unit_price = String(priced(app,product,Number(row.qty) || 0).price); row.auto = true;
  show(row); paint(app,row); changed(); focusCell(row,'unit_price');
}

// Enquanto o preço for o do catálogo, acompanha a quantidade e as promoções.
function followPrice(app, row) {
  const product = row.auto && app.orderWizard.products.find(p => p.id === row.product_id);
  if (!product) return;
  const next = String(priced(app,product,Number(row.qty) || 0).price);
  if (next === row.unit_price) return;
  row.unit_price = next;
  const input = inputOf(row,'unit_price');
  if (input) input.value = numberText(next,true);
}
// Outro cliente, outro preço combinado: mudam só as linhas em que ninguém escreveu o preço à mão.
export function repriceRows(app) {
  for (const row of app.orderWizard.rows || []) { followPrice(app,row); if (bodyOf(row)) paint(app,row); }
}
export function addProduct(app, product, changed) {
  const row = ensureBlank(app);
  if (!row) return null;
  const target = choose(app,row,product);
  changed(); ensureBlank(app);
  return target;
}
function fill(app, row, product) {
  Object.assign(row,{product_id:product.id,name:product.name,sku:product.sku || '',ean13:product.ean13 || (!row.product_id && validEan13(row.ean13) ? row.ean13 : ''),
    supplier_id:product.supplier_id || row.supplier_id || '',service:product.type === 'service',unit_price:'',note:'',auto:true,questions:product.questions?.length ? product.questions : null,details:row.product_id === product.id ? row.details : []});
  if (!(plain(row.qty) > 0)) row.qty = '1';
  row.unit_price = String(product.price === null || product.price === undefined ? '' : priced(app,product,plain(row.qty)).price);
}
// Devolve a linha onde o artigo ficou: a atual, ou a que já o tinha.
function choose(app, row, product) {
  const w = app.orderWizard;
  if (!w.products.some(p => p.id === product.id)) w.products.push(product);
  const target = matchingRow(w.rows,row,product);
  if (target) {
    const added = plain(row.qty) > 0 ? plain(row.qty) : 1;
    target.qty = String(Number((plain(target.qty) + added).toFixed(3)));
    followPrice(app,target); show(target); paint(app,target);
    const body = bodyOf(target);
    body.classList.remove('is-merged'); void body.offsetWidth; body.classList.add('is-merged');
    // A linha usada na leitura volta a ficar livre; se já houver outra em branco, sai.
    if (w.rows.at(-1) !== row && !isFilled(w.rows.at(-1))) { w.rows.splice(w.rows.indexOf(row),1); bodyOf(row)?.remove(); }
    else { Object.assign(row,newRow(),{key:row.key}); show(row); paint(app,row); }
    say(`${target.name}: quantidade ${numberText(target.qty)}.`);
    return target;
  }
  fill(app,row,product);
  show(row); paint(app,row); ensureBlank(app);
  say(`${product.name}, ${money(product.price)}.`);
  return row;
}

// Mostra o que coincide com o que foi escrito.
function marked(value, words) {
  const text = String(value || ''), low = text.toLowerCase(), word = words.find(item => item && low.includes(item));
  if (!word) return html(text);
  const at = low.indexOf(word);
  return `${html(text.slice(0,at))}<mark>${html(text.slice(at,at + word.length))}</mark>${html(text.slice(at + word.length))}`;
}
function productOptions(app, products, typed, id) {
  const words = (/^[\d\s]+$/.test(typed) ? typed.replace(/\s/g,'') : typed.toLowerCase().trim()).split(/\s+/);
  return products.map((p,index) => `<div class="ui-select-option" role="option" id="${id}-${index}" data-product="${index}" data-testid="${id}-${index}" aria-selected="false">
    <span><strong>${marked(p.name,words)}</strong><small>${[p.ean13,...(p.codes || []).filter(code => words[0].length > 3 && code.includes(words[0])),p.sku].filter(Boolean).map(value => marked(value,words)).join(' · ')}</small></span><b>${money(priced(app,p,1).price)}</b></div>`).join('');
}
let menu = null;
function closeMenu() {
  if (!menu) return;
  const {panel,input} = menu;
  menu = null;
  if (panel.matches(':popover-open')) panel.hidePopover();
  input.setAttribute('aria-expanded','false');
  input.removeAttribute('aria-activedescendant');
}
function highlight(index) {
  const rows = [...menu.panel.children];
  if (!rows.length) return;
  menu.active = (index + rows.length) % rows.length;
  rows.forEach((option,i) => { option.toggleAttribute('data-highlighted',i === menu.active); option.setAttribute('aria-selected',String(i === menu.active)); });
  menu.input.setAttribute('aria-activedescendant',rows[menu.active].id);
  rows[menu.active].scrollIntoView({block:'nearest'});
}
function openMenu(app, input, products) {
  const panel = document.getElementById('product-options');
  if (!products.length || document.activeElement !== input) return closeMenu();
  if (menu && menu.input !== input) closeMenu();
  panel.innerHTML = productOptions(app,products,input.value,'product-option');
  menu = {panel,input,products,active:-1};
  if (!panel.matches(':popover-open')) panel.showPopover();
  positionPopup(input,panel,'products');
  input.setAttribute('aria-expanded','true');
  input.removeAttribute('aria-activedescendant');
}
let searching;
// Primeiro o que já está carregado; num catálogo grande, completa com o servidor.
function findProducts(app, text, limit, current, show) {
  const w = app.orderWizard, local = searchProducts(w.products,text,limit);
  show(local,w.products.length >= CATALOG_PAGE);
  clearTimeout(searching);
  if (w.products.length < CATALOG_PAGE || searchText(text).length < 2) return;
  searching = setTimeout(async () => {
    try {
      const {items} = await api('/products' + query({q:searchText(text),limit}));
      if (app.orderWizard !== w || !current()) return;
      const known = new Set(local.map(p => p.id));
      show([...local,...items.filter(p => !known.has(p.id))].slice(0,limit),false);
    } catch { if (current()) show(local,false); }
  },220);
}
function suggest(app, input) {
  const text = input.value;
  findProducts(app,text,8,() => input.isConnected && input.value === text,products => openMenu(app,input,products));
}
// O botão por baixo do EAN abre uma procura única: aceita o código ou a designação.
let finder = null;
export function openFinder(app, row, el) {
  const panel = document.getElementById('product-finder'), input = panel?.querySelector('input');
  if (!panel) return;
  closeMenu();
  finder = {row,trigger:el.closest('td').querySelector('input'),products:[],active:-1};
  input.value = row.product_id ? '' : row.ean13 || row.name || '';
  panel.showPopover();
  paintFinder(app);
  input.focus({preventScroll:true}); input.select();
}
function paintFinder(app) {
  const panel = document.getElementById('product-finder'), input = panel.querySelector('input'), list = panel.querySelector('[role=listbox]'), text = input.value, state = finder;
  const show = (products, waiting) => {
    if (finder !== state) return;
    state.products = products; state.active = -1;
    list.innerHTML = products.length ? productOptions(app,products,text,'finder-option') : `<p class="finder-empty" role="status">${waiting ? 'A procurar…' : text.trim() ? 'Nenhum artigo com este EAN ou designação.' : 'O catálogo ainda não tem artigos.'}</p>`;
    if (products.length && text.trim()) markFinder(0);
    positionPopup(state.trigger,panel,'finder');
  };
  if (text.trim()) findProducts(app,text,12,() => finder === state && input.value === text,show);
  else show([...app.orderWizard.products].filter(p => !p.discontinued).sort((a,b) => a.name.localeCompare(b.name,'pt')).slice(0,12),false);
}
function markFinder(index) {
  const panel = document.getElementById('product-finder'), rows = [...panel.querySelectorAll('[data-product]')];
  if (!rows.length) return;
  finder.active = (index + rows.length) % rows.length;
  rows.forEach((option,i) => { option.toggleAttribute('data-highlighted',i === finder.active); option.setAttribute('aria-selected',String(i === finder.active)); });
  panel.querySelector('input').setAttribute('aria-activedescendant',rows[finder.active].id);
  rows[finder.active].scrollIntoView({block:'nearest'});
}

export function mountTable(app, changed) {
  const root = table(), w = app.orderWizard;
  if (!root) return;
  const panel = document.getElementById('product-options'), search = document.getElementById('product-finder');
  const live = row => root.isConnected && app.orderWizard === w && w.rows.includes(row);
  w.rows.forEach(row => paint(app,row));
  root.closest('dialog').onscroll = () => { if (menu) positionPopup(menu.input,menu.panel,'products'); if (finder) positionPopup(finder.trigger,search,'finder'); };

  const nextLine = row => {
    ensureBlank(app);
    const next = w.rows[w.rows.indexOf(row) + 1];
    if (next) focusCell(next,isFilled(next) ? 'qty' : 'ean13');
  };
  const pick = (row, product, advance = false) => {
    closeMenu();
    const target = choose(app,row,product);
    changed();
    if (target !== row) focusCell(ensureBlank(app) || row,'ean13');
    else if (advance) nextLine(row);
    else focusCell(row,'qty');
  };
  async function resolveCode(row) {
    const code = row.ean13;
    if (!code || row.product_id && w.products.find(p => p.id === row.product_id)?.ean13 === code) return false;
    const local = productsByCode(w.products,code), large = w.products.length >= CATALOG_PAGE;
    const several = products => {
      products.forEach(p => { if (!w.products.some(x => x.id === p.id)) w.products.push(p); });
      row.note = `${products.length} artigos com este EAN. Escolha o certo.`; paint(app,row);
      const input = inputOf(row,'ean13');
      if (input) openMenu(app,input,products);
      return true;
    };
    if (!large && local.length === 1) { pick(row,local[0]); return true; }
    if (!large && local.length) return several(local);
    if (!validEan13(code)) return false;
    if (large) {
      row.pending = true; row.note = 'A procurar no catálogo…'; paint(app,row);
      try {
        const matches = await findByCode(w.products,code);
        if (!live(row) || row.ean13 !== code) return true;
        row.note = '';
        if (matches.length === 1) { pick(row,matches[0],row.advance); return true; }
        if (matches.length) return several(matches);
      } catch { if (!live(row)) return true; }
      finally { row.pending = false; row.advance = false; }
    }
    row.note = row.name.trim() ? 'Este EAN não está no catálogo. Confirme a designação e o PVP.' : 'Código novo. Escreva a designação e o PVP.';
    paint(app,row);
    if (inputOf(row,'ean13') === document.activeElement) focusCell(row,row.name.trim() ? 'qty' : 'name');
    return true;
  }

  const answered = (row, input) => { row.details = [...(row.details || []).filter(d => d.label !== input.dataset.ask),...(input.value.trim() ? [{label:input.dataset.ask,value:input.value.trim()}] : [])]; paint(app,row); changed(); };
  root.addEventListener('input',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (row && input.dataset?.ask) return answered(row,input);
    if (!row || !key) return;
    row.note = '';
    if (key === 'qty' || key === 'unit_price') row[key] = parseDecimal(input.value,{price:key === 'unit_price'});
    else if (key === 'discount_pct') row[key] = parseDecimal(input.value.replace('%',''));
    else row[key] = key === 'ean13' ? input.value.replace(/\s/g,'') : input.value;
    if (key === 'ean13') {
      row.product_id = null;
      if (row.questions) { row.questions = null; row.details = []; bodyOf(row).querySelector('.row-ask')?.remove(); }
      if (validEan13(row.ean13)) { closeMenu(); resolveCode(row); } else suggest(app,input);
    }
    if (key === 'unit_price') row.auto = false;
    if (key === 'qty') followPrice(app,row);
    if (key === 'name') suggest(app,input);
    if (isFilled(row)) ensureBlank(app);
    paint(app,row);
    changed();
  });
  root.addEventListener('change',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (row && input.dataset?.ask) return answered(row,input);
    if (!row || !key) return;
    if (['supplier_id','supplier_due','vat_rate','performer_id'].includes(key)) { row[key] = input.value; changed(); }
    if (key === 'ean13' && input.value !== row.ean13) { row.ean13 = input.value.replace(/\s/g,''); row.product_id = null; if (validEan13(row.ean13)) resolveCode(row); changed(); }
    // Uma referência interna escrita na coluna do EAN também identifica o produto.
    const known = key === 'ean13' && !row.product_id && !validEan13(row.ean13) && productByCode(w.products,row.ean13);
    if (known) { choose(app,row,known); changed(); }
  });
  root.addEventListener('focusin',event => {
    if (['qty','unit_price'].includes(event.target.dataset?.cell)) event.target.select();
  });
  root.addEventListener('focusout',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (!row || !key) return;
    if (key === 'name' || key === 'ean13') closeMenu();
    if (key === 'qty' || key === 'unit_price') input.value = numberText(row[key],key === 'unit_price');
    // Só avisa quando a pessoa já saiu da linha, nunca a meio.
    if (!event.relatedTarget || !bodyOf(row)?.contains(event.relatedTarget)) row.touched = isFilled(row);
    else if (rowIssue(row)?.field === key) row.touched = isFilled(row);
    paint(app,row);
  });
  root.addEventListener('keydown',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (!row || !key || event.isComposing) return;
    if ((key === 'name' || key === 'ean13' && menu) && ['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (!menu) suggest(app,input);
      if (menu) highlight(menu.active < 0 && event.key === 'ArrowUp' ? -1 : menu.active + (event.key === 'ArrowDown' ? 1 : -1));
      return;
    }
    if (event.key === 'Escape' && menu) { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (['qty','unit_price','ean13'].includes(key) && ['ArrowDown','ArrowUp'].includes(event.key)) {
      const near = w.rows[w.rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (near) { event.preventDefault(); focusCell(near,key); }
      return;
    }
    if (event.key !== 'Enter' || !['ean13','name','qty','unit_price'].includes(key)) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) { input.form.requestSubmit(input.form.querySelector('[data-testid=order-save-submit]')); return; }
    if (key === 'ean13') {
      if (menu?.active >= 0) return pick(row,menu.products[menu.active]);
      if (row.pending) { row.advance = true; return; }
      if (!row.ean13) return;
      const same = productsByCode(w.products,row.ean13), known = same.length === 1 ? same[0] : null;
      if (known && row.product_id !== known.id) return pick(row,known);
      // Um leitor envia Enter logo a seguir ao código: com vários artigos, a escolha é da pessoa.
      if (same.length > 1 && !row.product_id) { if (!menu) openMenu(app,input,same); return; }
      if (menu?.products.length === 1) return pick(row,menu.products[0]);
      if (!validEan13(row.ean13)) { row.touched = true; paint(app,row); input.select(); return; }
      return focusCell(row,row.name.trim() ? 'qty' : 'name');
    }
    if (key === 'name') {
      if (menu?.active >= 0) return pick(row,menu.products[menu.active]);
      const exact = w.products.filter(p => fold(p.name) === fold(input.value));
      if (exact.length === 1 && !row.product_id) return pick(row,exact[0]);
      closeMenu();
      return row.name.trim() ? focusCell(row,'qty') : undefined;
    }
    if (key === 'qty' && !(Number(row.unit_price) > 0)) return focusCell(row,'unit_price');
    nextLine(row);
  });
  root.addEventListener('paste',event => {
    const input = event.target, start = rowOf(w,input), text = event.clipboardData?.getData('text/plain') || '';
    if (!start || !/\t|\r?\n\s*\S/.test(text)) return;
    const lines = parsePasted(text);
    if (!lines.length) return;
    event.preventDefault();
    const free = MAX_LINES - w.rows.filter(isFilled).length;
    let added = 0;
    for (const line of lines.slice(0,free)) {
      const row = isFilled(start) || added ? ensureBlank(app) : start;
      if (!row) break;
      const product = productByCode(w.products,line.ean13) || (named => named.length === 1 && !line.ean13 ? named[0] : null)(w.products.filter(p => fold(p.name) === fold(line.name || '')));
      if (product) fill(app,row,product);
      Object.assign(row,Object.fromEntries(Object.entries(line).filter(([,value]) => value !== '')));
      if (line.unit_price) row.auto = false;
      row.touched = true; followPrice(app,row);
      show(row); paint(app,row); added++;
    }
    const blank = ensureBlank(app);
    changed();
    if (blank) focusCell(blank,'ean13');
    const left = lines.length - added;
    app.toast(`${added} ${added === 1 ? 'artigo colado' : 'artigos colados'}.${left ? ` ${left} não couberam no limite de ${MAX_LINES}.` : ''}`);
  });
  panel.addEventListener('pointerdown',event => event.preventDefault());
  panel.addEventListener('click',event => {
    const option = event.target.closest('[data-product]');
    if (option && menu) pick(rowOf(w,menu.input),menu.products[Number(option.dataset.product)]);
  });
  search.querySelector('input').addEventListener('input',event => { event.stopPropagation(); if (finder) paintFinder(app); });
  search.addEventListener('keydown',event => {
    if (!finder || event.isComposing) return;
    if (['ArrowDown','ArrowUp'].includes(event.key)) { event.preventDefault(); markFinder(finder.active < 0 && event.key === 'ArrowUp' ? -1 : finder.active + (event.key === 'ArrowDown' ? 1 : -1)); }
    else if (event.key === 'Enter') { event.preventDefault(); if (finder.products[finder.active]) found(finder.products[finder.active]); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); const {row} = finder; search.hidePopover(); focusCell(row,'ean13'); }
  });
  const found = product => { const {row} = finder; search.hidePopover(); if (live(row)) pick(row,product); };
  search.addEventListener('click',event => {
    const option = event.target.closest('[data-product]');
    if (option && finder) found(finder.products[Number(option.dataset.product)]);
  });
  search.addEventListener('toggle',event => { if (event.newState === 'closed') { finder = null; clearTimeout(searching); } });
}
export function giveCode(app, row, changed) {
  row.ean13 = internalEan();
  show(row); paint(app,row); changed();
  focusCell(row,Number(row.unit_price) > 0 ? 'qty' : 'unit_price');
}
export function rowFromAction(app, el) {
  const row = app.orderWizard?.rows.find(item => String(item.key) === el.dataset.value);
  if (!row) throw new ApiError(422,'Esta linha já não existe.');
  return row;
}
