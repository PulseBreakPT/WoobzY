import {api} from '../api.js';
import {field, html, pageHeading} from '../ui.js';
import {checkbox, form, textField} from './shared.js';

export default {
  async load(app) { await app.refreshSession(); },
  view(app) {
    const {tenant, user} = app.session;
    const notifications = [['assigned', 'Atribuições'], ['status', 'Alterações de estado'], ['notes', 'Notas'], ['deadlines', 'Prazos']];
    const profile = `<section class="page-section"><h2>A minha conta</h2>${form('profile-save', textField('name', 'Nome', user.name, 80, true) + `<fieldset class="notification-options"><legend>Notificações na aplicação</legend>${notifications.map(([key, label]) => checkbox(key, label, user.notify[key])).join('')}</fieldset>`)}</section>`;
    if (!app.can('settings:manage')) return pageHeading('Definições') + profile;
    const rules = tenant.operational_rules || {risk_days:2,escalation_days:3};
    const operating = `<section class="page-section"><h2>Regras de acompanhamento</h2>${form('operational-save', field('risk_days','Dias de antecedência para risco',rules.risk_days,'type="number" min="1" max="14" required') + field('escalation_days','Dias de atraso até alertar gestores',rules.escalation_days,'type="number" min="1" max="30" required') + checkbox('auto_priority','Elevar a prioridade ao criar encomendas com prazo próximo',rules.auto_priority) + checkbox('auto_assign','Atribuir automaticamente pela carga quando não é escolhido responsável',rules.auto_assign))}</section>`;
    return pageHeading('Definições', html(tenant.name)) + profile + `<section class="page-section"><h2>Empresa</h2>${form('settings-save', `<div class="form-grid">${textField('company_name', 'Nome da empresa', tenant.name, 80, true)}${field('prefix', 'Prefixo das encomendas', tenant.prefix, 'required pattern="[A-Z0-9]{1,6}" maxlength="6"')}${field('primary', 'Cor principal', tenant.brand.primary, 'type="color"')}${field('accent', 'Cor de destaque', tenant.brand.accent, 'type="color"')}${field('email', 'Email', tenant.contact.email, 'type="email" maxlength="120"')}${textField('phone', 'Telefone', tenant.contact.phone, 32)}${textField('address', 'Morada', tenant.contact.address, 200)}${textField('website', 'Website', tenant.contact.website, 120)}${textField('tax_id', 'NIF', tenant.contact.tax_id, 20)}</div>`)}</section>` + operating + `<section class="page-section"><h2>Confirmação nos estados finais</h2>${form('status-delivery-save',tenant.statuses.filter(s=>s.closed).map(s=>checkbox('delivery_'+s.id, s.name, s.requires_delivery || ['entregue','levantada','levantado'].includes(s.name.toLowerCase()),['entregue','levantada','levantado'].includes(s.name.toLowerCase())?'disabled':'')).join(''))}<p class="field-help">Os estados Entregue e Levantada exigem sempre confirmação.</p></section>`;
  },
  forms: {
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