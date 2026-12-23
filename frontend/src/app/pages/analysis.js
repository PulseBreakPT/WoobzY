// Análise: perguntar por palavras, comparar períodos e montar automatizações.
import {api, query} from '../api.js';
import {badge, button, empty, glyph, html, icon, pageHeading, select} from '../ui.js';
import {dateTime, quantity} from '../model.js';
import {checkbox, form, recordList, textField} from './shared.js';
import {cents, day, euro, moneyField, readRepeat, repeat, tabs} from './kit.js';

const VIEWS = {'':'ask',comparar:'compare',automatizacoes:'automations'};
const NOTES = {ask:'Escreva a pergunta como a diria a um colega. A resposta sai dos seus registos.',compare:'Este período ao lado do anterior, com a mesma duração.',automations:'Quando acontece isto, o Cais faz aquilo.'};
const current = app => VIEWS[app.ui.params[0] || ''] || 'ask';

function askView(app) {
  const a = app.ask ||= {q:'',answer:null}, r = a.answer;
  const examples = r?.examples?.length ? r.examples : ['Quem me deve dinheiro?','Encomendas atrasadas acima de 500 €','O que vendi mais este mês?','Que artigos vão acabar?','Clientes que deixaram de comprar'];
  return `<form id="ask-form" class="ask-box" data-testid="ask-form"><label class="sr-only" for="ask-q">Pergunta</label><span>${icon('Sparkles',22)}<input id="ask-q" name="q" value="${html(a.q)}" maxlength="200" minlength="3" required autocomplete="off" placeholder="Quem me deve dinheiro?" autofocus></span><button class="btn primary" type="submit" data-testid="ask-submit">${icon('Search')}Perguntar</button><p class="form-error" role="alert"></p></form>
    ${!r || !r.understood ? `${r ? `<p class="ask-answer" role="status">${html(r.answer)}</p>` : ''}<section class="ask-examples" aria-labelledby="ask-examples"><h2 id="ask-examples">Perguntas para começar</h2><div>${examples.map(x => button('ask-example',x,'Search','',x)).join('')}</div></section>` : `<section class="page-section ask-result" data-testid="ask-result"><p class="ask-answer" role="status">${html(r.answer)}</p>${r.read?.length ? `<p class="ask-read"><span>Percebi:</span>${r.read.map(x => badge(x,'neutral',false)).join('')}</p>` : ''}
      ${r.rows.length ? `<div class="table-frame"><table class="data-table stackable"><thead><tr>${r.columns.map(c => `<th>${html(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.map(row => `<tr>${row.cells.map((c,i) => i ? `<td data-label="${html(r.columns[i])}">${html(c)}</td>` : `<th scope="row">${row.to ? `<a href="#${html(row.to)}">${html(c)}</a>` : html(c)}</th>`).join('')}</tr>`).join('')}</tbody></table></div>${r.more ? `<p class="field-help">E mais ${r.more}.</p>` : ''}` : ''}</section>
      <div class="chip-row">${examples.map(x => button('ask-example',x,'','chip',x)).join('')}</div>`}
    <p class="field-help">Conhece encomendas, dívidas, vendas, stock, clientes e reclamações. Não usa serviços externos: nada sai do Cais.</p>`;
}

const PERIODS = [['7','7 dias'],['30','30 dias'],['90','90 dias'],['month','Este mês'],['year','Este ano'],['custom','Escolher']];
const METRICS = [['sales_cents','Vendas',euro,1],['orders','Encomendas',quantity,1],['average_cents','Valor médio',euro,1],['margin_pct','Margem',v => quantity(v) + '%',1],['days_to_finish','Dias até concluir',quantity,-1],['on_time_pct','Entregues a tempo',v => v + '%',1],['customers','Clientes que compraram',quantity,1]];
// `good` diz em que sentido melhora: menos dias até concluir é bom.
export function changeBadge(change, good) {
  if (change === null || change === undefined) return '<small>Sem comparação</small>';
  const tone = change === 0 ? 'neutral' : change * good > 0 ? 'green' : 'red';
  return `<span class="delta ${tone}">${change > 0 ? '▲' : change < 0 ? '▼' : '='} ${quantity(Math.abs(change) >= 10 ? Math.round(Math.abs(change)) : Math.abs(change))}%<span class="sr-only"> ${change > 0 ? 'mais' : change < 0 ? 'menos' : 'igual'} do que antes</span></span>`;
}
function compareView(app, d) {
  const f = app.compare ||= {period:'30'}, top = Math.max(1,...d.series.flatMap(s => [s.now_cents,s.before_cents])), span = ([a,b]) => `${day(a)} a ${day(b)}`;
  return `<div class="compare-bar"><div class="segments" role="group" aria-label="Período">${PERIODS.map(([key,title]) => button('compare-period',title,'','segment' + (key === f.period ? ' active' : ''),key,'',`aria-pressed="${key === f.period}"`)).join('')}</div>
    ${f.period === 'custom' ? `<form id="compare-dates" class="compare-dates"><label>De<input type="date" name="start" value="${html(f.start || '')}" required></label><label>Até<input type="date" name="end" value="${html(f.end || '')}" required></label><button class="btn secondary" type="submit">${icon('Check')}Comparar</button><p class="form-error" role="alert"></p></form>` : ''}</div>
    <dl class="metric-tiles">${METRICS.filter(([key]) => d.now[key] !== undefined && !(key === 'margin_pct' && d.now[key] === null && d.then[key] === null)).map(([key,title,show,good]) => `<div data-testid="metric-${key}"><dt>${title}</dt><dd><strong>${d.now[key] === null ? '—' : show(d.now[key])}</strong>${changeBadge(d.change[key],good)}<small>antes ${d.then[key] === null ? '—' : show(d.then[key])}</small></dd></div>`).join('')}</dl>
    <section class="page-section"><div class="section-heading"><h2>Vendas ao longo do período</h2><p class="chart-key"><span class="is-now"><i></i>${span(d.current)}</span><span class="is-then"><i></i>${span(d.before)}</span></p></div>
      <div class="pair-chart" style="--n:${d.series.length}" role="list" aria-label="Vendas em cada parte do período">${d.series.map(s => `<div role="listitem" tabindex="0" aria-label="${day(s.from)}${s.to !== s.from ? ' a ' + day(s.to) : ''}: ${euro(s.now_cents)}, antes ${euro(s.before_cents)}"><span class="pair-bars" aria-hidden="true"><i class="is-then" style="--h:${(s.before_cents / top * 100).toFixed(1)}%"></i><i class="is-now" style="--h:${(s.now_cents / top * 100).toFixed(1)}%"></i></span><small aria-hidden="true">${s.from.slice(8)}/${s.from.slice(5,7)}</small><span class="pair-tip" aria-hidden="true"><b>${day(s.from)}${s.to !== s.from ? ' a ' + day(s.to) : ''}</b>Agora ${euro(s.now_cents)}<br>Antes ${euro(s.before_cents)}</span></div>`).join('')}</div>
      <p class="chart-scale">Barra mais alta: ${euro(top === 1 ? 0 : top)}</p></section>
    ${d.products.length ? `<section class="page-section"><div class="section-heading"><h2>Artigos que mais mudaram</h2></div><div class="table-frame"><table class="data-table stackable"><thead><tr><th>Artigo</th><th>Agora</th><th>Antes</th><th>Diferença</th></tr></thead><tbody>${d.products.map(p => { const gap = p.cents[0] - p.cents[1]; return `<tr><th scope="row">${html(p.name)}</th><td data-label="Agora">${euro(p.cents[0])}<small>${quantity(p.qty[0])} un.</small></td><td data-label="Antes">${euro(p.cents[1])}<small>${quantity(p.qty[1])} un.</small></td><td data-label="Diferença"><span class="delta ${gap > 0 ? 'green' : gap < 0 ? 'red' : 'neutral'}">${gap > 0 ? '▲' : gap < 0 ? '▼' : '='} ${euro(Math.abs(gap))}</span></td></tr>`; }).join('')}</tbody></table></div></section>` : ''}`;
}

const TRIGGERS = [['created','É criada uma encomenda'],['status','Uma encomenda muda para o estado…'],['ready','Um levantamento fica pronto'],['delivered','Tudo foi entregue'],['payment','Entra um pagamento'],['review_low','O cliente dá uma avaliação baixa'],['case','É aberta uma reclamação'],['late','Uma encomenda passa do prazo']];
const KINDS = [['task','Criar tarefa'],['notify','Avisar pessoa'],['message','Preparar mensagem ao cliente'],['priority','Passar a prioridade máxima']];
const RECIPES = [
  {name:'Ligar ao cliente depois da entrega',trigger:'delivered',actions:[{kind:'task',text:'Ligar a {cliente}: correu bem a {numero}?',days:3}]},
  {name:'Encomenda grande: avisar o gestor',trigger:'created',min_total_cents:100000,actions:[{kind:'notify',text:'{cliente} encomendou {total} ({numero})',days:0}]},
  {name:'Avaliação baixa: ligar no próprio dia',trigger:'review_low',actions:[{kind:'task',text:'Ligar hoje a {cliente} sobre a {numero}',days:0},{kind:'priority',text:'',days:0}]}];
const title = (rows, key) => rows.find(r => r[0] === key)?.[1] || key;
export function sentence(app, a) {
  const when = a.trigger === 'status' ? `Uma encomenda muda para «${app.session.tenant.statuses.find(s => s.id === a.status_id)?.name || 'estado removido'}»` : title(TRIGGERS,a.trigger);
  const only = [a.min_total_cents ? `a partir de ${euro(a.min_total_cents)}` : '',a.modality === 'delivery' ? 'com entrega' : a.modality === 'pickup' ? 'para levantar' : ''].filter(Boolean).join(', ');
  return {when:when + (only ? ` (${only})` : ''),then:a.actions.map(x => `${title(KINDS,x.kind)}${x.text ? `: ${x.text}` : ''}${x.kind === 'task' && x.days ? ` · em ${x.days} ${x.days === 1 ? 'dia' : 'dias'}` : ''}`)};
}
function automationsView(app, d) {
  return (d.items.length ? `<div class="card-list is-wide">${d.items.map(a => { const s = sentence(app,a); return `<article class="flow-card rule-card" data-off="${!a.active}" data-testid="automation-${html(a.id)}"><header><div><strong>${html(a.name)}</strong><small>${a.runs ? `Já correu ${a.runs} ${a.runs === 1 ? 'vez' : 'vezes'}, a última ${dateTime(a.last_run)}` : 'Ainda não correu'}</small></div>${badge(a.active ? 'Ligada' : 'Desligada',a.active ? 'green' : 'neutral')}</header>
      <div class="rule-flow"><p><small>Quando</small>${html(s.when)}</p>${icon('ArrowRight',18)}<ol>${s.then.map(x => `<li>${html(x)}</li>`).join('')}</ol></div><footer>${button('automation-edit','Editar','SquarePen','secondary','',a.id)}${button('automation-toggle',a.active ? 'Desligar' : 'Ligar',a.active ? 'X' : 'Check','text-btn','',a.id)}${glyph('automation-delete','Eliminar automatização','Trash2','',a.id)}</footer></article>`; }).join('')}</div>` : empty('Zap','Sem automatizações','Comece por um dos exemplos ou crie a sua.')) +
    `<section class="page-section"><div class="section-heading"><h2>Começar por um exemplo</h2></div><div class="chip-row">${RECIPES.map((r,i) => button('automation-new',r.name,'Plus','chip',String(i))).join('')}</div></section>`;
}
function automationForm(app, a) {
  app.automationEdit = a;
  app.pop(a.id ? 'Editar automatização' : 'Nova automatização',form('automation-save',`${textField('name','Nome',a.name,80,true)}
    <fieldset><legend>Quando</legend><div class="form-grid">${select('trigger','Acontece isto',TRIGGERS,a.trigger || 'created','data-change="automation-trigger"')}<div data-status ${a.trigger === 'status' ? '' : 'hidden'}>${select('status_id','Estado',app.session.tenant.statuses.map(s => [s.id,s.name]),a.status_id || '')}</div></div></fieldset>
    <fieldset><legend>Só se</legend><div class="form-grid">${moneyField('min_total','O total for pelo menos (€)',a.min_total_cents ?? null)}${select('modality','A encomenda for',[['','Qualquer'],['delivery','Para entrega'],['pickup','Para levantar']],a.modality || '')}</div></fieldset>
    ${repeat('auto','Então',[{key:'kind',label:'Fazer',type:'select',options:() => KINDS},{key:'text',label:'Texto',max:400,placeholder:'Ligar a {cliente}'},{key:'days',label:'Daqui a (dias)',type:'number'},{key:'user_id',label:'Pessoa',type:'select',options:() => [['','Quem tem a encomenda'],...(app.members || []).map(m => [m.user_id,m.name])]}],a.actions?.length ? a.actions : [{kind:'task',text:'',days:0}],{add:'Juntar outra ação',limit:5,help:'No texto pode usar {numero}, {cliente} e {total}.'})}
    ${checkbox('active','Automatização ligada',a.active !== false)}`),'wide-dialog');
}
const body = ({name,trigger,status_id,min_total_cents,modality,actions,active}) => ({name,trigger,status_id:status_id || null,min_total_cents:min_total_cents ?? null,modality:modality || '',actions,active});
const ask = async (app, q) => { app.ask = {q,answer:await api('/ask' + query({q}))}; app.render(); document.getElementById('ask-q')?.focus({preventScroll:true}); };
export default {
  async load(app,isCurrent) {
    const which = current(app);
    const data = which === 'compare' ? await api('/analysis/compare' + query(app.compare?.period === 'custom' && !app.compare.end ? {period:'30'} : app.compare || {period:'30'})) : which === 'automations' ? await api('/automations') : {};
    if (isCurrent()) app.analysis = {which,data};
  },
  view(app) {
    const which = current(app), d = app.analysis?.which === which ? app.analysis.data : null, path = 'analise' + (app.ui.params[0] ? '/' + app.ui.params[0] : ''), admin = app.can('settings:manage');
    const head = pageHeading('Análise',NOTES[which],which === 'automations' ? button('automation-new','Automatizar','Plus','primary') : '',{rail:tabs('Vistas de análise',path,[['analise','Perguntar'],['analise/comparar','Comparar períodos'],admin && ['analise/automatizacoes','Automatizações']])});
    return d ? head + {ask:askView,compare:compareView,automations:automationsView}[which](app,d) : head;
  },
  actions: {
    'ask-example':(app,el) => ask(app,el.dataset.value),
    'compare-period'(app,el) { app.compare = {...app.compare,period:el.dataset.value}; return el.dataset.value === 'custom' && !app.compare.end ? app.render() : app.reload(); },
    'automation-new':(app,el) => automationForm(app,el.dataset.value ? structuredClone(RECIPES[Number(el.dataset.value)]) : {name:''}),
    'automation-edit':(app,el) => automationForm(app,app.analysis.data.items.find(a => a.id === el.dataset.id)),
    async 'automation-toggle'(app,el) { const a = app.analysis.data.items.find(x => x.id === el.dataset.id); await api('/automations/' + encodeURIComponent(a.id),{method:'PUT',body:body({...a,active:!a.active})}); await app.reload(); app.toast(a.active ? 'Automatização desligada.' : 'Automatização ligada.'); },
    'automation-delete'(app,el) { app.confirm({title:'Eliminar automatização?',text:'As tarefas e mensagens que já criou mantêm-se.',label:'Eliminar',run:async () => { await api('/automations/' + encodeURIComponent(el.dataset.id),{method:'DELETE'}); await app.reload(); }}); }
  },
  changes: {'automation-trigger'(app,el) { el.closest('form').querySelector('[data-status]').hidden = el.value !== 'status'; }},
  forms: {
    'ask-form':(app,el,data) => ask(app,data.q.trim()),
    'compare-dates'(app,el,data) { if (data.start > data.end) throw new Error('A data final vem antes da inicial.'); app.compare = {period:'custom',start:data.start,end:data.end}; return app.reload(); },
    async 'automation-save'(app,el,data) {
      const a = app.automationEdit, actions = readRepeat(el,'auto',data).map(x => ({kind:x.kind,text:x.text,days:Math.round(x.days || 0),user_id:x.user_id || null}));
      if (!actions.length) throw new Error('Escolha pelo menos uma ação.');
      if (actions.some(x => x.kind !== 'priority' && !x.text)) throw new Error('Escreva o texto de cada ação.');
      await api('/automations' + (a.id ? '/' + encodeURIComponent(a.id) : ''),{method:a.id ? 'PUT' : 'POST',body:body({name:data.name,trigger:data.trigger,status_id:data.trigger === 'status' ? data.status_id : null,min_total_cents:cents(data.min_total,'Total'),modality:data.modality,actions,active:data.active === 'on'})});
      app.dismiss(); await app.reload(); app.toast('Automatização guardada.');
    }
  }
};
