/** Test build only: real devnet transport, with explicit faults after receipt or on reads. */
import { ROLE_RPC_OPTIONS, roleErrorMessage } from '../../src/role-worker-policy.mjs';
import { createDevnetClient } from '../../src/devnet.mjs';
import { createRoleController } from '../../src/role-controller.mjs';
let active=null,outage=false,lose=false;
const progress=(stage,detail={})=>self.postMessage({id:active,progress:true,stage,...detail});
const transport=createDevnetClient(undefined,{...ROLE_RPC_OPTIONS,onRetry:({attempt,total})=>progress(`Retrying read ${attempt} of ${total}`)});
const client={...transport,
 probe:async(...args)=>{if(outage)throw new Error('Injected browser RPC read outage');return transport.probe(...args);},
 submit:async(instruction,payer,options)=>{
  let prepared;const receipt=await transport.submit(instruction,payer,{...options,onPrepared:p=>{prepared=p;options?.onPrepared?.(p);}});
  if(lose){lose=false;throw Object.assign(new Error('Injected browser confirmed response loss'),{outcome:'unknown',signature:receipt.signature,lastValidBlockHeight:prepared.lastValidBlockHeight});}
  return receipt;
 }};
const controller=createRoleController({client,progress});
self.onmessage=async({data:{id,type,payload={}}})=>{
 if(type==='qa-fault'){
  if(active!==null){self.postMessage({qa:'Wait for the active operation before changing faults.'});return;}
  if(!['none','outage','response-loss'].includes(payload.mode))return;
  outage=payload.mode==='outage';lose=payload.mode==='response-loss';self.postMessage({qa:`Test fault: ${payload.mode}`});return;
 }
 if(active!==null){self.postMessage({id,ok:false,error:'Another request is in progress.',session:controller.publicSession()});return;}
 active=id;
 try{const value=await transport.withDeadline(()=>controller.handle(type,payload),120_000);self.postMessage({id,ok:true,value});}
 catch(error){self.postMessage({id,ok:false,error:roleErrorMessage(error),session:controller.publicSession()});}
 finally{active=null;}
};
