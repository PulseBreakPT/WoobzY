import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discardGuard} from '../src/app/discard-guard.js';

function setup() {
  let active;
  const control = () => ({isConnected:true, focus(){active=this;}});
  const field=control(), stay=control(), close=control(), body={};
  field.focus();
  const panel={hidden:true,querySelector:()=>stay};
  const modal={scrollTop:270,querySelector:selector=>selector==='.discard'?panel:close,querySelectorAll:()=>[body,close]};
  const guard=discardGuard(modal,()=>active);
  return {guard,field,stay,close,body,panel,modal,active:()=>active};
}
test('confirmation temporarily disables the form and returns to the previous field and scroll position',()=>{
  const {guard,field,stay,body,close,panel,modal,active}=setup();
  assert.equal(guard.resume(),false);
  guard.show();
  assert.equal(active(),stay);
  assert.equal(panel.hidden,false);
  assert.equal(body.inert,true);
  assert.equal(close.inert,true);
  assert.equal(modal.scrollTop,0);
  guard.show();
  assert.equal(guard.resume(),true);
  assert.equal(active(),field);
  assert.equal(panel.hidden,true);
  assert.equal(body.inert,false);
  assert.equal(close.inert,false);
  assert.equal(modal.scrollTop,270);
});
test('uses the close control if the original field no longer exists',()=>{
  const {guard,field,close,active}=setup();
  guard.show();
  field.isConnected=false;
  guard.resume();
  assert.equal(active(),close);
});
