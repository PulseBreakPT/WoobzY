import {api, ApiError, query} from '../api.js';
import {blankChoice} from './shared.js';
import {eanPhotoControl, validEan13} from './order-ean-reader.js';
import {fold, money} from '../model.js';
import {button, field, glyph, html, positionPopup, select} from '../ui.js';
import {isFilled, lineSubtotal} from './order-wizard-model.js';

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
  return {product_id:null,name:'',sku:'',ean13:'',supplier_id:'',supplier_due:'',qty:'1',unit_price:'',...item,key:nextKey++};
}
export function wizardRows(items = []) {
  const rows = items.map(newRow);
  if (rows.length < MAX_LINES) rows.push(newRow());
  return rows;
}
export function rowIssue(row) {
  if (row.ean13 && !validEan13(row.ean13)) return {field:'ean13',text:/^\d{13}$/.test(row.ean13) ? 'O EAN não confere. Verifique os algarismos.' : 'O EAN tem 13 algarismos.'};
  if (!row.name?.trim()) return {field:'name',text:'Falta a designação.'};
  const qty = plain(row.qty), price = row.unit_price === '' ? 0 : plain(row.unit_price);
  if (!(qty > 0 && qty <= 1_000_000)) return {field:'qty',text:'Indique uma quantidade superior a zero.'};
  if (qty < committed(row)) return {field:'qty',text:`Já foram ${row.service ? 'realizadas' : 'recebidas'} ${numberText(committed(row))}. A quantidade não pode ser inferior.`};
  if (!(price >= 0 && price <= 1_000_000_000)) return {field:'unit_price',text:'Indique um PVP válido.'};
  if (row.discount_pct && !(Number(String(row.discount_pct).replace(',','.')) >= 0 && Number(String(row.discount_pct).replace(',','.')) <= 100)) return {field:'discount_pct',text:'O desconto vai de 0 a 100%.'};
  if (!row.line_id && decimals(row.unit_price) > 2) return {field:'unit_price',text:'O PVP tem no máximo duas casas decimais.'};
  return null;
}
export function rowHint(row, products = []) {
  if (!row.name?.trim()) return null;
  const product = row.product_id && products.find(p => p.id === row.product_id);
  if (product && Number(product.price) > 0 && Number(product.price) !== Number(row.unit_price || 0))
    return {text:`No catálogo: ${money(product.price)}`,restore:true};
  return row.touched && Number(row.unit_price || 0) === 0 ? {text:'Sem PVP'} : row.stock ? {text:row.stock} : null;
}
export function searchProducts(products, text, limit = 6) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return products.map(product => ({product,name:fold(product.name),all:fold([product.name,product.sku,product.ean13].filter(Boolean).join(' '))}))
    .filter(entry => words.every(word => entry.all.includes(word)))
    .sort((a,b) => b.name.startsWith(words[0]) - a.name.startsWith(words[0]) || a.name.localeCompare(b.name,'pt'))
    .slice(0,limit).map(entry => entry.product);
}
export function productByCode(products, code) {
  const value = String(code || '').trim();
  if (!value) return null;
  const same = validEan13(value) ? products.filter(p => p.ean13 === value) : products.filter(p => p.sku && fold(p.sku) === fold(value));
  return same.length === 1 ? same[0] : null;
}
// O mesmo artigo lido duas vezes soma na linha que já existe.
export function matchingRow(rows, row, product) {
  return rows.find(other => other !== row && isFilled(other) &&
    (product.id && other.product_id === product.id || product.ean13 && other.ean13 === product.ean13) &&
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
export function itemRow(app, item, index) {
  const locked = isLocked(item);
  const fixed = locked ? `readonly title="Linha já ${item.service ? 'realizada' : 'recebida'}: só pode mudar a quantidade e o PVP"` : '';
  return `<tbody class="order-row" data-item="${index}" data-testid="wizard-item-${index}"><tr>
    <td class="cell-ean" data-label="EAN">${cell(index,'ean13','EAN',item.ean13,`inputmode="numeric" maxlength="40" placeholder="Ler EAN" ${fixed}`)}${locked ? '' : eanPhotoControl(index)}</td>
    <td class="cell-name" data-label="Designação">${cell(index,'name','Designação',item.name,`maxlength="160" placeholder="Procurar ou escrever artigo" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="product-options" ${fixed}`)}<div class="row-note" data-row-note></div></td>
    <td class="cell-qty" data-label="Quantidade">${cell(index,'qty','Quantidade',numberText(item.qty),'inputmode="decimal" maxlength="14"')}</td>
    <td class="cell-price" data-label="PVP">${cell(index,'unit_price','PVP em euros',numberText(item.unit_price,true),'inputmode="decimal" maxlength="16" placeholder="0,00"')}</td>
    <td class="cell-total" data-label="Total"><strong data-line-total="${index}" data-testid="wizard-line-total-${index}">${isFilled(item) ? lineSubtotal(item) : ''}</strong></td>
    <td class="cell-actions">${glyph('order-item-more','Desconto, IVA e fornecedor','ChevronDown','','',index)}${locked ? '' : glyph('order-item-remove','Remover artigo','Trash2','','',index)}</td>
  </tr></tbody>`;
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

export function markIssue(row, issue) {
  row.touched = true;
  paint(null,row);
  focusCell(row,issue.field);
}
function paint(app, row) {
  const body = bodyOf(row);
  if (!body) return;
  const issue = row.touched && isFilled(row) ? rowIssue(row) : null;
  const products = app?.orderWizard.products;
  const hint = issue ? null : row.note ? {text:row.note} : products && isFilled(row) ? rowHint(row,products) : null;
  body.classList.toggle('has-issue',Boolean(issue));
  body.classList.toggle('is-blank',!isFilled(row));
  body.querySelectorAll('[data-cell]').forEach(input => {
    if (issue?.field === input.dataset.cell) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid');
  });
  const note = body.querySelector('[data-row-note]');
  const content = issue ? html(issue.text) : hint ? html(hint.text) + (hint.restore ? ` ${button('order-item-price','Repor','','text-btn',row.key)}` : '') : '';
  if (note.innerHTML !== content) note.innerHTML = content;
  body.querySelector('[data-line-total]').textContent = isFilled(row) ? lineSubtotal(row) : '';
}
export const repaintRow = (app, row) => paint(app,row);
function show(row) {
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
  row.unit_price = String(product.price);
  show(row); paint(app,row); changed(); focusCell(row,'unit_price');
}

function fill(row, product) {
  Object.assign(row,{product_id:product.id,name:product.name,sku:product.sku || '',ean13:product.ean13 || (!row.product_id && validEan13(row.ean13) ? row.ean13 : ''),
    supplier_id:product.supplier_id || row.supplier_id || '',unit_price:String(product.price ?? ''),note:''});
  if (!(plain(row.qty) > 0)) row.qty = '1';
}
// Devolve a linha onde o artigo ficou: a atual, ou a que já o tinha.
function choose(app, row, product) {
  const w = app.orderWizard;
  if (!w.products.some(p => p.id === product.id)) w.products.push(product);
  const target = matchingRow(w.rows,row,product);
  if (target) {
    const added = plain(row.qty) > 0 ? plain(row.qty) : 1;
    target.qty = String(Number((plain(target.qty) + added).toFixed(3)));
    show(target); paint(app,target);
    const body = bodyOf(target);
    body.classList.remove('is-merged'); void body.offsetWidth; body.classList.add('is-merged');
    // A linha usada na leitura volta a ficar livre; se já houver outra em branco, sai.
    if (w.rows.at(-1) !== row && !isFilled(w.rows.at(-1))) { w.rows.splice(w.rows.indexOf(row),1); bodyOf(row)?.remove(); }
    else { Object.assign(row,newRow(),{key:row.key}); show(row); paint(app,row); }
    say(`${target.name}: quantidade ${numberText(target.qty)}.`);
    return target;
  }
  fill(row,product);
  show(row); paint(app,row); ensureBlank(app);
  say(`${product.name}, ${money(product.price)}.`);
  return row;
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
  menu.active = (index + rows.length) % rows.length;
  rows.forEach((option,i) => { option.toggleAttribute('data-highlighted',i === menu.active); option.setAttribute('aria-selected',String(i === menu.active)); });
  menu.input.setAttribute('aria-activedescendant',rows[menu.active].id);
  rows[menu.active].scrollIntoView({block:'nearest'});
}
function openMenu(input, products) {
  const panel = document.getElementById('product-options');
  if (!products.length || document.activeElement !== input) return closeMenu();
  if (menu && menu.input !== input) closeMenu();
  panel.innerHTML = products.map((p,index) => `<div class="ui-select-option" role="option" id="product-option-${index}" data-product="${index}" data-testid="product-option-${index}" aria-selected="false">
    <span><strong>${html(p.name)}</strong><small>${html([p.sku,p.ean13].filter(Boolean).join(' · '))}</small></span><b>${money(p.price)}</b></div>`).join('');
  menu = {panel,input,products,active:-1};
  if (!panel.matches(':popover-open')) panel.showPopover();
  positionPopup(input,panel,'list');
  input.setAttribute('aria-expanded','true');
  input.removeAttribute('aria-activedescendant');
}
let searching;
function suggest(app, input) {
  const w = app.orderWizard, text = input.value;
  const local = searchProducts(w.products,text);
  openMenu(input,local);
  clearTimeout(searching);
  // Catálogos grandes: a lista local pode não ter tudo.
  if (w.products.length < CATALOG_PAGE || fold(text).length < 2) return;
  searching = setTimeout(async () => {
    try {
      const {items} = await api('/products' + query({q:text,limit:8}));
      if (app.orderWizard !== w || !input.isConnected || input.value !== text) return;
      const known = new Set(local.map(p => p.id));
      openMenu(input,[...local,...items.filter(p => !known.has(p.id))].slice(0,8));
    } catch { /* mantém as sugestões locais */ }
  },220);
}

export function mountTable(app, changed) {
  const root = table(), w = app.orderWizard;
  if (!root) return;
  const panel = document.getElementById('product-options');
  const live = row => root.isConnected && app.orderWizard === w && w.rows.includes(row);
  w.rows.forEach(row => paint(app,row));
  root.closest('dialog').onscroll = () => { if (menu) positionPopup(menu.input,menu.panel,'list'); };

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
    const known = productByCode(w.products,code);
    if (known) { pick(row,known); return true; }
    if (!validEan13(code)) return false;
    if (w.products.length >= CATALOG_PAGE) {
      row.pending = true; row.note = 'A procurar no catálogo…'; paint(app,row);
      try {
        const {matches} = await api('/product-lookup' + query({ean13:code}));
        if (!live(row) || row.ean13 !== code) return true;
        row.note = '';
        if (matches.length === 1) { pick(row,matches[0],row.advance); return true; }
      } catch { if (!live(row)) return true; }
      finally { row.pending = false; row.advance = false; }
    }
    if (!row.name.trim()) row.note = 'Código novo. Escreva a designação e o PVP.';
    paint(app,row);
    if (inputOf(row,'ean13') === document.activeElement) focusCell(row,row.name.trim() ? 'qty' : 'name');
    return true;
  }

  root.addEventListener('input',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (!row || !key) return;
    row.note = '';
    if (key === 'qty' || key === 'unit_price') row[key] = parseDecimal(input.value,{price:key === 'unit_price'});
    else if (key === 'discount_pct') row[key] = parseDecimal(input.value.replace('%',''));
    else row[key] = key === 'ean13' ? input.value.replace(/\s/g,'') : input.value;
    if (key === 'ean13') {
      row.product_id = null;
      if (validEan13(row.ean13)) resolveCode(row);
    }
    if (key === 'name') suggest(app,input);
    if (isFilled(row)) ensureBlank(app);
    paint(app,row);
    changed();
  });
  root.addEventListener('change',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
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
    if (key === 'name') closeMenu();
    if (key === 'qty' || key === 'unit_price') input.value = numberText(row[key],key === 'unit_price');
    // Só avisa quando a pessoa já saiu da linha, nunca a meio.
    if (!event.relatedTarget || !bodyOf(row)?.contains(event.relatedTarget)) row.touched = isFilled(row);
    else if (rowIssue(row)?.field === key) row.touched = isFilled(row);
    paint(app,row);
  });
  root.addEventListener('keydown',event => {
    const input = event.target, row = rowOf(w,input), key = input.dataset?.cell;
    if (!row || !key || event.isComposing) return;
    if (key === 'name' && ['ArrowDown','ArrowUp'].includes(event.key)) {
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
      if (row.pending) { row.advance = true; return; }
      if (!row.ean13) return;
      const known = productByCode(w.products,row.ean13);
      if (known && row.product_id !== known.id) return pick(row,known);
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
      const product = productByCode(w.products,line.ean13);
      if (product) fill(row,product);
      Object.assign(row,Object.fromEntries(Object.entries(line).filter(([,value]) => value !== '')));
      row.touched = true;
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
}
export function rowFromAction(app, el) {
  const row = app.orderWizard?.rows.find(item => String(item.key) === el.dataset.value);
  if (!row) throw new ApiError(422,'Esta linha já não existe.');
  return row;
}
