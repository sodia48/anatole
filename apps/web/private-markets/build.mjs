import {minify} from 'terser';
import {readFile,writeFile,readdir} from 'node:fs/promises';
const root=new URL('./',import.meta.url);
let delta=0;
for(const name of (await readdir(root)).filter(n=>/^(pm-.*|eco-finance|eco-utils)\.mjs$/.test(n))){
 const input=await readFile(new URL(name,root),'utf8');
 const {code}=await minify(input,{module:true,compress:{passes:2,conditionals:false,sequences:false},format:{comments:false}});
 const dest=new URL('../public/'+name,root);
 const output=code+'\n';
 const previous=await readFile(dest,'utf8').catch(()=>'');
 delta+=Buffer.byteLength(output)-Buffer.byteLength(previous);
 if(process.argv.includes('--check')){
   if(previous.replaceAll('\r\n','\n')!==output)throw Error('Run pnpm pm:build in apps/web: '+name);
 }else await writeFile(dest,output);
}
console.log('PM public asset byte delta:',delta);
