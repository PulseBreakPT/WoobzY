import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {actionTone,submitTone} from '../src/app/action-colors.js';
import {button,submit} from '../src/app/ui.js';

test('distinguishes destructive, pending, operational, confirm and export actions',()=>{
  assert.equal(actionTone('order-delete'),'danger');
  assert.equal(actionTone('order-block'),'warning');
  assert.equal(actionTone('order-preparation'),'logistics');
  assert.equal(actionTone('document-download'),'documents');
  assert.equal(actionTone('payment-new','payment'),'success');
  assert.equal(actionTone('payment-new','refund'),'warning');
  assert.equal(actionTone('close'),'');
  assert.equal(actionTone('constructor'),'');
  assert.equal(submitTone('progress-save-submit'),'success');
  assert.match(button('order-delete','Eliminar'),/data-action-tone="danger".*>Eliminar</);
  assert.match(submit('Guardar estado','Check','status-save-submit'),/data-action-tone="success"/);
});
function luminance(hex) {
  const colors=hex.match(/../g).map(x=>parseInt(x,16)/255);
  const channel=x=>x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4;
  return colors.map(channel).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
}
test('semantic label contrast passes 4.5:1 in both themes and on hover',()=>{
  const css=readFileSync(new URL('../src/styles/action-colors.css',import.meta.url),'utf8');
  const pairs=[...css.matchAll(/--signal-\w+-ink:#([\da-f]{6}); --signal-\w+-bg:#([\da-f]{6});/g)];
  assert.equal(pairs.length,10);
  for (const [,ink,bg] of pairs) {
    const mix=bg.match(/../g).map((value,index)=>Math.round(.92*parseInt(value,16)+.08*parseInt(ink.slice(2*index,2*index+2),16)).toString(16).padStart(2,'0')).join('');
    for (const color of [bg,mix]) {
      const [dark,light]=[luminance(ink),luminance(color)].sort((a,b)=>a-b);
      assert.ok((light+.05)/(dark+.05)>=4.5,ink+' on '+color);
    }
  }
});
