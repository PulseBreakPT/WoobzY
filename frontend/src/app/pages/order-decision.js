import {badge, html, icon} from '../ui.js';
import {fold} from '../model.js';

const dimensions = [
  ['operational','Estado'],['logistics','Logística'],['finance','Financeiro'],
  ['risk','Risco'],['block','Bloqueio']
];
const valueLabels = {
  logistics:{delivered:'Entregue ou levantada',not_tracked:'Sem artigos controlados',partial_delivery:'Entrega ou levantamento parcial',
    available:'Disponível',partial_receipt:'Receção parcial',awaiting_receipt:'A aguardar receção'},
  finance:{not_due:'Sem valor a cobrar',paid:'Pago',partial:'Pagamento parcial',unpaid:'Por pagar',refunded:'Reembolsado',cancelled:'Sem valor a cobrar'},
  risk:{none:'Normal',normal:'Normal',low:'Baixo',attention:'Atenção',medium:'Moderado',high:'Elevado',critical:'Crítico',urgent:'Elevado',watch:'A acompanhar'},
  block:{blocked:'Bloqueada',third_party:'Depende de terceiros',clear:'Livre'}
};
const valueTones = {
  logistics:{delivered:'green',available:'green',partial_delivery:'amber',partial_receipt:'amber',awaiting_receipt:'amber'},
  finance:{not_due:'green',paid:'green',partial:'amber',unpaid:'amber',refunded:'blue'},
  risk:{low:'green',attention:'amber',medium:'amber',high:'red',critical:'red',urgent:'red',watch:'blue'},
  block:{clear:'green',third_party:'amber',blocked:'red'}
};
const factorLabels = {overdue:'Prazo ultrapassado',near_due:'Prazo próximo',blocked:'Bloqueio',
  supplier_risk:'Risco do fornecedor',inactivity:'Sem atividade',commercial_commitment:'Compromisso comercial',
  missing_items:'Artigos em falta',manual_priority:'Prioridade manual'};
const scoreLabels = [[80,'Crítica','red'],[60,'Muito urgente','amber'],[40,'Atenção','amber'],
  [20,'A acompanhar','blue'],[0,'Normal','neutral']];

export function decisionPriority(decision) {
  const score = decision?.priority_score;
  if (!Number.isFinite(score) || score < 0 || score > 100) return null;
  const [_, label, tone] = scoreLabels.find(([min]) => score >= min);
  return {score, label, tone};
}

export function decisionSummary(order) {
  const decision = order?.decision;
  if (!decision || typeof decision.next_action !== 'string' || !decision.next_action.trim()) return null;
  return {action:decision.next_action, reason:decision.reason, priority:decisionPriority(decision)};
}

const renderStates = (labels, options) => `<dl class="decision-dimensions decision-states" aria-label="Estados independentes" data-testid="order-states">${labels.map(([key,label,value,stateTone])=>`<div data-state-dimension="${key}" data-ink="${stateTone}"><dt>${label}</dt><dd>${key==='operational' && options.operationalControl ? options.operationalControl : html(value)}</dd></div>`).join('')}${options.meters || ''}</dl>`;

