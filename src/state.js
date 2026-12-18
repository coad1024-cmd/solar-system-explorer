import { OneEuro, clamp, clamp01 } from './math.js';
import { createEyeState } from './gaze.js';
import { createVisionState } from './vision-classic.js';
import { POSE_TH_DEFAULT, POSE_TH_RANGE } from './pose.js';

export const UI_KEY = 'gesture-cloud.ui';
export const TH_KEY = 'gesture-cloud.poseTh';

export const S = {
  skin: 0.10,
  motion: 40,
  reach: 1,
  strength: 1,
  spring: 0.8,
  size: 2.5,
  smooth: 0.5,
  predict: 1,
  pan: 1.5,
};

export const DIM = { W: typeof innerWidth !== 'undefined' ? innerWidth : 1280, H: typeof innerHeight !== 'undefined' ? innerHeight : 800 };

export const VIEW = { z: 1, x: 0, y: 0 };

export const toWorldX = (sx) => (sx - VIEW.x) / VIEW.z;
export const toWorldY = (sy) => (sy - VIEW.y) / VIEW.z;
export const toScreenX = (n) => ((n - 0.5) * 1.3 + 0.5) * DIM.W;
export const toScreenY = (n) => ((n - 0.5) * 1.3 + 0.5) * DIM.H;

export function clampView() {
  VIEW.x = clamp(VIEW.x, 0.2 * DIM.W - DIM.W * VIEW.z, 0.8 * DIM.W);
  VIEW.y = clamp(VIEW.y, 0.2 * DIM.H - DIM.H * VIEW.z, 0.8 * DIM.H);
}

export function setView(z, wx, wy, sx, sy, shouldClamp = false) {
  VIEW.z = clamp(z, 0.3, 12);
  VIEW.x = sx - wx * VIEW.z;
  VIEW.y = sy - wy * VIEW.z;
  if (shouldClamp) clampView();
}

export function zoomAt(f, sx, sy) {
  setView(VIEW.z * f, toWorldX(sx), toWorldY(sy), sx, sy, true);
}

export const viewMoved = () => Math.abs(VIEW.z - 1) > 0.005 || Math.abs(VIEW.x) > 0.5 || Math.abs(VIEW.y) > 0.5;
export function resetView() {
  VOICE.anim = null;
  VIEW.z = 1;
  VIEW.x = 0;
  VIEW.y = 0;
}

export const V = createVisionState(192, 144);
export const EYE = createEyeState();

export const Calib = { fist: null, open: null, pending: null };

export const P = { n: 0, pos: null, vel: null, home: null, col: null, css: null, rnd: null, part: null, gen: 0 };

export const SEL = { m: new Uint8Array(0), count: 0, gen: 0, lo: Infinity, hi: -1, full: true };

export function selSet(m, count) {
  SEL.m = m;
  SEL.count = count;
  SEL.gen++;
  SEL.full = true;
}

export function selClear() {
  selSet(new Uint8Array(P.n), 0);
}

export function selPaint(ax, ay, bx, by, r) {
  const { pos, n } = P;
  const m = SEL.m;
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy || 1e-9;
  const r2 = r * r;
  const x0 = Math.min(ax, bx) - r;
  const x1 = Math.max(ax, bx) + r;
  const y0 = Math.min(ay, by) - r;
  const y1 = Math.max(ay, by) + r;
  let added = 0;
  for (let i = 0; i < n; i++) {
    if (m[i]) continue;
    const px = pos[2 * i];
    const py = pos[2 * i + 1];
    if (px < x0 || px > x1 || py < y0 || py > y1) continue;
    const t = clamp01(((px - ax) * dx + (py - ay) * dy) / L2);
    const qx = ax + dx * t - px;
    const qy = ay + dy * t - py;
    if (qx * qx + qy * qy < r2) {
      m[i] = 1;
      added++;
      if (i < SEL.lo) SEL.lo = i;
      if (i > SEL.hi) SEL.hi = i;
    }
  }
  if (added) {
    SEL.count += added;
    SEL.gen++;
  }
  return added;
}

