// Ficha do cliente: cronologia, autorização para campanhas e pedido de apagamento de dados.
import {api} from '../api.js';
import {button, field, html, icon} from '../ui.js';
import {dateTime} from '../model.js';
import {form} from './shared.js';
import {note} from './kit.js';

const MARKETING = 'Campanhas e novidades';
const KINDS = {created:'UserPlus',order:'Package',cancelled:'X',return:'RotateCcw',note:'SquarePen',delivered:'Truck',payment:'Wallet',sale:'Store',quote:'FileText',case:'LifeBuoy',review:'Star',consent:'ShieldCheck',request:'Inbox',wait:'Clock3',approval:'MessageSquare',follow:'Phone',campaign:'Megaphone',message:'Mail',voucher:'Gift',contact:'Phone',credit:'Wallet',points:'Star'};
const GROUPS = [['','Tudo'],['buy','Compras'],['money','Pagamentos'],['talk','Contactos']];
const OF = {order:'buy',delivered:'buy',cancelled:'buy',return:'buy',sale:'buy',quote:'buy',request:'buy',wait:'buy',payment:'money',credit:'money',voucher:'money',follow:'talk',campaign:'talk',message:'talk',contact:'talk',approval:'talk',review:'talk',case:'talk',consent:'talk',note:'talk'};
export function timelineList(items, pick = '') {
  const rows = items.filter(x => !pick || OF[x.kind] === pick);
  let month = '';
  return rows.length ? `<ol class="timeline">${rows.map(x => {
    const label = new Intl.DateTimeFormat('pt-PT',{month:'long',year:'numeric'}).format(new Date(x.at.length === 10 ? x.at + 'T12:00:00' : x.at)), head = label !== month ? `<li class="timeline-month">${html(label)}</li>` : '';
    month = label;
    const title = html(x.title);
    return `${head}<li><span class="timeline-mark">${icon(KINDS[x.kind] || 'Clock3',16)}</span><div><strong>${x.link ? `<a href="#${html(x.link)}" data-act="go" data-value="${html(x.link)}">${title}</a>` : title}</strong>${x.detail ? `<p>${html(x.detail)}</p>` : ''}<small>${dateTime(x.at)}</small></div></li>`;
  }).join('')}</ol>` : '<p class="muted">Nada deste tipo.</p>';
}
function draw(app) {
  const {data,pick} = app.timeline;
  app.pop(data.customer.name,`<div class="segments" role="group" aria-label="Mostrar">${GROUPS.map(([k,t]) => button('timeline-pick',t,'','segment' + (k === pick ? ' active' : ''),k,'',`aria-pressed="${k === pick}"`)).join('')}</div><div data-testid="customer-timeline">${timelineList(data.items,pick)}</div>${data.limited ? '<p class="field-help">Mostra os 300 acontecimentos mais recentes.</p>' : ''}`,'wide-dialog');
}
// Botões da ficha, por ordem de uso.
export function customerTools(app, row) {
  const allowed = (row.consent_history || []).filter(c => c.purpose === MARKETING).sort((a,b) => a.at < b.at ? 1 : -1)[0]?.status === 'granted';
  return [app.can('order:read') ? button('customer-timeline','Cronologia','History','secondary','',row.id) : '',app.can('order:update') ? button('follow-new','Marcar contacto','Phone','secondary',row.id) : '',
    app.can('catalog:write') ? button('marketing-toggle',allowed ? 'Deixou de querer campanhas' : 'Autorizou campanhas','Megaphone','secondary',allowed ? 'withdrawn' : 'granted',row.id) : ''].join('');
}
export default {
  actions: {
    async 'customer-timeline'(app,el) { app.timeline = {data:await api(`/customers/${encodeURIComponent(el.dataset.id)}/timeline`),pick:''}; draw(app); },
    'timeline-pick'(app,el) { app.timeline.pick = el.dataset.value; draw(app); },
    'marketing-toggle'(app,el) {
      app.marketingEdit = {id:el.dataset.id,status:el.dataset.value};
      app.pop(el.dataset.value === 'granted' ? 'Autorização para campanhas' : 'Retirar autorização',form('marketing-save',(el.dataset.value === 'granted' ? note('blue','Só com o consentimento do cliente','Guarde aqui como e quando o cliente disse que sim. Fica registado na ficha.') : '') + field('source','Como o cliente disse','','required maxlength="240" placeholder="Ao balcão, por telefone, por email…"'),el.dataset.value === 'granted' ? 'Registar autorização' : 'Retirar autorização'));
    },
    'customer-forget'(app,el) {
      const row = app.catalogEditor.row;
      app.forgetEdit = row;
      app.pop('Apagar dados pessoais',form('customer-forget-save',note('red','Não se desfaz','Nome, contactos, moradas, notas e fotografias são apagados. As encomendas ficam só com os números, para as contas da empresa baterem certo.') + field('confirm',`Escreva «${html(row.name)}» para confirmar`,'','required maxlength="120" autocomplete="off"'),'Apagar dados'));
    }
  },
  forms: {
    async 'marketing-save'(app,el,data) { const {id,status} = app.marketingEdit; await api(`/customers/${encodeURIComponent(id)}/consent`,{method:'POST',body:{status,purpose:MARKETING,source:data.source}}); app.invalidate('customers'); app.dismiss(); await app.reload(); app.toast(status === 'granted' ? 'Autorização registada.' : 'O cliente deixa de receber campanhas.'); },
    async 'customer-forget-save'(app,el,data) { await api(`/customers/${encodeURIComponent(app.forgetEdit.id)}/anonymise`,{method:'POST',body:{confirm:data.confirm}}); app.invalidate('customers'); app.dismiss(); await app.reload(); app.toast('Dados pessoais apagados.'); }
  }
};
