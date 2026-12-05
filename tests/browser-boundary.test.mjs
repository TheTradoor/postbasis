import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
test('release UI removes local browser fault controls and uses only the production worker',async()=>{
 const result=await build({entryPoints:['src/devices.mjs'],define:{__BROWSER_QA__:'false'},bundle:true,format:'esm',target:'es2022',minify:true,write:false});
 const text=result.outputFiles[0].text;
 assert.match(text,/\/role-worker\.js/);
 for(const forbidden of ['qa-fault','browser-check/','Injected client fault','Apply test fault','Lose next confirmed response'])assert.equal(text.includes(forbidden),false,forbidden);
});
