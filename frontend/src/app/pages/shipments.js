// Entregas e levantamentos: as mesmas ações servem a ficha da encomenda, o plano do dia, o balcão e o telemóvel.
import {truckBand} from './cargo-runs.js';
import {api, blob, query} from '../api.js';
import {badge, button, empty, field, html, icon, moreActions, pageHeading, select} from '../ui.js';
import {dateTime, label, quantity, shift, orderLabel} from '../model.js';
import {checkbox, form, recordList, textarea, textField} from './shared.js';
import {contactLinks} from '../contact.js';
import {discard, pending, remember, recall, sendOrKeep, waitingFor} from '../offline.js';
import {openCheck} from './order-client.js';
import {cents, day, euro, facts, moneyField, note, quantityLines, readQuantities, tabs, uid} from './kit.js';

const TONES = {scheduled:'blue',preparing:'amber',ready:'green',out:'amber',done:'green',failed:'red',cancelled:'neutral'};
const LIVE = ['scheduled','preparing','ready','out'];
const slot = s => [s.date ? day(s.date) : 'Sem data',s.from ? `${s.from}–${s.to}` : ''].filter(Boolean).join(' · ');
const noun = s => s.kind === 'delivery' ? 'Entrega' : 'Levantamento';
export const canShip = (app, order) => Boolean(order?.can_edit && !order.is_closed && !order.delivery_completed && app.can('order:update'));
const mapLink = address => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);
const mine = (app, s) => s.assignee_id === app.session.user.user_id;
const canAct = (app, s) => app.can('order:update') && (mine(app,s) || s.can_edit !== false);

function find(app, id) {
  const lists = [current(app) === 'counter' ? app.counter?.items : null,app.shipments?.items,app.counter?.items,app.ui.page === 'encomendas' ? app.orderDetail?.shipments : null];
  return lists.flatMap(list => list || []).find(s => s.id === id);
}
const owed = (app, s) => s.outstanding_cents ?? (app.orderDetail?.order.id === s.order_id ? app.orderDetail.order.payment?.outstanding_cents : 0) ?? 0;

