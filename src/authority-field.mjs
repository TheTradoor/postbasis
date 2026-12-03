/** An original geometric study of continuity. Decorative, never a security metric. */
export function startAuthorityFields() {
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  for (const canvas of document.querySelectorAll('[data-authority-field]')) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) continue;
    let width = 0, height = 0, time = 3, last = 0, frame = 0, visible = false;
    let pointerX = 0, pointerY = 0, tiltX = 0, tiltY = 0;
    const host = canvas.parentElement;
    host.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse') return;
      const box = host.getBoundingClientRect();
      pointerX = (event.clientX - box.left) / box.width - .5;
      pointerY = (event.clientY - box.top) / box.height - .5;
    }, {passive:true});
    host.addEventListener('pointerleave', () => { pointerX = pointerY = 0; });
    function draw() {
      if (!width || !height) return;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, width, height);
      tiltX += (pointerX - tiltX) * .045; tiltY += (pointerY - tiltY) * .045;
      const columns = width < 480 ? 84 : 108, rows = width < 480 ? 28 : 36;
      const morph = (.5 + .5 * Math.sin(time * .22 - .9)) ** 2;
      const yaw = -.25 + Math.sin(time * .16) * .33 + tiltX * .2;
      const pitch = .65 + Math.cos(time * .19) * .13 + tiltY * .15;
      const scale = Math.min(width / 5.1, height / 3.1);
      const points = [];
      for (let j = 0; j <= rows; j++) {
        const v = j / rows * 2 - 1;
        ctx.beginPath();
        for (let i = 0; i <= columns; i++) {
          const u = (i / columns * 2 - 1) * Math.PI;
          const flow = time * .55;
          const waveX = u * .72;
          const waveY = Math.sin(u * 1.45 + flow) * .48 + Math.cos(v * 2.8 - flow * .7) * .25;
          const waveZ = v * .97;
          const twist = u * .5 + Math.sin(time * .18) * .7;
          const radius = 1.15 + v * .48 * Math.cos(twist);
          const loopX = radius * Math.cos(u);
          const loopZ = radius * Math.sin(u);
          const loopY = v * .64 * Math.sin(twist) + .16 * Math.sin(u * 3 + flow * .4);
          const x = waveX * (1 - morph) + loopX * morph;
          const y = waveY * (1 - morph) + loopY * morph;
          const z = waveZ * (1 - morph) + loopZ * morph;
          const rx = x * Math.cos(yaw) - z * Math.sin(yaw);
          const rz = x * Math.sin(yaw) + z * Math.cos(yaw);
          const ry = y * Math.cos(pitch) - rz * Math.sin(pitch);
          const depth = y * Math.sin(pitch) + rz * Math.cos(pitch);
          const perspective = 4.5 / (4.5 + depth);
          const px = width / 2 + rx * scale * perspective;
          const py = height * .49 + ry * scale * perspective;
          if (!i) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          const edge = Math.sin(i / columns * Math.PI) ** .35;
          const sweep = (.5 + .5 * Math.cos(u * 1.4 - time * .8 + v * .7)) ** 6;
          const light = Math.max(.13, Math.min(.95, (.5 - depth * .15 + sweep * .45) * (.35 + edge * .65)));
          points.push({x:px, y:py, depth, light, size:(.48 + sweep * .55) * perspective});
        }
        ctx.lineWidth = .45;
        ctx.strokeStyle = `rgba(255,255,255,${.045 + .04 * (1 - Math.abs(v))})`;
        ctx.stroke();
      }
      points.sort((a,b) => b.depth - a.depth);
      for (const p of points) {
        ctx.fillStyle = `rgba(255,255,255,${p.light.toFixed(3)})`;
        ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,Math.PI*2);ctx.fill();
      }
    }
    function tick(now) {
      frame = 0;
      if (!visible || document.hidden || preference.matches) return;
      if (now - last >= 32) { time += Math.min((now - last) / 1000, .08);last = now;draw(); }
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(frame);last = performance.now();
      if (visible && !document.hidden && !preference.matches) frame = requestAnimationFrame(tick);
      else draw();
    }
    new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;height = entry.contentRect.height;
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width*dpr);canvas.height = Math.round(height*dpr);
      ctx.setTransform(dpr,0,0,dpr,0,0);draw();
    }).observe(canvas);
    new IntersectionObserver(([entry]) => {visible = entry.isIntersecting;sync();}, {rootMargin:'80px'}).observe(canvas);
    document.addEventListener('visibilitychange',sync);
    preference.addEventListener('change',sync);
  }
}
