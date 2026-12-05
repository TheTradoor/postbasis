/** Prepare an explicitly marked local-only UI build. Never copied by the release importer. */
import {build} from 'esbuild';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const destination=resolve(process.argv[2]??'dist/browser-check');
await mkdir(destination,{recursive:true});
const html=(await readFile(process.argv[3]??'public/devices/index.html','utf8')).replace('src="/devices.js"','src="/browser-check/devices.js"').replace('<title>','<title>LOCAL BROWSER VALIDATION | ');
await writeFile(resolve(destination,'index.html'),html);
await build({entryPoints:{devices:'src/devices.mjs','role-worker':'tests/browser/role-worker.mjs'},define:{__BROWSER_QA__:'true'},bundle:true,format:'esm',target:'es2022',outdir:destination,minify:true});
console.log('Prepared local-only browser validation build. It injects no faults until selected in the UI.');
