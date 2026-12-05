import assert from 'node:assert/strict';
import {readFile,writeFile,lstat,realpath,unlink,mkdir,cp} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const path='lean/.lake/packages/lean-svm';
const revision='02e09746138ef5d6840ce387085aa7ad2eb96b80';
function run(command,args,cwd='.'){
  const result=spawnSync(command,args,{cwd,encoding:'utf8'});
  assert.equal(result.status,0,`${command}: ${result.stderr}`);return result.stdout;
}
try{await lstat(path);}catch(e){if(e.code!=='ENOENT')throw e;run(process.env.LAKE??'lake',['update'],'lean');}
// A shared cache must not receive another project's compiler modifications.
const parent='lean/.lake/packages';
if((await lstat(parent)).isSymbolicLink()){
  const original=await realpath(parent);await unlink(parent);await mkdir(parent);
  await cp(`${original}/lean-svm`,path,{recursive:true});
}
assert.equal(run('git',['rev-parse','HEAD'],path).trim(),revision,'Unexpected compiler revision');
const patch=await readFile('lean/toolchain/pda-syscall.patch','utf8');
const current=run('git',['diff','--','LeanSVM/Compiler/Lower.lean','LeanSVM/Compiler/CompileProofs.lean'],path);
if(current==='')run('git',['apply','--check','../../../toolchain/pda-syscall.patch'],path);
else assert.equal(current,patch,'Unexpected compiler changes; refusing to overwrite');
if(current==='')run('git',['apply','../../../toolchain/pda-syscall.patch'],path);
const runtime=await readFile('lean/toolchain/PdaRuntime.lean');
await writeFile(`${path}/LeanSVM/PdaRuntime.lean`,runtime);
const hash=v=>createHash('sha256').update(v).digest('hex');
console.log(`PDA syscall extension: base ${revision}, patch ${hash(patch)}, model ${hash(runtime)}`);
