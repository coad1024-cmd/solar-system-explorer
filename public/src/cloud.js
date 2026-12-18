import { clamp, mix } from './math.js';
import {
  DIM, EYE, P, S, SEL, VIEW, VOICE, app, G,
  mp, resetView, selClear, simActive, toWorldX, toWorldY,
} from './state.js';

export const SHAPES = ['off', 'hand', 'camera', 'picture'];

const FINGER_R = [
  [0.15, 0.13, 0.115, 0.10],
  [0.115, 0.105, 0.095, 0.085],
  [0.12, 0.11, 0.10, 0.09],
  [0.11, 0.10, 0.092, 0.082],
  [0.095, 0.085, 0.078, 0.07],
];
const FINGER_J = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
const FINGER_W = [
  [0.05, 0.04, 0.035],
  [0.045, 0.03, 0.025],
  [0.05, 0.033, 0.027],
  [0.045, 0.03, 0.025],
  [0.035, 0.024, 0.02],
];
const PALM_RING = [0, 1, 2, 5, 9, 13, 17];
const PALM_W = 0.33;
const WRIST_W = 0.06;

const HAND_PARTS = (() => {
  const parts = [];
  for (let k = 0; k < PALM_RING.length; k++) {
    parts.push({ kind: 'tri', a: PALM_RING[k], b: PALM_RING[(k + 1) % PALM_RING.length], w: PALM_W / PALM_RING.length });
  }
  FINGER_J.forEach((J, f) => {
    for (let s = 0; s < 3; s++) {
      parts.push({ kind: 'cap', a: J[s], b: J[s + 1], ra: FINGER_R[f][s], rb: FINGER_R[f][s + 1], tip: s === 2, w: FINGER_W[f][s] });
    }
  });
  parts.push({ kind: 'wrist', w: WRIST_W });
  let acc = 0;
  const tot = parts.reduce((a, p) => a + p.w, 0);
  for (const p of parts) {
    acc += p.w / tot;
    p.cum = acc;
  }
  return parts;
})();

function handPartOf(r) {
  for (let k = 0; k < HAND_PARTS.length; k++) {
    if (r <= HAND_PARTS[k].cum) return k;
  }
  return HAND_PARTS.length - 1;
}

export function setCloud(pts) {
  const n = pts.length;
  P.n = n;
  P.pos = new Float32Array(2 * n);
  P.vel = new Float32Array(2 * n);
  P.home = new Float32Array(2 * n);
  P.col = new Float32Array(3 * n);
  P.css = null;
  P.gen++;
  VOICE.hist.length = 0;
  VOICE.back.length = 0;
  VOICE.undo.length = 0;
  VOICE.anim = null;
  P.rnd = new Float32Array(3 * n).map(Math.random);
  P.part = Uint8Array.from({ length: n }, (_, i) => handPartOf(P.rnd[3 * i]));
  selClear();
  G.lasso = null;
  G.snap = null;
  G.zoom = null;
  resetView();
  EYE.grab = null;
  EYE.hover = null;
  pts.forEach((p, i) => {
    P.home[2 * i] = p.x;
    P.home[2 * i + 1] = p.y;
    P.pos[2 * i] = p.x * DIM.W;
    P.pos[2 * i + 1] = p.y * DIM.H;
    P.col[3 * i] = p.c[0];
    P.col[3 * i + 1] = p.c[1];
    P.col[3 * i + 2] = p.c[2];
  });
}

