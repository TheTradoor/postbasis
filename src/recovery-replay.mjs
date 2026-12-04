const tabs = [...document.querySelectorAll('.proof-tabs [role=tab]')];
const panels = [...document.querySelectorAll('.proof-panel')];
const play = document.getElementById('proof-play');
if (new URLSearchParams(location.search).get('view') === 'presentation') document.body.classList.add('presentation');
let selected = 0, timer;
function select(index, focus = false) {
  selected = (index + tabs.length) % tabs.length;
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === selected));
    tab.tabIndex = i === selected ? 0 : -1;
    panels[i].hidden = i !== selected;
  });
  if (focus) tabs[selected].focus();
}
function stop() {
  clearInterval(timer); timer = null;
  play.setAttribute('aria-pressed', 'false'); play.textContent = 'Play walkthrough';
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => { stop(); select(index); });
  tab.addEventListener('keydown', event => {
    const target = { ArrowDown: selected + 1, ArrowRight: selected + 1, ArrowUp: selected - 1, ArrowLeft: selected - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (target !== undefined) { event.preventDefault(); stop(); select(target, true); }
  });
});
play.addEventListener('click', () => {
  if (timer) return stop();
  if (selected === tabs.length - 1) select(0);
  play.setAttribute('aria-pressed', 'true'); play.textContent = 'Pause walkthrough';
  timer = setInterval(() => {
    if (selected === tabs.length - 1) return stop();
    select(selected + 1);
  }, 8000);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