function steps(app, s) {
  if (!canAct(app,s) || waitingFor(app,s.id)) return ['',''];
  const go = (state,title,symbol,style = 'secondary') => button('ship-state',title,symbol,style,state,s.id);
  if (s.state === 'failed') return [go('scheduled','Voltar a tentar','RotateCcw','primary'),go('cancelled','Desistir desta entrega','X')];
  if (!LIVE.includes(s.state)) return ['',''];
  const finish = button('ship-done',s.kind === 'delivery' ? 'Entregue' : 'Levantado','Check',s.state === 'out' || s.kind === 'pickup' && s.state === 'ready' ? 'primary' : 'secondary','',s.id);
  const way = s.phone || s.email || s.kind === 'delivery' ? button('ship-way',s.eta ? 'Avisar de novo' : 'A caminho','Send',s.state === 'out' ? 'secondary' : 'primary','',s.id) : '';
  const main = s.kind === 'delivery'
    ? s.state === 'out' ? finish + way + button('ship-fail','Não foi possível','X','secondary','',s.id) : way
    : s.state === 'ready' ? finish : go('ready','Está pronto','Check','primary');
  const conferred = s.check || !['scheduled','preparing','ready'].includes(s.state) ? '' : button('ship-check','Conferir pelo código','ScanBarcode','secondary','',s.id), must = conferred && app.session.tenant.business_rules?.check_ean;
  const more = [must ? '' : conferred,button('ship-edit','Data, pessoa e instruções','CalendarDays','secondary','',s.id),
    s.kind === 'delivery' && s.state !== 'out' ? go('out','Saiu, sem avisar o cliente','Truck') : '',
    s.state === 'scheduled' ? go('preparing','Começar a preparar','ListChecks') : '',
    s.kind === 'delivery' && s.state !== 'out' ? finish + button('ship-fail','Registar tentativa falhada','TriangleAlert','secondary','',s.id) : '',
    s.kind === 'pickup' ? button('ship-code','Ver código','Eye','secondary','',s.id) + (s.state === 'ready' ? button('ship-extend','Guardar mais dias','Clock3','secondary','',s.id) : '') : '',
    go('cancelled','Cancelar ' + noun(s).toLowerCase(),'X')].join('');
  return [must ? conferred.replace('btn secondary','btn primary') : main,more];
}
export function shipmentCard(app, s, {order = false, stop = 0, hours = false} = {}) {
  const [main,more] = steps(app,s), kept = waitingFor(app,s.id), last = s.attempts?.at(-1), late = LIVE.includes(s.state) && s.date && s.date < app.clock.date;
  return `<article class="ship-card" data-state="${s.state}" data-testid="shipment-${html(s.id)}">
    <header>${stop ? `<span class="ship-stop" aria-label="Paragem ${stop}">${stop}</span>` : `<span class="record-symbol">${icon(s.kind === 'delivery' ? 'Truck' : 'Store',20)}</span>`}
      <div><small>${html(noun(s))} ${html(s.number)}</small><strong>${html(order ? s.customer_name || 'Sem cliente' : slot(s))}</strong></div>${badge(s.state_name,TONES[s.state])}</header>
    <ul class="ship-lines" aria-label="Artigos">${s.lines.map(line => `<li><span>${html(line.name)}${line.position ? ` <small>${html(line.position)}</small>` : ''}</span><b>${quantity(line.qty)}</b></li>`).join('')}</ul>
    <div class="ship-info">
      ${order ? `<span class="ship-when${late ? ' due-late' : ''}">${icon(hours ? 'Clock3' : 'CalendarDays',15)}${html(hours ? (s.from ? `${s.from}–${s.to}` : 'Sem hora marcada') : slot(s))}</span>` : ''}
      ${s.eta && s.state === 'out' ? `<span class="ship-when">${icon('Clock3',15)}Chega por volta das ${html(s.eta)}</span>` : ''}
      ${kept ? `<span class="${kept.error ? 'due-late' : 'ship-when'}">${icon('WifiOff',15)}${html(kept.error ? `Não foi aceite: ${kept.error}` : `${kept.label}. Segue quando houver rede.`)}</span>` : ''}
      ${s.address ? `<a href="${mapLink(s.address)}" target="_blank" rel="noreferrer">${icon('MapPin',15)}${html(s.address)}</a>` : ''}
      ${s.phone && order ? `<a href="tel:${encodeURIComponent(s.phone)}">${icon('Phone',15)}${html(s.phone)}</a>` : ''}
      ${s.instructions ? `<span>${icon('MessageSquare',15)}${html(s.instructions)}</span>` : ''}
      ${s.assignee_name || s.vehicle || s.zone ? `<span>${icon('UserRound',15)}${html([s.assignee_name,s.vehicle,s.zone].filter(Boolean).join(' · '))}</span>` : ''}
      ${s.kind === 'pickup' && LIVE.includes(s.state) ? `<span>${icon('Lock',15)}Código <b class="ship-code">${html(s.code)}</b>${s.hold_until ? ` · até ${html(day(s.hold_until))}` : ''}</span>` : ''}
      ${s.collect_cents && LIVE.includes(s.state) ? `<span class="due-late">${icon('Tag',15)}Cobrar ${euro(s.collect_cents)}</span>` : ''}
      ${s.authorized ? `<span>${icon('UserPlus',15)}Pode levantar: ${html(s.authorized)}</span>` : ''}
      ${s.check ? `<span>${icon('CircleCheck',15)}Conferido por ${html(s.check.by)}${s.check.manual ? ' (parte contada à mão)' : ''}</span>` : ''}
      ${last && s.state !== 'done' ? `<span class="due-late">${icon('TriangleAlert',15)}${s.attempts.length}.ª tentativa: ${html(last.reason)}</span>` : ''}
      ${s.proof ? `<span>${icon('CircleCheck',15)}${html(s.proof.name)}${s.proof.relation ? ` (${html(s.proof.relation)})` : ''} · ${dateTime(s.proof.at)}</span>` : ''}
      ${s.cancel_reason ? `<span>${icon('X',15)}${html(s.cancel_reason)}</span>` : ''}
    </div>
    <footer>${kept?.error ? button('ship-forget','Rever entrega','RotateCcw','primary','',s.id) : ''}${main}${order ? button('go','Encomenda','ArrowUpRight','text-btn','encomendas/' + s.order_id,s.id,`aria-label="Abrir a encomenda ${html(s.number)}"`) : ''}
      ${s.proof && (s.proof.signature || s.proof.has_photo) ? button('ship-proof','Ver prova','Eye','text-btn','',s.id) : ''}${moreActions(more,'Opções de ' + s.number)}</footer></article>`;
}

