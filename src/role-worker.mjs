import { isSolanaError } from '@solana/kit';
import { createDevnetClient } from './devnet.mjs';
import { createRoleController } from './role-controller.mjs';
let active=null;
const progress=(stage,detail={})=>self.postMessage({id:active,progress:true,stage,...detail});
const client=createDevnetClient(undefined,{onRetry:({attempt,total})=>progress(`Retrying read ${attempt} of ${total}`)});
const controller=createRoleController({client,progress});
self.onmessage=async({data:{id,type,payload={}}})=>{
 if(active!==null){self.postMessage({id,ok:false,error:'Another request is in progress.',session:controller.publicSession()});return;}
 active=id;
 try{const value=await client.withDeadline(()=>controller.handle(type,payload),120_000);self.postMessage({id,ok:true,value});}
 catch(error){self.postMessage({id,ok:false,error:isSolanaError(error)?`Devnet request failed (code ${error.context.__code}). Refresh and check any pending signature.`:error.message,session:controller.publicSession()});}
 finally{active=null;}
};
