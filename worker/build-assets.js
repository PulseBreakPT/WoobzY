import {mkdirSync,rmSync,readdirSync,copyFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const dest=join(root,'.worker-assets');
rmSync(dest,{recursive:true,force:true});
const allow=['index.html','styles.css','ui.css','app.webmanifest','pedidos/painel.css','pedidos/painel.js'];
for(const folder of ['src','assets'])for(const item of readdirSync(join(root,folder),{withFileTypes:true})){
  if(item.isFile()&&/^[a-z0-9_.-]+\.(js|svg|webp|png|woff)$/i.test(item.name))allow.push(folder+'/'+item.name);
}
for(const file of allow){
  const to=join(dest,file);mkdirSync(dirname(to),{recursive:true});copyFileSync(join(root,file==='index.html'?'faro.html':file),to);
}