// Assinatura: guardam-se os traços, não uma imagem.
const strokes = text => String(text || '').split(';').filter(Boolean).map(line => `<polyline points="${html(line)}"/>`).join('');
const signatureBox = () => `<div class="sign-box"><span>Assinatura (opcional)</span><svg id="sign-pad" viewBox="0 0 400 140" role="img" aria-label="Área para assinar" data-testid="sign-pad"></svg><input type="hidden" name="signature">${button('sign-clear','Limpar assinatura','RotateCcw','text-btn')}</div>`;
function bindSignature() {
  const pad = document.getElementById('sign-pad'), input = pad?.parentElement.querySelector('[name=signature]');
  if (!pad) return;
  let line = null, lines = [];
  const point = event => { const box = pad.getBoundingClientRect(); return `${Math.round((event.clientX - box.left) * 400 / box.width)},${Math.round((event.clientY - box.top) * 140 / box.height)}`; };
  const draw = () => { pad.innerHTML = strokes(lines.map(points => points.join(' ')).join(';')); };
  pad.addEventListener('pointerdown',event => { event.preventDefault(); pad.setPointerCapture(event.pointerId); line = [point(event)]; lines.push(line); });
  pad.addEventListener('pointermove',event => { if (!line || lines.flat().length > 1100) return; const next = point(event); if (next !== line.at(-1)) { line.push(next); draw(); } });
  const end = () => { if (!line) return; line = null; input.value = lines.filter(points => points.length > 1).map(points => points.join(' ')).join(';'); input.dispatchEvent(new Event('input',{bubbles:true})); };
  pad.addEventListener('pointerup',end); pad.addEventListener('pointercancel',end);
  pad.clear = () => { lines = []; input.value = ''; draw(); };
}
export async function shrinkPhoto(file, limit = 95_000) {
  if (!file?.size) return '';
  const image = await createImageBitmap(file).catch(() => { throw new Error('Não foi possível ler a fotografia. Use JPG ou PNG.'); });
  for (const [side,quality] of [[1000,.6],[800,.5],[600,.4],[420,.35]]) {
    const scale = Math.min(1,side / Math.max(image.width,image.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    const url = canvas.toDataURL('image/jpeg',quality);
    if (url.length < limit) return url;
  }
  throw new Error('A fotografia é demasiado grande.');
}

function schedule(app, s, kind, order) {
  const members = (app.members || []).filter(m => m.can_receive_orders !== false || m.user_id === s.assignee_id), delivery = kind === 'delivery';
  return `<div class="form-grid">${field('date','Data',s.date || '',`type="date" min="${app.clock.date}"`)}${field('start','Das',s.from || '','type="time"')}${field('end','Às',s.to || '','type="time"')}</div>
    <div class="form-grid">${select('assignee_id',delivery ? 'Quem entrega' : 'Quem prepara',[['','Por atribuir'],...members.map(m => [m.user_id,m.name])],s.assignee_id || '')}${delivery ? textField('vehicle','Viatura',s.vehicle || '',40) : textField('authorized','Pessoa autorizada a levantar',s.authorized || '',120)}
    ${delivery ? moneyField('collect','Cobrar na entrega (€)',s.collect_cents || null) : ''}</div>
    ${textField('instructions',delivery ? 'Instruções para quem entrega' : 'Instruções para o balcão',s.instructions || '',400)}`;
}
const slotBody = data => ({date:data.date || null,start:data.start || null,end:data.end || null});
async function done(app, text, result) {
  app.dismiss();
  if (app.counter?.q) app.counter.items = (await api('/counter' + query({q:app.counter.q}))).items;
  await app.reload();
  app.toast(result?.warnings?.length ? text + ' ' + result.warnings.join(' ') : text);
}
const post = (s, path, body) => api(`/shipments/${encodeURIComponent(s.id)}/${path}`,{method:'POST',body:{expected_updated_at:s.updated_at,...body}});

// Secção na ficha da encomenda -----------------------------------------------------------------------
export function shipmentSection(app) {
  const {order,shipments = []} = app.orderDetail;
  const band = truckBand(app);
  if (order.cancellation && !shipments.length) return '';
  const open = canShip(app,order), delivery = order.delivery_required === true;
  if (!open && !shipments.length && !band) return '';
  const title = delivery ? 'Entregas' : order.delivery_required === false ? 'Levantamentos' : 'Entrega ou levantamento';
  return `<section class="page-section dossier-section" id="shipments" tabindex="-1" data-testid="order-shipments"><div class="section-heading"><h2>${title}</h2>
    <div class="heading-actions">${open ? button('ship-new',delivery ? 'Marcar entrega' : 'Marcar levantamento','Plus','secondary',delivery ? 'delivery' : 'pickup') : ''}</div></div>
    ${band}${shipments.length ? `<div class="ship-list">${shipments.map(s => shipmentCard(app,s)).join('')}</div>` : `<p class="muted">${delivery ? 'Ainda não há entregas marcadas. Pode enviar em várias vezes.' : 'Fica pronto a levantar, com código, assim que tudo for recebido.'}</p>`}</section>`;
}

// Página Entregas ---------------------------------------------------------------------------------------
const VIEWS = {'':'day',levantar:'ready',esquecidos:'forgotten',falhadas:'failed','por-marcar':'undated',historico:'history',minhas:'mine',balcao:'counter',avisos:'messages'};
const describe = {day:'O plano de cada dia, por pessoa e pela ordem das paragens.',ready:'Encomendas prontas que o cliente ainda não veio buscar.',forgotten:'Passou o prazo de guarda. Avise, prolongue ou cancele.',
  failed:'Depois do máximo de tentativas, um gestor decide.',undated:'Tudo recebido e ainda sem data de entrega.',history:'Entregas e levantamentos terminados.',mine:'As suas paragens de hoje, pela ordem do percurso.',
  counter:'Procure pelo código, nome, telemóvel ou número da encomenda.',messages:'Mensagens prontas a enviar aos clientes. Só saem sozinhas com o envio automático ligado.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'day';

function groups(app, items) {
  const people = new Map();
  for (const s of items) { const key = s.assignee_name || 'Por atribuir'; people.set(key,[...(people.get(key) || []),s]); }
  return [...people].map(([name,rows]) => {
    let stop = 0;
    const movable = rows.filter(s => LIVE.includes(s.state) && s.kind === 'delivery');
    return `<section class="ship-group"><div class="section-heading"><h2>${html(name)}</h2><span class="dossier-section-count">${rows.length}</span>${movable.filter(s => s.address && canAct(app,s)).length > 1 ? button('ship-route','Otimizar rota','Route','text-btn',rows[0].assignee_id || '') : ''}</div><div class="ship-list">${rows.map(s => {
      const place = movable.indexOf(s);
      return `<div class="ship-slot">${shipmentCard(app,s,{order:true,hours:true,stop:place >= 0 ? ++stop : 0})}${movable.length > 1 && place >= 0 && canAct(app,s) ? `<div class="ship-order">${button('ship-move','','ChevronUp','icon-btn','up',s.id,`aria-label="Subir ${html(s.number)}" ${place ? '' : 'disabled'}`)}${button('ship-move','','ChevronDown','icon-btn','down',s.id,`aria-label="Descer ${html(s.number)}" ${place < movable.length - 1 ? '' : 'disabled'}`)}</div>` : ''}</div>`;
    }).join('')}</div></section>`;
  }).join('');
}
function counterView(app) {
  const c = app.counter ||= {q:'',items:null};
  return `<form id="counter-search" class="counter-search" data-testid="counter-search"><label class="sr-only" for="counter-q">Código, nome, telemóvel ou encomenda</label><input id="counter-q" name="q" value="${html(c.q)}" inputmode="text" autocomplete="off" maxlength="60" placeholder="Código, nome ou telemóvel" autofocus required minlength="2"><button class="btn primary" type="submit" data-testid="counter-submit">${icon('Search')}Procurar</button><p class="form-error" role="alert"></p></form>
    ${c.items === null ? '' : c.items.length ? `<div class="ship-list">${c.items.map(s => `<div>${s.outstanding_cents > 0 && LIVE.includes(s.state) ? note('amber',`Falta pagar ${euro(s.outstanding_cents)}`,'Registe o pagamento ao confirmar o levantamento.') : ''}${s.problem ? note('red',s.problem) : ''}${shipmentCard(app,s,{order:true})}</div>`).join('')}</div>` : empty('SearchX','Nada por levantar','Confirme o código ou procure pelo nome. Uma encomenda só aparece aqui depois de ter levantamento marcado.')}`;
}
function messagesView(app) {
  const {items = [],automatic,smtp} = app.messages || {};
  return (automatic ? note('green','Envio automático ligado','Os emails saem sozinhos. As mensagens por telemóvel continuam a ser enviadas por si.') : smtp ? note('blue','Envio automático disponível','Pode ligá-lo em Definições → Regras.') : '') + recordList(items,m => {
    const link = m.channel === 'email' ? `mailto:${encodeURIComponent(m.to)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}` : `sms:${encodeURIComponent(m.to)}?body=${encodeURIComponent(m.body)}`;
    return `<div class="record-row message-row" data-testid="message-${html(m.id)}"><span class="record-main"><small>${html(m.label)} · ${html(m.number)}</small><strong>${html(m.to)}</strong><span class="preserve-lines">${html(m.body)}</span>${m.state === 'failed' ? `<small class="due-late">Não foi enviado (${html(m.error || 'erro')}).</small>` : ''}</span>
      <div class="heading-actions"><a class="btn secondary" href="${link}" data-testid="message-open-${html(m.id)}">${icon(m.channel === 'email' ? 'Mail' : 'MessageSquare')}Abrir ${m.channel === 'email' ? 'email' : 'SMS'}</a>${button('message-mark','Enviado','Check','secondary','sent',m.id)}${button('message-mark','Ignorar','X','text-btn','dismissed',m.id)}</div></div>`;
  },'avisos por enviar',{symbol:'MessageSquare',text:'Quando uma encomenda é confirmada, atrasa ou fica pronta, o aviso aparece aqui.'});
}
function view(app) {
  const which = current(app), data = app.shipments || {items:[],waiting:[],counts:{}}, counts = data.counts || {}, today = app.clock.date;
  const chosen = data.day || today, monday = shift(chosen,-((new Date(chosen + 'T12:00:00').getDay() + 6) % 7));
  const week = Array.from({length:7},(_,i) => shift(monday,i)).map(iso => `<button type="button" class="week-day${iso === today ? ' is-today' : ''}" data-act="ship-day" data-value="${iso}" data-testid="ship-week-${iso}" aria-pressed="${iso === chosen}" aria-label="${html(label(iso,{weekday:'long',day:'numeric',month:'long'}))}"><span>${html(label(iso,{weekday:'short'}).slice(0,3))}</span><b>${iso.slice(8)}</b></button>`).join('');
  const list = which === 'counter' || which === 'messages' ? '' : which === 'day' ? `<div class="day-bar"><div class="week-strip" role="group" aria-label="Dias desta semana">${week}</div><div class="day-picker">${button('ship-day','','ChevronLeft','icon-btn secondary',shift(data.day || today,-1),'prev','aria-label="Dia anterior"')}<form id="ship-day-form"><label class="sr-only" for="ship-day">Dia</label><input type="date" id="ship-day" name="day" value="${data.day || today}" data-change="ship-day"></form>${button('ship-day','','ChevronRight','icon-btn secondary',shift(data.day || today,1),'next','aria-label="Dia seguinte"')}${data.day !== today ? button('ship-day','Hoje','','text-btn',today,'today') : ''}</div></div>` : '';
  const waiting = data.waiting?.length && ['day','undated'].includes(which) ? `<section class="page-section"><div class="section-heading"><h2>Prontas para marcar</h2><span class="dossier-section-count">${data.waiting.length}</span></div>${recordList(data.waiting,o => `<div class="record-row" data-testid="waiting-${html(o.id)}"><button class="record-main" data-act="go" data-value="encomendas/${html(o.id)}"><strong>${html(orderLabel(o))}</strong><small>${html([o.zone,o.address,o.due_date ? 'Prazo ' + day(o.due_date) : ''].filter(Boolean).join(' · '))}</small></button>${button('go','Marcar','CalendarDays','secondary','encomendas/' + o.id,'plan')}</div>`,'encomendas')}</section>` : '';
  const none = {day:['Truck','Dia livre','Não há entregas nem levantamentos marcados para este dia.'],mine:['CircleCheck','Sem paragens','Não tem entregas para hoje.'],ready:['Store','Nada à espera','Quando uma encomenda de levantamento fica completa, aparece aqui com código.'],
    forgotten:['CircleCheck','Nada esquecido','Todos os levantamentos estão dentro do prazo de guarda.'],failed:['CircleCheck','Sem decisões pendentes','Nenhuma entrega atingiu o máximo de tentativas.'],undated:['CalendarDays','Tudo marcado','Não há entregas à espera de data.'],history:['History','Sem histórico','As entregas terminadas ficam aqui.']}[which];
  const body = which === 'counter' ? counterView(app) : which === 'messages' ? messagesView(app) :
    data.items.length ? which === 'day' ? groups(app,data.items) : `<div class="ship-list${which === 'mine' ? ' is-mobile' : ''}">${data.items.map((s,index) => shipmentCard(app,s,{order:true,stop:which === 'mine' ? index + 1 : 0})).join('')}</div>` : waiting ? '' : empty(...none);
  const stops = which === 'mine' || which === 'day' ? data.items.filter(s => s.kind === 'delivery' && LIVE.includes(s.state) && s.address && (which === 'mine' || canAct(app,s))) : [];
  const away = data.savedAt ? note('amber','Sem ligação',`Está a ver as paragens guardadas às ${dateTime(data.savedAt)}. O que concluir fica guardado neste telemóvel.`) : '';
  const waitingSend = pending(app).filter(row => !row.error).length, sending = waitingSend && !data.savedAt ? note('blue',`${waitingSend} ${waitingSend === 1 ? 'entrega por enviar' : 'entregas por enviar'}`,'Seguem sozinhas assim que houver rede.',button('ship-sync','Enviar agora','RefreshCw','secondary')) : '';
  const route = which === 'mine' && stops.length ? `<div class="route-bar">${data.route ? `<p><strong>${data.route.km ? `${quantity(data.route.km)} km · ${data.route.minutes} min` : 'Ordenado por código postal'}</strong><small>${data.route.source === 'mapa' ? 'Percurso calculado com o trânsito habitual' : 'Sem mapa ligado, as paragens próximas ficam seguidas'}</small></p>` : ''}${stops.length > 1 && !data.savedAt ? button('ship-route','Otimizar rota','Route','secondary') : ''}<a class="btn primary" href="${html(routeLink(stops))}" target="_blank" rel="noreferrer" data-testid="ship-map">${icon('MapPin')}Abrir no mapa</a></div>` : '';
  const path = 'entregas' + (app.ui.params[0] && VIEWS[app.ui.params[0]] ? '/' + app.ui.params[0] : '');
  return pageHeading('Entregas',describe[which],'',{rail:tabs('Vistas de entregas',path,[['entregas','Plano do dia'],['entregas/minhas','As minhas'],['entregas/balcao','Balcão'],['entregas/levantar','Por levantar',counts.ready],['entregas/por-marcar','Por marcar',counts.undated],
    ['entregas/esquecidos','Esquecidos',counts.forgotten,'amber'],['entregas/falhadas','Falhadas',counts.failed,'red'],['entregas/avisos','Avisos'],['entregas/historico','Histórico']])}) + away + sending + list + route + body + (which === 'counter' || which === 'messages' ? '' : waiting);
}

// Google Maps aceita até dez paragens numa ligação: a última é o destino.
export function routeLink(stops) {
  const list = stops.slice(0,10).map(s => s.address), end = list.at(-1), via = list.slice(0,-1);
  return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(end) + (via.length ? '&waypoints=' + encodeURIComponent(via.join('|')) : '');
}
const actions = {
  async 'ship-route'(app,el) {
    const person = el.dataset.value, stops = app.shipments.items.filter(s => s.kind === 'delivery' && LIVE.includes(s.state) && (current(app) === 'mine' || (s.assignee_id || '') === person));
    const route = await api('/shipments/route',{method:'POST',body:{ids:stops.map(s => s.id)}});
    await app.reload();
    app.shipments.route = route; app.render();
    app.toast(route.source === 'mapa' ? `Rota com ${quantity(route.km)} km.` : 'Paragens ordenadas por código postal.');
  },
  'ship-way'(app,el) {
    const s = app.shipEdit = find(app,el.dataset.id);
    if (!s) return;
    const at = minutes => new Date(Date.now() + minutes * 60_000).toTimeString().slice(0,5);
    app.pop('Avisar que vai a caminho',form('ship-way-send',`<p class="state-caption"><b>${html(s.customer_name || s.number)}</b>${s.address ? ' · ' + html(s.address) : ''}</p>${field('eta','Hora prevista de chegada',at(30),'type="time" required')}<div class="chip-row">${[[15,'15 min'],[30,'30 min'],[45,'45 min'],[60,'1 hora']].map(([m,title]) => button('ship-eta',title,'','chip',at(m),String(m))).join('')}</div>`,'Preparar aviso'));
  },
  'ship-eta'(app,el) { const input = el.closest('form').elements.eta; input.value = el.dataset.value; input.dispatchEvent(new Event('change',{bubbles:true})); },
  async 'ship-sync'(app) { await app.syncOffline(); },
  'ship-forget'(app,el) { app.confirm({title:'Rever esta entrega?',text:'O que ficou guardado sem rede é descartado e volta a poder registar a entrega.',label:'Rever',run:() => { discard(el.dataset.id); return app.reload(); }}); },
  'ship-new'(app,el) {
    const {order,shipments = []} = app.orderDetail, kind = el.dataset.value;
    if (!canShip(app,order)) return;
    const used = {};
    for (const s of shipments) if (LIVE.includes(s.state)) for (const line of s.lines) used[line.line_id] = (used[line.line_id] || 0) + line.qty;
    const rows = order.items.filter(item => !item.shipping).map(item => {
      const max = Math.max(0,Math.round((item.qty - item.delivered_qty - (used[item.line_id] || 0)) * 1000) / 1000), here = Math.max(0,item.received_qty - item.delivered_qty - (used[item.line_id] || 0));
      return {id:item.line_id,name:item.name,max,value:max,hint:item.service ? `Até ${quantity(max)}` : `Até ${quantity(max)} · ${quantity(here)} já ${here === 1 ? 'recebida' : 'recebidas'}`};
    }).filter(row => row.max > 0);
    if (!rows.length) return app.toast('Todos os artigos já têm uma saída marcada.');
    app.shipDraft = {order,kind,rows};
    const base = {date:order.due_date >= app.clock.date ? order.due_date : '',from:order.delivery_from,to:order.delivery_to,assignee_id:order.assignee_id,collect_cents:null};
    app.pop(kind === 'delivery' ? 'Marcar entrega' : 'Marcar levantamento',form('ship-save',quantityLines(rows) + (kind === 'delivery' ? textField('address','Morada',order.delivery_address,500,true) : '') + schedule(app,base,kind,order),kind === 'delivery' ? 'Marcar entrega' : 'Marcar levantamento'),'wide-dialog');
  },
  'ship-check'(app,el) { const s = find(app,el.dataset.id); if (s) openCheck(app,s); },
  'ship-edit'(app,el) {
    const s = app.shipEdit = find(app,el.dataset.id);
    if (s) app.pop(`${noun(s)} ${s.number}`,form('ship-update',schedule(app,s,s.kind)),'wide-dialog');
  },
  async 'ship-state'(app,el) {
    const s = find(app,el.dataset.id), state = el.dataset.value;
    if (!s) return;
    if (state === 'cancelled') { app.shipEdit = s; return app.pop('Cancelar ' + noun(s).toLowerCase(),form('ship-cancel',textarea('reason','Motivo','',300) + '<p class="field-help">Os artigos continuam na encomenda e podem voltar a ser marcados.</p>','Cancelar ' + noun(s).toLowerCase())); }
    await post(s,'state',{state});
    await done(app,{out:'Saída registada.',ready:'Pronto a levantar.',preparing:'Em preparação.',scheduled:'Pronta para nova tentativa.'}[state]);
  },
  'ship-done'(app,el) {
    const s = app.shipEdit = find(app,el.dataset.id);
    if (!s) return;
    const due = owed(app,s), delivery = s.kind === 'delivery', rows = s.lines.map(line => ({id:line.line_id,name:line.name,max:line.qty,value:0}));
    app.shipRows = rows; app.shipRequest = uid();
    app.pop(delivery ? 'Confirmar entrega' : 'Confirmar levantamento',form('ship-finish',`<p class="state-caption"><b>${html(s.number)}</b> · ${html(s.customer_name || '')}</p>
      ${delivery ? '' : field('code','Código do cliente','','inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 algarismos (opcional)"')}
      <div class="form-grid">${textField('name','Quem recebeu',s.authorized || s.customer_name || '',120,true)}${textField('relation','Relação com o cliente','',80)}</div>
      ${due > 0 ? `<fieldset><legend>Pagamento</legend><p class="field-help">Falta receber ${euro(due)}.</p><div class="form-grid">${moneyField('paid','Valor cobrado agora (€)',delivery ? s.collect_cents || null : due)}${select('method','Meio',[['cash','Numerário'],['card','Cartão'],['mbway','MB Way'],['transfer','Transferência'],['other','Outro']],'cash')}</div>${delivery ? '' : checkbox('confirm_unpaid','Entregar mesmo que fique valor por pagar')}</fieldset>` : ''}
      <details class="other-details"><summary>O cliente recusou artigos ${icon('ChevronDown',16)}</summary>${quantityLines(rows,{name:'refused',label:'Recusado'})}${select('refused_action','O que acontece aos recusados',[['keep','Voltam e ficam por entregar'],['stock','Cancelar e ficar em stock'],['supplier','Cancelar e devolver ao fornecedor'],['loss','Cancelar por dano ou perda']],'keep')}</details>
      ${signatureBox()}<label>Fotografia (opcional)<input type="file" name="photo" accept="image/*" capture="environment" data-testid="input-photo"></label>`,delivery ? 'Confirmar entrega' : 'Confirmar levantamento'),'wide-dialog');
    bindSignature();
  },
  'sign-clear': () => document.getElementById('sign-pad')?.clear(),
  'ship-fail'(app,el) {
    const s = app.shipEdit = find(app,el.dataset.id);
    if (!s) return;
    const limit = app.session.tenant.business_rules?.max_attempts || 3, last = (s.attempts?.length || 0) + 1 >= limit;
    app.pop('Entrega não realizada',form('ship-failed',select('why','Motivo',[['Ninguém em casa','Ninguém em casa'],['Morada errada','Morada errada'],['Cliente pediu outro dia','Cliente pediu outro dia'],['Cliente recusou tudo','Cliente recusou tudo'],['Problema com a viatura','Problema com a viatura'],['','Outro']],'Ninguém em casa') + textField('detail','Pormenores','',200) +
      (last ? note('amber',`É a ${limit}.ª tentativa`,'A entrega fica à espera da decisão de um gestor.') : `<div class="form-grid">${field('date','Nova data','',`type="date" min="${app.clock.date}"`)}${field('start','Das','','type="time"')}${field('end','Às','','type="time"')}</div>`),'Registar tentativa'));
  },
  'ship-extend'(app,el) { const s = app.shipEdit = find(app,el.dataset.id); if (s) app.pop('Guardar mais dias',form('ship-extended',field('days','Dias a acrescentar',7,'type="number" min="1" max="90" required'),'Prolongar')); },
  async 'ship-code'(app,el) {
    const s = find(app,el.dataset.id);
    if (!s) return;
    app.pop('Código de levantamento',`<div class="code-card"><div id="ship-qr" class="code-qr" aria-hidden="true"></div><strong data-testid="pickup-code">${html(s.code)}</strong><p>${html(s.number)} · ${html(s.customer_name || '')}</p>${s.hold_until ? `<p class="field-help">Guardado até ${html(day(s.hold_until))}</p>` : ''}</div>`);
    const url = URL.createObjectURL(await blob(`/shipments/${encodeURIComponent(s.id)}/qr`)), box = document.getElementById('ship-qr');
    if (box) box.innerHTML = `<img src="${url}" alt="" width="180" height="180">`;
    setTimeout(() => URL.revokeObjectURL(url),60_000);
  },
  async 'ship-proof'(app,el) {
    const s = find(app,el.dataset.id);
    if (!s?.proof) return;
    app.pop('Prova de ' + noun(s).toLowerCase(),facts([['Recebido por',html(s.proof.name)],s.proof.relation && ['Relação',html(s.proof.relation)],['Quando',dateTime(s.proof.at)],['Registado por',html(s.proof.by)]]) +
      (s.proof.signature ? `<div class="sign-box is-saved"><svg viewBox="0 0 400 140" role="img" aria-label="Assinatura">${strokes(s.proof.signature)}</svg></div>` : '') + (s.proof.has_photo ? '<div id="ship-photo" class="proof-photo"></div>' : ''));
    if (s.proof.has_photo) {
      const url = URL.createObjectURL(await blob(`/shipments/${encodeURIComponent(s.id)}/photo`)), box = document.getElementById('ship-photo');
      if (box) box.innerHTML = `<img src="${url}" alt="Fotografia da entrega">`;
    }
  },
  async 'ship-move'(app,el) {
    const s = find(app,el.dataset.id), rows = app.shipments.items.filter(x => x.assignee_id === s.assignee_id && x.kind === 'delivery' && LIVE.includes(x.state)), from = rows.indexOf(s), to = from + (el.dataset.value === 'up' ? -1 : 1);
    if (to < 0 || to >= rows.length) return;
    rows.splice(to,0,...rows.splice(from,1));
    await api('/shipments/reorder',{method:'POST',body:{ids:rows.map(x => x.id)}});
    await app.reload();
  },
  'ship-day'(app,el) { app.shipDay = el.dataset.value; return app.reload(); },
  async 'message-mark'(app,el) { await api('/messages/' + encodeURIComponent(el.dataset.id),{method:'POST',body:{state:el.dataset.value}}); await app.reload(); app.toast(el.dataset.value === 'sent' ? 'Marcado como enviado.' : 'Aviso ignorado.'); }
};
// Entregar e falhar também funcionam sem rede; tudo o resto pede ligação.
const deliver = (app, s, path, body, label) => sendOrKeep(app,{id:s.id,path:`/shipments/${encodeURIComponent(s.id)}/${path}`,body:{expected_updated_at:s.updated_at,...body},label});
function keptNotice(app) { app.dismiss(); app.render(); app.toast('Sem rede. Ficou guardado e segue sozinho.'); }
const forms = {
  async 'ship-way-send'(app,el,data) {
    const s = app.shipEdit, saved = await post(s,'on-my-way',{eta:data.eta}), m = saved.message;
    await app.reload();
    app.pop('Aviso pronto',`<p class="message-text preserve-lines" data-testid="way-text">${html(m?.body || `Chegamos por volta das ${data.eta}.`)}</p>${contactLinks({phone:s.phone,email:m?.channel === 'email' ? m.to : s.email,subject:m?.subject || app.session.tenant.name,text:m?.body || ''},'way')}<p class="field-help">A hora fica registada. Toque para abrir a mensagem já escrita.</p>`);
  },
  async 'ship-save'(app,el,data) {
    const {order,kind,rows} = app.shipDraft, lines = readQuantities(rows,data).map(({id,qty}) => ({line_id:id,qty}));
    if (!lines.length) throw new Error('Indique pelo menos um artigo.');
    const saved = await api(`/orders/${encodeURIComponent(order.id)}/shipments`,{method:'POST',body:{kind,lines,...slotBody(data),assignee_id:data.assignee_id || null,vehicle:data.vehicle || '',authorized:data.authorized || '',address:data.address || '',instructions:data.instructions,collect_cents:cents(data.collect || '','Cobrar na entrega') || 0,expected_updated_at:order.updated_at}});
    await done(app,kind === 'delivery' ? 'Entrega marcada.' : 'Levantamento marcado.',saved);
  },
  async 'ship-update'(app,el,data) {
    const s = app.shipEdit;
    const saved = await api('/shipments/' + encodeURIComponent(s.id),{method:'PATCH',body:{...slotBody(data),assignee_id:data.assignee_id || null,instructions:data.instructions,...(s.kind === 'delivery' ? {vehicle:data.vehicle,collect_cents:cents(data.collect,'Cobrar na entrega') || 0} : {authorized:data.authorized}),expected_updated_at:s.updated_at}});
    await done(app,s.kind === 'delivery' ? 'Entrega atualizada.' : 'Levantamento atualizado.',saved);
  },
  async 'ship-cancel'(app,el,data) { if (!data.reason.trim()) throw new Error('Indique o motivo.'); await post(app.shipEdit,'state',{state:'cancelled',reason:data.reason}); await done(app,noun(app.shipEdit) + (app.shipEdit.kind === 'delivery' ? ' cancelada.' : ' cancelado.')); },
  async 'ship-finish'(app,el,data) {
    const s = app.shipEdit, refused = readQuantities(app.shipRows,data,'refused').map(({id,qty}) => ({line_id:id,qty,action:data.refused_action}));
    const {sent,result} = await deliver(app,s,'done',{name:data.name,relation:data.relation || '',signature:data.signature || '',photo:await shrinkPhoto(el.elements.photo.files[0]),refused,paid_cents:cents(data.paid || '','Valor cobrado') || 0,method:data.method || 'cash',code:(data.code || '').trim(),confirm_unpaid:data.confirm_unpaid === 'on',request_id:app.shipRequest},s.kind === 'delivery' ? 'Entrega guardada' : 'Levantamento guardado');
    if (!sent) return keptNotice(app);
    await done(app,s.kind === 'delivery' ? 'Entrega confirmada.' : 'Levantamento confirmado.' ,{warnings:result.outstanding_cents > 0 ? [`Falta receber ${euro(result.outstanding_cents)}.`] : []});
  },
  async 'ship-failed'(app,el,data) {
    const reason = [data.why,data.detail.trim()].filter(Boolean).join(': ');
    if (!reason) throw new Error('Indique o motivo.');
    const {sent,result} = await deliver(app,app.shipEdit,'fail',{reason,...slotBody(data)},'Tentativa guardada');
    if (!sent) return keptNotice(app);
    await done(app,result.needs_decision ? 'Tentativa registada. Um gestor vai decidir.' : 'Tentativa registada.');
  },
  async 'ship-extended'(app,el,data) { await post(app.shipEdit,'extend',{days:Number(data.days)}); await done(app,'Prazo prolongado.'); },
  'ship-day-form': () => {},
  async 'counter-search'(app,el,data) { const q = data.q.trim(); app.counter = {q,items:(await api('/counter' + query({q}))).items}; app.render(); }
};
export default {
  async load(app, isCurrent) {
    const which = current(app);
    if (which === 'counter') { app.counter ||= {q:'',items:null}; if (app.counter.q) app.counter.items = (await api('/counter' + query({q:app.counter.q}))).items; }
    const messages = which === 'messages' ? await api('/messages') : null;
    let data;
    try { data = await api('/shipments' + query({view:['mine','counter','messages'].includes(which) ? 'day' : which,day:which === 'day' ? app.shipDay : '',mine:which === 'mine' ? 'true' : ''}));
      if (which === 'mine') remember(app,data);
    } catch (error) {
      const saved = error.status === 0 && which === 'mine' && recall(app);
      if (!saved) throw error;
      data = {...saved.data,savedAt:saved.at};
    }
    if (isCurrent()) { app.shipments = data; if (messages) app.messages = messages; }
  },
  view, actions, forms,
  changes: {'ship-day'(app,el) { if (el.value) { app.shipDay = el.value; return app.reload(); } }}
};
