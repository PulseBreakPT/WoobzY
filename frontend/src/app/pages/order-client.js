// O que se combina com o cliente durante a encomenda. Ele responde por telefone, email ou em pessoa; a equipa regista.
import {api} from '../api.js';
import {badge, button, field, html, icon, select} from '../ui.js';
import {dateTime, orderClient, quantity} from '../model.js';
import {contactLinks} from '../contact.js';
import {cameraAvailable, openScanner} from '../scanner.js';
import {findByCode, productByCode, searchProducts} from './order-item-table.js';
import {form, textarea, textField} from './shared.js';
import {cents, day, decimal, euro, facts, note, readRepeat, repeat} from './kit.js';
import {shrinkPhoto} from './shipments.js';

export const PHOTO_LIMIT = 89_000;
const CHANNELS = [['phone','Telefone'],['email','Email'],['whatsapp','WhatsApp'],['presence','Em pessoa'],['other','Outro']];
const STATES = {waiting:['À espera do cliente','amber'],accepted:['Aceite','green'],refused:['Recusado','red'],withdrawn:['Retirado','neutral']};
const order = app => app.orderDetail.order;
const live = app => { const o = order(app); return o.can_edit && !o.is_closed && !o.cancellation && app.can('order:update'); };
const goods = o => (o.items || []).filter(i => i.line_id && !i.shipping);
const url = (o, path) => `/orders/${encodeURIComponent(o.id)}/${path}`;
const contact = app => { const o = order(app), c = o.customer_contact || {}, k = app.orderDetail.customer || {}; return {phone:c.phone || k.phone || '',email:c.email || k.email || ''}; };
const send = (app, path, body, method = 'POST') => api(url(order(app),path),{method,body:{...body,expected_updated_at:order(app).updated_at}});
const done = async (app, text) => { app.dismiss(); await app.reload(); app.toast(text); };

// Botões da ficha ---------------------------------------------------------------------------------------------
export function clientTools(app) {
  const o = order(app), can = live(app), owed = o.payment?.outstanding_cents > 0, pay = app.can('payment:manage') && o.can_edit && !o.cancellation;
  return {
    ask:[can && goods(o).length ? button('ask-change','Propor alteração','SquarePen') : '',can && replaceable(o).length ? button('ask-substitute','Propor artigo substituto','RefreshCw') : '',
      can ? button('ask-proof','Enviar prova para aprovação','Eye') : ''],
    talk:[o.customer_id ? button('order-ready-messages','Mensagens prontas','MessageSquare') : ''],
    files:[button('order-photos',app.orderDetail.photos ? `Fotografias (${app.orderDetail.photos})` : 'Fotografias','Camera')],
    money:[pay && owed ? button('order-plan-edit',o.plan ? 'Alterar prestações' : 'Pagar em prestações','CalendarDays') : '',pay && owed ? button('order-voucher','Usar vale','Gift') : '']
  };
}
const replaceable = o => goods(o).filter(i => !(i.delivered_qty > 0) && (i.service || !(i.received_qty > 0)));
export function clientNotices(app) {
  const o = order(app), {approvals = [],others = []} = app.orderDetail, can = live(app), list = [];
  if (o.is_closed || o.cancellation) return list;
  for (const a of approvals.filter(x => x.state === 'waiting'))
    list.push(note('amber',`${a.label}: falta a resposta do cliente`,a.summary.join(' '),can ? button('approval-open','Pedir ou registar resposta','MessageSquare','primary','',a.id) : ''));
  if (o.client_pending?.includes('nova prova')) list.push(note('amber','O cliente não aprovou a prova',approvals.find(a => a.kind === 'proof' && a.state === 'refused')?.answer?.note || '',can ? button('ask-proof','Enviar nova prova','Eye','primary') : ''));
  if (can && others.length && app.can('order:cancel')) list.push(note('blue',others.length === 1 ? `O cliente tem outra encomenda aberta: ${others[0].number}` : `O cliente tem mais ${others.length} encomendas abertas`,'Pode juntá-las e entregar tudo de uma vez.',button('flow-merge','Juntar','Layers','secondary')));
  return list;
}
export function approvalSection(app) {
  const {approvals = []} = app.orderDetail;
  if (!approvals.length) return '';
  return `<section class="page-section dossier-section" id="approvals" tabindex="-1" data-testid="order-approvals"><div class="section-heading"><h2>Combinado com o cliente</h2><span class="dossier-section-count">${approvals.length}</span></div>
    <div class="record-list">${approvals.map(a => { const [state,tone] = STATES[a.state], r = a.answer; return `<button type="button" class="record-row approval-row" data-act="approval-open" data-id="${html(a.id)}" data-testid="approval-${html(a.id)}"><span class="record-main"><strong>${html(a.label)}</strong><small>${html(a.summary.join(' '))}</small>${r?.at && a.state !== 'waiting' ? `<small>${html([r.who,r.note,dateTime(r.at)].filter(Boolean).join(' · '))}</small>` : ''}</span>${badge(state,tone)}</button>`; }).join('')}</div></section>`;
}
export function planSection(o) {
  const parts = o.plan_parts || [];
  if (!parts.length) return '';
  return `<ol class="plan-parts" data-testid="order-plan-parts" aria-label="Prestações">${parts.map((p,i) => `<li data-paid="${!p.left_cents}"><span>${i + 1}.ª · ${html(day(p.due))}</span><b>${euro(p.amount_cents)}</b><small>${p.left_cents ? p.left_cents < p.amount_cents ? `Faltam ${euro(p.left_cents)}` : 'Por pagar' : 'Paga'}</small></li>`).join('')}</ol>`;
}
export const detailList = item => (item.details || []).length ? `<dl class="made-details">${item.details.map(d => `<div><dt>${html(d.label)}</dt><dd>${html(d.value)}</dd></div>`).join('')}</dl>` : '';

