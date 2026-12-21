import {api} from '../api.js';
import {button, field, html, icon, select} from '../ui.js';
import {checkbox, form} from './shared.js';

export default {
  view(app) {
    return `<main id="main" class="setup-page" tabindex="-1"><div class="spread"><div><span class="eyebrow">O SEU ESPAÇO DE TRABALHO</span><h1 data-testid="page-title">Bem-vindo ao Cais</h1></div>${button('sign-out', 'Sair', 'LogOut')}</div><p class="setup-intro" data-testid="onboarding-intro">Vamos preparar o espaço da sua empresa. Só precisa do nome e do setor de atividade. Pode alterar os dados mais tarde.</p>
      ${(app.session.invites || []).map(invite => `<section class="page-section" data-testid="invite-${html(invite.id)}"><h2>${html(invite.tenant_name)}</h2><p>${html(invite.role_label)}</p>${button('invite-accept', 'Aceitar convite', 'Check', 'primary', '', invite.id)}</section>`).join('')}
      <section class="page-section"><h2>1. Identifique a empresa</h2>${form('workspace-create', field('name', 'Nome da empresa', '', 'required minlength="2" maxlength="80" autocomplete="organization" placeholder="Ex.: Horizonte Comércio"') + select('sector', 'Setor de atividade', app.session.sectors.map(s => [s.key, s.label]), '', 'aria-describedby="sector-help"') + '<p class="field-help" id="sector-help">O setor define os estados iniciais das encomendas.</p><h2 class="setup-step">2. Escolha como começar</h2>' + checkbox('demo', 'Quero experimentar com dados de exemplo') + '<p class="field-help">Os exemplos ficam identificados como demonstração. Deixe esta opção desmarcada para começar com o espaço vazio.</p>', 'Criar espaço da empresa')}</section><div class="setup-trust">${icon('Shield',20)}<span>Os dados ficam separados dos de outras empresas. Só pessoas autorizadas podem aceder ao seu espaço.</span></div></main>`;
  },
  forms: {
    async 'workspace-create'(app, element, data) {
      await api('/onboarding', {method: 'POST', body: {name: data.name, sector: data.sector, demo: data.demo === 'on'}});
      await app.start();
    }
  },
  actions: {
    async 'invite-accept'(app, element) {
      await api(`/invites/${encodeURIComponent(element.dataset.id)}/accept`, {method: 'POST'});
      await app.start();
    }
  }
};