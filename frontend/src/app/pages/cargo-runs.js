// O que o Cais Carga conta das voltas: dias com veículo a passar perto, hora a que chega a encomenda e prazo da chave.
import {button, html, icon} from '../ui.js';
import {dateTime} from '../model.js';
import {day, note} from './kit.js';

export function nearView(plan, draft) {
  const days = (draft.delivery_required && plan?.near || []).filter(r => r.date !== draft.due_date);
  if (!days.length) return '';
  return `<div class="near-days" data-testid="near-days"><strong>${icon('Truck',18)}Dias em que já passa um veículo perto</strong><div>${days.map(r => `<button type="button" data-act="order-use-date" data-value="${html(r.date)}" data-testid="near-${html(r.date)}"><b>${html(day(r.date))}</b><small>${r.same ? 'Na mesma zona' : 'Ali perto'}${r.around ? `, por volta das ${html(r.around)}` : ''}. ${r.free}% livre</small></button>`).join('')}</div></div>`;
}
const minutes = text => { const [h,m] = text.split(':').map(Number); return h * 60 + m; };
// Uma frase pronta a dizer ao telefone.
export function truckText(t, today) {
  const late = t.eta && t.told && t.state === 'out' ? minutes(t.eta) - minutes(t.told) : 0, when = t.date === today ? 'hoje' : day(t.date);
  if (t.stop === 'done') return {title:`Entregue ${when}${t.eta ? ` às ${t.eta}` : ''}`,tone:'green',text:''};
  if (t.stop === 'failed') return {title:`A entrega falhou ${when}${t.eta ? ` às ${t.eta}` : ''}`,tone:'red',text:'Combine outro dia com o cliente.'};
  if (t.stop === 'here') return {title:'O veículo está agora no cliente',tone:'blue',text:''};
  if (t.state === 'out') return {title:t.eta ? `Chega por volta das ${t.eta}` : 'Está a caminho',tone:late > 15 ? 'amber' : 'blue',
    text:[late > 15 ? `${late} min depois das ${t.told} combinadas.` : '',t.before ? t.before === 1 ? 'Falta uma paragem antes.' : `Faltam ${t.before} paragens antes.` : 'É a próxima paragem.'].filter(Boolean).join(' ')};
  return {title:`Está numa volta para ${when}${t.eta ? `, por volta das ${t.eta}` : ''}`,tone:'blue',text:'O veículo ainda não saiu. A hora pode mudar.'};
}
export function truckBand(app) {
  const {truck,order} = app.orderDetail;
  if (!truck || order.delivery_completed) return '';
  const said = truckText(truck,app.clock.date), live = !['done','failed'].includes(truck.stop);
  const small = [[truck.driver,truck.vehicle].filter(Boolean).join(' · '),live && (truck.old ? `Sem notícias desde ${dateTime(truck.at)}: confirme com quem conduz.` : `Visto às ${dateTime(truck.at).slice(-5)}${truck.gps ? ', pela posição do veículo' : ''}.`)].filter(Boolean).join('. ');
  return `<div class="truck-band" data-testid="order-truck">${note(live && truck.old ? 'amber' : said.tone,said.title,[said.text,small].filter(Boolean).join(' '))}</div>`;
}
export function keyNotice(app) {
  const key = app.dashboard?.cargo_key;
  if (!key) return '';
  const date = key.expires_at.slice(0,10).split('-').reverse().join('/');
  return `<div class="truck-band" data-testid="cargo-key-warning">${note(key.expired ? 'red' : 'amber',key.expired ? 'A ligação ao Cais Carga parou' : `A ligação ao Cais Carga acaba a ${date}`,key.expired ? `A chave acabou a ${date}. As entregas já não atualizam as encomendas.` : 'Renove a chave para as entregas continuarem a atualizar as encomendas.',button('integration-renew','Renovar chave','RefreshCw','secondary',key.id))}</div>`;
}
