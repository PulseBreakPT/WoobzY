import {inspectBackupText} from './backup-inspector.js';

self.onmessage=async ({data:file})=>{
  try {self.postMessage(inspectBackupText(await file.text()));}
  catch {self.postMessage({readable:false,reason:'Não foi possível ler o ficheiro neste dispositivo.'});}
};