// Conferir antes de sair --------------------------------------------------------------------------------------
export function checkState(lines, counted) {
  return lines.map(l => { const got = counted[l.line_id]?.qty || 0; return {...l,got,left:Math.round((l.qty - got) * 1000) / 1000}; });
}
const checkable = (s, items) => { return s.lines.filter(l => { const i = items.find(x => x.line_id === l.line_id); return !(l.service || l.shipping || i?.service || i?.shipping); }).map(l => { const i = items.find(x => x.line_id === l.line_id); return {...l,ean13:l.ean13 || i?.ean13 || '',product_id:l.product_id || i?.product_id || ''}; }); };
function drawCheck(app) {
  const c = app.shipCheck, rows = checkState(c.lines,c.counted), left = rows.filter(r => r.left).length;
  const box = document.getElementById('check-lines');
  if (box) box.innerHTML = rows.map(r => `<li data-ok="${!r.left}">${icon(r.left ? 'ScanBarcode' : 'CircleCheck',20)}<span><strong>${html(r.name)}</strong><small>${html(r.ean13 || 'Sem código')}</small></span><b>${quantity(r.got)} / ${quantity(r.qty)}</b>${r.left ? button('check-manual','Contei à mão','','text-btn','',r.line_id) : ''}</li>`).join('');
  const save = document.querySelector('[data-testid=check-save-submit]');
  if (save) save.disabled = Boolean(left);
}
async function countOne(app, code) {
  const c = app.shipCheck, value = String(code).replace(/\s/g,'');
  let hits = c.lines.filter(l => l.ean13 && l.ean13 === value || l.sku && l.sku.toLowerCase() === value.toLowerCase());
  // Pode ser outro EAN do mesmo artigo: a embalagem mudou, o artigo é o mesmo.
  if (!hits.length && app.can('catalog:read')) {
    const same = await app.lookup('products').then(all => findByCode(all,value)).catch(() => []);
    hits = c.lines.filter(l => l.product_id && same.some(p => p.id === l.product_id));
  }
  if (!hits.length) return {ok:false,title:'Não pertence a esta entrega',detail:value};
  const line = hits.find(l => (c.counted[l.line_id]?.qty || 0) < l.qty);
  if (!line) return {ok:false,title:`${hits[0].name}: já está completo`,detail:'Há uma unidade a mais.'};
  const row = c.counted[line.line_id] ||= {qty:0,manual:false};
  row.qty = Math.min(line.qty,Math.round((row.qty + 1) * 1000) / 1000);
  drawCheck(app);
  return {ok:true,title:line.name,detail:`${quantity(row.qty)} de ${quantity(line.qty)}${new Set(hits.map(l => l.product_id || l.name)).size > 1 ? '. Há outro artigo com este código: confirme qual é.' : ''}`};
}
export async function openCheck(app, shipment) {
  const {order:source} = await api('/orders/' + encodeURIComponent(shipment.order_id)), lines = checkable(shipment,source.items);
  app.shipCheck = {shipment,lines,counted:{}};
  app.pop('Conferir artigos',`<p class="state-caption"><b>${html(shipment.number)}</b> · ${html(orderClient(source))}</p>
    <form id="check-code" class="sale-reader" data-testid="check-code"><label class="sr-only" for="check-q">Código de barras</label><span>${icon('ScanBarcode',22)}<input id="check-q" name="q" autocomplete="off" maxlength="40" placeholder="Leia o código de barras" autofocus></span>${cameraAvailable() ? button('check-camera','Câmara','Camera','secondary') : ''}</form>
    <p id="check-last" class="check-last" role="status" aria-live="polite"></p><ul id="check-lines" class="check-lines"></ul>` + form('check-save','','Está tudo certo'),'wide-dialog');
  drawCheck(app);
}

