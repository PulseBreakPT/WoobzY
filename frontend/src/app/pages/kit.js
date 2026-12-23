// Peças dos módulos operacionais: dinheiro, datas, linhas repetidas e quantidades por artigo.
import {button, glyph, html, icon, options} from '../ui.js';
import {localDate, money, quantity} from '../model.js';
import {numberText, parseDecimal} from './order-item-table.js';

export const uid = () => crypto.randomUUID();
export const euro = cents => money((Number(cents) || 0) / 100);
export const day = value => value ? localDate(value) : '';
// Texto escrito pela pessoa → cêntimos. Vazio fica nulo; inválido explica-se.
export function cents(value, label = 'Valor') {
  const text = parseDecimal(value,{price:true});
  if (text === '') return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label}: indique um valor válido.`);
  return Math.round(number * 100);
}
export function decimal(value, label = 'Quantidade') {
  const text = parseDecimal(value);
  if (text === '') return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label}: indique um número válido.`);
  return Math.round(number * 1000) / 1000;
}
export const moneyField = (name, title, value, attrs = '') =>
  `<label>${title}<input name="${name}" value="${html(value === null || value === undefined ? '' : numberText(Number(value) / 100,true))}" inputmode="decimal" autocomplete="off" maxlength="16" placeholder="0,00" data-testid="input-${name}" ${attrs}></label>`;
export const numberField = (name, title, value, attrs = '') =>
  `<label>${title}<input name="${name}" value="${html(numberText(value ?? ''))}" inputmode="decimal" autocomplete="off" maxlength="14" data-testid="input-${name}" ${attrs}></label>`;
