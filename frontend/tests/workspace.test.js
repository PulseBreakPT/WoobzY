import test from 'node:test';
import assert from 'node:assert/strict';
import home from '../src/app/pages/home.js';
import settings from '../src/app/pages/settings.js';
import {fulfilment,previewItems} from '../src/app/pages/fulfilment.js';
import {statusChart} from '../src/app/pages/dashboard-charts.js';
import {transitionHint,statusControl} from '../src/app/pages/order-workflow.js';
import {searchResults} from '../src/app/overlays.js';
import {orderList,removeFilter} from '../src/app/pages/order-list.js';
import {orderDetail} from '../src/app/pages/order-detail.js';
import {accountBody, mobileBar, quickBody, shell} from '../src/app/shell.js';

function workspace(permissions = []) {
  const tenant = {
    name:'Loja', brand:{}, contact:{}, locations:[], statuses:[], priorities:[],
    module_flags:{imports:false,recurrences:false,portals:false}
  };
  return {
    session:{tenant,user:{name:'Teste',notify:{}},role:'member'}, demo:true,
    ui:{page:'inicio',params:[]}, clock:{date:'2026-12-21'},
    can:key=>permissions.includes(key), status:()=>({name:'Nova'}), priority:()=>({name:'Alta'}),
    members:[], orderList:{items:[],total:0,counts:{all:0,open:0,late:0,today:0}}
  };
}

test('agenda mantém a data em português, a urgência e o acesso ao registo',()=>{
  const app = workspace();
  app.dashboard = {
    today:app.clock.date, counts:{open:1,late:1,total:1,week:0,today:0,blocked:1,closed_month:0,created_month:1},
    upcoming:[{id:'one',number:'E01',title:'<teste>',due_date:'2026-12-19',total:120,blocked:true}],
    by_assignee:[],by_status:{},open_value:120,recent:[],next_days:[{date:'2026-12-21',count:0},{date:'2026-12-22',count:0}]
  };
  const page = home.view(app);
  assert.match(page,/<time datetime="2026-12-19"><b>19<\/b>dez<\/time>/);
  assert.match(page,/2 dias em atraso/);
  assert.match(page,/Bloqueada/);
  assert.match(page,/data-value="blocked" data-testid="dashboard-blocked"/);
  assert.doesNotMatch(page,/class="parcel-art"/);
  assert.equal(page.match(/data-testid="dashboard-value"/g)?.length,1);
  assert.match(page,/encomendas\/one/);
  assert.match(page,/&lt;teste&gt;/);
  assert.match(page,/>Ter<\/span>/);
  assert.doesNotMatch(page,/undefined|NaN|data-act="order-new"/);
  app.agenda={date:'2026-12-22',items:[{id:'two',number:'E02',title:'Móvel',due_date:'2026-12-22',delivery_required:false}],total:9};
  const day=home.view(app);
  assert.match(day,/data-testid="deadline-day-2026-12-22"[^>]+aria-pressed="true"/);
  assert.match(day,/Ver as 9 encomendas/);
  assert.match(day,/Limpar/);
  assert.match(day,/Levantamento/);
  assert.doesNotMatch(day,/encomendas\/one/);
  app.agenda.items=[];
  app.agenda.total=0;
  assert.match(home.view(app),/Sem entregas ou levantamentos pendentes/);

});

test('ações das encomendas respeitam as permissões e os módulos, inclusive no menu',()=>{
  const reader = workspace();
  assert.doesNotMatch(quickBody(reader)+mobileBar(reader), /data-act="(order-new|quick)"/);
  const page = orderList(reader, {period:'blocked',q:'',sort:'due',offset:0});
  assert.match(page,/class="active-choice">Bloqueadas/);
  assert.match(page,/aria-controls="order-fields"/);
  assert.doesNotMatch(page,/data-act="(order-new|order-export|order-bulk|order-page)"/);
  const writer = workspace(['order:create','order:export','order:assign']);
  const list = orderList(writer, {q:'" ><img>',period:'',sort:'updated',offset:0});
  assert.match(list,/data-act="order-new"/);
  assert.match(list,/data-act="order-export"/);
  assert.match(list,/data-act="order-bulk"/);
  assert.doesNotMatch(list,/data-act="(order-import|recurrences)"|<img>/);
  writer.ui = {page:'encomendas',params:['orcamentos']};
  const sidebar = shell(writer,'');
  assert.match(sidebar,/data-testid="nav-orcamentos"[^>]+aria-current="page"/);
  assert.doesNotMatch(sidebar,/data-testid="nav-encomendas"[^>]+aria-current/);
});

