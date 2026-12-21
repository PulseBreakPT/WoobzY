import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseWorkspaceHash} from '../src/app/workspace-route.js';

test('preserves direct links, encoded characters and normal home entry',()=>{
  assert.deepEqual(parseWorkspaceHash(''),{key:'',params:[],malformed:false});
  assert.deepEqual(parseWorkspaceHash('#encomendas/orcamentos/OR%C3%87-12'),{key:'encomendas',params:['orcamentos','ORÇ-12'],malformed:false});
  assert.deepEqual(parseWorkspaceHash('#definicoes/empresa'),{key:'definicoes',params:['empresa'],malformed:false});
});
test('recovers home if an incomplete copy damaged the URL encoding',()=>{
  for (const hash of ['#%','#encomendas/%C3','#clientes/%2','#definicoes/%FF']) {
    assert.deepEqual(parseWorkspaceHash(hash),{key:'inicio',params:[],malformed:true});
  }
});
