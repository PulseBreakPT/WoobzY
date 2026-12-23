// As secções da ficha mantêm no documento a ordem do servidor. Em duas colunas, a coluna de apoio
// sobe até encostar à secção anterior, para não deixar um vazio ao lado de um cartão alto.
let watcher;
export function settleDossier(body) {
  watcher?.disconnect();
  if (!body || typeof ResizeObserver === 'undefined') return;
  const rail = [...body.children].filter(stage => !stage.classList.contains('dossier-work'));
  const settle = () => {
    for (const stage of rail) stage.style.marginTop = '';
    const wide = rail[0] && getComputedStyle(rail[0]).float === 'right';
    for (let i = 1; wide && i < rail.length; i++) {
      const above = rail[i-1].getBoundingClientRect(), gap = parseFloat(getComputedStyle(rail[i-1]).marginBottom);
      const lift = above.bottom + gap - rail[i].getBoundingClientRect().top;
      if (lift < -1) rail[i].style.marginTop = `${lift}px`;
    }
  };
  watcher = new ResizeObserver(settle);
  for (const stage of body.children) watcher.observe(stage);
}
