import { isSolanaError } from '@solana/kit';
import { createDevnetClient } from './devnet.mjs';
import { createVaultController } from './vault-controller.mjs';
let activeId=null;
const progress=(stage,detail={})=>self.postMessage({id:activeId,progress:true,stage,...detail});
const client=createDevnetClient(undefined,{onRetry:({attempt,total})=>progress(`Connection interrupted. Retrying read ${attempt} of ${total}`)});
const controller=createVaultController({client,progress});
self.onmessage=async({data})=>{
  const {id,type,payload={}}=data;
  if(activeId!==null){self.postMessage({id,ok:false,error:'Another request is in progress.',session:controller.publicSession()});return;}
  activeId=id;
  try{
    const value=await client.withDeadline(()=>controller.handle(type,payload),['boot','refresh','session'].includes(type)?45_000:120_000);
    self.postMessage({id,ok:true,value});
  }catch(error){
    self.postMessage({id,ok:false,error:isSolanaError(error)?`The devnet request could not be completed. Keep this session open and refresh. Error code: ${error.context.__code}`:error.message,session:controller.publicSession(),signature:error.signature??null});
  }finally{activeId=null;}
};
