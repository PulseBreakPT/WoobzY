// Área do cliente: a mesma página serve a ligação pública e a pré-visualização feita pela equipa.
import {html, icon} from './ui.js';
import {localDate, money, quantity} from './model.js';

const euro = value => money((Number(value) || 0) / 100);
const btn = (act, title, symbol, value = '', style = 'secondary', extra = '') => `<button type="button" class="btn ${style}" data-client="${act}" data-value="${html(value)}" data-testid="client-${act}-${html(value)}" ${extra}>${icon(symbol)}${title}</button>`;
const STATE = {draft:['À espera da sua resposta','amber'],converted:['Aceite','green'],expired:['Fora de validade','red'],cancelled:['Anulado','neutral']};
const badge = (text, tone) => `<span class="badge ${tone}"><i></i>${html(text)}</span>`;

const acceptForm = (id, version) => `<form class="client-form" data-client-form="accept" data-ref="${html(id)}" data-version="${html(version)}"><h3>Aceitar esta proposta</h3><p>Ao aceitar, a encomenda fica feita com estes artigos e este valor.</p>
  <label>O seu nome<input name="name" maxlength="120" autocomplete="name" required data-testid="client-name"></label><p class="form-error" role="alert"></p><button class="btn primary" type="submit" data-testid="client-accept">${icon('Check')}Aceitar e encomendar</button></form>`;
const reviewForm = id => `<form class="client-form" data-client-form="review" data-ref="${html(id)}"><fieldset class="stars"><legend>Como correu?</legend>${[1,2,3,4,5].map(n => `<label><input type="radio" name="score" value="${n}" required><span aria-hidden="true">${icon('Star',30)}</span><span class="sr-only">${n} de 5</span></label>`).join('')}</fieldset>
  <label>Quer dizer mais alguma coisa? (opcional)<textarea name="comment" rows="2" maxlength="600"></textarea></label><p class="form-error" role="alert"></p><button class="btn primary" type="submit" data-testid="client-review-send">${icon('Send')}Enviar avaliação</button></form>`;

