import {test} from 'node:test';
import assert from 'node:assert/strict';
import {priceFor} from '../src/app/pricing.js';
import {decodeImage, decodeLine, ean13Svg, encodeEan13} from '../src/app/ean13.js';
import {scanGate} from '../src/app/scanner.js';
import {saleTotals, changeDue} from '../src/app/pages/counter-sale.js';
import {contactLinks, mobileNumber} from '../src/app/contact.js';
import {rowHint} from '../src/app/pages/order-item-table.js';

const box = {id:'p',name:'Caixa',price:0.85,price_tiers:[{min_qty:50,price:0.75},{min_qty:500,price:0.6}],promotions:[{name:'Natal',price:0.7,from:'2026-12-01',to:'2026-12-24'}]};
test('o cliente paga o preço mais baixo que se aplica, na data e na quantidade certas',() => {
  assert.deepEqual(priceFor(box,1,'2026-11-30'),{price:0.85,base:0.85,reason:'',label:''});
  assert.equal(priceFor(box,50,'2026-11-30').label,'Preço para 50 ou mais');
  assert.equal(priceFor(box,49.9,'2026-11-30').price,0.85);
  assert.deepEqual(priceFor(box,1,'2026-12-24'),{price:0.7,base:0.85,reason:'promotion',label:'Natal'});
  assert.equal(priceFor(box,500,'2026-12-10').reason,'tier');
  assert.equal(priceFor(box,1,'2026-12-25').price,0.85);
});
test('a linha da encomenda explica o preço automático e avisa quando foi mudado',() => {
  const row = {product_id:'p',name:'Caixa',qty:'60',unit_price:'0.75'};
  assert.match(rowHint(row,[box],'2026-11-30').text,/Preço para 50 ou mais · antes 0,85/);
  assert.equal(rowHint({...row,unit_price:'0.80'},[box],'2026-11-30').restore,true);
});
test('o total do balcão soma linhas já arredondadas e aplica o desconto no fim',() => {
  const lines = [{product:box,qty:60},{product:{id:'q',price:3.33},qty:3}];
  assert.deepEqual(saleTotals(lines,10,'2026-11-30'),{sum:5499,saved:600,total:4949});
  assert.equal(changeDue('50',4949),51);
  assert.equal(changeDue('',4949),null);
});

const raster = (code, scale, {flip = false,noise = 0,blur = 0} = {}) => {
  let line = Array(12 * scale).fill(235);
  encodeEan13(code).forEach((width,index) => line.push(...Array(Math.round(width * scale)).fill(index % 2 ? 235 : 30)));
  line.push(...Array(12 * scale).fill(235));
  for (let n = 0; n < blur; n++) line = line.map((v,i) => (v * 2 + (line[i - 1] ?? v) + (line[i + 1] ?? v)) / 4);
  // Luz irregular de um lado ao outro, como numa fotografia.
  line = line.map((v,i) => Math.max(0,Math.min(255,v * (.6 + .4 * i / line.length) + ((i * 7919) % 13 - 6) * noise)));
  return flip ? line.reverse() : line;
};
test('lê um EAN-13 de uma linha de imagem: direito, ao contrário, desfocado e com luz irregular',() => {
  for (const code of ['5601234567892','4006381333931','2914294739578','0012345678905']) {
    assert.ok(encodeEan13(code),code);
    assert.equal(encodeEan13(code).reduce((a,b) => a + b,0),95);
    assert.equal(decodeLine(raster(code,3)),code);
    assert.equal(decodeLine(raster(code,3,{flip:true})),code);
    assert.equal(decodeLine(raster(code,4,{blur:2,noise:1.5})),code);
  }
  assert.equal(decodeLine(Array(400).fill(200)),null);
  assert.equal(encodeEan13('5601234567891'),null,'o algarismo de controlo tem de conferir');
  assert.equal(ean13Svg('123'),'');
  assert.match(ean13Svg('5601234567892'),/<rect[\s\S]*aria-label|aria-label[\s\S]*<rect/);
});
test('encontra o código em qualquer altura da imagem',() => {
  const line = raster('5601234567892',3), width = line.length, height = 40, data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 26; y < 34; y++) line.forEach((v,x) => { const at = (y * width + x) * 4; data[at] = data[at + 1] = data[at + 2] = v; });
  assert.equal(decodeImage({data,width,height}),'5601234567892');
});
test('cada código conta uma vez até sair da frente da câmara',() => {
  const gate = scanGate(1000);
  assert.equal(gate('A',0),null,'espera por uma segunda leitura igual');
  assert.equal(gate('A',100),'A');
  assert.equal(gate('A',900),null);
  assert.equal(gate(null,1500),null);
  assert.equal(gate('A',1700),null,'ainda não saiu tempo suficiente');
  gate(null,2800);
  gate('A',2900);
  assert.equal(gate('A',3000),'A');
  gate('B',3100);
  assert.equal(gate('B',3200),'B','outro artigo entra logo');
});
test('as ligações de contacto só oferecem WhatsApp e SMS a telemóveis',() => {
  assert.equal(mobileNumber('912 345 678'),'351912345678');
  assert.equal(mobileNumber('00351 912345678'),'351912345678');
  assert.match(contactLinks({phone:'912345678',text:'Olá & bom dia'}),/wa\.me\/351912345678\?text=Ol%C3%A1%20%26%20bom%20dia/);
  const fixed = contactLinks({phone:'289000108',email:'a@b.pt',text:'x'});
  assert.doesNotMatch(fixed,/wa\.me|sms:/); assert.match(fixed,/tel:\+351289000108/); assert.match(fixed,/mailto:/);
});
