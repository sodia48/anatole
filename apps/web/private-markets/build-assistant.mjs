// Keep the two shared scripts readable in source. No changes to the chat protocol.
import {minify} from 'terser';
import {readFile,writeFile} from 'node:fs/promises';
for(const file of ['assistant-rich-text.mjs','canada-assistant-chat.js']){
 const source=await readFile(new URL(file,import.meta.url),'utf8');
 const target=new URL('../public/'+file,import.meta.url);
 const {code}=await minify(source,{module:true,compress:{passes:3},format:{comments:false}});
 if(process.argv.includes('--check')){
  if((await readFile(target,'utf8')).replaceAll('\r\n','\n')!==code+'\n')throw Error('Run node private-markets/build-assistant.mjs');
 }else await writeFile(target,code+'\n');
}
