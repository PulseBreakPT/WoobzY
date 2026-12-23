import test from 'node:test';
import assert from 'node:assert/strict';
import {keyNotice, nearView, truckBand, truckText} from '../src/app/pages/cargo-runs.js';

const base={date:'2027-01-15',state:'out',stop:'wait',eta:'11:20',told:'11:00',before:1,vehicle:'Furgão <b>',driver:'Rita',at:'2027-01-15T10:30:00Z',old:false};
test('says what to tell the customer on the phone',()=>{
  const late=truckText(base,'2027-01-15');
  assert.match(late.title,/11:20/); assert.match(late.text,/20 min depois das 11:00/); assert.match(late.text,/uma paragem/);
  assert.match(truckText({...base,before:0,told:'11:20'},'2027-01-15').text,/^É a próxima paragem\.$/);
  assert.match(truckText({...base,state:'planned'},'2027-01-14').title,/volta para/);
  assert.equal(truckText({...base,stop:'failed'},'2027-01-15').tone,'red');
});
test('escapes names, warns when the news is old and hides after delivery',()=>{
  const app={clock:{date:'2027-01-15'},orderDetail:{order:{},truck:{...base,old:true}}};
  assert.match(truckBand(app),/Sem notícias desde/); assert.doesNotMatch(truckBand(app),/<b>/);
  app.orderDetail.order.delivery_completed=true; assert.equal(truckBand(app),'');
});
test('proposes days only for deliveries and never the one already chosen',()=>{
  const plan={near:[{date:'2027-01-18',same:true,around:'09:30',free:60},{date:'2027-01-19',same:false,around:'',free:20}]};
  assert.equal(nearView(plan,{delivery_required:false}),'');
  const html=nearView(plan,{delivery_required:true,due_date:'2027-01-19'});
  assert.match(html,/2027-01-18/); assert.doesNotMatch(html,/2027-01-19/); assert.match(html,/60% livre/);
});
test('offers to renew a key about to end',()=>{
  assert.equal(keyNotice({dashboard:{}}),'');
  assert.match(keyNotice({dashboard:{cargo_key:{id:'k',expires_at:'2027-01-20T00:00:00Z',expired:false}}}),/integration-renew/);
});
