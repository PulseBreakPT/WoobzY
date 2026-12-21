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

test('a ação vem antes dos dados fixos e a execução segue a sequência do servidor',()=>{
  const text=orderDetail(appFor({
    can_edit:true, delivery_completed:true, payment:{outstanding_cents:6500,paid_cents:3500,total_cents:10000},
    items:[{name:'Peça',qty:1,unit_price:2,received_qty:1,delivered_qty:1}],
    decision:{next_action:'Ação duplicada antiga',priority_score:45,
      focus:{code:'settle',section:'payments',tone:'amber',title:'Regularizar saldo pendente',reason:'A entrega foi confirmada.'},
      section_order:['payments','payments','context','attachments','history','items','data'],dimensions:{finance:'partial'},
      justification:['A entrega foi confirmada.','O pagamento foi parcial.']}
  },()=>true));
  assert.ok(text.indexOf('data-testid="page-title"') < text.indexOf('Próxima ação'));
  assert.ok(text.indexOf('Próxima ação') < text.indexOf('data-testid="order-commitment"'));
  assert.ok(text.indexOf('data-testid="order-commitment"') < text.indexOf('data-testid="order-details"'));
  assert.deepEqual([...text.matchAll(/class="dossier-stage[^"]*" data-section="([^"]+)"/g)].map(match=>match[1]),
    ['payments','context','history','items','data']);
  assert.deepEqual([...text.matchAll(/data-testid="section-jump-([a-z]+)"/g)].map(match=>match[1]),
    ['payments','context','history','items','data']);
  assert.equal(text.match(/A entrega foi confirmada\./g)?.length,1);
  assert.match(text,/O pagamento foi parcial/);
  assert.doesNotMatch(text,/Ação duplicada antiga/);
});

test('encomenda arquivada nunca mostra próximas ações, alertas ou pontuação em curso',()=>{
  const text=orderDetail(appFor({is_closed:true,blocked:true,delivery_completed:true,
    payment:{outstanding_cents:200,paid_cents:100,total_cents:300},
    decision:{next_action:'Resolver bloqueio',priority_score:99,focus:{title:'Urgente'} ,dimensions:{risk:'critical',block:'blocked'}},
    attention:[{kind:'deadline',reason:'Alerta antigo',action:'Rever prazo'}]}));
  assert.doesNotMatch(text,/Próxima ação|99\/100|Alerta antigo|Resolver bloqueio|>Crítico<|>Bloqueada</);
  assert.match(text,/data-section="payments" data-first="true"/);
});

test('a API antiga põe pagamentos primeiro quando já houve entrega com saldo',()=>{
  const text=orderDetail(appFor({delivery_completed:true,payment:{outstanding_cents:6500,paid_cents:3500,total_cents:10000},
    items:[{name:'Peça',qty:1,unit_price:2,received_qty:1,delivered_qty:1}]}));
  assert.match(text,/Regularizar saldo pendente/);
  assert.match(text,/data-section="payments" data-first="true"/);
});
