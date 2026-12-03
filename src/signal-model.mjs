import {
  keygen, makeState, actionFor, signAction, signPossession, execute,
  completeRecovery, keyHash, identifier, publicState,
} from './protocol.mjs';

// A real local reference-model session, never network telemetry.
// Only public state and measured execution results cross the worker boundary.
export function createSignalSession(clock = () => performance.now()) {
  let operator = keygen(), recovery = keygen(), retired = null, candidate = null;
  let state = makeState({operator:operator.publicKey,recovery:recovery.publicKey});
  let slot = 1000n, sequence = 0, lastApproval, disposed = false;
  const wipe = key => key?.secretKey.fill(0);
  const snapshot = () => publicState(state,slot);
  const measure = fn => { const start=clock(),result=fn();return {result,durationMs:Math.max(0,clock()-start)}; };
  function step() {
    if(disposed)throw new Error('This local session has ended.');
    let measured, label, expected, gate, kind;
    const phase=sequence%8;
    if(phase===0||phase===1||phase===4){
      kind=phase===0?'transfer':phase===1?'changed-recipient':'retired-key';
      label=phase===0?'Exact transfer':phase===1?'Changed recipient':'Retired operator key';
      expected=phase===0;gate=expected?'STATE':'SIGNATURE';
      const a=actionFor(state,'transfer',slot,{recipient:identifier('postbasis-observatory-recipient'),amount:1n});
      const signature=signAction(a,phase===4?retired.secretKey:operator.secretKey);
      const input=phase===1?{...a,recipient:identifier('postbasis-observatory-changed-recipient')}:a;
      measured=measure(()=>execute(state,input,signature,slot));
      if(phase===0&&measured.result.ok)lastApproval={a,signature};
      if(phase===4){wipe(retired);retired=null;}
    }else if(phase===2){
      kind='replay';label='Consumed nonce';expected=false;gate='POLICY';
      measured=measure(()=>execute(state,lastApproval.a,lastApproval.signature,slot));
    }else if(phase===3||phase===5){
      const next=keygen();
      kind=phase===3?'rotation':'recovery-request';label=phase===3?'Operator rotation':'Recovery request';expected=true;gate='STATE';
      const a=actionFor(state,phase===3?'rotate':'beginRecovery',slot,{nextKeyHash:keyHash(next.publicKey)});
      const signature=signAction(a,phase===3?operator.secretKey:recovery.secretKey),proof=signPossession(a,next.secretKey);
      measured=measure(()=>execute(state,a,signature,slot,{nextKey:next.publicKey,proof}));
      if(measured.result.ok){
        if(phase===3){retired=operator;operator=next;}
        else candidate=next;
      }else wipe(next);
    }else{
      kind=phase===6?'early-recovery':'recovery-complete';label=phase===6?'Recovery before delay':'Recovery after local delay';expected=phase===7;gate=expected?'STATE':'POLICY';
      if(phase===7)slot+=state.delay;
      measured=measure(()=>completeRecovery(state,slot));
      if(measured.result.ok){wipe(operator);operator=candidate;candidate=null;}
    }
    const {result,durationMs}=measured;
    if(result.ok)state=result.state;
    sequence++;
    return {
      sequence,kind,label,expected,accepted:result.ok,matched:result.ok===expected,
      reason:result.reason,gate,durationMs,snapshot:snapshot(),
      measuredAt:new Date().toISOString(),
    };
  }
  function dispose(){wipe(operator);wipe(recovery);wipe(retired);wipe(candidate);disposed=true;}
  return {step,snapshot,dispose};
}
