import {activity,cents,count,createOrder,dashboard,dateKey,filterOrders,isActive,isLate,modes,money,plusDays,seed,stage,stageNames,workspaces} from './model.mjs';
const $=s=>document.querySelector(s);
const e=s=>String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[c]);
const day=()=>dateKey();
const short=s=>s.split('-').reverse().slice(0,2).join('/');
const ago=s=>new Intl.DateTimeFormat('pt-PT',{timeZone:'Europe/Lisbon',dateStyle:'short',timeStyle:'short'}).format(new Date(s));
const prefs='woobzy.comercial.demo.v1.company';
const key=c=>'woobzy.comercial.demo.v1.'+c;
const readPref=()=>{try{const c=localStorage.getItem(prefs);return Object.hasOwn(workspaces,c)?c:'distribution';}catch{return 'distribution';}};
let workspace=readPref(),orders=[],status='all',query='',launcher=null;
const list=$("#results"),box=$("#modal"),content=$("#modal-content");
if(/^#(?:inicio|tarefas|agenda|notas|ronda|planta|ocorrencias|relatorios|pedidos|oportunidades|definicoes)$/.test(location.hash)){
  location.replace(new URL('./faro.html'+location.hash,location.href));
}
function load(){
   try{
    const raw=JSON.parse(localStorage.getItem(key(workspace)));
    if(Array.isArray(raw)&&raw.length&&raw.every(o=>o&&typeof o.id==='string'&&Array.isArray(o.lines)&&Array.isArray(o.history)))return raw;
   }catch{}
   return seed(workspace);
}
orders=load();
function persist(){
 try{localStorage.setItem(key(workspace),JSON.stringify(orders));return true;}catch{return false;}
}
const filters=[['all','Todas'],['new','Registadas'],['ordered','Encomendadas'],['partial','Receção parcial'],['ready','Prontas'],['delivering','Entrega parcial'],['late','Em atraso'],['done','Concluídas'],['cancelled','Canceladas']];
function render(){
  const m=dashboard(orders,day());
  $("#company-name").textContent=workspaces[workspace].company;
  $("#workspace-switch").innerHTML=Object.entries(workspaces).map(([id,w])=>`<button type="button" data-company="${id}" aria-pressed="${workspace===id}">${w.title}</button>`).join('');
  $("#metrics").innerHTML=[['Em curso',m.busy,'active',''],['Fora de prazo',m.late,'late','late'],['Prontas',m.ready,'ready','ready'],['Saldo por pagar',money(m.balance),'','']].map(([title,n,view,cl])=>view?`<button type="button" class="metric ${cl}" data-view="${view}" aria-pressed="${status===view}"><span>${title}</span><strong>${n}</strong></button>`:`<div class="metric"><span>${title}</span><strong>${n}</strong></div>`).join('');
  $("#filters").innerHTML=filters.map(([id,label])=>`<button type="button" data-view="${id}" aria-pressed="${status===id}">${label}</button>`).join('');
  document.querySelectorAll('.sections [data-view]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.view===status)));
  renderList();
}
function renderList(){
 const found=filterOrders(orders,{q:query,status},day());
 $("#count").textContent=(query||status!=='all')?`${found.length} de ${orders.length} encomendas`:'';
 if(!found.length){list.innerHTML='<p class="empty">Nenhuma encomenda corresponde à pesquisa ou ao filtro.</p>';return;}
 list.innerHTML=`<table class="data-table"><caption class="sr">Encomendas filtradas</caption><thead><tr><th scope="col">Cliente / referência</th><th scope="col">Estado</th><th scope="col">Prazo</th><th scope="col">Responsável</th><th scope="col">Próxima ação</th></tr></thead><tbody>${found.map(o=>{
   const s=stage(o),late=isLate(o,day()),n=count(o);
   return `<tr><td><button class="order-link" type="button" data-open="${e(o.id)}">${e(o.client)}<span class="mono">${e(o.id)} · ${e(modes[o.mode])}</span></button></td><td data-label="Estado"><span class="badge ${s}">${stageNames[s]}</span></td><td data-label="Prazo"><span class="due${late?' overdue':''}">${e(o.due===day()?'Hoje':short(o.due))}</span>${late?'<small class="overdue">Vencido</small>':''}</td><td data-label="Responsável">${e(o.owner)}</td><td data-label="Próxima ação">${isActive(o)?e(o.next):n.total>o.paid&&!o.cancelled?'Fechar saldo':'—'}</td></tr>`;
 }).join('')}</tbody></table>`;
}
const field=(name,label,value='',attrs='')=>`<label>${label}<input name="${name}" value="${e(value)}" ${attrs}></label>`;
const dateField=(name,label,value)=>field(name,label,value,'type="date" required');
function header(title,sub=''){return `<div class="modal-head"><div><p class="eyebrow">${sub||'WOOBZY GESTÃO'}</p><h2 id="modal-heading">${title}</h2></div><button type="button" class="secondary" data-close aria-label="Fechar">×</button></div>`;}
function show(title,body,sub=''){
 if(!box.open){launcher=document.activeElement;box.showModal();}
 content.innerHTML=header(title,sub)+`<div class="modal-body">${body}</div>`;
 content.querySelector('[data-close]').focus();
}
const actions=(label)=>`<div class="modal-actions"><button type="button" class="secondary" data-close>Voltar</button><button type="submit" class="primary">${label}</button></div>`;
const error='<p class="error" role="alert"></p>';
function line(){
 return `<div class="line-grid">${field('sku','Referência','','maxlength="32" required')}${field('title','Artigo','','maxlength="100" required')}${field('qty','Unidades','1','type="number" min="1" max="9999" step="1" required')}${field('price','Preço unit. (€)','','inputmode="decimal" placeholder="0,00"')}<button type="button" class="secondary" data-remove aria-label="Remover este artigo">−</button></div>`;
}
function create(){
 show('Nova encomenda',`<p class="modal-note">Regista um pedido fictício para testar o fluxo. Não introduzas contactos, moradas nem dados reais.</p>
  <form data-form="create"><div class="form-grid">${field('client','Cliente de exemplo','','maxlength="100" required')}${field('owner','Responsável','','maxlength="80" required')}${field('supplier','Fornecedor','','maxlength="80"')}${dateField('due','Prazo prometido',plusDays(day(),2))}
  <fieldset class="radios wide"><legend>Envio</legend><label><input type="radio" name="mode" value="delivery" checked> Entrega</label><label><input type="radio" name="mode" value="pickup"> Levantamento</label></fieldset>
  <div class="wide">${field('next','Próxima ação','','maxlength="160" required')}</div><label class="wide">Observações<textarea name="notes" rows="2" maxlength="500"></textarea></label></div>
  <h3>Artigos</h3><div id="order-lines">${line()}</div><button type="button" class="secondary" data-add>＋ Adicionar artigo</button>
  ${error}${actions('Criar encomenda')}</form>`,'REGISTO');
}
function detail(o,message=''){
 const s=stage(o), n=count(o);
 show(e(o.client),`<p class="modal-note"><span class="badge ${s}">${stageNames[s]}</span> · ${e(modes[o.mode])}</p>
 <dl class="facts"><div><dt>Responsável</dt><dd>${e(o.owner)}</dd></div><div><dt>Prazo</dt><dd>${e(o.due)}</dd></div><div><dt>Fornecedor</dt><dd>${e(o.supplier||'Não indicado')}</dd></div><div><dt>Próxima ação</dt><dd>${isActive(o)?e(o.next):'—'}</dd></div><div><dt>Total</dt><dd>${money(n.total)}</dd></div><div><dt>Por pagar</dt><dd>${money(n.total-o.paid)}</dd></div></dl>
 ${o.notes?`<p class="modal-note">${e(o.notes)}</p>`:''}
 ${message?`<p class="modal-note" role="status">${e(message)}</p>`:''}
 <section aria-label="Artigos">${o.lines.map(l=>`<article class="item"><h3>${e(l.title)}</h3><p>${e(l.sku)} · ${l.qty} pedidas · ${l.received} recebidas · ${l.delivered} entregues</p><div class="work-actions">
 ${!o.cancelled&&l.received<l.qty?`<button type="button" class="secondary" data-op="receive" data-order="${e(o.id)}" data-line="${e(l.id)}">Receber</button>`:''}${!o.cancelled&&l.delivered<l.received?`<button type="button" class="secondary" data-op="deliver" data-order="${e(o.id)}" data-line="${e(l.id)}">Entregar</button>`:''}</div></article>`).join('')}</section>
 <div class="work-actions">${s==='new'?`<button type="button" class="primary" data-op="order" data-order="${e(o.id)}">Marcar encomendada</button>`:''}${isActive(o)?`<button type="button" class="secondary" data-op="follow" data-order="${e(o.id)}">Editar seguimento</button>`:''}${!o.cancelled&&n.total>o.paid?`<button type="button" class="secondary" data-op="pay" data-order="${e(o.id)}">Registar pagamento</button>`:''}${isActive(o)&&!n.received&&!o.paid?`<button type="button" class="danger" data-op="cancel" data-order="${e(o.id)}">Cancelar encomenda</button>`:''}</div>
 <details><summary>Histórico (${o.history.length})</summary><ol class="history">${[...o.history].reverse().map(x=>`<li>${e(ago(x.at))} · ${e(x.text)}</li>`).join('')}</ol></details>`,e(o.id));
}
function operation(o,op,id){
 const l=o.lines.find(x=>x.id===id);
 const names={receive:'Registar receção',deliver:'Registar entrega',pay:'Registar pagamento',follow:'Editar seguimento',cancel:'Cancelar encomenda',order:'Marcar como encomendada'};
 let form='';
 if(op==='receive'||op==='deliver'){
  if(!l)return;
  const max=op==='receive'?l.qty-l.received:l.received-l.delivered;
  form=`<p class="modal-note">${e(l.title)} · Máximo: ${max} un.</p>${field('qty','Quantidade','1',`type="number" min="1" max="${max}" step="1" required`)}`;
 }else if(op==='pay')form=field('value','Montante (€)','','inputmode="decimal" required');
 else if(op==='follow')form=field('owner','Responsável',o.owner,'required maxlength="80"')+dateField('due','Prazo',o.due)+field('next','Próxima ação',o.next,'required maxlength="160"');
 else if(op==='cancel')form=field('reason','Motivo do cancelamento','','required maxlength="160"');
 else form='<p>O pedido ficará marcado como enviado ao fornecedor. A aplicação não envia mensagens nem faz encomendas automaticamente.</p>';
 show(names[op],`<form data-form="operation" data-op="${op}" data-id="${e(o.id)}" data-line="${e(id)}"><div class="form-grid">${form}</div>${error}<div class="modal-actions"><button type="button" class="secondary" data-open="${e(o.id)}">Voltar à encomenda</button><button class="primary" type="submit">Confirmar</button></div></form>`,e(o.id));
}
const guide=()=>show('Como funciona',`<ol><li>Regista a encomenda com artigos, prazo, responsável e próxima ação.</li><li>Marca o pedido como enviado. Ao receber material, regista as quantidades por artigo.</li><li>Entrega apenas as unidades recebidas. A encomenda fecha quando todos os artigos forem entregues.</li><li>Regista pagamentos à parte. Um saldo em aberto não altera quantidades nem o histórico.</li></ol><p class="modal-note">Os exemplos Distribuição e Serviços têm listas distintas apenas neste navegador. Não são contas de empresas nem isolamento para produção. Não introduzas informação real.</p>`,'DEMONSTRAÇÃO');
box.addEventListener('close',()=>{
 const old=launcher;
 if(old?.isConnected)old.focus();
 else $("#create").focus();
 launcher=null;
});
document.addEventListener('click',ev=>{
 const b=ev.target.closest('button');
 if(!b)return;
 if(b.id==='create')return create();
 if(b.id==='guide')return guide();
 if(b.hasAttribute('data-close'))return box.close();
 if(b.dataset.company){workspace=b.dataset.company;orders=load();status='all';query='';$("#query").value='';try{localStorage.setItem(prefs,workspace);}catch{}render();document.querySelector(`[data-company="${workspace}"]`).focus();return;}
 if(b.dataset.view){
  const area=b.closest('#metrics,.sections,#filters');status=b.dataset.view;render();
  area?.querySelector(`[data-view="${status}"]`)?.focus();return;
 }
 if(b.dataset.open){const row=orders.find(o=>o.id===b.dataset.open);if(row)detail(row);return;}
 if(b.dataset.op){const row=orders.find(o=>o.id===b.dataset.order);if(row)operation(row,b.dataset.op,b.dataset.line||'');return;}
 if(b.hasAttribute('data-add')){
  const lines=$("#order-lines");
  if(lines.children.length<30){lines.insertAdjacentHTML('beforeend',line());lines.lastElementChild.querySelector('input').focus();}return;
 }
 if(b.hasAttribute('data-remove')){
  const lines=$("#order-lines");
  if(lines.children.length>1){b.closest('.line-grid').remove();lines.lastElementChild.querySelector('input').focus();}return;
 }
 if(b.id==='reset')show('Repor a demonstração','<p>Substitui apenas os pedidos de teste da empresa selecionada. Os exemplos da outra empresa e o painel de Faro não são afetados.</p><div class="modal-actions"><button class="secondary" type="button" data-close>Voltar</button><button class="danger" type="button" data-reset-confirm>Repor exemplos</button></div>');
 if(b.hasAttribute('data-reset-confirm')){orders=seed(workspace);persist();box.close();render();$("#feedback").textContent='Dados de demonstração repostos.';}
});
$("#query").addEventListener('input',ev=>{query=ev.target.value;renderList();});
box.addEventListener('submit',ev=>{
 const f=ev.target;if(!f.dataset.form)return;ev.preventDefault();
 const raw=Object.fromEntries(new FormData(f));
 try{
  if(f.dataset.form==='create'){
   const lines=[...f.querySelectorAll('.line-grid')].map(r=>{const val=n=>r.querySelector(`[name="${n}"]`).value;return {sku:val('sku'),title:val('title'),qty:Number(val('qty')),price:cents(val('price'))};});
   const number=Math.max(240,...orders.map(x=>Number(x.id.split('-')[1])||0))+1;
   const o=createOrder({...raw,lines},'ENC-'+String(number));
   orders.push(o);const saved=persist();status='all';query='';$("#query").value='';render();detail(o,saved?'Encomenda de teste guardada.':'Criada nesta sessão; o navegador não permitiu guardar.');
  }else{
   const i=orders.findIndex(o=>o.id===f.dataset.id);if(i<0)throw Error('Encomenda indisponível.');
   if(f.dataset.op==='pay')raw.value=cents(raw.value);
   raw.qty=Number(raw.qty);raw.line=f.dataset.line;const o=activity(orders[i],f.dataset.op,raw);
   orders[i]=o;const saved=persist();render();detail(o,saved?'Movimento guardado.':'Movimento aplicado nesta sessão; o navegador não permitiu guardar.');
  }
 }catch(err){f.querySelector('.error').textContent=err.message;}
});
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).catch(()=>{});
