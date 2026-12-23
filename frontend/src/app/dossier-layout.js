// As secções da ficha mantêm no documento a ordem do servidor. Em duas colunas, cada coluna
// sobe até encostar à sua secção anterior, para não deixar um vazio ao lado de um cartão alto.
let watcher;
export function settleDossier(body) {
  watcher?.disconnect();
  if (!body || typeof ResizeObserver === 'undefined') return;
  const stages = [...body.children];
  const settle = () => {
    for (const stage of stages) stage.style.marginTop = '';
    if (!stages.length || getComputedStyle(body).display === 'flex') return;
    const top = body.getBoundingClientRect().top, edge = {left:top,right:top};
    // Pela ordem do documento: cada secção flutuante depende das anteriores, nunca das seguintes.
    for (const stage of stages) {
      const side = stage.classList.contains('dossier-work') ? 'left' : 'right';
      const lift = edge[side] - stage.getBoundingClientRect().top;
      if (lift < -1) stage.style.marginTop = `${lift}px`;
      edge[side] = stage.getBoundingClientRect().bottom + parseFloat(getComputedStyle(stage).marginBottom);
    }
  };
  watcher = new ResizeObserver(settle);
  for (const stage of body.children) watcher.observe(stage);
}
