import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchTerms} from '../src/model.js';
import {requestMatches} from '../pedidos/painel.js';

test('Pesquisa local cruza palavras ignorando acentos e ordem, sem aceitar termos em falta',()=>{
  assert.equal(matchTerms('central EXPOSICAO',['Exposição','corredor central']),true);
  assert.equal(matchTerms('  central   exposição  ',['Exposição','corredor central']),true);
  assert.equal(matchTerms('central tintas',['Exposição','corredor central']),false);
  assert.equal(matchTerms('',[]),true);
});

test('Pesquisa de pedidos cruza estado e cliente e normaliza telefones formatados',()=>{
  const row={name:'Bruno Simulação',phone:'+351 910 000 123',status:'Resolvido',reference:'ABC-001'};
  assert.ok(requestMatches(row,'resolvido simulacao'));
  assert.ok(requestMatches(row,'+351 (910) 000-123'));
  assert.ok(requestMatches(row,'ABC-001'));
  assert.ok(!requestMatches(row,'999 000 123'));
});

test('Os controlos próprios são carregados e ficam disponíveis offline, sem confirmação nativa de eliminação',()=>{
  const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.match(file('index.html'),/href="ui\.css"/);
  assert.match(file('sw.js'),/'ui\.css'/);
  assert.match(file('sw.js'),/'src\/ui-select\.js'/);
  assert.match(file('src/app.js'),/installSiteSelects\(\)/);
  assert.match(file('index.html'),/id="ped-delete-confirm"/);
  assert.doesNotMatch(file('pedidos/painel.js'),/\bconfirm\(/);
});
