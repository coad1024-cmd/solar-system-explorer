import { clamp, clamp01, lin } from './math.js';

export function createVisionState(w = 192, h = 144) {
  return {
    w,
    h,
    canvas: null,
    ctx: null,
    frame: null,
    bg: null,
    hist: null,
    mask: null,
    tmp: null,
    labels: null,
    queue: null,
    dist: null,
    track: null,
    bgCapture: null,
    maskImg: null,
    maskCanvas: null,
  };
}

export function visionResize(V, w, h, mkCanvas) {
  const safeW = Math.max(16, Math.round(Number.isFinite(w) && w > 0 ? w : 192));
  const safeH = Math.max(12, Math.round(Number.isFinite(h) && h > 0 ? h : 144));
  V.w = safeW;
  V.h = safeH;
  if (mkCanvas) {
    V.canvas = mkCanvas(safeW, safeH);
    V.ctx = V.canvas.getContext('2d', { willReadFrequently: true });
    V.maskCanvas = mkCanvas(safeW, safeH);
    V.maskImg = new ImageData(safeW, safeH);
  }
  const n = safeW * safeH;
  V.mask = new Uint8Array(n);
  V.tmp = new Uint8Array(n);
  V.labels = new Int32Array(n);
  V.queue = new Int32Array(n);
  V.dist = new Uint16Array(n);
  V.frame = null;
  V.bg = null;
  V.hist = null;
  V.track = null;
  V.bgCapture = null;
}

export function binOf(r, g, b) {
  const cb = clamp(128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 0, 255);
  const cr = clamp(128 + 0.5 * r - 0.418688 * g - 0.081312 * b, 0, 255);
  return ((cb >> 3) << 5) | (cr >> 3);
}

export function sampleBox(V) {
  const s = Math.max(4, Math.round(V.w * 0.12));
  return { x: Math.round(V.w / 2 - s / 2), y: Math.round(V.h / 2 - s / 2), s };
}

export function startBackgroundCapture(V, done, need = 8) {
  V.bgCapture = { n: 0, need, acc: new Float32Array(V.w * V.h * 3), done };
}

export function feedBackground(V, px) {
  const b = V.bgCapture;
  if (!b) return false;
  const n = V.w * V.h;
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    b.acc[k] += px[j];
    b.acc[k + 1] += px[j + 1];
    b.acc[k + 2] += px[j + 2];
  }
  if (++b.n >= b.need) {
    for (let k = 0; k < b.acc.length; k++) b.acc[k] /= b.n;
    V.bg = b.acc;
    V.bgCapture = null;
    if (b.done) b.done();
    return true;
  }
  return false;
}

// Only adapt background during active tracking, and skip adaptation when a hand
// or large foreground movement is present without a clean palm lock so stationary
// hands/arms are never absorbed into V.bg.
export function adaptBackground(V, px, res, phase = 'tracking') {
  if (!V.bg || phase !== 'tracking') return;
  const { w, h, bg, mask } = V;
  const n = w * h;
  if (!res || !res.found) {
    let fgCount = 0;
    for (let i = 0; i < n; i++) if (mask[i]) fgCount++;
    if (fgCount > n * 0.05) return;
  }
  const a = 0.015;
  const R2 = res && res.found ? (res.Rc * 1.15 + 4) ** 2 : -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (mask[i]) continue;
      if (R2 > 0) {
        const dx = x - res.x;
        const dy = y - res.y;
        if (dx * dx + dy * dy < R2) continue;
      }
      const j = i * 4;
      const k = i * 3;
      bg[k] += (px[j] - bg[k]) * a;
      bg[k + 1] += (px[j + 1] - bg[k + 1]) * a;
      bg[k + 2] += (px[j + 2] - bg[k + 2]) * a;
    }
  }
}

export function sampleColour(V, px) {
  const { x, y, s } = sampleBox(V);
  const raw = new Float32Array(1024);
  let count = 0;
  for (let yy = y; yy < y + s; yy++) {
    for (let xx = x; xx < x + s; xx++) {
      const j = (yy * V.w + xx) * 4;
      const r = px[j];
      const g = px[j + 1];
      const b = px[j + 2];
      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      if (Y < 20 || Y > 252) continue;
      raw[binOf(r, g, b)] += 1;
      count++;
    }
  }
  if (count < s * s * 0.3) return false;
  const hist = new Float32Array(1024);
  let max = 0;
  for (let a = 0; a < 32; a++) {
    for (let c = 0; c < 32; c++) {
      let sum = 0;
      for (let da = -1; da <= 1; da++) {
        for (let dc = -1; dc <= 1; dc++) {
          const aa = a + da;
          const cc = c + dc;
          if (aa < 0 || aa > 31 || cc < 0 || cc > 31) continue;
          const wgt = da === 0 && dc === 0 ? 4 : da === 0 || dc === 0 ? 2 : 1;
          sum += raw[aa * 32 + cc] * wgt;
        }
      }
      hist[a * 32 + c] = sum;
      if (sum > max) max = sum;
    }
  }
  if (max <= 0) return false;
  for (let k = 0; k < 1024; k++) hist[k] /= max;
  V.hist = hist;
  V.track = { x: V.w / 2, y: V.h / 2 };
  return true;
}

