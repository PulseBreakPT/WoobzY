import {button,glyph} from '../ui.js';

const MAX_PHOTO = 15 * 1024 * 1024;
const sessions = new WeakMap();

// GS1 modulo-10 check, preserving the leading zeros used in the barcode.
export function validEan13(code) {
  if (typeof code!=='string' || code.length!==13 || !/^[0-9]{13}$/.test(code)) return false;
  const total=[...code.slice(0,12)].reduce((sum,digit,index)=>sum+Number(digit)*(index%2?3:1),0);
  return (10-total%10)%10===Number(code[12]);
}

export function eanPhotoAvailable({BarcodeDetector,createImageBitmap} = globalThis) {
  return typeof BarcodeDetector==='function' && typeof createImageBitmap==='function';
}

export async function readEanPhoto(file, platform=globalThis) {
  if (!eanPhotoAvailable(platform)) throw new Error('A leitura por fotografia não está disponível neste navegador.');
  if (!file || file.size>MAX_PHOTO || (file.type && !file.type.startsWith('image/')))
    throw new Error('Escolha uma fotografia até 15 MB ou escreva os 13 algarismos.');
  const Detector=platform.BarcodeDetector;
  if (typeof Detector.getSupportedFormats==='function' && !(await Detector.getSupportedFormats()).includes('ean_13'))
    throw new Error('O navegador não lê EAN13. Escreva os 13 algarismos.');
  let bitmap;
  try {
    bitmap=await platform.createImageBitmap(file);
    const detector=new Detector({formats:['ean_13']});
    const results=await detector.detect(bitmap);
    return [...new Set(results.filter(result=>result.format==='ean_13' && validEan13(result.rawValue)).map(result=>result.rawValue))];
  } catch {
    throw new Error('Não foi possível ler a fotografia. Tente outra ou escreva o EAN13.');
  } finally { bitmap?.close(); }
}

// Código próprio, na gama 29 reservada a uso interno das lojas.
export function internalEan(random = () => crypto.getRandomValues(new Uint32Array(1))[0] % 10) {
  const digits = '29' + Array.from({length:10},random).join('');
  const sum = [...digits].reduce((total,digit,index) => total + Number(digit) * (index % 2 ? 3 : 1),0);
  return digits + (10 - sum % 10) % 10;
}

export function eanPhotoControl(index) {
  if (!eanPhotoAvailable()) return '';
  return glyph('order-ean-photo','Ler EAN por fotografia','ScanBarcode','','',index)+
    '<input type="file" accept="image/*" capture="environment" data-change="order-scan" data-ean-photo hidden>'+
    '<span class="ean-read" role="status" data-ean-status></span><span class="ean-read-results" data-ean-results></span>';
}

export function openEanPhoto(_,el) {
  el.closest('[data-item]')?.querySelector('[data-ean-photo]')?.click();
}

export async function scanEanPhoto(app,input) {
  const file=input.files?.[0], row=input.closest('[data-item]'), wizard=app.orderWizard;
  if (!file || !row || !wizard) return;
  input.value='';
  const version=Symbol();
  sessions.set(input,version);
  const current=()=>input.isConnected && row.isConnected && app.orderWizard===wizard &&
    sessions.get(input)===version;
  const status=row.querySelector('[data-ean-status]'), preview=row.querySelector('[data-ean-results]');
  preview.replaceChildren();
  status.textContent='A ler a fotografia neste dispositivo…';
  try {
    const results=await readEanPhoto(file);
    if (!current()) return;
    if (!results.length || results.length>5) {
      status.textContent=results.length ? 'Há demasiados códigos. Fotografe apenas a etiqueta pretendida.' :
        'Não encontrei um EAN13 válido. Tente outra fotografia ou escreva o código.';
      return;
    }
    status.textContent=results.length===1 ? 'Confirme o EAN13 lido.' : 'Foram lidos vários EAN13. Escolha o que corresponde ao artigo.';
    preview.innerHTML=results.map(code=>button('order-ean-use','Usar '+code,'Check','text-btn',code)).join('');
  } catch (error) {
    if (current()) status.textContent=error.message;
  }
}

export function useScannedEan(app,el) {
  const row=el.closest('[data-item]'), code=el.dataset.value;
  if (!row?.isConnected || !el.closest('[data-ean-results]') || !app.orderWizard || !validEan13(code)) return;
  const field=row.querySelector('[name$="_ean13"]');
  row.querySelector('[data-ean-results]').replaceChildren();
  field.value=code;
  field.dispatchEvent(new Event('change',{bubbles:true}));
  row.querySelector('[data-ean-status]').textContent='';
}
