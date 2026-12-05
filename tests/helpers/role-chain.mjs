import assert from 'node:assert/strict';
import { falcon512padded as falcon } from '@noble/post-quantum/falcon.js';
import { DEVNET_GENESIS, SYSTEM_PROGRAM, addressBytes } from '../../src/devnet.mjs';
import { keyHash, hex, makeState, execute, completeRecovery, deriveVault, OPS } from '../../src/sdk.mjs';
import { initializationMessage } from '../../src/role-protocol.mjs';
export const program='BzpBxuJVaVurbR5BRV696bzw3vDLj1y3fXQtYqSBenKh';
export const config={status:'passed',program:{program,binarySha256:'expected'},vault:null};
export const leanProgram='87LdMFVPxyKT6xx8PPSxcJufrzBfZPwe3GaNJP6zHxPT';
export const scratch='ArUfSWs4m3ZoQ3mBVQbSZtaRmES8sMUQVPt25zfVzaJC';
export function chain({engine='rust'}={}){
  const program=engine==='lean'?leanProgram:config.program.program;
  const configuration={...config,program:{...config.program,program},...(engine==='lean'?{engine,scratch}:{})};
  let state=null,address=null,creator=null,commitment=null,slot=1000n,submissions=0,outage=false,ambiguous=false,drop=false;
  const receipt={signature:'1'.repeat(64),slot,ok:true};
  const client={
    probe:async()=>{if(outage)throw new TypeError('Failed to fetch');return {genesis:DEVNET_GENESIS,slot,version:{'solana-core':'fixture'}};},
    inspectProgram:async()=>({program,binarySha256:'expected'}),balance:async()=>100_000_000n,slot:async()=>slot,
    getAccount:async(account)=>{if(account===scratch)return {value:{owner:program,executable:false,data:[Buffer.alloc(8704).toString('base64'),'base64']}};if(outage)throw new TypeError("Failed to fetch");return {value:state?{}:null};},
    readVault:async()=>{if(!state)throw new Error('No vault');return {...state,address,creator,commitment,operatorFingerprint:keyHash(state.operator),recoveryFingerprint:keyHash(state.recovery),contextSlot:slot,stateHash:'fixture',rentReserve:10_000_000n,totalLamports:state.balance+10_000_000n};},
    reconcile:async()=>({status:'confirmed',receipt}),
    submit:async(instruction,payer,{onPrepared})=>{
      submissions++;onPrepared({signature:receipt.signature,lastValidBlockHeight:1500n});
      if(drop)throw Object.assign(new Error('Not acknowledged'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:1500n});
      const data=instruction.data;
      if(instruction.programAddress!==SYSTEM_PROGRAM&&engine==='lean'){
        const accounts=instruction.accounts,initializing=data[0]===0,transfer=data[0]===1&&data[125]===1;
        assert.equal(accounts.length,initializing||transfer?4:3,'Lean account count');
        assert.equal(accounts.at(-2).address,scratch,'Lean workspace');assert.equal(accounts.at(-2).role,1);
        assert.equal(accounts.at(-1).address,SYSTEM_PROGRAM);assert.equal(accounts.at(-1).role,0);
        assert.equal(accounts.filter(a=>a.address===scratch).length,1,'Single transport wrapper');
      }

      if(instruction.programAddress===SYSTEM_PROGRAM){state.balance+=10_000_000n;}
      else if(data[0]===0){
        address=instruction.accounts[1].address;creator=payer.address;
        const operator=data.slice(73,970),recovery=data.slice(970,1867),salt=data.slice(33,65);
        const d={program,genesis:DEVNET_GENESIS,creator,salt:hex(salt),delay:'100',operator:hex(operator),recovery:hex(recovery),vault:address};
        const expires=new DataView(data.buffer,data.byteOffset,data.byteLength).getBigUint64(1867,true).toString();
        assert.ok(BigInt(expires)>=slot&&BigInt(expires)<=slot+150n,'Initialization expiry');
        const message=initializationMessage(d,expires);
        assert.ok(falcon.verify(data.slice(1875,2541),message,operator),'Operator enrollment signature');
        assert.ok(falcon.verify(data.slice(2541),message,recovery),'Recovery enrollment signature');
        state=makeState({cluster:hex(addressBytes(DEVNET_GENESIS)),program:hex(addressBytes(program)),vault:hex(addressBytes(address)),operator,recovery,balance:10_000_000n,delay:100n});
        commitment=hex(deriveVault({program:addressBytes(program),creator:addressBytes(creator),cluster:addressBytes(DEVNET_GENESIS),salt,delay:100n,operator,recovery}).commitment);
      }else if(data[0]===2){const result=completeRecovery(state,slot);assert.equal(result.ok,true,result.reason);state=result.state;}
      else{
        const actionBytes=data.slice(1,198),view=new DataView(actionBytes.buffer);
        const action={cluster:hex(actionBytes.slice(8,40)),program:hex(actionBytes.slice(40,72)),vault:hex(actionBytes.slice(72,104)),version:view.getUint32(104,true),nonce:view.getBigUint64(108,true),expires:view.getBigUint64(116,true),kind:Object.keys(OPS).find(k=>OPS[k]===actionBytes[124]),recipient:hex(actionBytes.slice(125,157)),amount:view.getBigUint64(157,true),nextKeyHash:hex(actionBytes.slice(165))};
        const result=execute(state,action,data.slice(198,864),slot,data.length>864?{nextKey:data.slice(864,1761),proof:data.slice(1761)}:{});
        assert.equal(result.ok,true,result.reason);state=result.state;
      }
      if(ambiguous)throw Object.assign(new Error('Acknowledgement lost'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:1500n});
      return receipt;
    },
  };
  return {client,config:configuration,get submissions(){return submissions;},get address(){return address;},get state(){return state;},set outage(v){outage=v;},set ambiguous(v){ambiguous=v;},set drop(v){drop=v;},advance:(n=101n)=>{slot+=n;}};
}
