/** Local-only visible controls. This module is removed from the release bundle. */
export function install(worker){
 const panel=document.createElement('aside');panel.id='browser-check-controls';
 panel.innerHTML='<h2>Browser validation only</h2><p>Disposable devnet test session. Faults below are deliberately injected into this tab only.</p><label for="browser-fault">Injected client fault</label><select id="browser-fault"><option value="none">Normal RPC</option><option value="outage">RPC read outage</option><option value="response-loss">Lose next confirmed response</option></select><button id="apply-browser-fault" type="button">Apply test fault</button><p id="browser-fault-status" role="status">Normal RPC</p>';
 document.querySelector('main').prepend(panel);
 panel.querySelector('button').onclick=()=>worker.postMessage({type:'qa-fault',payload:{mode:panel.querySelector('select').value}});
 worker.addEventListener('message',({data})=>{if(data.qa)panel.querySelector('#browser-fault-status').textContent=data.qa;});
}
