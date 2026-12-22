import {api} from '../api.js';
import {badge, button, field, html, pageHeading, select} from '../ui.js';
import {initials, ROLE_LABELS} from '../model.js';
import {blankChoice, checkbox, form, recordList} from './shared.js';

function openOrderCount(app,row) {
  const count=row.open_orders;
  return app.can('order:read') && Number.isSafeInteger(count) && count>=0 ?
    `<small data-testid="team-open-count">${count} ${count===1?'encomenda aberta':'encomendas abertas'}</small>` : '';
}

function linkedOrders(app,type,row) {
  if (!app.can('order:read')) return '';
  const label='Ver encomendas abertas de '+row.name;
  return button('team-orders','','Package','secondary',type,type==='assignee'?row.user_id:row.id,
    `aria-label="${html(label)}" title="${html(label)}"`);
}

export default {
  async load(app) { app.teamData = await api('/team'); app.members = app.teamData.members; app.teams = app.teamData.teams; },
  view(app) {
    const data = app.teamData, manage = app.can('team:manage');
    return pageHeading('Equipa', `${data.members.length} ${data.members.length===1?'pessoa':'pessoas'} · ${data.teams.length} ${data.teams.length===1?'equipa':'equipas'}`, manage ? (app.demo ? '' : button('team-invite', 'Convidar pessoa', 'UserPlus', 'primary')) + button('team-new', 'Nova equipa', 'Users', app.demo?'primary':'secondary') : '') +
      `<section class="page-section"><h2>Pessoas</h2>${app.can('order:read')&&data.members.some(m=>Number.isSafeInteger(m.open_orders))?'<p class="field-help">Contagens limitadas às encomendas a que tens acesso.</p>':''}${recordList(data.members, member => `<div class="record-row team-person" data-testid="member-${html(member.user_id)}"><span class="record-symbol neutral">${html(initials(member.name))}</span><span class="record-main"><strong>${html(member.name)}</strong><small>${html(member.email)}${member.team_id ? ' · ' + html(app.team(member.team_id)?.name || '') : ''}</small>${openOrderCount(app,member)}</span>${badge(ROLE_LABELS[member.role], member.role === 'admin' ? 'red' : member.role === 'manager' ? 'blue' : 'neutral')}<div class="heading-actions team-row-actions">${linkedOrders(app,'assignee',member)}${manage ? button('member-edit', 'Editar', 'SquarePen', 'secondary', '', member.user_id) : ''}</div></div>`, 'pessoas')}</section>
      <section class="page-section"><h2>Equipas</h2>${recordList(data.teams, team => `<div class="record-row" data-testid="team-${html(team.id)}"><span class="record-main"><strong>${html(team.name)}</strong>${openOrderCount(app,team)}</span><div class="heading-actions">${linkedOrders(app,'team',team)}${manage ? button('team-rename', 'Editar', 'Pencil', 'secondary', '', team.id) : ''}</div></div>`, 'equipas')}</section>
      ${manage && !app.demo ? `<section class="page-section"><h2>Convites pendentes</h2>${recordList(data.invites, invite => `<div class="record-row" data-testid="pending-invite-${html(invite.id)}"><span><strong>${html(invite.email)}</strong><small>${ROLE_LABELS[invite.role]}</small></span>${button('invite-revoke', 'Revogar', 'X', 'text-btn', '', invite.id)}</div>`, 'convites pendentes')}</section>` : ''}`;
  },
  actions: {
    'team-orders'(app,el) {
      if (app.ui.page!=='equipa' || !app.can('order:read')) return;
      const {value,id}=el.dataset;
      const row=value==='assignee'?app.teamData?.members.find(m=>m.user_id===id):
        value==='team'?app.teamData?.teams.find(t=>t.id===id):null;
      if (!row) return;
      delete app.orderParty;
      app.orderFilters={[value]:id,period:'open',sort:'due',offset:0};
      return app.go('encomendas');
    },
    'team-invite'(app) { app.pop('Convidar pessoa', form('invite-save', field('email', 'Email', '', 'type="email" required maxlength="120"') + select('role', 'Função', app.teamData.roles.map(r => [r.key, r.label]), 'member') + select('team_id', 'Equipa', blankChoice(app.teams))) + '<p class="hint" data-testid="invite-delivery-note">O convite ficará disponível quando a pessoa entrar no Cais com este email. Não é enviado email.</p>'); },
    'team-new'(app) { app.editTeam = ''; app.pop('Nova equipa', form('team-save', field('name', 'Nome', '', 'required maxlength="40"'))); },
    'team-rename'(app, el) { app.editTeam = el.dataset.id; app.pop('Editar equipa', form('team-save', field('name', 'Nome', app.team(el.dataset.id).name, 'required maxlength="40"'))); },
    'member-edit'(app, el) { const member = app.member(el.dataset.id); app.editMember = member.user_id; app.pop('Editar pessoa', form('member-save', select('role', 'Função', app.teamData.roles.map(r => [r.key, r.label]), member.role) + select('team_id', 'Equipa', blankChoice(app.teams), member.team_id) + (app.session.tenant.locations?.length ? '<fieldset><legend>Estabelecimentos permitidos (nenhum = todos; só colaboradores)</legend>'+app.session.tenant.locations.map(l=>checkbox('location_'+l.id,l.name,(member.location_ids||[]).includes(l.id))).join('')+'</fieldset>':''))); },
    'invite-revoke'(app, el) { app.confirm({title: 'Revogar convite', text: 'A pessoa deixará de poder aceitar este convite.', label: 'Revogar', run: async () => { await api(`/team/invites/${el.dataset.id}`, {method: 'DELETE'}); await app.reload(); }}); }
  },
  forms: {
    async 'invite-save'(app, el, data) { await api('/team/invites', {method: 'POST', body: {...data, team_id: data.team_id || null}}); app.dismiss(); await app.reload(); app.toast('Convite criado.'); },
    async 'team-save'(app, el, data) { await api('/team/teams' + (app.editTeam ? '/' + app.editTeam : ''), {method: app.editTeam ? 'PATCH' : 'POST', body: data}); app.dismiss(); await app.reload(); },
    async 'member-save'(app, el, data) { await api(`/team/members/${app.editMember}`, {method: 'PATCH', body: {role:data.role,team_id:data.team_id,location_ids:Object.keys(data).filter(k=>k.startsWith('location_')&&data[k]==='on').map(k=>k.slice(9))}}); app.dismiss(); await app.refreshSession(); await app.reload(); }
  }
};