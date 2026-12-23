// EAN-13: desenha o código em barras e lê-o de uma linha de imagem, sem depender do navegador.
const LEFT = ['3211','2221','2122','1411','1132','1231','1114','1312','1213','3112'].map(text => [...text].map(Number));
const PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const checks = digits => digits.reduce((sum,digit,index) => sum + digit * (index % 2 ? 3 : 1),0) % 10 === 0;

// Larguras alternadas barra/espaço, a começar numa barra. Somam 95 módulos.
export function encodeEan13(code) {
  if (!/^\d{13}$/.test(code) || !checks([...code].map(Number))) return null;
  const parity = PARITY[Number(code[0])], runs = [1,1,1];
  [...code.slice(1,7)].forEach((digit,index) => { const widths = LEFT[digit]; runs.push(...(parity[index] === 'L' ? widths : [...widths].reverse())); });
  runs.push(1,1,1,1,1);
  for (const digit of code.slice(7)) runs.push(...LEFT[digit]);
  return [...runs,1,1,1];
}
export function ean13Svg(code) {
  const runs = encodeEan13(code);
  if (!runs) return '';
  let x = 11, bars = '', index = 0;
  for (const width of runs) {
    if (index % 2 === 0) bars += `<rect x="${x}" y="0" width="${width}" height="${index < 3 || index > 55 || index > 26 && index < 32 ? 62 : 56}"/>`;
    x += width; index++;
  }
  const text = (value, start, step) => [...value].map((digit,i) => `<text x="${start + i * step}" y="68">${digit}</text>`).join('');
  return `<svg class="ean-bars" viewBox="0 0 113 70" role="img" aria-label="Código de barras ${code}" shape-rendering="crispEdges"><g fill="#000">${bars}</g><g font-family="ui-monospace,Menlo,monospace" font-size="9.5" text-anchor="middle" fill="#000">${text(code[0],5,0)}${text(code.slice(1,7),18,7)}${text(code.slice(7),64,7)}</g></svg>`;
}

function digitOf(runs, start, right) {
  const total = runs[start] + runs[start + 1] + runs[start + 2] + runs[start + 3];
  let best = null;
  for (let digit = 0; digit < 10; digit++) for (const flip of right ? [false] : [false,true]) {
    let error = 0;
    for (let i = 0; i < 4; i++) error += Math.abs(runs[start + i] * 7 / total - LEFT[digit][flip ? 3 - i : i]);
    if (!best || error < best.error) best = {digit,flip,error};
  }
  return best.error < 1.6 ? best : null;
}
function readRuns(runs, first) {
  for (let start = first; start + 59 <= runs.length; start += 2) {
    const unit = (runs[start] + runs[start + 1] + runs[start + 2]) / 3;
    if ([0,1,2].some(i => Math.abs(runs[start + i] - unit) > unit * .7)) continue;
    let span = 0;
    for (let i = 0; i < 59; i++) span += runs[start + i];
    if (Math.abs(span / 95 - unit) > unit * .6) continue;
    const digits = [];
    let parity = '', ok = true;
    for (let i = 0; i < 6 && ok; i++) { const d = digitOf(runs,start + 3 + i * 4,false); if (d) { digits.push(d.digit); parity += d.flip ? 'G' : 'L'; } else ok = false; }
    for (let i = 0; i < 6 && ok; i++) { const d = digitOf(runs,start + 32 + i * 4,true); if (d) digits.push(d.digit); else ok = false; }
    const lead = PARITY.indexOf(parity);
    if (!ok || lead < 0) continue;
    const all = [lead,...digits];
    if (checks(all)) return all.join('');
  }
  return null;
}
// Larguras medidas ao décimo de ponto: a fronteira fica onde o tom cruza o limiar entre dois pontos.
function measure(line, limits) {
  const runs = [];
  let dark = line[0] < limits[0], edge = 0;
  const first = dark ? 0 : 1;
  for (let i = 1; i < line.length; i++) {
    const now = line[i] < limits[i];
    if (now === dark) continue;
    const before = Math.abs(line[i - 1] - limits[i - 1]), after = Math.abs(line[i] - limits[i]);
    const at = i - 1 + (before + after ? before / (before + after) : .5) + .5;
    runs.push(at - edge); edge = at; dark = now;
  }
  runs.push(line.length - edge);
  return readRuns(runs,first) || readRuns([...runs].reverse(),(runs.length - 1 - first) % 2);
}
// `line` são os tons de cinzento de uma linha da imagem. Serve de qualquer dos lados.
export function decodeLine(line) {
  const size = line.length, half = Math.max(12,Math.round(size / 24)), mean = [], middle = [];
  let sum = 0, count = 0;
  for (let i = 0; i < Math.min(half,size); i++) { sum += line[i]; count++; }
  for (let i = 0; i < size; i++) {
    if (i + half < size) { sum += line[i + half]; count++; }
    if (i - half - 1 >= 0) { sum -= line[i - half - 1]; count--; }
    mean.push(sum / count - 6);
  }
  const code = measure(line,mean);
  if (code) return code;
  // Desfocada, a média foge para o lado que tem mais tinta. O meio entre o mais claro e o mais escuro não.
  for (let i = 0; i < size; i++) {
    let low = 255, high = 0;
    for (let k = Math.max(0,i - half); k <= Math.min(size - 1,i + half); k++) { if (line[k] < low) low = line[k]; if (line[k] > high) high = line[k]; }
    middle.push(high - low < 24 ? low - 1 : (low + high) / 2);
  }
  return measure(line,middle);
}
export function decodeImage({data,width,height}, lines = 15) {
  const line = new Uint8ClampedArray(width);
  for (let n = 0; n < lines; n++) {
    // Do centro para fora: é onde a pessoa aponta.
    const y = Math.round(height / 2 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * height * .8 / lines) * width * 4;
    for (let x = 0; x < width; x++) { const at = y + x * 4; line[x] = (data[at] * 77 + data[at + 1] * 150 + data[at + 2] * 29) >> 8; }
    const code = decodeLine(line);
    if (code) return code;
  }
  return null;
}
