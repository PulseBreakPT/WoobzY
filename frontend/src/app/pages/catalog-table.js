import {api, ApiError} from '../api.js';
import {blankChoice, errorBox} from './shared.js';
import {validEan13} from './order-ean-reader.js';
import {codesOf, findByCode, numberText, parseDecimal, productsByCode} from './order-item-table.js';
import {linkCode, productFacts} from './ean-link.js';
import {cameraAvailable, openScanner} from '../scanner.js';
import {fold} from '../model.js';
import {button, glyph, html, icon, select, submit} from '../ui.js';

export const MAX_ROWS = 100;
let nextKey = 0;
const text = (key,label,max,extra = {}) => ({key,label,max,...extra});
const name = (label,placeholder) => text('name',label,120,{placeholder,main:true});
const contact = [
  text('phone','Telemóvel',32,{width:150,mode:'tel',alias:/^(telemovel|telefone|tel\.?|contacto telefonico)( \/ telefone)?$/}),
  text('email','Email',120,{width:210,mode:'email',alias:/^(e-?mail)$/}),
  text('tax_id','NIF',20,{width:128,mode:'numeric',alias:/^(nif|nipc|contribuinte)$/})
];
const sku = text('sku','Referência',40,{width:140,alias:/^(sku|referencia|ref\.?|sku \/ referencia)$/});
const unit = placeholder => text('unit','Unidade',20,{width:104,placeholder,alias:/^(unidade|un\.?|medida)$/});
const price = text('price','PVP',16,{width:118,mode:'decimal',number:true,placeholder:'0,00',alias:/^(pvp|preco|preco \(eur\)|preco unitario|valor)( \(?€\)?)?$/});
const NAME_ALIAS = /^(nome|designacao|descricao|artigo|produto|servico|empresa|cliente|fornecedor|nome ou empresa)$/;

// O que muda entre registos: as colunas. O comportamento da tabela é sempre o mesmo.
export const TABLES = {
  produtos: {kind:'products',one:'produto',many:'produtos',hint:'Leia o EAN ou escreva a designação. Sem EAN, é criado um código interno.',supplier:true,
    columns:[text('ean13','EAN',13,{width:164,mode:'numeric',placeholder:'EAN',alias:/^(ean|ean ?13|codigo|codigo de barras)$/}),name('Designação','Nome do artigo'),sku,unit('un'),price]},
  servicos: {kind:'products',type:'service',one:'serviço',many:'serviços',hint:'Cada serviço também tem um EAN: se ficar em branco, é criado um código interno. Também pode colar linhas do Excel.',
    columns:[text('ean13','EAN',13,{width:164,mode:'numeric',placeholder:'Automático',alias:/^(ean|ean ?13|codigo|codigo de barras)$/}),name('Designação','Nome do serviço'),sku,unit('hora'),price]},
  clientes: {kind:'customers',one:'cliente',many:'clientes',hint:'Basta o nome. As empresas são reconhecidas pelo nome ou pelo NIF. Também pode colar linhas do Excel.',address:true,
    columns:[name('Nome ou empresa','Nome do cliente'),...contact]},
  fornecedores: {kind:'suppliers',one:'fornecedor',many:'fornecedores',hint:'Basta o nome da empresa. Também pode colar linhas do Excel.',address:true,
    columns:[name('Empresa','Nome da empresa'),text('contact_person','Contacto',80,{width:160,placeholder:'Pessoa',alias:/^(contacto|pessoa de contacto|pessoa)$/}),...contact]}
};
const digits = value => String(value || '').replace(/\D/g,'');
const taxId = value => fold(value).replace(/^pt/,'').replace(/[\s.-]/g,'');
export function validNif(value) {
  const code = taxId(value);
  if (!/^\d{9}$/.test(code)) return false;
  const rest = [...code].slice(0,8).reduce((sum,digit,index) => sum + Number(digit) * (9 - index),0) % 11;
  return Number(code[8]) === (rest < 2 ? 0 : 11 - rest);
}
export function isCompany(row) {
  if (row.company === 'yes' || row.company === 'no') return row.company === 'yes';
  if (/\b(lda|limitada|unipessoal|sgps|associacao|cooperativa|fundacao|municipio|condominio)\b/.test(fold(row.name)) || /(^|\s)S\.?\s?A\.?$/.test(row.name || '')) return true;
  return validNif(row.tax_id) && /^(5|6|90|91|98|99)/.test(taxId(row.tax_id));
}
export const isEntry = (page,row) => TABLES[page].columns.some(column => column.key !== 'unit' && String(row[column.key] || '').trim()) || Boolean(row.address?.trim() || row.notes?.trim());
// A unidade repete-se quase sempre: a linha nova começa com a da anterior.
export const newEntry = (previous,values = {}) => ({name:'',unit:previous?.unit || '',...values,key:nextKey++});

