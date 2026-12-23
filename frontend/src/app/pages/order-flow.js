// O que acontece a uma encomenda depois de criada: cancelar parte, devolver, trocar, dividir, juntar, aprovar e confirmar.
import {api, query} from '../api.js';
import {badge, button, field, glyph, html, icon, select} from '../ui.js';
import {dateTime, quantity, orderClient, orderGoods} from '../model.js';
import {checkbox, form, recordList, textarea, textField} from './shared.js';
import {clientNotices} from './order-client.js';
import {productsByCode} from './order-item-table.js';
import {cents, day, euro, facts, moneyField, note, quantityLines, readQuantities, uid} from './kit.js';

export const DESTINATIONS = [['stock','Ficam em stock'],['supplier','Voltam ao fornecedor'],['loss','São perda']];
export const METHODS = [['transfer','Transferência'],['cash','Numerário'],['card','Cartão'],['other','Outro']];
export const CHANNELS = {phone:'Telefone',email:'Email',presence:'Presencialmente',other:'Outro'};
const round = value => Math.round(value * 1000) / 1000;
const order = app => app.orderDetail.order;
const live = app => { const o = order(app); return o.can_edit && !o.is_closed && app.can('order:update'); };
const goods = o => (o.items || []).filter(item => item.line_id && !item.shipping);
export const cancellable = o => goods(o).map(item => ({id:item.line_id,name:item.name,max:round(item.qty - item.delivered_qty),value:0,arrived:!item.service && item.received_qty > item.delivered_qty})).filter(row => row.max > 0);
export const returnable = o => goods(o).map(item => ({id:item.line_id,name:item.name,max:round(item.delivered_qty - (item.returned_qty || 0)),value:0})).filter(row => row.max > 0);
export const separable = o => goods(o).map(item => ({id:item.line_id,name:item.name,max:round(item.qty - (item.service ? item.delivered_qty : Math.max(item.received_qty,item.delivered_qty)))})).filter(row => row.max > 0).map(row => ({...row,value:0}));
export const stockable = (app, o) => app.session.tenant.shared_inventory === true && o.location_id ? goods(o).filter(item => item.product_id && !item.service && item.received_qty < item.qty) : [];
const send = (app, path, body) => { const o = app.flow?.order || order(app); return api(`/orders/${encodeURIComponent(o.id)}/${path}`,{method:'POST',body:{...body,expected_updated_at:o.updated_at}}); };
async function finish(app, text, path = '') { app.flow = null; app.dismiss(); if (path) await app.go(path); else await app.reload(); app.toast(text); }
const settlementFields = (paid, creditable) => paid > 0 ? `<fieldset><legend>Valor já pago: ${euro(paid)}</legend><div class="form-grid">${select('settlement','O que devolver',[['refund','Reembolsar'],...(creditable ? [['credit','Guardar em crédito do cliente']] : [])],'refund')}${select('method','Meio do reembolso',METHODS,'transfer')}</div><p class="field-help">O Cais regista o movimento. O dinheiro é devolvido por ti.</p></fieldset>` : '';

