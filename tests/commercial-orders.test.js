import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {activity,cents,count,createOrder,dashboard,filterOrders,isLate,seed,stage} from '../gestao/model.mjs';
const date='2026-12-20',stamp=date+'T10:00:00Z';
const raw={client:'Empresa exemplo',owner:'Pessoa de teste',mode:'pickup',due:date,next:'Pedir data',lines:[{sku:'A-1',title:'Artigo A',qty:40,price:200},{sku:'B-1',title:'Artigo B',qty:12,price:400}]};
const once=()=>createOrder(raw,'ENC-900',stamp);
const act=(o,a,p)=>activity(o,a,p,stamp);
test('Distingue criação, compra, receção parcial, entrega parcial e conclusão',()=>{
 let o=once();assert.equal(stage(o),'new');
 o=act(o,'order');assert.equal(stage(o),'ordered');
 o=act(o,'receive',{line:'1',qty:32});assert.equal(stage(o),'partial');
 o=act(o,'deliver',{line:'1',qty:20});assert.equal(stage(o),'delivering');
 o=act(o,'receive',{line:'1',qty:8});o=act(o,'receive',{line:'2',qty:12});
 o=act(o,'deliver',{line:'1',qty:20});o=act(o,'deliver',{line:'2',qty:12});
 assert.equal(stage(o),'done');assert.deepEqual(count(o),{qty:52,received:52,delivered:52,total:12800});assert.equal(o.history.length,8);
});
test('Não entrega material ainda não recebido e nunca recebe acima do pedido',()=>{
 let o=once();assert.throws(()=>act(o,'deliver',{line:'1',qty:1}),/disponíveis/);
 assert.throws(()=>act(o,'receive',{line:'1',qty:41}),/receber/);
 o=act(o,'receive',{line:'1',qty:32});assert.throws(()=>act(o,'deliver',{line:'1',qty:33}),/disponíveis/);
 assert.equal(once().lines[0].received,0);
});
test('O dinheiro é calculado em cêntimos e não muda o estado físico',()=>{
 const o=act(once(),'pay',{value:cents('12,34')});assert.equal(o.paid,1234);assert.equal(stage(o),'new');
 assert.equal(cents('1.02')+cents('0.11'),113);
 assert.throws(()=>act(o,'pay',{value:12800}),/saldo/);assert.throws(()=>cents('1.005'),/duas/);
});
test('Rejeita prazos impossíveis e referências repetidas',()=>{
 assert.throws(()=>createOrder({...raw,due:'2026-02-29'},'ENC-1'),/prazo/);
 assert.throws(()=>createOrder({...raw,lines:[raw.lines[0],{...raw.lines[0],sku:'a-1'}]},'ENC-1'),/repetida/);
});
test('Pesquisa, alertas, seguimento e confirmação de cancelamento',()=>{
 let o=once();assert.equal(isLate(o,'2026-12-21'),true);assert.equal(isLate(o,date),false);
 assert.equal(filterOrders([o],{q:'enc-900 artigo',status:'late'},'2026-12-21').length,1);
 o=act(o,'follow',{owner:'Nova pessoa',due:'2026-12-22',next:'Confirmar entrega'});assert.equal(isLate(o,'2026-12-21'),false);
 assert.throws(()=>act(o,'cancel',{reason:''}),/motivo/);
 o=act(o,'cancel',{reason:'Teste de cancelamento'});assert.equal(stage(o),'cancelled');
 assert.equal(dashboard([o],'2026-12-21').busy,0);assert.throws(()=>act(o,'receive',{line:'1',qty:1}),/cancelada/);
});
test('Exemplos independentes e entrada comercial separada dos registos de Faro',()=>{
 const a=seed('distribution',date),b=seed('services',date);
 assert.notEqual(a[0].client,b[0].client);a[0].lines[0].qty=2;assert.notEqual(a[0].lines[0].qty,b[0].lines[0].qty);
 const read=x=>readFileSync(new URL('../'+x,import.meta.url),'utf8');
 assert.match(read('index.html'),/Modo demonstração/);assert.match(read('index.html'),/gestao\/app.mjs/);assert.doesNotMatch(read('index.html'),/requests-template/);
 assert.match(read('faro.html'),/requests-template/);assert.match(read('gestao/app.mjs'),/faro.html/);
});
