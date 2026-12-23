// Seguimento: quem contactar hoje, grupos de clientes, campanhas autorizadas, vales e quanto rende cada cliente.
import {api, query} from '../api.js';
import {badge, button, empty, field, html, icon, moreActions, pageHeading, select} from '../ui.js';
import {dateTime, quantity} from '../model.js';
import {contactLinks} from '../contact.js';
import {numberText} from './order-item-table.js';
import {form, textarea, textField} from './shared.js';
import {cents, day, decimal, euro, facts, moneyField, note, readRepeat, repeat, tabs, uid} from './kit.js';
import {whenLabel} from './requests.js';

const VIEWS = {'':'today',grupos:'groups',campanhas:'campaigns',vales:'vouchers',rentabilidade:'value'};
const NOTES = {today:'Os clientes que pedem um contacto, por ordem do que é mais urgente.',groups:'O Cais arruma os clientes pelo que compram. Os grupos mudam sozinhos.',campaigns:'Mensagens para grupos de clientes. Só entra quem autorizou.',vouchers:'Vales de oferta e recompensas por recomendação, com saldo.',value:'O que cada cliente deixa depois de custos, devoluções e reclamações.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'today';
const KINDS = {follow:['Contacto marcado','Phone'],date:['Data importante','Star'],quote:['Orçamento','FileText'],plan:['Prestação','Wallet'],approval:['Falta resposta','MessageSquare'],request:['Pedido','Inbox']};
const GROUP_TONES = {best:'green',regular:'blue',new:'amber',risk:'red',occasional:'neutral',none:'neutral'};
const EVENTS = [['','Só para enviar à mão'],['confirmed','Aviso: encomenda confirmada'],['delayed','Aviso: atraso'],['scheduled','Aviso: entrega marcada'],['out','Aviso: saiu para entrega'],['failed','Aviso: entrega não realizada'],['delivered','Aviso: entregue']];
const FIELDS = '{nome}, {cliente}, {empresa}, {numero}, {data}, {total}, {divida}, {artigos}';

// Hoje --------------------------------------------------------------------------------------------------------
function todayView(app, d) {
  const mine = `<div class="segments" role="group" aria-label="De quem">${[['','Todos'],['mine','Os meus']].map(([v,t]) => button('agenda-mine',t,'','segment' + (Boolean(app.agendaMine) === Boolean(v) ? ' active' : ''),v,'',`aria-pressed="${Boolean(app.agendaMine) === Boolean(v)}"`)).join('')}</div>`;
  const row = x => { const [kind,symbol] = KINDS[x.kind]; return `<article class="flow-card agenda-card" data-late="${Boolean(x.late)}" data-testid="agenda-${html(x.key)}"><header><div><small>${icon(symbol,15)}${kind}${x.due ? ` · ${html(whenLabel(x.due,app.clock.date))}` : ''}</small><strong>${html(x.customer || x.title)}</strong></div>${x.late ? badge('Atrasado','red') : ''}</header>
    <p class="agenda-what"><b>${x.customer ? html(x.title) : ''}</b>${x.detail ? `<span>${html(x.detail)}</span>` : ''}</p>
    <footer>${button('agenda-talk','Contactar','Send','primary','',x.key)}${x.link ? button('go','Abrir','ArrowUpRight','secondary',x.link,x.key) : ''}</footer></article>`; };
  return mine + (d.items.length ? `<div class="card-list">${d.items.map(row).join('')}</div>` : empty('CircleCheck','Ninguém à espera de um contacto','Orçamentos por responder, prestações, datas importantes e contactos marcados aparecem aqui no dia certo.')) +
    (d.later.length ? `<section class="page-section"><div class="section-heading"><h2>Nos próximos dias</h2><span class="dossier-section-count">${d.later.length}</span></div><div class="record-list">${d.later.map(x => `<div class="record-row"><span class="record-main"><strong>${html(x.customer || x.title)}</strong><small>${html([x.customer ? x.title : '',x.due ? day(x.due) : ''].filter(Boolean).join(' · '))}</small></span>${x.kind === 'follow' && app.can('order:update') ? button('follow-remove','Retirar','X','text-btn','',x.key.replace('follow:','')) : ''}</div>`).join('')}</div></section>` : '');
}
// Grupos ------------------------------------------------------------------------------------------------------
function groupsView(app, d) {
  const chosen = d.groups.find(g => g.id === app.groupPick && g.count) ? app.groupPick : d.groups.find(g => g.count)?.id, list = d.items.filter(r => r.group === chosen), prices = app.session.tenant.price_groups || [];
  return `<div class="group-tiles" role="group" aria-label="Grupos de clientes">${d.groups.map(g => `<button type="button" class="group-tile" data-act="group-pick" data-value="${g.id}" data-testid="group-${g.id}" aria-pressed="${g.id === chosen}" ${g.count ? '' : 'disabled'} data-ink="${GROUP_TONES[g.id]}"><span>${html(g.name)}</span><strong>${g.count}</strong><small>${euro(g.total_cents)}</small></button>`).join('')}</div>
    <section class="page-section"><div class="section-heading"><h2>${html(d.groups.find(g => g.id === chosen)?.name || 'Clientes')}</h2><span class="dossier-section-count">${list.length}</span>${app.can('catalog:write') && list.length ? `<div class="heading-actions">${button('campaign-new','Campanha para este grupo','Send','secondary',chosen)}</div>` : ''}</div>
      <div class="table-frame"><table class="data-table stackable"><thead><tr><th>Cliente</th><th>Encomendas</th><th>Total</th><th>Preços</th><th>Campanhas</th><th><span class="sr-only">Ações</span></th></tr></thead><tbody>${list.map(r => `<tr data-testid="group-row-${html(r.id)}"><th scope="row"><strong>${html(r.name)}</strong><small>${html(r.why)}</small></th><td data-label="Encomendas">${r.orders}</td><td data-label="Total">${euro(r.total_cents)}</td><td data-label="Preços">${html(prices.find(g => g.id === r.price_group)?.name || 'Tabela')}</td><td data-label="Campanhas">${r.quiet ? 'Não quer avisos' : r.marketing ? 'Autorizou' : 'Sem autorização'}</td><td>${button('customer-timeline','Cronologia','History','text-btn','',r.id)}</td></tr>`).join('')}</tbody></table></div></section>`;
}
export function priceGroupsForm(app, groups) {
  app.priceGroups = groups;
  app.pop('Tabelas de preços',`<p class="field-help">Um desconto para todo o catálogo, preços fechados para alguns artigos, ou os dois. O cliente paga sempre o preço mais baixo a que tem direito.</p>
    ${groups.length ? `<div class="record-list">${groups.map((g,i) => `<button type="button" class="record-row" data-act="price-group-edit" data-value="${i}" data-testid="price-group-${i}"><span class="record-main"><strong>${html(g.name)}</strong><small>${html([g.discount_pct ? `−${quantity(g.discount_pct)}% em tudo` : '',g.prices.length ? `${g.prices.length} ${g.prices.length === 1 ? 'preço fechado' : 'preços fechados'}` : ''].filter(Boolean).join(' · ') || 'Sem preços')}</small></span>${icon('ChevronRight',18)}</button>`).join('')}</div>` : ''}
    <div class="actions">${button('price-group-edit','Nova tabela','Plus','primary',String(groups.length))}</div>`,'wide-dialog');
}
// Campanhas ---------------------------------------------------------------------------------------------------
function campaignsView(app, d) {
  return d.items.length ? `<div class="card-list">${d.items.map(c => { const treated = c.sent + c.skipped; return `<article class="flow-card" data-testid="campaign-${html(c.id)}"><header><div><small>${html(c.audience.join(', '))} · ${html(day(c.created_at.slice(0,10)))}</small><strong>${html(c.name)}</strong></div>${badge(treated >= c.total ? 'Concluída' : c.sent ? 'A enviar' : 'Por enviar',treated >= c.total ? 'green' : 'amber')}</header>
    <p class="request-text">${html(c.text)}</p>${facts([['Enviadas',`${c.sent} de ${c.total}`],['Compraram depois',String(c.orders)],c.orders_cents > 0 && ['Valor',euro(c.orders_cents),'green']])}
    <footer>${button('campaign-open',treated >= c.total ? 'Ver clientes' : 'Enviar','Send',treated >= c.total ? 'secondary' : 'primary','',c.id)}</footer></article>`; }).join('')}</div><p class="field-help">«Compraram depois» conta as encomendas feitas até 30 dias depois do envio.</p>` :
    empty('Megaphone','Ainda sem campanhas','Escolha um grupo e um texto. O Cais prepara a mensagem de cada cliente que autorizou recebê-las.',button('campaign-new','Nova campanha','Plus','secondary'));
}
async function campaignForm(app, group = '') {
  const [d,products] = await Promise.all([api('/customer-groups'),app.lookup('products')]), prices = app.session.tenant.price_groups || [];
  app.campaignDraft = {};
  app.pop('Nova campanha',form('campaign-save',`${textField('name','Nome (só a equipa vê)','',80,true)}
    <fieldset class="pay-methods is-channels"><legend>Para quem</legend>${d.groups.filter(g => g.count).map(g => `<label class="pay-method"><input type="checkbox" name="group_${g.id}" ${g.id === group ? 'checked' : ''} data-change="campaign-count"><span>${html(g.name)}</span><small>${g.count}</small></label>`).join('')}</fieldset>
    <div class="form-grid">${prices.length ? select('price_group','Com a tabela de preços',[['','Qualquer'],...prices.map(g => [g.id,g.name])],'','data-change="campaign-count"') : ''}${select('product_id','Que já compraram',[['','Qualquer artigo'],...products.map(p => [p.id,p.name])],'','data-change="campaign-count"')}</div>
    ${textarea('text','Mensagem','Olá {nome}, ',1200).replace('rows="3"','rows="5" required data-change="campaign-count"')}<p class="field-help">Use {nome}, {cliente} e {empresa}. Cada pessoa recebe o seu.</p><div id="campaign-reach" role="status"></div>`,'Criar campanha'),'wide-dialog');
  await reach(app);
}
const campaignBody = (el, preview) => { const data = Object.fromEntries(new FormData(el)); return {name:data.name?.trim() || (preview ? 'Rascunho' : ''),text:data.text?.trim() || ' ',groups:Object.keys(data).filter(k => k.startsWith('group_')).map(k => k.slice(6)),price_group:data.price_group || null,product_id:data.product_id || null,preview}; };
async function reach(app) {
  const el = document.getElementById('campaign-save');
  if (!el) return;
  let content;
  try {
    const r = await api('/campaigns',{method:'POST',body:campaignBody(el,true)});
    content = note(r.chosen ? 'green' : 'amber',r.chosen === 1 ? 'Chega a 1 cliente' : `Chega a ${r.chosen} clientes`,[r.no_consent ? `${r.no_consent} sem autorização para campanhas` : '',r.no_contact ? `${r.no_contact} sem contacto` : ''].filter(Boolean).join(', ') + (r.no_consent || r.no_contact ? ' ficam de fora.' : '')) + (r.sample ? `<p class="message-text preserve-lines">${html(r.sample)}</p>` : '');
  } catch (error) { content = note('amber',error.message); }
  const box = document.getElementById('campaign-reach');
  if (box) box.innerHTML = content;
}
async function openCampaign(app, id) {
  const c = app.campaignOpen = await api('/campaigns/' + encodeURIComponent(id)), next = c.recipients.find(r => r.state === 'pending'), shown = {sent:['Enviada','green'],skipped:['Saltado','neutral'],blocked:['Retirou autorização','red'],pending:['Por enviar','amber']};
  app.pop(c.name,`${next ? `<section class="send-now" data-testid="campaign-next"><small>${c.recipients.filter(r => r.state !== 'pending').length + 1} de ${c.total}</small><h3>${html(next.name)}</h3><p class="message-text preserve-lines">${html(next.text)}</p>${contactLinks({phone:next.phone,email:next.email,subject:c.name,text:next.text},'campaign')}
    <div class="actions">${button('campaign-mark','Saltar','','text-btn','skipped',next.customer_id)}${button('campaign-mark','Enviei, seguinte','ArrowRight','primary','sent',next.customer_id)}</div></section>` : note('green','Todos tratados',`${c.sent} ${c.sent === 1 ? 'mensagem enviada' : 'mensagens enviadas'}.`)}
    <details class="other-details"><summary>Todos os clientes ${icon('ChevronDown',16)}</summary><div class="record-list">${c.recipients.map(r => `<div class="record-row"><span class="record-main"><strong>${html(r.name)}</strong>${r.at ? `<small>${dateTime(r.at)}</small>` : ''}</span>${badge(...shown[r.state])}</div>`).join('')}</div></details>`,'wide-dialog');
}
// Vales -------------------------------------------------------------------------------------------------------
const VOUCHER = {active:['Com saldo','green'],used:['Usado','neutral'],expired:['Fora do prazo','amber'],cancelled:['Anulado','red']};
function vouchersView(app, d) {
  const rule = d.referral, can = app.can('payment:manage');
  return note(rule.referral_cents ? 'green' : 'blue',rule.referral_cents ? `Quem recomenda ganha ${euro(rule.referral_cents)}` : 'Pode premiar quem recomenda',rule.referral_cents ? 'O vale é criado sozinho quando a primeira compra do novo cliente fica paga e entregue.' : 'Defina o valor em Definições → Regras. Depois, indique na ficha do cliente novo quem o recomendou.',app.can('settings:manage') ? button('go',rule.referral_cents ? 'Alterar' : 'Definir','Settings','secondary','definicoes/regras') : '') +
    (d.items.length ? `<div class="card-list">${d.items.map(v => { const [state,tone] = VOUCHER[v.state]; return `<article class="flow-card voucher-card" data-state="${v.state}" data-testid="voucher-${html(v.id)}"><header><div><small>${v.kind === 'referral' ? `Recomendou ${html(v.referred_name)}` : 'Vale de oferta'}</small><strong class="voucher-code">${html(v.code)}</strong></div>${badge(state,tone)}</header>
      <p class="voucher-value"><b>${euro(v.balance_cents)}</b>${v.balance_cents !== v.amount_cents ? `<span>de ${euro(v.amount_cents)}</span>` : ''}</p><p class="request-meta">${v.for_name || v.customer_name ? `<span>${icon('UserRound',15)}${html(v.for_name || v.customer_name)}</span>` : ''}${v.expires_on ? `<span>${icon('CalendarDays',15)}até ${html(day(v.expires_on))}</span>` : ''}</p>
      <footer>${button('voucher-print','Ver vale','Eye','secondary','',v.id)}${can && ['active','expired'].includes(v.state) ? moreActions(button('voucher-cancel','Anular vale','X','text-btn','',v.id),'Opções do vale') : ''}</footer></article>`; }).join('')}</div>` : empty('Gift','Ainda sem vales','Venda um vale ou ofereça-o. Usa-se ao balcão e nas encomendas, de uma vez ou aos poucos.',can ? button('voucher-new','Novo vale','Plus','secondary') : ''));
}
// Rentabilidade -----------------------------------------------------------------------------------------------
const PERIODS = [['90','90 dias'],['365','Um ano'],['0','Sempre']];
function valueView(app, d) {
  const period = app.valueDays || '365', top = Math.max(1,...d.items.map(r => Math.abs(r.margin_cents || 0)));
  return `<div class="segments" role="group" aria-label="Período">${PERIODS.map(([k,t]) => button('value-days',t,'','segment' + (k === period ? ' active' : ''),k,'',`aria-pressed="${k === period}"`)).join('')}</div>` + (d.items.length ? `<section class="page-section">${facts([['Vendas sem IVA',euro(d.sales_cents)],['Margem',euro(d.margin_cents),d.margin_cents < 0 ? 'red' : 'green']])}
    <div class="table-frame"><table class="data-table stackable value-table"><thead><tr><th>Cliente</th><th>Margem</th><th>Vendas</th><th>Encomendas</th><th>Perdas</th><th>Tempo</th></tr></thead><tbody>${d.items.map(r => `<tr data-testid="value-${html(r.id)}"><th scope="row"><strong>${html(r.name)}</strong>${r.margin_cents === null ? '<small>Sem custos registados</small>' : r.covered_pct < 95 ? `<small>Custos conhecidos em ${r.covered_pct}% das vendas</small>` : ''}</th>
      <td data-label="Margem"><span class="value-bar" title="${html(r.name)}: ${r.margin_cents === null ? 'sem custos' : euro(r.margin_cents)}"><i data-negative="${r.margin_cents < 0}" style="--bar:${Math.round(Math.max(0,Math.abs(r.margin_cents || 0)) / top * 100)}%"></i><b>${r.margin_cents === null ? '—' : euro(r.margin_cents)}</b></span>${r.margin_pct === null ? '' : `<small>${quantity(r.margin_pct)}%</small>`}</td>
      <td data-label="Vendas">${euro(r.sales_cents)}</td><td data-label="Encomendas">${r.orders}</td><td data-label="Perdas">${r.returned_cents + r.case_cents ? euro(r.returned_cents + r.case_cents) : '—'}</td><td data-label="Tempo">${r.contacts ? `${r.contacts} ${r.contacts === 1 ? 'contacto' : 'contactos'}${r.minutes ? ` · ${r.minutes} min` : ''}` : '—'}</td></tr>`).join('')}</tbody></table></div>
    <p class="field-help">Vendas menos o custo dos artigos, as devoluções e o custo das reclamações, tudo sem IVA. O tempo vem dos contactos registados em Hoje.</p></section>` : empty('ChartBar','Sem vendas neste período','Escolha um período maior.'));
}

// Página ------------------------------------------------------------------------------------------------------
const LOAD = {today:app => api('/agenda' + query({mine:app.agendaMine ? 'true' : ''})),groups:() => api('/customer-groups'),campaigns:() => api('/campaigns'),vouchers:() => api('/vouchers'),value:app => api('/analysis/customers' + query({days:app.valueDays || '365'}))};
const VIEW = {today:todayView,groups:groupsView,campaigns:campaignsView,vouchers:vouchersView,value:valueView};
function view(app) {
  const which = current(app), d = app.relations?.which === which ? app.relations.data : null, write = app.can('catalog:write'), all = app.session.role !== 'member';
  const path = 'seguimento' + (app.ui.params[0] && VIEWS[app.ui.params[0]] ? '/' + app.ui.params[0] : '');
  const tools = {today:[app.can('order:update') ? button('follow-new','Contacto','Plus','primary','','','aria-label="Marcar contacto"') : '',write ? moreActions(button('templates-edit','Modelos de mensagem','MessageSquare','secondary'),'Mais opções') : ''],groups:[write ? button('price-groups','Preços','Tag','primary','','','aria-label="Tabelas de preços"') : ''],
    campaigns:[write ? button('campaign-new','Nova campanha','Plus','primary') : ''],vouchers:[app.can('payment:manage') ? button('voucher-new','Novo vale','Plus','primary') : ''],value:[]}[which].join('');
  return pageHeading('Seguimento',NOTES[which],tools,{rail:tabs('Vistas de seguimento',path,[['seguimento','Hoje',which === 'today' ? d?.items.length : 0],all && ['seguimento/grupos','Grupos'],write && ['seguimento/campanhas','Campanhas'],['seguimento/vales','Vales'],write && all && ['seguimento/rentabilidade','Rentabilidade']])}) + (d ? VIEW[which](app,d) : '');
}
const findAgenda = (app, key) => app.relations.data.items.find(x => x.key === key);

export default {
  async load(app, isCurrent) { const which = current(app), data = await LOAD[which](app); if (isCurrent()) app.relations = {which,data}; },
  view,
  actions: {
    'agenda-mine'(app,el) { app.agendaMine = Boolean(el.dataset.value); return app.reload(); },
    'agenda-talk'(app,el) {
      const x = app.agendaEdit = findAgenda(app,el.dataset.id), own = ['follow','date','quote','plan'].includes(x.kind);
      app.pop(x.customer || x.title,`<p class="state-caption"><b>${html(x.title)}</b>${x.detail ? ' · ' + html(x.detail) : ''}</p><p class="message-text preserve-lines">${html(x.text)}</p>${contactLinks({phone:x.phone,email:x.email,subject:x.title,text:x.text},'agenda')}` +
        (own && app.can('order:update') ? form('agenda-save',`${textField('note','O que ficou combinado','',600)}<div class="form-grid">${field('minutes','Minutos gastos','','type="number" min="0" max="600" placeholder="Opcional"')}${field('next_on','Voltar a contactar',"",`type="date" min="${app.clock.date}"`)}</div>`,'Contacto feito') : note('blue',x.kind === 'approval' ? 'A resposta regista-se na encomenda' : 'A resposta regista-se no pedido','',x.link ? button('go','Abrir','ArrowUpRight','secondary',x.link) : '')),'wide-dialog');
    },
    async 'follow-new'(app,el) {
      const customers = await app.lookup('customers');
      app.pop('Marcar contacto',form('follow-save',`${select('customer_id','Cliente',[['','Selecionar'],...customers.map(c => [c.id,c.name])],el.dataset.value || '','required')}${textField('text','Assunto','',300,true)}<div class="form-grid">${field('due','Quando',app.clock.date,`type="date" required min="${app.clock.date}"`)}${select('assignee_id','Quem contacta',(app.members || []).map(m => [m.user_id,m.name]),app.session.user.user_id)}</div>`,'Marcar'));
    },
    'follow-remove': async (app,el) => { await api('/follow-ups/' + encodeURIComponent(el.dataset.id),{method:'DELETE'}); await app.reload(); app.toast('Contacto retirado.'); },
    'group-pick'(app,el) { app.groupPick = el.dataset.value; app.render(); },
    'price-groups': app => priceGroupsForm(app,app.session.tenant.price_groups || []),
    async 'price-group-edit'(app,el) {
      const index = Number(el.dataset.value), g = app.priceGroups[index] || {name:'',discount_pct:0,prices:[]}, products = await app.lookup('products');
      app.priceGroupIndex = index;
      app.pop(g.id ? g.name : 'Nova tabela de preços',form('price-group-save',`<div class="form-grid">${textField('name','Nome',g.name,40,true)}<label>Desconto em todo o catálogo (%)<input name="discount_pct" value="${html(numberText(g.discount_pct || ''))}" inputmode="decimal" maxlength="5" placeholder="0" autocomplete="off"></label></div>` +
        repeat('group_prices','Preços fechados',[{key:'product_id',label:'Artigo',type:'select',options:() => [['','Selecionar'],...products.map(p => [p.id,p.name])]},{key:'price',label:'PVP (€)',type:'number'}],g.prices,{add:'Adicionar artigo',limit:200}) + (g.id ? button('price-group-remove','Eliminar tabela','Trash2','text-btn',String(index)) : '')),'wide-dialog');
    },
    'price-group-remove'(app,el) { app.confirm({title:'Eliminar tabela de preços?',text:'Os clientes desta tabela voltam aos preços do catálogo. As encomendas feitas não mudam.',label:'Eliminar',run:() => savePriceGroups(app,app.priceGroups.filter((_,i) => i !== Number(el.dataset.value)),'Tabela eliminada.')}); },
    'campaign-new': (app,el) => campaignForm(app,el.dataset.value),
    'campaign-open': (app,el) => openCampaign(app,el.dataset.id),
    async 'campaign-mark'(app,el) {
      await api(`/campaigns/${encodeURIComponent(app.campaignOpen.id)}/sent`,{method:'POST',body:{customer_id:el.dataset.id,state:el.dataset.value}});
      await openCampaign(app,app.campaignOpen.id); await app.reload();
    },
    async 'voucher-new'(app) {
      const customers = await app.lookup('customers');
      app.voucherRequest = uid();
      app.pop('Novo vale',form('voucher-save',`<div class="form-grid">${moneyField('amount','Valor (€)',null,'required')}${select('method','Como foi pago',[['cash','Numerário'],['card','Cartão'],['mbway','MB Way'],['transfer','Transferência'],['offer','É oferta da casa']],'cash')}</div><div class="form-grid">${select('customer_id','Quem comprou',[['','Sem ficha de cliente'],...customers.map(c => [c.id,c.name])],'')}${textField('for_name','Para quem é','',120)}${field('expires_on','Válido até','',`type="date" min="${app.clock.date}"`)}</div>`,'Criar vale'));
    },
    'voucher-print'(app,el) { showVoucher(app,app.relations.data.items.find(v => v.id === el.dataset.id)); },
    'voucher-cancel'(app,el) { app.confirm({title:'Anular este vale?',text:'O saldo que resta deixa de poder ser usado. Não devolve dinheiro.',label:'Anular',run:async () => { await api(`/vouchers/${encodeURIComponent(el.dataset.id)}/cancel`,{method:'POST'}); await app.reload(); app.toast('Vale anulado.'); }}); },
    'value-days'(app,el) { app.valueDays = el.dataset.value; return app.reload(); },
    'templates-edit'(app) {
      const rows = app.session.tenant.message_templates || [];
      app.pop('Modelos de mensagem',form('templates-save',`<p class="field-help">O Cais preenche os campos sozinho: ${FIELDS}. Um modelo ligado a um aviso substitui o texto habitual desse aviso.</p><div class="template-list" data-next="${rows.length}">${rows.map(templateRow).join('')}</div>${button('template-add','Novo modelo','Plus','secondary')}`),'wide-dialog');
    },
    'template-add'(app,el) { const list = el.form.querySelector('.template-list'), i = Number(list.dataset.next); if (list.children.length >= 40) return app.toast('Pode ter até 40 modelos.'); list.insertAdjacentHTML('beforeend',templateRow({},i)); list.dataset.next = String(i + 1); list.lastElementChild.querySelector('input').focus(); el.form.dispatchEvent(new Event('input',{bubbles:true})); },
    'template-drop'(app,el) { const f = el.form; el.closest('fieldset').remove(); f.dispatchEvent(new Event('input',{bubbles:true})); }
  },
  changes: {'campaign-count': app => reach(app)},
  forms: {
    async 'agenda-save'(app,el,data) {
      const x = app.agendaEdit;
      await api('/agenda/done',{method:'POST',body:{key:x.key,customer_id:x.customer_id || null,order_id:x.order_id || null,quote_id:x.quote_id || null,title:x.title,note:data.note,minutes:data.minutes ? Number(data.minutes) : 0,next_on:data.next_on || null}});
      app.dismiss(); await app.reload(); app.toast(data.next_on ? 'Registado. Volta a aparecer na data marcada.' : 'Contacto registado.');
    },
    async 'follow-save'(app,el,data) { if (!data.customer_id) throw new Error('Escolha o cliente.'); await api('/follow-ups',{method:'POST',body:{customer_id:data.customer_id,text:data.text,due:data.due,assignee_id:data.assignee_id || null}}); app.dismiss(); await app.reload(); app.toast('Contacto marcado.'); },
    async 'price-group-save'(app,el,data) {
      const old = app.priceGroups[app.priceGroupIndex], row = {id:old?.id || null,name:data.name.trim(),discount_pct:decimal(data.discount_pct,'Desconto') || 0,prices:readRepeat(el,'group_prices',data).filter(r => r.product_id && r.price !== null)};
      const next = [...app.priceGroups]; next[app.priceGroupIndex] = row;
      await savePriceGroups(app,next,'Tabela de preços guardada.');
    },
    async 'campaign-save'(app,el) { const made = await api('/campaigns',{method:'POST',body:campaignBody(el,false)}); if (app.ui.page === 'seguimento' && app.ui.params[0] === 'campanhas') await app.reload(); else await app.go('seguimento/campanhas'); await openCampaign(app,made.id); },
    async 'voucher-save'(app,el,data) {
      const made = await api('/vouchers',{method:'POST',body:{amount_cents:cents(data.amount) || 0,customer_id:data.customer_id || null,for_name:data.for_name,method:data.method,expires_on:data.expires_on || null,request_id:app.voucherRequest}});
      await app.reload(); showVoucher(app,app.relations.data.items.find(v => v.id === made.id));
    },
    async 'templates-save'(app,el,data) {
      const items = [...el.querySelectorAll('[data-template]')].map(box => { const i = box.dataset.template; return {id:box.dataset.id || null,name:data[`t_name_${i}`],text:data[`t_text_${i}`],event:data[`t_event_${i}`]}; });
      await api('/message-templates',{method:'PUT',body:{items}}); await app.refreshSession(); app.dismiss(); app.render(); app.toast('Modelos guardados.');
    }
  }
};
const templateRow = (t, i) => `<fieldset data-template="${i}" data-id="${html(t.id || '')}"><legend class="sr-only">Modelo</legend><div class="form-grid">${textField(`t_name_${i}`,'Nome',t.name,60,true)}${select(`t_event_${i}`,'Usar em',EVENTS,t.event || '')}</div>${textarea(`t_text_${i}`,'Texto',t.text,1200).replace('<textarea','<textarea required')}${button('template-drop','Eliminar','Trash2','text-btn')}</fieldset>`;
async function savePriceGroups(app, groups, text) {
  await api('/price-groups',{method:'PUT',body:{groups:groups.map(({id,name,discount_pct,prices}) => ({id,name,discount_pct,prices}))}});
  await app.refreshSession(); app.invalidate('customers'); await app.reload(); priceGroupsForm(app,app.session.tenant.price_groups || []); app.toast(text);
}
function showVoucher(app, v) {
  app.pop('Vale',`<div class="voucher-sheet" data-testid="voucher-sheet"><small>${html(app.session.tenant.name)}</small><b>${euro(v.balance_cents)}</b><strong class="voucher-code">${html(v.code)}</strong>${v.for_name ? `<p>Para ${html(v.for_name)}</p>` : ''}${v.expires_on ? `<p>Válido até ${html(day(v.expires_on))}</p>` : ''}</div>
    ${v.movements?.length ? `<h3>Onde foi usado</h3><div class="record-list">${v.movements.map(m => `<div class="record-row"><span class="record-main"><strong>${html(m.number)}</strong><small>${dateTime(m.at)} · ${html(m.by)}</small></span><b>−${euro(m.amount_cents)}</b></div>`).join('')}</div>` : ''}<p class="field-help">Diga ou escreva este código a quem recebe o vale. Usa-se ao balcão ou na encomenda.</p>`);
}
