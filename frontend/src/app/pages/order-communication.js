import {button, html} from '../ui.js';
import {localDate, validDate} from '../model.js';

const oneLine = value => String(value ?? '').replace(/\s+/gu,' ').trim();
const withinOrder = (app, id) => {
  const order=app.orderDetail?.order;
  return order && id===order.id && app.ui.params[0]===id && app.can('order:read') ? order : null;
};

export function communicationTemplates(order, today='') {
  const number=oneLine(order.number);
  const reference=number ? 'Ref. '+number : 'Sobre a sua encomenda';
  const date=validDate(order.due_date) ? localDate(order.due_date) : '';
  const past=!!date && validDate(today) && order.due_date<today;
  const action=order.delivery_required===false ? 'levantamento' : order.delivery_required===true ? 'a entrega' : 'a receção da sua encomenda';
  const template=(key,label,message)=>({key,label,text:'Olá,\n\n'+reference+'. '+message+'\n\nObrigado.'});
  const result=[
    template('follow-up','Seguimento','Estamos a acompanhar o seu pedido. Se precisar de esclarecer alguma informação, pode responder a esta mensagem.')
  ];
  if (order.delivery_completed) {
    result.push(template('completed','Confirmação de conclusão',
      order.delivery_required===true ? 'A entrega foi registada como concluída.' :
        order.delivery_required===false ? 'O levantamento foi registado como concluído.' : 'A receção foi registada como concluída.'));
  } else if (!order.is_closed) {
    if (past) result.push(template('delay','Prazo ultrapassado',
      'A data prevista foi ultrapassada. Lamentamos o atraso. Estamos a confirmar um novo prazo e voltaremos a contactar assim que tivermos uma atualização.'));
    if (date && !past && validDate(today)) result.push(template('expected','Previsão de entrega ou levantamento',
      'A data prevista para '+action+' é '+date+'. A data é indicativa; avisaremos se houver alterações.'));
  }
  return result;
}

export function communicationDialog(order, today) {
  return `<div data-testid="communication-templates">
    <p>Rascunhos para rever e copiar. O Cais não envia mensagens nem regista um contacto automaticamente.</p>
    ${communicationTemplates(order,today).map(({key,label,text})=>`<section class="page-section">
      <label>${html(label)}<textarea rows="4" readonly data-communication-text="${key}">${html(text)}</textarea></label>
      <div class="actions">${button('order-message-copy','Copiar mensagem','Copy','secondary',key,order.id,`aria-label="Copiar mensagem: ${html(label)}"`)}</div>
    </section>`).join('')}
  </div>`;
}

export const orderCommunicationActions={
  'order-message-open'(app,el) {
    const order=withinOrder(app,el.dataset.value);
    if (order) app.pop('Preparar mensagem ao cliente',communicationDialog(order,app.clock.date),'state-dialog');
  },
  async 'order-message-copy'(app,el) {
    if (!withinOrder(app,el.dataset.id)) return;
    const container=el.closest('[data-testid="communication-templates"]');
    const field=Array.from(container?.querySelectorAll('[data-communication-text]') || []).find(node=>node.dataset.communicationText===el.dataset.value);
    if (!field) return;
    try {
      await navigator.clipboard.writeText(field.value);
      app.toast('Mensagem copiada. Reveja antes de enviar.');
    } catch {
      field.focus();
      field.select();
      app.toast('Texto selecionado. Use a opção Copiar do dispositivo.');
    }
  }
};
