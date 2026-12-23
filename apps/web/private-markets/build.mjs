import {minify} from 'terser';
import {readFile,writeFile,readdir} from 'node:fs/promises';
const root=new URL('./',import.meta.url);
let delta=0;
for(const name of (await readdir(root)).filter(n=>/^(pm-.*|eco-.*|portfolio-.*|fi-curves|fi-registry|fi-ratewatch)\.mjs$/.test(n))){
 const input=await readFile(new URL(name,root),'utf8');
 const {code}=await minify(input,{module:true,compress:{passes:3},format:{comments:false}});
 const dest=new URL('../public/'+name,root);
 // In these HTML templates, indentation before elements and interpolations
 // collapses to a single space. Do not rewrite other literals or CSV newlines.
 const templates=/^(fi-curves|fi-registry|eco-calendar|eco-funds)\.mjs$/.test(name);
 const output=(templates?code.replace(/\\n +(?=<|\$\{)/g,' '):code)+'\n';
 const previous=await readFile(dest,'utf8').catch(()=>'');
 delta+=Buffer.byteLength(output)-Buffer.byteLength(previous);
 if(process.argv.includes('--check')){
   if(previous.replaceAll('\r\n','\n')!==output)throw Error('Run pnpm pm:build in apps/web: '+name);
 }else await writeFile(dest,output);
}
console.log('PM public asset byte delta:',delta);
