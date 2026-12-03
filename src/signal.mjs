const BLUE = '#6fc9f2', RED = '#f26878';
const shortKey = value => value ? `${value.slice(0,6)}…${value.slice(-4)}` : 'GENERATING…';

export function startObservatory(reducedMotion) {
  const section=document.querySelector('#observatory');
  if(!section)return;
  const $=id=>document.getElementById(id);
  let worker,ready=false,busy=false,visible=false,failed=false,timer,request=0,generation=0;
  let snapshot,latest,receivedAt=0,history=[],total=0,accepted=0,rejected=0,startedAt;
  const pending=new Map();
  const status=text=>{$('signal-status').textContent=text;};
  const control=()=>{
    $('signal-restart').disabled=busy;
    $('signal-next').disabled=!ready||busy||failed;
    $('signal-export').disabled=history.length===0;
  };
  function stopWorker(){
    clearTimeout(timer);worker?.terminate();worker=null;
    for(const p of pending.values()){clearTimeout(p.timeout);p.reject(new Error('Session ended.'));}pending.clear();
  }
  function fail(message){
    failed=true;busy=false;ready=false;section.dataset.state='error';
    status('Local checks stopped');$('signal-reason').textContent=message;
    stopWorker();control();
  }
  function call(type){
    return new Promise((resolve,reject)=>{
      const id=++request;
      const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('This check timed out. Start a new local session to retry.'));},30000);
      pending.set(id,{resolve,reject,timeout});worker.postMessage({id,type});
    });
  }
  function updateSnapshot(s){
    snapshot=s;$('signal-config').textContent=`v${s.version}`;
    $('signal-operator').textContent=shortKey(s.operatorFingerprint);
    $('signal-recovery').textContent=shortKey(s.recoveryFingerprint);
    $('signal-operator').title=s.operatorFingerprint;$('signal-recovery').title=s.recoveryFingerprint;
    $('signal-recovery-state').textContent=s.pending?'RECOVERY PENDING':'NO RECOVERY PENDING';
    $('signal-orbit-note').textContent=s.pending?`DELAY: ${BigInt(s.pending.readyAt)-BigInt(s.slot)} SIMULATED SLOTS`:`CONFIG v${s.version} / NONCE ${s.nonce}`;
  }
  function schedule(delay=total<8?400:1800){
    clearTimeout(timer);
    if(ready&&visible&&!document.hidden&&!busy&&!failed)timer=setTimeout(run,delay);
  }
  async function run(){
    if(busy||!ready||failed)return;
    clearTimeout(timer);busy=true;control();
    try{
      const {sample}=await call('step');
      if(!sample)throw new Error('No measurement was returned by the local worker.');
      latest=sample;receivedAt=performance.now();total++;sample.accepted?accepted++:rejected++;
      history.push(sample);if(history.length>64)history.shift();
      updateSnapshot(sample.snapshot);
      section.querySelector('.instrument-flow').dataset.verdict=sample.matched?(sample.accepted?'accepted':'rejected'):'unexpected';
      $('signal-verdict').textContent=sample.matched?(sample.accepted?'ACCEPTED':'REJECTED'):'UNEXPECTED';
      $('signal-gate').textContent=`${sample.gate} / CHECK ${sample.sequence}`;
      $('signal-action').textContent=sample.label;
      $('signal-duration').textContent=sample.durationMs<.01?'<0.01':sample.durationMs.toFixed(2);
      $('signal-scale').textContent=`SCALE ${Math.max(.01,...history.slice(-24).map(s=>s.durationMs)).toFixed(2)} ms`;
      $('signal-accepted').textContent=accepted;$('signal-rejected').textContent=rejected;
      $('signal-reason').textContent=`${sample.label}. ${sample.reason}`;
      $('signal-time').dateTime=sample.measuredAt;
      $('signal-time').textContent=new Date(sample.measuredAt).toISOString().slice(11,19)+' UTC';
      if(!sample.matched)throw new Error('A scenario returned an unexpected result. Automatic checks have stopped; export this session to inspect it.');
      busy=false;control();draw(performance.now());schedule();
    }catch(error){fail(error.message);}
  }
  async function start(){
    const current=++generation;stopWorker();ready=false;failed=false;busy=true;
    snapshot=null;latest=null;history=[];total=accepted=rejected=0;startedAt=new Date().toISOString();
    $('signal-accepted').textContent='0';$('signal-rejected').textContent='0';$('signal-duration').textContent='—';
    $('signal-config').textContent='v—';$('signal-operator').textContent='GENERATING…';$('signal-recovery').textContent='GENERATING…';
    $('signal-operator').removeAttribute('title');$('signal-recovery').removeAttribute('title');
    $('signal-orbit-note').textContent='TEMPORARY SESSION KEYS';$('signal-recovery-state').textContent='GENERATING KEYS';
    $('signal-verdict').textContent='STANDBY';$('signal-gate').textContent='AWAITING FIRST CHECK';
    $('signal-scale').textContent='NO MEASUREMENTS YET';$('signal-time').textContent='—';$('signal-time').removeAttribute('datetime');
    $('signal-action').textContent='Generating temporary operator and recovery keys.';
    $('signal-reason').textContent='Preparing eight repeatable local authorization scenarios.';
    section.querySelector('.instrument-flow').removeAttribute('data-verdict');section.dataset.state='starting';
    status('Generating temporary session keys…');control();
    try{
      worker=new Worker('/signal-worker.js',{type:'module'});
      worker.onmessage=({data})=>{
        const p=pending.get(data.id);if(!p)return;clearTimeout(p.timeout);pending.delete(data.id);
        data.error?p.reject(new Error(data.error)):p.resolve(data);
      };
      worker.onerror=()=>{if(current===generation)fail('The local signing worker could not run. Start a new session to retry.');};
      const data=await call('init');if(current!==generation)return;
      if(!data.ready)throw new Error('The local session did not initialize.');
      updateSnapshot(data.snapshot);ready=true;busy=false;section.dataset.state='running';
      status('Local checks running');control();draw(performance.now());schedule(150);
    }catch(error){if(current===generation)fail(error.message);}
  }
  $('signal-next').addEventListener('click',run);
  $('signal-restart').addEventListener('click',start);
  $('signal-export').addEventListener('click',()=>{
    if(!history.length)return;
    const report={product:'Postbasis',release:'0.1.1',scope:'Live browser reference-model session. Simulated state and slots; real Falcon-512 signatures. Not network telemetry.',timing:'Measured local execute/completeRecovery call only. Signing and key generation excluded. Rejections may return before signature verification. Not a comparative benchmark.',startedAt,exportedAt:new Date().toISOString(),networkTransactions:0,totalChecks:total,accepted,rejected,retainedChecks:history.length,samples:history};
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='postbasis-observatory-session.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  const canvases=['signal-flow','signal-timing','signal-orbits'].map(id=>{
    const canvas=$(id),ctx=canvas.getContext('2d');const item={canvas,ctx,w:0,h:0};
    const resize=()=>{const r=canvas.getBoundingClientRect();item.w=r.width;item.h=r.height;const d=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(r.width*d);canvas.height=Math.round(r.height*d);ctx.setTransform(d,0,0,d,0,0);if(reducedMotion)requestAnimationFrame(()=>draw(performance.now()));};
    new ResizeObserver(resize).observe(canvas);resize();return item;
  });
  const dot=(ctx,x,y,size,color,alpha=1)=>{ctx.globalAlpha=alpha;ctx.fillStyle=color;ctx.fillRect(Math.round(x),Math.round(y),size,size);ctx.globalAlpha=1;};
  function base({ctx,w,h}){
    ctx.clearRect(0,0,w,h);
    for(let y=22;y<h-20;y+=20)for(let x=8;x<w;x+=20)dot(ctx,x,y,1,'#434e60',.18);
  }
  function signals(item,t,now){
    const {ctx,w,h}=item;
    const nodes=[[.17,.22,'INTENT'],[.73,.32,'SIGNATURE'],[.3,.66,'POLICY'],[.78,.8,'STATE']];
    const gate=latest?nodes.findIndex(n=>n[2]===latest.gate):0;
    const stop=latest?.accepted?3:gate,phase=latest?Math.min(1,(now-receivedAt)/1750):0;
    const color=latest?.accepted?BLUE:RED;
    for(let i=0;i<nodes.length-1;i++){
      const a=nodes[i],b=nodes[i+1];
      for(let j=0;j<35;j++){
        const q=j/34,x=(a[0]+(b[0]-a[0])*q)*w,y=(a[1]+(b[1]-a[1])*q)*h;
        dot(ctx,x,y,1,'#748197',.22);
        if(latest&&i<stop){const trail=phase*3-i;const bright=Math.max(0,1-Math.abs(q-trail)*8);if(bright>0)dot(ctx,x,y,2,color,bright);}
      }
    }
    nodes.forEach(([x,y,label],i)=>{
      const px=x*w,py=y*h,hot=latest&&i===stop;
      for(let j=0;j<27;j++){
        const a=j*2.399+t*.09,r=9+((j*13)%24),f=hot?.6:.22;
        dot(ctx,px+Math.cos(a)*r,py+Math.sin(a)*r*.64,j%5===0?2:1,hot?color:'#9babc0',f);
      }
      const pulse=hot?(Math.sin(t*3)+1)/2:0;
      if(hot){ctx.strokeStyle=latest.accepted?'#6fc9f240':'#f2687840';ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(px,py,18+pulse*10,8+pulse*5,0,0,Math.PI*2);ctx.stroke();}
      dot(ctx,px-2,py-2,4,hot?color:'#bbc6d6',hot?1:.45);
      ctx.font='8px "Courier New", monospace';ctx.fillStyle=hot?'#b6c2d3':'#5d6878';ctx.textAlign='center';ctx.fillText(label,px,py+38);
    });
    ctx.textAlign='left';
  }
  const barHeights=Array(24).fill(0);
  function timings({ctx,w,h}){
    const samples=history.slice(-24),peak=Math.max(.01,...samples.map(s=>s.durationMs));
    const cell=Math.max(3,Math.floor((w-12)/96)),step=cell+1,barWidth=(w-12)/24;
    const bottom=h-28,rows=Math.floor((h-72)/step);
    const tops=[];
    for(let col=0;col<24;col++){
      const x=6+col*barWidth,sample=samples[col];
      dot(ctx,x,bottom,cell,'#485465',.5);
      if(!sample){barHeights[col]=0;continue;}
      const normalized=Math.max(1/rows,sample.durationMs/peak),target=normalized*rows;
      barHeights[col]=reducedMotion?target:barHeights[col]+(target-barHeights[col])*.16;
      const height=Math.max(1,Math.ceil(barHeights[col]));
      tops.push([x+barWidth*.4,bottom-height*step-12]);
      for(let row=0;row<height;row++){
        const cap=row/height>.62,color=cap?(sample.accepted?BLUE:RED):'#9aa5b3';
        for(let k=0;k<Math.max(1,Math.floor((barWidth-1)/step));k++)dot(ctx,x+k*step,bottom-(row+1)*step,cell,color,cap?.9:.43);
      }
    }
    for(let i=1;i<tops.length;i++){
      const a=tops[i-1],b=tops[i],distance=Math.hypot(b[0]-a[0],b[1]-a[1]);
      for(let j=0;j<distance;j+=6){const q=j/distance;dot(ctx,a[0]+(b[0]-a[0])*q,a[1]+(b[1]-a[1])*q,1,'#d3deeb',.5);}
    }
    ctx.strokeStyle='#77808e30';ctx.setLineDash([2,5]);ctx.beginPath();ctx.moveTo(0,h-rows*step-28);ctx.lineTo(w,h-rows*step-28);ctx.stroke();ctx.setLineDash([]);
    if(!samples.length){ctx.font='10px "Courier New", monospace';ctx.fillStyle='#5e6877';ctx.textAlign='center';ctx.fillText('AWAITING FIRST MEASUREMENT',w/2,h/2);ctx.textAlign='left';}
  }
  function orbits({ctx,w,h},t){
    const radius=Math.min(w,h)*.36,cx=w*.5,cy=h*.49;
    const points=[];
    for(let ring=0;ring<2;ring++)for(let i=0;i<105;i++){
      const a=i/105*Math.PI*2+t*(ring?-.24:.18),tilt=(ring?.85:-.7)+Math.sin(t*.15)*.23;
      const x=Math.cos(a)*radius,y=Math.sin(a)*radius*Math.cos(tilt),z=Math.sin(a)*Math.sin(tilt);
      const spin=t*.19,px=x*Math.cos(spin)-y*Math.sin(spin),py=x*Math.sin(spin)+y*Math.cos(spin);
      points.push({x:cx+px,y:cy+py*.73,z,ring,i});
    }
    points.sort((a,b)=>a.z-b.z);
    for(const p of points){const bright=(p.i%21)<2;dot(ctx,p.x,p.y,bright?2.5:1.4,p.ring?RED:BLUE,(ready?1:.25)*(bright?.95:.18+(p.z+1)*.2));}
    ctx.strokeStyle='#8b95a32a';ctx.beginPath();ctx.moveTo(cx-7,cy);ctx.lineTo(cx+7,cy);ctx.moveTo(cx,cy-7);ctx.lineTo(cx,cy+7);ctx.stroke();
    if(snapshot?.pending){const a=t*.7;dot(ctx,cx+Math.cos(a)*radius*.45,cy+Math.sin(a)*radius*.3,4,'#e7edf5',.95);}
    ctx.fillStyle='#5e6878';ctx.font='9px "Courier New", monospace';ctx.textAlign='center';ctx.fillText(snapshot?`v${snapshot.version} / ${snapshot.pending?'PENDING':'ACTIVE'}`:'GENERATING KEYS',cx,h-22);ctx.textAlign='left';
  }
  const startTime=performance.now();let lastDraw=0;
  function draw(now){
    if(!visible||document.hidden)return;
    const t=reducedMotion?0:(now-startTime)/1000;
    canvases.forEach(base);signals(canvases[0],t,now);timings(canvases[1]);orbits(canvases[2],t);
  }
  function frame(now){if(now-lastDraw>40){draw(now);lastDraw=now;}if(!reducedMotion)requestAnimationFrame(frame);}
  if(!reducedMotion)requestAnimationFrame(frame);
  function setVisible(value){
    visible=value;
    if(value){if(!worker&&!failed)start();else schedule(150);draw(performance.now());}
    else clearTimeout(timer);
  }
  if('IntersectionObserver'in window)new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting),{rootMargin:'100px'}).observe(section);
  else setVisible(true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else{schedule(200);draw(performance.now());}});
  window.addEventListener('pagehide',()=>{generation++;stopWorker();ready=false;busy=false;});
  window.addEventListener('pageshow',e=>{if(e.persisted&&visible)start();});
}