export function segment(V, px, skinThreshold, motionThreshold) {
  const { w, h, mask, tmp, bg, hist } = V;
  const n = w * h;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = px[j];
    const g = px[j + 1];
    const b = px[j + 2];
    let on = 1;
    if (hist) {
      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      on = Y >= 20 && Y <= 252 && hist[binOf(r, g, b)] > skinThreshold ? 1 : 0;
    }
    if (on && bg) {
      const k = i * 3;
      const diff = Math.abs(r - bg[k]) + Math.abs(g - bg[k + 1]) + Math.abs(b - bg[k + 2]);
      on = diff > motionThreshold ? 1 : 0;
    }
    tmp[i] = on;
  }
  mask.fill(0);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const s = tmp[i - w - 1] + tmp[i - w] + tmp[i - w + 1]
        + tmp[i - 1] + tmp[i] + tmp[i + 1]
        + tmp[i + w - 1] + tmp[i + w] + tmp[i + w + 1];
      mask[i] = s >= 5 ? 1 : 0;
    }
  }
}

export function pickBlob(V) {
  const { w, h, mask, labels, queue } = V;
  const n = w * h;
  const minArea = n * 0.004;
  labels.fill(0);
  let lab = 0;
  let best = null;
  for (let i0 = 0; i0 < n; i0++) {
    if (!mask[i0] || labels[i0]) continue;
    lab++;
    let head = 0;
    let tail = 0;
    let sx = 0;
    let sy = 0;
    queue[tail++] = i0;
    labels[i0] = lab;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      sx += x;
      sy += y;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = lab; queue[tail++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = lab; queue[tail++] = p + 1; }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = lab; queue[tail++] = p - w; }
      if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = lab; queue[tail++] = p + w; }
    }
    if (tail < minArea) continue;
    const cx = sx / tail;
    const cy = sy / tail;
    let score = tail;
    if (V.track) {
      const d = Math.hypot(cx - V.track.x, cy - V.track.y) / w;
      score = tail / (1 + (d / 0.15) ** 2);
    }
    if (!best || score > best.score) best = { lab, area: tail, cx, cy, score };
  }
  return best;
}

export function palmCentre(V, lab) {
  const { w, h, labels, dist } = V;
  const n = w * h;
  for (let i = 0; i < n; i++) dist[i] = labels[i] === lab ? 65535 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!dist[i]) continue;
      let v = Math.min(dist[i], x > 0 ? dist[i - 1] + 3 : 3);
      if (y > 0) v = Math.min(v, dist[i - w] + 3, x > 0 ? dist[i - w - 1] + 4 : 4, x < w - 1 ? dist[i - w + 1] + 4 : 4);
      else v = Math.min(v, 3);
      dist[i] = v;
    }
  }
  let bv = 0;
  let bi = 0;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!dist[i]) continue;
      let v = Math.min(dist[i], x < w - 1 ? dist[i + 1] + 3 : 3);
      if (y < h - 1) v = Math.min(v, dist[i + w] + 3, x < w - 1 ? dist[i + w + 1] + 4 : 4, x > 0 ? dist[i + w - 1] + 4 : 4);
      else v = Math.min(v, 3);
      dist[i] = v;
      if (v > bv) { bv = v; bi = i; }
    }
  }
  const bx = bi % w;
  const by = (bi - bx) / w;
  const R = Math.ceil((bv / 3) * 1.5);
  let sx = 0;
  let sy = 0;
  let c = 0;
  for (let y = Math.max(0, by - R); y <= Math.min(h - 1, by + R); y++) {
    for (let x = Math.max(0, bx - R); x <= Math.min(w - 1, bx + R); x++) {
      if (dist[y * w + x] >= bv - 3) { sx += x; sy += y; c++; }
    }
  }
  if (!c) return { x: bx, y: by, r: bv / 3 };
  return { x: sx / c, y: sy / c, r: bv / 3 };
}

export function convexHull(f) {
  const n = f.length / 2;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => f[2 * a] - f[2 * b] || f[2 * a + 1] - f[2 * b + 1]);
  const cross = (o, a, b) => (f[2 * a] - f[2 * o]) * (f[2 * b + 1] - f[2 * o + 1]) - (f[2 * a + 1] - f[2 * o + 1]) * (f[2 * b] - f[2 * o]);
  const lo = [];
  const up = [];
  for (const i of idx) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], i) <= 0) lo.pop();
    lo.push(i);
  }
  for (let k = n - 1; k >= 0; k--) {
    const i = idx[k];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], i) <= 0) up.pop();
    up.push(i);
  }
  lo.pop();
  up.pop();
  const out = [];
  for (const i of lo.concat(up)) out.push(f[2 * i], f[2 * i + 1]);
  return out;
}

