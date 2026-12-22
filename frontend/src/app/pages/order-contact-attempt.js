import {api} from '../api.js';
import {button, html, select} from '../ui.js';
import {form, textarea} from './shared.js';

const channels=[['phone','Telefone'],['email','Email'],['whatsapp','WhatsApp'],['sms','SMS'],['in_person','Presencial'],['other','Outro']];
const outcomes=[['no_answer','Sem resposta'],['reached','Contacto efetuado'],['pending','A aguardar resposta']];
const allowed=(app,id)=>{
  const order=app.orderDetail?.order;
  return !!(order?.can_edit && order.id===id && app.ui?.params?.[0]===id && app.can('order:note'));
};

export function contactAttemptNote(channel, observation='', outcome='no_answer') {
  const match=channels.find(([id])=>id===channel);
  if (!match) throw new Error('Escolha o canal usado na tentativa.');
  const result=outcomes.find(([id])=>id===outcome);
  if (!result) throw new Error('Escolhe o resultado do contacto.');
  const detail=String(observation ?? '').trim();
  if (detail.length>400) throw new Error('A observação não pode ultrapassar 400 caracteres.');
  return 'Tentativa de contacto com o cliente · '+match[1]+' · '+result[1]+(detail?'\n'+detail:'');
}

export function contactAttemptButton(app, order) {
  return allowed(app, order.id) ? button('order-contact-attempt','Registar contacto','Phone','secondary',order.id,'','aria-haspopup="dialog"') : '';
}

export const orderContactActions={
  'order-contact-attempt'(app,el) {
    const id=el.dataset.value;
    if (!allowed(app,id)) return;
    app.pop('Registar contacto',form('order-contact-attempt-save',
      '<input type="hidden" name="order_id" value="'+html(id)+'">'+
      '<p>Regista uma chamada, mensagem ou outro contacto já feito. Guarda uma nota interna no histórico; não envia nada ao cliente.</p>'+
      select('channel','Canal utilizado',[['','Escolher canal'],...channels],'','required')+
      select('outcome','Resultado do contacto',[['','Escolher resultado'],...outcomes],'','required')+
      textarea('observation','Observação (opcional)','',400)+
      '<p class="field-help">Evite acrescentar números de telefone ou outros dados pessoais à nota.</p>',
      'Guardar no histórico'),'state-dialog');
  }
};

export const orderContactForms={
  async 'order-contact-attempt-save'(app,el,data) {
    const id=data.order_id;
    if (!allowed(app,id)) throw new Error('Abra novamente a ficha antes de registar uma tentativa.');
    const text=contactAttemptNote(data.channel,data.observation,data.outcome);
    await api('/orders/'+encodeURIComponent(id)+'/notes',{method:'POST',body:{text}});
    if (el.isConnected) app.dismiss();
    if (app.ui.params[0]===id) { await app.reload(); app.toast('Contacto registado no histórico.'); }
  }
};
