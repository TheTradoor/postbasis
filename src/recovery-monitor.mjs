/** Public observations only. Slot-gated readiness always comes from an RPC snapshot. */
export function createRecoveryMonitor() {
  let previous=null, failed=false;
  const events=[];
  function add(kind,message,snapshot) {
    events.unshift({kind,message,vault:snapshot.vault.address,slot:snapshot.vault.slot,observedAt:snapshot.checkedAt});
    if(events.length>40)events.pop();
  }
  function observe(snapshot) {
    const v=snapshot.vault;
    if(!v){previous=null;failed=false;events.length=0;return;}
    if(previous?.vault.address===v.address && BigInt(v.contextSlot)<BigInt(previous.vault.contextSlot)) return;
    if(previous?.vault.address!==v.address){previous=null;events.length=0;}
    if(failed)add('connection','Connection restored. Account state verified again.',snapshot);
    if(!previous)add('observation',v.pending?'Monitoring an active recovery request.':'Monitoring this vault. No recovery request is pending.',snapshot);
    else {
      const old=previous.vault;
      if(v.pending && (!old.pending || old.pending.fingerprint!==v.pending.fingerprint || old.pending.readyAt!==v.pending.readyAt))add('requested','Recovery request observed. Withdrawals are frozen.',snapshot);
      if(v.pending?.remaining==='0' && old.pending?.remaining!=='0')add('ready','Recovery delay has elapsed at the observed slot. Completion still needs a transaction.',snapshot);
      if(old.pending&&!v.pending)add(v.operator===old.pending.fingerprint?'completed':'cleared',v.operator===old.pending.fingerprint?'Recovery completed. The nominated operator is now active.':'The recovery request is no longer pending.',snapshot);
      else if(old.operator!==v.operator)add('operator','Operator fingerprint changed.',snapshot);
      if(old.recovery!==v.recovery)add('recovery-key','Recovery fingerprint changed.',snapshot);
    }
    failed=false;previous={checkedAt:snapshot.checkedAt,vault:{...v,pending:v.pending?{...v.pending}:null}};
  }
  return {observe,unavailable:()=>{failed=true;},events:()=>events.map(e=>({...e}))};
}
