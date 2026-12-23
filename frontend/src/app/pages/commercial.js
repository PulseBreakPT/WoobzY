import {lineSubtotal,lineRoundingNote} from './order-wizard-model.js';
import {contactDisplayRows,contactFactValue} from './order-customer-contact.js';
import {api,download,query} from '../api.js';
import {badge,button,field,html,icon,pageHeading,select,createButton,searchBox,moreActions} from '../ui.js';
import {dateTime,localDate,money,quantity} from '../model.js';
import {checkbox,form,pager,recordList,textarea,textField} from './shared.js';
import {openOrderEditor} from './order-editor.js';

const states={draft:'Em preparação',converting:'Conversão pendente',converted:'Convertido',cancelled:'Cancelado'};
const tones={draft:'blue',converting:'amber',converted:'green',cancelled:'neutral'};
const methods={cash:'Numerário',card:'Cartão',transfer:'Transferência',mbway:'MB Way',multibanco:'Multibanco',other:'Outro',credit:'Crédito do cliente'};
export function quoteList(app) {
  const d=app.quoteList, f=app.quoteFilters || {};
  const active=f.state || '', filters=Boolean(active || f.q);
  return pageHeading('Orçamentos','Propostas em preparação, à espera de decisão e já convertidas.',app.can('order:create')?createButton('quote-new','orçamento'):'',{variant:'directory-heading',rail:`<div class="flow-tabs quote-states" role="group" aria-label="Filtrar orçamentos por estado">
      ${[['','Todos'],...Object.entries(states),['expiring','A expirar'],['expired','Validade expirada'],['no_validity','Sem validade']].map(([key,title])=>
        `<button type="button" data-act="quote-state" data-value="${key}" aria-pressed="${active===key}" data-testid="quote-state-${key||'all'}">${title}</button>`).join('')}
      </div>`}) +
    `<section class="queue-tools" aria-label="Consulta de orçamentos">
      ${active==='expiring'?'<p class="field-help">Propostas em preparação que expiram entre hoje e daqui a 7 dias, inclusive.</p>':active==='no_validity'?'<p class="field-help">Propostas em preparação que ainda não têm data de validade.</p>':''}
      <form id="quote-search" class="catalog-lookup">${searchBox('Pesquisar orçamento',f.q,'N.º, cliente, telefone ou email','form-submit')}<span role="status">${d.total} ${d.total===1?'orçamento':'orçamentos'}</span></form>
      ${filters?button('quote-reset','Limpar filtros','','text-btn'):''}
    </section>` +
    (d.items.length?`<div class="list-head quote-grid" aria-hidden="true"><span>Número</span><span>Orçamento e cliente</span><span>${active==='expiring'?'Válido até':'Prazo'}</span><span>Estado</span><span class="is-number">Total</span></div>`:'')+
    recordList(d.items,q=>`<button class="record-row quote-row quote-grid" data-act="go" data-value="encomendas/orcamentos/${html(q.id)}">
      <span class="quote-key">${icon('FileText',16)}${html(q.number)}</span>
      <span class="record-main"><strong>${html(q.title)}</strong><small>${html(q.customer_name || 'Sem cliente')}</small></span>
      <span class="quote-date">${icon('CalendarDays',15)}${active==='expiring'&&q.valid_until?'Válido até '+html(localDate(q.valid_until)):q.due_date?'Prazo '+html(localDate(q.due_date)):'Sem prazo'}</span>
      ${badge(q.validity_expired?'Validade expirada':states[q.state],q.validity_expired?'red':tones[q.state])}<strong>${money(q.total)}</strong>${icon('ChevronRight',16)}
    </button>`,'orçamentos',{symbol:'FileText',searched:filters})+
    pager('quote-page',f.offset||0,d.total);
}
export function quoteDetail(app) {
  const q=app.quoteDetail, editable=q.can_edit && q.state==='draft';
  const tools = button('client-area',q.state === 'draft' ? 'Aceitação pelo cliente' : 'O que o cliente vê','Eye','secondary','quote',q.id) + button('quote-pdf','Descarregar PDF','Download','secondary',q.id) +
    (editable && !q.valid_until ? button('quote-validity-edit','Definir validade','CalendarDays','secondary') : '') +
    (editable ? button('quote-edit','Editar','SquarePen')+button('quote-cancel','Cancelar orçamento','X','text-btn') : '');
  const action = editable && q.validity_expired ? button('quote-validity-edit','Rever validade','CalendarDays','primary') :
    (editable || (q.can_edit && q.state==='converting')) ? button('quote-convert','Converter em encomenda','Check','primary') :
    q.order_id ? button('go','Ver encomenda','ArrowUpRight','primary','encomendas/'+q.order_id) : '';
  const items=q.items||[], facts=[
    ['Prazo previsto',localDate(q.due_date)||'Sem prazo','neutral','CalendarDays'],
    ['Válido até',localDate(q.valid_until)||'Por definir',q.validity_expired?'red':q.valid_until?'neutral':'amber','History'],
    ['Total',money(q.total),'neutral','FileText']];
  const details=[...contactDisplayRows(q.customer_contact,q.customer_name).map(([label,value])=>[label,contactFactValue(label,value)]),
    ['Estabelecimento',html(q.location_name||'Sem estabelecimento')], ...(q.notes?[['Notas',html(q.notes)]]:[])];
  return `<div class="record-actions cover-bar">${button('go','Orçamentos','ArrowLeft','text-btn','encomendas/orcamentos')}${action}${moreActions(tools,'Ações do orçamento')}</div>` +
    `<section class="dossier-cover quote-cover" data-scene="orcamentos"><div class="dossier-masthead">
      <header class="order-identity">
        <h1 data-testid="page-title">${html(q.title || q.number)}</h1>
        <p class="dossier-client">${icon('Contact',17)}<span><small>Cliente</small> <strong>${html(q.customer_name||'Sem cliente')}</strong></span></p>
        <div class="dossier-id-line"><p>${html(q.number)}</p>${badge(states[q.state],tones[q.state])}${q.validity_expired?badge('Validade expirada','red'):''}</div>
      </header>
      <div class="dossier-keys"><dl class="dossier-facts">${facts.map(([label,value,tone,symbol])=>`<div data-ink="${tone}"><dt>${icon(symbol,16)}${label}</dt><dd>${html(value)}</dd></div>`).join('')}</dl></div>
    </div></section>
    <div class="quote-body"><section class="page-section"><div class="section-heading"><h2>Artigos</h2><span class="field-help">${items.length} ${items.length===1?'linha':'linhas'}</span></div>${lineRoundingNote(items)}${recordList(items,i=>`<div class="record-row quote-line"><span class="record-main">${html(i.name)}</span><span>${quantity(i.qty)} × ${money(i.unit_price)}${i.discount_pct>0?` · −${quantity(i.discount_pct)}%`:''}</span><strong>${lineSubtotal(i)}</strong></div>`,'artigos')}
      ${items.length?`<p class="quote-total"><span>Total</span><strong>${money(q.total)}</strong></p>`:''}</section>
    <section class="page-section"><h2>Dados do orçamento</h2><dl class="fact-list">${details.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></section></div>`;
}
export function paymentOptions(order,rawKind,movements=[]) {
  const values = order.payment;
  if (!values || order.cancellation || !['payment','refund'].includes(rawKind)) return null;
  const limit=rawKind==='payment'?values.outstanding_cents:values.paid_cents;
  if (!Number.isSafeInteger(limit) || limit<=0) return null;
  return {limit, deposit:rawKind==='payment' && !order.is_closed && values.paid_cents===0 && !movements.length && limit>1};
}

