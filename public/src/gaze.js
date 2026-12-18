import { OneEuro, clamp, mix } from './math.js';

export const EYE_KEY = 'gesture-cloud.gaze';
export const EYE_PTS = { r: [33, 133, 159, 145, 468], l: [263, 362, 386, 374, 473] };
export const CAL_PTS = [
  [0.5, 0.5], [0.1, 0.1], [0.5, 0.1], [0.9, 0.1], [0.9, 0.5],
  [0.9, 0.9], [0.5, 0.9], [0.1, 0.9], [0.1, 0.5],
];
export const CAL_DWELL = 1.8;
export const CAL_MAX_DWELL = 3.0;
export const CAL_FROM = 0.7;
export const CAL_TO = 1.7;

export function isValidGazeModel(g) {
  if (!g || g.v !== 1 || !Array.isArray(g.mu) || !Array.isArray(g.sd) || !Array.isArray(g.w)) return false;
  if (g.w.length !== 2 || !Array.isArray(g.w[0]) || !Array.isArray(g.w[1])) return false;
  const d = g.mu.length;
  if (d < 1 || g.sd.length !== d || g.w[0].length !== d + 1 || g.w[1].length !== d + 1) return false;
  return g.mu.every(Number.isFinite)
    && g.sd.every((v) => Number.isFinite(v) && v > 0)
    && g.w[0].every(Number.isFinite)
    && g.w[1].every(Number.isFinite)
    && (g.err === undefined || Number.isFinite(g.err));
}

export function createEyeState() {
  let saved = null;
  try {
    const parsed = JSON.parse(localStorage.getItem(EYE_KEY) || 'null');
    if (isValidGazeModel(parsed)) {
      saved = { mu: parsed.mu, sd: parsed.sd, w: parsed.w, err: parsed.err || 0 };
    }
  } catch {
    saved = null;
  }
  return {
    on: false,
    promise: null,
    face: null,
    delegate: '',
    model: saved,
    samples: [],
    recal: [],
    cal: null,
    feat: null,
    seenAt: -1e9,
    fails: 0,
    slow: 0,
    skip: 0,
    fx: new OneEuro(1.5, 0.004, 1),
    fy: new OneEuro(1.5, 0.004, 1),
    ts: 0,
    queued: false,
    x: 0,
    y: 0,
    gazeAt: -1e9,
    win: [],
    fix: null,
    fixN: 0,
    hover: null,
    hoverPlanet: null,
    hoverAt: -1e9,
    grab: null,
    grabAt: -1e9,
    dropAt: -1e9,
    simUntil: 0,
    grid: null,
  };
}

export function eyeOf(L, [o, i, u, d, c], ar) {
  const ox = L[o].x * ar;
  const oy = L[o].y;
  const ex = L[i].x * ar - ox;
  const ey = L[i].y - oy;
  const L2 = ex * ex + ey * ey || 1e-9;
  const px = L[c].x * ar - ox;
  const py = L[c].y - oy;
  return [
    (px * ex + py * ey) / L2,
    (py * ex - px * ey) / L2,
    Math.hypot((L[u].x - L[d].x) * ar, L[u].y - L[d].y) / Math.sqrt(L2),
  ];
}

export function faceFeatures(L, M, ar) {
  const r = eyeOf(L, EYE_PTS.r, ar);
  const l = eyeOf(L, EYE_PTS.l, ar);
  const m = M && M.data;
  return {
    f: [r[0], r[1], l[0], l[1], m ? m[8] : 0, m ? m[9] : 0, L[1].x, L[1].y],
    open: (r[2] + l[2]) / 2,
  };
}

export function solveLin(A, b) {
  const d = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < d; c++) {
    let p = c;
    for (let r = c + 1; r < d; r++) {
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    }
    [M[c], M[p]] = [M[p], M[c]];
    const v = M[c][c] || 1e-12;
    for (let r = 0; r < d; r++) {
      if (r !== c) {
        const k = M[r][c] / v;
        for (let j = c; j <= d; j++) M[r][j] -= k * M[c][j];
      }
    }
  }
  return M.map((row, i) => row[d] / (row[i] || 1e-12));
}

export function gazePredict(m, f) {
  let x = m.w[0][0];
  let y = m.w[1][0];
  for (let k = 0; k < f.length; k++) {
    const z = (f[k] - m.mu[k]) / (m.sd[k] || 1);
    x += m.w[0][k + 1] * z;
    y += m.w[1][k + 1] * z;
  }
  return [x, y];
}

