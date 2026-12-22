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
  for (const marker of ['order-return','order-move','order-pdf','order-edit','order-progress','stock-line','line-reserve','line-return','document-upload','order-note','section-jump-attachments']) assert.ok(text.includes(marker),marker);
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
  assert.doesNotMatch(text,/data-testid="section-jump-(?:payments|context|history|items|data)"/);
  assert.match(text,/data-testid="section-jump-payments-focus"/);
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


test('a conclusão aparece uma vez sem perder confirmação, estado editável ou lançamento financeiro',()=>{
  const app=appFor({can_edit:true,is_closed:true,delivery_completed:true,delivered_at:'2026-12-20T11:00:00Z',
    payment:{total_cents:10000,paid_cents:10000,outstanding_cents:0},
    decision:{dimensions:{operational:'Entregue',logistics:'delivered',finance:'paid'}}},()=>true);
  app.status=()=>({id:'closed',name:'Entregue',tone:'green'});
  app.orderDetail.payment_movements=[{kind:'payment',amount_cents:10000,at:'2026-12-20T11:00:00Z'}];
  const text=orderDetail(app);
  assert.match(text,/Operacional e logística/);
  assert.match(text,/Confirmado em/);
  assert.match(text,/status-choose/);
  assert.match(text,/Pagamento ·/);
  assert.doesNotMatch(text,/Entrega concluída|Entregue ou levantada|Saldo liquidado|<dt>Recebido<\/dt>/);
});

test('encomenda por pagar apresenta um só valor sem perder a abertura do registo de pagamento',()=>{
  const app=appFor({can_edit:true,payment:{total_cents:10000,paid_cents:0,outstanding_cents:10000},
    decision:{dimensions:{finance:'unpaid',logistics:'awaiting_receipt'},justification:['1 linha por receber.'],
      blockers:[{kind:'item_pending',item:'Peça'}]},items:[{name:'Peça',qty:5,unit_price:20,received_qty:0,delivered_qty:0}]},()=>true);
  const text=orderDetail(app);
  assert.match(text,/Total e saldo por receber/);
  assert.match(text,/Registar pagamento/);
  assert.match(text,/<dt>Por receber<\/dt><dd>5<\/dd>/);
  assert.doesNotMatch(text,/Por receber: Peça|1 linha por receber\.|Entregue ou levantada/);
});

test('não esconde o estado independente quando o estado operacional ainda não confirma a saída',()=>{
  const text=orderDetail(appFor({delivery_completed:true,delivered_at:'2026-12-20T11:00:00Z',
    decision:{dimensions:{operational:'Confirmada',logistics:'delivered'}}}));
  assert.match(text,/Entregue ou levantada/);
  assert.doesNotMatch(text,/Operacional e logística/);
});

test('contacto no cabeçalho de dados é acionável mesmo sem artigos e não se repete nas linhas',()=>{
  const customer_contact={first_name:'Rui',last_name:'Parceiro',phone:'912345678',email:'teste@example.com'};
  for (const items of [[],[{name:'Peça',qty:1,received_qty:0,delivered_qty:0,unit_price:2}]]) {
    const markup=orderDetail(appFor({customer_contact,items}));
    assert.match(markup,/id="data"[\s\S]*href="tel:912345678"/);
    assert.equal((markup.match(/href="mailto:teste@example.com"/g)||[]).length,1);
    assert.doesNotMatch(markup,/order-item-context[^>]*>[^<]*<small>[^<]*teste@example.com/);
  }
});

test('links the verified quote of origin, not a raw stored quote ID',()=>{
  const app=appFor({quote_id:'interno'},action=>action==='order:read');
  assert.doesNotMatch(orderDetail(app),/order-quote-origin/);
  app.orderDetail.quote_origin={id:'q 17',number:'Orçamento <17>'};
  assert.match(orderDetail(app),/Orçamento de origem[\s\S]*href="#encomendas\/orcamentos\/q%2017" data-testid="order-quote-origin">Orçamento &lt;17&gt;/);
  app.can=()=>false;
  assert.doesNotMatch(orderDetail(app),/order-quote-origin/);
});

test('line subtotal shows same cent rounding as the saved order total',()=>{
  const text=orderDetail(appFor({total:0.06,items:[{name:'Material à medida',qty:0.011,unit_price:5}]}));
  assert.match(text,/class="item-price">0,06/);
  assert.doesNotMatch(text,/class="item-price">0,05/);
});


test('a última localização não é apresentada como stock disponível nem editável',()=>{
  const base={name:'Peça',qty:5,unit_price:2,received_qty:5,storage_position:'A2 <estante>'};
  let text=orderDetail(appFor({can_edit:true,items:[{...base,delivered_qty:2}]},()=>true));
  assert.match(text,/Localização interna:<\/strong> A2 &lt;estante&gt;/);
  assert.match(text,/Alterar localização/);
  text=orderDetail(appFor({can_edit:true,items:[{...base,delivered_qty:5}]},()=>true));
  assert.match(text,/Última localização registada:<\/strong> A2 &lt;estante&gt;/);
  assert.match(text,/Remover localização/);
  assert.doesNotMatch(text,/Alterar localização|Localizar artigo/);
  text=orderDetail(appFor({can_edit:false,items:[{...base,delivered_qty:5}]},()=>false));
  assert.doesNotMatch(text,/Remover localização/);
});

test('acesso externo exige ativação explícita, sem afetar ações internas',()=>{
  const app=appFor({can_edit:true},()=>true,false);
  assert.doesNotMatch(orderDetail(app),/data-act="portal-links"/);
  app.session.tenant.module_flags.portals=false;
  assert.doesNotMatch(orderDetail(app),/data-act="portal-links"/);
  app.session.tenant.module_flags.portals=true;
  assert.match(orderDetail(app),/data-act="portal-links"/);
  assert.match(orderDetail(app),/data-act="order-edit"/);
});
