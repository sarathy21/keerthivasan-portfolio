// Small WebGL2 viewer for the Sculta models in /models. No library.
// If WebGL or a model is unavailable, a project shows its number tile and the stack shows its text alone.
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (t) => 1 - (1 - clamp(t)) ** 4;

  const VERT = `#version 300 es
    in vec3 p; in vec3 n; uniform mat3 rot; uniform vec3 off, mid; uniform vec4 lens; out vec3 N, V;
    void main() {
      vec3 w = rot * (p + off - mid); N = rot * n; V = vec3(0, 0, lens.z) - w;
      float z = lens.z - w.z;
      gl_Position = vec4(w.x * lens.x, w.y * lens.y, (z - lens.w) * 1.02 - lens.w, z);
    }`;
  const FRAG = `#version 300 es
    precision highp float; in vec3 N, V; uniform vec4 base; uniform float rough, lit; out vec4 o;
    float light(vec3 n, vec3 v, vec3 l, out float s) {
      vec3 h = normalize(l + v); float g = mix(120., 12., rough);
      s = pow(max(dot(n, h), 0.), g) * (g + 8.) / 40.; return max(dot(n, l), 0.);
    }
    void main() {
      vec3 n = normalize(N), v = normalize(V); float s1, s2;
      float key = light(n, v, normalize(vec3(-.55, .8, .75)), s1);
      float red = light(n, v, normalize(vec3(.95, .15, -.1)), s2);
      vec3 ember = vec3(1., .13, .03);
      float edge = pow(1. - max(dot(n, v), 0.), 3.);
      vec3 c = base.rgb * (.16 + .12 * n.y + .8 * key) + base.rgb * ember * red * 1.1;
      c += .10 * s1 + ember * (s2 * .22 + red * .035) + edge * mix(vec3(.05), ember * .35, step(0., n.x));
      c *= lit;
      o = vec4(pow(clamp(c, 0., 1.), vec3(1. / 2.2)), 1.);
    }`;

  async function loadModel(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const buf = await res.arrayBuffer();
    const jsonLength = new DataView(buf).getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLength)));
    const read = (i, size) => {
      const a = gltf.accessors[i];
      const start = 28 + jsonLength + (gltf.bufferViews[a.bufferView].byteOffset || 0) + (a.byteOffset || 0);
      const Type = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
      return new Type(buf.slice(start, start + a.count * size * Type.BYTES_PER_ELEMENT));
    };
    const parts = [];
    for (const node of gltf.nodes) {
      if (node.mesh === undefined) continue;
      // Repeated shapes share one mesh, moved into place by the node.
      const at = node.translation || [0, 0, 0];
      const shift = (a) => a.map((x, i) => x + at[i % 3]);
      for (const prim of gltf.meshes[node.mesh].primitives) {
        const { min, max } = gltf.accessors[prim.attributes.POSITION];
        const { baseColorFactor, roughnessFactor = 1 } = gltf.materials[prim.material].pbrMetallicRoughness;
        parts.push({
          name: node.name, min: shift(min), max: shift(max), base: baseColorFactor, rough: roughnessFactor, off: [0, 0, 0], lit: 1,
          p: read(prim.attributes.POSITION, 3).map((x, i) => x + at[i % 3]), n: read(prim.attributes.NORMAL, 3), index: read(prim.indices, 1),
        });
      }
    }
    return parts;
  }

  function program(gl) {
    const pr = gl.createProgram();
    [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(([type, src]) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(pr, sh);
    });
    gl.bindAttribLocation(pr, 0, 'p'); gl.bindAttribLocation(pr, 1, 'n');
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'shader failed');
    const u = {};
    for (const k of ['rot', 'off', 'mid', 'lens', 'base', 'rough', 'lit']) u[k] = gl.getUniformLocation(pr, k);
    gl.useProgram(pr);
    return u;
  }

  // pose(parts, view, seconds) moves the parts and sets the angle, and returns true while still moving.
  async function mount(canvas, pose, view) {
    // Wait until the canvas is about to scroll into view.
    await new Promise((go) => {
      const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); go(); } }, { rootMargin: '900px' });
      io.observe(canvas);
    });
    const parts = await loadModel(canvas.dataset.model);
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) throw new Error('WebGL2 unavailable');
    const u = program(gl);
    for (const part of parts) {
      part.vao = gl.createVertexArray();
      gl.bindVertexArray(part.vao);
      [part.p, part.n].forEach((data, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.index, gl.STATIC_DRAW);
      part.type = part.index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    }
    const mid = [0, 1, 2].map((i) => (Math.min(...parts.map((q) => q.min[i])) + Math.max(...parts.map((q) => q.max[i]))) / 2);
    view.mid = mid;
    gl.enable(gl.DEPTH_TEST);

    let visible = false, running = false, last = 0;
    const draw = () => {
      const w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const [cy, sy, cp, sp] = [Math.cos(view.yaw), Math.sin(view.yaw), Math.cos(view.pitch), Math.sin(view.pitch)];
      gl.uniformMatrix3fv(u.rot, false, [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]);
      // Fit the model's radius inside the shorter side.
      const f = 4.2, near = 0.5, scale = f / Math.min(1, w / h / view.wide);
      const dist = view.radius * f;
      gl.uniform4f(u.lens, f * f / scale * h / w, f * f / scale, dist, near);
      gl.uniform3fv(u.mid, view.mid);
      for (const part of parts) {
        gl.uniform3fv(u.off, part.off); gl.uniform4fv(u.base, part.base);
        gl.uniform1f(u.rough, part.rough); gl.uniform1f(u.lit, part.lit);
        gl.bindVertexArray(part.vao);
        gl.drawElements(gl.TRIANGLES, part.index.length, part.type, 0);
      }
    };
    const tick = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const moving = pose(parts, view, dt);
      draw();
      running = visible && moving;
      if (running) requestAnimationFrame(tick);
    };
    const wake = () => { if (visible && !running) { running = true; last = performance.now(); requestAnimationFrame(tick); } };
    new ResizeObserver(() => {
      const dpr = Math.min(devicePixelRatio, 2);
      canvas.width = Math.max(1, canvas.clientWidth * dpr);
      canvas.height = Math.max(1, canvas.clientHeight * dpr);
      wake();
    }).observe(canvas);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(canvas);
    canvas.addEventListener('webglcontextlost', () => fail(canvas)('3D context lost'));
    return wake;
  }

  const fail = (canvas) => (err) => { console.warn(err); const f = canvas.closest('figure'); if (f.matches('.piece')) f.classList.add('flat'); else f.hidden = true; };

  // Projects: parts fly together once the piece is revealed, then you can drag to spin it.
  const APART = {
    mern: (part, k) => {
      const c = [0, 1].map((i) => Math.sign(part.min[i] + part.max[i]));
      part.off = [c[0] * k * 1.1, c[1] * k * 1.1, part.name.endsWith('face') ? k : 0];
    },
    shopvolt: (part, k) => {
      part.off = part.name === 'bolt' ? [0, 0, k * 1.2] : part.name === 'bag' ? [0, -k * 0.5, 0] : [0, k * 1.4, 0];
    },
  };
  for (const canvas of document.querySelectorAll('.piece canvas')) {
    const name = canvas.dataset.model.match(/(\w+)\.glb/)[1];
    const size = name === 'mern' ? 1.75 : 1.95;
    const view = { yaw: -0.55, pitch: 0.3, radius: size, wide: 1 };
    let built = still ? 1 : 0, spin = 0, clock = 0, drag = null, touched = false, wake = () => {};
    const pose = (parts, v, dt) => {
      // Hold the pieces apart until they are properly in view, so the assembly is seen.
      const seen = built > 0 || canvas.getBoundingClientRect().top < innerHeight * 0.55;
      if (seen && !canvas.closest('.pending')) built = Math.min(1, built + dt / 1.3);
      const apart = 1 - ease(built);
      parts.forEach((q) => APART[name](q, apart));
      v.radius = size * (1 + apart * 1.3); // step back so flying parts stay in frame
      if (!drag) { v.yaw += spin * dt; spin *= Math.exp(-dt * 2.2); }
      if (!still && !touched) { clock += dt; v.yaw = -0.45 + Math.sin(clock * 0.5) * 0.4 - apart * 1.2; }
      return !still || !!drag || Math.abs(spin) > 0.01;
    };
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, t: e.timeStamp }; touched = true; spin = 0; canvas.setPointerCapture(e.pointerId); wake(); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const turn = (e.clientX - drag.x) * 0.01;
      view.yaw += turn;
      spin = clamp(turn / Math.max((e.timeStamp - drag.t) / 1000, 0.008), -7, 7);
      drag = { x: e.clientX, t: e.timeStamp };
      wake();
    });
    const release = () => { drag = null; };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    mount(canvas, pose, view).then((w) => { wake = w; w(); }, fail(canvas));
  }

  // Full stack: scrolling separates the layers and lights up the one being described.
  const section = document.querySelector('.stack');
  const canvas = section.querySelector('canvas');
  const steps = [...section.querySelectorAll('.layers li')];
  const LAYERS = ['frontend', 'backend', 'database', 'deploy'];
  let spread = still ? 1 : 0, wakeStack = () => {};
  const glow = [1, 1, 1, 1];
  const view = { yaw: 0.6, pitch: 0.5, radius: 3.1, wide: 1.15 };
  const progress = () => {
    const r = section.getBoundingClientRect();
    return clamp(-r.top / Math.max(r.height - innerHeight, 1));
  };
  let active = -1;
  const poseStack = (parts, v, dt) => {
    const p = progress();
    const next = still || p < 0.08 ? -1 : Math.min(3, Math.floor((p - 0.08) / 0.23));
    if (next !== active) {
      active = next;
      steps.forEach((li, i) => li.classList.toggle('on', i === active));
    }
    const k = 1 - Math.exp(-dt * 6);
    const goal = still ? 1 : clamp(p / 0.2);
    spread += (goal - spread) * k;
    const yaw = still ? 0.6 : 0.75 - p * 0.75;
    v.yaw += (yaw - v.yaw) * k;
    v.radius = 2.55 + 0.6 * spread;
    let moving = Math.abs(goal - spread) + Math.abs(yaw - v.yaw) > 0.002;
    LAYERS.forEach((_, i) => {
      const g = active < 0 || active === i ? 1 : 0.3;
      glow[i] += (g - glow[i]) * k;
      moving ||= Math.abs(g - glow[i]) > 0.005;
    });
    for (const part of parts) {
      const i = LAYERS.indexOf(part.name.split('_')[0]);
      part.off = [0, (1.5 - i) * 0.72 * spread, 0];
      part.lit = glow[i];
    }
    return moving;
  };
  if (!still) section.classList.add('pinned');
  mount(canvas, poseStack, view).then((w) => {
    wakeStack = w; w();
    addEventListener('scroll', () => wakeStack(), { passive: true });
  }, (err) => { section.classList.remove('pinned'); fail(canvas)(err); });

  // Hero depth: the title and the portrait shift against each other with the pointer.
  const hero = document.querySelector('.hero');
  if (!still && matchMedia('(hover: hover)').matches) {
    hero.addEventListener('pointermove', (e) => {
      hero.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3));
      hero.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3));
    });
  }

  // Copy the email address.
  const copy = document.getElementById('copy');
  copy.hidden = !navigator.clipboard;
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(copy.dataset.email); copy.textContent = 'Copied'; }
    catch { copy.textContent = 'Copy failed'; }
    setTimeout(() => { copy.textContent = 'Copy email'; }, 2000);
  });

  // Light / dark switch. Dark is the default; the choice is remembered (set early in index.html).
  const page = document.documentElement;
  const theme = document.getElementById('theme');
  const paint = () => {
    theme.setAttribute('aria-pressed', page.dataset.theme === 'light');
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(page).getPropertyValue('--bg').trim();
  };
  theme.addEventListener('click', () => {
    page.dataset.theme = page.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.theme = page.dataset.theme; } catch {}
    paint();
  });
  paint();
})();
