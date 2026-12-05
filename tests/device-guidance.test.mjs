import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceGuidance } from '../src/device-guidance.mjs';
const ready={role:'operator',backupCurrent:true,verified:true,descriptor:{vault:'bound'},vault:{pending:null},canOperate:true,slot:'1000'};
const ack={saved:true,reviewed:true};
test('guidance prioritizes saving the unresolved signature before reconciliation',()=>{
 const session={...ready,backupCurrent:false,unknown:{signature:'pending'}};
 assert.match(deviceGuidance(session,ack).title,/updated backup/);
 assert.match(deviceGuidance({...session,backupCurrent:true},ack).title,/original transaction/);
});
test('guidance distinguishes backup acknowledgement, RPC failure and retired authority',()=>{
 assert.match(deviceGuidance(ready).title,/Confirm the backup/);
 assert.match(deviceGuidance({...ready,verified:false},ack).title,/Refresh/);
 assert.match(deviceGuidance({...ready,canOperate:false},ack).title,/no current authority/);
 assert.equal(deviceGuidance(ready,ack).title,'Operator ready');
});
test('expired enrollment and replacement guidance preserves the nominated devices',()=>{
 assert.match(deviceGuidance({...ready,incoming:{format:'postbasis-enrollment-approval',expires:'999'}},ack).detail,/same recovery device/);
 const request={format:'postbasis-replacement-request',action:{expires:'999'}};
 assert.match(deviceGuidance({...ready,request},ack).detail,/Renew replacement request here/);
 assert.match(deviceGuidance({...ready,incoming:request},ack).detail,/initiated the key change/);
});
test('pending delay and replacement proof do not imply active authority',()=>{
 assert.match(deviceGuidance({...ready,vault:{pending:{remaining:'1'}}},ack).title,/Wait/);
 assert.match(deviceGuidance({...ready,vault:{pending:{remaining:'0'}}},ack).title,/ready to complete/);
 assert.match(deviceGuidance({...ready,incoming:{format:'postbasis-replacement-request',action:{expires:'1150'}}},ack).detail,/does not give this device authority/);
});