export function selectedNear(x, y, r) {
  if (!SEL.count) return false;
  for (let i = 0; i < P.n; i++) {
    if (SEL.m[i] && Math.hypot(P.pos[2 * i] - x, P.pos[2 * i + 1] - y) < r) return true;
  }
  return false;
}

export function selPolygon(poly) {
  const every = Math.ceil(poly.length / 2 / 200);
  if (every > 1) poly = poly.filter((_, j) => ((j >> 1) % every) === 0);
  const { pos, n } = P;
  const k = poly.length / 2;
  const m = new Uint8Array(n);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  let count = 0;
  for (let a = 0; a < k; a++) {
    x0 = Math.min(x0, poly[2 * a]);
    x1 = Math.max(x1, poly[2 * a]);
    y0 = Math.min(y0, poly[2 * a + 1]);
    y1 = Math.max(y1, poly[2 * a + 1]);
  }
  for (let i = 0; i < n; i++) {
    const px = pos[2 * i];
    const py = pos[2 * i + 1];
    if (px < x0 || px > x1 || py < y0 || py > y1) continue;
    let inside = false;
    for (let a = 0, b = k - 1; a < k; b = a++) {
      const ay = poly[2 * a + 1];
      const by = poly[2 * b + 1];
      if ((ay > py) !== (by > py) && px < poly[2 * a] + ((py - ay) * (poly[2 * b] - poly[2 * a])) / (by - ay)) {
        inside = !inside;
      }
    }
    if (inside) {
      m[i] = 1;
      count++;
    }
  }
  selSet(m, count);
  return count;
}

export function selCentroid() {
  if (!SEL.count) return [DIM.W / 2, DIM.H / 2];
  let x = 0;
  let y = 0;
  for (let i = 0; i < P.n; i++) {
    if (SEL.m[i]) {
      x += P.pos[2 * i];
      y += P.pos[2 * i + 1];
    }
  }
  return [x / SEL.count, y / SEL.count];
}

export const VOICE = {
  on: false,
  gen: 0,
  promise: null,
  model: null,
  rec: null,
  ctx: null,
  stream: null,
  node: null,
  src: null,
  anchor: Infinity,
  sent: 0,
  partial: '',
  hist: [],
  back: [],
  undo: [],
  anim: null,
  freezeUntil: 0,
  cap: null,
  heard: 0,
  acted: 0,
  pendingWord: null,
};

export function pushUndo(restoreView = false) {
  VOICE.undo.push({
    view: { ...VIEW },
    m: SEL.m.slice(),
    count: SEL.count,
    gen: P.gen,
    back: VOICE.back.slice(),
    restoreView,
  });
  if (VOICE.undo.length > 30) VOICE.undo.shift();
}

export function undoState() {
  const u = VOICE.undo.pop();
  if (!u) return false;
  VOICE.anim = null;
  if (u.restoreView) {
    Object.assign(VIEW, u.view);
    VOICE.back = u.back;
  }
  if (u.gen === P.gen) selSet(u.m, u.count);
  return true;
}

export const posCutoff = () => 4 - 3.3 * S.smooth;

export const makeCtl = () => ({
  active: false,
  x: DIM.W / 2,
  y: DIM.H / 2,
  vx: 0,
  vy: 0,
  R: 160,
  s: 0,
  o: 0.5,
  mode: 'none',
  lost: 0,
  t: 0,
  res: null,
  hand: null,
  pose: 'none',
  cand: 'none',
  candT: 0,
  act: 'none',
  spent: false,
  tx: DIM.W / 2,
  ty: DIM.H / 2,
  lx: 0,
  ly: 0,
  px: 0,
  py: 0,
  selBefore: 0,
  selT: 0,
  selStartX: 0,
  selStartY: 0,
  selMoved: false,
  selAdded: false,
  pendingClear: false,
  coolUntil: 0,
  calm: false,
  fx: DIM.W / 2,
  fy: DIM.H / 2,
  f: {
    x: new OneEuro(2, 0.02, 2.5),
    y: new OneEuro(2, 0.02, 2.5),
    o: new OneEuro(2.5, 3, 2.5),
    R: new OneEuro(0.5, 0),
    tx: new OneEuro(2, 0.02, 2.5),
    ty: new OneEuro(2, 0.02, 2.5),
  },
});

