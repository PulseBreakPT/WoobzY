import {duePeriod} from '../model.js';

const keys = ['items','shipments','payments','context','attachments','history','data'];
const tones = ['red','amber','blue','green','neutral'];

export function orderFocus(order,today) {
  if (order.is_closed) return null;
  const decision = order.decision || {};
  const focus = decision.focus;
  if (focus?.title && typeof focus.title==='string' && focus.title.trim()) {
    return {code:focus.code,title:focus.title,reason:typeof focus.reason==='string' ? focus.reason : '',
      tone:tones.includes(focus.tone)?focus.tone:'neutral',section:keys.includes(focus.section)?focus.section:null};
  }
  // Uma edição antiga da API ainda pode ser aberta sem perder a prioridade do trabalho real.
  if ('focus' in decision) return null;
  if (order.blocked) return {code:'unblock',title:'Resolver bloqueio',reason:order.blocked_reason || '',tone:'red',section:'context'};
  const outstanding = order.payment?.outstanding_cents;
  if (order.delivery_completed && outstanding>0) return {code:'settle',title:'Regularizar saldo pendente',reason:'A entrega ou o levantamento já foi confirmado.',tone:'amber',section:'payments'};
  const op = order.operational;
  if (typeof decision.next_action!=='string' && (op?.level==='none' || typeof op?.action!=='string')) return null;
  const period = duePeriod(order,today);
  const title = decision.next_action || op?.action;
  if (!title) return null;
  return {code:period==='late'?'reschedule':!order.due_date&&!order.delivery_completed?'set_due':'follow_up',title,
    reason:decision.reason || op?.reason || '',tone:op?.level==='high' || period==='late'?'red':'amber',section:'context'};
}

export function detailSections(order,available,focus) {
  const suggested = Array.isArray(order.decision?.section_order) ? order.decision.section_order : [];
  const fallback = order.delivery_completed && order.payment?.outstanding_cents>0 ? ['payments',...keys] : keys;
  // As saídas seguem logo os artigos, mesmo quando o servidor sugere outra ordem.
  const near = suggested.flatMap(key=>key==='items'&&!suggested.includes('shipments')?[key,'shipments']:[key]);
  return [...new Set([...(near.length?near:[focus?.section]),...fallback])]
    .filter(key=>keys.includes(key) && available.includes(key));
}