export function flowNotices(app) {
  const o = order(app), can = live(app), list = clientNotices(app);
  if (o.is_closed) return '';
  if (o.approval?.state === 'pending') list.push(note('red','A aguardar aprovação',[...(o.approval.reasons || []),o.approval.note ? `Resposta: ${o.approval.note}` : ''].filter(Boolean).join(' '),can && app.orderDetail.can_approve ? button('flow-approve','Decidir','Check','primary') : ''));
  if (o.deposit_missing_cents > 0) list.push(note('amber',`Falta o sinal de ${euro(o.deposit_missing_cents)}`,'A encomenda só avança para entrega depois de recebido.',can && app.can('payment:manage') ? button('payment-new','Registar pagamento','Plus','secondary','payment') : ''));
  if (o.changed_since_confirmation?.length) list.push(note('amber','Mudou depois de confirmada',`${o.changed_since_confirmation.join(', ')}. Confirme de novo com o cliente.`,can ? button('flow-confirm','Cliente confirmou','Check','secondary') : ''));
  const missing = stockable(app,o);
  if (can && missing.length) list.push(note('blue','Pode haver artigos em stock',`${missing.length} ${missing.length === 1 ? 'artigo por receber' : 'artigos por receber'} neste estabelecimento.`,button('flow-stock','Usar stock','Package','secondary')));
  return list.length ? `<div class="flow-notices" data-testid="order-flow-notices">${list.join('')}</div>` : '';
}
export function flowTools(app) {
  const o = order(app), can = live(app), manage = o.can_edit && !o.cancellation;
  return {
    arrange:[can && !o.confirmation ? button('flow-confirm','Registar confirmação do cliente','Check') : '',
      can && !o.delivery_completed ? button('flow-modality',o.delivery_required ? 'Passar a levantamento' : 'Passar a entrega',o.delivery_required ? 'Store' : 'Truck') : '',
      can && o.delivery_required ? button('flow-shipping','Portes de entrega','Tag') : '',
      can && separable(o).length && app.can('order:create') ? button('flow-split','Dividir encomenda','Layers') : '',
      can && o.customer_id && app.can('order:cancel') ? button('flow-merge','Juntar outra encomenda','Plus') : ''],
    solve:[manage && app.can('order:update') && returnable(o).length ? button('flow-return','Devolução ou troca','RotateCcw') : '',
      can && app.can('order:cancel') && cancellable(o).length ? button('flow-cancel','Cancelar artigos','X') : '',
      manage && o.is_closed && app.can('order:cancel') ? button('flow-reopen','Reabrir encomenda','RotateCcw') : '']
  };
}
export function moneySection(app) {
  const o = order(app), vat = o.vat, gross = (o.items || []).reduce((sum,item) => sum + (item.subtotal_cents || 0),0), total = Math.round(Number(o.total) * 100);
  if (!o.items?.length || !vat) return '';
  const shipping = o.items.filter(item => item.shipping).reduce((sum,item) => sum + item.subtotal_cents,0);
  return `<div class="item-totals" id="totals" data-testid="order-totals">${facts([
    ['Artigos',euro(gross - shipping)],o.discount_pct > 0 && [`Desconto de ${quantity(o.discount_pct)}%`,'−' + euro(gross - total)],shipping > 0 && ['Portes',euro(shipping)],
    ['Total sem IVA',euro(vat.net_cents)],...vat.rows.map(row => [`IVA ${row.rate}%`,euro(row.vat_cents)]),['Total com IVA',`<b>${euro(total)}</b>`],
    o.returned_cents > 0 && ['Devolvido','−' + euro(o.returned_cents)]])}
    ${o.confirmation ? `<p class="field-help">Confirmada pelo cliente em ${dateTime(o.confirmation.at)} · ${CHANNELS[o.confirmation.channel] || ''}</p>` : ''}</div>`;
}
export function taskSection(app) {
  const {tasks = []} = app.orderDetail, can = live(app);
  if (!can && !tasks.length) return '';
  const names = app.members || [], today = app.clock.date;
  return `<section class="page-section dossier-section" id="tasks" data-testid="order-tasks"><div class="section-heading"><h2>Tarefas</h2>${tasks.length ? `<span class="dossier-section-count">${tasks.filter(t => !t.done).length} por fazer</span>` : ''}<div class="heading-actions">${can ? button('task-new','Nova','Plus','secondary','','','aria-label="Nova tarefa"') : ''}</div></div>
    ${tasks.length ? `<div class="record-list">${tasks.map(t => `<div class="record-row task-row${t.done ? ' is-done' : ''}" data-testid="task-${html(t.id)}"><button type="button" class="task-check" data-act="task-toggle" data-value="${t.done ? '' : 'done'}" data-id="${html(t.id)}" aria-pressed="${t.done}" aria-label="${t.done ? 'Reabrir' : 'Concluir'}: ${html(t.title)}" ${app.can('order:update') ? '' : 'disabled'}>${icon('Check',16)}</button><span class="record-main"><strong>${html(t.title)}</strong><small class="${!t.done && t.due && t.due < today ? 'due-late' : ''}">${html([t.due ? 'Até ' + day(t.due) : '',t.assignee_name].filter(Boolean).join(' · '))}</small></span>${t.required ? badge('Obrigatória','amber') : ''}${can ? glyph('task-remove','Remover tarefa','Trash2','',t.id) : ''}</div>`).join('')}</div>` : `<p class="muted">Divida o trabalho com ${names.length > 1 ? 'a equipa' : 'datas'}. Uma tarefa obrigatória impede o fecho até ser feita.</p>`}</section>`;
}
export function movesSection(app) {
  const o = order(app), {relations = [],return_movements:returns = []} = app.orderDetail, cancelled = o.cancelled_lines || [];
  if (!relations.length && !returns.length && !cancelled.length) return '';
  const where = Object.fromEntries(DESTINATIONS), paid = {refund:'reembolsado',credit:'em crédito',exchange:'troca',none:'sem devolução de valor'};
  const why = {[o.split_from]:'Separada de',[o.exchange_of]:'Troca de',[o.merged_into]:'Junta a'};
  return `<section class="page-section dossier-section" id="returns" data-testid="order-moves"><h2>Cancelamentos e devoluções</h2>
    ${relations.map(r => `<p>${html(why[r.id] || 'Ligada a')} <a href="#encomendas/${html(r.id)}" data-act="go" data-value="encomendas/${html(r.id)}">${html(r.number)}</a></p>`).join('')}
    <div class="record-list">${returns.map(r => `<div class="record-row"><span class="record-main"><strong>Devolvido: ${html(r.item)}</strong><small>${html([r.reason,where[r.destination],r.value_cents ? `${euro(r.value_cents)} ${paid[r.settlement] || ''}` : '',dateTime(r.at)].filter(Boolean).join(' · '))}</small></span>${r.exchange_id ? button('go','Ver troca','ArrowUpRight','text-btn','encomendas/' + r.exchange_id) : ''}</div>`).join('')}
    ${cancelled.map(r => `<div class="record-row"><span class="record-main"><strong>Cancelado: ${quantity(r.qty)} × ${html(r.name)}</strong><small>${html([r.reason,where[r.destination],dateTime(r.at)].filter(Boolean).join(' · '))}</small></span></div>`).join('')}</div></section>`;
}

