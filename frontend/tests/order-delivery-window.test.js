import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveryWindowError,deliveryWindowLabel} from '../src/app/pages/order-delivery-window.js';
test('validates both ends and same-day delivery window while allowing date only',()=>{
  const base={due_date:'2026-12-22',delivery_from:'08:30',delivery_to:'09:45'};
  assert.equal(deliveryWindowLabel(base),'08:30–09:45');
  assert.equal(deliveryWindowError({due_date:base.due_date}),'');
  assert.match(deliveryWindowError({...base,delivery_to:''}),/duas horas/);
  assert.match(deliveryWindowError({...base,due_date:''}),/duas horas/);
  assert.match(deliveryWindowError({...base,delivery_to:'07:59'}),/posterior/);
  assert.equal(deliveryWindowLabel({...base,delivery_to:'24:00'}),'');
});
