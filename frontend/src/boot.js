// Ecrã de abertura. Vive no index.html para aparecer antes de qualquer script e só sai com a primeira página pronta.
// Cada caixa pousada é um passo real: 1 página aberta, 2 servidor ligado, 3 sessão carregada, 4 espaço pronto.
const screen = globalThis.document?.getElementById('boot');
const TEXT = {1:'A ligar ao servidor…',2:'A abrir a sua sessão…',3:'A preparar o seu espaço…',4:'Tudo pronto'};
const EXIT = 1000;
let timer;

// A barra do telemóvel acompanha o ecrã escuro e volta depois à cor do tema.
const restoreBar = () => {
  const bar = document.querySelector?.('meta[name=theme-color]');
  if (bar) bar.content = document.documentElement.dataset.theme === 'dark' ? '#232122' : '#ffffff';
};

export function bootStep(step) {
  if (!screen?.isConnected || Number(screen.dataset.step) >= step) return;
  screen.dataset.step = step;
  screen.querySelector('[data-boot-status]').textContent = TEXT[step];
}
export function bootDone() {
  if (!screen?.isConnected || screen.dataset.leaving) return;
  bootStep(4);
  screen.dataset.leaving = 'true';
  restoreBar();
  timer = setTimeout(() => screen.remove(),EXIT);
}
// Um ecrã de erro ou de início de sessão entra logo, sem dizer que está tudo pronto.
export function bootClose() {
  if (!screen?.isConnected) return;
  clearTimeout(timer);
  restoreBar();
  screen.remove();
}
// Depois de iniciar sessão volta-se a abrir a aplicação: o mesmo ecrã, já com o servidor ligado.
export function bootOpen() {
  if (!screen) return;
  clearTimeout(timer);
  delete screen.dataset.leaving;
  if (screen.isConnected) return bootStep(2);
  screen.dataset.step = 1;
  document.body.append(screen);
  bootStep(2);
}
