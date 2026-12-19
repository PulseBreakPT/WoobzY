import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createState,now} from '../src/model.js';
import {content,shell,nav} from '../src/views.js';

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
