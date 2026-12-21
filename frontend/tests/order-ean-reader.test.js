import test from 'node:test';
import assert from 'node:assert/strict';
import {validEan13,readEanPhoto,eanPhotoAvailable} from '../src/app/pages/order-ean-reader.js';

test('validates EAN13 with leading zeros and rejects invalid checksum, QR and markup',()=>{
  assert.equal(validEan13('4006381333931'),true);
  assert.equal(validEan13('0123456789012'),true);
  assert.equal(validEan13('4006381333930'),false);
  assert.equal(validEan13('12345678'),false);
  assert.equal(validEan13('4006381333931\n'),false);
  assert.equal(validEan13('<script>'),false);
});
test('returns distinct valid EAN13 from local photo and releases the bitmap',async()=>{
  let closes=0;
  const platform={
    BarcodeDetector:class {
      static getSupportedFormats(){return ['ean_13','qr_code'];}
      constructor(opts){assert.deepEqual(opts.formats,['ean_13']);}
      detect(){return [{format:'ean_13',rawValue:'4006381333931'},{format:'ean_13',rawValue:'4006381333931'},
        {format:'ean_13',rawValue:'0123456789012'},{format:'qr_code',rawValue:'4006381333931'},
        {format:'ean_13',rawValue:'4006381333930'}];}
    },
    createImageBitmap:async()=>({close:()=>closes++})
  };
  assert.deepEqual(await readEanPhoto({type:'image/png',size:123},platform),['4006381333931','0123456789012']);
  assert.equal(closes,1);
});
test('unavailable formats and decode failures leave manual entry as fallback',async()=>{
  let closes=0;
  class Detector {static getSupportedFormats(){return ['ean_13'];} detect(){throw Error('decode');}}
  const api={BarcodeDetector:Detector,createImageBitmap:async()=>({close:()=>closes++})};
  assert.equal(eanPhotoAvailable({}),false);
  await assert.rejects(readEanPhoto({size:20e6,type:'image/png'},api),/até 15 MB/);
  await assert.rejects(readEanPhoto({size:500,type:'image/png'},api),/escreva o EAN13/);
  assert.equal(closes,1);
});
