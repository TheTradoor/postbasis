import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalWindow, approvalGuidance } from '../src/approval-window.mjs';
test('approval windows retain exact slot boundaries and never use wall time',()=>{
 const packet={format:'postbasis-enrollment-approval',expires:'9007199254741150'};
 for(const [slot,status,remaining]of [['9007199254741000','valid','150'],['9007199254741150','valid','0'],['9007199254741151','expired','-1'],['9007199254740999','outside-window','151']])assert.deepEqual(approvalWindow(packet,slot),{status,expires:packet.expires,remaining});
 assert.equal(approvalWindow(packet,null).status,'unverified');assert.equal(approvalWindow({format:'postbasis-identity'},'1'),null);
});
test('guidance distinguishes the initiating and replacement devices without promising submission',()=>{
 for(const format of ['postbasis-enrollment-approval','postbasis-replacement-request','postbasis-replacement-approval']){
  const packet={format,action:{expires:'150'}},window=approvalWindow(packet,'151');
  assert.match(approvalGuidance(packet,window),/cannot authorize/);
 }
 assert.match(approvalGuidance({format:'postbasis-replacement-request'},{status:'valid',remaining:'10'}),/bound backup first/);
 assert.match(approvalGuidance({format:'postbasis-replacement-approval'},{status:'expired'}),/old proof is not reused/);
});

test('a newer approval is not described as expired from a stale observation',()=>{
 const packet={format:'postbasis-enrollment-approval',expires:'2000'};
 const message=approvalGuidance(packet,approvalWindow(packet,'1000'));
 assert.match(message,/old observation/);assert.doesNotMatch(message,/cannot authorize/);
});
