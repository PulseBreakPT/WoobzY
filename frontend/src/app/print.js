// Imprime só o que se pede: a folha existe apenas durante a impressão.
export function printSheet(contents, {width = ''} = {}) {
  document.getElementById('print-sheet')?.remove();
  const sheet = document.createElement('section');
  sheet.id = 'print-sheet';
  sheet.className = width ? 'is-' + width : '';
  sheet.innerHTML = contents;
  document.body.append(sheet);
  document.documentElement.classList.add('is-printing');
  const clear = () => { sheet.remove(); document.documentElement.classList.remove('is-printing'); };
  window.addEventListener('afterprint',clear,{once:true});
  window.print();
  setTimeout(clear,60_000);
}
