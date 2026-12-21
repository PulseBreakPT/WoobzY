// Keeps unfinished forms intact while the user confirms whether to leave.
export function discardGuard(modal, active = () => document.activeElement) {
  let previous, scroll;
  const panel = () => modal.querySelector('.discard');
  const controls = () => modal.querySelectorAll('.modal-body, .modal-head button');
  function show() {
    const prompt = panel();
    if (!prompt || !prompt.hidden) return;
    previous=active();
    scroll=modal.scrollTop;
    for (const control of controls()) control.inert=true;
    prompt.hidden=false;
    modal.scrollTop=0;
    prompt.querySelector('button').focus();
  }
  function resume() {
    const prompt=panel();
    if (!prompt || prompt.hidden) return false;
    prompt.hidden=true;
    for (const control of controls()) control.inert=false;
    modal.scrollTop=scroll;
    (previous?.isConnected ? previous : modal.querySelector('.modal-head button'))?.focus({preventScroll:true});
    previous=null;
    return true;
  }
  return {show,resume,reset:()=>{previous=null; scroll=0;}};
}