test('retira só os atalhos pedidos, conserva as secções e respeita permissões',()=>{
  const app = workspace();
  app.orderDetail = {order:{id:'o',title:'Teste',number:'1',items:[{name:'Peça',qty:1,unit_price:5}],total:5},events:[],documents:[]};
  const page = orderDetail(app);
  assert.match(page,/tabindex="-1" id="items"/);
  assert.match(page,/tabindex="-1" id="history"/);
  assert.doesNotMatch(page,/data-testid="section-jump-(?:items|history|context|data|payments|attachments)"|order-delete|order-progress|order-edit/);
  app.orderDetail.order.payment = {total_cents:500,paid_cents:0,outstanding_cents:500};
  app.demo=false;
  const full = orderDetail(app);
  assert.match(full,/id="payments"/);
  assert.match(full,/section-jump-attachments/);
  assert.doesNotMatch(full,/payment-new|document-upload/);
});

test('definições aceitam ligação direta e limitam o conteúdo por função e ambiente',()=>{
  const reader = workspace();
  reader.ui.params = ['empresa'];
  assert.match(settings.view(reader), /id="profile-save"/);
  assert.doesNotMatch(settings.view(reader), /id="settings-save"|settings-empresa|settings-suporte/);
  const admin = workspace(['settings:manage']);
  admin.ui.params = ['empresa'];
  const company = settings.view(admin);
  assert.match(company, /id="settings-save"/);
  assert.doesNotMatch(company, /id="operational-save"|id="logo-save"|settings-modulos/);
  admin.demo = false;
  admin.ui.params = ['operacao'];
  const rules = settings.view(admin);
  assert.match(rules, /id="operational-save"/);
  assert.match(rules, /settings-modulos|settings-suporte/);
  assert.doesNotMatch(rules, /id="settings-save"/);
});

test('vista compacta conserva referência, prioridade, prazo, estado e filtro',()=>{
  const app = workspace();
  const selection = {period:'blocked',q:'Papel',sort:'due',offset:0};
  app.orderList.items = [{id:'a',number:'E002',title:'Papel & <fita>',total:125,customer_name:'Loja',blocked:true,due_date:'2026-12-19'}];
  app.orderList.total = 1;
  for (const compact of [false,true]) {
    app.ui.compactOrders = compact;
    const view = orderList(app,selection);
    assert.ok(view.includes(`class="order-book${compact?' is-compact':''}"`));
    assert.match(view,new RegExp(`data-act="order-density"[^>]+aria-pressed="${compact}"`));
    assert.match(view,/class="active-choice">Bloqueadas/);
    assert.match(view,/data-testid="order-row-a"/);
    assert.match(view,/Papel &amp; &lt;fita&gt;/);
    assert.match(view,/2 dias em atraso · 19.12.2026/);
    for(const text of ['E002','Alta','Bloqueada','Nova','Loja']) assert.ok(view.includes(text));
  }
});
test('progresso distingue unidades recebidas, entregues e pagamentos em cêntimos',()=>{
  const app=workspace();
  const order={id:'a',number:'1',title:'Teste',items:[{name:'Peça',qty:8,received_qty:5,delivered_qty:2,unit_price:2}],
    total:16,payment:{total_cents:1600,paid_cents:560,outstanding_cents:1040},
    attention:[{kind:'dependency',items:[{name:'<Peça>',missing:3}],action:'Confirmar'}]};
  app.orderDetail={order,events:[],documents:[]};
  const page=orderDetail(app);
  assert.match(page,/aria-label="Recebidas"[^>]+value="5" max="8"/);
  assert.match(page,/aria-label="Entregues"[^>]+value="2" max="8"/);
  order.delivery_required=false;
  const pickup=orderDetail(app);
  assert.match(pickup,/aria-label="Levantadas"[^>]+value="2" max="8"/);
  assert.doesNotMatch(pickup,/aria-label="Entregues"/);
  order.delivery_required=true;
  assert.match(page,/aria-label="Valor recebido"[^>]+value="560" max="1600"/);
  assert.match(page,/Receções a confirmar/);
  assert.match(page,/Receções a confirmar/);
  assert.doesNotMatch(page,/&lt;Peça&gt;<\/span><b>3 por receber/);
  order.items[0].qty=0;
  order.payment={total_cents:0,paid_cents:0,outstanding_cents:0};
  assert.doesNotMatch(orderDetail(app),/<progress|NaN|undefined/);
});

test('retirar um filtro conserva o cliente e a pesquisa e repõe a paginação',()=>{
  const app = workspace();
  app.orderParty = {key:'customer',id:'17',name:'Loja & Filhos'};
  const selection = Object.freeze({period:'pending',q:'mola',customer:'17',due_from:'2026-12-22',due_to:'2026-12-22',sort:'number',offset:30});
  const page = orderList(app,selection);
  assert.match(page,/data-testid="remove-date"/);
  assert.match(page,/Cliente · Loja &amp; Filhos/);
  assert.doesNotMatch(page,/data-testid="remove-due_from"/);
  const next=removeFilter(selection,'date');
  assert.deepEqual(next,{...selection,due_from:'',due_to:'',offset:0});
  assert.equal(removeFilter(next,'sort').sort,'due');
  assert.equal(removeFilter(next,'customer').customer,'');
  assert.equal(selection.offset,30);
});

