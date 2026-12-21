import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryQuantity, inventoryView} from '../src/app/pages/inventory-stock.js';
import {orderDetail} from '../src/app/pages/order-detail.js';

test('quantidades do stock aceitam decimal português positivo, sem arredondamento silencioso',()=>{
  for (const [input,value] of [['1',1],['0,125',.125],['12.125',12.125],['005,50',5.50]]) assert.equal(inventoryQuantity(input),value);
  for (const invalid of ['',null,'0','-0,1','1,2345','1.2.3','1e3','1 000','0xFF','1000000000']) assert.equal(inventoryQuantity(invalid),null);
});

test('mostra físico, reservado, disponível e movimentos sem simular zeros quando aquém da API',()=>{
  const ui = inventoryView({on_hand:10,reserved:8,available:2,can_manage:true,
    movements:[{kind:'reserve',quantity:1,at:'2026-12-21T18:00:00Z'},{kind:'<img>',quantity:2}]});
  for (const text of ['Físico','Reservado','Disponível','Movimentos recentes','Entrada em stock','Saída de stock','Reserva']) assert.ok(ui.includes(text));
  assert.doesNotMatch(ui,/<img>|option[^>]+value="(reserve|release)"/);
  assert.match(inventoryView(null),/não está disponível/);
  assert.match(inventoryView({on_hand:0}),/não está disponível/);
  assert.match(inventoryView({supported:false,on_hand:0,reserved:0,available:0}),/não está disponível/);
});

test('reserva e libertação usam capacidades distintas e não são permissões de ajuste',()=>{
  const view = (state,line=true)=>inventoryView({on_hand:10,reserved:8,available:2,line_reserved:3,...state},line);
  const closed = view({can_release:true,can_reserve:false});
  assert.match(closed,/Reservado para este artigo/);
  assert.match(closed,/option value="release"/);
  assert.doesNotMatch(closed,/option value="reserve"|option value="receive"/);
  assert.doesNotMatch(view({can_reserve:false,can_release:false}),/stock-save/);
  assert.doesNotMatch(view({can_manage:false,can_reserve:true},false),/stock-save/);
});

test('acesso ao stock na ficha só aparece com piloto, estabelecimento e ligação ao produto',()=>{
  const app = {
    session:{tenant:{custom_fields:[],module_flags:{},shared_inventory:true}}, demo:true,
    clock:{date:'2026-12-21'}, can:()=>false, priority:()=>null,status:()=>null,
    orderDetail:{order:{id:'O1',location_id:'L1',title:'Pedido',number:'1',total:3,
      items:[{id:'P1',product_id:'P1',line_id:'LIN1',qty:1,name:'Peça',unit_price:3},{qty:1,name:'Livre',unit_price:1}]},events:[],documents:[]}
  };
  assert.equal(orderDetail(app).match(/data-act="stock-line"/g)?.length,1);
  app.session.tenant.shared_inventory = false;
  assert.doesNotMatch(orderDetail(app),/data-act="stock-line"/);
  app.session.tenant.shared_inventory = true;
  app.orderDetail.order.location_id = null;
  assert.doesNotMatch(orderDetail(app),/data-act="stock-line"/);
});
