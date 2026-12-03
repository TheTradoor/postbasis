import test from 'node:test';
import assert from 'node:assert/strict';
import { createSignalSession } from '../src/signal-model.mjs';

test('observatory executes two complete real-signature lifecycles with unchanged state on rejection',()=>{
  let time=0;const session=createSignalSession(()=>{time+=.25;return time;});
  const expected=[true,false,false,true,false,true,false,true];
  let previous=session.snapshot();
  const initialRecovery=previous.recoveryFingerprint,initialOperator=previous.operatorFingerprint;
  try{
    for(let i=0;i<16;i++){
      const sample=session.step();
      assert.equal(sample.sequence,i+1);assert.equal(sample.accepted,expected[i%8]);assert.equal(sample.matched,true);
      assert.equal(sample.durationMs,.25);
      assert.equal(sample.snapshot.recoveryFingerprint,initialRecovery);
      if(!sample.accepted)assert.deepEqual(sample.snapshot,previous);
      if(i%8===3||i%8===7)assert.notEqual(sample.snapshot.operatorFingerprint,previous.operatorFingerprint);
      if(i%8===5)assert.ok(sample.snapshot.pending);
      if(i%8===6)assert.match(sample.reason,/delay/i);
      if(i%8===7){assert.equal(sample.snapshot.pending,null);assert.equal(BigInt(sample.snapshot.slot),BigInt(previous.slot)+100n);}
      assert.doesNotMatch(JSON.stringify(sample),/secretKey|privateKey/);
      previous=sample.snapshot;
    }
    assert.equal(previous.version,5);
    assert.notEqual(previous.operatorFingerprint,initialOperator);
  }finally{session.dispose();}
  assert.throws(()=>session.step(),/ended/);
});