export function paymentProjection(edit,raw) {
  const {kind,limit,total,paid}=edit;
  const amount=Math.round(Number(raw)*100);
  if (!raw || !['payment','refund'].includes(kind) || ![limit,total,paid,amount].every(Number.isSafeInteger) ||
      total<0 || paid<0 || amount<=0 || amount>limit) return null;
  const net=paid+(kind==='payment'?amount:-amount);
  if (net<0 || net>total) return null;
  return {net,outstanding:total-net};
}

export function previewPayment(app,el) {
  const edit=app.paymentEdit, form=el.form;
  if (!edit || edit.id!==app.ui.params[0] || form?.id!=='payment-save' || !app.can('payment:manage')) return;
  const preview=form.querySelector('[data-payment-preview]');
  if (!preview) return;
  const amount=form.elements.namedItem('amount');
  const next=amount?.validity.valid?paymentProjection(edit,amount.value):null;
  const fullDeposit=next && form.elements.namedItem('purpose')?.value==='deposit' && next.outstanding===0;
  const caption=fullDeposit?'O sinal deve ser inferior ao saldo por receber.':next?
    `Após o registo: ${money(next.net/100)} recebidos líquidos · ${money(next.outstanding/100)} por receber.`:
    'Indique um valor válido para ver como fica o saldo.';
  if (preview.textContent!==caption) preview.textContent=caption;
}