// Preserves the camera's true aspect ratio when magnifying landmarks so hands do
// not stretch vertically on phones or horizontally on ultrawide monitors.
export function handFrames(camAspect = 4 / 3) {
  const hs = mp.hands.filter((h) => h.lm);
  if (!hs.length) return null;
  return hs.map((h) => {
    let cxLm = 0;
    let cyLm = 0;
    for (const q of [0, 5, 9, 13, 17]) {
      cxLm += 1 - h.lm[q].x;
      cyLm += h.lm[q].y;
    }
    cxLm /= 5;
    cyLm /= 5;
    const dx09 = ((1 - h.lm[9].x) - (1 - h.lm[0].x)) * camAspect;
    const dy09 = h.lm[9].y - h.lm[0].y;
    const k = (0.22 * DIM.H) / (Math.hypot(dx09, dy09) || 1);
    const ox = mix(h.sx, DIM.W / 2, 0.5);
    const oy = mix(h.sy, DIM.H / 2, 0.5);
    const X = new Float32Array(21);
    const Y = new Float32Array(21);
    for (let q = 0; q < 21; q++) {
      const lx = ((1 - h.lm[q].x) - cxLm) * camAspect;
      const ly = h.lm[q].y - cyLm;
      X[q] = toWorldX(ox + lx * k);
      Y[q] = toWorldY(oy + ly * k);
    }
    let cx = 0;
    let cy = 0;
    for (const q of [0, 5, 9, 13, 17]) {
      cx += X[q];
      cy += Y[q];
    }
    cx /= 5;
    cy /= 5;
    const unit = Math.hypot(X[9] - X[0], Y[9] - Y[0]) || 1;
    return { X, Y, cx, cy, unit };
  });
}

function handTarget(f, part, r1, r2, out) {
  const P0 = HAND_PARTS[part];
  const X = f.X;
  const Y = f.Y;
  const u = f.unit;
  if (P0.kind === 'tri') {
    const s1 = Math.sqrt(r1);
    const ax = f.cx;
    const ay = f.cy;
    const bx = f.cx + (X[P0.a] - f.cx) * 1.12;
    const by = f.cy + (Y[P0.a] - f.cy) * 1.12;
    const cx = f.cx + (X[P0.b] - f.cx) * 1.12;
    const cy = f.cy + (Y[P0.b] - f.cy) * 1.12;
    out[0] = (1 - s1) * ax + s1 * (1 - r2) * bx + s1 * r2 * cx;
    out[1] = (1 - s1) * ay + s1 * (1 - r2) * by + s1 * r2 * cy;
    return;
  }
  if (P0.kind === 'wrist') {
    let dx = X[0] - X[9];
    let dy = Y[0] - Y[9];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L;
    dy /= L;
    const half = 0.42 * u * (1 - 0.15 * r1);
    const t = r1 * 0.38 * u;
    const o = (r2 * 2 - 1) * half;
    out[0] = X[0] + dx * t - dy * o;
    out[1] = Y[0] + dy * t + dx * o;
    return;
  }
  const ax = X[P0.a];
  const ay = Y[P0.a];
  const dx = X[P0.b] - ax;
  const dy = Y[P0.b] - ay;
  const L = Math.hypot(dx, dy) || 1;
  const ex = dx / L;
  const ey = dy / L;
  const ext = P0.tip ? (P0.rb * u) / L : 0;
  const t = r1 * (1 + ext);
  const tt = Math.min(t, 1);
  let rad = (P0.ra + (P0.rb - P0.ra) * tt) * u;
  if (t > 1) rad *= Math.sqrt(Math.max(0, 1 - ((t - 1) / (ext || 1)) ** 2));
  const o = (r2 * 2 - 1) * rad;
  out[0] = ax + dx * t - ey * o;
  out[1] = ay + dy * t + ex * o;
}

export const STIP = { w: 0, h: 0, cdf: null, canvas: null, ctx: null, at: 0, cam: null, pic: null };

function ensureStipCanvas() {
  if (!STIP.canvas && typeof document !== 'undefined') {
    STIP.canvas = document.createElement('canvas');
    STIP.canvas.width = 128;
    STIP.canvas.height = 96;
    STIP.ctx = STIP.canvas.getContext('2d', { willReadFrequently: true });
  }
}

export function stippleTable(src, sw, sh, mirror) {
  ensureStipCanvas();
  const ar = sw / (sh || 1);
  const w = ar >= 1 ? 128 : Math.max(8, Math.round(128 * ar));
  const h = ar >= 1 ? Math.max(8, Math.round(128 / ar)) : 128;
  const c = STIP.canvas;
  const x = STIP.ctx;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  if (mirror) x.setTransform(-1, 0, 0, 1, w, 0);
  x.drawImage(src, 0, 0, w, h);
  x.setTransform(1, 0, 0, 1, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  const n = w * h;
  const lum = new Float32Array(n);
  let lo = 1;
  let hi = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = d[j + 3] / 255;
    const v = ((0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2]) / 255) * a;
    lum[i] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const cdf = new Float32Array(n);
  const span = hi - lo || 1;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const v = (lum[i] - lo) / span;
    acc += 0.004 + v * v;
    cdf[i] = acc;
  }
  for (let i = 0; i < n; i++) cdf[i] /= acc;
  return { w, h, cdf };
}