export function polyAreaPerim(H) {
  let a = 0;
  let p = 0;
  const m = H.length;
  for (let k = 0; k < m; k += 2) {
    const x1 = H[k];
    const y1 = H[k + 1];
    const x2 = H[(k + 2) % m];
    const y2 = H[(k + 3) % m];
    a += x1 * y2 - x2 * y1;
    p += Math.hypot(x2 - x1, y2 - y1);
  }
  return { a: Math.abs(a) / 2, p };
}

export function distToHull(px, py, H) {
  if (H.length < 4) return 0;
  let best = Infinity;
  const m = H.length;
  for (let k = 0; k < m; k += 2) {
    const ax = H[k];
    const ay = H[k + 1];
    const dx = H[(k + 2) % m] - ax;
    const dy = H[(k + 3) % m] - ay;
    const L2 = dx * dx + dy * dy || 1;
    const t = clamp(((px - ax) * dx + (py - ay) * dy) / L2, 0, 1);
    const ex = ax + t * dx - px;
    const ey = ay + t * dy - py;
    const d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export function ringRuns(ring) {
  const K = ring.length;
  const start = ring.indexOf(0);
  if (start < 0) return [{ start: 0, len: K }];
  const runs = [];
  let len = 0;
  let s = 0;
  for (let k = 1; k <= K; k++) {
    const i = (start + k) % K;
    if (ring[i]) {
      if (!len) s = i;
      len++;
    } else if (len) {
      runs.push({ start: s, len });
      len = 0;
    }
  }
  return runs;
}

export function handShape(V, lab, pc) {
  const { w, h, labels } = V;
  const r = pc.r;
  const Rc = 3.3 * r;
  const Rc2 = Rc * Rc;
  const Rin2 = Math.max(0, Rc - 1.5) ** 2;
  const x0 = Math.max(0, Math.floor(pc.x - Rc));
  const x1 = Math.min(w - 1, Math.ceil(pc.x + Rc));
  const y0 = Math.max(0, Math.floor(pc.y - Rc));
  const y1 = Math.min(h - 1, Math.ceil(pc.y + Rc));
  let area = 0;
  const pts = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (labels[i] !== lab) continue;
      const dx = x - pc.x;
      const dy = y - pc.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > Rc2) continue;
      area++;
      if (
        d2 > Rin2 || x === 0 || y === 0 || x === w - 1 || y === h - 1
        || labels[i - 1] !== lab || labels[i + 1] !== lab
        || labels[i - w] !== lab || labels[i + w] !== lab
      ) {
        pts.push(x, y);
      }
    }
  }
  const hull = convexHull(pts);
  const { a, p } = polyAreaPerim(hull);
  const solidity = hull.length >= 6 ? Math.min(1, area / (a + p / 2 + 1)) : 1;
  let depth = 0;
  if (hull.length >= 6) {
    for (let k = 0; k < pts.length; k += 2) {
      const d = distToHull(pts[k], pts[k + 1], hull);
      if (d > depth) depth = d;
    }
  }
  const K = 96;
  const R1 = 1.9 * r;
  const ring = new Uint8Array(K);
  for (let k = 0; k < K; k++) {
    const t = (k / K) * Math.PI * 2;
    const x = Math.round(pc.x + Math.cos(t) * R1);
    const y = Math.round(pc.y + Math.sin(t) * R1);
    ring[k] = x >= 0 && x < w && y >= 0 && y < h && labels[y * w + x] === lab ? 1 : 0;
  }
  const runs = ringRuns(ring);
  let fingers = 0;
  for (const run of runs) {
    const deg = (run.len * 360) / K;
    if (deg >= 5 && deg <= 40) {
      run.finger = true;
      fingers++;
    }
  }
  return { hull, solidity, depth: depth / r, fingers: Math.min(5, fingers), runs, R1, Rc, K };
}

export function analyzeClassic(V, px, skinThreshold, motionThreshold) {
  if (!V.hist && !V.bg) return { found: false, why: 'uncalibrated' };
  segment(V, px, skinThreshold, motionThreshold);
  const blob = pickBlob(V);
  if (!blob) return { found: false, why: 'none' };
  const pc = palmCentre(V, blob.lab);
  if (pc.r < 2.5) return { found: false, why: 'small' };
  return { found: true, lab: blob.lab, area: blob.area, x: pc.x, y: pc.y, r: pc.r, ...handShape(V, blob.lab, pc) };
}

export const classicFeaturesOf = (res) => [res.depth / 2, 1 - res.solidity, res.fingers / 5];

export function projectCalib(Calib, f, fallback) {
  const { fist, open } = Calib;
  if (fist && open && fist.length === f.length) {
    let num = 0;
    let den = 0;
    for (let k = 0; k < f.length; k++) {
      const d = open[k] - fist[k];
      num += (f[k] - fist[k]) * d;
      den += d * d;
    }
    if (den > 1e-4) return clamp01(num / den);
  }
  return fallback;
}

export function opennessClassic(Calib, res) {
  return projectCalib(
    Calib,
    classicFeaturesOf(res),
    clamp01(0.45 * lin(res.depth, 0.5, 1.5) + 0.35 * lin(1 - res.solidity, 0.12, 0.36) + 0.2 * (res.fingers / 5))
  );
}
