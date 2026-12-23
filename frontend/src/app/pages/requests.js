// Pedidos: o que o cliente pediu por telefone, email ou WhatsApp, antes de ser uma encomenda. Quem regista é a equipa.
import {api, query} from '../api.js';
import {badge, button, empty, field, html, icon, moreActions, pageHeading, select} from '../ui.js';
import {dateTime, quantity, shift} from '../model.js';
import {contactLinks} from '../contact.js';
import {dealFor, priceFor} from '../pricing.js';
import {numberText} from './order-item-table.js';
import {openOrderEditor} from './order-editor.js';
import {form, textarea, textField} from './shared.js';
import {day, decimal, note, tabs, uid} from './kit.js';

export const CHANNELS = {phone:['Telefone','Phone'],email:['Email','Mail'],whatsapp:['WhatsApp','MessageSquare'],counter:['Ao balcão','Store'],other:['Outro','Inbox']};
const STATES = {new:['Por responder','amber'],waiting:['À espera do cliente','blue'],done:['Tratado','green'],dropped:['Não avançou','neutral']};
const VIEWS = {'':'open',espera:'wait',tratados:'closed'};
const NOTES = {open:'O que os clientes pediram e ainda não é encomenda, com responsável e prazo para responder.',wait:'Quem quer um artigo esgotado. O stock é guardado pela ordem de chegada.',closed:'Pedidos que passaram a encomenda ou orçamento, e os que não avançaram.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'open';
const path = app => 'pedidos' + (app.ui.params[0] && VIEWS[app.ui.params[0]] ? '/' + app.ui.params[0] : '');
const rows = app => app.requests?.items || [];
const find = (app, el) => rows(app).find(r => r.id === el.dataset.id);

export function whenLabel(date, today) {
  if (date === today) return 'hoje';
  return date === shift(today,1) ? 'amanhã' : date === shift(today,-1) ? 'ontem' : day(date);
}
function requestCard(app, r) {
  const [channel,symbol] = CHANNELS[r.channel] || CHANNELS.other, [state,tone] = STATES[r.state], open = ['new','waiting'].includes(r.state), can = app.can('order:update'), make = app.can('order:create');
  const more = [can ? button('request-edit','Editar pedido','SquarePen','secondary','',r.id) : '',button('request-history','Histórico','History','secondary','',r.id),
    can && make && open ? button('request-make','Fazer orçamento','FileText','secondary','quote',r.id) : '',can && open ? button('request-drop','Não avança','X','text-btn','',r.id) : ''].join('');
  return `<article class="flow-card request-card" data-late="${Boolean(r.late)}" data-testid="request-${html(r.id)}">
    <header><div><small>${icon(symbol,15)}${channel} · ${html(r.number)}</small><strong>${html(r.name)}</strong></div>${badge(r.late ? 'Atrasado' : state,r.late ? 'red' : tone)}</header>
    <p class="request-text preserve-lines">${html(r.text)}</p>
    <p class="request-meta">${open ? `<span class="${r.late ? 'due-late' : ''}">${icon('Clock3',15)}${r.state === 'waiting' ? 'Voltar a ver' : 'Responder'} ${html(whenLabel(r.reply_by,app.clock.date))}</span>` : `<span>${icon('CalendarDays',15)}${dateTime(r.updated_at)}</span>`}<span>${icon('UserRound',15)}${html(r.assignee_name || 'Por atribuir')}</span>${r.drop_reason ? `<span>${html(r.drop_reason)}</span>` : ''}</p>
    <footer>${open ? `${make ? button('request-make','Criar encomenda','Package','primary','order',r.id) : ''}${can ? button('request-answer','Responder','Send','secondary','',r.id) : ''}` :
      r.order_id || r.quote_id ? button('go',r.result,'ArrowUpRight','secondary',r.order_id ? 'encomendas/' + r.order_id : 'encomendas/orcamentos/' + r.quote_id,r.id) : can ? button('request-reopen','Voltar a abrir','RotateCcw','secondary','',r.id) : ''}${open ? moreActions(more,'Opções de ' + r.number) : button('request-history','Histórico','History','text-btn','',r.id)}</footer></article>`;
}
function waitCard(app, r) {
  const ready = r.ready && r.state === 'waiting', can = app.can('order:update');
  return `<article class="flow-card" data-testid="wait-${html(r.id)}"><header><div><small>${r.place}.º da fila · desde ${html(day(r.created_at.slice(0,10)))}</small><strong>${html(r.product_name)}</strong></div>${badge(r.state === 'notified' ? 'Já avisado' : r.ready ? 'Já chegou' : 'À espera',r.state === 'notified' ? 'blue' : r.ready ? 'green' : 'neutral')}</header>
    <p class="wait-who"><b>${html(r.name)}</b> quer ${quantity(r.qty)}${r.in_stock === null || r.in_stock === undefined ? '' : ` · ${quantity(r.in_stock)} em stock`}${r.note ? `<small>${html(r.note)}</small>` : ''}</p>
    <footer>${can && r.state === 'waiting' ? button('wait-tell','Avisar','Send',ready ? 'primary' : 'secondary','',r.id) : ''}${app.can('order:create') ? button('wait-order','Criar encomenda','Package',r.state === 'notified' ? 'primary' : 'secondary','',r.id) : ''}
      ${can ? moreActions((r.state === 'notified' ? button('wait-state','Afinal não foi avisado','RotateCcw','secondary','waiting',r.id) : '') + button('wait-state','Já não quer','X','text-btn','cancelled',r.id),'Opções') : ''}</footer></article>`;
}
function view(app) {
  const which = current(app), d = app.requests || {items:[]}, make = app.can('order:create'), waiting = which === 'wait';
  const create = !make ? '' : waiting ? button('wait-new','Pôr em espera','Plus','primary') : button('request-new','Novo pedido','Plus','primary');
  const filter = which === 'open' && d.open ? `<div class="segments" role="group" aria-label="De quem">${[['','Todos'],['mine','Os meus']].map(([value,title]) => button('request-mine',title,'','segment' + (Boolean(app.requestMine) === Boolean(value) ? ' active' : ''),value,'',`aria-pressed="${Boolean(app.requestMine) === Boolean(value)}"`)).join('')}</div>` : '';
  const none = waiting ? empty('Clock3','Ninguém à espera','Quando um cliente quiser um artigo esgotado, ponha-o aqui. O Cais avisa quando chegar.',make ? button('wait-new','Pôr em espera','Plus','secondary') : '') :
    which === 'closed' ? empty('History','Ainda sem pedidos tratados','Quando um pedido passa a encomenda, fica aqui com a ligação.') : empty('Inbox',app.requestMine ? 'Nada seu por tratar' : 'Tudo respondido','Registe aqui o que os clientes pedem por telefone, email ou WhatsApp.',make ? button('request-new','Novo pedido','Plus','secondary') : '');
  return pageHeading('Pedidos',NOTES[which],create,{rail:tabs('Vistas de pedidos',path(app),[['pedidos','Por tratar',d.open,d.late ? 'red' : ''],['pedidos/espera','Lista de espera',d.ready,'green'],['pedidos/tratados','Tratados']])}) + filter +
    (d.items.length ? `<div class="card-list">${d.items.map(r => waiting ? waitCard(app,r) : requestCard(app,r)).join('')}</div>` : none);
}

// Formulários --------------------------------------------------------------------------------------------------
const whoFields = (customers, r = {}, contact = true) => select('customer_id','Cliente',[['','Ainda não é cliente'],...customers.map(c => [c.id,c.name])],r.customer_id || '','data-change="request-who"') +
  `<div class="form-grid" data-stranger ${r.customer_id ? 'hidden' : ''}>${textField('name','Nome',r.customer_id ? '' : r.name,120)}${contact ? field('phone','Telemóvel',r.customer_id ? '' : r.phone,'type="tel" maxlength="32"') + field('email','Email',r.customer_id ? '' : r.email,'type="email" maxlength="120"') : ''}</div>`;
async function requestForm(app, r = {}) {
  const customers = await app.lookup('customers'), me = app.session.user.user_id;
  app.requestEdit = {row:r,request:uid()};
  app.pop(r.id ? `Pedido ${r.number}` : 'Novo pedido',form('request-save',`
    <fieldset class="pay-methods is-channels"><legend>Como chegou</legend>${Object.entries(CHANNELS).map(([key,[title,symbol]]) => `<label class="pay-method"><input type="radio" name="channel" value="${key}" ${key === (r.channel || 'phone') ? 'checked' : ''}>${icon(symbol)}<span>${title}</span></label>`).join('')}</fieldset>
    ${whoFields(customers,r)}
    ${textarea('text','O que pediu',r.text || '',4000).replace('rows="3"','rows="6" required placeholder="Escreva ou cole a mensagem do cliente. O Cais reconhece os artigos e as quantidades."')}
    <div class="form-grid">${field('reply_by','Responder até',r.reply_by || app.clock.date,'type="date" required')}${select('assignee_id','Quem responde',(app.members || []).map(m => [m.user_id,m.name]),r.assignee_id || me)}</div>`,r.id ? 'Guardar' : 'Guardar pedido'),'wide-dialog');
}
const LATER = 'Escolho depois, na encomenda';
export function readRows(found) { return found.lines.map((line,index) => ({...line,index,chosen:line.options[0] && line.sure ? line.options[0].id : ''})); }
async function makeFrom(app, r, quote) {
  const found = await api('/requests/read',{method:'POST',body:{text:r.text,customer_id:r.customer_id}});
  app.requestMake = {row:r,quote,found};
  if (!found.lines.length) return openFrom(app,{});
  const list = readRows(found), kind = quote ? 'orçamento' : 'encomenda';
  app.pop(`Artigos do pedido ${r.number}`,form('request-lines',`<p class="message-text preserve-lines">${html(r.text)}</p>
    <div class="read-lines">${list.map(l => `<div class="read-line" data-sure="${Boolean(l.chosen)}"><p>${icon(l.chosen ? 'CircleCheck' : 'CircleHelp',18)}<span>${html(l.text)}</span></p>
      ${select(`product_${l.index}`,'Artigo',[...l.options.map(o => [o.id,`${o.name}${o.sku ? ` · ${o.sku}` : ''}`]),['',LATER]],l.chosen)}
      <label>Quantidade<input name="qty_${l.index}" value="${html(numberText(l.qty))}" inputmode="decimal" maxlength="12" autocomplete="off" data-testid="read-qty-${l.index}">${l.guessed_qty ? '<small>Não vinha escrita</small>' : ''}</label></div>`).join('')}</div>
    ${found.unread.length ? note('amber','Não reconheci tudo',`Fica nas observações para tratar à mão: ${found.unread.join('; ')}`) : ''}
    ${found.due_date ? `<p class="field-help">Data pedida: ${html(day(found.due_date))}.</p>` : ''}`,`Continuar para ${quote ? 'o' : 'a'} ${kind}`),'wide-dialog');
}
async function openFrom(app, data) {
  const {row:r,quote,found} = app.requestMake, [products,customers] = await Promise.all([app.lookup('products'),app.lookup('customers')]);
  const customer = customers.find(c => c.id === r.customer_id), deal = dealFor(customer,app.session.tenant.price_groups), left = [...found.unread], items = [];
  for (const line of found.lines) {
    const id = data[`product_${found.lines.indexOf(line)}`], index = found.lines.indexOf(line);
    let product = products.find(p => p.id === id);
    if (id && !product) product = (await api('/products' + query({q:line.options.find(o => o.id === id)?.name,limit:5}))).items.find(p => p.id === id);
    if (!product) { left.push(line.text); continue; }
    const qty = decimal(data[`qty_${index}`],product.name) || 1;
    items.push({product_id:product.id,name:product.name,sku:product.sku || '',ean13:product.ean13 || '',supplier_id:product.supplier_id || '',service:product.type === 'service',qty:String(qty),unit_price:String(priceFor(product,qty,app.clock.date,deal).price),auto:true});
  }
  const [first,...rest] = String(r.name || '').split(' ');
  app.dismiss();
  await openOrderEditor(app,{customer_id:r.customer_id || '',items,due_date:found.due_date || '',notes:left.length ? 'Por confirmar com o cliente: ' + left.join('; ') : '',origin:{kind:'request',id:r.id},discount_pct:customer?.discount_pct || 0,
    ...(quote ? {title:`Pedido ${r.number}`} : {}),...(r.customer_id ? {} : {newCustomer:{name:r.name,phone:r.phone,email:r.email},customer_contact:{first_name:first,last_name:rest.join(' '),phone:r.phone || '',email:r.email || ''}})},quote);
}
const act = async (app, r, action, body, text) => { await api(`/requests/${encodeURIComponent(r.id)}/action`,{method:'POST',body:{action,expected_updated_at:r.updated_at,...body}}); app.dismiss(); await app.reload(); app.toast(text); };

export default {
  async load(app, isCurrent) {
    const which = current(app), get = {open:() => api('/requests' + query({mine:app.requestMine ? 'true' : ''})),closed:() => api('/requests' + query({state:'closed'})),wait:() => api('/waitlist')}[which];
    const [d,other] = await Promise.all([get(),which === 'open' ? api('/waitlist') : api('/requests')]);
    if (isCurrent()) app.requests = {...d,ready:which === 'open' ? other.ready : d.ready,open:which === 'open' ? d.open : other.open,late:which === 'open' ? d.late : other.late};
  },
  view,
  actions: {
    'request-new': app => requestForm(app),
    'request-edit': (app,el) => requestForm(app,find(app,el)),
    'request-mine'(app,el) { app.requestMine = Boolean(el.dataset.value); return app.reload(); },
    'request-make': (app,el) => { const r = find(app,el); app.dismiss(); return makeFrom(app,r,el.dataset.value === 'quote'); },
    'request-history'(app,el) {
      const r = find(app,el);
      app.pop(`Pedido ${r.number}`,`<p class="message-text preserve-lines">${html(r.text)}</p><ol class="case-history">${[...r.history].reverse().map(h => `<li><strong>${html(h.text)}</strong><small>${html(h.by)} · ${dateTime(h.at)}</small></li>`).join('')}</ol>`);
    },
    'request-answer'(app,el) {
      const r = app.requestEdit = find(app,el), text = `Olá ${r.name}, sobre o seu pedido ${r.number}: `;
      app.pop('Responder ao cliente',`<p class="message-text preserve-lines">${html(r.text)}</p>${contactLinks({phone:r.phone,email:r.email,subject:`O seu pedido ${r.number}`,text},'request')}` + form('request-answered',textField('note','O que ficou combinado','',600) +
        field('reply_by','Voltar a ver a',shift(app.clock.date,2),`type="date" min="${app.clock.date}"`) + '<p class="field-help">O pedido fica à espera do cliente e volta à lista na data escolhida.</p>','Marcar como respondido'),'wide-dialog');
    },
    'request-drop'(app,el) { app.requestEdit = find(app,el); app.pop('O pedido não avança',form('request-dropped',textarea('note','Porquê','',600).replace('<textarea','<textarea required placeholder="Preço, prazo, já não precisa…"'),'Fechar pedido')); },
    'request-reopen': (app,el) => act(app,find(app,el),'reopen',{},'O pedido voltou à lista.'),
    async 'wait-new'(app,el) {
      const [products,customers] = await Promise.all([app.lookup('products'),app.lookup('customers')]);
      app.pop('Pôr cliente em espera',form('wait-save',`<div class="form-grid">${select('product_id','Artigo',[['','Selecionar'],...products.filter(p => p.type !== 'service').map(p => [p.id,p.name])],el.dataset.value || '','required')}${field('qty','Quantidade','1','inputmode="decimal" maxlength="12" required')}</div>${whoFields(customers)}${textField('note','Nota','',300)}<p class="field-help">Quando chegar stock suficiente, o cliente aparece como «Já chegou» e fica com as unidades guardadas pela ordem da fila.</p>`,'Pôr em espera'),'wide-dialog');
    },
    'wait-tell'(app,el) {
      const r = app.waitEdit = find(app,el), text = `Olá ${r.name}, o artigo ${r.product_name} que pediu já está disponível. Guardamos ${quantity(r.qty)} para si. Quer que avancemos? ${app.session.tenant.name}`;
      app.pop('Avisar cliente',(r.ready ? '' : note('amber','Ainda não há stock que chegue','Está a avisar antes de o artigo ter chegado para este cliente.')) + `<p class="message-text">${html(text)}</p>${contactLinks({phone:r.phone,email:r.email,subject:`${r.product_name} já disponível`,text},'wait')}<div class="actions">${button('wait-state','Já avisei','Check','primary','notified',r.id)}</div>`);
    },
    async 'wait-state'(app,el) { await api('/waitlist/' + encodeURIComponent(el.dataset.id),{method:'POST',body:{action:el.dataset.value}}); app.dismiss(); await app.reload(); app.toast({notified:'Cliente avisado. As unidades ficam guardadas.',waiting:'Voltou à fila.',cancelled:'Saiu da lista de espera.'}[el.dataset.value]); },
    async 'wait-order'(app,el) {
      const r = find(app,el), [products,customers] = await Promise.all([app.lookup('products'),app.lookup('customers')]), product = products.find(p => p.id === r.product_id) || (await api('/products' + query({q:r.product_name,limit:5}))).items.find(p => p.id === r.product_id);
      if (!product) throw new Error('O artigo já não está à venda.');
      const customer = customers.find(c => c.id === r.customer_id), deal = dealFor(customer,app.session.tenant.price_groups), [first,...rest] = r.name.split(' ');
      await openOrderEditor(app,{customer_id:r.customer_id || '',origin:{kind:'waitlist',id:r.id},discount_pct:customer?.discount_pct || 0,...(r.customer_id ? {} : {newCustomer:{name:r.name,phone:r.phone,email:r.email},customer_contact:{first_name:first,last_name:rest.join(' '),phone:r.phone,email:r.email}}),
        items:[{product_id:product.id,name:product.name,sku:product.sku || '',ean13:product.ean13 || '',supplier_id:product.supplier_id || '',qty:String(r.qty),unit_price:String(priceFor(product,r.qty,app.clock.date,deal).price),auto:true}]});
    }
  },
  changes: {'request-who'(app,el) { const box = el.form.querySelector('[data-stranger]'); box.hidden = Boolean(el.value); if (!el.value) box.querySelector('input').focus(); }},
  forms: {
    async 'request-save'(app,el,data) {
      const {row,request} = app.requestEdit, body = {channel:data.channel,customer_id:data.customer_id || null,name:data.customer_id ? '' : data.name,phone:data.customer_id ? '' : data.phone,email:data.customer_id ? '' : data.email,text:data.text,reply_by:data.reply_by,assignee_id:data.assignee_id || null};
      await api('/requests' + (row.id ? '/' + encodeURIComponent(row.id) : ''),{method:row.id ? 'PUT' : 'POST',body:{...body,...(row.id ? {expected_updated_at:row.updated_at} : {request_id:request})}});
      app.dismiss();
      if (app.ui.page === 'pedidos' && !app.ui.params[0]) await app.reload(); else await app.go('pedidos');
      app.toast(row.id ? 'Pedido atualizado.' : 'Pedido registado.');
    },
    'request-lines': (app,el,data) => openFrom(app,data),
    'request-answered': (app,el,data) => act(app,app.requestEdit,'answered',{note:data.note,reply_by:data.reply_by || null},'Resposta registada.'),
    'request-dropped': (app,el,data) => act(app,app.requestEdit,'drop',{note:data.note},'Pedido fechado.'),
    async 'wait-save'(app,el,data) {
      if (!data.product_id) throw new Error('Escolha o artigo.');
      await api('/waitlist',{method:'POST',body:{product_id:data.product_id,qty:decimal(data.qty) || 0,customer_id:data.customer_id || null,name:data.customer_id ? '' : data.name,phone:data.customer_id ? '' : data.phone,email:data.customer_id ? '' : data.email,note:data.note}});
      app.dismiss();
      if (app.ui.page === 'pedidos' && app.ui.params[0] === 'espera') await app.reload(); else await app.go('pedidos/espera');
      app.toast('Cliente em lista de espera.');
    }
  }
};