function stippleAt(T, r0, r1, r2, rect, out) {
  const cdf = T.cdf;
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (cdf[m] < r0) lo = m + 1;
    else hi = m;
  }
  const px = (lo % T.w) + r1;
  const py = ((lo / T.w) | 0) + r2;
  out[0] = toWorldX(rect.x + (px / T.w) * rect.w);
  out[1] = toWorldY(rect.y + (py / T.h) * rect.h);
}

function fitRect(w, h) {
  const s = Math.min((0.8 * DIM.W) / w, (0.8 * DIM.H) / h);
  return { x: (DIM.W - w * s) / 2, y: (DIM.H - h * s) / 2, w: w * s, h: h * s };
}

export function shapeNow(now, video) {
  if (app.shapeMode === 'hand') {
    const camAr = video && video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 4 / 3;
    const f = mp.conns || simActive() ? handFrames(camAr) : null;
    return f ? { kind: 'hand', frames: f } : null;
  }
  if (app.shapeMode === 'camera') {
    if (!app.stream || !video || video.readyState < 2 || !video.videoWidth) return null;
    if (!STIP.cam || now - STIP.at > 33) {
      STIP.cam = stippleTable(video, video.videoWidth, video.videoHeight, true);
      STIP.at = now;
    }
    return { kind: 'stip', T: STIP.cam, rect: fitRect(STIP.cam.w, STIP.cam.h) };
  }
  if (app.shapeMode === 'picture' && STIP.pic) {
    return { kind: 'stip', T: STIP.pic, rect: fitRect(STIP.pic.w, STIP.pic.h) };
  }
  return null;
}

const STEP_OUT = new Float32Array(2);

