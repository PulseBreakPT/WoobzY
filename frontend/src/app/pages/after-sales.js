// Pós-venda: reclamações e garantias, avaliações, clientes a arrefecer e pontos.
import {api, query} from '../api.js';
import {badge, button, empty, field, html, icon, pageHeading, select} from '../ui.js';
import {dateTime, quantity} from '../model.js';
import {contactLinks} from '../contact.js';
import {form, recordList, textarea, textField} from './shared.js';
import {day, decimal, euro, cents, facts, moneyField, note, numberField, tabs} from './kit.js';

const VIEWS = {'':'cases',avaliacoes:'reviews',arrefecer:'cooling',pontos:'points'};
const NOTES = {cases:'Cada caso tem causa, prazo e resolução. Nada fica esquecido.',reviews:'O que os clientes acharam da entrega. As notas baixas pedem um contacto.',
  cooling:'Quem comprava com regularidade e parou, pelo valor que costuma trazer.',points:'Cada compra concluída soma pontos, que se trocam por crédito.'};
const CAUSES = ['defeito','transporte','engano no artigo','falta de artigo','atraso','outra'];
const RESULTS = [['repair','Reparado'],['replace','Substituído'],['refund','Dinheiro devolvido'],['credit','Crédito dado'],['explained','Esclarecido'],['rejected','Sem razão']];
const current = app => VIEWS[app.ui.params[0] || ''] || 'cases';
export const stars = score => `<span class="stars-shown" aria-label="${score} de 5">${[1,2,3,4,5].map(n => `<i class="${n <= score ? 'on' : ''}">${icon('Star',16)}</i>`).join('')}</span>`;
export const caseRow = (c, {link = true} = {}) => `<div class="record-row case-row" data-testid="case-${html(c.number)}"><button type="button" class="record-main" data-act="case-open" data-value="${html(c.id)}"><small>${html(c.number)} · ${c.kind === 'warranty' ? 'Garantia' : 'Reclamação'} · ${html(c.cause)}</small><strong>${html(c.item || c.description.slice(0,80))}</strong>${link ? `<small>${html([c.customer_name,c.order_number,c.assignee_name].filter(Boolean).join(' · '))}</small>` : ''}</button>
  ${c.state === 'closed' ? badge(c.result_name,'green') : c.late ? badge(`Atrasada · ${day(c.due)}`,'red') : badge(`${c.state === 'waiting' ? 'À espera do cliente · ' : ''}até ${day(c.due)}`,c.state === 'waiting' ? 'blue' : 'amber')}</div>`;

