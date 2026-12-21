import test from 'node:test';
import assert from 'node:assert/strict';
import {orderDetail} from '../src/app/pages/order-detail.js';

function appFor(order,can=()=>false,demo=true) {
  return {
    session:{tenant:{statuses:[{id:'open',name:'Confirmada'},{id:'closed',name:'Fechada',closed:true}],custom_fields:[{id:'ref',label:'Campo <loja>'}],module_flags:{},shared_inventory:true}},
    demo,clock:{date:'2026-12-21'},priority:()=>({name:'Alta',tone:'red'}),status:()=>({id:'open',name:'Confirmada',tone:'blue'}),
    can,orderOrigin:{ids:['before','o','after']},
    orderDetail:{order:{id:'o',number:'E26-0001',title:'Cabos <especiais>',total:100,assignee_name:'Operador',customer_name:'Cliente & Filhos',
      delivery_required:true,due_date:'2026-12-19',custom:{ref:'<teste>'},...order},events:[],documents:[]}
  };
}

test('capa apresenta o título, prazo, responsável e saldo sem repetir o cliente',()=>{
  const text=orderDetail(appFor({payment:{outstanding_cents:6500,paid_cents:3500,total_cents:10000}}));
  assert.match(text,/<h1 id="dossier-title" data-testid="page-title">Cabos &lt;especiais&gt;/);
  assert.match(text,/data-phase="late"[\s\S]+2 dias em atraso[^<]*<\//);
  assert.match(text,/<time datetime="2026-12-19">19\/12\/2026<\/time>/);
  assert.match(text,/Responsável<\/dt><dd>Operador<\/dd>/);
  assert.match(text,/Saldo por receber<\/dt><dd>65,00/);
  assert.equal(text.match(/Cliente &amp; Filhos/g)?.length,1);
  assert.match(text,/Campo &lt;loja&gt;[\s\S]+&lt;teste&gt;/);
});

test('encomenda fechada não fica em atraso e não inventa saldo sem permissão',()=>{
  const text=orderDetail(appFor({is_closed:true,delivery_completed:true,delivered_at:'2026-12-20T11:00:00Z'}));
  assert.match(text,/data-phase="delivered"[\s\S]+Entrega concluída/);
  assert.doesNotMatch(text,/em atraso|Saldo por receber|Saldo liquidado|order-progress|order-edit|document-upload/);
  assert.match(text,/Artigos na encomenda/);
});

test('ações de artigos, documentos e histórico sobrevivem à nova estrutura de ficha',()=>{
  const order={can_edit:true,location_id:'L1',items:[{line_id:'l1',product_id:'p1',name:'Peça',qty:5,unit_price:2,received_qty:3,delivered_qty:1}]};
  const text=orderDetail(appFor(order,()=>true,false));
  for (const marker of ['order-return','order-move','order-pdf','order-edit','order-progress','stock-line','line-reserve','line-return','document-upload','order-note','section-jump-items','section-jump-attachments','section-jump-history']) assert.ok(text.includes(marker),marker);
  assert.match(text,/Fornecedor e opções do artigo/);
  for (const id of ['items','attachments','history']) assert.match(text,new RegExp('tabindex="-1" id="'+id+'"'));
});
