import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const outdir = process.argv[2] ?? 'monitor-dist';
await mkdir(outdir, { recursive: true });
await build({ entryPoints: ['src/monitor.mjs'], outfile: `${outdir}/monitor.mjs`, bundle: true, platform: 'browser', format: 'esm', target: 'es2022', minify: true, legalComments: 'inline' });
const bytes = await readFile(`${outdir}/monitor.mjs`);
await writeFile(`${outdir}/manifest.json`, JSON.stringify({ version: '0.18.0', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, scope: 'Read-only finalized devnet monitoring. No signing functions are exported.' }, null, 2) + '\n');
console.log(`Built ${bytes.length} bytes of portable monitoring code.`);
