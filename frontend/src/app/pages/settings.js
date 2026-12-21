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
    return pageHeading('Definições', html(tenant.name)) + profile + `<section class="page-section"><h2>Empresa</h2>${form('settings-save', `<div class="form-grid">${textField('company_name', 'Nome da empresa', tenant.name, 80, true)}${field('prefix', 'Prefixo das encomendas', tenant.prefix, 'required pattern="[A-Z0-9]{1,6}" maxlength="6"')}${field('primary', 'Cor principal', tenant.brand.primary, 'type="color"')}${field('accent', 'Cor de destaque', tenant.brand.accent, 'type="color"')}${field('email', 'Email', tenant.contact.email, 'type="email" maxlength="120"')}${textField('phone', 'Telefone', tenant.contact.phone, 32)}${textField('address', 'Morada', tenant.contact.address, 200)}${textField('website', 'Website', tenant.contact.website, 120)}${textField('tax_id', 'NIF', tenant.contact.tax_id, 20)}</div>`)}</section>`;
  },
  forms: {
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