const approval = (app, id) => app.orderDetail?.approvals?.find(a => a.id === id);
function mark(app, row, text) { const box = document.getElementById('check-last'); if (box) { box.dataset.tone = row.ok ? 'green' : 'red'; box.textContent = text || `${row.title}. ${row.detail}`; } }

export const clientOrderActions = {
  'ask-change'(app) {
    const o = order(app);
    app.pop('Propor alteração',form('ask-change-save',`<p class="field-help">Mude só o que quer propor. A encomenda fica igual até registar que o cliente aceitou.</p>
      <div class="change-lines">${goods(o).map(i => `<div class="change-line"><strong>${html(i.name)}</strong><label>Quantidade<input name="qty_${html(i.line_id)}" value="${html(String(i.qty).replace('.',','))}" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>PVP (€)<input name="price_${html(i.line_id)}" value="${html(Number(i.unit_price).toFixed(2).replace('.',','))}" inputmode="decimal" maxlength="14" autocomplete="off"></label></div>`).join('')}</div>
      ${field('due_date','Data',o.due_date || '',`type="date" min="${app.clock.date}"`)}${textarea('note','Mensagem para o cliente','',600)}`,'Preparar pergunta'),'wide-dialog');
  },
  async 'ask-substitute'(app) {
    const rows = replaceable(order(app)), products = await app.lookup('products');
    app.pop('Propor artigo substituto',form('ask-substitute-save',select('line_id','Em vez de',rows.map(i => [i.line_id,i.name]),rows[0].line_id) +
      `<label>Artigo proposto<input name="find" list="substitute-products" autocomplete="off" required placeholder="Nome, EAN ou referência" data-change="substitute-pick" data-testid="input-substitute"></label><datalist id="substitute-products">${products.slice(0,500).map(p => `<option value="${html(p.name)}">${html([p.sku,p.ean13].filter(Boolean).join(' · '))}</option>`).join('')}</datalist>` +
      field('price','PVP proposto (€)','','inputmode="decimal" maxlength="14" autocomplete="off" placeholder="O do catálogo"') + textarea('note','Mensagem para o cliente','',600),'Preparar pergunta'),'wide-dialog');
  },
  'ask-proof'(app) {
    const o = order(app);
    app.pop('Prova antes de fazer',form('ask-proof-save',`<p class="field-help">Guarde aqui a imagem que enviou ao cliente. A encomenda não segue para entrega sem a resposta dele.</p>
      <label>Imagem da prova<input type="file" name="file" accept="image/*" required data-testid="input-proof"></label>${select('line_id','Artigo',[['','Toda a encomenda'],...goods(o).map(i => [i.line_id,i.name])],'')}${textarea('note','Mensagem para o cliente','',600)}`,'Guardar prova'));
  },
  async 'approval-open'(app,el) {
    const a = approval(app,el.dataset.id), {phone,email} = contact(app), waiting = a.state === 'waiting', can = live(app);
    const picture = a.has_image ? (await api('/approvals?order_id=' + encodeURIComponent(order(app).id))).items.find(x => x.id === a.id)?.image : '';
    app.approvalEdit = a;
    const who = a.kind === 'authorization' ? textField('who','Quem autorizou',a.who?.includes(' ou ') ? '' : a.who,120) : textField('who','Quem respondeu','',120);
    app.pop(a.label,`${picture ? `<img class="proof-image" src="${html(picture)}" alt="Prova enviada ao cliente">` : ''}<ul class="plain-list">${a.summary.map(x => `<li>${html(x)}</li>`).join('')}</ul>` + (waiting ? `<h3>1. Pergunte ao cliente</h3><p class="message-text preserve-lines">${html(a.ask)}</p>${contactLinks({phone,email,subject:`Encomenda ${a.number}`,text:a.ask},'approval')}` +
      (can ? `<h3>2. Registe a resposta</h3>` + form('approval-save',`<fieldset class="pay-methods is-answer"><legend>O cliente</legend>${[['accepted','Aceitou','Check'],['refused','Recusou','X']].map(([key,title,symbol]) => `<label class="pay-method"><input type="radio" name="state" value="${key}" required>${icon(symbol)}<span>${title}</span></label>`).join('')}</fieldset>
        <div class="form-grid">${select('channel','Como respondeu',CHANNELS,'phone')}${who}</div>${textField('note',a.kind === 'proof' ? 'O que quer mudar' : 'Nota','',600)}${button('approval-withdraw','Retirar esta pergunta','X','text-btn','',a.id)}`,'Guardar resposta') : '') :
      facts([['Resposta',html(STATES[a.state][0])],a.answer?.who && ['Quem',html(a.answer.who)],a.answer?.at && ['Registada',dateTime(a.answer.at)]]) + (a.answer?.note ? `<p>${html(a.answer.note)}</p>` : '')),'wide-dialog');
  },
  'approval-withdraw': async (app,el) => { await api(`/approvals/${encodeURIComponent(el.dataset.id)}/answer`,{method:'POST',body:{state:'withdrawn'}}); await done(app,'Pergunta retirada.'); },
  async 'order-photos'(app) {
    const o = order(app), {items} = await api(url(o,'photos')), can = o.can_edit && !o.cancellation && app.can('order:update'), names = Object.fromEntries(goods(o).map(i => [i.line_id,i.name]));
    app.pop('Fotografias de referência',(items.length ? `<div class="photo-grid">${items.map(p => `<figure><img src="${html(p.image)}" alt="${html(p.caption || names[p.line_id] || 'Fotografia da encomenda')}"><figcaption>${html([p.caption,names[p.line_id]].filter(Boolean).join(' · ') || day(p.at.slice(0,10)))}${can ? button('order-photo-remove','Remover','','text-btn','',p.id) : ''}</figcaption></figure>`).join('')}</div>` : '<p class="muted">Junte uma fotografia do que o cliente quer: o modelo, o local, o desenho.</p>') +
      (can && items.length < 12 ? form('order-photo-save',`<label>Fotografia<input type="file" name="file" accept="image/*" required data-testid="input-order-photo"></label><div class="form-grid">${select('line_id','Artigo',[['','Toda a encomenda'],...goods(o).map(i => [i.line_id,i.name])],'')}${textField('caption','Legenda','',120)}</div>`,'Juntar fotografia') : ''),'wide-dialog');
  },
  'order-photo-remove'(app,el) { app.confirm({title:'Remover fotografia?',text:'A imagem é apagada desta encomenda.',label:'Remover',run:async () => { await api(url(order(app),'photos/' + encodeURIComponent(el.dataset.id)),{method:'DELETE'}); await app.reload(); }}); },
  async 'order-ready-messages'(app) {
    const o = order(app), d = await api(`/customers/${encodeURIComponent(o.customer_id)}/messages?order_id=${encodeURIComponent(o.id)}`), {phone,email} = contact(app);
    app.pop('Mensagens prontas',(d.items.length ? `<div class="ready-messages">${d.items.map(m => `<section><h3>${html(m.name)}</h3><p class="message-text preserve-lines">${html(m.text)}</p>${contactLinks({phone,email,subject:`Encomenda ${o.number}`,text:m.text},'ready-' + m.id)}</section>`).join('')}</div>` : '<p class="muted">Ainda não há modelos. Crie os textos que a sua equipa envia mais vezes.</p>') +
      (app.can('catalog:write') ? `<div class="actions">${button('templates-edit','Editar modelos','SquarePen','secondary')}</div>` : ''),'wide-dialog');
  },
  'order-plan-edit'(app) {
    const o = order(app), owed = o.payment.outstanding_cents, open = (o.plan_parts || []).filter(p => p.left_cents);
    app.pop('Pagar em prestações',form('order-plan-save',`${facts([['Falta pagar',euro(owed),'amber']])}<div class="chip-row">${[2,3,4,6].map(n => button('plan-split',`${n} vezes`,'','chip',n)).join('')}</div>` +
      planRows(open.map(p => ({due:p.due,amount_cents:p.left_cents}))) +
      (o.plan ? button('plan-remove','Voltar a um só pagamento','X','text-btn') : '')),'wide-dialog');
  },
  'plan-split'(app,el) {
    const owed = order(app).payment.outstanding_cents, n = Number(el.dataset.value), f = el.closest('form');
    f.querySelector('[data-repeat]').outerHTML = planRows(splitPlan(owed,n,app.clock.date));
    f.dispatchEvent(new Event('input',{bubbles:true}));
  },
  'plan-remove': async app => { await send(app,'plan',{parts:[]},'PUT'); await done(app,'A encomenda volta ao prazo normal de pagamento.'); },
  'order-voucher'(app) { app.pop('Usar vale',form('order-voucher-save',facts([['Falta pagar',euro(order(app).payment.outstanding_cents),'amber']]) + field('code','Código do vale','','required maxlength="12" minlength="8" autocomplete="off" autocapitalize="characters" placeholder="ABCD-2345"') + '<p class="field-help">Usa o saldo até ao valor em falta. O que sobrar fica no vale.</p>','Usar vale')); },
  'check-camera': app => openScanner({title:'Conferir artigos',onClose:() => drawCheck(app),onCode:async code => { const r = await countOne(app,code); mark(app,r); return r; }}),
  'check-manual'(app,el) { const c = app.shipCheck, line = c.lines.find(l => l.line_id === el.dataset.id); c.counted[line.line_id] = {qty:line.qty,manual:true}; drawCheck(app); mark(app,{ok:true},`${line.name}: contado à mão.`); document.getElementById('check-q')?.focus(); }
};
const planRows = rows => repeat('parts','Prestações',[{key:'due',label:'Data',type:'date'},{key:'amount_cents',label:'Valor (€)',type:'money'}],rows,{add:'Adicionar prestação',limit:36,help:'A soma tem de dar o valor em falta. O que o cliente pagar abate primeiro a prestação mais antiga.'});
// Divide sem perder cêntimos: a diferença fica na primeira. Uma por mês, no mesmo dia.
export function splitPlan(total, n, today) {
  const each = Math.floor(total / n), [y,m,d] = today.split('-').map(Number);
  return Array.from({length:n},(_,i) => {
    const last = new Date(Date.UTC(y,m - 1 + i + 1,0)).getUTCDate(), date = new Date(Date.UTC(y,m - 1 + i,Math.min(d,last)));
    return {due:date.toISOString().slice(0,10),amount_cents:each + (i ? 0 : total - each * n)};
  });
}
export const clientOrderChanges = {
  'substitute-pick'(app,el) {
    const products = app.cache.products || [], text = el.value.trim(), found = products.find(p => p.name === text) || productByCode(products,text) || (r => r.length === 1 ? r[0] : null)(searchProducts(products,text,2));
    el.setCustomValidity(found || !text ? '' : 'Escolha um artigo da lista.');
    if (found) { el.value = found.name; el.dataset.product = found.id; el.form.elements.price.placeholder = Number(found.price).toFixed(2).replace('.',','); } else delete el.dataset.product;
  }
};
export const clientOrderForms = {
  async 'ask-change-save'(app,el,data) {
    const o = order(app), lines = goods(o).map(i => ({line_id:i.line_id,qty:decimal(data['qty_' + i.line_id],i.name),unit_price:(cents(data['price_' + i.line_id],i.name) ?? 0) / 100})).filter(l => { const i = goods(o).find(x => x.line_id === l.line_id); return l.qty !== i.qty || Math.round(l.unit_price * 100) !== Math.round(i.unit_price * 100); });
    const made = await send(app,'approvals',{kind:'change',lines,due_date:data.due_date || null,note:data.note});
    await app.reload(); clientOrderActions['approval-open'](app,{dataset:{id:made.id}});
  },
  async 'ask-substitute-save'(app,el,data) {
    const id = el.elements.find.dataset.product, price = cents(data.price,'PVP');
    if (!id) throw new Error('Escolha um artigo da lista.');
    const made = await send(app,'approvals',{kind:'substitute',line_id:data.line_id,product_id:id,unit_price:price === null ? null : price / 100,note:data.note});
    await app.reload(); clientOrderActions['approval-open'](app,{dataset:{id:made.id}});
  },
  async 'ask-proof-save'(app,el,data) {
    const made = await send(app,'approvals',{kind:'proof',image:await shrinkPhoto(data.file,PHOTO_LIMIT),line_id:data.line_id || null,note:data.note});
    await app.reload(); clientOrderActions['approval-open'](app,{dataset:{id:made.id}});
  },
  async 'approval-save'(app,el,data) {
    if (!data.state) throw new Error('Indique se o cliente aceitou ou recusou.');
    await api(`/approvals/${encodeURIComponent(app.approvalEdit.id)}/answer`,{method:'POST',body:{state:data.state,channel:data.channel,who:data.who,note:data.note}});
    await done(app,data.state === 'accepted' ? ['change','substitute'].includes(app.approvalEdit.kind) ? 'Aceite. A encomenda já foi alterada.' : 'Resposta registada.' : 'Recusa registada. A encomenda ficou como estava.');
  },
  async 'order-photo-save'(app,el,data) { await api(url(order(app),'photos'),{method:'POST',body:{image:await shrinkPhoto(data.file,PHOTO_LIMIT),line_id:data.line_id || null,caption:data.caption}}); await app.reload(); await clientOrderActions['order-photos'](app); app.toast('Fotografia guardada.'); },
  async 'order-plan-save'(app,el,data) {
    const parts = readRepeat(el,'parts',data).filter(p => p.due || p.amount_cents);
    if (!parts.length || parts.some(p => !p.due || !p.amount_cents)) throw new Error('Cada prestação precisa de data e valor.');
    await send(app,'plan',{parts},'PUT'); await done(app,'Prestações combinadas.');
  },
  async 'order-voucher-save'(app,el,data) { const r = await send(app,'voucher',{code:data.code}); await done(app,`Vale usado: ${euro(r.amount_cents)}.`); },
  async 'check-code'(app,el,data) { el.elements.q.value = ''; el.elements.q.focus(); if (data.q.trim()) mark(app,await countOne(app,data.q)); },
  async 'check-save'(app) {
    const {shipment,counted} = app.shipCheck;
    await api(`/shipments/${encodeURIComponent(shipment.id)}/check`,{method:'POST',body:{scans:Object.entries(counted).map(([line_id,r]) => ({line_id,qty:r.qty,manual:r.manual})),expected_updated_at:shipment.updated_at}});
    app.dismiss(); if (app.counter?.q) app.counter.items = (await api('/counter?q=' + encodeURIComponent(app.counter.q))).items;
    await app.reload(); app.toast('Artigos conferidos. Pode seguir.');
  }
};