const tile = rows => facts(rows);
function casesView(app, d) {
  const shown = app.caseState || 'open';
  return tile([['Abertos',String(d.open)],['Fora do prazo',String(d.late),d.late ? 'red' : ''],['Tempo médio de resolução',d.average_days === null ? '—' : `${quantity(d.average_days)} dias`],['Custo das resoluções',euro(d.cost_cents)]]) +
    `<div class="spread"><div class="segments" role="group" aria-label="Mostrar">${[['open','Por resolver'],['closed','Resolvidos']].map(([key,title]) => button('case-state',title,'','segment' + (key === shown ? ' active' : ''),key,'',`aria-pressed="${key === shown}"`)).join('')}</div>${d.causes.length ? `<p class="muted">Causas: ${d.causes.slice(0,3).map(([name,n]) => `${html(name)} ${n}`).join(' · ')}</p>` : ''}</div>` +
    recordList(d.items,c => caseRow(c),'casos',{symbol:'LifeBuoy',text:shown === 'open' ? 'Nenhuma reclamação por resolver.' : 'Os casos resolvidos ficam aqui.'});
}
function reviewsView(app, d) {
  const max = Math.max(1,...Object.values(d.spread));
  return `<div class="review-board"><section class="page-section review-score"><strong>${d.average === null ? '—' : quantity(Math.round(d.average * 10) / 10)}</strong>${d.average === null ? '' : stars(Math.round(d.average))}<small>${d.count} ${d.count === 1 ? 'avaliação' : 'avaliações'}</small></section>
    <section class="page-section"><dl class="bar-rows">${[5,4,3,2,1].map(n => `<div><dt>${n} ${n === 1 ? 'estrela' : 'estrelas'}</dt><dd><i style="--bar:${Math.round(d.spread[n] / max * 100)}%"></i><b>${d.spread[n]}</b></dd></div>`).join('')}</dl></section></div>` +
    recordList(d.items,r => `<div class="record-row" data-testid="review-${html(r.number)}"><button type="button" class="record-main" data-act="go" data-value="encomendas/${html(r.id)}"><span>${stars(r.score)}</span><strong>${html(r.customer_name || 'Sem cliente')}</strong><small>${html(r.number)} · ${dateTime(r.at)}${r.comment ? ' · ' + html(r.comment) : ''}</small></button>${r.handled ? '' : badge('Por tratar','red') + button('review-handled','Já falei','Check','secondary','',r.id)}</div>`,'avaliações',{symbol:'Star',text:'Aparecem depois de o cliente avaliar uma entrega.'}) +
    (d.waiting.length ? `<section class="page-section"><div class="section-heading"><h2>Entregues sem avaliação</h2></div>${recordList(d.waiting,o => `<div class="record-row"><span class="record-main"><strong>${html(o.customer_name || 'Sem cliente')}</strong><small>${html(o.number)} · entregue ${day(o.delivered_at?.slice(0,10))}</small></span>${o.can_edit ? button('review-new','Registar','Star','secondary',o.number,o.id) : ''}</div>`,'entregas')}</section>` : '');
}
function coolingView(app, d) {
  const lost = d.items.filter(c => !c.contacted_on).reduce((sum,c) => sum + c.monthly_cents,0);
  return (d.items.length ? tile([['Clientes a arrefecer',String(d.items.length)],['Valor mensal em risco',euro(lost),lost ? 'amber' : '']]) : '') +
    (d.items.length ? `<div class="card-list is-wide">${d.items.map(c => `<article class="flow-card" data-testid="cooling-${html(c.id)}"><header><div><strong>${html(c.name)}</strong><small>Comprava a cada ${c.rhythm_days} dias · última ${day(c.last_on)}</small></div>${badge(c.contacted_on ? `Contactado ${day(c.contacted_on)}` : `Parado há ${c.quiet_days} dias`,c.contacted_on ? 'blue' : c.level === 'cold' ? 'red' : 'amber')}</header>
      ${facts([['Costuma gastar por mês',euro(c.monthly_cents)],['Encomendas',String(c.orders)],['Costuma levar',html(c.habits.join(', '))]])}
      <footer>${contactLinks({phone:c.phone,email:c.email,subject:`${app.session.tenant.name}`,text:`Olá. Há algum tempo que não nos encomenda ${c.habits[0] ? `«${c.habits[0]}»` : 'nada'}. Precisa de repor? ${app.session.tenant.name}`},'cooling')}${app.can('order:update') ? button('cooling-done',c.contacted_on ? 'Contactar de novo' : 'Já contactei','Check','text-btn','',c.id) : ''}</footer></article>`).join('')}</div>` : empty('CircleCheck','Ninguém a arrefecer','Os clientes habituais continuam ao ritmo de sempre.'));
}
function pointsView(app, d) {
  if (!d.enabled) return empty('Sparkles','Os pontos estão desligados','Ligue-os nas regras para cada compra concluída somar pontos.',app.can('settings:manage') ? button('go','Abrir regras','Settings','primary','definicoes/regras') : '');
  return tile([['Por cada euro pago',`${quantity(d.points_per_euro)} ${d.points_per_euro === 1 ? 'ponto' : 'pontos'}`],['100 pontos valem',euro(d.point_value_cents * 100)],['Troca a partir de',`${d.minimum} pontos`],['Por trocar, no total',euro(d.liability_cents)]]) +
    recordList(d.items,c => `<div class="record-row" data-testid="points-${html(c.id)}"><span class="record-main"><strong>${html(c.name)}</strong><small>${c.last ? 'Último movimento ' + dateTime(c.last) : ''}</small></span><span class="big-number">${quantity(c.points)}<small>${euro(c.value_cents)}</small></span>${app.can('order:update') ? button('points-redeem','Trocar por crédito','Wallet','secondary','',c.id,c.points < d.minimum ? 'disabled title="Ainda não chega ao mínimo"' : '') : ''}</div>`,'clientes com pontos',{symbol:'Sparkles',text:'Somam-se quando uma encomenda fica concluída e paga.'});
}

