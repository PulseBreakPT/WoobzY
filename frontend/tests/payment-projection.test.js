import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentProjection} from '../src/app/pages/commercial.js';

test('payment and refund previews use the resulting net amount and amount due in cents',()=>{
  const base={total:4000,paid:1400};
  assert.deepEqual(paymentProjection({...base,kind:'payment',limit:2600},'26.00'),{net:4000,outstanding:0});
  assert.deepEqual(paymentProjection({...base,kind:'refund',limit:1400},'0.01'),{net:1399,outstanding:2601});
  assert.deepEqual(paymentProjection({...base,kind:'refund',limit:1400},'14'),{net:0,outstanding:4000});
  assert.equal(paymentProjection({...base,kind:'refund',limit:1400},'14.01'),null);
  assert.equal(paymentProjection({...base,kind:'payment',limit:2600},''),null);
  assert.equal(paymentProjection({...base,kind:'payment',limit:2700},'27'),null);
});