export function stepPhysics(dt, ctls, video) {
  const { n, pos, vel, home } = P;
  if (!n) return;
  const ks = S.spring * 3;
  const damp = Math.exp(-3.2 * dt);
  const z = VIEW.z;
  const sel = SEL.m;
  const selOnly = SEL.count > 0;
  const F = ctls
    .filter((c) => c.active && c.s !== 0)
    .map((c) => {
      const R = c.R / z;
      return {
        s: c.s,
        hx: toWorldX(c.x),
        hy: toWorldY(c.y),
        R,
        cvx: c.vx / z,
        cvy: c.vy / z,
        sig2: 2 * (0.6 * R) ** 2,
        cut2: (1.8 * R) ** 2,
        gain: (2200 * S.strength) / c.R,
        grab: c.s < 0 ? -c.s : 0,
      };
    });

  const shape = shapeNow(performance.now(), video);
  const rnd = P.rnd;
  const tg = STEP_OUT;
  const nh = shape && shape.kind === 'hand' ? shape.frames.length : 0;

  const eg = EYE.grab && EYE.grab.gen === P.gen ? EYE.grab : null;
  let gax = 0;
  let gay = 0;
  if (eg) {
    let cx = 0;
    let cy = 0;
    for (const i of eg.idx) {
      cx += pos[2 * i];
      cy += pos[2 * i + 1];
    }
    eg.cx = cx / eg.idx.length;
    eg.cy = cy / eg.idx.length;
    gax = (toWorldX(eg.tx) - eg.cx) * 90;
    gay = (toWorldY(eg.ty) - eg.cy) * 90;
  }

  const egDamp = Math.exp(-16 * dt);
  const shapeDamp = Math.exp(-32 * dt);

  for (let i = 0, j = 0; i < n; i++, j += 2) {
    const px = pos[j];
    const py = pos[j + 1];
    let vx = vel[j];
    let vy = vel[j + 1];

    if (eg && eg.m[i]) {
      vx = (vx + gax * dt) * egDamp;
      vy = (vy + gay * dt) * egDamp;
      pos[j] = px + vx * dt;
      pos[j + 1] = py + vy * dt;
      vel[j] = vx;
      vel[j + 1] = vy;
      continue;
    }

    let ax = (home[j] * DIM.W - px) * ks;
    let ay = (home[j + 1] * DIM.H - py) * ks;

    if (shape && (!selOnly || sel[i])) {
      const k3 = 3 * i;
      if (nh) handTarget(shape.frames[i % nh], P.part[i], rnd[k3 + 1], rnd[k3 + 2], tg);
      else stippleAt(shape.T, rnd[k3], rnd[k3 + 1], rnd[k3 + 2], shape.rect, tg);
      ax = (tg[0] - px) * 420;
      ay = (tg[1] - py) * 420;
      vx = (vx + ax * dt) * shapeDamp;
      vy = (vy + ay * dt) * shapeDamp;
      pos[j] = px + vx * dt;
      pos[j + 1] = py + vy * dt;
      vel[j] = vx;
      vel[j + 1] = vy;
      continue;
    }

    const nq = selOnly && !sel[i] ? 0 : F.length;
    for (let q = 0; q < nq; q++) {
      const { s, hx, hy, R, sig2, cut2, gain, grab } = F[q];
      const dx = px - hx;
      const dy = py - hy;
      const d2 = dx * dx + dy * dy;
      if (d2 < cut2) {
        const wgt = Math.exp(-d2 / sig2);
        if (s > 0) {
          const d = Math.sqrt(d2) + 1e-3;
          const m = (Math.max(d, 0.2 * R) * gain * s * wgt) / d;
          ax += dx * m;
          ay += dy * m;
        } else {
          ax += dx * gain * s * wgt;
          ay += dy * gain * s * wgt;
          const c = Math.min(1, grab * wgt * 6 * dt);
          vx += (F[q].cvx - vx) * c;
          vy += (F[q].cvy - vy) * c;
        }
      }
    }

    vx = (vx + ax * dt) * damp;
    vy = (vy + ay * dt) * damp;
    pos[j] = px + vx * dt;
    pos[j + 1] = py + vy * dt;
    vel[j] = vx;
    vel[j + 1] = vy;
  }
}

