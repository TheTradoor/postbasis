import { startSculptures } from './sculpture.mjs';
import { startAuthorityFields } from './authority-field.mjs';
import { startAsciiScenes } from './ascii.mjs';
import { startObservatory } from './signal.mjs';
const menu=document.querySelector('.menu-button');
const navigation=document.querySelector('#mobile-nav');
function setMenu(open){
  if(!menu||!navigation)return;
  menu.setAttribute('aria-expanded',String(open));
  menu.setAttribute('aria-label',open?'Close navigation':'Open navigation');
  navigation.hidden=!open;
  if(document.body.classList.contains('experience'))document.body.classList.toggle('nav-open',open);
}
menu?.addEventListener('click',()=>setMenu(menu.getAttribute('aria-expanded')!=='true'));
document.querySelectorAll('#mobile-nav a').forEach(a=>a.addEventListener('click',()=>setMenu(false)));
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&menu?.getAttribute('aria-expanded')==='true'){setMenu(false);menu.focus();}
  if(e.key==='Tab'&&document.body.classList.contains('nav-open')){
    const focusables=[menu,...navigation.querySelectorAll('a')];
    if(e.shiftKey&&document.activeElement===focusables[0]){e.preventDefault();focusables.at(-1).focus();}
    else if(!e.shiftKey&&document.activeElement===focusables.at(-1)){e.preventDefault();focusables[0].focus();}
  }
});
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
if('IntersectionObserver' in window&&!reduced){
  document.documentElement.classList.add('js-motion');
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting){e.target.classList.add('visible');observer.unobserve(e.target);}
  },{threshold:.08});
  document.querySelectorAll('.reveal').forEach(e=>observer.observe(e));
}
if(document.body.classList.contains('experience')){
  startAsciiScenes(reduced);
  startObservatory(reduced);
  const progress=document.querySelector('.page-progress i');
  let scheduled=false;
  const onScroll=()=>{
    if(scheduled)return;scheduled=true;
    requestAnimationFrame(()=>{const max=document.documentElement.scrollHeight-innerHeight;progress.style.width=`${max>0?scrollY/max*100:0}%`;scheduled=false;});
  };
  window.addEventListener('scroll',onScroll,{passive:true});onScroll();
  const tabs=[...document.querySelectorAll('[data-cap]')];
  function selectTab(tab,focus=false){
    for(const t of tabs){const active=t===tab;t.setAttribute('aria-selected',String(active));t.tabIndex=active?0:-1;document.getElementById(t.getAttribute('aria-controls')).hidden=!active;}
    if(focus)tab.focus();
  }
  tabs.forEach((tab,i)=>{
    tab.addEventListener('click',()=>selectTab(tab));
    tab.addEventListener('keydown',e=>{
      let next;if(e.key==='ArrowRight')next=(i+1)%tabs.length;if(e.key==='ArrowLeft')next=(i+tabs.length-1)%tabs.length;if(e.key==='Home')next=0;if(e.key==='End')next=tabs.length-1;
      if(next!==undefined){e.preventDefault();selectTab(tabs[next],true);}
    });
  });
  if(!reduced){
    const symbols='01+/X#';
    document.querySelectorAll('[data-decode]').forEach((el,index)=>{
      const original=el.textContent;el.setAttribute('aria-hidden','true');let start;
      function decode(now){
        start??=now;const progress=Math.max(0,(now-start-index*95)/650);
        el.textContent=[...original].map((c,i)=>c===' '||i/original.length<progress?c:symbols[(Math.floor(now/70)+i)%symbols.length]).join('');
        if(progress<1)requestAnimationFrame(decode);else el.textContent=original;
      }
      requestAnimationFrame(decode);
    });
  }
}

startSculptures();
startAuthorityFields();
