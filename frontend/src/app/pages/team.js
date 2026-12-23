import {api} from '../api.js';
import {badge, button, field, html, pageHeading, select, moreActions} from '../ui.js';
import {fold, initials, ROLE_LABELS} from '../model.js';
import {awayToday,handoverSection,metricsSection,planningActions,planningForms} from './team-planning.js';
import {blankChoice, checkbox, form, recordList, textField} from './shared.js';

const roleLabel=row=>row.role_label||ROLE_LABELS[row.role]||'Cargo indisponível';
const roleKey=row=>row.role_key||row.custom_role_id||row.role;
const validCount=x=>Number.isSafeInteger(x)&&x>=0;
function openOrderCount(app,row) {
  const count=row.open_orders;
  return app.can('order:read') && validCount(count) ?
    `<small data-testid="team-open-count">${count} ${count===1?'encomenda aberta':'encomendas abertas'}</small>` : '';
}
function unassignedCount(app) {
  const count=app.teamData?.unassigned_open_orders;
  return app.can('order:read') && validCount(count) ? count : 0;
}
function linkedOrders(app,type,row) {
  if (!app.can('order:read')) return '';
  const label='Ver encomendas abertas de '+row.name;
  return button('team-orders','','Package','secondary',type,type==='assignee'?row.user_id:row.id,
    `aria-label="${html(label)}" title="${html(label)}"`);
}
const roleOptions=app=>(app.teamData.roles||[]).map(r=>[r.key,r.label]);
function locations(app,ids=[]){
  const all=app.session?.tenant?.locations||[];
  return all.length?'<fieldset><legend>Estabelecimentos permitidos (nenhum = todos; colaboradores)</legend>'+all.map(l=>checkbox('location_'+l.id,l.name,ids.includes(l.id))).join('')+'</fieldset>':'';
}
function checkedLocations(data){return Object.keys(data).filter(k=>k.startsWith('location_')&&data[k]==='on').map(k=>k.slice(9));}
function peopleFields(app,row={}) {
  return textField('name','Nome completo',row.name||'',80,true)+(!row.user_id?field('email','Email',row.email||'','type="email" required maxlength="120"'):'')+
    select('role','Cargo',roleOptions(app),roleKey(row)||'member',row.protected?'disabled':'')+
    select('team_id','Equipa',blankChoice(app.teams),row.team_id||'')+locations(app,row.location_ids||[]);
}
function roleForm(app,row={}) {
  const current=new Set(row.permissions||[]);
  const groups=[['Encomendas e operação','order:'],['Clientes e catálogo','catalog:'],['Outras permissões','']];
  const options=app.teamData.permission_options||[];
  return form('role-save',textField('name','Nome do cargo',row.name||'',60,true)+
    '<p class="field-help">Os cargos personalizados respeitam os limites de acesso dos colaboradores. Administração, atribuição em massa e automatizações permanecem nos cargos de sistema.</p>'+
    groups.map(([title,prefix])=>{const entries=options.filter(p=>prefix?p.key.startsWith(prefix):!p.key.startsWith('order:')&&!p.key.startsWith('catalog:'));
      return entries.length?`<fieldset class="notification-options"><legend>${title}</legend>${entries.map(p=>checkbox('perm_'+p.key,p.label,current.has(p.key))).join('')}</fieldset>`:'';}).join('')+
    '<p class="field-help">Selecione as permissões de consulta necessárias às ações. Um cargo sem permissões mantém apenas acesso à própria conta.</p>');
}
function peopleList(app,data,manage) {
  const search=app.teamSearch||'',filter=app.teamRoleFilter||'';
  const people=data.members.filter(m=>(!filter||roleKey(m)===filter)&&(!search||fold(`${m.name} ${m.email||''} ${roleLabel(m)}`).includes(fold(search))));
  const backlog=unassignedCount(app);
  const several=data.members.length===1?'pessoa':'pessoas';
  return `<div class="catalog-lookup"><label class="record-search"><span class="sr-only">Pesquisar pessoas</span><input type="search" name="team-search" id="team-search" data-testid="input-team-search" value="${html(search)}" maxlength="120" placeholder="Nome, email ou cargo" data-input="team-search" autocomplete="off"></label>${manage?select('team-role-filter','Filtrar por cargo',[['','Todos os cargos'],...roleOptions(app)],filter,'data-change="team-role-filter"').replace('<label','<label class="bare-label"'):''}
      ${backlog?button('team-unassigned',backlog+' '+(backlog===1?'encomenda':'encomendas')+' sem responsável','UserRound','secondary'):''}<span role="status">${search||filter?`${people.length} de ${data.members.length} ${several}`:`${data.members.length} ${several}`}</span></div>
    ${app.can('order:read')&&data.members.some(m=>validCount(m.open_orders))?'<p class="field-help team-scope">Contagens limitadas às encomendas a que tem acesso.</p>':''}
    ${people.length?`<div class="list-head team-grid" aria-hidden="true"><span>Pessoa</span><span>${app.can('order:read')?'Equipa e encomendas':'Equipa'}</span><span>Cargo</span><span></span></div>`:''}${recordList(people,member=>`<div class="record-row team-person team-grid" data-testid="member-${html(member.user_id)}"><span class="record-symbol neutral">${html(initials(member.name))}</span><span class="record-main"><strong>${html(member.name)}</strong>${member.email?`<small class="team-email">${html(member.email)}</small>`:''}</span><span class="team-load">${member.team_id?`<strong class="team-membership">${html(app.team(member.team_id)?.name||'')}</strong>`:''}${openOrderCount(app,member)}</span><span class="team-tags">${awayToday(app,member)?badge('Ausente','amber'):''}${badge(roleLabel(member),member.role==='admin'?'red':member.role==='manager'?'amber':'neutral')}</span><div class="heading-actions team-row-actions">${linkedOrders(app,'assignee',member)}${manage?button('member-edit','Editar','SquarePen','secondary','',member.user_id):''}${manage?moreActions(button('member-plan','Férias, horário e carga','CalendarDays','secondary','',member.user_id)+(app.can('order:assign')&&data.members.length>1?button('member-handover','Passar todas as encomendas','ArrowUpRight','secondary','',member.user_id):'')+(member.protected?'':button('member-remove','Remover acesso','Trash2','secondary','',member.user_id)),'Ações da pessoa'):''}</div></div>`,'pessoas',{symbol:'Users',searched:Boolean(search||filter)})}`;
}
function rolesSection(app,data){
  return `<section class="page-section" data-testid="team-roles"><div class="section-heading"><h2>Cargos e permissões</h2>${button('role-new','Novo','Plus','secondary','','','aria-label="Novo cargo"')}</div>
    <p class="field-help">Crie cargos para cada responsabilidade. Os cargos de sistema são protegidos.</p>
    ${recordList(data.custom_roles||[],r=>{const count=data.members.filter(m=>roleKey(m)===r.id).length;return `<div class="record-row team-role-row" data-testid="custom-role-${html(r.id)}"><span class="record-main"><strong>${html(r.name)}</strong><small>${count} ${count===1?'pessoa':'pessoas'} · ${r.permissions.length} permissões</small></span><div class="heading-actions">${button('role-edit','Editar','SquarePen','secondary','',r.id)}${moreActions(button('role-delete','Eliminar cargo','Trash2','secondary','',r.id),'Ações do cargo')}</div></div>`;},'cargos personalizados',{symbol:'Shield',text:'Os cargos de sistema já cobrem administração, gestão e colaboração.'})}
    <details class="other-details"><summary>Cargos de sistema ${badge('Protegidos','neutral')}</summary>${(data.system_roles||[]).map(r=>`<details class="supplier-info"><summary>${html(r.name)}</summary><ul>${r.permissions.map(p=>`<li>${html(p)}</li>`).join('')}</ul></details>`).join('')}</details></section>`;
}
export default {
  async load(app) {
    const [data,metrics,handovers]=await Promise.all([api('/team'),app.can('order:read')?api('/team/metrics').catch(()=>null):null,app.can('order:read')?api('/handovers').then(d=>d.items,()=>[]):[]]);
    app.teamData=data; app.teamMetrics=metrics; app.handovers=handovers; app.members=data.members; app.teams=data.teams;
  },
  view(app) {
    const data=app.teamData,manage=app.can('team:manage');
    return pageHeading('Equipa',`${data.members.length} ${data.members.length===1?'pessoa':'pessoas'} · ${data.teams.length} ${data.teams.length===1?'equipa':'equipas'}`,manage?button('team-invite',app.demo?'Nova pessoa':'Convidar pessoa','UserPlus','primary'):'')+
      `${peopleList(app,data,manage)}<div class="team-layout"><div>${handoverSection(app)}${metricsSection(app)}</div><div><section class="page-section"><div class="section-heading"><h2>Equipas</h2>${manage?button('team-new','Nova equipa','Users','secondary'):''}</div>${recordList(data.teams,team=>`<div class="record-row team-group-row" data-testid="team-${html(team.id)}"><span class="record-main"><strong>${html(team.name)}</strong>${openOrderCount(app,team)}</span><div class="heading-actions">${linkedOrders(app,'team',team)}${manage?button('team-rename','Editar','SquarePen','secondary','',team.id)+moreActions(button('team-delete','Eliminar equipa','Trash2','secondary','',team.id),'Ações da equipa'):''}</div></div>`,'equipas',{symbol:'Users'})}</section>${manage?rolesSection(app,data):''}${
      manage&&!app.demo?`<section class="page-section"><h2>Convites pendentes</h2>${recordList(data.invites||[],invite=>`<div class="record-row team-invite-row" data-testid="pending-invite-${html(invite.id)}"><span class="record-main"><strong>${html(invite.name||invite.email)}</strong><small>${html(invite.email)} · ${html(roleLabel(invite))}</small></span>${button('invite-revoke','Revogar','X','text-btn','',invite.id)}</div>`,'convites pendentes',{symbol:'Mail'})}</section>`:''}</div></div>`;
  },
  inputs:{'team-search'(app,el){app.teamSearch=el.value;app.render();}},
  changes:{'team-role-filter'(app,el){app.teamRoleFilter=el.value;app.render();}},
  actions:{
    ...planningActions,
    'team-unassigned'(app){if(app.ui.page!=='equipa'||!unassignedCount(app))return;delete app.orderParty;app.orderFilters={assignee:'none',period:'open',sort:'due',offset:0};return app.go('encomendas');},
    'team-orders'(app,el){if(app.ui.page!=='equipa'||!app.can('order:read'))return;const {value,id}=el.dataset;
      const row=value==='assignee'?app.teamData?.members.find(m=>m.user_id===id):value==='team'?app.teamData?.teams.find(t=>t.id===id):null;if(!row)return;delete app.orderParty;app.orderFilters={[value]:id,period:'open',sort:'due',offset:0};return app.go('encomendas');},
    'team-invite'(app){if(!app.can('team:manage'))return;app.pop(app.demo?'Nova pessoa fictícia':'Convidar pessoa',form('invite-save',peopleFields(app)+(app.demo?'<p class="field-help">Registo fictício nesta demonstração; não cria uma conta real.</p>':'<p class="field-help">O convite será disponibilizado quando a pessoa entrar com o email verificado. Não é enviado email.</p>'),app.demo?'Criar pessoa':'Criar convite'));},
    'team-new'(app){if(!app.can('team:manage'))return;app.editTeam='';app.pop('Nova equipa',form('team-save',field('name','Nome','','required maxlength="40"')));},
    'team-rename'(app,el){if(!app.can('team:manage'))return;app.editTeam=el.dataset.id;app.pop('Editar equipa',form('team-save',field('name','Nome',app.team(el.dataset.id).name,'required maxlength="40"')));},
    'team-delete'(app,el){if(!app.can('team:manage'))return;const row=app.team(el.dataset.id);if(!row)return;app.confirm({title:'Eliminar equipa',text:`Eliminar ${row.name}? As pessoas ficam sem equipa, mas mantêm cargos e encomendas.`,label:'Eliminar',run:async()=>{await api('/team/teams/'+row.id,{method:'DELETE'});await app.reload();app.toast('Equipa eliminada.');}});},
    'member-edit'(app,el){if(!app.can('team:manage'))return;const member=app.member(el.dataset.id);if(!member)return;app.editMember=member;app.pop('Editar pessoa',form('member-save',peopleFields(app,member)));},
    'member-remove'(app,el){if(!app.can('team:manage'))return;const member=app.member(el.dataset.id);if(!member||member.protected)return;
      app.confirm({title:'Remover acesso',text:`Remover ${member.name} desta empresa? O histórico é preservado. Reatribua primeiro as encomendas em aberto e suspenda rotinas da pessoa. A conta global não é eliminada.`,label:'Remover acesso',run:async()=>{await api('/team/members/'+member.user_id+'?expected_revision='+(member.membership_revision??0),{method:'DELETE'});await app.reload();app.toast('Acesso removido.');}});},
    'role-new'(app){if(!app.can('team:manage'))return;app.editRole=null;app.pop('Novo cargo',roleForm(app));},
    'role-edit'(app,el){if(!app.can('team:manage'))return;const role=(app.teamData.custom_roles||[]).find(r=>r.id===el.dataset.id);if(!role)return;app.editRole=role;app.pop('Editar cargo',roleForm(app,role));},
    'role-delete'(app,el){if(!app.can('team:manage'))return;const role=(app.teamData.custom_roles||[]).find(r=>r.id===el.dataset.id);if(!role)return;const revision=app.teamData.roles_revision;app.confirm({title:'Eliminar cargo',text:`Eliminar ${role.name}? Reatribua primeiro as pessoas e revogue convites deste cargo.`,label:'Eliminar cargo',run:async()=>{await api(`/team/roles/${role.id}?expected_revision=${revision}`,{method:'DELETE'});await app.reload();app.toast('Cargo eliminado.');}});},
    'invite-revoke'(app,el){if(!app.can('team:manage'))return;app.confirm({title:'Revogar convite',text:'A pessoa deixará de poder aceitar este convite.',label:'Revogar',run:async()=>{await api(`/team/invites/${el.dataset.id}`,{method:'DELETE'});await app.reload();}});}
  },
  forms:{
    ...planningForms,
    async 'invite-save'(app,el,data){await api(app.demo?'/team/people':'/team/invites',{method:'POST',body:{name:data.name,email:data.email,role:data.role,team_id:data.team_id||null,location_ids:checkedLocations(data)}});app.dismiss();await app.reload();app.toast(app.demo?'Pessoa fictícia criada.':'Convite criado.');},
    async 'team-save'(app,el,data){await api('/team/teams'+(app.editTeam?'/'+app.editTeam:''),{method:app.editTeam?'PATCH':'POST',body:data});app.dismiss();await app.reload();},
    async 'member-save'(app,el,data){const m=app.editMember;if(!m)return;await api(`/team/members/${m.user_id}`,{method:'PATCH',body:{name:data.name,...(data.role?{role:data.role}:{}),team_id:data.team_id,location_ids:checkedLocations(data),expected_revision:m.membership_revision??0}});app.dismiss();await app.refreshSession();await app.reload();app.toast('Pessoa atualizada.');},
    async 'role-save'(app,el,data){const r=app.editRole;await api('/team/roles'+(r?'/'+r.id:''),{method:r?'PATCH':'POST',body:{name:data.name,permissions:Object.keys(data).filter(k=>k.startsWith('perm_')&&data[k]==='on').map(k=>k.slice(5)),expected_revision:app.teamData.roles_revision??0}});app.dismiss();await app.reload();app.toast('Cargo guardado.');}
  }
};
