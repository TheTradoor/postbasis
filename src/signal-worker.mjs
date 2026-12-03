import { createSignalSession } from './signal-model.mjs';
let session;
self.onmessage=({data})=>{
  try{
    if(data.type==='init'){
      session?.dispose();session=createSignalSession();
      self.postMessage({id:data.id,ready:true,snapshot:session.snapshot()});
    }else if(data.type==='step'){
      if(!session)throw new Error('Initialize a local session first.');
      const sample=session.step();
      self.postMessage({id:data.id,sample});
      if(!sample.matched){session.dispose();session=null;}
    }else throw new Error('Unknown observatory operation.');
  }catch(error){self.postMessage({id:data.id,error:error.message});}
};
