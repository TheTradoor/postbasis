/** Decorative authority surfaces. No measurements or network data are represented. */
export function startSculptures() {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  for (const canvas of document.querySelectorAll('[data-sculpture]')) {
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    let width = 0, height = 0, visible = false, frame = 0, last = 0, phase = 0;
    const ribbon = canvas.dataset.sculpture === 'ribbon';
    const resize = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width; height = entry.contentRect.height;
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    });
    function project(x, y, z) {
      const a = phase * .12 + .2;
      const xx = x * Math.cos(a) - z * Math.sin(a);
      const zz = x * Math.sin(a) + z * Math.cos(a);
      const yy = y * .84 - zz * .54;
      const depth = y * .54 + zz * .84;
      const scale = Math.min(width / (ribbon ? 4.5 : 3.6), height / 2.7) * (3.8 / (3.8 + depth));
      return [width / 2 + xx * scale, height / 2 + yy * scale, depth];
    }
    function point(u, v) {
      if (ribbon) {
        const x = (u / Math.PI - 1) * 2;
        const z = (v / Math.PI - 1) * 1.15;
        const y = Math.sin(x * 1.8 + phase * .35) * .34 + Math.cos(z * 2.1 - phase * .2) * .3;
        return project(x, y, z);
      }
      const tube = .34 + .07 * Math.sin(u * 3 + phase * .4);
      const r = .89 + tube * Math.cos(v);
      return project(r * Math.cos(u), tube * Math.sin(v) + .12 * Math.sin(u * 3 + phase * .22), r * Math.sin(u));
    }
    function draw() {
      if (!width || !height) return;
      ctx.clearRect(0, 0, width, height);
      const lines = width < 500 ? 30 : 44, segments = 92;
      ctx.lineWidth = .65;
      for (let j = 0; j < lines; j++) {
        const v = j / lines * Math.PI * 2;
        ctx.beginPath();
        for (let i = 0; i <= segments; i++) {
          const p = point(i / segments * Math.PI * 2, v);
          if (!i) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
        }
        const glow = (Math.sin(v + phase * .2) + 1) / 2;
        ctx.strokeStyle = `rgba(${Math.round(140 + glow * 92)},${Math.round(168 + glow * 66)},${Math.round(185 + glow * 52)},${.16 + glow * .35})`;
        ctx.stroke();
      }
      for (let i = 0; i < 66; i++) {
        const u = i / 66 * Math.PI * 2;
        const v = (i * 2.39996 + phase * .16) % (Math.PI * 2);
        const p = point(u, v);
        ctx.beginPath(); ctx.arc(p[0], p[1], i % 9 ? .75 : 1.8, 0, Math.PI * 2);
        ctx.fillStyle = i % 9 ? '#dce3e666' : '#d6efffcc'; ctx.fill();
      }
    }
    function tick(now) {
      frame = 0;
      if (!visible || document.hidden || motion.matches) return;
      if (now - last >= 32) { phase += Math.min((now - last) / 1000, .05); last = now; draw(); }
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(frame); frame = 0; last = performance.now();
      if (visible && !document.hidden && !motion.matches) frame = requestAnimationFrame(tick);
      else draw();
    }
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, {rootMargin: '100px'}).observe(canvas);
    resize.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
  }
  const links = [...document.querySelectorAll('.reading-index a[href^="#"]')];
  if (links.length) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        for (const link of links) {
          if (link.hash === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
          else link.removeAttribute('aria-current');
        }
      }
    }, {rootMargin: '-15% 0px -65% 0px'});
    for (const link of links) { const section = document.querySelector(link.hash); if (section) observer.observe(section); }
  }
}
