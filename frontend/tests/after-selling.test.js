import {beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
const saved = new Map();
globalThis.localStorage = {getItem:k => saved.get(k) ?? null,setItem:(k,v) => saved.set(k,String(v)),removeItem:k => saved.delete(k)};
const {setBridge} = await import('../src/app/api.js');
const offline = await import('../src/app/offline.js');
const {routeLink} = await import('../src/app/pages/shipments.js');
const {ageLabel, requestRow} = await import('../src/app/pages/accounts.js');
const {changeBadge, sentence} = await import('../src/app/pages/analysis.js');
const {stars, caseRow} = await import('../src/app/pages/after-sales.js');
const {extraTools, extraFacts} = await import('../src/app/pages/order-extras.js');
const {canPage, nav} = await import('../src/app/shell.js');

const app = {session:{user:{user_id:'u1'},tenant:{id:'t1',statuses:[{id:'s',name:'Pronta'}]}}};
let calls, fail;
beforeEach(() => { saved.clear(); calls = []; fail = null;
  setBridge({demoRequest:async (path,{body}) => { if (fail) throw fail; calls.push([path,body]); return new Response('{"ok":true}',{headers:{'Content-Type':'application/json'}}); }}); });
const down = Object.assign(new Error('Sem ligação'),{status:0});
test('sem rede a entrega fica guardada e segue uma só vez quando há ligação',async () => {
  fail = down;
  const row = {id:'e1',path:'/shipments/e1/done',body:{name:'Ana',request_id:'r'},label:'Entrega guardada'};
  assert.deepEqual(await offline.sendOrKeep(app,row),{sent:false});
  await offline.sendOrKeep(app,row);
  assert.equal(offline.pending(app).length,1);
  assert.equal(await offline.sync(app),null,'continua guardada enquanto não houver rede');
  fail = null;
  assert.deepEqual(await offline.sync(app),{sent:1,failed:[]});
  assert.deepEqual(calls,[['/shipments/e1/done',row.body]]);
  assert.equal(offline.pending(app).length,0);
});
test('uma recusa do servidor fica à vista e não se repete sozinha; outra pessoa não a vê',async () => {
  fail = down;
  await offline.sendOrKeep(app,{id:'e2',path:'/shipments/e2/done',body:{},label:'Entrega guardada'});
  fail = Object.assign(new Error('Já foi entregue.'),{status:409});
  assert.deepEqual((await offline.sync(app)).failed,['Entrega guardada']);
  assert.equal(offline.waitingFor(app,'e2').error,'Já foi entregue.');
  assert.equal(await offline.sync(app),null);
  assert.equal(offline.pending({session:{...app.session,user:{user_id:'u2'}}}).length,0);
  await assert.rejects(offline.sendOrKeep(app,{id:'e3',path:'/x',body:{},label:'x'}),/Já foi entregue/,'um erro que não é de rede chega à pessoa');
});
test('as paragens guardadas só abrem a quem as viu, e saem ao terminar sessão',() => {
  offline.remember(app,{items:[1]});
  assert.deepEqual(offline.recall(app).data,{items:[1]});
  assert.equal(offline.recall({session:{...app.session,user:{user_id:'u2'}}}),null);
  assert.equal(offline.savedSession('u2'),null);
  assert.equal(offline.savedSession('u1').tenant.id,'t1');
  offline.forget();
  assert.equal(offline.savedSession(''),null);
});
test('o mapa abre com a última paragem como destino e respeita o limite',() => {
  const url = new URL(routeLink(['Rua A, Faro','Rua B','Rua C'].map(address => ({address}))));
  assert.equal(url.searchParams.get('destination'),'Rua C');
  assert.equal(url.searchParams.get('waypoints'),'Rua A, Faro|Rua B');
  assert.equal(new URL(routeLink([{address:'Só'}])).searchParams.get('waypoints'),null);
  assert.equal(new URL(routeLink(Array.from({length:14},(_,i) => ({address:'P' + i})))).searchParams.get('waypoints').split('|').length,9);
});
test('contas, referências e variações leem-se sem contas de cabeça',() => {
  assert.equal(ageLabel(0),'Dentro do prazo'); assert.equal(ageLabel(1),'Vencido há 1 dia');
  const row = {id:'r',method:'multibanco',entity:'12345',reference:'123456789',amount_cents:4960,state:'pending',number:'<1>',customer_name:'Ana',expires_on:'2026-12-28'};
  assert.match(requestRow(row),/Ref\. 123 456 789/); assert.match(requestRow(row),/&lt;1&gt;/);
  assert.doesNotMatch(requestRow({...row,state:'paid'}),/request-state/);
  assert.match(changeBadge(12,1),/green.*▲ 12%/s); assert.match(changeBadge(12,-1),/red/); assert.match(changeBadge(null,1),/Sem comparação/);
});
test('uma automatização lê-se como uma frase',() => {
  const s = sentence(app,{trigger:'status',status_id:'s',min_total_cents:10000,modality:'delivery',actions:[{kind:'task',text:'Ligar',days:1}]});
  assert.match(s.when,/«Pronta» \(a partir de 100,00\s€, com entrega\)/); assert.deepEqual(s.then,['Criar tarefa: Ligar · em 1 dia']);
});
test('avaliações e casos dizem o estado por palavras e escapam o texto do cliente',() => {
  assert.match(stars(2),/aria-label="2 de 5"/); assert.equal((stars(2).match(/class="on"/g) || []).length,2);
  const html = caseRow({id:'c',number:'REC-1',kind:'warranty',cause:'defeito',item:'<b>',customer_name:'A',state:'open',late:true,due:'2026-12-01'});
  assert.match(html,/Atrasada · 01\/12\/2026/); assert.match(html,/&lt;b&gt;/);
});
test('a ficha só oferece pagamento, fatura e avaliação quando fazem sentido',() => {
  const at = (order, perms) => extraTools({can:p => perms.includes(p),orderDetail:{order:{id:'o',number:'E1',can_edit:true,payment:{outstanding_cents:100},...order}}});
  assert.match(at({},['payment:manage']).money.join(''),/pay-request/);
  assert.equal(at({},[]).money.join(''),'');
  assert.match(at({is_closed:true},['payment:manage']).money.join(''),/invoice-number/);
  assert.equal(at({is_closed:true,review:{score:5}},[]).after.join(''),'');
  assert.match(extraFacts({review:{score:4,comment:'<x>'},invoice:{number:'FT 1',date:'2026-12-01'}}),/&lt;x&gt;[\s\S]*FT 1 · 01\/12\/2026/);
});
test('o balcão e as contas só aparecem a quem pode vender e cobrar',() => {
  const who = permissions => ({session:{user:{},permissions},can:p => permissions.includes(p)});
  assert.equal(canPage(who([]),'balcao'),false); assert.equal(canPage(who(['order:create']),'balcao'),true);
  assert.equal(canPage(who(['order:create']),'contas'),false); assert.equal(canPage(who(['payment:manage']),'contas/faturacao'),true);
  for (const key of ['balcao','posvenda','contas','analise']) assert.equal(nav[key].length,2);
});
test('endereços antigos abrem o sítio novo',async () => {
  const {movedHash} = await import('../src/app/workspace-route.js');
  assert.equal(movedHash('#reposicao/etiquetas'),'#produtos/etiquetas'); assert.equal(movedHash('#reposicao/propostas'),'#compras');
  assert.equal(movedHash('#compras/faltas'),'#compras'); assert.equal(movedHash('#compras/em-curso'),'#compras/em-curso');
});