const open = (app, title, id, contents, label, extra = {}) => { app.flow = {order:order(app),request:uid(),...extra}; app.pop(title,form(id,`<p class="state-caption"><b>${html(order(app).number)}</b> · ${html(orderClient(order(app)))}</p>` + contents,label),'wide-dialog'); };
export const flowActions = {
  'flow-cancel'(app) {
    const o = order(app), rows = cancellable(o), paid = o.payment?.paid_cents || 0;
    open(app,'Cancelar artigos','flow-cancel-save',quantityLines(rows,{label:'Cancelar'}) + textarea('reason','Motivo','',300) + (rows.some(r => r.arrived) ? select('destination','Os que já chegaram',DESTINATIONS,'stock') : '') + settlementFields(paid,o.customer_id) + '<p class="field-help">Só é devolvido o que o cliente pagou a mais. A encomenda continua aberta com o resto.</p>','Cancelar artigos',{rows});
  },
  async 'flow-return'(app) {
    const o = order(app), rows = returnable(o), products = app.can('order:create') ? (await app.lookup('products')).slice(0,500) : [];
    open(app,'Devolução ou troca','flow-return-save',quantityLines(rows,{label:'Devolver',extra:row => `<label>Estado<span class="select"><select name="condition_${html(row.id)}"><option value="good">Bom estado</option><option value="damaged">Danificado</option></select>${icon('ChevronDown',16)}</span></label>`}) +
      textarea('reason','Motivo','',300) + `<div class="form-grid">${select('destination','Destino dos artigos',DESTINATIONS,'stock')}${select('settlement','O cliente recebe',[['refund','Reembolso'],...(o.customer_id ? [['credit','Crédito para a próxima compra']] : []),...(products.length ? [['exchange','Outro artigo em troca']] : []),['none','Nada (não tinha pago)']],'refund','data-change="flow-settlement"')}${select('method','Meio do reembolso',METHODS,'transfer')}</div>
      <fieldset id="exchange-box" hidden><legend>Leva em troca</legend><label>Juntar artigo<input name="exchange_find" list="exchange-products" autocomplete="off" placeholder="Nome, EAN ou referência" data-change="flow-exchange" data-testid="input-exchange_find"></label><datalist id="exchange-products">${products.map(p => `<option value="${html(p.name)}">${html([p.sku,p.ean13].filter(Boolean).join(' · '))}</option>`).join('')}</datalist><div id="exchange-lines" class="buy-lines"></div><p class="field-help">A troca abre uma encomenda nova, já paga com o valor devolvido. O cliente só paga ou recebe a diferença.</p></fieldset>`,'Registar devolução',{rows,products,exchange:[]});
  },
  'flow-exchange-remove'(app,el) { app.flow.exchange.splice(Number(el.dataset.value),1); drawExchange(app); },
  'flow-split'(app) { const rows = separable(order(app)); open(app,'Dividir encomenda','flow-split-save','<p class="field-help">Separa o que ainda não chegou para o resto poder seguir. As compras em curso acompanham os artigos.</p>' + quantityLines(rows,{label:'Separar'}) + field('due_date','Prazo da nova encomenda',order(app).due_date || '','type="date"'),'Dividir',{rows}); },
  async 'flow-merge'(app) {
    const o = order(app), found = (await api('/orders' + query({customer:o.customer_id,period:'open',limit:30}))).items.filter(x => x.id !== o.id && x.can_edit);
    if (!found.length) return app.toast('Este cliente não tem outra encomenda aberta.');
    open(app,'Juntar outra encomenda','flow-merge-save',select('source_id','Encomenda a juntar a esta',found.map(x => [x.id,`${x.number} · ${orderGoods(x)}`]),found[0].id) + '<p class="field-help">Os artigos passam para esta encomenda. A outra fica no arquivo, com a ligação a esta.</p>','Juntar');
  },
  'flow-approve'(app) { const o = order(app); open(app,'Decidir aprovação','flow-approve-save',`<ul>${(o.approval.reasons || []).map(r => `<li>${html(r)}</li>`).join('')}</ul>` + select('decision','Decisão',[['yes','Aprovar'],['no','Pedir correção']],'yes') + textField('note','Nota','',300)); },
  'flow-confirm'(app) { open(app,'Confirmação do cliente','flow-confirm-save',facts([['Total',euro(Math.round(order(app).total * 100))],['Prazo',html(day(order(app).due_date) || 'Sem prazo')],['Como segue',order(app).delivery_required ? 'Entrega' : 'Levantamento']]) + select('channel','Como confirmou',Object.entries(CHANNELS),'phone') + '<p class="field-help">Se artigos, preço, prazo ou morada mudarem depois, a ficha pede nova confirmação.</p>','Registar confirmação'); },
  'flow-reopen'(app) { open(app,'Reabrir encomenda','flow-reopen-save',textarea('reason','Motivo','',300),'Reabrir'); },
  'flow-modality'(app) { const o = order(app), delivery = !o.delivery_required; open(app,delivery ? 'Passar a entrega' : 'Passar a levantamento','flow-modality-save',(delivery ? textField('address','Morada de entrega',o.delivery_address || '',500,true) : '') + `<p class="field-help">${delivery ? 'Os levantamentos marcados são cancelados.' : 'As entregas marcadas são canceladas. Se tudo já chegou, fica logo pronta a levantar.'}</p>`,'Confirmar',{delivery}); },
  'flow-shipping'(app) {
    const o = order(app), fee = o.items.find(item => item.shipping);
    open(app,'Portes de entrega','flow-shipping-save',moneyField('amount','Portes (€)',fee ? Math.round(fee.unit_price * 100) : null) + '<p class="field-help">Em branco, usa o valor da zona da morada. Zero retira os portes.</p>');
  },
  async 'flow-stock'(app) {
    app.flow = null;
    const result = await send(app,'use-stock',{});
    await app.reload(); app.toast(`${result.lines === 1 ? '1 artigo servido' : 'Artigos servidos'} com stock.`);
  },
  'task-new'(app) { open(app,'Nova tarefa','task-save',textField('title','O que é preciso fazer','',160,true) + `<div class="form-grid">${field('due','Até','','type="date"')}${select('assignee_id','Quem',[['','Por atribuir'],...(app.members || []).map(m => [m.user_id,m.name])],'')}</div>` + checkbox('required','Obrigatória antes de fechar a encomenda')); },
  async 'task-toggle'(app,el) { await api('/tasks/' + encodeURIComponent(el.dataset.id),{method:'POST',body:{done:el.dataset.value === 'done'}}); await app.reload(); },
  async 'task-remove'(app,el) { await api('/tasks/' + encodeURIComponent(el.dataset.id),{method:'DELETE'}); await app.reload(); app.toast('Tarefa removida.'); }
};
function drawExchange(app) {
  document.getElementById('exchange-lines').innerHTML = app.flow.exchange.map((l,i) => `<div class="buy-line"><span class="record-main"><strong>${html(l.name)}</strong><small>${euro(Math.round(l.price * 100))} cada</small></span><label>Quantidade<input name="exchange_${i}" value="${html(l.qty)}" data-input="flow-exchange" inputmode="decimal" maxlength="12" autocomplete="off"></label>${glyph('flow-exchange-remove','Remover','Trash2','','',i)}</div>`).join('');
}
export const flowInputs = {'flow-exchange'(app,el) { app.flow.exchange[Number(el.name.slice(9))].qty = el.value.replace(',','.'); }};
export const flowChanges = {
  'flow-settlement'(app,el) { document.getElementById('exchange-box').hidden = el.value !== 'exchange'; el.form.elements.method.closest('label').hidden = el.value !== 'refund'; },
  'flow-exchange'(app,el) {
    const text = el.value.trim().toLowerCase(), all = app.flow.products, near = text ? all.filter(p => p.name.toLowerCase().includes(text)) : [];
    if (!text) return;
    const coded = productsByCode(all,text);
    if (coded.length > 1) return app.toast('Vários artigos têm este código. Escreva a designação.');
    const found = coded[0] || all.find(p => p.name.toLowerCase() === text) || (near.length === 1 ? near[0] : null);
    if (!found) return app.toast('Artigo não encontrado no catálogo.');
    el.value = '';
    if (!app.flow.exchange.some(l => l.id === found.id)) app.flow.exchange.push({id:found.id,name:found.name,price:Number(found.price) || 0,sku:found.sku || '',ean13:found.ean13 || '',supplier_id:found.supplier_id || null,qty:'1'});
    drawExchange(app);
  }
};
const need = data => { if (!data.reason?.trim()) throw new Error('Indique o motivo.'); return data.reason.trim(); };
const picked = (app, data) => { const rows = readQuantities(app.flow.rows,data); if (!rows.length) throw new Error('Indique pelo menos uma quantidade.'); return rows; };
const lines = rows => rows.map(({id,qty}) => ({line_id:id,qty}));
export const flowForms = {
  async 'flow-cancel-save'(app,el,data) {
    const rows = picked(app,data), result = await send(app,'cancel-lines',{lines:lines(rows),reason:need(data),destination:data.destination || null,settlement:data.settlement || null,method:data.method || 'transfer'});
    await finish(app,`Artigos cancelados.${result.refund_cents ? ` ${euro(result.refund_cents)} ${data.settlement === 'credit' ? 'em crédito' : 'a devolver'}.` : ''}`);
  },
  async 'flow-return-save'(app,el,data) {
    const rows = picked(app,data), exchange = data.settlement === 'exchange' ? app.flow.exchange.map(l => ({product_id:l.id,name:l.name,sku:l.sku,ean13:l.ean13,supplier_id:l.supplier_id,unit_price:l.price,qty:Number(l.qty)})) : [];
    if (data.settlement === 'exchange' && (!exchange.length || exchange.some(l => !(l.qty > 0)))) throw new Error('Indique o artigo e a quantidade que o cliente leva.');
    const result = await send(app,'returns',{lines:rows.map(({id,qty}) => ({line_id:id,qty,condition:data['condition_' + id]})),reason:need(data),destination:data.destination,settlement:data.settlement,method:data.method || 'transfer',exchange_items:exchange,request_id:app.flow.request});
    await finish(app,result.exchange ? `Troca criada: ${result.exchange.number}.` : `Devolução registada.${result.refund_cents ? ` ${euro(result.refund_cents)} ${data.settlement === 'credit' ? 'em crédito' : 'a reembolsar'}.` : ''}`,result.exchange ? 'encomendas/' + result.exchange.id : '');
  },
  async 'flow-split-save'(app,el,data) { const made = await send(app,'split',{lines:lines(picked(app,data)),due_date:data.due_date || null}); await finish(app,`Criada a encomenda ${made.number}.`); },
  async 'flow-merge-save'(app,el,data) { await send(app,'merge',{source_id:data.source_id}); await finish(app,'Encomendas juntas.'); },
  async 'flow-approve-save'(app,el,data) { await send(app,'approval',{approve:data.decision === 'yes',note:data.note}); await finish(app,data.decision === 'yes' ? 'Encomenda aprovada.' : 'Pedido de correção enviado.'); },
  async 'flow-confirm-save'(app,el,data) { await send(app,'confirm',{channel:data.channel}); await finish(app,'Confirmação registada.'); },
  async 'flow-reopen-save'(app,el,data) { await send(app,'reopen',{reason:need(data)}); await finish(app,'Encomenda reaberta.'); },
  async 'flow-modality-save'(app,el,data) { await send(app,'modality',{delivery:app.flow.delivery,address:data.address || ''}); await finish(app,app.flow?.delivery ? 'Passou a entrega.' : 'Forma de entrega alterada.'); },
  async 'flow-shipping-save'(app,el,data) { await send(app,'shipping-fee',{amount_cents:cents(data.amount,'Portes')}); await finish(app,'Portes atualizados.'); },
  async 'task-save'(app,el,data) { const o = app.flow.order; await api(`/orders/${encodeURIComponent(o.id)}/tasks`,{method:'POST',body:{title:data.title,due:data.due || null,assignee_id:data.assignee_id || null,required:data.required === 'on'}}); await finish(app,'Tarefa criada.'); }
};
