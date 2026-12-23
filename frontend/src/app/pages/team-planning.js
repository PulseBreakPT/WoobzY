// Ausências, carga, competências, indicadores e passagem de turno.
import {api} from '../api.js';
import {badge, button, field, html, select} from '../ui.js';
import {dateTime, quantity} from '../model.js';
import {checkbox, form, recordList, textarea} from './shared.js';
import {decimal, readRepeat, repeat} from './kit.js';

const DAYS = ['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'];
export const SKILLS = {comprar:'Compras',preparar:'Preparação',entregar:'Entregas',atender:'Balcão'};
const others = (app, id) => (app.members || []).filter(m => m.user_id !== id).map(m => [m.user_id,m.name]);
export function awayToday(app, m) { const today = app.clock?.date || ''; return (m.absences || []).find(a => a.from <= today && a.to >= today); }
export function metricsSection(app) {
  const rows = app.teamMetrics?.items || [];
  if (!rows.length) return '';
  return `<section class="page-section" data-testid="team-metrics"><div class="section-heading"><h2>Últimos ${app.teamMetrics.days} dias</h2></div><div class="metric-table-frame"><table class="metric-table"><thead><tr><th>Pessoa</th><th>Em aberto</th><th>Carga</th><th>Concluídas</th><th>Fora do prazo</th><th>Dias, em média</th><th>Entregas feitas</th></tr></thead><tbody>${rows.map(r => `<tr><th scope="row">${html(r.name)}${r.absent ? ' ' + badge('Ausente','amber') : ''}</th><td>${r.open}</td><td class="${r.max_load && r.load > r.max_load ? 'due-late' : ''}">${quantity(r.load)}${r.max_load ? ` / ${r.max_load}` : ''}</td><td>${r.done}</td><td class="${r.late ? 'due-late' : ''}">${r.late}</td><td>${r.average_days === null ? '—' : quantity(r.average_days)}</td><td>${r.deliveries}</td></tr>`).join('')}</tbody></table></div></section>`;
}
export function handoverSection(app) {
  const rows = app.handovers || [], me = app.session?.user?.user_id;
  if (!app.can('order:update') && !rows.length) return '';
  return `<section class="page-section" data-testid="team-handovers"><div class="section-heading"><h2>Passagem de turno</h2>${app.can('order:update') && (app.members || []).length > 1 ? button('handover-new','Passar turno','ArrowUpRight','secondary') : ''}</div>${recordList(rows.slice(0,8),h => `<div class="record-row" data-testid="handover-${html(h.id)}"><span class="record-main"><strong>${html(h.from_name)} → ${html(h.to_name)}</strong>${h.note ? `<span class="preserve-lines">${html(h.note)}</span>` : ''}<small>${html([h.orders?.length ? h.orders.map(o => o.number).join(', ') : '',dateTime(h.created_at)].filter(Boolean).join(' · '))}</small></span>${h.confirmed_at ? badge('Confirmada','green') : h.to_id === me ? button('handover-confirm','Confirmar que recebi','Check','primary',h.id) : badge('Por confirmar','amber')}</div>`,'passagens de turno',{symbol:'Users',text:'Deixe encomendas e recados a quem entra a seguir.'})}</section>`;
}
export const planningActions = {
  'member-plan'(app,el) {
    const m = app.planMember = app.member(el.dataset.id);
    app.pop('Disponibilidade de ' + m.name,form('member-plan-save',repeat('absences','Férias e ausências',[{key:'start',label:'De',type:'date'},{key:'end',label:'Até',type:'date'},{key:'substitute_id',label:'Substituto',type:'select',options:() => [['','Escolher depois'],...others(app,m.user_id)]}],(m.absences || []).map(a => ({start:a.from,end:a.to,substitute_id:a.substitute_id || ''})),{add:'Adicionar ausência',help:'Durante a ausência, as novas encomendas vão para o substituto.'}) +
      checkbox('move_open','Se já está ausente, passar também as encomendas abertas') + `<fieldset class="notification-options"><legend>Dias de trabalho</legend>${DAYS.map((name,i) => checkbox('day_' + i,name,(m.workdays || []).includes(i))).join('')}</fieldset><p class="field-help">Nenhum dia marcado significa todos os dias.</p>
      <fieldset class="notification-options"><legend>Trabalha em</legend>${Object.entries(SKILLS).map(([key,name]) => checkbox('skill_' + key,name,(m.skills || []).includes(key))).join('')}</fieldset>${field('max_load','Carga máxima (encomendas ponderadas pela urgência)',m.max_load || '','type="number" min="1" max="10000" placeholder="Sem limite"')}`),'wide-dialog');
  },
  'member-handover'(app,el) {
    const m = app.planMember = app.member(el.dataset.id), rest = others(app,m.user_id);
    if (!rest.length) return app.toast('Não há outra pessoa na equipa.');
    app.pop('Passar todas as encomendas',form('member-handover-save',`<p>As encomendas abertas, tarefas e entregas marcadas de <strong>${html(m.name)}</strong> mudam de responsável.</p>` + select('to_id','Passar para',rest,rest[0][0]),'Passar encomendas'));
  },
  async 'handover-new'(app) {
    const me = app.session.user.user_id, rest = others(app,me), {items} = await api('/orders?period=open&limit=50&assignee=' + encodeURIComponent(me));
    app.handoverOrders = items;
    app.pop('Passar turno',form('handover-save',select('to_id','Quem entra a seguir',rest,rest[0]?.[0]) + textarea('note','O que é preciso saber','',2000) + (items.length ? `<fieldset class="notification-options"><legend>Encomendas que ficam com a pessoa</legend>${items.map((o,i) => checkbox('order_' + i,`${o.number} · ${o.title}`)).join('')}</fieldset>` : '') + '<p class="field-help">As encomendas só mudam de responsável quando a pessoa confirmar.</p>','Passar turno'),'wide-dialog');
  },
  async 'handover-confirm'(app,el) { const r = await api(`/handovers/${encodeURIComponent(el.dataset.value)}/confirm`,{method:'POST',body:{}}); await app.reload(); app.toast(r.moved ? `Turno recebido. ${r.moved} ${r.moved === 1 ? 'encomenda' : 'encomendas'} contigo.` : 'Turno recebido.'); }
};
export const planningForms = {
  async 'member-plan-save'(app,el,data) {
    const absences = readRepeat(el,'absences',data).filter(a => a.start || a.end).map(a => ({...a,substitute_id:a.substitute_id || null}));
    if (absences.some(a => !a.start || !a.end)) throw new Error('Indique o início e o fim de cada ausência.');
    const r = await api(`/team/members/${encodeURIComponent(app.planMember.user_id)}/availability`,{method:'PUT',body:{absences,workdays:DAYS.map((_,i) => i).filter(i => data['day_' + i] === 'on'),skills:Object.keys(SKILLS).filter(key => data['skill_' + key] === 'on'),max_load:decimal(data.max_load,'Carga'),move_open:data.move_open === 'on'}});
    app.dismiss(); await app.reload(); app.toast(r.moved ? `Disponibilidade guardada. ${r.moved} encomendas passaram para o substituto.` : 'Disponibilidade guardada.');
  },
  async 'member-handover-save'(app,el,data) { const r = await api(`/team/members/${encodeURIComponent(app.planMember.user_id)}/handover`,{method:'POST',body:{to_id:data.to_id}}); app.dismiss(); await app.reload(); app.toast(r.moved === 1 ? '1 encomenda mudou de responsável.' : `${r.moved} encomendas mudaram de responsável.`); },
  async 'handover-save'(app,el,data) { await api('/handovers',{method:'POST',body:{to_id:data.to_id,note:data.note,order_ids:app.handoverOrders.filter((_,i) => data['order_' + i] === 'on').map(o => o.id)}}); app.dismiss(); await app.reload(); app.toast('Passagem de turno registada.'); }
};
