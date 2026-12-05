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
 assert.equal(deviceGuidance({...ready,incoming:{format:'postbasis-replacement-request',action:{expires:'999'}}},ack).title,'Operator ready');
});
test('expired enrollment and replacement guidance preserves the nominated devices',()=>{
 assert.match(deviceGuidance({...ready,vault:null,incoming:{format:'postbasis-enrollment-approval',expires:'999'}},ack).detail,/same recovery device/);
 const request={format:'postbasis-replacement-request',action:{expires:'999'}};
 assert.match(deviceGuidance({...ready,request},ack).detail,/Renew replacement request here/);
 assert.match(deviceGuidance({...ready,canOperate:false,incoming:request},ack).detail,/initiated the key change/);
});
test('pending delay and replacement proof do not imply active authority',()=>{
 assert.match(deviceGuidance({...ready,vault:{pending:{remaining:'1'}},incoming:{format:'postbasis-replacement-request',action:{expires:'999'}}},ack).title,/Wait/);
 assert.match(deviceGuidance({...ready,vault:{pending:{remaining:'0'}}},ack).title,/ready to complete/);
 assert.match(deviceGuidance({...ready,canOperate:false,incoming:{format:'postbasis-replacement-request',action:{expires:'1150'}}},ack).detail,/does not give this device authority/);
});

test('exported approvals guide the other device, while initialized vaults ignore old enrollment',()=>{
 const incoming={format:'postbasis-enrollment'},outgoing={format:'postbasis-enrollment-approval',expires:'1150'};
 const session={...ready,role:'recovery',vault:null,incoming,canOperate:false};
 assert.match(deviceGuidance(session,{...ack,outgoing}).title,/Send the approval/);
 assert.match(deviceGuidance({...session,slot:'1151'},{...ack,outgoing}).title,/fresh enrollment/);
 assert.equal(deviceGuidance({...session,vault:{pending:null},canRecover:true},{...ack,outgoing}).title,'Recovery device ready');
 assert.match(deviceGuidance({...ready,verified:false,canOperate:false,incoming:{format:'postbasis-replacement-request'}},ack).title,/prove possession/);
});
