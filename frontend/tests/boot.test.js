import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('o ecrã de abertura avança por passos reais, sai no fim e pode voltar depois do início de sessão',async()=>{
  const status={textContent:''}, screen={dataset:{step:'1'},isConnected:true,querySelector:()=>status,remove(){this.isConnected=false;}};
  globalThis.document={getElementById:()=>screen,body:{append(el){el.isConnected=true;}}};
  const {bootStep,bootDone,bootClose,bootOpen}=await import('../src/boot.js');
  bootStep(3); bootStep(2);
  assert.equal(Number(screen.dataset.step),3,'nunca anda para trás');
  bootDone();
  assert.equal(Number(screen.dataset.step),4); assert.equal(screen.dataset.leaving,'true');
  bootClose(); assert.equal(screen.isConnected,false);
  bootDone(); assert.equal(screen.isConnected,false,'não reaparece sozinho');
  bootOpen(); assert.ok(screen.isConnected); assert.equal(Number(screen.dataset.step),2); assert.equal(screen.dataset.leaving,undefined);
  delete globalThis.document;
});
test('o HTML inicial traz o ecrã completo, com saída para esperas longas',()=>{
  const page=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for (const part of ['data-boot-status','role="status"','boot-reload','prefers-reduced-motion','.boot{display:none}']) assert.ok(page.includes(part),part);
  assert.equal(page.match(/class="boot-crate c\d/g).length,4);
});
