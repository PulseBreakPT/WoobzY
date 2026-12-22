import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarTabDay} from '../src/app/ui-date-time.js';

test('calendar keyboard stop respects preferred date and the valid date window',()=>{
  assert.equal(calendarTabDay('2026-12-01','2026-12-18'),'2026-12-18');
  assert.equal(calendarTabDay('2026-12-01','2026-12-18','2026-12-23','2026-12-29'),'2026-12-23');
  assert.equal(calendarTabDay('2026-12-01','2026-11-30'),'2026-11-30');
  assert.equal(calendarTabDay('2026-12-01','2027-01-20'),'2026-12-01');
  assert.equal(calendarTabDay('2026-12-01','2026-12-18','2027-01-20'),'');
});
