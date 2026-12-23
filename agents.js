// Cursor "agents" that select each [data-build] element and reveal it.
// Without JS, or with reduced motion, the page is simply shown in full.
(() => {
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);

  // Highlight the current section in the nav.
  const navLinks = [...document.querySelectorAll('.nav a:not(.logo)')];
  const navObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      for (const a of navLinks) {
        if (a.hash === '#' + e.target.id) a.setAttribute('aria-current', 'true');
        else a.removeAttribute('aria-current');
      }
    }
  }, { rootMargin: '-45% 0px -50%' });
  document.querySelectorAll('main > section[id]').forEach((el) => navObserver.observe(el));

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const CREW = [
    ['Copy', '#4fd1e8'], ['Layout', '#ffd83d'], ['Deploy', '#ff9142'], ['Motion', '#ff8fc0'],
    ['Type', '#a99bff'], ['Test', '#52d98a'], ['Palette', '#f2c14e'], ['Lint', '#e8e6e1'],
    ['Grid', '#6cb4ff'], ['Review', '#ff7a6b'], ['Image', '#8ee06a'], ['Ship', '#c58bff'],
  ].slice(0, innerWidth < 700 ? 6 : 12);
  const DRAW = 350;
  const layer = $('layer');
  const items = [...document.querySelectorAll('[data-build]')];
  const queue = [];
  let mode = 'live'; // live | paused | off
  let last = performance.now();

  const agents = CREW.map(([name, color]) => {
    const el = document.createElement('div');
    el.className = 'agent';
    el.style.setProperty('--c', color);
    el.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1 1l5 14 2.500-6L15 6.500z" fill="currentColor" stroke="#0a0a0f"/></svg><span></span>';
    el.lastChild.textContent = name;
    layer.append(el);
    return { name, el, x: Math.random() * innerWidth, y: Math.random() * innerHeight, tx: 0, ty: 0, wait: 0, job: null };
  });

  function show(el) {
    if (!el.classList.contains('pending')) return;
    el.classList.remove('pending');
    observer.unobserve(el);
  }

  // Keep the untyped text in place but invisible, so the layout never jumps.
  function startTyping(job) {
    job.text = job.item.textContent;
    job.rest = document.createElement('span');
    job.rest.style.visibility = 'hidden';
    job.item.replaceChildren(document.createTextNode(''), job.rest);
  }

  function finish(agent) {
    const { item, text, box } = agent.job;
    if (text !== undefined) item.textContent = text;
    show(item);
    box.remove();
    agent.job = null;
    agent.wait = 0;
  }

  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, boundingClientRect } of entries) {
      if (isIntersecting && mode === 'live') {
        if (!queue.includes(target) && !agents.some((a) => a.job?.item === target)) queue.push(target);
      } else if (isIntersecting || boundingClientRect.bottom < 0) {
        show(target); // paused, or already scrolled past
      }
    }
  }, { threshold: 0.1 });

  function assign() {
    while (queue.length) {
      const free = agents.filter((a) => !a.job);
      if (!free.length) return;
      const item = queue.shift();
      if (!item.classList.contains('pending')) continue;
      const r = item.getBoundingClientRect();
      const dist = (a) => Math.hypot(a.x - r.left, a.y - r.top);
      const agent = free.reduce((a, b) => (dist(b) < dist(a) ? b : a));
      const box = document.createElement('div');
      box.className = 'box';
      box.hidden = true;
      box.append(document.createElement('b'));
      layer.append(box);
      agent.job = { item, box, phase: 'move', t: 0 };
    }
  }

  function work(agent, dt) {
    const job = agent.job;
    const r = job.item.getBoundingClientRect();
    job.t += dt;
    if (r.bottom < -50 || r.top > innerHeight + 50) return finish(agent);

    if (job.phase === 'move') {
      agent.tx = r.left; agent.ty = r.top;
      if (Math.hypot(agent.x - r.left, agent.y - r.top) < 14 || job.t > 900) { job.phase = 'draw'; job.t = 0; job.box.hidden = false; }
      return;
    }
    const p = job.phase === 'draw' ? Math.min(job.t / DRAW, 1) : 1;
    const w = r.width * p, h = r.height * p;
    agent.tx = r.left + w; agent.ty = r.top + h;
    job.box.style.cssText = `transform:translate(${r.left}px,${r.top}px);width:${w}px;height:${h}px`;
    job.box.firstChild.textContent = `${agent.name} ${Math.round(w)} × ${Math.round(h)}`;

    if (job.phase === 'draw' && p === 1) {
      job.phase = 'fill'; job.t = 0;
      if (job.item.dataset.build === 'type') startTyping(job);
      else {
        job.item.classList.add('wipe');
        job.item.addEventListener('animationend', () => job.item.classList.remove('wipe'), { once: true });
      }
      show(job.item);
    } else if (job.phase === 'fill') {
      const total = job.text ? Math.min(job.text.length * 14, 1300) : 500;
      if (job.text) {
        const n = Math.floor(job.text.length * Math.min(job.t / total, 1));
        job.item.firstChild.data = job.text.slice(0, n);
        job.rest.textContent = job.text.slice(n);
      }
      if (job.t > total + 200) finish(agent);
    }
  }

  function wander(agent, dt, i) {
    const dock = $('dock').getBoundingClientRect();
    if (dock.top + 260 < innerHeight && dock.bottom > 0) { // gather in a loose pile at the end
      agent.tx = dock.left + 10 + (i * 53) % Math.max(dock.width - 90, 60);
      agent.ty = dock.top + 125 + (i * 37) % 150;
      return;
    }
    agent.wait -= dt;
    if (agent.wait > 0) return;
    agent.wait = 1500 + Math.random() * 3000;
    agent.tx = 20 + Math.random() * (innerWidth - 120);
    agent.ty = 80 + Math.random() * (innerHeight - 180);
  }

  // The visitor joins the crew: a "You" tag follows the pointer, and a click calls the nearest agents over.
  if (matchMedia('(hover: hover)').matches) {
    const you = document.createElement('div');
    you.className = 'agent you';
    you.innerHTML = '<svg></svg><span>You</span>';
    layer.append(you);
    addEventListener('pointermove', (e) => {
      you.classList.add('here');
      you.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
    }, { passive: true });
    root.addEventListener('pointerleave', () => you.classList.remove('here'));
  }
  addEventListener('click', (e) => {
    if (mode !== 'live' || !e.clientX || e.target.closest('a, button, canvas')) return;
    const near = (a) => Math.hypot(a.x - e.clientX, a.y - e.clientY);
    agents.filter((a) => !a.job).sort((a, b) => near(a) - near(b)).slice(0, 5).forEach((a, i) => {
      a.tx = e.clientX + Math.cos(i * 1.26) * 80 - 25;
      a.ty = e.clientY + Math.sin(i * 1.26) * 55 - 10;
      a.wait = 2200;
    });
  });

  function frame(now) {
    if (mode !== 'live') return;
    const dt = Math.min(now - last, 50);
    last = now;
    assign();
    agents.forEach((a, i) => {
      a.el.classList.toggle('idle', !a.job);
      if (a.job) work(a, dt); else wander(a, dt, i);
      const k = 1 - Math.exp(-dt / (a.job ? 90 : 420));
      a.x += (a.tx - a.x) * k;
      a.y += (a.ty - a.y) * k;
      a.el.style.transform = `translate(${a.x}px,${a.y}px)`;
    });
    requestAnimationFrame(frame);
  }

  function setMode(next) {
    const wasLive = mode === 'live';
    mode = next;
    root.classList.toggle('paused', mode === 'paused');
    root.classList.toggle('off', mode === 'off');
    layer.hidden = mode === 'off';
    $('status').textContent = { live: `${agents.length} agents live`, paused: 'Agents paused', off: 'Agents off' }[mode];
    $('pause').textContent = mode === 'paused' ? 'Resume' : 'Pause';
    $('stop').textContent = mode === 'off' ? 'Rebuild' : 'Stop';
    if (mode !== 'live') {
      // Never leave content hidden while nobody is working on it.
      agents.forEach((a) => a.job && finish(a));
      queue.splice(0).forEach(show);
      if (mode === 'off') items.forEach(show);
    } else if (!wasLive) {
      last = performance.now();
      requestAnimationFrame(frame);
    }
  }

  function build() {
    items.forEach((el) => { el.classList.add('pending'); observer.observe(el); });
  }

  $('pause').onclick = () => setMode(mode === 'paused' ? 'live' : 'paused');
  $('stop').onclick = () => {
    if (mode === 'off') { setMode('live'); build(); } else setMode('off');
  };
  // Keyboard users must always see what they focus.
  document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-build]'); if (el) show(el); });
  addEventListener('beforeprint', () => setMode('off'));

  $('bar').hidden = false;
  setMode('live');
  build();
  requestAnimationFrame(frame);
})();
