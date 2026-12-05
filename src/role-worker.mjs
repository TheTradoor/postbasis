import { ROLE_RPC_OPTIONS, roleErrorMessage } from './role-worker-policy.mjs';
import { createDevnetClient } from './devnet.mjs';
import { createRoleController } from './role-controller.mjs';
let active=null;
const progress=(stage,detail={})=>self.postMessage({id:active,progress:true,stage,...detail});
const client=createDevnetClient(undefined,{...ROLE_RPC_OPTIONS,onRetry:({attempt,total})=>progress(`Retrying read ${attempt} of ${total}`)});
const controller=createRoleController({client,progress});
self.onmessage=async({data:{id,type,payload={}}})=>{
 if(active!==null){self.postMessage({id,ok:false,error:'Another request is in progress.',session:controller.publicSession()});return;}
 active=id;
 try{const value=await client.withDeadline(()=>controller.handle(type,payload),120_000);self.postMessage({id,ok:true,value});}
 catch(error){self.postMessage({id,ok:false,error:roleErrorMessage(error),session:controller.publicSession()});}
 finally{active=null;}
};
