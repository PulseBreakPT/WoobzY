import test from 'node:test';
import assert from 'node:assert/strict';
import home from '../src/app/pages/home.js';
import settings from '../src/app/pages/settings.js';
import {orderList} from '../src/app/pages/order-list.js';
import {orderDetail} from '../src/app/pages/order-detail.js';
import {mobileBar, quickBody, shell} from '../src/app/shell.js';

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
    today:app.clock.date, counts:{open:1,late:1,total:1,week:0,today:0,closed_month:0,created_month:1},
    upcoming:[{id:'one',number:'E01',title:'<teste>',due_date:'2026-12-19',total:120,blocked:true}],
    by_assignee:[],by_status:{},open_value:120,recent:[],next_days:[{date:'2026-12-21',count:0},{date:'2026-12-22',count:0}]
  };
  const page = home.view(app);
  assert.match(page,/<time datetime="2026-12-19"><b>19<\/b>dez<\/time>/);
  assert.match(page,/2 dias em atraso/);
  assert.match(page,/Bloqueada/);
  assert.match(page,/encomendas\/one/);
  assert.match(page,/&lt;teste&gt;/);
  assert.match(page,/>Ter<\/span>/);
  assert.doesNotMatch(page,/undefined|NaN|data-act="order-new"/);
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

test('a ficha só tem atalhos para secções disponíveis e não mostra funções restritas',()=>{
  const app = workspace();
  app.orderDetail = {order:{id:'o',title:'Teste',number:'1',items:[{name:'Peça',qty:1,unit_price:5}],total:5},events:[],documents:[]};
  const page = orderDetail(app);
  assert.match(page,/section-jump-items/);
  assert.match(page,/section-jump-history/);
  assert.doesNotMatch(page,/section-jump-payments|section-jump-attachments|order-delete|order-progress|order-edit/);
  app.orderDetail.order.payment = {total_cents:500,paid_cents:0,outstanding_cents:500};
  app.demo=false;
  const full = orderDetail(app);
  assert.match(full,/section-jump-payments/);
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