export function createRenderer(glCanvasInitial, onResize) {
  let glCanvas = glCanvasInitial;
  const R = { gl: null, ctx2d: null, gen: -1, selGen: -1, lostAt: 0, prog: null, posBuf: null, colBuf: null, selBuf: null, selF: null };

  function initGL() {
    const gl = glCanvas.getContext('webgl2', { antialias: false, alpha: false });
    R.gen = -1;
    if (!gl) {
      R.ctx2d = glCanvas.getContext('2d');
      return;
    }
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
      in vec2 aPos; in vec3 aCol; in float aSel;
      uniform vec2 uRes; uniform vec3 uView; uniform float uSize; uniform float uSel;
      out vec3 vCol; out float vA;
      void main() {
        vec2 c = (aPos * uView.x + uView.yz) / uRes * 2.0 - 1.0;
        gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
        float on = aSel * uSel;
        gl_PointSize = uSize * (1.0 + 0.5 * on);
        vCol = aCol;
        vA = uSel > 0.5 ? mix(0.22, 1.0, aSel) : 1.0;
      }`));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
      precision mediump float;
      in vec3 vCol; in float vA; out vec4 o;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float a = vA * smoothstep(1.0, 0.55, r2);
        o = vec4(vCol * a, a);
      }`));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    R.gl = gl;
    R.prog = prog;
    R.posBuf = gl.createBuffer();
    R.colBuf = gl.createBuffer();
    R.selBuf = gl.createBuffer();
    R.selGen = -1;
    R.uRes = gl.getUniformLocation(prog, 'uRes');
    R.uSize = gl.getUniformLocation(prog, 'uSize');
    R.uView = gl.getUniformLocation(prog, 'uView');
    R.uSel = gl.getUniformLocation(prog, 'uSel');
    R.aPos = gl.getAttribLocation(prog, 'aPos');
    R.aCol = gl.getAttribLocation(prog, 'aCol');
    R.aSel = gl.getAttribLocation(prog, 'aSel');
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  function fallbackTo2D() {
    const c = document.createElement('canvas');
    c.id = 'gl';
    glCanvas.replaceWith(c);
    glCanvas = c;
    R.gl = null;
    R.ctx2d = c.getContext('2d');
    R.lostAt = 0;
    P.css = null;
    if (onResize) onResize(c);
  }

  function watchContext(c) {
    c.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      R.lostAt = performance.now();
    });
    c.addEventListener('webglcontextrestored', () => {
      R.lostAt = 0;
      initGL();
    });
  }

  watchContext(glCanvas);
  initGL();

  function render() {
    const dpr = window.devicePixelRatio || 1;
    if (R.gl && R.gl.isContextLost()) {
      if (!R.lostAt) R.lostAt = performance.now();
      if (performance.now() - R.lostAt > 1500) fallbackTo2D();
      else return;
    }
    if (R.gl) {
      const gl = R.gl;
      if (R.gen !== P.gen) {
        gl.bindBuffer(gl.ARRAY_BUFFER, R.colBuf);
        gl.bufferData(gl.ARRAY_BUFFER, P.col, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(R.aCol);
        gl.vertexAttribPointer(R.aCol, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, R.posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, P.pos, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(R.aPos);
        gl.vertexAttribPointer(R.aPos, 2, gl.FLOAT, false, 0, 0);
        R.gen = P.gen;
        R.selGen = -1;
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, R.posBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, P.pos);
      }
      if (R.selGen !== SEL.gen) {
        gl.bindBuffer(gl.ARRAY_BUFFER, R.selBuf);
        if (SEL.full || R.selGen < 0 || !R.selF || R.selF.length !== P.n) {
          if (!R.selF || R.selF.length !== P.n) R.selF = new Float32Array(P.n);
          for (let i = 0; i < P.n; i++) R.selF[i] = SEL.m[i];
          gl.bufferData(gl.ARRAY_BUFFER, R.selF, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(R.aSel);
          gl.vertexAttribPointer(R.aSel, 1, gl.FLOAT, false, 0, 0);
        } else if (SEL.hi >= SEL.lo) {
          for (let i = SEL.lo; i <= SEL.hi; i++) R.selF[i] = SEL.m[i];
          gl.bufferSubData(gl.ARRAY_BUFFER, SEL.lo * 4, R.selF, SEL.lo, SEL.hi - SEL.lo + 1);
        }
        R.selGen = SEL.gen;
        SEL.full = false;
        SEL.lo = Infinity;
        SEL.hi = -1;
      }
      gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      gl.clearColor(0.027, 0.039, 0.071, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(R.uRes, DIM.W, DIM.H);
      gl.uniform1f(R.uSize, S.size * dpr * clamp(Math.sqrt(VIEW.z), 0.7, 3));
      gl.uniform3f(R.uView, VIEW.z, VIEW.x, VIEW.y);
      gl.uniform1f(R.uSel, SEL.count > 0 ? 1 : 0);
      gl.drawArrays(gl.POINTS, 0, P.n);
    } else if (R.ctx2d) {
      const c = R.ctx2d;
      const z = VIEW.z;
      const s = (S.size * clamp(Math.sqrt(z), 0.7, 3)) / z;
      const dim = SEL.count > 0;
      if (!P.css) {
        P.css = Array.from(
          { length: P.n },
          (_, i) => `rgb(${(P.col[3 * i] * 255) | 0},${(P.col[3 * i + 1] * 255) | 0},${(P.col[3 * i + 2] * 255) | 0})`
        );
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#070a12';
      c.fillRect(0, 0, DIM.W, DIM.H);
      c.setTransform(dpr * z, 0, 0, dpr * z, dpr * VIEW.x, dpr * VIEW.y);
      for (let i = 0; i < P.n; i++) {
        c.globalAlpha = dim && !SEL.m[i] ? 0.18 : 1;
        c.fillStyle = P.css[i];
        c.fillRect(P.pos[2 * i] - s / 2, P.pos[2 * i + 1] - s / 2, s, s);
      }
      c.globalAlpha = 1;
    }
  }

  return {
    render,
    getCanvas: () => glCanvas,
    kind: () => (R.gl ? 'webgl2' : '2d'),
  };
}
