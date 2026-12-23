import {button,html} from '../ui.js';
import {localDate,quantity,validDate} from '../model.js';

function units(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim()==='')) return null;
  const number=Number(value);
  const scaled=Math.round(number*1000);
  return Number.isSafeInteger(scaled) && number>=0 && Math.abs(number-scaled/1000) <= 1e-10 ? scaled : null;
}

export function preparationLines(order) {
  const available=[], waiting=[], inconsistent=[];
  if (!order || order.is_closed || order.delivery_completed) return {available, waiting, inconsistent};
  for (const [index,line] of (order.items || []).entries()) {
    const row={index, name:line.name || 'Artigo '+(index+1), code:line.sku || line.ean13 || ''};
    const ordered=units(line.qty), received=units(line.received_qty ?? 0), done=units(line.delivered_qty ?? 0);
    if (ordered===null || received===null || done===null || done>received || received>ordered) {
      inconsistent.push(row);
      continue;
    }
    if (received>done) available.push({...row,amount:(received-done)/1000,...(line.storage_position?{position:line.storage_position}:{})});
    if (ordered>received) waiting.push({...row,amount:(ordered-received)/1000,
      supplier:line.supplier_name || '', due:validDate(line.supplier_due)?line.supplier_due:''});
  }
  return {available,waiting,inconsistent};
}

export const hasPreparation = ({available,waiting,inconsistent}) => Boolean(available.length || waiting.length || inconsistent.length);
const itemName = ({name,code}) => `<strong>${html(name)}</strong>${code ? ' <small>· '+html(code)+'</small>' : ''}`;

const receiptStages={
  overdue:['Receção atrasada','red'], late_for_customer:['Receção prevista depois do prazo do cliente','red'],
  today:['Receção prevista para hoje','amber'], same_day:['Receção prevista no dia da entrega ou levantamento','amber'],
  scheduled:['Receção com data','neutral'], unknown:['Sem data de receção registada','neutral']
};
export function receiptQueue(rows,today,customerDue) {
  const validToday=validDate(today), validCustomerDue=validDate(customerDue);
  const groups=new Map(Object.keys(receiptStages).map(key=>[key,[]]));
  for (const row of rows) {
    const due=validDate(row.due)?row.due:'';
    const stage = !due?'unknown':validToday && due<today?'overdue':
      validCustomerDue && due>customerDue?'late_for_customer':
      validToday && due===today?'today':validCustomerDue && due===customerDue?'same_day':'scheduled';
    groups.get(stage).push({...row,due});
  }
  return [...groups].flatMap(([key,items])=>items.length?[
    {key, label:receiptStages[key][0],tone:receiptStages[key][1],items:items.sort((a,b)=>a.due.localeCompare(b.due)||a.index-b.index)}
  ]:[]);
}

const locations=new Intl.Collator('pt-PT',{numeric:true,sensitivity:'base'});
const positionLabel=row=>typeof row.position==='string'?row.position.trim():'';

export function preparationByLocation(rows) {
  return [...rows].sort((a,b)=>{
    const from=positionLabel(a), to=positionLabel(b);
    return Number(!from)-Number(!to) || locations.compare(from,to) || a.index-b.index;
  });
}

export function preparationDialog(order, lines=preparationLines(order), today='') {
  const {available,waiting,inconsistent}=lines;
  const receipts=receiptQueue(waiting,today,order.due_date);
  const picking=preparationByLocation(available);
  return `<div data-preparation data-testid="order-preparation-dialog">
    <p class="state-caption"><b>${html(order.number)}</b> · ${order.delivery_required===false?'Levantamento':order.delivery_required===true?'Entrega':'Preparação'}</p>
    <p>As marcas duram até fechar esta lista. Não alteram stock, quantidades nem estado da encomenda.</p>
    ${order.blocked?'<p data-testid="prep-blocked"><strong>Encomenda bloqueada.</strong> Confirme o motivo com o responsável antes de avançar.</p>':''}
    <h3>Disponível para preparar</h3>
    ${available.length ? `<p role="status" data-preparation-count data-testid="preparation-count">0 / ${available.length} linhas conferidas</p>
    ${available.length>1 && available.some(row=>positionLabel(row))?'<p class="muted">Ordenado pela localização registada. Artigos sem localização no fim.</p>':''}
    ${available.length>1?button('preparation-toggle','Só por conferir','ListChecks','secondary','','','aria-pressed="false"'):''}
    <ul class="quantity-preview">${picking.map(row=>`<li data-preparation-row><label><input type="checkbox" autocomplete="off" data-change="preparation-check" data-testid="prep-check-${row.index}"> ${itemName(row)} <b>· ${quantity(row.amount)}</b>${row.position? ` <small>· Localização: ${html(row.position)}</small>` : ''}</label></li>`).join('')}</ul>` :
    '<p class="muted">Não há unidades recebidas por entregar ou levantar.</p>'}
    ${receipts.length ? `<h3>Ainda por receber</h3>
      <p class="muted">Os prazos abaixo são os registados na encomenda. Não são estimativas de entrega.</p>
      ${receipts.map(group=>`<section data-testid="prep-receipt-${group.key}">
        <h4>${group.label} · ${group.items.length}</h4>
        <ul class="quantity-preview">${group.items.map(row=>`<li data-testid="prep-pending-${row.index}">
          ${itemName(row)} <b>· ${quantity(row.amount)}</b>
          <div><small>${html(row.supplier || 'Fornecedor por definir')}${row.due?` · <time datetime="${row.due}">${localDate(row.due)}</time>`:''}</small></div>
        </li>`).join('')}</ul></section>`).join('')}` : ''}
    ${inconsistent.length ? `<h3>Quantidades a rever</h3><p>Estas linhas não são apresentadas como disponíveis.</p><ul class="quantity-preview">${inconsistent.map(row=>`<li>${itemName(row)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

const checkboxes=panel=>Array.from(panel.querySelectorAll('input[type="checkbox"][data-change="preparation-check"]'));
function applyPreparationFilter(panel,inputs,toggle,focused) {
  const hideChecked=toggle.getAttribute('aria-pressed')==='true';
  for (const input of inputs) input.closest('[data-preparation-row]').hidden=hideChecked && input.checked;
  if (hideChecked && focused?.checked) {
    const index=inputs.indexOf(focused);
    const next=inputs.slice(index+1).find(input=>!input.checked)||inputs.find(input=>!input.checked)||toggle;
    next.focus();
  }
}

export function togglePreparationView(_, el) {
  const panel=el.closest('[data-preparation]');
  if (!panel) return;
  el.setAttribute('aria-pressed',String(el.getAttribute('aria-pressed')!=='true'));
  applyPreparationFilter(panel,checkboxes(panel),el);
}

export function countPrepared(_, el) {
  const panel=el.closest('[data-preparation]');
  if (!panel) return;
  const inputs=checkboxes(panel);
  const count=panel.querySelector('[data-preparation-count]');
  const toggle=panel.querySelector('[data-act="preparation-toggle"]');
  if (toggle?.getAttribute) applyPreparationFilter(panel,inputs,toggle,el===el.ownerDocument?.activeElement?el:null);
  if (count) count.textContent=`${inputs.filter(input=>input.checked).length} / ${inputs.length} linhas conferidas`;
}
