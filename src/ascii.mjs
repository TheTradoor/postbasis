// Original procedural character sculptures. These visuals do not represent
// biometric scanning, live network activity, or security verification.
export function startAsciiScenes(reducedMotion) {
  const alphabet = '01:;+=XHMW@#';
  const scenes = [];
  const TAU = Math.PI * 2;
  const normalized = (x,y,z) => { const d=Math.hypot(x,y,z)||1; return [x/d,y/d,z/d]; };
  const headSurface = (a,b) => {
    const y = Math.cos(a)*1.38;
    const width = .80 + .1*Math.max(y,0) - .12*Math.max(-y-.3,0);
    const x = Math.sin(a)*Math.cos(b)*width;
    let z = Math.sin(a)*Math.sin(b)*.79;
    if (z > 0) {
      const g=(cx,cy,sx,sy)=>Math.exp(-(((x-cx)/sx)**2)-((y-cy)/sy)**2);
      const front=Math.max(0,Math.sin(b))**4;
      z += front*(.34*g(0,.02,.14,.37)+.20*g(0,-.12,.20,.13)
        -.14*g(-.31,.27,.18,.12)-.14*g(.31,.27,.18,.12)
        +.09*g(-.30,.44,.24,.10)+.09*g(.30,.44,.24,.10)
        +.10*g(-.4,-.12,.23,.23)+.10*g(.4,-.12,.23,.23)
        +.09*g(0,-.48,.29,.075)-.065*g(0,-.56,.25,.045)
        +.12*g(0,-.85,.32,.18));
    }
    return [x,y,z];
  };
  function identity() {
    const points=[];
    for(let i=1;i<115;i++) for(let j=0;j<178;j++) {
      const a=i/115*Math.PI,b=j/178*TAU,p=headSurface(a,b);
      const pa=headSurface(a+.005,b),pb=headSurface(a,b+.005);
      const u=pa.map((v,k)=>v-p[k]),v=pb.map((v,k)=>v-p[k]);
      let n=normalized(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
      if(n[0]*p[0]+n[1]*p[1]+n[2]*p[2]<0)n=n.map(x=>-x);
      points.push([...p,...n,Math.sin(i*19+j*31)]);
    }
    for(let i=0;i<30;i++) for(let j=0;j<100;j++) {
      const y=-1.15-i/30*.8,b=j/100*TAU,r=.34+.11*i/30;
      points.push([r*Math.cos(b),y,.02+r*Math.sin(b),Math.cos(b),.08,Math.sin(b),Math.sin(i*13+j)]);
    }
    for(let i=0;i<40;i++) for(let j=0;j<150;j++) {
      const a=i/40*Math.PI*.48,b=j/150*TAU;
      const x=1.55*Math.sin(a)*Math.cos(b),y=-2.15+Math.cos(a)*.55,z=.65*Math.sin(a)*Math.sin(b);
      const n=normalized(x,.4,z*2);points.push([x,y,z,...n,Math.sin(i+j*3)]);
    }
    return points;
  }
  function globe() {
    const points=[];
    for(let i=1;i<85;i++) for(let j=0;j<160;j++) {
      const a=i/85*Math.PI,b=j/160*TAU;
      const p=[Math.sin(a)*Math.cos(b),Math.cos(a),Math.sin(a)*Math.sin(b)];
      const line=(i%9<2||j%16<2),wave=Math.sin(b*5+a*4)+Math.cos(a*8-b*3);
      if(line||wave>.0)points.push([...p,...p,line?1:-.4]);
    }
    for(let ring=0;ring<3;ring++) for(let j=0;j<600;j++) {
      const b=j/600*TAU,c=.5+ring*.7,r=1.22+ring*.05;
      points.push([r*Math.cos(b),r*Math.sin(b)*Math.sin(c),r*Math.sin(b)*Math.cos(c),0,0,1,.8]);
    }
    return points;
  }
  function vault() {
    const points=[];
    // A faceted vault monolith and a suspended key ring.
    for(let face=0;face<6;face++) for(let i=0;i<70;i++) for(let j=0;j<62;j++) {
      const u=(i/69-.5)*1.55,v=(j/61-.5)*1.55;
      let p,n;
      if(face===0){p=[u,v,.77];n=[0,0,1];}
      if(face===1){p=[u,v,-.77];n=[0,0,-1];}
      if(face===2){p=[.77,u,v];n=[1,0,0];}
      if(face===3){p=[-.77,u,v];n=[-1,0,0];}
      if(face===4){p=[u,.77,v];n=[0,1,0];}
      if(face===5){p=[u,-.77,v];n=[0,-1,0];}
      const edge=i<2||i>67||j<2||j>59;
      const hole=face===0&&((u*u+(v-.12)**2<.16**2)||(Math.abs(u)<.065&&v<.12&&v>-.35));
      if(!hole&&(edge||(i+j)%3!==0)) points.push([...p,...n,edge?1:-.4]);
    }
    for(let i=0;i<360;i++) for(let j=0;j<12;j++) {
      const a=i/360*TAU,b=j/12*TAU,r=1.25+.025*Math.cos(b);
      const p=[r*Math.cos(a),r*Math.sin(a)*.70,.3+r*Math.sin(a)*.72];
      points.push([...p,0,0,1,.7]);
    }
    return points;
  }
  for(const canvas of document.querySelectorAll('[data-ascii]')) {
    const kind=canvas.dataset.ascii,ctx=canvas.getContext('2d',{alpha:true});
    if(!ctx) continue;
    const scene={canvas,ctx,kind,points:kind==='identity'?identity():kind==='globe'?globe():vault(),w:0,h:0,visible:true};
    const resize=()=>{
      const {width,height}=canvas.getBoundingClientRect();scene.w=width;scene.h=height;
      scene.cell=width<500?6:7.5;scene.row=scene.cell*1.35;
      scene.cols=Math.ceil(width/scene.cell);scene.rows=Math.ceil(height/scene.row);
      scene.depth=new Float32Array(scene.cols*scene.rows);scene.light=new Float32Array(scene.depth.length);
      const dpr=Math.min(devicePixelRatio||1,1.5);canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
      if(reducedMotion)requestAnimationFrame(()=>draw(scene,0));
    };
    new ResizeObserver(resize).observe(canvas);resize();
    new IntersectionObserver(es=>{scene.visible=es[0].isIntersecting;},{rootMargin:'150px'}).observe(canvas);
    scenes.push(scene);
  }
  let pointer=0,targetPointer=0,last=0;
  window.addEventListener('pointermove',e=>{targetPointer=(e.clientX/innerWidth-.5)*.3;},{passive:true});
  function draw(scene,t){
    const {ctx,w,h,kind,depth,light,cell,row,cols,rows}=scene;if(!w||!h)return;
    depth.fill(-100);light.fill(0);ctx.clearRect(0,0,w,h);
    const yaw=kind==='identity' ? -.27+Math.sin(t*.24)*.37+pointer : kind==='globe'?t*.15:t*.17+.45;
    const pitch=kind==='identity'?.025:kind==='globe'?.25:.18+Math.sin(t*.2)*.12;
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cx=Math.cos(pitch),sx=Math.sin(pitch);
    const scale=kind==='identity'?Math.min(w/2.75,h/3.95):Math.min(w,h)*.31;
    const centerY=kind==='identity'?.40:.5;
    const stride=w<480?2:1;
    for(let i=0;i<scene.points.length;i+=stride){
      const p=scene.points[i];
      const x=p[0]*cy+p[2]*sy,z0=p[2]*cy-p[0]*sy,y=p[1]*cx-z0*sx,z=p[1]*sx+z0*cx;
      const nx=p[3]*cy+p[5]*sy,nz0=p[5]*cy-p[3]*sy,ny=p[4]*cx-nz0*sx,nz=p[4]*sx+nz0*cx;
      if(nz<-.18&&kind!=='globe')continue;
      const perspective=5/(5-z),px=Math.floor((w*.51+x*scale*perspective)/cell),py=Math.floor((h*centerY-y*scale*perspective)/row);
      if(px<0||px>=cols||py<0||py>=rows)continue;
      const k=py*cols+px;if(z<depth[k])continue;
      depth[k]=z;
      const diffuse=Math.max(0,nx*-.35+ny*.38+nz*.72);
      let lum=.11+diffuse*.65+(p[6]>.75?.12:0);
      if(kind==='globe')lum=.10+Math.max(0,z)*.35+(p[6]>.5?.30:0);
      const scan=.5+.5*Math.sin(t*.6);
      if(Math.abs(py/rows-scan)<.012)lum+=.14;
      light[k]=Math.min(.95,lum);
    }
    ctx.font=`${cell*.94}px "Courier New", monospace`;ctx.textBaseline='top';
    for(let level=0;level<8;level++){
      const alpha=.10+level*.108;ctx.fillStyle=`rgba(225,225,215,${alpha})`;
      for(let k=0;k<depth.length;k++){
        if(depth[k]<-99||Math.min(7,Math.floor(light[k]*8))!==level)continue;
        const x=k%cols,y=(k-x)/cols;
        const index=(x*7+y*11+Math.floor(t*1.8)+(level*2))%alphabet.length;
        ctx.fillText(alphabet[index],x*cell,y*row);
      }
    }
  }
  const bg=document.querySelector('#code-field');let bgctx,bgw=0,bgh=0,bgLast=-1;
  if(bg){bgctx=bg.getContext('2d');const resize=()=>{bgw=innerWidth;bgh=innerHeight;bg.width=bgw;bg.height=bgh;bgLast=-1;};window.addEventListener('resize',resize,{passive:true});resize();}
  function background(t){
    if(!bgctx||Math.floor(t/1.5)===bgLast)return;bgLast=Math.floor(t/1.5);
    bgctx.clearRect(0,0,bgw,bgh);bgctx.font='7px "Courier New",monospace';bgctx.textBaseline='top';
    for(let y=0;y<bgh;y+=12)for(let x=0;x<bgw;x+=10){
      const noise=Math.sin(x*.13+y*.17+bgLast*.04),brightness=.028+(noise+1)*.014;
      bgctx.fillStyle=`rgba(200,200,190,${brightness})`;
      bgctx.fillText(alphabet[Math.abs(Math.floor(x*3+y*7+bgLast))%alphabet.length],x,y);
    }
  }
  const started=performance.now();
  function frame(now){
    if(!document.hidden&&now-last>45){
      last=now;pointer+=(targetPointer-pointer)*.035;
      const t=reducedMotion?0:(now-started)/1000;background(t);
      for(const scene of scenes)if(scene.visible)draw(scene,t);
    }
    if(!reducedMotion)requestAnimationFrame(frame);
  }
  frame(started+60);
  if(reducedMotion)window.addEventListener('resize',()=>{background(0);for(const s of scenes)draw(s,0);},{passive:true});
}
