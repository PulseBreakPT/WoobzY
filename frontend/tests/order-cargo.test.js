import test from 'node:test';
import assert from 'node:assert/strict';
import {canCarry, cargoButton, cargoLink, cargoOrder} from '../src/app/pages/order-cargo.js';

const order={id:'a',number:'ENC-7',customer_name:'Café São João',delivery_address:'Rua A, Porto',due_date:'2027-01-15',customer_contact:{phone:'210000000'},items:[
  {name:'Mesa',ean13:'2000000000053',qty:3,delivered_qty:1},{name:'Entregue',qty:2,delivered_qty:2},{name:'Portes',qty:1,shipping:true},{name:'Montagem',qty:1,service:true}]};
const app={can:()=>true};
test('sends only the goods still to deliver, readable by Cais Carga',()=>{
  const link=cargoLink('carga.exemplo.pt/',cargoOrder(order));
  assert.match(link,/^https:\/\/carga\.exemplo\.pt\/#receber-[A-Za-z0-9_-]+$/);
  const data=JSON.parse(Buffer.from(link.split('#receber-')[1],'base64url').toString());
  assert.equal(data.source,'woobzy');
  assert.equal(data.orders[0].customer,'Café São João');
  assert.deepEqual(data.orders[0].items,[{code:'2000000000053',name:'Mesa',quantity:2}]);
});
test('rejects a bad address and hides the action when nothing is left',()=>{
  assert.throws(()=>cargoLink('  ',{}),/não é válido/);
  assert.equal(canCarry(app,{...order,is_closed:true}),false);
  assert.equal(cargoButton(app,{...order,items:[]}),'');
  assert.match(cargoButton(app,order),/Levar para o Cais Carga/);
});
