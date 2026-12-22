import test from 'node:test';
import assert from 'node:assert/strict';
import {canPage,firstPage,mobileBar} from '../src/app/shell.js';
test('cargo personalizado sem acesso ao painel encaminha para a primeira página permitida',()=>{
  const app={session:{user:{custom_role_id:'x'}},can:key=>key==='catalog:read',ui:{page:'clientes'}};
  assert.equal(firstPage(app),'clientes');assert.ok(canPage(app,'clientes'));assert.ok(!canPage(app,'encomendas/orcamentos'));
  const bar=mobileBar(app);assert.match(bar,/mobile-clientes/);assert.doesNotMatch(bar,/mobile-inicio|mobile-encomendas|data-act="quick"/);
  app.can=()=>false;assert.equal(firstPage(app),'definicoes');
});
