import {backupCheckActions,backupCheckChanges} from './backup-check.js';
import {api} from '../api.js';
import {badge,button,field,html,icon,pageHeading,select} from '../ui.js';
import {rulesSection,ruleForms} from './rules.js';
import {checkbox,form,recordList,textarea,textField} from './shared.js';

const summaries = {conta:'O seu nome e os avisos que recebe.', empresa:'Identidade, contactos e estabelecimentos.', operacao:'Alertas, limites por etapa, prioridades e campos.',
  regras:'Preços, limites, entregas, zonas e avisos.', modulos:'O que está ligado e o plano da empresa.', dados:'Cópias de dados e registo de alterações.', suporte:'Pedidos à equipa do Cais.', plataforma:'Empresas, planos e pedidos.'};

// Cada cartão diz ao que serve, ao lado do que se pode mudar.
const about = {'A minha conta':'Como aparece aos colegas e que avisos recebe.','Empresa':'Nome, cores e contactos usados na aplicação e nos documentos.','Identidade visual':'O logótipo que aparece no menu e nos PDF.','Estabelecimentos':'Os locais onde recebe, guarda e entrega.','Regras de acompanhamento':'Quando o Cais deve alertar e como ordena as prioridades.','Confirmação nos estados finais':'Estados que só fecham com entrega ou levantamento confirmado.','Campos personalizados':'Informação própria da empresa em cada encomenda.','Regras comerciais':'Preços, limites, entregas, zonas e avisos a clientes.','Módulos':'As áreas que a empresa usa.','Plano da empresa':'O que está incluído.','Dados e auditoria':'Cópias dos dados e registo de alterações.','Suporte':'Pedidos à equipa do Cais.'};
const describe = body => body.replace(/<h2([^>]*)>([^<]+)<\/h2>/g,(all,attrs,title) => about[title] ? `<div class="settings-about"><h2${attrs}>${title}</h2><p class="field-help">${about[title]}</p></div>` : all);

function categories(app, groups) {
  const available = groups.filter(([, , , body]) => body);
  const current = available.find(([key]) => key===app.ui.params[0]) || available[0];
  return pageHeading('Definições',summaries[current[0]],'',{rail:`<nav class="settings-links flow-tabs" aria-label="Categorias das definições">
${available.map(([key,title,symbol])=>`<a href="#definicoes/${key}" data-act="go" data-value="definicoes/${key}" data-testid="settings-${key}" ${key===current[0]?'aria-current="page"':''}>${icon(symbol,18)}${title}</a> `).join('')}</nav>`}) + `<div class="settings-layout">
    <div class="settings-panel" data-testid="settings-panel">${describe(current[3])}</div>
  </div>`;
}

const decisionWeights = [
  ['overdue', 'Prazo ultrapassado', 30], ['near_due', 'Proximidade do prazo', 15],
  ['blocked', 'Encomenda bloqueada', 15], ['supplier_risk', 'Risco do fornecedor', 10],
  ['inactivity', 'Tempo sem atividade', 10], ['commercial_commitment', 'Compromisso comercial', 10],
  ['missing_items', 'Artigos em falta', 5], ['manual_priority', 'Prioridade manual', 5],
];

