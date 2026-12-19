import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {allowedDate,parseDateText,parseTimeText,pickerDays} from '../src/ui-date-time.js';
import {now,shiftMonth} from '../src/model.js';

test('Data digitada distingue day/month, ano bissexto e limites por campo',()=>{
  assert.equal(parseDateText('29/02/2028'),'2028-02-29');
  assert.equal(parseDateText('29022028'),'2028-02-29');
  assert.equal(parseDateText('2028-02-29'),'2028-02-29');
  assert.equal(parseDateText('29/02/2027'),null);
  assert.equal(parseDateText('31/04/2028'),null);
  assert.equal(parseDateText(''), '');
  assert.equal(allowedDate('1900-01-01','1900-01-01','9900-01-01'),true);
  assert.equal(allowedDate('1899-12-31','1900-01-01','9900-01-01'),false);
});
test('Hora de 24 horas aceita minutos exatos e distingue ausência de meia-noite',()=>{
  assert.equal(parseTimeText('930'),'09:30');
  assert.equal(parseTimeText('09:37'),'09:37');
  assert.equal(parseTimeText('0000'),'00:00');
  assert.equal(parseTimeText(''), '');
  assert.equal(parseTimeText('24:00'),null);
  assert.equal(parseTimeText('15:60'),null);
  assert.equal(parseTimeText('a9:30'),null);
});
test('Calendário começa à segunda-feira, inclui 29 de fevereiro e cruza de ano',()=>{
  assert.equal(pickerDays('2028-02-01')[0],'2028-01-31');
  assert.ok(pickerDays('2028-02-01').includes('2028-02-29'));
  assert.ok(pickerDays('2026-12-01').includes('2027-01-01'));
  assert.ok(pickerDays('9999-12-01').includes('9999-12-31'));
  assert.equal(shiftMonth('2028-01-31',1),'2028-02-29');
  assert.equal(now(new Date('2026-07-12T23:10:00Z')).date,'2026-07-13');
});
test('Seletores são incluídos na app e na cache offline',()=>{
  const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
  assert.match(read('sw.js'),/'src\/ui-date-time\.js'/);
  assert.match(read('src/app.js'),/installSiteDateTime\(\)/);
});
