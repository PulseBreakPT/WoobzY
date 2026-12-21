import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageHeading} from '../src/app/ui.js';
import {quoteDetail} from '../src/app/pages/commercial.js';

test('route heading keeps location, title, support text and actions in reading order',()=>{
  const header=pageHeading('Fornecedores','Consulta <dados>.','<button type="button">Novo</button>');
  assert.equal((header.match(/<h1\b/g)||[]).length,1);
  const positions=['Clientes e catálogo','<h1','Consulta &lt;dados&gt;','<button'].map(s=>header.indexOf(s));
  assert.ok(positions.every((p,i)=>p>=0&&(!i||p>positions[i-1])));
  assert.doesNotMatch(pageHeading('<texto>','',{},{noContext:true}),/<h1[^>]*><texto>/);
});
test('quote headings put the recognisable title ahead of the internal reference',()=>{
  const app={can:()=>false,quoteDetail:{number:'OR-01',title:'Material de obra',state:'draft',items:[],total:42}};
  const text=quoteDetail(app);
  assert.match(text,/<h1[^>]*>Material de obra<\/h1>[\s\S]*?<p[^>]*>OR-01<\/p>/);
});