// A chave só se vê uma vez: criada ou renovada, mostra-se da mesma forma.
const showKey=(app,d,cargo)=>app.pop(d.old_until?'Chave renovada':'Chave criada',cargo?`<label>Chave (mostrada uma vez)<input readonly value="${html(d.token)}"></label><p>No Cais Carga, abra Definições, Resposta ao WoobzY, e cole esta chave com o endereço ${html(location.origin)}. Deixa de funcionar a ${html(d.expires_at.slice(0,10).split('-').reverse().join('/'))}: antes disso, renove-a aqui.${d.old_until?' A antiga ainda funciona até '+html(d.old_until.slice(0,10).split('-').reverse().join('/'))+', para ter tempo de trocar.':''}</p>`:`<label>Token (mostrado uma vez)<input readonly value="${html(d.token)}"></label><p>Endpoint: GET /api/integration/events. Enviar token no cabeçalho Authorization: Bearer.</p>`);
export default {
  async load(app) { await app.refreshSession(); app.support=app.demo?null:await api('/support').catch(err=>({items:[],error:err.message})); app.platform=app.session.user.platform_admin?await api('/platform/overview').catch(err=>({error:err.message})):null; },
  view(app) {
    const {tenant, user} = app.session;
    const notifications = [['assigned', 'Atribuições'], ['status', 'Alterações de estado'], ['notes', 'Notas'], ['deadlines', 'Prazos']];
    const profile = `<section class="page-section"><h2>A minha conta</h2>${form('profile-save', textField('name', 'Nome', user.name, 80, true) + `<fieldset class="notification-options"><legend>Notificações na aplicação</legend>${notifications.map(([key, label]) => checkbox(key, label, user.notify[key])).join('')}</fieldset>`)}</section>`;
    const support=`<section class="page-section"><div class="section-heading"><h2>Suporte</h2>${button('support-new','Novo pedido','Plus','secondary')}</div>${app.support?.error?html(app.support.error):recordList(app.support?.items||[],t=>`<div class="record-row"><span class="record-main"><strong>${html(t.subject)}</strong><small>${html(t.message)}</small>${t.reply?`<p class="preserve-lines">Resposta: ${html(t.reply)}</p>`:''}</span>${badge(t.state==='resolved'?'Resolvido':'Em aberto',t.state==='resolved'?'green':'amber')}</div>`,'pedidos de suporte',{symbol:'CircleHelp'})}</section>`;
    const platform=app.session.user.platform_admin?`<section class="page-section"><h2>Administração da plataforma</h2>${button('platform-plans','Planos e limites','Settings','secondary')}${app.platform?.error?html(app.platform.error):`<dl class="detail-grid"><div><dt>Empresas</dt><dd>${app.platform?.companies||0}</dd></div><div><dt>Utilizadores</dt><dd>${app.platform?.users||0}</dd></div><div><dt>Pedidos em aberto</dt><dd>${app.platform?.open_tickets||0}</dd></div></dl>${recordList(app.platform?.tickets||[],t=>`<div class="record-row"><span class="record-main"><strong>${html(t.subject)}</strong><small>${html(t.message)}</small></span>${button('support-reply','Responder','Check','secondary',t.id)}</div>`,'pedidos')}</section>`}`:'';
    const account = ['conta','Conta','UserRound',profile];
    const extras = app.demo ? [] : [['suporte','Suporte','CircleHelp',support], ['plataforma','Plataforma','Shield',platform]];
    if (!app.can('settings:manage')) return categories(app,[account,...extras]);
    const locations=`<section class="page-section"><h2>Estabelecimentos</h2>${recordList(tenant.locations||[],l=>`<div class="record-row"><span><strong>${html(l.name)}</strong><small>${html(l.address||'Sem morada')}</small></span></div>`,'estabelecimentos',{symbol:'Building2'})}<details class="settings-add" ${tenant.locations?.length?'':'open'}><summary class="btn secondary">${icon('Plus')}Novo estabelecimento</summary>${form('location-save',`<div class="form-grid">${textField('name','Nome do estabelecimento','',80,true)+textField('address','Morada','',200)}</div>`,'Adicionar')}</details></section>`;
    const plan=tenant.plan||{};
    const entitlement=`<section class="page-section"><h2>Plano da empresa</h2><p>${html({unlimited:'Sem limite',trial:'Experimental',starter:'Inicial',pro:'Profissional'}[plan.plan]||'Sem limite')}${plan.monthly_limit?' · Limite mensal: '+plan.monthly_limit:''}${plan.trial_until?' · Até '+html(plan.trial_until):''}</p><p class="field-help">Plano administrado pelo operador da plataforma; não há cobrança automática.</p></section>`;
    const flags=tenant.module_flags||{};
    const modules=`<section class="page-section"><h2>Módulos</h2>${form('modules-save',checkbox('portals','Portais de cliente e fornecedor',flags.portals!==false)+checkbox('recurrences','Encomendas recorrentes',flags.recurrences!==false)+checkbox('imports','Importações de dados',flags.imports!==false)+checkbox('integration','API de eventos e webhooks',flags.integration!==false))}${flags.integration!==false?button('integration-open','Gerir integrações','Link','secondary'):''}<p class="field-help">Desativar um módulo suspende novas operações e os acessos externos associados.</p></section>`;
    const fields = `<section class="page-section"><div class="section-heading"><h2>Campos personalizados</h2>${button('custom-field-new','Adicionar campo','Plus','secondary')}</div>${recordList(tenant.custom_fields||[],f=>`<div class="record-row"><span><strong>${html(f.label)}</strong><small>${html({text:'Texto',number:'Número',date:'Data',select:'Opções'}[f.type]||f.type)}${f.required?' · Obrigatório':''}</small></span></div>`,'campos',{symbol:'ListChecks',text:'Acrescente informação própria da empresa às encomendas.'})}</section>`;
    const security=`<section class="page-section"><h2>Dados e auditoria</h2><div class="record-list">${[
      ['Cópia lógica','Exporta os dados num ficheiro JSON não cifrado, sem anexos nem credenciais (até 5 000 registos por coleção). Pode conter dados pessoais: guarde-o num local protegido. Evite alterar registos enquanto decorre a exportação, pois não é uma cópia instantânea.',button('workspace-backup','Exportar cópia lógica','Download','secondary')],
      ['Verificação','Confirma que um ficheiro exportado está completo e legível.',button('workspace-backup-check','Verificar cópia lógica','ShieldCheck','secondary')],
      ['Auditoria','Mostra quem alterou o quê, e quando.',button('workspace-audit','Ver auditoria','History','secondary')]
    ].map(([title,text,action])=>`<div class="record-row settings-task"><span class="record-main"><strong>${title}</strong><small>${text}</small></span>${action}</div>`).join('')}</div></section>`;
    const rules = tenant.operational_rules || {risk_days:2,escalation_days:3};
    const operating = `<section class="page-section"><h2>Regras de acompanhamento</h2>${form('operational-save', `<fieldset><legend>Alertas (dias)</legend>`+field('risk_days','Antecedência para risco',rules.risk_days,'type="number" min="1" max="14" required') + field('escalation_days','Atraso até alertar gestores',rules.escalation_days,'type="number" min="1" max="30" required') + field('stale_days','Sem atividade até alertar',rules.stale_days||3,'type="number" min="1" max="90" required') + `</fieldset><fieldset><legend>Limite por etapa (dias)</legend>` + field('sla_days','Limite geral',rules.sla_days||7,'type="number" min="1" max="180" required') + (tenant.statuses||[]).filter(s=>!s.closed).map(s=>field('sla_'+s.id,html(s.name),rules.stage_sla?.[s.id]||'',`type="number" min="1" max="180" placeholder="${html(rules.sla_days||7)}"`)).join('') + `<p class="field-help">Uma etapa em branco usa o limite geral.</p></fieldset><fieldset class="settings-choices"><legend>Automatismos</legend>` + checkbox('auto_priority','Elevar a prioridade ao criar encomendas com prazo próximo',rules.auto_priority) + checkbox('auto_assign','Atribuir automaticamente pela carga quando não é escolhido responsável',rules.auto_assign) + `</fieldset><fieldset><legend>Pesos da prioridade calculada</legend>${decisionWeights.map(([key,label,initial])=>field("weight_"+key,label,rules.priority_weights?.[key]??initial,'type="number" min="0" max="100" step="1" required')).join('')}<p class="field-help">Use 0 para excluir um fator. A pontuação não altera a prioridade escolhida na ficha.</p></fieldset>`,'Guardar regras')}</section>`;
    const business = `<section class="page-section"><h2>Empresa</h2>${form('settings-save', `<fieldset><legend>Identidade</legend><div class="form-grid settings-identity">${textField('company_name', 'Nome da empresa', tenant.name, 80, true)}${field('prefix', 'Prefixo das encomendas', tenant.prefix, 'required pattern="[A-Z0-9]{1,6}" maxlength="6"')}${field('primary', 'Cor principal', tenant.brand.primary, 'type="color"')}${field('accent', 'Cor de destaque', tenant.brand.accent, 'type="color"')}</div></fieldset><fieldset><legend>Contactos nos documentos</legend><div class="form-grid">${field('email', 'Email', tenant.contact.email, 'type="email" maxlength="120"')}${textField('phone', 'Telefone', tenant.contact.phone, 32)}${textField('address', 'Morada', tenant.contact.address, 200)}${textField('website', 'Website', tenant.contact.website, 120)}${textField('tax_id', 'NIF', tenant.contact.tax_id, 20)}</div></fieldset>`)}</section>`;
    const confirmation = `<section class="page-section"><h2>Confirmação nos estados finais</h2><p class="field-help">Entregue e Levantada exigem sempre confirmação.</p>${form('status-delivery-save',tenant.statuses.filter(s=>s.closed).map(s=>checkbox('delivery_'+s.id, s.name, s.requires_delivery || ['entregue','levantada','levantado'].includes(s.name.toLowerCase()),['entregue','levantada','levantado'].includes(s.name.toLowerCase())?'disabled':'')).join(''),'Guardar estados')}</section>`;
    const logo = app.demo ? '' : `<section class="page-section"><h2 data-testid="settings-logo-title">Identidade visual</h2>${form('logo-save','<label>Logótipo (PNG/JPG/WebP)<input type="file" name="file" data-testid="input-logo-file" accept="image/png,image/jpeg,image/webp" required></label>','Carregar logótipo')}</section>`;
    return categories(app, [
      account,
      ['empresa','Empresa','Building2',business+logo+locations],
      ['operacao','Operação','ListChecks',operating+confirmation+fields],
      ['regras','Regras','ShieldCheck',rulesSection(app)],
      ['modulos','Módulos','Layers',app.demo ? '' : modules+entitlement],
      ['dados','Dados','History',security],
      ...extras
    ]);
  },
  changes:backupCheckChanges,
  actions: {
    ...backupCheckActions,
    async 'platform-plans'(app){const d=await api('/platform/plans');app.plans=d.items;app.pop('Planos de empresas',recordList(d.items,t=>`<div class="record-row"><span>${html(t.name)} · ${html(t.plan?.plan||'unlimited')}</span>${button('platform-plan-edit','Configurar','SquarePen','secondary',t.id)}</div>`,'empresas'));},
    'platform-plan-edit'(app,el){const c=app.plans.find(t=>t.id===el.dataset.value),p=c.plan||{};app.planCompany=c.id;app.pop('Plano: '+c.name,form('platform-plan-save',select('plan','Plano',[['unlimited','Sem limite'],['trial','Experimental'],['starter','Inicial'],['pro','Profissional']],p.plan||'unlimited')+field('monthly_limit','Limite de novas encomendas por mês (0 = sem limite)',p.monthly_limit||0,'type="number" min="0" max="1000000" required')+field('trial_until','Fim experimental',p.trial_until||'','type="date"')+'<p>Não é efetuada qualquer cobrança. O limite impede apenas novas encomendas.</p>'));},
    async 'integration-open'(app){const [keys,hook]=await Promise.all([api('/integration/keys'),api('/integration/webhook')]);app.pop('Integrações',`<h3>Chaves de ligação</h3><p>Cada chave vale até 90 dias e só lê a lista de acontecimentos, sem dados pessoais. Para o Cais Carga dar as entregas como feitas, a chave tem de poder atualizar encomendas.</p>${form('integration-key-save',textField('name','Nome da integração','',80,true)+field('days','Validade (dias)',30,'type="number" min="1" max="90" required')+checkbox('cargo','Pode atualizar encomendas (Cais Carga)',false),'Criar chave')}${recordList(keys.items,k=>`<div class="record-row"><span>${html(k.name)} · ${html(k.expires_at.slice(0,10))}${k.cargo?' · atualiza encomendas':''}${k.renewed?' · renovada, a antiga ainda serve até esta data':''}</span>${k.renewed?'':button('integration-renew','Renovar','RefreshCw','secondary',k.id)}${button('integration-revoke','Revogar','X','secondary',k.id)}</div>`,'chaves')}<h3>Webhook HTTPS</h3>${hook.enabled?`<p>${html(hook.url)} · ${html(hook.last_error||'Ativo')}</p>${button('webhook-disable','Desativar','X','secondary')}`:form('webhook-save',field('url','Destino HTTPS','','type="url" required maxlength="500"'),'Ativar webhook')}<p class="field-help">O operador tem de autorizar o domínio no servidor. São enviados apenas identificadores, tipo e data de evento.</p>`);},
    async 'integration-renew'(app,el){const d=await api('/integration/keys/'+el.dataset.value+'/renew',{method:'POST'});if(app.dashboard)app.dashboard.cargo_key=null;showKey(app,d,d.cargo);},
    async 'integration-revoke'(app,el){await api('/integration/keys/'+el.dataset.value,{method:'DELETE'});app.dismiss();app.toast('Chave revogada.');},
    async 'webhook-disable'(app){await api('/integration/webhook',{method:'DELETE'});app.dismiss();app.toast('Webhook desativado.');},
    'custom-field-new'(app){app.pop('Novo campo personalizado',form('custom-field-save',textField('label','Nome do campo','',40,true)+select('type','Tipo',[['text','Texto'],['number','Número'],['date','Data'],['select','Opções']],'text')+textField('options','Opções separadas por vírgula','',400)+checkbox('required','Obrigatório',false)));},
    'support-new'(app){app.pop('Novo pedido de suporte',form('support-save',textField('subject','Assunto','',120,true)+select('category','Categoria',[['technical','Técnico'],['billing','Comercial'],['privacy','Privacidade'],['other','Outro']],'technical')+textarea('message','Mensagem (evite dados pessoais ou segredos)','',3000),'Enviar'));},
    'support-reply'(app,el){app.supportReply=el.dataset.value;app.pop('Responder ao pedido',form('support-reply-save',textarea('reply','Resposta','',3000)+checkbox('resolve','Marcar como resolvido',true),'Enviar resposta'));}
  },
  forms: {
    ...ruleForms,
    async 'platform-plan-save'(app,el,data){await api('/platform/plans/'+app.planCompany,{method:'PUT',body:{plan:data.plan,monthly_limit:Number(data.monthly_limit),trial_until:data.trial_until||null}});app.dismiss();await app.reload();app.toast('Plano atualizado.');},
    async 'modules-save'(app,el,data){await api('/workspace/modules',{method:'PUT',body:Object.fromEntries(['portals','recurrences','imports','integration'].map(k=>[k,data[k]==='on']))});await app.refreshSession();app.render();app.toast('Módulos atualizados.');},
    async 'integration-key-save'(app,el,data){showKey(app,await api('/integration/keys',{method:'POST',body:{name:data.name,days:Number(data.days),cargo:data.cargo==='on'}}),data.cargo==='on');},
    async 'webhook-save'(app,el,data){const d=await api('/integration/webhook',{method:'PUT',body:{url:data.url}});app.pop('Webhook ativo',`<label>Segredo HMAC (mostrado uma vez)<input readonly value="${html(d.secret)}"></label><p>Valide X-Cais-Signature e deduplique Idempotency-Key.</p>`);},
    async 'custom-field-save'(app,el,data){const existing=app.session.tenant.custom_fields||[];await api('/workspace/custom-fields',{method:'PUT',body:{items:[...existing,{label:data.label,type:data.type,options:data.options.split(',').map(s=>s.trim()).filter(Boolean),required:data.required==='on'}]}});app.dismiss();await app.refreshSession();app.render();app.toast('Campo criado.');},
    async 'logo-save'(app,el){await api('/workspace/logo',{method:'POST',form:new FormData(el)});await app.refreshSession();app.render();app.toast('Logótipo atualizado.');},
    async 'location-save'(app,el,data){await api('/locations',{method:'POST',body:data});await app.refreshSession();app.render();app.toast('Estabelecimento adicionado.');},
    async 'support-save'(app,el,data){await api('/support',{method:'POST',body:data});app.dismiss();await app.reload();app.toast('Pedido enviado.');},
    async 'support-reply-save'(app,el,data){await api('/platform/support/'+app.supportReply,{method:'POST',body:{reply:data.reply,resolve:data.resolve==='on'}});app.dismiss();await app.reload();app.toast('Resposta enviada.');},
    async 'status-delivery-save'(app,el,data) { const items=app.session.tenant.statuses.map(s=>({...s,requires_delivery:!!s.closed && (data['delivery_'+s.id]==='on' || ['entregue','levantada','levantado'].includes(s.name.toLowerCase()))})); await api('/workspace/statuses',{method:'PUT',body:{items}}); await app.refreshSession(); app.render(); app.toast('Estados guardados.'); },
    async 'operational-save'(app, el, data) {
      await api('/workspace',{method:'PATCH',body:{operational_rules:{risk_days:Number(data.risk_days),escalation_days:Number(data.escalation_days),auto_priority:data.auto_priority==='on',auto_assign:data.auto_assign==='on',stale_days:Number(data.stale_days),sla_days:Number(data.sla_days),priority_weights:Object.fromEntries(decisionWeights.map(([key,,initial])=>[key,Number(data['weight_'+key]??initial)])),stage_sla:Object.fromEntries(Object.entries(data).filter(([k,v])=>k.startsWith('sla_')&&k!=='sla_days'&&v).map(([k,v])=>[k.slice(4),Number(v)]))}}});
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