export const ctls = [makeCtl(), makeCtl()];
export const ctl = ctls[0];
export const primary = () => ctls.find((c) => c.active) || ctl;

export const mouse = {
  x: DIM.W / 2,
  y: DIM.H / 2,
  inside: false,
  buttons: 0,
  shift: false,
  px: DIM.W / 2,
  py: DIM.H / 2,
  lasso: false,
  pan: false,
  panBtn: 0,
  wheelAt: 0,
};

export const TOUCH = {
  pts: new Map(),
  pinch: null,
  downAt: 0,
  downX: 0,
  downY: 0,
  moved: 0,
  lastTap: 0,
  lastX: 0,
  lastY: 0,
};

export const G = { zoom: null, lasso: null, snap: null, t: 0, resetAt: null, handAt: null };

export const COACH = { msg: '', until: 0, tip: 0, tipAt: 0 };

export function say(msg, ms = 3000) {
  COACH.msg = msg;
  COACH.until = performance.now() + ms;
  const live = typeof document !== 'undefined' ? document.getElementById('say') : null;
  if (live) {
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = msg; });
  }
}

export const mp = {
  promise: null,
  rec: null,
  conns: null,
  ts: 0,
  hands: [],
  delegate: '',
  gpu: '',
  fails: 0,
  busy: false,
  mod: null,
  files: null,
  bundle: null,
  worker: null,
  sent: new Map(),
  wait: new Map(),
  nextId: 1,
  refused: [],
};

export const flow = { phase: 'idle', t: 0, hold: 0, left: 0 };

export const lat = { ring: [], inf: [], clock: 'none', hasCapture: false, last: 0, age: null, infMs: 0, capAt: 0 };

export function ringPush(a, v) {
  a.push(v);
  if (a.length > 90) a.shift();
}

export function pct(a, q) {
  if (!a.length) return NaN;
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.floor(q * b.length))];
}

export const REC = { clips: [], active: null };

export const app = {
  source: 'mouse',
  engine: typeof location !== 'undefined' && location.protocol.startsWith('http') ? 'mediapipe' : 'classic',
  mpPossible: typeof location !== 'undefined' && location.protocol.startsWith('http'),
  engineNote: '',
  statusError: '',
  busy: false,
  stream: null,
  lastVideoTime: -1,
  dragMode: 'points',
  shapeMode: 'off',
  showMask: true,
  camVisible: true,
  camStarting: false,
  camTok: 0,
  simUntil: 0,
  poseTh: (() => {
    try {
      const saved = JSON.parse(typeof localStorage !== 'undefined' ? (localStorage.getItem(TH_KEY) || 'null') : 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        const merged = { ...POSE_TH_DEFAULT };
        for (const [k, [lo, hi]] of Object.entries(POSE_TH_RANGE)) {
          if (Number.isFinite(saved[k])) merged[k] = clamp(saved[k], lo, hi);
        }
        if (merged.open < merged.fist + 0.05) {
          merged.fist = POSE_TH_DEFAULT.fist;
          merged.open = POSE_TH_DEFAULT.open;
        }
        return merged;
      }
    } catch {}
    return { ...POSE_TH_DEFAULT };
  })(),
};

export const simActive = () => performance.now() < app.simUntil;
export const mpCamera = () => app.source === 'camera' && app.engine === 'mediapipe';
export const eyesLive = () => (EYE.on && !!EYE.face) || performance.now() < EYE.simUntil;
export const faceSeen = () => performance.now() - EYE.seenAt < 600;
export const usingMouse = () => app.source === 'mouse' && !simActive();
export const handsGuide = () => mpCamera() || simActive();
