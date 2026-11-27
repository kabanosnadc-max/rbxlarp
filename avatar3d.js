// avatar3d.js: downloads Roblox's 3D data (OBJ/MTL/textures) for my avatar and for
// worn fake accessories, then renders them together with WebGL.
// Endpoint shapes are from memory and could not be tested from the build environment.
// Accessory placement is a heuristic (see place()); classic clothing is not supported.
const LA = (() => {
  let H = "roblox.com"; // API host; a proxy host can be set in Settings
  // ---------- network (read-only GETs) ----------
  const get = (u, cred) => fetch(u, { credentials: cred }).then(r => { if (!r.ok) throw new Error(u + " " + r.status); return r; });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // hash -> CDN host, same scheme Roblox's own 3D viewer uses.
  const cdn = h => { let i = 31; for (const c of h) i ^= c.charCodeAt(0); return `https://t${i % 8}.rbxcdn.com/${h}`; };
  const memo = new Map();
  const once = (k, f) => { if (!memo.has(k)) memo.set(k, f().catch(e => { memo.delete(k); throw e; })); return memo.get(k); };
  const loadImg = u => new Promise(res => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => res(null); i.src = u; });

  async function thumb3d(url) {
    for (let i = 0; i < 10; i++) {
      const d = await (await get(url, "omit")).json();
      if (d.state === "Completed" && d.imageUrl) return d.imageUrl;
      if (d.state === "Error" || d.state === "Blocked") break;
      await sleep(1000);
    }
    throw new Error("3D thumbnail not ready: " + url);
  }

  // ---------- OBJ / MTL parsing ----------
  function parseMtl(t) {
    const m = {}; let c = null;
    for (const line of t.split("\n")) {
      const p = line.trim().split(/\s+/);
      if (p[0] === "newmtl") c = m[p[1]] = { color: [1, 1, 1], tex: null };
      else if (c && p[0] === "Kd") c.color = [+p[1], +p[2], +p[3]];
      else if (c && p[0] === "map_Kd") c.tex = p[p.length - 1].split(/[\\/]/).pop().replace(/\.\w+$/, "");
    }
    return m;
  }
  function parseObj(t) {
    const V = [], T = [], N = [], groups = {}; let cur = "";
    const idx = (x, len) => { const n = parseInt(x, 10); return n < 0 ? len + n : n - 1; };
    for (const line of t.split("\n")) {
      const p = line.trim().split(/\s+/), k = p[0];
      if (k === "v") V.push([+p[1], +p[2], +p[3]]);
      else if (k === "vt") T.push([+p[1], +p[2]]);
      else if (k === "vn") N.push([+p[1], +p[2], +p[3]]);
      else if (k === "usemtl") cur = p[1];
      else if (k === "f") {
        const vs = p.slice(1).map(s => { const a = s.split("/"); return [idx(a[0], V.length), a[1] ? idx(a[1], T.length) : -1, a[2] ? idx(a[2], N.length) : -1]; });
        const g = groups[cur] || (groups[cur] = []);
        for (let i = 1; i < vs.length - 1; i++) {
          const tri = [vs[0], vs[i], vs[i + 1]];
          let fn = null;
          if (tri.some(v => v[2] < 0)) { // no normals in file: use the face normal
            const [a, b, c] = tri.map(v => V[v[0]]);
            const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            fn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            const l = Math.hypot(...fn) || 1; fn = fn.map(x => x / l);
          }
          for (const [vi, ti, ni] of tri) {
            const v = V[vi], tt = ti >= 0 ? T[ti] : [0, 0], n = ni >= 0 ? N[ni] : fn;
            g.push(v[0], v[1], v[2], tt[0], tt[1], n[0], n[1], n[2]);
          }
        }
      }
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const v of V) for (let i = 0; i < 3; i++) { if (v[i] < min[i]) min[i] = v[i]; if (v[i] > max[i]) max[i] = v[i]; }
    return { groups, bbox: { min, max } };
  }
  async function fetchModel(thumbUrl) {
    const meta = await (await get(await thumb3d(thumbUrl), "omit")).json();
    const [objT, mtlT] = await Promise.all([get(cdn(meta.obj), "omit").then(r => r.text()), get(cdn(meta.mtl), "omit").then(r => r.text())]);
    const mtl = parseMtl(mtlT), { groups, bbox } = parseObj(objT);
    const batches = [];
    for (const [name, arr] of Object.entries(groups)) {
      const m = mtl[name] || { color: [1, 1, 1], tex: null };
      batches.push({ data: new Float32Array(arr), count: arr.length / 8, color: m.color, img: m.tex ? await loadImg(cdn(m.tex)) : null });
    }
    const d = meta.camera?.direction;
    return { batches, bbox, yaw: d ? Math.atan2(-d.x, -d.z) : 0 }; // yaw of the model's "front" as seen by the thumbnail camera
  }

  // ---------- tiny mat4 (column-major) ----------
  const I = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const Tm = (x, y, z) => { const m = I(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const Sm = k => { const m = I(); m[0] = m[5] = m[10] = k; return m; };
  const RY = a => { const c = Math.cos(a), s = Math.sin(a), m = I(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
  const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; };
  const nrm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const look = (e, c, u) => { const z = nrm([e[0] - c[0], e[1] - c[1], e[2] - c[2]]), x = nrm(cross(u, z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]; };

  // ---------- scene: my avatar + accessories placed on it ----------
  // HEURISTIC placement: assumes the accessory 3D thumbnail uses the same units as the
  // avatar one, anchors it to the head/torso by slot, and rotates it to face the same way.
  function place(base, item, slot) {
    const bb = base.bbox, H = bb.max[1] - bb.min[1], s = H / 5.2;
    const cx = (bb.min[0] + bb.max[0]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
    const f = [Math.sin(base.yaw), 0, Math.cos(base.yaw)];
    const ib = item.bbox, ih = ib.max[1] - ib.min[1];
    const dim = Math.max(ib.max[0] - ib.min[0], ih, ib.max[2] - ib.min[2]) || 1;
    const sc = (dim > 0.6 * H || dim < 0.03 * H) ? 0.3 * H / dim : 1; // sanity clamp if units differ
    const ic = [(ib.min[0] + ib.max[0]) / 2, (ib.min[1] + ib.max[1]) / 2, (ib.min[2] + ib.max[2]) / 2];
    const headY = bb.max[1] - 0.1 * H, torso = y => bb.min[1] + y * H;
    const off = (y, d) => [cx + f[0] * d * s, y, cz + f[2] * d * s];
    let anchor = ic, target;
    switch (slot) {
      case "hat": anchor = [ic[0], ib.min[1], ic[2]]; target = [cx, bb.max[1] - 0.2 * ih * sc, cz]; break;
      case "hair": target = [cx, headY + 0.02 * H, cz]; break;
      case "face": target = off(headY, 0.55); break;
      case "neck": target = off(headY - 0.65 * s, 0); break;
      case "shoulder": target = off(torso(0.72), 0); break;
      case "front": target = off(torso(0.55), 0.6); break;
      case "back": target = off(torso(0.55), -0.6); break;
      case "waist": target = off(torso(0.45), 0.55); break;
      default: return null;
    }
    return mul(Tm(...target), mul(RY(base.yaw - item.yaw), mul(Sm(sc), Tm(-anchor[0], -anchor[1], -anchor[2]))));
  }
  async function buildScene(userId, items) {
    const base = await once("u" + userId, () => fetchModel(`https://thumbnails.${H}/v1/users/avatar-3d?userId=${userId}`));
    const parts = [{ model: base, m: I() }];
    await Promise.all(items.map(async it => {
      try {
        const model = await once("a" + it.id, () => fetchModel(`https://thumbnails.${H}/v1/assets-thumbnail-3d?assetId=${it.id}`));
        const m = place(base, model, it.slot);
        if (m) parts.push({ model, m });
      } catch (e) { console.warn("[roblox-larp] item 3D failed", it.id, e.message || e); }
    }));
    const bb = base.bbox, H = bb.max[1] - bb.min[1];
    return { parts, H, yaw: base.yaw, center: [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2],
             head: [(bb.min[0] + bb.max[0]) / 2, bb.max[1] - 0.1 * H, (bb.min[2] + bb.max[2]) / 2] };
  }
  const prefetch = id => once("a" + id, () => fetchModel(`https://thumbnails.${H}/v1/assets-thumbnail-3d?assetId=${id}`));

  // ---------- WebGL (one shared offscreen context) ----------
  let R = null;
  function ctx() {
    if (R) return R;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: true });
    if (!g) throw new Error("WebGL unavailable");
    const sh = (t, src) => { const s = g.createShader(t); g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s)); return s; };
    const prog = g.createProgram();
    g.attachShader(prog, sh(g.VERTEX_SHADER, `attribute vec3 p;attribute vec2 uv;attribute vec3 n;uniform mat4 mvp;uniform mat4 model;varying vec2 vUv;varying vec3 vN;
      void main(){vUv=uv;vN=(model*vec4(n,0.0)).xyz;gl_Position=mvp*vec4(p,1.0);}`));
    g.attachShader(prog, sh(g.FRAGMENT_SHADER, `precision mediump float;varying vec2 vUv;varying vec3 vN;uniform sampler2D tex;uniform float hasTex;uniform vec3 color;uniform vec3 light;
      void main(){vec4 c=hasTex>0.5?texture2D(tex,vUv):vec4(color,1.0);if(c.a<0.1)discard;
      float l=0.55+0.45*max(dot(normalize(vN),light),0.0);gl_FragColor=vec4(c.rgb*l,c.a);}`));
    g.linkProgram(prog);
    if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog));
    g.useProgram(prog);
    R = { canvas, g, prog, tex: new WeakMap(), L: n => g.getUniformLocation(prog, n), A: n => g.getAttribLocation(prog, n) };
    return R;
  }
  function texOf(img) {
    if (!img) return null;
    const { g, tex } = R; let t = tex.get(img);
    if (!t) {
      t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      try { g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img); } catch (e) { return null; } // tainted/blocked -> flat color
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      tex.set(img, t);
    }
    return t;
  }
  function draw(scene, { w, h, mode = "full", yaw = 0, zoom = 1 }) {
    const r = ctx(), g = r.g;
    r.canvas.width = w; r.canvas.height = h; g.viewport(0, 0, w, h);
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); g.enable(g.DEPTH_TEST);
    const H = scene.H, tgt = mode === "head" ? scene.head : scene.center;
    const dist = (mode === "head" ? 0.52 : 1.68) * H * zoom, a = scene.yaw + yaw, pitch = 0.08;
    const eye = [tgt[0] + dist * Math.sin(a) * Math.cos(pitch), tgt[1] + dist * Math.sin(pitch), tgt[2] + dist * Math.cos(a) * Math.cos(pitch)];
    const vp = mul(persp(Math.PI / 6, w / h, H * 0.05, H * 10), look(eye, tgt, [0, 1, 0]));
    const light = nrm([eye[0] - tgt[0], eye[1] - tgt[1], eye[2] - tgt[2]]);
    g.uniform3fv(r.L("light"), light);
    const pa = r.A("p"), ua = r.A("uv"), na = r.A("n");
    for (const part of scene.parts) {
      g.uniformMatrix4fv(r.L("model"), false, part.m);
      g.uniformMatrix4fv(r.L("mvp"), false, mul(vp, part.m));
      for (const b of part.model.batches) {
        if (!b.buf) { b.buf = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b.buf); g.bufferData(g.ARRAY_BUFFER, b.data, g.STATIC_DRAW); }
        g.bindBuffer(g.ARRAY_BUFFER, b.buf);
        g.enableVertexAttribArray(pa); g.vertexAttribPointer(pa, 3, g.FLOAT, false, 32, 0);
        g.enableVertexAttribArray(ua); g.vertexAttribPointer(ua, 2, g.FLOAT, false, 32, 12);
        g.enableVertexAttribArray(na); g.vertexAttribPointer(na, 3, g.FLOAT, false, 32, 20);
        const t = texOf(b.img);
        if (t) { g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, t); g.uniform1i(r.L("tex"), 0); }
        g.uniform1f(r.L("hasTex"), t ? 1 : 0); g.uniform3fv(r.L("color"), b.color);
        g.drawArrays(g.TRIANGLES, 0, b.count);
      }
    }
    return r.canvas;
  }
  const snapshot = (scene, mode) => draw(scene, { w: mode === "head" ? 150 : 420, h: mode === "head" ? 150 : 420, mode }).toDataURL("image/png");

  // Interactive viewer: drag to rotate, wheel to zoom. Copies the shared WebGL canvas into `canvas`.
  function attachOrbit(canvas, getScene) {
    let yaw = 0, zoom = 1, drag = null;
    const redraw = () => {
      const sc = getScene(); if (!sc) return;
      const c = canvas.getContext("2d"); c.clearRect(0, 0, canvas.width, canvas.height);
      c.drawImage(draw(sc, { w: canvas.width, h: canvas.height, mode: "full", yaw, zoom }), 0, 0);
    };
    canvas.onpointerdown = e => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); };
    canvas.onpointermove = e => { if (drag === null) return; yaw -= (e.clientX - drag) * 0.012; drag = e.clientX; redraw(); };
    canvas.onpointerup = () => { drag = null; };
    canvas.onwheel = e => { e.preventDefault(); zoom = Math.min(2, Math.max(0.5, zoom * (e.deltaY > 0 ? 1.08 : 0.92))); redraw(); };
    canvas._redraw = redraw; redraw();
  }
  return { buildScene, prefetch, snapshot, attachOrbit, setHost: h => { H = h || "roblox.com"; memo.clear(); } };
})();
