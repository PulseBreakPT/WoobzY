import {api} from '../api.js';
import {badge,button,field,html,pageHeading,select} from '../ui.js';
import {checkbox,form,recordList,textarea,textField} from './shared.js';

export default {
  async load(app) { await app.refreshSession(); app.support=await api('/support').catch(err=>({items:[],error:err.message})); app.platform=app.session.user.platform_admin?await api('/platform/overview').catch(err=>({error:err.message})):null; },
  view(app) {
    const {tenant, user} = app.session;
    const notifications = [['assigned', 'Atribuições'], ['status', 'Alterações de estado'], ['notes', 'Notas'], ['deadlines', 'Prazos']];
    const profile = `<section class="page-section"><h2>A minha conta</h2>${form('profile-save', textField('name', 'Nome', user.name, 80, true) + `<fieldset class="notification-options"><legend>Notificações na aplicação</legend>${notifications.map(([key, label]) => checkbox(key, label, user.notify[key])).join('')}</fieldset>`)}</section>`;
    const support=`<section class="page-section"><div class="section-heading"><h2>Suporte</h2>${button('support-new','Novo pedido','Plus','secondary')}</div>${app.support?.error?html(app.support.error):recordList(app.support?.items||[],t=>`<div class="record-row"><span class="record-main"><strong>${html(t.subject)}</strong><small>${html(t.message)}</small>${t.reply?`<p class="preserve-lines">Resposta: ${html(t.reply)}</p>`:''}</span>${badge(t.state==='resolved'?'Resolvido':'Em aberto',t.state==='resolved'?'green':'amber')}</div>`,'pedidos de suporte')}</section>`;
    const platform=app.session.user.platform_admin?`<section class="page-section"><h2>Administração da plataforma</h2>${app.platform?.error?html(app.platform.error):`<dl class="detail-grid"><div><dt>Empresas</dt><dd>${app.platform?.companies||0}</dd></div><div><dt>Utilizadores</dt><dd>${app.platform?.users||0}</dd></div><div><dt>Pedidos em aberto</dt><dd>${app.platform?.open_tickets||0}</dd></div></dl>${recordList(app.platform?.tickets||[],t=>`<div class="record-row"><span class="record-main"><strong>${html(t.subject)}</strong><small>${html(t.message)}</small></span>${button('support-reply','Responder','Check','secondary',t.id)}</div>`,'pedidos')}</section>`}`:'';
    if (!app.can('settings:manage')) return pageHeading('Definições') + profile + support + platform;
    const locations=`<section class="page-section"><h2>Estabelecimentos</h2>${recordList(tenant.locations||[],l=>`<div class="record-row"><span><strong>${html(l.name)}</strong><small>${html(l.address||'Sem morada')}</small></span></div>`,'estabelecimentos')}${form('location-save',textField('name','Nome do estabelecimento','',80,true)+textField('address','Morada','',200),'Adicionar')}</section>`;
    const rules = tenant.operational_rules || {risk_days:2,escalation_days:3};
    const operating = `<section class="page-section"><h2>Regras de acompanhamento</h2>${form('operational-save', field('risk_days','Dias de antecedência para risco',rules.risk_days,'type="number" min="1" max="14" required') + field('escalation_days','Dias de atraso até alertar gestores',rules.escalation_days,'type="number" min="1" max="30" required') + checkbox('auto_priority','Elevar a prioridade ao criar encomendas com prazo próximo',rules.auto_priority) + checkbox('auto_assign','Atribuir automaticamente pela carga quando não é escolhido responsável',rules.auto_assign))}</section>`;
    return pageHeading('Definições', html(tenant.name)) + profile + `<section class="page-section"><h2>Empresa</h2>${form('settings-save', `<div class="form-grid">${textField('company_name', 'Nome da empresa', tenant.name, 80, true)}${field('prefix', 'Prefixo das encomendas', tenant.prefix, 'required pattern="[A-Z0-9]{1,6}" maxlength="6"')}${field('primary', 'Cor principal', tenant.brand.primary, 'type="color"')}${field('accent', 'Cor de destaque', tenant.brand.accent, 'type="color"')}${field('email', 'Email', tenant.contact.email, 'type="email" maxlength="120"')}${textField('phone', 'Telefone', tenant.contact.phone, 32)}${textField('address', 'Morada', tenant.contact.address, 200)}${textField('website', 'Website', tenant.contact.website, 120)}${textField('tax_id', 'NIF', tenant.contact.tax_id, 20)}</div>`)}</section>` + operating + `<section class="page-section"><h2>Confirmação nos estados finais</h2>${form('status-delivery-save',tenant.statuses.filter(s=>s.closed).map(s=>checkbox('delivery_'+s.id, s.name, s.requires_delivery || ['entregue','levantada','levantado'].includes(s.name.toLowerCase()),['entregue','levantada','levantado'].includes(s.name.toLowerCase())?'disabled':'')).join(''))}<p class="field-help">Os estados Entregue e Levantada exigem sempre confirmação.</p></section>` + locations + support + platform;
  },
  actions: {
    'support-new'(app){app.pop('Novo pedido de suporte',form('support-save',textField('subject','Assunto','',120,true)+select('category','Categoria',[['technical','Técnico'],['billing','Comercial'],['privacy','Privacidade'],['other','Outro']],'technical')+textarea('message','Mensagem (evite dados pessoais ou segredos)','',3000),'Enviar'));},
    'support-reply'(app,el){app.supportReply=el.dataset.value;app.pop('Responder ao pedido',form('support-reply-save',textarea('reply','Resposta','',3000)+checkbox('resolve','Marcar como resolvido',true),'Enviar resposta'));}
  },
  forms: {
    async 'location-save'(app,el,data){await api('/locations',{method:'POST',body:data});await app.refreshSession();app.render();app.toast('Estabelecimento adicionado.');},
    async 'support-save'(app,el,data){await api('/support',{method:'POST',body:data});app.dismiss();await app.reload();app.toast('Pedido enviado.');},
    async 'support-reply-save'(app,el,data){await api('/platform/support/'+app.supportReply,{method:'POST',body:{reply:data.reply,resolve:data.resolve==='on'}});app.dismiss();await app.reload();app.toast('Resposta enviada.');},
    async 'status-delivery-save'(app,el,data) { const items=app.session.tenant.statuses.map(s=>({...s,requires_delivery:!!s.closed && (data['delivery_'+s.id]==='on' || ['entregue','levantada','levantado'].includes(s.name.toLowerCase()))})); await api('/workspace/statuses',{method:'PUT',body:{items}}); await app.refreshSession(); app.render(); app.toast('Estados guardados.'); },
    async 'operational-save'(app, el, data) {
      await api('/workspace',{method:'PATCH',body:{operational_rules:{risk_days:Number(data.risk_days),escalation_days:Number(data.escalation_days),auto_priority:data.auto_priority==='on',auto_assign:data.auto_assign==='on'}}});
      await app.refreshSession(); app.render(); app.toast('Regras guardadas.');
    },
    async 'profile-save'(app, el, data) {
      const notify = Object.fromEntries(['assigned', 'status', 'notes', 'deadlines'].map(key => [key, data[key] === 'on']));
      await api('/me', {method: 'PATCH', body: {name: data.name, notify}}); await app.refreshSession(); app.render(); app.toast('Preferências guardadas.');
    },
    async 'settings-save'(app, el, data) {
      const contact = Object.fromEntries(['email', 'phone', 'address', 'website', 'tax_id'].map(key => [key, data[key]]));
      await api('/workspace', {method: 'PATCH', body: {name: data.company_name, prefix: data.prefix, brand: {primary: data.primary, accent: data.accent}, contact}});
      await app.refreshSession(); app.render(); app.toast('Definições guardadas.');
    }
  }
};