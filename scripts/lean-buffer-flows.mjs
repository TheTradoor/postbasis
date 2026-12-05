// Reuse the public SDK transport fixtures. No keys are generated or persisted.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {falcon512padded as falcon} from '@noble/post-quantum/falcon.js';

export function bufferFlowCases(fixture) {
  const from=x=>Buffer.from(x,'hex');
  const rows=[], pairs=[];
  const add=(id,key,signature,message,accepted=true)=>{
    assert.equal(key.length,897);assert.equal(signature.length,666);
    assert.equal(falcon.verify(signature,message,key),accepted,id);
    rows.push({id,kind:'verify',key,signature,message,accepted,
      line:`verify ${key.toString('hex')} ${signature.toString('hex')} ${message.toString('hex')} 4096`});
    return id;
  };
  const initial=from(fixture.instructions.initialize);
  assert.equal(initial.length,3207);assert.equal(initial[0],0);
  const operator=initial.subarray(73,970),recovery=initial.subarray(970,1867);
  const initialMessage=Buffer.concat([Buffer.from([65,86,69,78,79,82,0,0]),
    initial.subarray(1,33),from(fixture.program),from(fixture.vault),from(fixture.creator),
    initial.subarray(33,73),createHash('sha256').update(operator).update(recovery).digest(),initial.subarray(1867,1875)]);
  assert.equal(initialMessage.length,216);
  pairs.push({name:'initialize',first:add('flow/initialize/operator',operator,initial.subarray(1875,2541),initialMessage),
    second:add('flow/initialize/recovery',recovery,initial.subarray(2541),initialMessage),messageBytes:[216,216]});
  // V1 authorizes recovery initiation with the recovery key; key rotations,
  // including rotation of the recovery key, use the current operator.
  for(const [name,current] of [['rotate',operator],['beginRecovery',recovery],['rotateRecovery',operator]]) {
    const input=from(fixture.instructions[name]);
    assert.equal(input.length,2427);assert.equal(input[0],1);
    const action=input.subarray(1,198),signature=input.subarray(198,864);
    const candidate=input.subarray(864,1761),proof=input.subarray(1761);
    const proofMessage=Buffer.concat([Buffer.from([80]),action]);
    assert.equal(proofMessage.length,198);
    pairs.push({name,first:add(`flow/${name}/authority`,current,signature,action),
      second:add(`flow/${name}/candidate`,candidate,proof,proofMessage),messageBytes:[197,198]});
    add(`flow/${name}/missing-proof-domain`,candidate,proof,action,false);
    const changed=Buffer.from(proofMessage);changed[109]^=1;
    add(`flow/${name}/changed-proof-nonce`,candidate,proof,changed,false);
    add(`flow/${name}/wrong-candidate-key`,current,proof,proofMessage,false);
  }
  return {cases:rows,pairs};
}