test('apenas um utilizador com permissão e uma ficha editável podem mudar o estado',()=>{
  const app=workspace(['order:update']), reader=workspace();
  const open={id:'aberta',name:'Em preparação',closed:false};
  const done={id:'final',name:'Entregue',closed:true};
  app.session.tenant.statuses=reader.session.tenant.statuses=[open,done];
  const order={status_id:'aberta',can_edit:true,blocked:true,delivery_completed:false};
  assert.doesNotMatch(statusControl(reader,order,open),/status-choose/);
  assert.doesNotMatch(statusControl(app,{...order,can_edit:false},open),/status-choose/);
  assert.match(statusControl(app,order,open),/status-choose/);
  assert.ok(transitionHint(order,open).disabled);
  assert.match(transitionHint(order,done).text,/bloqueio/);
  order.blocked=false;
  assert.ok(transitionHint(order,done).disabled);
  assert.ok(transitionHint(order,{...done,name:'Final',requires_delivery:true}).disabled);
  assert.ok(!transitionHint(order,{...done,name:'Cancelada'}).disabled);
  order.delivery_completed=true;
  assert.ok(!transitionHint(order,done).disabled);
  assert.match(transitionHint({...order,payment:{outstanding_cents:1}},done).text,/Regularize o saldo/);
  assert.ok(transitionHint({...order,payment:{outstanding_cents:1}},done).disabled);
  assert.ok(!transitionHint({...order,payment:{outstanding_cents:0}},done).disabled);

  assert.match(transitionHint({status_id:'final',is_closed:true},open).text,/Reabre/);
});

test('pesquisa identifica páginas, distingue registos e mostra prazos em segurança',()=>{
  const app=workspace(['order:read']);
  const data={customers:[{id:'a',name:'<Loja>'},{id:'b',name:'<Loja>'}],products:[],suppliers:[],
    orders:[{id:'ord',number:'E1',title:'<Peça>',due_date:'2026-12-19',blocked:true}]};
  const page=searchResults(app,'loja',data);
  assert.match(page,/search-customers-a/);
  assert.match(page,/search-customers-b/);
  assert.match(page,/&lt;Peça&gt;/);
  assert.match(page,/Bloqueada/);
  assert.match(page,/2 dias em atraso/);
  assert.doesNotMatch(page,/<Loja>|<Peça>/);
  assert.match(searchResults(app,'orcamentos',data),/data-value="encomendas\/orcamentos"/);
  assert.match(searchResults(app,''),/find-blocked/);
  assert.doesNotMatch(searchResults(workspace(),''),/find-blocked/);
});

test('pré-visualização distingue a receção de cada artigo do levantamento e omite pedidos já concluídos',()=>{
  const order={id:'a',number:'1',title:'Filme e fita',delivery_required:false,items:[
    {name:'<Rolo>',qty:4,received_qty:3,delivered_qty:1},
    {name:'Caixa',qty:5,received_qty:5,delivered_qty:5}
  ]};
  assert.match(fulfilment(order),/Levantamento parcial/);
  assert.match(fulfilment(order),/1 artigo por levantar/);
  const items=previewItems(order);
  assert.match(items,/Falta levantar 3/);
  assert.match(items,/Por receber 1/);
  assert.match(items,/Disponível para levantar 2/);
  assert.match(items,/aria-label="Levantado" aria-valuetext="1 \/ 4"/);
  assert.match(previewItems({...order,delivery_required:true}),/Disponível para entregar 2/);
  assert.doesNotMatch(previewItems({...order,items:[{name:'Peça',qty:5,received_qty:5,delivered_qty:2}]}),/Disponível para levantar/);

  assert.match(items,/&lt;Rolo&gt;/);
  assert.doesNotMatch(items,/<Rolo>|NaN|undefined/);
  assert.equal(fulfilment({...order,delivery_completed:true}),'');
  assert.equal(fulfilment({...order,is_closed:true}),'');
  assert.equal(fulfilment({items:[]}),'');
  order.items=[{name:'Peça',qty:10,received_qty:10,delivered_qty:0}];
  assert.match(fulfilment(order),/Receção completa/);
});

test('o menu de criação respeita as permissões de encomendas, orçamentos e catálogo',()=>{
  const orders=quickBody(workspace(['order:create']));
  assert.match(orders,/quote-new-quick/);
  assert.match(orders,/order-new-quick/);
  assert.doesNotMatch(orders,/catalog-new/);
  const contacts=quickBody(workspace(['customer:create']));
  assert.match(contacts,/catalog-new-clientes-quick/);
  assert.doesNotMatch(contacts,/quote-new|order-new|fornecedores|produtos/);
});

