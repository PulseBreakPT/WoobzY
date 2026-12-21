import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBackupText,inspectBackup,backupReport} from '../src/app/pages/backup-check.js';

const sample=()=>({format:'cais-logical-backup-v1',created_at:'2026-12-21T22:00:00Z',company:'Privada',truncated:[],
  collections:{orders:[{id:'one',title:'Dado reservado'}],quotes:[],customers:[],suppliers:[],products:[],
    order_events:[{id:'e',order_id:'one'}],teams:[],recurrences:[],documents:[],order_templates:[],security_events:[]}});

test('validates a complete v1 schema, optional inventory and BOM without displaying data',()=>{
  const data=sample();data.collections.inventory=[{key:'one'}];
  const result=inspectBackupText('\ufeff'+JSON.stringify(data));
  assert.equal(result.readable,true);
  assert.deepEqual(result.warnings,[]);
  assert.deepEqual(result.counts.find(([name])=>name==='Stock de demonstração'),['Stock de demonstração',1]);
  const html=backupReport(result);
  assert.match(html,/Estrutura legível/);
  assert.doesNotMatch(html,/Dado reservado|Privada/);
});

test('rejects invalid JSON, foreign files, missing collections and duplicate IDs',()=>{
  assert.equal(inspectBackupText('{').readable,false);
  assert.equal(inspectBackup({format:'other'}).readable,false);
  const data=sample();delete data.collections.customers;data.collections.orders.push({id:'one'});
  const result=inspectBackup(data);
  assert.equal(result.readable,false);
  assert.deepEqual(result.invalid,['Encomendas (identificadores repetidos)','Clientes']);
});

test('reports truncated exports and detached references without claiming recovery',()=>{
  const data=sample();data.truncated=['orders'];data.collections.documents=[{id:'file',order_id:'other'}];
  const result=inspectBackup(data);
  assert.equal(result.readable,true);
  assert.equal(result.warnings.length,2);
  assert.match(backupReport(result),/não testa o restauro/);
});
