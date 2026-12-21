import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentSection} from '../src/app/pages/commercial.js';

const makeApp = (keys, movements) => ({
  can:key=>keys.includes(key),
  orderDetail:{order:{id:'o',payment:{total_cents:500,paid_cents:200,outstanding_cents:300}},payment_movements:movements}
});

test('export button requires both financial and export permission and actual ledger entries',()=>{
  const move=[{kind:'payment',method:'cash',amount_cents:200}];
  assert.match(paymentSection(makeApp(['payment:manage','order:export'],move)),/data-act="payment-export"/);
  assert.doesNotMatch(paymentSection(makeApp(['payment:manage'],move)),/data-act="payment-export"/);
  assert.doesNotMatch(paymentSection(makeApp(['order:export'],move)),/data-act="payment-export"/);
  assert.doesNotMatch(paymentSection(makeApp(['payment:manage','order:export'],[])),/data-act="payment-export"/);
});