export function orderDecision(order, shortcut = '', context = false, options = {}) {
  const summary = decisionSummary(order);
  if (!summary && !context) return '';
  const d = order.decision || {}, priority = summary?.priority;
  const tone = order.blocked ? 'red' : priority?.tone || 'neutral';
  const labels = dimensions.filter(([key])=>!options.skipStates && (!options.only || options.only.includes(key)) && !(context && order.is_closed && ['risk','block'].includes(key))).map(([key,label])=>{
    const value = d.dimensions?.[key];
    return [key,label,key==='operational' ? value : Object.hasOwn(valueLabels[key],value) ? valueLabels[key][value] : undefined, valueTones[key]?.[value] || 'neutral'];
  })
    .filter(([,,value])=>typeof value === 'string' && value.trim());
  if (options.statesOnly) {
    // When both dimensions mean the same completed handover, show one value
    // and keep both dimensions identified. Never infer this from state alone.
    const operational = labels.find(([key])=>key==='operational');
    const logistics = labels.find(([key])=>key==='logistics');
    if (order.delivery_completed && logistics && d.dimensions.logistics==='delivered' &&
        ['entregue','levantada','levantado'].includes(fold(operational?.[2]).trim()) &&
        (order.delivery_required===false || fold(operational?.[2]).trim()==='entregue')) {
      operational[1]='Estado e entrega';
      labels.splice(labels.indexOf(logistics),1);
    }
    return labels.length || options.meters ? renderStates(labels, options) : '';
  }
  const blockers = (Array.isArray(d.blockers) ? d.blockers : []).map(value => {
    if (typeof value === 'string') return value;
    if (value?.kind==='explicit') return value.reason || 'Bloqueio registado';
    if (value?.kind==='supplier_late') return 'Fornecedor atrasado: ' + (value.item || 'artigo sem designação');
    if (value?.kind==='item_pending' && options.itemsVisible) return '';
    if (value?.kind==='item_pending') return 'Por receber: ' + (value.item || 'artigo sem designação');
    return '';
  }).filter(value=>typeof value === 'string' && value.trim());
  const factors = Object.entries(factorLabels).filter(([key])=>Number.isFinite(d.factors?.[key]) && d.factors[key]>0);

  const shown = options.displayedFocus || (context ? d.focus : {title:summary?.action,reason:summary?.reason});
  const mentioned = new Set([shown?.title,shown?.reason].map(value=>fold(value).trim()).filter(Boolean));
  const unique = values => values.filter(reason=>{
    const key=fold(reason).trim();
    if (!key || mentioned.has(key)) return false;
    mentioned.add(key); return true;
  });
  const generatedDuplicate = reason => (options.itemsVisible &&
    /^(?:\d+ linhas? por receber|\d+ linhas? com unidades já recebidas por entregar)\.$/u.test(reason)) ||
    (options.factsVisible && reason === 'Sem responsável atribuído.' && !order.assignee_name) ||
    (shown?.code==='settle' && reason === 'Entrega ou levantamento registado; o saldo ainda está por regularizar.');
  const reasons = unique([...blockers,...(Array.isArray(d.justification)?d.justification.filter(reason=>typeof reason==='string' && !generatedDuplicate(reason)):[])]);
  // No contexto só interessam o risco e o bloqueio que pedem atenção.
  const watch = options.watch && !order.is_closed ? ['risk','block'].map(key=>[key,valueLabels[key][d.dimensions?.[key]],valueTones[key][d.dimensions?.[key]]]).filter(([,,watchTone])=>['amber','red'].includes(watchTone)) : [];
  if (context && !watch.length && !labels.length && !reasons.length && !factors.length && !d.if_ignored) return '';
  return `<section class="decision-panel${context?' decision-context-panel':''}" data-ink="${tone}" aria-labelledby="order-decision-title"${context?'':' data-testid="order-decision"'}>
    ${context ? '<h2 id="order-decision-title">Fundamentação</h2>' : `<div class="decision-action">
      <div><h2 id="order-decision-title">${icon('ListChecks',18)}Próxima ação</h2>
        <p><strong>${html(summary.action)}</strong></p>
        ${summary.reason && summary.reason !== summary.action ? `<p class="decision-reason">${html(summary.reason)}</p>` : ''}
      </div>
      ${priority && !order.is_closed ? `<div class="decision-priority"><small>Prioridade automática</small>${badge(priority.label+' · '+priority.score+'/100',priority.tone)}</div>` : ''}
      ${shortcut}
    </div>`}
    ${labels.length ? renderStates(labels,options) : ''}
    ${watch.length ? `<div class="watch-list">${watch.map(([key,label,watchTone])=>badge((key==='risk'?'Risco: ':'')+label,watchTone)).join('')}</div>` : ''}
    ${(reasons.length || d.if_ignored || factors.length) && !order.is_closed ? `<details class="decision-context"><summary>Motivos, bloqueios e impacto ${icon('ChevronDown',16)}</summary>
      ${reasons.length ? `<ul>${reasons.map(label=>`<li>${html(label)}</li>`).join('')}</ul>` : ''}
      ${d.if_ignored ? `<p><strong>Se ninguém agir:</strong> ${html(d.if_ignored)}</p>` : ''}
      ${factors.length ? `<dl class="decision-dimensions" aria-label="Fatores de prioridade">${factors.map(([key,label])=>
        `<div><dt>${label}</dt><dd>+${html(d.factors[key])} pontos</dd></div>`).join('')}</dl>` : ''}
    </details>` : ''}
  </section>`;
}
