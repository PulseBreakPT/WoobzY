// Leitura contínua pela câmara. A imagem nunca sai do dispositivo.
import {decodeImage} from './ean13.js';
import {validEan13} from './pages/order-ean-reader.js';
import {html, icon} from './ui.js';

const AWAY = 1100; // o código tem de sair da imagem este tempo para voltar a contar
export const cameraAvailable = () => Boolean(navigator.mediaDevices?.getUserMedia);

// Decide quando uma leitura conta: confirmada duas vezes seguidas, e só uma vez enquanto lá estiver.
export function scanGate(away = AWAY) {
  let last = '', seen = 0, held = '';
  return (code, at) => {
    if (held && at - seen > away) held = '';
    if (!code) return null;
    if (code === held) { seen = at; return null; }
    if (code !== last) { last = code; return null; }
    held = code; seen = at; last = '';
    return code;
  };
}
async function reader() {
  try {
    if (typeof BarcodeDetector === 'function' && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
      const detector = new BarcodeDetector({formats:['ean_13']});
      return async canvas => (await detector.detect(canvas)).map(x => x.rawValue).find(validEan13) || null;
    }
  } catch { /* usa a leitura própria */ }
  return async (canvas, context) => decodeImage(context.getImageData(0,0,canvas.width,canvas.height));
}
function beep(good) {
  navigator.vibrate?.(good ? 40 : [60,40,60]);
  try {
    beep.audio ||= new AudioContext();
    const tone = beep.audio.createOscillator(), gain = beep.audio.createGain(), at = beep.audio.currentTime;
    tone.frequency.value = good ? 1180 : 320; gain.gain.setValueAtTime(.08,at); gain.gain.exponentialRampToValueAtTime(.001,at + .14);
    tone.connect(gain).connect(beep.audio.destination); tone.start(at); tone.stop(at + .15);
  } catch { /* sem som */ }
}
// `onCode(código)` devolve {ok, title, detail, choices, close}. Fecha ao carregar em Concluir.
// Com `choices` ([{label, detail, run}]) a leitura espera pela resposta; `run` devolve o resultado a mostrar.
export async function openScanner({title = 'Ler códigos', hint:help = 'Aponte para o código. Cada leitura junta uma unidade.', onCode, onClose}) {
  if (!cameraAvailable()) throw new Error('Este navegador não dá acesso à câmara. Escreva o EAN ou use um leitor.');
  const box = document.createElement('dialog');
  box.className = 'scanner';
  box.setAttribute('aria-label',title);
  box.innerHTML = `<div class="scanner-view"><video playsinline muted></video><span class="scanner-frame" aria-hidden="true"></span><p class="scanner-hint">A abrir a câmara…</p></div>
    <div class="scanner-sheet"><p class="scanner-last" role="status" aria-live="polite"><strong>${html(title)}</strong><small>${html(help)}</small></p><div class="scanner-choices" hidden></div>
      <div class="actions"><button type="button" class="btn secondary" data-light hidden>${icon('Lightbulb')}Luz</button><button type="button" class="btn primary" data-done data-testid="scanner-done">${icon('Check')}Concluir</button></div></div>`;
  document.body.append(box);
  box.showModal();
  const video = box.querySelector('video'), hint = box.querySelector('.scanner-hint'), last = box.querySelector('.scanner-last'), light = box.querySelector('[data-light]');
  const options = box.querySelector('.scanner-choices');
  let stream, open = true, total = 0, asking = false;
  const close = () => {
    if (!open) return;
    open = false;
    stream?.getTracks().forEach(track => track.stop());
    box.close(); box.remove();
    window.removeEventListener('popstate',close);
    onClose?.(total);
  };
  function show(result, code) {
    if (!open) return;
    beep(result.ok);
    if (result.ok) total++;
    last.innerHTML = `<strong>${html(result.title)}</strong><small>${html(result.detail || code)}</small>`;
    last.dataset.tone = result.ok ? 'green' : 'amber';
    box.classList.remove('is-read'); void box.offsetWidth; box.classList.add('is-read');
    if (result.close) return close();
    asking = Boolean(result.choices?.length);
    options.hidden = !asking;
    options.innerHTML = asking ? [...result.choices,{label:'Ignorar e continuar a ler'}].map((choice,index) => `<button type="button" data-choice="${index}" data-testid="scanner-choice-${index}"><span><strong>${html(choice.label)}</strong>${choice.detail ? `<small>${html(choice.detail)}</small>` : ''}</span>${icon('ChevronRight',18)}</button>`).join('') : '';
    options.querySelectorAll('button').forEach((el,index) => { el.onclick = async () => {
      const choice = result.choices[index];
      options.hidden = true; options.innerHTML = '';
      const next = choice ? await Promise.resolve(choice.run()).catch(error => ({ok:false,title:'Não foi possível concluir',detail:error.message})) : null;
      if (!open) return;
      if (next) return show(next,code);
      asking = false; delete last.dataset.tone;
      last.innerHTML = `<strong>${html(title)}</strong><small>${html(help)}</small>`;
      box.querySelector('[data-done]').focus();
    }; });
    options.querySelector('button')?.focus();
  }
  box.querySelector('[data-done]').onclick = close;
  box.addEventListener('cancel',event => { event.preventDefault(); close(); });
  window.addEventListener('popstate',close);
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
    if (!open) return stream.getTracks().forEach(track => track.stop());
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    if (open) hint.textContent = error.name === 'NotAllowedError' ? 'Autorize a câmara nas definições do navegador para ler códigos.' : 'Não foi possível abrir a câmara. Escreva o EAN.';
    return;
  }
  hint.textContent = '';
  const track = stream.getVideoTracks()[0];
  if (track.getCapabilities?.().torch) {
    light.hidden = false;
    let on = false;
    light.onclick = () => { on = !on; track.applyConstraints({advanced:[{torch:on}]}).catch(() => { light.hidden = true; }); };
  }
  const read = await reader(), gate = scanGate(), canvas = document.createElement('canvas'), context = canvas.getContext('2d',{willReadFrequently:true});
  const loop = async () => {
    if (!open) return;
    if (video.videoWidth && !asking) {
      // Só a faixa central, que é a da mira.
      const width = video.videoWidth, height = Math.round(video.videoHeight * .5);
      canvas.width = Math.min(1280,width); canvas.height = Math.round(height * canvas.width / width);
      context.drawImage(video,0,(video.videoHeight - height) / 2,width,height,0,0,canvas.width,canvas.height);
      let code = null;
      try { code = gate(await read(canvas,context),performance.now()); } catch { /* imagem ainda não pronta */ }
      if (code && open) {
        const result = await Promise.resolve(onCode(code)).catch(error => ({ok:false,title:'Não foi possível ler',detail:error.message}));
        show(result,code);
      }
    }
    setTimeout(loop,90);
  };
  loop();
}