test('o gráfico usa o total visível e trata um espaço sem encomendas',()=>{
  const app=workspace();
  app.session.tenant.statuses=[{id:'one',name:'Nova',tone:'blue'},{id:'two',name:'Entregue',tone:'green'}];
  const chart=statusChart(app,{counts:{open:3,total:4},by_status:{one:3,two:1}});
  assert.match(chart,/Fechadas<\/span><b>1<\/b>/);
  assert.match(chart,/75%/);
  assert.match(chart,/stroke-dashoffset="-75"/);
  assert.doesNotMatch(statusChart(app,{counts:{open:0,total:0},by_status:{}}),/NaN|undefined|Infinity|stroke-dasharray/);
});

test('avisa o administrador dos limites e da privacidade antes de exportar uma cópia',()=>{
  const admin=workspace(['settings:manage']);
  admin.ui={page:'definicoes',params:['dados']};
  const page=settings.view(admin);
  assert.match(page,/JSON não cifrado/);
  assert.match(page,/dados pessoais/);
  assert.match(page,/Evita alterar registos enquanto decorre a exportação/);
  assert.match(page,/data-act="workspace-backup"/);
  admin.can=()=>false;
  assert.doesNotMatch(settings.view(admin),/JSON não cifrado|data-act="workspace-backup"/);
});

test('a lista mostra responsável, tipo de serviço e apenas janelas de horário válidas',()=>{
  const app=workspace();
  const order={id:'o',title:'Caixas',number:'E01',due_date:'2026-12-22',delivery_required:false,
    delivery_from:'09:00',delivery_to:'11:30',assignee_name:'Ana & Pedro',total:22};
  app.orderList.items=[order];
  const render=()=>orderList(app,{period:'',sort:'due',offset:0});
  assert.match(render(),/datetime="2026-12-22"/);
  assert.match(render(),/Amanhã/);
  assert.match(render(),/Levantamento/);
  assert.match(render(),/Ana &amp; Pedro/);
  assert.match(render(),/09:00–11:30/);
  order.delivery_to='08:30';
  assert.doesNotMatch(render(),/order-window/);
  order.delivery_to='10:00';
  order.delivery_completed=true;
  assert.match(render(),/Levantamento concluído/);
  assert.doesNotMatch(render(),/order-window|Amanhã/);
});

test('a pesquisa mostra o total filtrado sem reutilizar as contagens globais',()=>{
  const app=workspace();
  app.orderList.counts={all:98,open:90,today:8,late:2};
  const page=orderList(app,{period:'late',q:'palete',sort:'priority',offset:0});
  assert.match(page,/data-testid="order-result-count">0 encomendas/);
  assert.doesNotMatch(page,/<strong>98<\/strong>|<strong>90<\/strong>/);
  assert.match(page,/aria-pressed="true" data-testid="order-period-late"/);
  assert.ok(page.indexOf('data-change="order-sort"')<page.indexOf('id="order-fields"'));
  assert.match(page,/value="priority" selected/);
  assert.match(page,/Sem correspondências/);
});

test('o saldo por receber só substitui o total na vista financeira autorizada',()=>{
  const app=workspace(['payment:manage']);
  const order={id:'o',number:'E03',title:'Artigos',total:50,payment:{outstanding_cents:1295}};
  app.orderList.items=[order];
  const render=()=>orderList(app,{period:'unpaid_open',sort:'due',offset:0});
  assert.match(render(),/12,95/);
  app.can=()=>false;
  assert.match(render(),/50,00/);
  assert.doesNotMatch(render(),/12,95/);
  app.can=()=>true;
  delete order.payment;
  assert.match(render(),/Por receber<\/small>—/);
});

test('modal de conta separa identidade, email, cargo e empresa preservando ações',()=>{
  const app=workspace();app.session.user={name:'Alex <Silva>',email:'alex@example.invalid'};app.session.role_label='Administrador';app.session.tenant.name='Armazéns do Sul';
  const markup=accountBody(app);
  assert.match(markup,/class="account-identity"/);
  assert.match(markup,/data-testid="account-name">Alex &lt;Silva&gt;<\/strong>\s*<small data-testid="account-email">alex@example.invalid<\/small>/);
  assert.match(markup,/class="account-role">Administrador<\/span>/);
  assert.match(markup,/class="account-company">Armazéns do Sul<\/span>/);
  assert.match(markup,/class="quick menu-quick account-actions"/);
  assert.match(markup,/Preferências e notificações/);
  assert.match(markup,/Opções da demonstração/);
  assert.match(markup,/Sair da demonstração/);
  app.demo=false;
  assert.match(accountBody(app),/Email, palavra-passe e segurança/);
  assert.match(accountBody(app),/Terminar sessão/);
});