function quoteView(d) {
  const [state,tone] = STATE[d.state] || STATE.draft;
  return `<section class="page-section"><div class="section-heading"><h2>${html(d.title)}</h2>${badge(state,tone)}</div>
    <div class="record-list">${d.items.map(i => `<div class="record-row"><span class="record-main"><strong>${html(i.name)}</strong><small>${quantity(i.qty)} × ${money(i.unit_price)}${i.discount_pct ? ` · desconto ${quantity(i.discount_pct)}%` : ''}</small></span><b>${money(i.qty * i.unit_price * (1 - i.discount_pct / 100))}</b></div>`).join('')}</div>
    <div class="quote-total"><span>Total${d.discount_pct ? ` com ${quantity(d.discount_pct)}% de desconto` : ''}</span><strong>${euro(d.total_cents)}</strong></div>
    <p class="field-help">${d.valid_until ? `Válido até ${localDate(d.valid_until)}.` : ''} ${d.due_date ? `Prazo previsto: ${localDate(d.due_date)}.` : ''}</p>
    <div>${btn('pdf','Descarregar PDF','Download',d.id)}</div></section>
    ${d.state === 'draft' ? `<section class="page-section">${acceptForm(d.id,d.version)}</section>` : d.order_number ? `<section class="page-section client-thanks">${icon('CircleCheck',26)}<div><h2>Proposta aceite</h2><p>A encomenda ${html(d.order_number)} está registada.</p></div></section>` : d.state === 'expired' ? '<p class="field-help">Esta proposta já passou da validade. Contacte-nos para a renovar.</p>' : ''}`;
}
function orderCard(o, open) {
  return `<article class="client-order" data-testid="client-order-${html(o.number)}"><header><div><strong>${html(o.number)}</strong><small>${localDate(o.created_at)}${o.due_date && !o.done && !o.cancelled ? ` · prevista para ${localDate(o.due_date)}` : ''}</small></div>${badge(o.cancelled ? 'Cancelada' : o.status,o.cancelled ? 'neutral' : o.tone)}<b>${euro(o.total_cents)}</b></header>
    <ul>${o.items.map(i => `<li><span>${html(i.name)}</span><span>${i.delivered && i.delivered < i.qty ? `${quantity(i.delivered)} de ` : ''}${quantity(i.qty)}</span></li>`).join('')}</ul>
    ${o.outstanding_cents && !o.cancelled ? `<p class="due-late">Falta pagar ${euro(o.outstanding_cents)}</p>` : ''}${o.score ? `<p class="stars-shown" aria-label="Avaliou com ${o.score} de 5">${icon('Star',16).repeat(o.score)}</p>` : ''}
    <div class="heading-actions">${o.can_repeat ? btn('repeat','Pedir outra vez','RefreshCw',o.id) : ''}${o.can_review ? btn('open-review','Avaliar','Star',o.id) : ''}${btn('pdf','PDF','Download',o.id,'text-btn')}</div>${open === o.id ? reviewForm(o.id) : ''}</article>`;
}
function customerView(d, ui) {
  const tiles = [d.outstanding_cents ? ['Por pagar',euro(d.outstanding_cents)] : null,d.credit_cents ? ['Crédito a seu favor',euro(d.credit_cents)] : null,d.points !== null ? ['Pontos',`${quantity(d.points)}<small>valem ${euro(d.points_value_cents)}</small>`] : null].filter(Boolean);
  return (tiles.length ? `<dl class="flow-facts">${tiles.map(([k,v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '') +
    d.quotes.map(q => `<section class="page-section"><div class="section-heading"><h2>Proposta ${html(q.number)}</h2>${badge(...STATE.draft)}</div><p>${html(q.title)}</p><div class="quote-total"><span>${q.valid_until ? 'Válida até ' + localDate(q.valid_until) : 'Total'}</span><strong>${euro(q.total_cents)}</strong></div><div class="heading-actions">${btn('open-accept','Responder','Check',q.id,'primary')}${btn('pdf','Ver em PDF','Download',q.id)}</div>${ui.open === q.id ? acceptForm(q.id,q.version) : ''}</section>`).join('') +
    `<section class="client-orders"><h2>As suas encomendas</h2>${d.orders.length ? d.orders.map(o => orderCard(o,ui.open)).join('') : '<p>Ainda não tem encomendas.</p>'}</section>`;
}
// `call(corpo)` executa a ação, `load()` devolve os dados e `pdf(id)` descarrega.
export function mountClientArea(host, {load,call,pdf,onData}) {
  const ui = {data:null,open:'',message:'',error:'',keys:{}};
  const paint = () => {
    const d = ui.data;
    host.innerHTML = `<div class="client-area">${ui.message ? `<p class="client-message" role="status" data-testid="client-message">${icon('CircleCheck')}${html(ui.message)}</p>` : ''}${ui.error ? `<p class="form-error" role="alert">${html(ui.error)}</p>` : ''}${d ? d.kind === 'quote' ? quoteView(d) : customerView(d,ui) : ui.error ? '' : '<p role="status">A carregar…</p>'}</div>`;
  };
  const refresh = async () => { try { ui.data = await load(); onData?.(ui.data); } catch (error) { ui.error = error.message; } paint(); };
  const run = async (body, text) => { const result = await call(body); ui.open = ''; ui.error = ''; ui.message = text(result); await refresh(); host.querySelector('.client-message')?.scrollIntoView({block:'nearest'}); };
  host.addEventListener('click',async event => {
    const el = event.target.closest('[data-client]');
    if (!el) return;
    event.stopPropagation();
    const {client:act,value} = el.dataset;
    if (act === 'open-review' || act === 'open-accept') { ui.open = ui.open === value ? '' : value; ui.message = ''; paint(); host.querySelector('.client-form input')?.focus({preventScroll:true}); return; }
    el.disabled = true;
    try {
      if (act === 'pdf') await pdf(value);
      if (act === 'repeat') await run({action:'repeat',ref_id:value,request_id:ui.keys[value] ||= crypto.randomUUID()},r => { delete ui.keys[value]; return `Pedido ${r.number} registado: ${euro(r.total_cents)}. Vamos confirmar o prazo.${r.skipped.length ? ` Já não temos: ${r.skipped.join(', ')}.` : ''}`; });
    } catch (error) { ui.error = error.message; paint(); }
    finally { el.disabled = false; }
  });
  host.addEventListener('submit',async event => {
    const form = event.target, kind = form.dataset.clientForm;
    if (!kind) return;
    event.preventDefault(); event.stopPropagation();
    if (form.getAttribute('aria-busy') === 'true') return;
    form.setAttribute('aria-busy','true');
    const data = Object.fromEntries(new FormData(form));
    try {
      if (kind === 'accept') await run({action:'accept',ref_id:form.dataset.ref,version:form.dataset.version,name:data.name},r => `Obrigado. A encomenda ${r.number} está registada.`);
      else await run({action:'review',ref_id:form.dataset.ref,score:Number(data.score),comment:data.comment},() => 'Obrigado pela sua avaliação.');
    } catch (error) { form.querySelector('.form-error').textContent = error.message; form.removeAttribute('aria-busy'); }
  });
  paint(); refresh();
}