export function ridgeFit(S, lam = 0.01, screenW = 1280, screenH = 800) {
  const d = S[0].f.length;
  const n = S.length;
  const mu = new Array(d).fill(0);
  const sd = new Array(d).fill(0);
  for (const s of S) s.f.forEach((v, k) => { mu[k] += v / n; });
  for (const s of S) s.f.forEach((v, k) => { sd[k] += ((v - mu[k]) ** 2) / n; });
  for (let k = 0; k < d; k++) sd[k] = Math.sqrt(sd[k]) || 1;
  const D = d + 1;
  const A = Array.from({ length: D }, () => new Array(D).fill(0));
  const bx = new Array(D).fill(0);
  const by = new Array(D).fill(0);
  for (const s of S) {
    const z = [1, ...s.f.map((v, k) => (v - mu[k]) / sd[k])];
    const w = s.w || 1;
    for (let i = 0; i < D; i++) {
      bx[i] += w * z[i] * s.x;
      by[i] += w * z[i] * s.y;
      for (let j = 0; j < D; j++) A[i][j] += w * z[i] * z[j];
    }
  }
  for (let i = 1; i < D; i++) A[i][i] += lam * n;
  const model = { mu, sd, w: [solveLin(A, bx), solveLin(A, by)], err: 0 };
  let e = 0;
  for (const s of S) {
    const [x, y] = gazePredict(model, s.f);
    e += ((x - s.x) * screenW) ** 2 + ((y - s.y) * screenH) ** 2;
  }
  model.err = Math.sqrt(e / n);
  return model;
}

export function clusterAt(EYE, P, VIEW, SEL, W, H, gx, gy) {
  if (!P.n) return null;
  const C = 16;
  const gw = Math.ceil(W / C) + 2;
  const gh = Math.ceil(H / C) + 2;
  const N = gw * gh;
  let g = EYE.grid;
  if (!g || g.N !== N) {
    g = EYE.grid = {
      N,
      cnt: new Uint16Array(N),
      box: new Float32Array(N),
      mark: new Uint8Array(N),
      q: new Int32Array(N),
      cell: new Int32Array(0),
    };
  }
  if (g.cell.length !== P.n) g.cell = new Int32Array(P.n);
  const { cnt, box, mark, q, cell } = g;
  const z = VIEW.z;
  const pos = P.pos;
  cnt.fill(0);
  box.fill(0);
  mark.fill(0);

  let inView = 0;
  for (let i = 0; i < P.n; i++) {
    const cx = Math.floor((pos[2 * i] * z + VIEW.x) / C) + 1;
    const cy = Math.floor((pos[2 * i + 1] * z + VIEW.y) / C) + 1;
    if (cx < 1 || cy < 1 || cx >= gw - 1 || cy >= gh - 1) {
      cell[i] = -1;
      continue;
    }
    const k = cy * gw + cx;
    cell[i] = k;
    if (cnt[k] < 65535) cnt[k]++;
    inView++;
  }
  if (!inView) return null;

  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1, k = y * gw + 1; x < gw - 1; x++, k++) {
      box[k] = cnt[k - gw - 1] + cnt[k - gw] + cnt[k - gw + 1]
        + cnt[k - 1] + cnt[k] + cnt[k + 1]
        + cnt[k + gw - 1] + cnt[k + gw] + cnt[k + gw + 1];
    }
  }

  const sig = 0.1 * Math.min(W, H);
  const R = 2.2 * sig;
  const gcx = gx / C + 1;
  const gcy = gy / C + 1;
  const rc = Math.ceil(R / C);
  let best = -1;
  let bs = 0;
  for (let y = Math.max(1, Math.floor(gcy - rc)); y <= Math.min(gh - 2, Math.ceil(gcy + rc)); y++) {
    for (let x = Math.max(1, Math.floor(gcx - rc)); x <= Math.min(gw - 2, Math.ceil(gcx + rc)); x++) {
      const dx = (x + 0.5 - gcx) * C;
      const dy = (y + 0.5 - gcy) * C;
      const d2 = dx * dx + dy * dy;
      if (d2 > R * R) continue;
      const s = box[y * gw + x] * Math.exp(-d2 / (2 * sig * sig));
      if (s > bs) {
        bs = s;
        best = y * gw + x;
      }
    }
  }

  const mean = (inView * 9) / ((gw - 2) * (gh - 2));
  const minBox = Math.max(3, Math.min(18, Math.floor(inView * 0.0025)));
  if (best < 0 || box[best] < Math.max(minBox, 2 * mean)) return null;

  const th = Math.max(Math.min(12, minBox), 0.25 * box[best]);
  const bx = best % gw;
  const by = (best - bx) / gw;
  const Rm2 = ((0.3 * Math.min(W, H)) / C) ** 2;
  let head = 0;
  let tail = 0;
  q[tail++] = best;
  mark[best] = 1;
  while (head < tail) {
    const k = q[head++];
    for (let d = 0; d < 4; d++) {
      const nk = d === 0 ? k - 1 : d === 1 ? k + 1 : d === 2 ? k - gw : k + gw;
      if (mark[nk] || box[nk] < th) continue;
      const nx = nk % gw;
      const ny = (nk - nx) / gw;
      if (nx < 1 || ny < 1 || nx >= gw - 1 || ny >= gh - 1 || (nx - bx) ** 2 + (ny - by) ** 2 > Rm2) continue;
      mark[nk] = 1;
      q[tail++] = nk;
    }
  }

  let n = 0;
  let onSel = 0;
  for (let i = 0; i < P.n; i++) {
    if (cell[i] >= 0 && mark[cell[i]]) {
      n++;
      if (SEL.m[i]) onSel++;
    }
  }
  const minPts = Math.max(2, Math.min(8, Math.floor(inView * 0.0015)));
  if (n < minPts) return null;
  const sel = SEL.count > 0 && onSel >= 0.5 * n;
  const idx = new Int32Array(sel ? SEL.count : n);
  for (let i = 0, j = 0; i < P.n; i++) {
    if (sel ? SEL.m[i] : cell[i] >= 0 && mark[cell[i]]) idx[j++] = i;
  }
  return { idx, sel };
}

