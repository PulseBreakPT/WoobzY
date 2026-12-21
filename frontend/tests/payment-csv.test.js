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

test('after a refund the authorised ledger distinguishes inflow, refunds and net',()=>{
  const move=[{kind:'payment',method:'cash',amount_cents:350},{kind:'refund',method:'cash',amount_cents:150}];
  const markup=paymentSection(makeApp(['payment:manage'],move),{showSummary:false,compactLedger:true});
  assert.match(markup,/<dt>Total de pagamentos<\/dt><dd>3,50/);
  assert.match(markup,/<dt>Total de reembolsos<\/dt><dd>1,50/);
  assert.match(markup,/<dt>Recebido líquido<\/dt><dd>2,00/);
  assert.doesNotMatch(markup,/<dt>Por receber<\/dt>/);
  assert.doesNotMatch(paymentSection(makeApp([],move)),/<dt>Total de reembolsos<\/dt>/);
  assert.doesNotMatch(paymentSection(makeApp(['payment:manage'],[move[1]])),/<dt>Total de reembolsos<\/dt>/);
});
