import test from 'node:test';
import assert from 'node:assert/strict';
import {backupCheckChanges,MAX_BACKUP_SIZE} from '../src/app/pages/backup-check.js';

test('a later file terminates the prior verification without reading it again',async()=>{
  const jobs=[],worker=globalThis.Worker;
  globalThis.Worker=class {
    constructor(){jobs.push(this);}
    postMessage(file){this.file=file;}
    terminate(){this.terminated=true;}
  };
  try {
    let reads=0;
    const out={}, input={isConnected:true,closest:s=>s==='dialog'?null:{querySelector:()=>out}};
    const can={can:()=>true};
    const select=size=>{
      input.files=[{size,text(){reads++;throw new Error('unexpected fallback');}}];
      return backupCheckChanges['backup-check-file'](can,input);
    };
    const first=select(50),second=select(51);
    assert.equal(jobs[0].terminated,true);
    await first;
    assert.equal(reads,0);
    jobs[1].onmessage({data:{readable:true,warnings:[],counts:[['Segunda cópia',1]]}});
    await second;
    assert.match(out.innerHTML,/Segunda cópia/);
    const third=select(1);
    await select(MAX_BACKUP_SIZE+1);
    await third;
    assert.equal(jobs[2].terminated,true);
    assert.match(out.textContent,/ultrapassa 20 MB/);
    assert.equal(reads,0);
  } finally {globalThis.Worker=worker;}
});

test('closing the dialog interrupts reading and removes its observer',async()=>{
  const priorWorker=globalThis.Worker,priorObserver=globalThis.MutationObserver;
  const dialog={open:true},out={};
  let check,worker,removed=false;
  globalThis.MutationObserver=class {
    constructor(callback){check=callback;}
    observe(target){assert.equal(target,dialog);}
    disconnect(){removed=true;}
  };
  globalThis.Worker=class {
    constructor(){worker=this;}
    postMessage(){}
    terminate(){this.terminated=true;}
  };
  try {
    const input={isConnected:true,files:[{size:5}],closest:s=>s==='dialog'?dialog:{querySelector:()=>out}};
    const pending=backupCheckChanges['backup-check-file']({can:()=>true},input);
    dialog.open=false; input.isConnected=false; check();
    await pending;
    assert.equal(worker.terminated,true);
    assert.equal(removed,true);
    assert.equal(out.innerHTML,undefined);
  } finally {globalThis.Worker=priorWorker;globalThis.MutationObserver=priorObserver;}
});