export function entryIssue(page,row) {
  if (row.ean13 && !validEan13(row.ean13)) return {field:'ean13',text:/^\d{13}$/.test(row.ean13) ? 'O EAN não confere. Verifique os algarismos.' : 'O EAN tem 13 algarismos.'};
  if (!row.name?.trim()) return {field:'name',text:'Falta o nome.'};
  if (row.email?.trim() && !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(row.email.trim())) return {field:'email',text:'O email está incompleto.'};
  if (row.price) {
    if (!/^\d+(\.\d*)?$|^\.\d+$/.test(row.price) || Number(row.price) > 1e9) return {field:'price',text:'Indique um PVP válido.'};
    if ((row.price.split('.')[1] || '').length > 2) return {field:'price',text:'O PVP tem no máximo duas casas decimais.'};
  }
  return null;
}
function identity(page,row) {
  const type = TABLES[page].kind === 'products' ? [...codesOf(row).filter(validEan13).map(code => ['EAN',code]),['referência',fold(row.sku)],['designação',(row.type || TABLES[page].type || 'product') + ':' + fold(row.name)]]
    : [['NIF',taxId(row.tax_id)],['email',fold(row.email)],['telefone',digits(row.phone).length >= 9 ? digits(row.phone).slice(-9) : ''],['nome',fold(row.name)]];
  return type.filter(([,value]) => value && !value.endsWith(':')).map(entry => entry.join('|'));
}
// Reconhece o mesmo registo apesar de diferenças de escrita, no que já existe e nas linhas acima.
export function duplicateOf(page,row,rows,existing) {
  // Depois de escolher «mesmo EAN», o código deixa de contar como repetição nesta linha.
  const keys = identity(page,row).filter(key => !(row.share_ean && key.startsWith('EAN|')));
  if (!keys.length) return null;
  const above = rows.slice(0,rows.indexOf(row));
  for (const key of keys) {
    const known = existing.find(item => identity(page,item).includes(key));
    if (known) return {field:key.split('|')[0],name:known.name};
    const line = above.findIndex(item => identity(page,item).includes(key));
    if (line >= 0) return {field:key.split('|')[0],line:line + 1};
  }
  return null;
}
const duplicateText = found => found.line ? `Repete a linha ${found.line} (${found.field}).` : `Já existe com ${['referência','designação'].includes(found.field) ? 'esta' : 'este'} ${found.field}: ${found.name}.`;
export function entryPayload(page,row,supplier = '') {
  const table = TABLES[page], value = key => String(row[key] || '').trim();
  const body = Object.fromEntries(table.columns.map(column => [column.key,value(column.key)]));
  body.notes = value('notes');
  if (table.kind === 'products') for (const key of ['category','cost','duration_min','min_stock']) if (value(key)) body[key] = value(key);
  if (table.kind === 'products') return {...body,type:table.type || 'product',price:Number(row.price || 0),supplier_id:table.supplier ? row.supplier_id || supplier || null : null,...(row.share_ean ? {share_ean:true} : {})};
  body.address = value('address');
  body.name = body.name.replace(/\s+/g,' ');
  if (page === 'clientes') {
    body.is_company = isCompany(row);
    if (body.is_company) body.company_name = body.name;
    else { const [first,...rest] = body.name.split(' '); body.first_name = first; body.last_name = rest.join(' '); }
  }
  return body;
}
export function parseEntries(page,source) {
  const {columns} = TABLES[page], lines = String(source || '').split(/\r?\n/).filter(line => line.trim());
  const mark = lines.some(line => line.includes('\t')) ? '\t' : ';';
  const table = lines.map(line => line.split(mark).map(cell => cell.trim().replace(/^"(.*)"$/,'$1')));
  const known = (table[0] || []).map(cell => columns.find(column => (column.alias || NAME_ALIAS).test(fold(cell)) || fold(cell) === fold(column.label))?.key);
  const header = known.filter(Boolean).length > 1 || table[0]?.length === 1 && known[0] ? known : null;
  if (header) table.shift();
  return table.map(cells => {
    const row = {}, put = (key,value) => { if (key && value && !row[key]) row[key] = key === 'price' ? parseDecimal(value,{price:true}) : value.slice(0,columns.find(column => column.key === key).max); };
    if (header) cells.forEach((cell,index) => put(header[index],cell));
    else {
      // Um EAN ou um email reconhecem-se em qualquer coluna; o resto segue a ordem da tabela.
      let order = columns.map(column => column.key);
      const rest = cells.filter(cell => {
        const key = order.includes('email') && /^\S+@\S+$/.test(cell) ? 'email' : order.includes('ean13') && /^\d{13}$/.test(cell) ? 'ean13' : '';
        if (key && !row[key]) { put(key,cell); return false; }
        return true;
      });
      order = order.filter(key => !row[key] && (key !== 'ean13' || rest.length === columns.length));
      if (rest.length > order.length && !rest[0]) rest.shift();
      rest.forEach((cell,index) => put(order[index],cell));
    }
    return row;
  }).filter(row => Object.keys(row).length);
}