export async function openCase(app, order, kind = 'complaint') {
  const cover = await api(`/orders/${encodeURIComponent(order.id)}/warranty`);
  app.caseDraft = {order,cover};
  const line = i => `${i.name}${i.until ? ` · garantia até ${day(i.until)}` : ''}`;
  app.pop('Novo caso',form('case-create',`<p class="state-caption"><b>${html(order.number)}</b>${order.customer_name ? ' · ' + html(order.customer_name) : ''}</p>
    <div class="form-grid">${select('kind','Tipo',[['complaint','Reclamação'],['warranty','Garantia']],kind)}${select('cause','Causa',CAUSES.map(c => [c,c[0].toUpperCase() + c.slice(1)]),'defeito')}</div>
    ${select('line_id','Artigo',[['','A encomenda toda'],...cover.items.map(i => [i.line_id,line(i)])],'')}
    <div class="form-grid">${numberField('qty','Quantidade',1)}${field('due','Resolver até','',`type="date" min="${app.clock.date}"`)}${select('assignee_id','Responsável',[['','Quem tem a encomenda'],...(app.members || []).map(m => [m.user_id,m.name])],'')}</div>
    ${textarea('description','O que aconteceu','',1000).replace('<textarea ','<textarea required ')}<label class="check-line"><input type="checkbox" name="outside">Aceitar mesmo fora da garantia</label>`,'Abrir caso'),'wide-dialog');
}
export default {
  async load(app,isCurrent) {
    const which = current(app);
    const data = await api({cases:'/cases' + query({state:app.caseState || 'open'}),reviews:'/reviews',cooling:'/customers-cooling',points:'/loyalty'}[which]);
    if (isCurrent()) app.care = {which,data};
  },
  view(app) {
    const which = current(app), d = app.care?.which === which ? app.care.data : null, path = 'posvenda' + (app.ui.params[0] ? '/' + app.ui.params[0] : '');
    const head = pageHeading('Pós-venda',NOTES[which],which === 'cases' && app.can('order:note') ? button('case-find','Novo caso','Plus','primary') : '',{rail:tabs('Vistas de pós-venda',path,[['posvenda','Reclamações e garantias'],['posvenda/avaliacoes','Avaliações'],['posvenda/arrefecer','A arrefecer'],['posvenda/pontos','Pontos']])});
    return d ? head + {cases:casesView,reviews:reviewsView,cooling:coolingView,points:pointsView}[which](app,d) : head;
  },
  actions: {
    'case-state'(app,el) { app.caseState = el.dataset.value; return app.reload(); },
    'case-find': app => app.pop('Novo caso',form('case-order',textField('q','Número da encomenda ou nome do cliente','',60,true),'Procurar')),
    'case-order-pick'(app,el) { return openCase(app,app.caseFound.find(o => o.id === el.dataset.value)); },
    'case-new': app => openCase(app,app.orderDetail.order),
    async 'case-open'(app,el) {
      const c = app.caseEdit = [...(app.care?.data.items || []),...(app.orderCases || [])].find(x => x.id === el.dataset.value), open = c.state !== 'closed', can = app.can('order:note');
      app.pop(c.number,`<p class="case-text preserve-lines">${html(c.description)}</p>${facts([['Encomenda',`<a href="#encomendas/${html(c.order_id)}">${html(c.order_number)}</a>`],['Cliente',html(c.customer_name || '—')],c.item && ['Artigo',`${quantity(c.qty)} × ${html(c.item)}`],['Causa',html(c.cause[0].toUpperCase() + c.cause.slice(1))],['Prazo',day(c.due),c.late ? 'red' : ''],c.warranty_until && ['Garantia até',day(c.warranty_until)],['Responsável',html(c.assignee_name || '—')],!open && ['Resolução',html(c.result_name),'green'],c.cost_cents > 0 && ['Custo',euro(c.cost_cents)]])}
        ${can ? form('case-update',textarea('note',open ? 'O que foi feito ou combinado' : 'Porque se reabre','',600) + (open ? `<div class="form-grid">${select('result','Resolver como',[['','Ainda por resolver'],...RESULTS],'')}${moneyField('cost','Custo para a empresa (€)',null)}${field('due','Novo prazo','','type="date"')}</div><label class="check-line"><input type="checkbox" name="waiting" ${c.state === 'waiting' ? 'checked' : ''}>À espera do cliente</label>` : ''),open ? 'Guardar' : 'Reabrir caso') : ''}
        <h3>Histórico</h3><ol class="case-history">${[...c.history].reverse().map(h => `<li><strong>${html(h.text)}</strong><small>${html(h.by)} · ${dateTime(h.at)}</small></li>`).join('')}</ol>`,'wide-dialog');
    },
    async 'review-handled'(app,el) { await api(`/orders/${encodeURIComponent(el.dataset.id)}/review/handled`,{method:'POST',body:{}}); await app.reload(); app.toast('Marcada como tratada.'); },
    'review-new'(app,el) {
      app.reviewOrder = el.dataset.id;
      app.pop('Avaliação do cliente',form('review-save',`<p class="state-caption"><b>${html(el.dataset.value)}</b></p><fieldset class="stars"><legend>De 1 a 5</legend>${[1,2,3,4,5].map(n => `<label><input type="radio" name="score" value="${n}" required data-testid="review-${n}"><span aria-hidden="true">${icon('Star',30)}</span><span class="sr-only">${n} de 5</span></label>`).join('')}</fieldset>${textarea('comment','O que o cliente disse','',600)}`));
    },
    async 'cooling-done'(app,el) { await api(`/customers/${encodeURIComponent(el.dataset.id)}/cooling-contact`,{method:'POST',body:{}}); await app.reload(); app.toast('Contacto registado.'); },
    'points-redeem'(app,el) {
      const c = app.care.data.items.find(x => x.id === el.dataset.id), d = app.care.data;
      app.pointsEdit = c;
      app.pop('Trocar pontos por crédito',form('points-save',`<p class="state-caption"><b>${html(c.name)}</b> tem ${quantity(c.points)} pontos</p>${field('points','Pontos a trocar',c.points,`type="number" min="${d.minimum}" max="${c.points}" required data-input="points-value" data-rate="${d.point_value_cents}"`)}<p class="big-line">Fica com <strong id="points-worth">${euro(c.value_cents)}</strong> de crédito, para usar em qualquer encomenda.</p>`,'Trocar'));
    }
  },
  inputs: {'points-value'(app,el) { document.getElementById('points-worth').textContent = euro(Math.floor(Number(el.value) * Number(el.dataset.rate))); }},
  forms: {
    async 'case-order'(app,el,data) {
      const {items} = await api('/orders' + query({q:data.q.trim(),limit:8}));
      if (!items.length) throw new Error('Nenhuma encomenda encontrada.');
      app.caseFound = items;
      if (items.length === 1) return openCase(app,items[0]);
      app.pop('Escolha a encomenda',`<div class="record-list">${items.map(o => `<button type="button" class="record-row" data-act="case-order-pick" data-value="${html(o.id)}" data-testid="case-pick-${html(o.number)}"><span class="record-main"><strong>${html(o.number)} · ${html(o.customer_name || 'Sem cliente')}</strong><small>${html(o.items.map(i => i.name).slice(0,3).join(', '))}</small></span>${icon('ChevronRight',16)}</button>`).join('')}</div>`);
    },
    async 'case-create'(app,el,data) {
      const saved = await api('/cases',{method:'POST',body:{kind:data.kind,order_id:app.caseDraft.order.id,line_id:data.line_id || null,qty:decimal(data.qty) || 1,cause:data.cause,description:data.description,due:data.due || null,assignee_id:data.assignee_id || null,outside_warranty:data.outside === 'on'}});
      app.dismiss(); await app.reload(); app.toast(`${saved.number} aberta.`);
    },
    async 'case-update'(app,el,data) {
      const c = app.caseEdit, closed = c.state === 'closed';
      await api('/cases/' + encodeURIComponent(c.id),{method:'POST',body:{expected_updated_at:c.updated_at,note:data.note,reopen:closed,...(closed ? {} : {result:data.result || null,cost_cents:cents(data.cost,'Custo') || 0,due:data.due || null,waiting:(data.waiting === 'on') === (c.state === 'waiting') ? null : data.waiting === 'on'})}});
      app.dismiss(); await app.reload(); app.toast(data.result ? 'Caso resolvido.' : 'Caso atualizado.');
    },
    async 'review-save'(app,el,data) { await api(`/orders/${encodeURIComponent(app.reviewOrder)}/review`,{method:'POST',body:{score:Number(data.score),comment:data.comment}}); app.dismiss(); await app.reload(); app.toast('Avaliação registada.'); },
    async 'points-save'(app,el,data) {
      const r = await api(`/customers/${encodeURIComponent(app.pointsEdit.id)}/redeem`,{method:'POST',body:{points:Number(data.points),expected_points:app.pointsEdit.points}});
      app.invalidate('customers'); app.dismiss(); await app.reload(); app.toast(`${euro(r.credit_cents)} de crédito para o cliente.`);
    }
  }
};
