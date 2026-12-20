import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createState,now} from '../src/model.js';
import {content,shell,nav} from '../src/views.js';
import {requestEntry,requestPeriod} from '../pedidos/painel.js';
import sprite from '../src/icons.js';

test('Os pedidos usam o menu, o cabeçalho e a navegação móvel do WoobzY',()=>{
 const state=createState('Teste'), clock=now(new Date('2026-12-19T10:00:00Z'));
 const ui={page:'pedidos',clock,date:clock.date,zone:'',tab:'pending'};
 const markup=shell(state,ui,content(state,ui));
 assert.equal(nav.pedidos[0],'Pedidos de cliente');
 assert.match(markup,/href="#pedidos"[^>]+aria-current="page"/);
 assert.match(markup,/class="topbar"/);
 assert.match(markup,/class="mobile"/);
 assert.match(markup,/id="requests-mount"/);
});
test('O endereço anterior leva à mesma rota e mantém a mesma chave do cofre',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(read('pedidos/index.html'),/\.\.\/#pedidos/);
 assert.match(read('pedidos/painel.js'),/woobzy-faro\.pedidos\.cofre\.v1/);
 assert.match(read('index.html'),/id="ped-query"/);
 assert.doesNotMatch(read('index.html'),/id="query"/);
});

const sample={
  id:'exemplo',name:'Cliente <local>',subject:'Produto & referência',owner:'Equipa',zone:'Caixas',
  phone:'000 000 000',email:'teste@example.com',status:'Novo',priority:'Alta',next:'Confirmar preço',due:'2026-12-18'
};
test('A lista de pedidos mostra atrasos apenas para prazos vencidos em aberto',()=>{
  const entry=changes=>requestEntry({...sample,...changes},'2026-12-19');
  assert.match(entry(),/Em atraso · 18\/12\/2026/);
  assert.match(entry({due:''}),/Sem prazo/);
  for(const changes of [{due:''},{due:'2026-12-19'},{status:'Resolvido'},{status:'Cancelado'}]){
    assert.doesNotMatch(entry(changes),/Em atraso/);
  }
});
test('Os contactos têm nomes acessíveis e a ficha apresenta o texto como foi escrito',()=>{
  const output=requestEntry(sample,'2026-12-19');
  assert.match(output,/Produto &amp; referência/);
  assert.match(output,/aria-label="Ligar a Cliente &lt;local&gt;"/);
  assert.match(output,/href="tel:000000000"/);
  assert.match(output,/href="mailto:teste%40example.com"/);
  assert.doesNotMatch(output,/<local>/);
  assert.doesNotMatch(requestEntry({...sample,phone:'',email:''},'2026-12-19'),/<a href=/);
  const template=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for(const [,name] of (output+template).matchAll(/href="#i-(\w+)"/g)) {
    assert.ok(sprite.includes('id="i-'+name+'"'),name);
  }
});

test('Os prazos de hoje não incluem pedidos encerrados e distinguem amanhã',()=>{
  const day='2026-12-19';
  const row=changes=>({...sample,due:day,...changes});
  assert.equal(requestPeriod(sample,day),'late');
  assert.equal(requestPeriod(row(),day),'today');
  assert.equal(requestPeriod(row({due:''}),day),'open');
  assert.match(requestEntry(row(),day),/Hoje · 19\/12\/2026/);
  assert.match(requestEntry(row({due:'2026-12-20'}),day),/Amanhã · 20\/12\/2026/);
  for (const status of ['Resolvido','Cancelado']) {
    assert.equal(requestPeriod(row({status}),day),'closed');
    assert.doesNotMatch(requestEntry(row({status}),day),/Hoje ·/);
  }
});
