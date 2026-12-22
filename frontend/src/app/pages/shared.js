import {button, empty, field, html, submit} from '../ui.js';

export const errorBox = id => `<p class="form-error" role="alert" data-testid="${id}-error"></p>`;
export const textarea = (name, title, value = '', max = 4000) => `<label>${html(title)}<textarea name="${name}" rows="3" maxlength="${max}" data-testid="input-${name}">${html(value)}</textarea></label>`;
export const checkbox = (name, title, checked = false, extra = '') => `<label class="check-line"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} data-testid="input-${name}" ${extra}>${html(title)}</label>`;
export const form = (id, contents, label = 'Guardar') => `<form id="${id}" data-guard data-testid="${id}">${contents}${errorBox(id)}<div class="actions"><span class="saving-message" role="status" data-testid="${id}-saving">A guardar…</span>${submit(label, 'Check', `${id}-submit`)}</div></form>`;
export const textField = (name, label, value, max = 120, required = false) => field(name, label, value, `maxlength="${max}" ${required ? 'required' : ''}`);
export const choices = rows => rows.map(row => [row.id, row.name]);
export const blankChoice = (rows, text = 'Não definido') => [['', text], ...choices(rows)];
// Uma lista vazia diz porquê: ainda não há registos, ou a pesquisa não encontrou nenhum.
export const listEmpty = (name, {symbol = 'Package', searched = false, text = '', action = ''} = {}) =>
  empty(searched ? 'Search' : symbol, searched ? 'Nada encontrado' : `Sem ${name}`, text || (searched ? `Não há ${name} para esta pesquisa.` : `Ainda não há ${name}.`), action);
export function pager(action, offset, total, limit = 30) {
  if (offset === 0 && total <= limit) return '';
  return `<div class="spread pagination"  data-testid="${action}-pagination"><span data-testid="${action}-total">${offset+1}–${Math.min(total,offset+limit)} de ${total}</span><div class="heading-actions">${button(action, 'Anterior', 'ChevronLeft', 'secondary', Math.max(0, offset - limit), '', offset === 0 ? 'disabled' : '')}${button(action, 'Seguinte', 'ChevronRight', 'secondary', offset + limit, '', offset + limit >= total ? 'disabled' : '')}</div></div>`;
}
export function recordList(items, render, name, none) {
  return items.length ? `<div class="record-list">${items.map(render).join('')}</div>` : listEmpty(name, none);
}