const cell = (column,row) => `<td class="${column.main ? 'cell-name' : `cell-field is-${column.key}`}${column.number ? ' cell-number' : ''}" data-label="${column.label}"><input name="entry_${row.key}_${column.key}" value="${html(column.number ? numberText(row[column.key] ?? '',true) : row[column.key] ?? '')}"
  aria-label="${column.label}" data-cell="${column.key}" data-testid="entry-${row.key}-${column.key}" maxlength="${column.max}" autocomplete="off" ${column.mode ? `inputmode="${column.mode}"` : ''} placeholder="${html(column.placeholder || '')}">${column.main ? '<div class="row-note" data-row-note></div><div class="row-choices" data-row-choices></div>' : ''}</td>`;
export function entryRow(page,row) {
  return `<tbody class="order-row" data-item="${row.key}" data-testid="entry-${row.key}"><tr>${TABLES[page].columns.map(column => cell(column,row)).join('')}
    <td class="cell-actions">${glyph('entry-more','Mais dados','ChevronDown','','',row.key)}${glyph('entry-remove','Remover linha','Trash2','','',row.key)}</td></tr></tbody>`;
}
function moreRow(app,row) {
  const {page,suppliers} = app.entries, table = TABLES[page], field = (key,label,max) => `<label>${label}<input name="entry_${row.key}_${key}" value="${html(row[key] || '')}" maxlength="${max}" data-cell="${key}" autocomplete="off"></label>`;
  return `<tr class="row-more"><td colspan="${table.columns.length + 1}"><div>
    ${table.supplier ? select(`entry_${row.key}_supplier_id`,'Fornecedor',blankChoice(suppliers,'O indicado em cima'),row.supplier_id,'data-cell="supplier_id"') : ''}
    ${page === 'clientes' ? select(`entry_${row.key}_company`,'Tipo de cliente',[['',`Automático (${isCompany({...row,company:''}) ? 'empresa' : 'particular'})`],['no','Particular'],['yes','Empresa']],row.company || '','data-cell="company"') : ''}
    ${table.kind === 'products' ? field('category','Categoria',60) + field('cost','Custo sem IVA (€)',14) + (table.type ? field('duration_min','Duração (min)',6) : field('min_stock','Stock mínimo',10)) : ''}
    ${table.address ? field('address','Morada',200) : ''}${field('notes','Notas',1000)}</div></td></tr>`;
}
const ready = w => w.rows.filter(row => isEntry(w.page,row));
const amount = (w,count) => `${count} ${count === 1 ? TABLES[w.page].one : TABLES[w.page].many}`;
export function entryTotal(w) {
  const rows = ready(w), bad = rows.filter(row => entryIssue(w.page,row)).length;
  return `<span>A criar</span><strong data-testid="entries-count">${rows.length}</strong><small>${rows.length ? (rows.length === 1 ? TABLES[w.page].one : TABLES[w.page].many) + (bad ? ` · ${bad} por completar` : '') : 'Ainda sem linhas'}</small>`;
}
const submitText = w => { const count = ready(w).length; return count > 1 ? `Criar ${amount(w,count)}` : `Criar ${TABLES[w.page].one}`; };
export function entryNotice(w) {
  if (!w.duplicates.length) return '';
  const several = w.duplicates.length > 1;
  return `<div class="wizard-notice amber" data-testid="entries-duplicates">${icon('Copy',20)}<div><strong>${several ? `${w.duplicates.length} linhas parecem repetidas` : 'Uma linha parece repetida'}</strong>
    <ul>${w.duplicates.slice(0,5).map(item => `<li>Linha ${item.index + 1}: ${html(duplicateText(item))}</li>`).join('')}${w.duplicates.length > 5 ? `<li>E mais ${w.duplicates.length - 5}.</li>` : ''}</ul></div>
    <button type="submit" class="btn secondary" data-confirm-duplicate data-testid="entries-confirm">${icon('Check',18)}Criar mesmo assim</button></div>`;
}
export function entriesView(w) {
  const table = TABLES[w.page];
  return `<form id="catalog-batch" data-guard novalidate data-testid="catalog-batch"><div class="order-sheet">
      ${table.supplier && w.suppliers.length ? `<div class="entry-common">${select('entry_supplier','Fornecedor destes produtos',blankChoice(w.suppliers,'Sem fornecedor'),w.supplier,'data-change="entry-supplier"')}</div>` : ''}
      <section class="order-lines" aria-label="${table.many}"><div class="order-lines-head${table.kind === 'products' ? ' has-camera' : ''}"><p>${table.hint}</p>${table.kind === 'products' && cameraAvailable() ? button('entry-scan','Ler EAN com a câmara','ScanBarcode','secondary') : ''}</div>
        <div class="order-table-frame"><table class="order-table entry-table is-${w.page}" id="entry-table" style="--fields:${table.columns.length - 1}"><thead><tr>${table.columns.map(column => `<th scope="col" ${column.width ? `style="width:${column.width}px"` : ''} ${column.number ? 'class="cell-number"' : ''}>${column.label}</th>`).join('')}<th scope="col" style="width:92px"><span class="sr-only">Ações</span></th></tr></thead>
          ${w.rows.map(row => entryRow(w.page,row)).join('')}</table></div></section>
      <div class="order-notices" id="entry-notices" aria-live="polite">${entryNotice(w)}</div>
    </div><footer class="order-footer">${errorBox('catalog-batch')}<output class="order-total" id="entry-total">${entryTotal(w)}</output>
      <div class="order-footer-actions"><span class="saving-message" role="status">A guardar…</span>${submit(submitText(w),'Check','catalog-batch-submit')}</div></footer></form>`;
}

