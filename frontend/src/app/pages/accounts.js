// Contas correntes: quem deve, há quanto tempo e o que fazer a seguir. Referências e faturação ao lado.
import {api, download, query} from '../api.js';
import {badge, button, empty, field, glyph, html, icon, pageHeading, select} from '../ui.js';
import {contactLinks} from '../contact.js';
import {form, recordList, textField} from './shared.js';
import {cents, day, euro, facts, moneyField, note, tabs, uid} from './kit.js';

const VIEWS = {'':'accounts',referencias:'requests',faturacao:'billing'};
const NOTES = {accounts:'Quem deve, há quanto tempo e que lembrete enviar agora.',requests:'Pedidos de pagamento por MB Way e Multibanco, e o que já foi pago.',billing:'O que já foi entregue ou pago e ainda não tem fatura.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'accounts';
const METHODS = [['cash','Numerário'],['card','Cartão'],['transfer','Transferência'],['mbway','MB Way'],['multibanco','Multibanco'],['other','Outro']];
export const ageLabel = days => days <= 0 ? 'Dentro do prazo' : `Vencido há ${days} ${days === 1 ? 'dia' : 'dias'}`;

function accountsView(app, d) {
  const most = Math.max(1,...d.buckets.map(b => b.cents));
  if (!d.items.length) return empty('CircleCheck','Ninguém deve nada','As vendas a prazo aparecem aqui até serem pagas.');
  return `<section class="page-section"><div class="ledger-top">${facts([['Por receber',euro(d.outstanding_cents)],['Já vencido',euro(d.overdue_cents),d.overdue_cents ? 'red' : 'green']])}
    <dl class="bar-rows is-money" aria-label="Por antiguidade">${d.buckets.map((b,i) => `<div data-late="${i ? 1 : 0}"><dt>${html(b.name)}</dt><dd><i style="--bar:${Math.round(b.cents / most * 100)}%"></i><b>${euro(b.cents)}</b></dd></div>`).join('')}</dl></div></section>
    <div class="work-list is-accounts">${d.items.map(a => `<article class="flow-card" data-testid="account-${html(a.id)}"><header><div><strong>${html(a.name)}</strong><small>${a.terms_days ? `Paga a ${a.terms_days} dias` : 'Pronto pagamento'}${a.limit_cents ? ` · limite ${euro(a.limit_cents)}` : ''}${a.credit_cents ? ` · crédito ${euro(a.credit_cents)}` : ''}</small></div><b class="card-total">${euro(a.outstanding_cents)}</b></header>
      <ul class="due-lines">${a.orders.map(o => `<li><a href="#encomendas/${html(o.id)}">${html(o.number)}</a><span class="${o.days_late > 0 ? 'due-late' : ''}">${[ageLabel(o.days_late),day(o.due_on)].filter(Boolean).join(' · ')}</span><b>${euro(o.outstanding_cents)}</b></li>`).join('')}</ul>
      ${a.stage ? `<p class="stage-line">${badge(a.stage_name,a.stage > 2 ? 'red' : 'amber')}<span>${a.reminded_on ? `Último lembrete ${day(a.reminded_on)}` : 'Ainda sem lembretes'}</span></p>` : ''}
      <footer>${button('account-remind',a.reminder_due ? 'Enviar lembrete' : 'Preparar mensagem','Send',a.reminder_due ? 'primary' : 'secondary','',a.id)}${button('account-receive','Registar recebimento','Banknote','secondary','',a.id)}</footer></article>`).join('')}</div>`;
}
const STATES = {pending:['Por pagar','amber'],paid:['Pago','green'],cancelled:['Anulado','neutral'],expired:['Expirou','red']};
export const requestRow = (r, {order = true} = {}) => `<div class="record-row pay-request" data-testid="request-${html(r.reference || r.id)}"><span class="record-symbol">${icon(r.method === 'mbway' ? 'Smartphone' : 'CreditCard',20)}</span><span class="record-main"><strong>${r.method === 'mbway' ? `MB Way ${html(r.phone || '')}` : `Entidade ${html(r.entity)} · Ref. ${html(String(r.reference).replace(/(\d{3})(?=\d)/g,'$1 '))}`}</strong><small>${order ? html([r.number,r.customer_name].filter(Boolean).join(' · ')) + ' · ' : ''}${r.expires_on ? `até ${day(r.expires_on)}` : ''}</small></span><b>${euro(r.amount_cents)}</b>${badge(...STATES[r.state])}
  ${r.state === 'pending' || r.state === 'expired' ? `<div class="heading-actions">${button('request-state','Foi pago','Check','secondary','paid',r.id)}${glyph('request-state','Anular pedido','X','',r.id,'cancelled')}</div>` : ''}</div>`;
function requestsView(app, d) {
  const auto = d.automatic.multibanco || d.automatic.mbway;
  return (auto ? note('green','Confirmação automática ligada','Quando o cliente paga, a encomenda fica paga sozinha.') : note('blue','Confirmação manual','Sem contrato com um prestador de pagamentos, escreva a referência do seu banco e marque quando for paga.')) +
    recordList(d.items,r => requestRow(r),'pedidos de pagamento',{symbol:'CreditCard',text:'Peça o pagamento na ficha da encomenda, em Mais ações.'});
}
function billingView(app, d) {
  const row = (r, wait) => `<div class="record-row" data-testid="billing-${html(r.number)}"><button type="button" class="record-main" data-act="go" data-value="encomendas/${html(r.id)}"><strong>${html(r.customer_name || 'Consumidor final')}</strong><small>${html(r.number)}${r.tax_id ? ` · NIF ${html(r.tax_id)}` : ''}${r.invoice ? ` · ${html(r.invoice.number)} de ${day(r.invoice.date)}` : r.delivered_at ? ` · entregue ${day(r.delivered_at.slice(0,10))}` : ' · paga, por entregar'}</small></button><span class="big-number">${euro(r.total_cents)}<small>IVA ${euro(r.vat_cents)}</small></span>
    ${wait ? `<div class="heading-actions">${d.provider && !app.demo ? button('invoice-draft',r.draft ? 'Rascunho criado' : 'Criar rascunho','FileText','secondary','',r.id,r.draft ? 'disabled' : '') : ''}${button('invoice-number','Já faturei','Check','secondary',r.number,r.id)}</div>` : ''}</div>`;
  return (d.provider ? note('green','Ligado ao InvoiceXpress','O Cais cria o rascunho. A fatura certificada é finalizada lá.') : note('blue','A fatura faz-se no seu programa certificado','O Cais diz o que falta faturar e guarda o número da fatura.')) +
    `<section class="page-section"><div class="section-heading"><h2>Por faturar</h2><b class="need-total">${euro(d.waiting_cents)}</b></div>${recordList(d.waiting,r => row(r,true),'encomendas por faturar',{symbol:'CircleCheck',text:'Tudo o que foi entregue ou pago já tem fatura.'})}</section>` +
    (d.done.length ? `<section class="page-section"><div class="section-heading"><h2>Já faturadas</h2></div>${recordList(d.done,r => row(r,false),'faturas')}</section>` : '');
}
const account = (app, el) => app.accounts.data.items.find(a => a.id === el.dataset.id);
export default {
  async load(app,isCurrent) {
    const which = current(app), data = await api({accounts:'/accounts',requests:'/payment-requests',billing:'/billing'}[which]);
    if (isCurrent()) app.accounts = {which,data};
  },
  view(app) {
    const which = current(app), d = app.accounts?.which === which ? app.accounts.data : null, path = 'contas' + (app.ui.params[0] ? '/' + app.ui.params[0] : '');
    const file = which === 'accounts' ? 'accounts' : which === 'billing' ? 'billing' : '';
    const head = pageHeading('Contas',NOTES[which],file && app.can('order:export') ? button('accounts-export','Exportar CSV','Download','secondary',file) : '',{rail:tabs('Vistas de contas',path,[['contas','Contas correntes'],['contas/referencias','Referências'],['contas/faturacao','Faturação']])});
    return d ? head + {accounts:accountsView,requests:requestsView,billing:billingView}[which](app,d) : head;
  },
  actions: {
    'accounts-export':(app,el) => download(`/${el.dataset.value}.csv`,el.dataset.value === 'billing' ? 'faturacao.csv' : 'contas-correntes.csv'),
    'account-remind'(app,el) {
      const a = account(app,el);
      app.confirm({title:'Preparar lembrete?',text:`O lembrete a ${a.name} fica registado com a data de hoje. A mensagem abre no seu telemóvel ou email para a rever e enviar.`,label:'Preparar mensagem',run:async () => {
        const m = await api(`/accounts/${encodeURIComponent(a.id)}/remind`,{method:'POST',body:{}});
        await app.reload();
        // O diálogo de confirmação fecha depois desta função; a mensagem abre a seguir.
        setTimeout(() => app.pop('Lembrete para ' + a.name,`<p class="message-text preserve-lines" data-testid="reminder-text">${html(m.text)}</p>${contactLinks(m,'remind')}<div class="actions">${button('copy-text','Copiar texto','Copy','secondary',m.text)}</div>`),0);
      }});
    },
    async 'copy-text'(app,el) { await navigator.clipboard.writeText(el.dataset.value); app.toast('Texto copiado.'); },
    'account-receive'(app,el) {
      const a = app.accountEdit = account(app,el);
      app.accountRequest = uid();
      app.pop('Registar recebimento',form('account-receive',`<p class="state-caption"><b>${html(a.name)}</b> deve ${euro(a.outstanding_cents)}</p><div class="form-grid">${moneyField('amount','Valor recebido (€)',a.outstanding_cents,'required')}${select('method','Como pagou',METHODS,'transfer')}</div>${textField('reference','Referência ou comprovativo','',120)}<p class="field-help">Paga primeiro a encomenda que venceu há mais tempo. O que sobrar passa para a seguinte.</p>`,'Registar'));
    },
    async 'request-state'(app,el) {
      const paid = el.dataset.value === 'paid', id = paid ? el.dataset.id : el.dataset.id;
      const run = async () => { await api('/payment-requests/' + encodeURIComponent(id),{method:'POST',body:{state:el.dataset.value}}); await app.reload(); app.toast(paid ? 'Pagamento registado na encomenda.' : 'Pedido anulado.'); };
      return app.confirm(paid ? {title:'Confirmar pagamento?',text:'O valor é registado como recebido na encomenda.',label:'Foi pago',run} : {title:'Anular este pedido?',text:'O cliente deixa de poder pagar por aqui, se a ligação ao prestador estiver ativa.',label:'Anular',run});
    },
    'invoice-number'(app,el) {
      app.invoiceOrder = el.dataset.id;
      app.pop('Guardar número da fatura',form('invoice-save',`<p class="state-caption"><b>${html(el.dataset.value)}</b></p><div class="form-grid">${textField('number','Número da fatura','',60,true)}${field('date','Data',app.clock.date,'type="date" required')}</div>${textField('atcud','ATCUD (opcional)','',60)}`));
    },
    async 'invoice-draft'(app,el) { await api(`/orders/${encodeURIComponent(el.dataset.id)}/invoice-draft`,{method:'POST',body:{}}); await app.reload(); app.toast('Rascunho criado no InvoiceXpress.'); }
  },
  forms: {
    async 'account-receive'(app,el,data) {
      const amount = cents(data.amount,'Valor recebido');
      if (!amount) throw new Error('Indique o valor recebido.');
      if (amount > app.accountEdit.outstanding_cents) throw new Error(`O máximo é ${euro(app.accountEdit.outstanding_cents)}.`);
      await api(`/accounts/${encodeURIComponent(app.accountEdit.id)}/receive`,{method:'POST',body:{amount_cents:amount,method:data.method,reference:data.reference,request_id:app.accountRequest}});
      app.dismiss(); await app.reload(); app.toast(`${euro(amount)} registados.`);
    },
    async 'invoice-save'(app,el,data) { await api(`/orders/${encodeURIComponent(app.invoiceOrder)}/invoice`,{method:'POST',body:{number:data.number.trim(),date:data.date,atcud:data.atcud.trim()}}); app.dismiss(); await app.reload(); app.toast('Fatura guardada.'); }
  }
};