export function stepCalibration(EYE, f, t, screenW, screenH) {
  const C = EYE.cal;
  if (!C) return { completed: false };
  if (!f) {
    C.t0 = -1;
    C.lastT = t;
    C.got = [];
    return { completed: false };
  }
  if (C.t0 < 0) C.t0 = t;
  C.lastT = t;
  const age = t - C.t0;
  const [tx, ty] = CAL_PTS[C.i];
  if (age >= CAL_FROM && age <= CAL_TO + (age > CAL_DWELL ? 1.0 : 0)) {
    C.got.push({ f, x: tx, y: ty });
  }
  // Normal completion at 1.8s when >= 6 samples; at low FPS (< 6 fps), extend dwell up to 3.0s
  // and accept >= 3 settled samples so calibration never deadlocks in an infinite loop.
  if (age < CAL_DWELL) return { completed: false };
  if (C.got.length < 6 && age < CAL_MAX_DWELL) return { completed: false };

  const minSamples = age >= CAL_MAX_DWELL ? 3 : 6;
  if (C.got.length >= minSamples) {
    C.all.push(...C.got);
    C.i++;
  }
  C.got = [];
  C.t0 = -1;
  if (C.i < CAL_PTS.length) return { completed: false };

  EYE.cal = null;
  EYE.samples = C.all;
  EYE.recal = [];
  const fitted = ridgeFit(EYE.samples, 0.01, screenW, screenH);
  if (!isValidGazeModel({ v: 1, ...fitted })) {
    return { completed: true, failed: true, model: EYE.model };
  }
  EYE.model = fitted;
  EYE.fx.reset();
  EYE.fy.reset();
  return { completed: true, failed: false, model: EYE.model };
}

export function stepFixation(EYE, W, H, sx, sy, t, freezeUntil, onFixation, onHover) {
  const nx = EYE.fx.filter(clamp(sx, -0.1 * W, 1.1 * W), t);
  const ny = EYE.fy.filter(clamp(sy, -0.1 * H, 1.1 * H), t);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
  EYE.x = nx;
  EYE.y = ny;
  EYE.gazeAt = performance.now();
  if (EYE.gazeAt < freezeUntil) {
    EYE.win.length = 0;
    return;
  }
  const win = EYE.win;
  const D = clamp(0.06 * Math.min(W, H), 45, 90);
  win.push({ x: EYE.x, y: EYE.y, t });
  while (win.length > 2 && t - win[0].t > 0.12) win.shift();
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let mx = 0;
  let my = 0;
  for (const p of win) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
    mx += p.x / win.length;
    my += p.y / win.length;
  }
  if (x1 - x0 + y1 - y0 > D || t - win[0].t < 0.08) return;
  const F = EYE.fix;
  if (!F || Math.hypot(mx - F.x, my - F.y) > D) {
    EYE.fix = { x: mx, y: my, id: ++EYE.fixN, f: EYE.feat };
    if (onFixation) onFixation(EYE.fix, t, true);
    if (EYE.grab) {
      EYE.grab.tx = mx;
      EYE.grab.ty = my;
    } else if (onHover) {
      onHover();
    }
  } else {
    F.x = mix(F.x, mx, 0.2);
    F.y = mix(F.y, my, 0.2);
    if (onFixation) onFixation(F, t, false);
    if (!EYE.grab && performance.now() - EYE.hoverAt > 250 && onHover) onHover();
  }
}