export const facts = rows => `<dl class="flow-facts">${rows.filter(Boolean).map(([label,value,tone]) =>
  `<div ${tone ? `data-ink="${tone}"` : ''}><dt>${html(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
export const note = (tone, title, text = '', action = '') =>
  `<div class="wizard-notice ${tone}">${icon(tone === 'blue' ? 'CircleHelp' : tone === 'green' ? 'CircleCheck' : 'TriangleAlert',20)}<div><strong>${html(title)}</strong>${text ? `<p>${html(text)}</p>` : ''}</div>${action}</div>`;
// Comprar para as encomendas e quem fornece: o mesmo sítio, os mesmos separadores.
export const buyTabs = (app, path) => { const can = app.can('catalog:write'); return tabs('Encomendar para clientes',path,[can && ['compras','Em falta'],['compras/em-curso','Em curso'],['compras/reclamacoes','Reclamações'],['compras/recebidas','Recebidas'],['compras/canceladas','Canceladas'],['fornecedores','Fornecedores']]); };
export const tabs = (label, current, items) => `<nav class="flow-tabs" aria-label="${html(label)}">${items.filter(Boolean).map(([path,title,count,tone]) =>
  `<a href="#${path}" data-act="go" data-value="${path}" data-testid="tab-${path.replace(/\//g,'-')}" ${path === current ? 'aria-current="page"' : ''}>${html(title)}${count ? `<b ${tone ? `data-ink="${tone}"` : ''}>${count}</b>` : ''}</a>`).join('')}</nav>`;

// Quantidade por artigo: a mesma tabela serve cancelar, devolver, dividir, entregar e receber.
export function quantityLines(rows, {name = 'qty', label = 'Quantidade', extra} = {}) {
  return `<div class="qty-lines">${rows.map((row,index) => `<div class="qty-line" data-testid="qty-line-${index}">
    <span><strong>${html(row.name)}</strong><small>${html(row.hint || `Até ${quantity(row.max)}`)}</small></span>
    <label>${label}<input name="${name}_${html(row.id)}" value="${html(numberText(row.value ?? 0))}" inputmode="decimal" autocomplete="off" maxlength="12" data-testid="input-${name}-${index}"></label>
    ${extra ? extra(row,index) : ''}</div>`).join('')}</div>`;
}
export function readQuantities(rows, data, name = 'qty') {
  return rows.map(row => {
    const qty = decimal(data[`${name}_${row.id}`],row.name) || 0;
    if (row.max !== undefined && qty > row.max) throw new Error(`${row.name}: o máximo é ${quantity(row.max)}.`);
    return {...row,qty};
  }).filter(row => row.qty > 0);
}

// Linhas que se juntam e retiram num formulário: moradas, férias, fornecedores, componentes, zonas.
const layouts = {};
function rowHtml(kind, index, row = {}) {
  const layout = layouts[kind];
  return `<div class="repeat-row" data-repeat-row="${index}">${layout.columns.map(column => {
    const name = `${kind}__${index}__${column.key}`, value = row[column.key] ?? '';
    if (column.type === 'select') return `<label>${column.label}<span class="select"><select name="${name}">${options(column.options(),value)}</select>${icon('ChevronDown',16)}</span></label>`;
    if (column.type === 'check') return `<label class="check-line"><input type="${column.single ? 'radio' : 'checkbox'}" name="${column.single ? `${kind}__${column.key}` : name}" value="${column.single ? index : 'on'}" ${value ? 'checked' : ''}>${column.label}</label>`;
    const shown = column.type === 'money' ? (value === '' ? '' : numberText(value / 100,true)) : column.type === 'number' ? numberText(value) : value;
    return `<label>${column.label}<input name="${name}" value="${html(shown)}" autocomplete="off" ${column.type === 'date' ? 'type="date"' : column.type ? 'inputmode="decimal" maxlength="14"' : `maxlength="${column.max || 120}"`} ${column.placeholder ? `placeholder="${html(column.placeholder)}"` : ''}></label>`;
  }).join('')}${glyph('repeat-remove','Remover linha','Trash2')}</div>`;
}
export function repeat(kind, title, columns, rows = [], {add = 'Adicionar', help = '', limit = 30} = {}) {
  layouts[kind] = {columns,limit};
  return `<fieldset class="repeat" data-repeat="${kind}" data-next="${rows.length}"><legend>${html(title)}</legend>${help ? `<p class="field-help">${html(help)}</p>` : ''}
    <div data-repeat-rows>${rows.map((row,index) => rowHtml(kind,index,row)).join('')}</div>${button('repeat-add',add,'Plus','secondary',kind)}</fieldset>`;
}
export function readRepeat(form, kind, data) {
  const {columns} = layouts[kind];
  return [...form.querySelectorAll(`[data-repeat="${kind}"] [data-repeat-row]`)].map(element => {
    const index = element.dataset.repeatRow;
    return Object.fromEntries(columns.map(column => {
      const value = data[`${kind}__${index}__${column.key}`];
      if (column.type === 'check') return [column.key,column.single ? data[`${kind}__${column.key}`] === index : value === 'on'];
      if (column.type === 'money') return [column.key,cents(value,column.label)];
      if (column.type === 'number') return [column.key,decimal(value,column.label)];
      return [column.key,String(value ?? '').trim()];
    }));
  });
}
const touched = form => form?.dispatchEvent(new Event('input',{bubbles:true}));
export const kit = {
  actions: {
    'repeat-add'(app,el) {
      const box = el.closest('[data-repeat]'), kind = box.dataset.repeat, list = box.querySelector('[data-repeat-rows]');
      if (list.children.length >= layouts[kind].limit) return app.toast(`Pode indicar até ${layouts[kind].limit}.`);
      list.insertAdjacentHTML('beforeend',rowHtml(kind,box.dataset.next));
      box.dataset.next = Number(box.dataset.next) + 1;
      list.lastElementChild.querySelector('input,select')?.focus();
      touched(el.closest('form'));
    },
    'repeat-remove'(app,el) {
      const form = el.closest('form'), box = el.closest('[data-repeat]');
      el.closest('[data-repeat-row]').remove();
      box.querySelector('[data-act="repeat-add"]').focus();
      touched(form);
    }
  }
};