export function paymentSection(app, {showSummary=true,compactLedger=false,after=''}={}) {
  const {order,payment_movements:movements=[]}=app.orderDetail, p=order.payment;
  if (!p) return '';
  const writable=app.can('payment:manage') && order.can_edit && !order.cancellation;
  const showMovements = app.can('payment:manage') && movements.length;
  const singlePayment = compactLedger && showMovements && movements.length===1 && movements[0].kind==='payment' && movements[0].amount_cents===p.paid_cents;
  const ledger = showMovements ? movements.reduce((totals, movement) => {
    const {kind,amount_cents:amount}=movement;
    if (!['payment','refund'].includes(kind) || !Number.isSafeInteger(amount) || amount<=0) totals.valid=false;
    else totals[kind]+=amount;
    return totals;
  },{payment:0,refund:0,valid:true}) : null;
  const showBreakdown = Boolean(ledger?.valid && ledger.refund > 0 &&
    Number.isSafeInteger(ledger.payment) && Number.isSafeInteger(ledger.refund) &&
    ledger.payment - ledger.refund === p.paid_cents);
  const progress = p.total_cents > 0 && p.paid_cents >= 0 && p.paid_cents <= p.total_cents
    ? `<progress aria-label="${ledger?.refund ? 'Valor recebido líquido' : 'Valor recebido'}" aria-valuetext="${money(p.paid_cents/100)} de ${money(p.total_cents/100)}" value="${Number(p.paid_cents)}" max="${Number(p.total_cents)}"></progress>` : '';
  return `<section class="page-section" tabindex="-1" id="payments">
    <div class="section-heading"><h2>Pagamentos registados</h2><div class="heading-actions">
      ${writable && p.outstanding_cents>0 ? button('payment-new','Registar pagamento','Plus','secondary','payment'):''}
      ${writable && p.paid_cents>0 ? button('payment-new','Registar reembolso','RotateCcw','secondary','refund'):''}
      ${showMovements && app.can('order:export') ? button('payment-export','Exportar movimentos CSV','Download','secondary',order.id):''}
    </div></div>
    ${!singlePayment || showSummary ? `<div class="payment-balance"><dl class="detail-grid">
      ${showSummary ? `<div><dt>Total</dt><dd>${money(p.total_cents/100)}</dd></div>` : ''}
      ${showBreakdown ? `<div><dt>Total de pagamentos</dt><dd>${money(ledger.payment/100)}</dd></div><div><dt>Total de reembolsos</dt><dd>${money(ledger.refund/100)}</dd></div>` : ''}
      ${singlePayment ? '' : `<div data-ink="${p.paid_cents>0 ? 'green' : 'neutral'}"><dt>${ledger?.refund ? 'Recebido líquido' : 'Recebido'}</dt><dd>${money(p.paid_cents/100)}</dd></div>`}
      ${showSummary ? `<div data-ink="${p.outstanding_cents>0 ? 'amber' : p.outstanding_cents===0 ? 'green' : 'blue'}"><dt>${p.outstanding_cents<0?'Crédito':'Por receber'}</dt><dd>${money(Math.abs(p.outstanding_cents)/100)}</dd></div>` : ''}
    </dl>${progress}</div>` : ''}${after}
    <p class="field-help">Registo interno de movimentos já efetuados. Não cobra nem devolve dinheiro automaticamente.</p>
    ${showMovements ? recordList(movements.slice().reverse(),m=>`<div class="record-row"><span><strong>${m.kind==='payment'?(m.purpose==='deposit'?'Sinal':'Pagamento'):'Reembolso'} · ${html(methods[m.method])}</strong><small>${html(m.reference||'Sem referência')} · ${html(m.by)} · ${dateTime(m.at)}</small></span><strong>${m.kind==='refund'?'-':''}${money(m.amount_cents/100)}</strong></div>`,'movimentos'):''}
  </section>`;
}
export const commercialActions={
  'quote-new':app=>openOrderEditor(app,{},true),
  'quote-edit':app=>openOrderEditor(app,app.quoteDetail,true),
  'quote-validity-edit'(app) {const quote=app.quoteDetail;if (quote?.can_edit && quote.state==='draft') return openOrderEditor(app,quote,true,2);},
  'quote-pdf':(app,el)=>download('/quotes/'+el.dataset.value+'/pdf','orcamento.pdf'),
  'order-pdf':(app,el)=>download('/orders/'+el.dataset.value+'/pdf','encomenda.pdf'),
  'quote-state'(app,el) {
    const next=el.dataset.value;
    if (app.ui.params[0]!=='orcamentos'||app.ui.params[1]||!(next===''||next==='expired'||next==='expiring'||next==='no_validity'||Object.hasOwn(states,next))) return;
    app.quoteFilters={...app.quoteFilters,state:next,offset:0};
    return app.reload();
  },
  'quote-reset'(app) {
    if (app.ui.params[0]!=='orcamentos'||app.ui.params[1]) return;
    app.quoteFilters={}; return app.reload();
  },
  'quote-page':(app,el)=>{app.quoteFilters={...app.quoteFilters,offset:Number(el.dataset.value)};return app.reload();},
  'quote-cancel'(app){const q=app.quoteDetail;app.confirm({title:'Cancelar orçamento',text:'O orçamento ficará cancelado e disponível no histórico.',label:'Cancelar orçamento',run:async()=>{await api('/quotes/'+q.id+'/cancel',{method:'POST',body:{expected_updated_at:q.updated_at}});await app.reload();}});},
  'quote-convert'(app){const q=app.quoteDetail;if (!q?.can_edit || q.validity_expired || !app.can('order:create')) return;app.confirm({title:'Confirmar orçamento',text:'Confirme que o cliente aceitou a proposta. Será criada uma encomenda com os dados do orçamento.',label:'Converter',run:async()=>{const order=await api('/quotes/'+q.id+'/convert',{method:'POST',body:{expected_updated_at:q.updated_at}});await app.go('encomendas/'+order.id);}});},
  'order-block'(app){const o=app.orderDetail.order;app.blockEdit={id:o.id,version:o.updated_at,blocked:!o.blocked};app.pop(o.blocked?'Resolver bloqueio':'Bloquear encomenda',form('block-save',o.blocked?'<p>Confirma que o impedimento foi resolvido?</p>':textField('reason','Motivo do bloqueio','',300,true),'Confirmar'));},
  'payment-export'(app,el) {
    const order=app.orderDetail?.order, id=el.dataset.value;
    if (!order || order.id!==id || app.ui.params[0]!==id || !app.can('payment:manage') || !app.can('order:export') ||
        !app.orderDetail.payment_movements?.length) return;
    return download('/orders/'+encodeURIComponent(id)+'/payments.csv','movimentos.csv');
  },
  'payment-new'(app,el) {
    const o=app.orderDetail?.order,kind=el.dataset.value;
    if (!o?.can_edit || !app.can('payment:manage') || app.ui.params[0]!==o.id) return;
    const options=paymentOptions(o,kind,app.orderDetail.payment_movements || []);
    if (!options) return;
    const {limit,deposit}=options;
    app.paymentEdit={id:o.id,version:o.updated_at,kind,limit,deposit,total:o.payment.total_cents,paid:o.payment.paid_cents,request_id:crypto.randomUUID()};
    const choices=deposit ? select('purpose','Tipo de registo',[['standard','Pagamento'],['deposit','Sinal (adiantamento)']],'standard','data-change="payment-preview"') : '';
    const settle=kind==='payment' ? button('payment-fill-balance','Preencher saldo total','Check','text-btn') : '';
    app.pop(kind==='payment'?'Registar pagamento':'Registar reembolso',form('payment-save',
      choices+field('amount','Valor (€)','','type="number" step="0.01" min="0.01" max="'+limit/100+'" required data-input="payment-preview"')+
      '<p class="state-caption" role="status" data-payment-preview data-testid="payment-preview">Indique um valor válido para ver como fica o saldo.</p>'+
      settle+select('method','Método',Object.entries(methods).filter(([key])=>key!=='credit'||o.customer_id),'transfer')+textField('reference','Referência / comprovativo','',120)+
      '<p class="field-help">Confirme apenas movimentos que já ocorreram fora do Cais.</p>','Confirmar registo'));
  },
  'payment-fill-balance'(app,el) {
    const p=app.paymentEdit,form=el.closest('#payment-save');
    if (!form || p?.kind!=='payment' || p.id!==app.ui.params[0] || !app.can('payment:manage')) return;
    if (form.elements.purpose) {
      form.elements.purpose.value='standard';
      form.elements.purpose.dispatchEvent(new Event('change',{bubbles:true}));
    }
    form.elements.amount.value=(p.limit/100).toFixed(2);
    form.elements.amount.dispatchEvent(new Event('input',{bubbles:true}));
    form.elements.amount.focus();
  }
};
export const commercialForms={
  'quote-search':(app,el,data)=>{app.quoteFilters={...app.quoteFilters,q:data.q,offset:0};return app.reload();},
  async 'block-save'(app,el,data){const b=app.blockEdit;await api('/orders/'+b.id+'/block',{method:'POST',body:{blocked:b.blocked,reason:data.reason||'',expected_updated_at:b.version}});app.dismiss();await app.reload();app.toast('Bloqueio atualizado.');},
  async 'payment-save'(app,el,data) {
    const b=app.paymentEdit;
    if (!b || b.id!==app.ui.params[0] || !app.can('payment:manage')) return;
    const amount=Math.round(Number(data.amount)*100), purpose=data.purpose || 'standard';
    if (!Number.isSafeInteger(amount) || amount<=0 || amount>b.limit) throw new Error('Indique um valor dentro do saldo disponível.');
    if (purpose==='deposit' && (!b.deposit || amount>=b.limit)) throw new Error('O sinal tem de ser o primeiro pagamento parcial, inferior ao saldo por receber.');
    await api('/orders/'+encodeURIComponent(b.id)+'/payments',{method:'POST',body:{kind:b.kind,purpose,method:data.method,amount_cents:amount,
      reference:data.reference||'',request_id:b.request_id,expected_updated_at:b.version}});
    app.dismiss(); await app.reload(); app.toast('Movimento registado.');
  }
};