const root = () => document.getElementById('entry-table');
const bodyOf = row => root()?.querySelector(`[data-item="${row.key}"]`);
const rowOf = (w,el) => w.rows.find(row => String(row.key) === el.closest('[data-item]')?.dataset.item);
function focusCell(row,key) {
  const input = bodyOf(row)?.querySelector(`[data-cell="${key}"]`);
  if (!input) return;
  input.focus({preventScroll:true}); input.scrollIntoView({block:'nearest'}); input.select?.();
}
// O que se pode fazer com um EAN: já existe (ver, repetir de propósito) ou é novo (pode ser outro código de um artigo antigo).
function codeChoices(w,row,found) {
  if (TABLES[w.page].kind !== 'products' || !validEan13(row.ean13 || '')) return '';
  const link = !w.canLink ? '' : button('entry-link','Associar a outro artigo','Link','text-btn',row.key), same = productsByCode(w.existing,row.ean13);
  if (row.share_ean) return `<span class="shared-code">${icon('Copy',16)}Mesmo EAN de ${html(same.map(p => p.name).join(', ') || 'outro artigo')}</span>`;
  if (found?.field === 'EAN') return (same.length && w.canLink ? button('entry-open','Abrir ficha','ArrowUpRight','text-btn',row.key) : '') + button('entry-share','Criar com o mesmo EAN','Copy','text-btn',row.key) + (same.length ? link : '');
  return found || row.name?.trim() ? '' : link.replace('Associar a outro artigo','Associar a um artigo que já existe');
}
function paint(w,row) {
  const body = bodyOf(row);
  if (!body) return;
  const filled = isEntry(w.page,row), issue = filled && row.touched ? entryIssue(w.page,row) : null;
  const found = filled && !issue ? duplicateOf(w.page,row,ready(w),w.existing) : null;
  const note = issue ? issue.text : found ? duplicateText(found)
    : row.tax_id && /^\d{9}$/.test(taxId(row.tax_id)) && !validNif(row.tax_id) ? 'O NIF não confere. Verifique se for português.'
      : w.page === 'clientes' && filled && isCompany(row) ? 'Fica registado como empresa' : '';
  body.classList.toggle('has-issue',Boolean(issue));
  body.classList.toggle('has-duplicate',Boolean(found));
  body.classList.toggle('is-blank',!filled);
  body.querySelectorAll('[data-cell]').forEach(input => { if (issue?.field === input.dataset.cell) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid'); });
  const choices = body.querySelector('[data-row-choices]'), offered = codeChoices(w,row,found);
  if (choices.dataset.shown !== offered) { choices.dataset.shown = offered; choices.innerHTML = offered; }
  const target = body.querySelector('[data-row-note]');
  if (target.textContent !== note) target.textContent = note;
}
function ensureBlank(w) {
  const last = w.rows.at(-1);
  if (last && !isEntry(w.page,last)) return last;
  if (w.rows.length >= MAX_ROWS) return null;
  const row = newEntry(last);
  w.rows.push(row);
  root()?.insertAdjacentHTML('beforeend',entryRow(w.page,row));
  paint(w,row);
  return row;
}
function changed(app) {
  const w = app.entries, form = document.getElementById('catalog-batch');
  app.markDirty();
  if (w.duplicates.length) { w.duplicates = []; document.getElementById('entry-notices').innerHTML = ''; }
  form.querySelector('.form-error').textContent = '';
  document.getElementById('entry-total').innerHTML = entryTotal(w);
  const label = form.querySelector('[data-testid="catalog-batch-submit"]');
  if (!label.textContent.includes(submitText(w)) || label.dataset.label !== submitText(w)) { label.dataset.label = submitText(w); label.innerHTML = icon('Check') + html(submitText(w)); }
}
function mount(app) {
  const table = root(), w = app.entries, keys = TABLES[w.page].columns.map(column => column.key), isNumber = key => key === 'price';
  w.rows.forEach(row => paint(w,row));
  table.addEventListener('input',event => {
    const row = rowOf(w,event.target), key = event.target.dataset?.cell;
    if (!row || !key) return;
    if (key === 'ean13') row.share_ean = false;
    row[key] = isNumber(key) ? parseDecimal(event.target.value,{price:true}) : key === 'ean13' ? event.target.value.replace(/\s/g,'') : event.target.value;
    if (isEntry(w.page,row)) ensureBlank(w);
    paint(w,row); changed(app);
    if (key === 'ean13') checkCode(app,row);
  });
  table.addEventListener('change',event => {
    const row = rowOf(w,event.target), key = event.target.dataset?.cell;
    if (row && ['supplier_id','company'].includes(key)) { row[key] = event.target.value; paint(w,row); changed(app); }
  });
  table.addEventListener('focusout',event => {
    const row = rowOf(w,event.target), key = event.target.dataset?.cell;
    if (!row || !key) return;
    if (isNumber(key)) event.target.value = numberText(row[key] || '',true);
    if (!bodyOf(row)?.contains(event.relatedTarget) || entryIssue(w.page,row)?.field === key && key !== 'name') row.touched = true;
    paint(w,row);
  });
  table.addEventListener('keydown',event => {
    const row = rowOf(w,event.target), key = event.target.dataset?.cell, column = keys.indexOf(key);
    if (!row || event.isComposing || event.target.tagName !== 'INPUT') return;
    if (column >= 0 && ['ArrowDown','ArrowUp'].includes(event.key)) {
      const near = w.rows[w.rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (near) { event.preventDefault(); focusCell(near,key); }
      return;
    }
    if (event.key !== 'Enter' || event.target.type !== 'text') return;
    event.preventDefault();
    const form = document.getElementById('catalog-batch');
    if (event.ctrlKey || event.metaKey) return form.requestSubmit(form.querySelector('[data-testid="catalog-batch-submit"]'));
    if (column < 0) return;
    if (key === 'name' && !row.name.trim()) return;
    if (column < keys.length - 1) return focusCell(row,keys[column + 1]);
    ensureBlank(w);
    const next = w.rows[w.rows.indexOf(row) + 1];
    if (next) focusCell(next,keys[0]);
  });
  table.addEventListener('paste',event => {
    const start = rowOf(w,event.target), source = event.clipboardData?.getData('text/plain') || '';
    if (!start || !TABLES[w.page].columns.some(column => column.key === event.target.dataset.cell) || !/\t|\r?\n\s*\S/.test(source)) return;
    const lines = parseEntries(w.page,source);
    if (!lines.length) return;
    event.preventDefault();
    let added = 0;
    for (const line of lines) {
      const row = added || isEntry(w.page,start) ? ensureBlank(w) : start;
      if (!row) break;
      Object.assign(row,line,{touched:true});
      bodyOf(row).outerHTML = entryRow(w.page,row);
      added++;
    }
    const blank = ensureBlank(w);
    w.rows.forEach(row => paint(w,row));
    changed(app);
    if (blank) focusCell(blank,keys[0]);
    const left = lines.length - added;
    app.toast(`${added} ${added === 1 ? 'linha colada' : 'linhas coladas'}.${left ? ` ${left} não couberam no limite de ${MAX_ROWS}.` : ''}`);
  });
}
// Num catálogo grande, o servidor confirma se o código já existe antes de a pessoa preencher o resto.
async function checkCode(app,row) {
  const w = app.entries, code = row.ean13;
  if (w.existing.length < 500 || !validEan13(code || '')) return;
  const found = await findByCode(w.existing,code).catch(() => []);
  if (app.entries !== w || row.ean13 !== code) return;
  found.forEach(p => { if (!w.existing.some(x => x.id === p.id)) w.existing.push(p); });
  if (found.length) paint(w,row);
}
function redraw(app,row) {
  bodyOf(row).outerHTML = entryRow(app.entries.page,row);
  paint(app.entries,row);
}
function clearRow(app,row) {
  const w = app.entries;
  bodyOf(row)?.remove(); w.rows.splice(w.rows.indexOf(row),1);
  const blank = ensureBlank(w);
  w.rows.forEach(item => paint(w,item)); changed(app);
  return blank;
}
async function associate(app,code) {
  const w = app.entries, product = await linkCode({code,products:w.existing});
  if (!product) return null;
  app.invalidate('products');
  const at = w.existing.findIndex(p => p.id === product.id);
  if (at < 0) w.existing.push(product); else w.existing[at] = product;
  await app.reload();
  app.toast(`${code} associado a ${product.name}.`);
  return product;
}
function scanEntries(app) {
  const w = app.entries, put = (code,values = {}) => {
    const row = ensureBlank(w);
    if (!row) return {ok:false,title:'A tabela está cheia',detail:`São ${MAX_ROWS} linhas no máximo.`};
    Object.assign(row,{ean13:code,touched:false,...values});
    redraw(app,row); ensureBlank(w); changed(app);
    return {ok:true,title:values.share_ean ? 'Novo artigo com o mesmo EAN' : 'EAN novo',detail:`${code} · linha ${w.rows.indexOf(row) + 1}. Falta a designação.`};
  };
  return openScanner({title:'Ler EAN para criar',hint:'Aponte para o código de barras. Cada código novo abre uma linha.',
    onClose:() => {
      if (app.entries !== w || !root()) return;
      const next = w.rows.find(row => row.ean13 && !row.name?.trim());
      if (next) focusCell(next,'name');
    },
    onCode:async code => {
      const line = w.rows.findIndex(row => row.ean13 === code), same = await findByCode(w.existing,code).catch(() => []);
      same.forEach(p => { if (!w.existing.some(x => x.id === p.id)) w.existing.push(p); });
      if (line >= 0) return {ok:false,title:'Já está nesta lista',detail:`${code} · linha ${line + 1}${w.rows[line].name?.trim() ? ` · ${w.rows[line].name.trim()}` : ''}`,
        choices:[{label:'Criar outro artigo com este EAN',run:() => put(code,{share_ean:true})}]};
      const link = !w.canLink ? [] : [{label:same.length ? 'Associar também a outro artigo' : 'Associar a um artigo que já existe',detail:'O artigo passa a ter mais este EAN',run:async () => {
        const product = await associate(app,code);
        return product && {ok:true,title:'EAN associado',detail:`${code} · ${product.name}`};
      }}];
      if (same.length) return {ok:false,title:`Já existe: ${same.map(p => p.name).join(', ')}`,detail:`${code} · ${productFacts(same[0])}`,
        choices:[{label:'Criar outro artigo com este EAN',detail:'Ficam dois artigos com o mesmo código',run:() => put(code,{share_ean:true})},...link]};
      return put(code);
    }});
}
export async function openEntries(app,page) {
  const table = TABLES[page];
  // Quem só pode criar clientes não consulta o catálogo; o servidor confirma os repetidos ao guardar.
  const known = kind => app.can('catalog:read') ? app.lookup(kind) : [];
  const [existing,suppliers] = await Promise.all([known(table.kind),table.supplier ? known('suppliers') : []]);
  app.entries = {page,existing,suppliers,supplier:'',rows:[newEntry()],duplicates:[],requestId:crypto.randomUUID(),canLink:app.can('catalog:write') && app.can('catalog:read')};
  app.pop(`Novo ${table.one}`,entriesView(app.entries),'order-editor');
  mount(app);
  focusCell(app.entries.rows[0],table.columns[0].key);
}
const rowFrom = (app,el) => app.entries?.rows.find(row => String(row.key) === el.dataset.value);
export const entryActions = {
  'entry-more'(app,el) {
    const row = rowFrom(app,el), body = row && bodyOf(row), open = body?.querySelector('.row-more');
    if (!body) return;
    if (open) open.remove(); else body.insertAdjacentHTML('beforeend',moreRow(app,row));
    el.setAttribute('aria-expanded',String(!open));
  },
  'entry-scan': app => scanEntries(app),
  'entry-share'(app,el) {
    const row = rowFrom(app,el);
    if (!row) return;
    row.share_ean = true; paint(app.entries,row); changed(app); focusCell(row,'name');
  },
  async 'entry-link'(app,el) {
    const row = rowFrom(app,el), w = app.entries;
    if (!row || !await associate(app,row.ean13) || app.entries !== w || !w.rows.includes(row)) return;
    if (row.name?.trim()) { paint(w,row); return; }
    focusCell(clearRow(app,row),'ean13');
  },
  'entry-remove'(app,el) {
    const row = rowFrom(app,el), w = app.entries;
    if (!row) return;
    const index = w.rows.indexOf(row);
    bodyOf(row).remove(); w.rows.splice(index,1); ensureBlank(w);
    w.rows.forEach(item => paint(w,item)); changed(app);
    focusCell(w.rows[Math.min(index,w.rows.length - 1)],TABLES[w.page].columns[0].key);
  }
};
export const entryChanges = {'entry-supplier'(app,el) { app.entries.supplier = el.value; changed(app); }};
export async function saveEntries(app,form,_data,submitter) {
  const w = app.entries, rows = ready(w), table = TABLES[w.page];
  if (!rows.length) { focusCell(w.rows[0],table.columns[0].key); throw new ApiError(422,`Preencha pelo menos um ${table.one}.`); }
  for (const row of rows) {
    const issue = entryIssue(w.page,row);
    if (!issue) continue;
    row.touched = true; paint(w,row); focusCell(row,issue.field);
    throw new ApiError(422,`${row.name?.trim() || `Linha ${rows.indexOf(row) + 1}`}: ${issue.text}`);
  }
  let result;
  try {
    result = await api(`/${table.kind}/batch`,{method:'POST',body:{request_id:w.requestId,items:rows.map(row => entryPayload(w.page,row,w.supplier)),confirm_duplicates:Boolean(submitter?.hasAttribute('data-confirm-duplicate'))}});
  } catch (error) {
    const line = /^Linha (\d+):/.exec(error.message)?.[1];
    if (line && form.isConnected) focusCell(rows[line - 1],'name');
    throw error;
  }
  if (result.duplicates.length) {
    if (!form.isConnected || app.entries !== w) return;
    w.duplicates = result.duplicates;
    document.getElementById('entry-notices').innerHTML = entryNotice(w);
    const confirm = form.querySelector('[data-confirm-duplicate]');
    confirm.scrollIntoView({block:'center'}); confirm.focus({preventScroll:true});
    return;
  }
  app.invalidate(table.kind);
  if (form.isConnected && app.entries === w) { app.dismiss(); await app.reload(); }
  app.toast(result.created === 1 ? `${table.one[0].toUpperCase() + table.one.slice(1)} criado: ${rows[0].name.trim()}.` : `${amount(w,result.created)} criados.`);
}
