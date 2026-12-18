import { CAL_DWELL, CAL_MAX_DWELL, CAL_PTS } from './gaze.js';
import { clamp, mix } from './math.js';
import { POSES, POSE_TH_DEFAULT, confusion, fitThresholds, handPose } from './pose.js';
import { convexHull, sampleBox } from './vision-classic.js';
import { ACT_COLOUR, brushR, finishLasso, lassoAdd } from './gestures.js';
import { PLANETS, PLANET_MAP, SOLAR, currentQuizPrompt, drawSolar, planetAtScreen } from './solar.js';
import {
  COACH, Calib, DIM, EYE, G, P, REC, S, SEL, TH_KEY, TOUCH, UI_KEY, V, VIEW, VOICE,
  app, ctl, ctls, faceSeen, handsGuide, lat, mouse, mp, mpCamera, pct, primary,
  pushUndo, say, selClear, undoState, usingMouse, viewMoved,
  eyesLive, flow,
} from './state.js';

const $ = (id) => document.getElementById(id);

const IS_MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '');
const MOD_LABEL = IS_MAC ? '⌘ + drag' : 'Ctrl + drag';

const CHIPS = {
  hands: [
    ['select', 'Pinch', 'pick a planet or paint'],
    ['gather', 'Fist', 'swirl dust · grab gazed'],
    ['scatter', 'Spread', 'push space dust away'],
    ['pan', 'Flat palm', 'glide across space'],
    ['draw', 'Point', 'circle a planet or belt'],
    ['zoom', 'Pinch both', 'pull apart to zoom in'],
  ],
  basic: [
    ['gather', 'Fist', 'gather asteroids'],
    ['scatter', 'Spread', 'scatter space dust'],
  ],
  mouse: [
    ['select', 'Click', 'inspect a planet'],
    ['pan', 'Drag', 'glide across space'],
    ['zoom', 'Wheel', 'zoom in & out'],
    ['gather', 'Swirl mode', 'gather / scatter dust'],
    ['draw', MOD_LABEL, 'loop to select'],
    ['clear', 'Space · Z', 'pause orbits · reset'],
  ],
  eyes: [
    ['look', 'Look', 'aim at a planet or belt'],
    ['grab', 'Fist', 'fly to planet or grab dust'],
    ['move', 'Look again', 'move asteroids there'],
    ['drop', 'Open hand', 'release dust'],
    ['zoom', 'Pinch both', 'zoom in on planets'],
  ],
};

const TIPS = {
  none: [
    'Click or pinch any planet (or tap a pill above) to fly there and read its facts!',
    'Press Space Mission in the panel to hunt planets from science clues.',
    'Point one finger and draw a loop around a planet or asteroid belt to select it.',
    'Hold a flat palm and glide to pan across space; hold both palms flat to reset.',
    'Pause orbits or switch between Kid View and True Scale to compare planet sizes!',
    'Press S and the asteroid dust forms the shape of your hand.',
  ],
  sel: [
    'Pinch with both hands, then pull them apart to zoom closer.',
    'A fist now gathers only your selected asteroids.',
    'Click or pinch any planet to focus on it and hear fun space facts.',
  ],
};

const ACT_TEXT = {
  gather: 'fist · gather',
  scatter: 'spread · scatter',
  pan: 'flat palm · pan',
  select: 'pinch · select',
  draw: 'point · draw',
  zoom: 'two pinches · zoom',
  hover: 'relaxed · no force',
};

const STATS = {
  classic: [
    ['v-open', 'openness'],
    ['v-fingers', 'fingers on the ring'],
    ['v-sol', 'solidity (area ÷ hull)'],
    ['v-depth', 'deepest gap ÷ palm'],
    ['v-fps', 'vision fps'],
    ['v-lat', 'capture → hand, median · p95'],
    ['v-inf', 'vision work per frame'],
    ['v-cam', 'camera'],
    ['v-sel', 'selected · zoom'],
  ],
  mediapipe: [
    ['v-open', 'openness'],
    ['v-pose', 'pose'],
    ['v-gesture', 'MediaPipe gesture'],
    ['v-ext', 'fingers straight'],
    ['v-spread', 'fingers spread'],
    ['v-thumb', 'thumb out'],
    ['v-pinch', 'pinch · bunch'],
    ['v-hands', 'hands'],
    ['v-eyes', 'eyes'],
    ['v-fps', 'vision fps'],
    ['v-lat', 'capture → hand, median · p95'],
    ['v-inf', 'hand model per frame (worker round trip)'],
    ['v-cam', 'camera'],
    ['v-sel', 'selected · zoom'],
  ],
};

export const ui = { panelMin: false, guideMin: false };
try {
  const u = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
  ui.panelMin = u.panelMin === true;
  ui.guideMin = u.guideMin === true;
} catch {}

export function applyUi(save = false) {
  if (save) {
    try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch {}
  }
  const b = $('panel-min');
  const label = ui.panelMin ? 'Show the panel (H)' : 'Minimise the panel (H)';
  $('panel').classList.toggle('min', ui.panelMin);
  b.setAttribute('aria-expanded', String(!ui.panelMin));
  b.setAttribute('aria-label', label);
  b.title = label;
  document.body.classList.toggle('panel-open', !ui.panelMin);
  $('guide').classList.toggle('min', ui.guideMin);
  $('guide-show').hidden = !ui.guideMin;
}

export const togglePanel = () => { ui.panelMin = !ui.panelMin; applyUi(true); };
export const toggleGuide = () => { ui.guideMin = !ui.guideMin; applyUi(true); };

const MODE_COLOUR = { fist: '#5aa7e8', open: '#f0a23b', neutral: '#8f99a4', none: '#8f99a4' };
const actColour = (c) => (c.act !== 'none' ? ACT_COLOUR[c.act] : MODE_COLOUR[c.mode]);
const clampLabelX = (x) => clamp(x, 48, Math.max(48, DIM.W - 48));
const clampLabelY = (y) => clamp(y, 18, Math.max(18, DIM.H - 10));

function drawEyesIn(x) {
  x.font = '600 12px "Segoe UI", system-ui, sans-serif';
  x.textAlign = 'center';
  if (performance.now() - EYE.gazeAt < 500) {
    const g = x.createRadialGradient(EYE.x, EYE.y, 0, EYE.x, EYE.y, 70);
    g.addColorStop(0, 'rgba(79,191,154,0.30)');
    g.addColorStop(1, 'rgba(79,191,154,0)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(EYE.x, EYE.y, 70, 0, Math.PI * 2);
    x.fill();
  }
  const set = EYE.grab && EYE.grab.gen === P.gen ? EYE.grab.idx : EYE.hover ? EYE.hover.idx : null;
  if (!set) return;
  const step = Math.max(1, Math.floor(set.length / 400));
  const f = [];
  for (let k = 0; k < set.length; k += step) {
    const i = set[k];
    f.push(P.pos[2 * i] * VIEW.z + VIEW.x, P.pos[2 * i + 1] * VIEW.z + VIEW.y);
  }
  const hull = convexHull(f);
  if (hull.length < 6) return;
  let top = Infinity;
  let cx = 0;
  for (let k = 0; k < hull.length; k += 2) {
    if (hull[k + 1] < top) {
      top = hull[k + 1];
      cx = hull[k];
    }
  }
  x.strokeStyle = x.fillStyle = ACT_COLOUR.look;
  x.lineWidth = 2;
  x.lineJoin = 'round';
  x.setLineDash([5, 5]);
  x.beginPath();
  for (let k = 0; k < hull.length; k += 2) (k ? x.lineTo : x.moveTo).call(x, hull[k], hull[k + 1]);
  x.closePath();
  x.stroke();
  x.setLineDash([]);
  const n = set.length.toLocaleString();
  x.fillText(EYE.grab ? `holding ${n}` : `${n} points · fist grabs`, clampLabelX(cx), clampLabelY(top - 10));
  if (EYE.grab) {
    const { tx, ty, cx: wx = 0, cy: wy = 0 } = EYE.grab;
    const gx = wx * VIEW.z + VIEW.x;
    const gy = wy * VIEW.z + VIEW.y;
    x.globalAlpha = 0.6;
    x.setLineDash([3, 6]);
    x.beginPath();
    x.moveTo(gx, gy);
    x.lineTo(tx, ty);
    x.stroke();
    x.setLineDash([]);
    x.globalAlpha = 1;
    x.beginPath();
    x.arc(tx, ty, 10, 0, Math.PI * 2);
    x.moveTo(tx - 16, ty);
    x.lineTo(tx - 6, ty);
    x.moveTo(tx + 6, ty);
    x.lineTo(tx + 16, ty);
    x.moveTo(tx, ty - 16);
    x.lineTo(tx, ty - 6);
    x.moveTo(tx, ty + 6);
    x.lineTo(tx, ty + 16);
    x.stroke();
  }
}

function drawVoice(x) {
  const c = VOICE.cap;
  if (!c || performance.now() > c.until) return;
  const sx = clampLabelX(c.wx === null ? DIM.W / 2 : c.wx * VIEW.z + VIEW.x);
  const sy = clamp(c.wy === null ? 64 : c.wy * VIEW.z + VIEW.y - 28, 24, DIM.H - 20);
  x.save();
  x.font = '600 15px "Segoe UI", system-ui, sans-serif';
  x.textAlign = 'center';
  const w = x.measureText(c.text).width + 20;
  x.globalAlpha = Math.min(1, (c.until - performance.now()) / 400);
  x.fillStyle = 'rgba(16, 19, 24, 0.85)';
  x.beginPath();
  x.roundRect(sx - w / 2, sy - 16, w, 26, 13);
  x.fill();
  x.fillStyle = '#f0a23b';
  x.fillText(c.text, sx, sy + 3);
  x.restore();
}

export function drawHud(hctx) {
  const dpr = window.devicePixelRatio || 1;
  const now = performance.now();
  const sx = (wx) => wx * VIEW.z + VIEW.x;
  const sy = (wy) => wy * VIEW.z + VIEW.y;
  hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  hctx.clearRect(0, 0, DIM.W, DIM.H);
  drawSolar(hctx, now);
  hctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
  hctx.textAlign = 'center';

  const L = G.lasso;
  if (L && L.pts.length >= 4) {
    const p = L.pts;
    hctx.strokeStyle = ACT_COLOUR.draw;
    hctx.lineWidth = 2.5;
    hctx.lineJoin = hctx.lineCap = 'round';
    hctx.beginPath();
    for (let i = 0; i < p.length; i += 2) (i ? hctx.lineTo : hctx.moveTo).call(hctx, sx(p[i]), sy(p[i + 1]));
    hctx.stroke();
    hctx.setLineDash([4, 6]);
    hctx.globalAlpha = 0.6;
    hctx.lineWidth = 1.5;
    hctx.beginPath();
    hctx.moveTo(sx(p[p.length - 2]), sy(p[p.length - 1]));
    hctx.lineTo(sx(p[0]), sy(p[1]));
    hctx.stroke();
    hctx.setLineDash([]);
    hctx.globalAlpha = 1;
  }

  for (const c of ctls) {
    if (!c.active) continue;
    const col = actColour(c);
    const force = c.act === 'none' || c.act === 'gather' || c.act === 'scatter';
    hctx.strokeStyle = col;
    hctx.fillStyle = col;
    hctx.lineWidth = 1.5;
    hctx.globalAlpha = force ? 0.8 : 0.25;
    hctx.beginPath();
    hctx.arc(c.x, c.y, c.R, 0, Math.PI * 2);
    hctx.stroke();
    hctx.globalAlpha = 1;
    hctx.beginPath();
    hctx.arc(c.x, c.y, 4, 0, Math.PI * 2);
    hctx.fill();
    const label = c.act !== 'none' ? c.act : c.mode === 'fist' ? 'gather' : c.mode === 'open' ? 'scatter' : 'hover';
    if (c.act === 'select') {
      const br = brushR(c);
      hctx.lineWidth = 2;
      hctx.beginPath();
      hctx.arc(c.tx, c.ty, br, 0, Math.PI * 2);
      hctx.stroke();
      hctx.fillText(label, clampLabelX(c.tx), clampLabelY(c.ty - br - 8));
    } else if (c.act === 'draw' || c.act === 'zoom') {
      hctx.beginPath();
      hctx.arc(c.tx, c.ty, 6, 0, Math.PI * 2);
      hctx.fill();
      if (c.act === 'draw') hctx.fillText(label, clampLabelX(c.tx), clampLabelY(c.ty - 16));
    } else {
      hctx.fillText(label, clampLabelX(c.x), clampLabelY(c.y - c.R - 8));
    }
  }

  if (G.zoom) {
    const { a, b } = G.zoom;
    hctx.strokeStyle = ACT_COLOUR.zoom;
    hctx.fillStyle = ACT_COLOUR.zoom;
    hctx.lineWidth = 1.5;
    hctx.setLineDash([6, 6]);
    hctx.beginPath();
    hctx.moveTo(a.tx, a.ty);
    hctx.lineTo(b.tx, b.ty);
    hctx.stroke();
    hctx.setLineDash([]);
    hctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
    hctx.fillText(`${VIEW.z.toFixed(1)}×`, clampLabelX((a.tx + b.tx) / 2), clampLabelY((a.ty + b.ty) / 2 - 16));
    hctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
  }

  if (eyesLive() && !EYE.cal) {
    hctx.save();
    drawEyesIn(hctx);
    hctx.restore();
  }
  drawVoice(hctx);
  if (viewMoved()) {
    const bar = $('planet-bar');
    const barRect = bar && !bar.hidden ? bar.getBoundingClientRect() : null;
    const zy = barRect && barRect.height ? Math.min(DIM.H - 120, Math.round(barRect.bottom + 16)) : 24;
    hctx.fillStyle = '#a6aeb8';
    hctx.fillText(`${VIEW.z.toFixed(1)}× · Z resets the view`, DIM.W / 2, zy);
  }
}

const CAM_W = 200;
export function sizeCam(w, h) {
  const cam = $('cam');
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.round(CAM_W * dpr);
  const ch = Math.round((CAM_W * h) / (w || 1) * dpr);
  if (cam.width !== cw || cam.height !== ch) {
    cam.width = cw;
    cam.height = ch;
  }
}

export function drawCamView(res) {
  const camCtx = $('cam').getContext('2d');
  const c = camCtx;
  const cw = c.canvas.width;
  const ch = c.canvas.height;
  const k = cw / V.w;
  c.imageSmoothingEnabled = true;
  if (V.canvas) c.drawImage(V.canvas, 0, 0, cw, ch);
  if (app.showMask && (V.hist || V.bg) && V.maskImg) {
    const d = V.maskImg.data;
    const lab = res && res.found ? res.lab : -1;
    for (let i = 0, j = 0; i < V.mask.length; i++, j += 4) {
      if (V.labels[i] === lab && lab > 0) {
        d[j] = 240; d[j + 1] = 162; d[j + 2] = 59; d[j + 3] = 140;
      } else if (V.mask[i]) {
        d[j] = d[j + 1] = d[j + 2] = 230; d[j + 3] = 70;
      } else {
        d[j + 3] = 0;
      }
    }
    V.maskCanvas.getContext('2d').putImageData(V.maskImg, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(V.maskCanvas, 0, 0, cw, ch);
  }
  if (flow.phase === 'colour' || flow.phase === 'bg-wait' || flow.phase === 'bg-capture') {
    const b = sampleBox(V);
    c.strokeStyle = flow.phase === 'colour' ? '#f0a23b' : '#8f99a4';
    c.lineWidth = 2 * (k / 1.67);
    c.setLineDash(flow.phase === 'colour' ? [] : [6, 6]);
    c.strokeRect(b.x * k, b.y * k, b.s * k, b.s * k);
    c.setLineDash([]);
  }
  if (res && res.found) {
    c.lineWidth = 1.5 * (k / 1.67);
    c.strokeStyle = '#e9ebee';
    c.beginPath();
    for (let i = 0; i < res.hull.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, res.hull[i] * k, res.hull[i + 1] * k);
    c.closePath();
    c.stroke();
    c.strokeStyle = '#5aa7e8';
    c.beginPath();
    c.arc(res.x * k, res.y * k, res.r * k, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([4, 6]);
    c.strokeStyle = 'rgba(233,235,238,.5)';
    c.beginPath();
    c.arc(res.x * k, res.y * k, res.Rc * k, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    c.strokeStyle = 'rgba(233,235,238,.35)';
    c.beginPath();
    c.arc(res.x * k, res.y * k, res.R1 * k, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = 4 * (k / 1.67);
    for (const run of res.runs) {
      if (!run.finger) continue;
      const a0 = (run.start / res.K) * Math.PI * 2;
      const a1 = ((run.start + run.len) / res.K) * Math.PI * 2;
      c.strokeStyle = '#f0a23b';
      c.beginPath();
      c.arc(res.x * k, res.y * k, res.R1 * k, a0, a1);
      c.stroke();
    }
  }
}

export function drawCamViewMP(hands, video) {
  if (video.videoWidth && video.videoHeight) sizeCam(video.videoWidth, video.videoHeight);
  const c = $('cam').getContext('2d');
  const cw = c.canvas.width;
  const ch = c.canvas.height;
  const k = cw / CAM_W;
  c.setTransform(-1, 0, 0, 1, cw, 0);
  c.drawImage(video, 0, 0, cw, ch);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.lineWidth = 2 * k;
  c.font = `600 ${12 * k}px "Segoe UI", system-ui, sans-serif`;
  c.textAlign = 'center';
  for (const h of hands) {
    const col = h.ctl ? actColour(h.ctl) : MODE_COLOUR.none;
    const X = (p) => (1 - p.x) * cw;
    const Y = (p) => p.y * ch;
    c.strokeStyle = col;
    c.fillStyle = col;
    c.beginPath();
    if (mp.conns) {
      for (const e of mp.conns) {
        c.moveTo(X(h.lm[e.start]), Y(h.lm[e.start]));
        c.lineTo(X(h.lm[e.end]), Y(h.lm[e.end]));
      }
    }
    c.stroke();
    for (const p of h.lm) {
      c.beginPath();
      c.arc(X(p), Y(p), 2.5 * k, 0, Math.PI * 2);
      c.fill();
    }
    let top = Infinity;
    for (const p of h.lm) top = Math.min(top, Y(p));
    c.fillStyle = '#e9ebee';
    c.fillText(h.ctl && h.ctl.pose !== 'none' ? h.ctl.pose : h.poseName, X(h.lm[0]), Math.max(14 * k, top - 6 * k));
  }
}

/* ---- stick hand glyphs ---- */
const KNUCKLE = [[17, 25], [22, 23.5], [27, 24], [31.5, 26]];
const FLEN = [13, 15, 14, 11];
const FANG = [-6, -1, 4, 10];
const FSPREAD = [-12, -4, 5, 14];
const JOINT = [80, 100, 70];
const PHAL = [0.45, 0.3, 0.25];
const WRIST = [24, 44];
const TBASE = [16, 37];
const GLYPH_POSE = {
  fist: [[1, 1, 1, 1], 0, [23, 31]],
  open: [[0, 0, 0, 0], 1, [5, 28]],
  flat: [[0, 0, 0, 0], 0, [12, 28]],
  point: [[0, 1, 1, 1], 0, [23, 31]],
};

function stickHand(x, curl, spread, thumb) {
  const segs = [[WRIST, TBASE], [WRIST, KNUCKLE[0]], [WRIST, KNUCKLE[3]], [KNUCKLE[0], KNUCKLE[3]]];
  const joints = [WRIST, TBASE, ...KNUCKLE];
  const tips = [];
  for (let f = 0; f < 4; f++) {
    let p = KNUCKLE[f];
    if (curl[f] >= 0.9) {
      const q = [p[0], p[1] + 6];
      segs.push([p, q]);
      joints.push(q);
      tips.push(q);
      continue;
    }
    const a = ((FANG[f] + FSPREAD[f] * spread) * Math.PI) / 180;
    const ux = Math.sin(a);
    const uy = -Math.cos(a);
    let cum = 0;
    for (let k = 0; k < 3; k++) {
      cum += JOINT[k] * curl[f];
      const l = FLEN[f] * PHAL[k] * Math.cos((cum * Math.PI) / 180);
      const q = [p[0] + ux * l, p[1] + uy * l];
      segs.push([p, q]);
      joints.push(q);
      p = q;
    }
    tips.push(p);
  }
  const T = typeof thumb === 'function' ? thumb(tips) : thumb;
  const M = [(TBASE[0] + T[0]) / 2 - 3, (TBASE[1] + T[1]) / 2 + 1];
  segs.push([TBASE, M], [M, T]);
  joints.push(M, T);
  x.beginPath();
  for (const [a, b] of segs) {
    x.moveTo(a[0], a[1]);
    x.lineTo(b[0], b[1]);
  }
  x.stroke();
  x.fillStyle = x.strokeStyle;
  x.beginPath();
  for (const [jx, jy] of joints) {
    x.moveTo(jx + 1.3, jy);
    x.arc(jx, jy, 1.3, 0, Math.PI * 2);
  }
  x.fill();
  return tips;
}

function glyphDot(x, px, py, col, r = 1.8) {
  x.fillStyle = col;
  x.beginPath();
  x.arc(px, py, r, 0, Math.PI * 2);
  x.fill();
}

function eyeGlyph(x, cx, cy, r, look, col) {
  x.beginPath();
  x.moveTo(cx - r, cy);
  x.quadraticCurveTo(cx, cy - r, cx + r, cy);
  x.quadraticCurveTo(cx, cy + r, cx - r, cy);
  x.stroke();
  glyphDot(x, cx + look * r * 0.42, cy, col, r * 0.34);
}

function drawGlyph(x, act, u, col) {
  const e = 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
  const pose = (k) => stickHand(x, ...GLYPH_POSE[k]);
  x.clearRect(0, 0, 48, 48);
  x.lineWidth = 1.7;
  x.lineCap = x.lineJoin = 'round';
  x.strokeStyle = col;
  if (act === 'gather' || act === 'scatter') {
    const r = act === 'gather' ? mix(22, 14, e) : mix(12, 22, e);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + 0.4;
      glyphDot(x, 24 + Math.cos(a) * r, 30 + Math.sin(a) * r * 0.8, ACT_COLOUR[act]);
    }
    pose(act === 'gather' ? 'fist' : 'open');
  } else if (act === 'pan') {
    const dx = mix(-5, 5, e);
    for (const [px, py] of [[6, 10], [42, 12], [8, 40], [41, 41], [24, 5]]) glyphDot(x, px - dx * 1.2, py, '#8f99a4');
    x.save();
    x.translate(dx, 0);
    pose('flat');
    x.restore();
  } else if (act === 'select') {
    const tips = stickHand(x, [0.2 + 0.25 * e, 0.15, 0.2, 0.25], 0.5, (tp) => [mix(6, tp[0][0], e), mix(24, tp[0][1], e)]);
    glyphDot(x, tips[0][0] - 2, tips[0][1] - 5, e > 0.8 ? ACT_COLOUR.select : '#8f99a4', 2.4);
    glyphDot(x, tips[0][0] + 8, tips[0][1] - 9, '#8f99a4');
    glyphDot(x, tips[0][0] - 9, tips[0][1] - 12, '#8f99a4');
  } else if (act === 'draw') {
    const ox = (v) => Math.cos(2 * Math.PI * v) * 9;
    const oy = (v) => Math.sin(2 * Math.PI * v) * 5;
    x.save();
    x.translate(ox(u), oy(u) + 4);
    const tips = pose('point');
    x.restore();
    x.strokeStyle = ACT_COLOUR.draw;
    x.beginPath();
    for (let v = 0; v <= u + 1e-6; v += 0.02) {
      const px = tips[0][0] + ox(v);
      const py = tips[0][1] + 4 + oy(v);
      v ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.stroke();
  } else if (act === 'look') {
    eyeGlyph(x, 24, 13, 11, mix(-0.7, 0.7, e), col);
    const lit = e > 0.6 ? ACT_COLOUR.look : '#8f99a4';
    for (const [px, py] of [[33, 33], [37, 36], [34, 39], [30, 36], [36, 31]]) glyphDot(x, px, py, lit);
    glyphDot(x, 11, 37, '#8f99a4');
    glyphDot(x, 15, 41, '#8f99a4');
  } else if (act === 'grab' || act === 'drop') {
    const r = act === 'grab' ? mix(9, 5, e) : mix(5, 9, e);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      glyphDot(x, 24 + Math.cos(a) * r, 10 + Math.sin(a) * r * 0.7, ACT_COLOUR[act === 'grab' ? 'look' : 'drop']);
    }
    x.save();
    x.translate(0, 4);
    x.scale(1, 0.9);
    stickHand(x, ...GLYPH_POSE[act === 'grab' ? 'fist' : 'open']);
    x.restore();
  } else if (act === 'move') {
    eyeGlyph(x, 13, 12, 9, 0.8, col);
    const cx = mix(14, 34, e);
    x.save();
    x.setLineDash([2, 3]);
    x.beginPath();
    x.moveTo(12, 34);
    x.lineTo(38, 34);
    x.stroke();
    x.restore();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      glyphDot(x, cx + Math.cos(a) * 5, 34 + Math.sin(a) * 4, ACT_COLOUR.move);
    }
  } else if (act === 'zoom') {
    const sep = mix(11, 16, e);
    const sc = mix(1, 1.8, e);
    for (const [px, py] of [[0, 0], [-3, 2], [3, 2], [0, -3], [2.5, -1.5]]) glyphDot(x, 24 + px * sc, 24 + py * sc, '#8f99a4', 1.3);
    for (const side of [-1, 1]) {
      x.save();
      x.translate(24 + side * sep, 32);
      x.scale(side * 0.62, 0.62);
      x.translate(-24, -30);
      x.lineWidth = 1.7 / 0.62;
      stickHand(x, [0.45, 0.15, 0.2, 0.25], 0.5, (tp) => tp[0]);
      x.restore();
    }
  }
}

const stillGlyphs = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const STILL_AT = { draw: 0.85 };
let glyphT = 0;
let chipsKind = '';

export function drawGlyphs(now) {
  if (ui.guideMin || chipsKind === 'mouse' || now - glyphT < 33) return;
  glyphT = now;
  const u = (now % 2400) / 2400;
  for (const el of $('chips').children) {
    const cv = el.firstChild;
    const act = el.dataset.act;
    if (!(cv instanceof HTMLCanvasElement)) continue;
    const x = cv.getContext('2d');
    x.setTransform(cv.width / 48, 0, 0, cv.width / 48, 0, 0);
    drawGlyph(x, act, stillGlyphs ? STILL_AT[act] || 0.5 : u, el.classList.contains('on') ? ACT_COLOUR[act] : '#e9ebee');
  }
}

export function eyeCoach() {
  if (!eyesLive() || EYE.cal) return '';
  if (EYE.grab) return `Holding ${EYE.grab.idx.length.toLocaleString()} asteroids. Look where they should go and open your hand to drop them.`;
  if (EYE.hoverPlanet && PLANET_MAP[EYE.hoverPlanet]) {
    return `Looking at ${PLANET_MAP[EYE.hoverPlanet].name}. Close a fist to fly there!`;
  }
  if (EYE.hover) return `Looking at ${EYE.hover.idx.length.toLocaleString()} asteroids. Close a fist to grab them.`;
  if (EYE.on && !EYE.model) return 'Eye tracking is not calibrated. Press K and look at the dots.';
  if (EYE.on && !faceSeen()) return 'Eye tracking cannot see your face. Face the camera, about an arm’s length away.';
  return 'Look at a planet or cluster to highlight it. Pinch both hands to zoom closer.';
}

const SHAPE_SAY = {
  off: 'The asteroids are orbiting again.',
  hand: 'The asteroids are your hand. Make a shape: a fist, a point, a peace sign. Press S to let them go.',
  camera: 'The asteroids draw your camera: brighter spots get more dust. Press S to let them go.',
  picture: 'The asteroids draw your picture. Press S to let them go.',
};

export function coachLine(now) {
  if (COACH.until > now) return COACH.msg;
  if (app.statusError) return app.statusError;
  if (app.camStarting) return 'Allow the camera to steer planets & asteroids with your hands. Frames never leave this tab.';
  if (usingMouse()) return 'Click any planet or pill to explore! Drag to steer, scroll to zoom, or press Use my hands.';
  if (app.source === 'synthetic') return 'A drawn hand opens and closes on its own. Press Use my hands to use yours.';
  if (!handsGuide()) {
    return flow.phase === 'tracking'
      ? 'Classic CV reads a fist and spread fingers only. Choose MediaPipe in the panel for pinch, point, palm and zoom.'
      : $('status').textContent;
  }
  if (flow.phase === 'loading') return 'Loading the hand model…';
  if (EYE.on && !EYE.face) return 'Loading the face model for eye tracking…';
  if (EYE.cal) return 'Calibrating your eyes: look at each dot until it closes. Esc stops.';
  const live = ctls.filter((c) => c.active);
  const acts = new Set(live.map((c) => c.act));
  if (!live.length) return eyeCoach() || 'Raise a hand in front of the camera, palm toward it.';
  if (G.zoom) return `${SEL.count ? 'Zooming on the selection' : 'Zooming'}. Pull your pinches apart to zoom in, together to zoom out.`;
  if (acts.has('draw')) return 'Trace a loop around some points. Curl your finger to finish.';
  if (acts.has('select')) return 'Keep pinching and move to paint more points. Let go to finish.';
  if (acts.has('pan')) return 'Panning. The view moves the opposite way to your palm.';
  const eyeLine = eyeCoach();
  if (eyeLine) return eyeLine;
  if (acts.has('gather')) return SEL.count ? 'Gathering the selection. Move your fist to carry it.' : 'Gathering. Move your fist to carry the points.';
  if (acts.has('scatter')) return SEL.count ? 'Scattering the selection.' : 'Scattering the points under your hand.';
  if (app.shapeMode !== 'off') return SHAPE_SAY[app.shapeMode];
  const list = SEL.count ? [...TIPS.sel] : [...TIPS.none];
  if (viewMoved()) list.push('Hold both palms flat for a moment, or press Z, to reset the view.');
  if (now - COACH.tipAt > 6000) {
    COACH.tip++;
    COACH.tipAt = now;
  }
  return `Try this: ${list[COACH.tip % list.length]}`;
}

function buildChips(kind) {
  chipsKind = kind;
  const box = $('chips');
  const dpr = window.devicePixelRatio || 1;
  box.textContent = '';
  for (const [act, title, sub] of CHIPS[kind]) {
    const el = document.createElement('div');
    el.className = 'chip';
    el.dataset.act = act;
    el.style.setProperty('--act', ACT_COLOUR[act]);
    if (kind !== 'mouse') {
      const cv = document.createElement('canvas');
      cv.width = cv.height = Math.round(56 * dpr);
      cv.setAttribute('aria-hidden', 'true');
      el.append(cv);
    }
    const b = document.createElement('b');
    const sp = document.createElement('span');
    b.textContent = title;
    sp.textContent = sub;
    el.append(b, sp);
    box.append(el);
  }
  glyphT = 0;
}

function activeActs(now) {
  const on = new Set();
  if (chipsKind === 'mouse') {
    if (mouse.lasso) on.add('draw');
    else if (mouse.pan) on.add('pan');
    else if (ctl.s < 0) on.add('gather');
    else if (ctl.s > 0) on.add('scatter');
    if (now - mouse.wheelAt < 400) on.add('zoom');
  } else if (chipsKind === 'eyes') {
    const ms = performance.now();
    if (EYE.grab) on.add(ms - EYE.grabAt < 700 ? 'grab' : 'move');
    else if (ms - EYE.dropAt < 900) on.add('drop');
    else if (EYE.hover) on.add('look');
    if (G.zoom) on.add('zoom');
  } else {
    for (const c of ctls) {
      if (c.active) on.add(c.act !== 'none' ? c.act : c.mode === 'fist' ? 'gather' : c.mode === 'open' ? 'scatter' : 'hover');
    }
  }
  return on;
}

export function refreshGuide(now) {
  const kind = usingMouse() ? 'mouse' : handsGuide() ? (eyesLive() ? 'eyes' : 'hands') : 'basic';
  if (kind !== chipsKind) buildChips(kind);
  const line = coachLine(now);
  const coach = $('coach');
  if (coach.textContent !== line) coach.textContent = line;
  const on = activeActs(now);
  for (const el of $('chips').children) el.classList.toggle('on', on.has(el.dataset.act));
  $('guide-cam').hidden = app.source === 'camera' || app.camStarting;
}

export function refreshButtons() {
  const vision = app.source !== 'mouse';
  $('cal-bg').disabled = $('cal-colour').disabled = !vision || mpCamera();
  $('cal-fist').disabled = $('cal-open').disabled = !vision || flow.phase !== 'tracking';
  $('cal-clear').disabled = !(Calib.fist || Calib.open);
  $('cal-fist').firstChild.textContent = Calib.fist ? 'Fist pose ✓ ' : 'Fist pose ';
  $('cal-open').firstChild.textContent = Calib.open ? 'Open pose ✓ ' : 'Open pose ';
  const undoBtn = $('sel-undo');
  if (undoBtn) undoBtn.disabled = VOICE.undo.length === 0;
  const clearBtn = $('sel-clear');
  if (clearBtn) clearBtn.disabled = SEL.count === 0;
}

export function refreshStatus() {
  const el = $('status');
  el.classList.toggle('error', !!app.statusError);
  if (app.statusError) {
    el.textContent = app.statusError;
    refreshButtons();
    return;
  }
  const mpOn = mpCamera();
  const nh = mp.hands.length;
  const found = mpOn ? nh > 0 : ctl.res && ctl.res.found;
  const who = app.source === 'synthetic' ? 'The synthetic hand' : 'Your hand';
  const msg = {
    idle: 'Click any planet to learn about it, drag to swirl dust, wheel to zoom, or press Camera.',
    'bg-wait': `Hands out of view. Reading the background in ${flow.left || 0}…`,
    'bg-capture': 'Reading the background…',
    colour: 'Hold an open palm over the box in the camera view. It captures on its own after a moment, or press C.',
    loading: 'Loading the hand model from this site…',
    tracking: Calib.pending
      ? `Hold the ${Calib.pending.which} pose…`
      : mpOn
        ? found
          ? `${nh === 2 ? 'Both hands are' : 'Your hand is'} tracked. The gestures are listed along the bottom of the screen.`
          : 'No hand in view. Hold one or both hands up to the camera.'
        : found
          ? `${who} is tracked. A fist gathers and carries, spread fingers scatter.`
          : 'No hand found. Keep it clear of your face, or press C to sample its colour again.',
  }[flow.phase];
  el.textContent = msg || '';
  refreshButtons();
}

export function refreshEngineUI() {
  $('eng-mp').setAttribute('aria-pressed', String(app.engine === 'mediapipe'));
  $('eng-classic').setAttribute('aria-pressed', String(app.engine === 'classic'));
  $('eng-mp').disabled = !app.mpPossible;
  $('engine-note').textContent = app.engineNote || (!app.mpPossible
    ? 'Opened from a file, so the camera uses Classic CV. MediaPipe needs the page served over http(s).'
    : app.engine === 'mediapipe'
      ? 'Camera engine: MediaPipe hand landmarks, served from this site. Handles your face, a busy background, and two hands.'
      : 'Camera engine: Classic CV, no model. It learns your background and your skin colour, then finds the hand.');
}

export function refreshEyesUI() {
  $('eyes').setAttribute('aria-pressed', String(EYE.on));
  $('eye-cal').disabled = !EYE.on || !EYE.face;
  $('eye-forget').disabled = !EYE.model;
  $('eyes-pill').hidden = !EYE.on;
  $('eye-note').textContent = !EYE.on
    ? 'Off. When on, you look at points to pick them, a fist grabs them, and your eyes move them. It reads face landmarks in this tab, from a model served here, and keeps only its calibration on this device.'
    : !EYE.face
      ? 'Loading the face model from this site…'
      : EYE.cal
        ? 'Calibrating: look at each dot until it closes. Esc stops.'
        : EYE.model
          ? `Calibrated, about ±${Math.round(EYE.model.err)} px on the dots. K calibrates again.`
          : 'Not calibrated. Press K.';
}

export function syncEyeCalModal(open) {
  const box = $('eyecal');
  if (!box) return;
  if (open) {
    if (!box.open) {
      if (typeof box.showModal === 'function') box.showModal();
      else box.setAttribute('open', '');
    }
  } else if (box.open) {
    if (typeof box.close === 'function') box.close();
    else box.removeAttribute('open');
  }
}

export function eyeTick(now, { eyeReset }) {
  const box = $('eyecal');
  const dot = $('eyecal-dot');
  const text = $('eyecal-text');
  if (!eyesLive()) {
    if (EYE.grab || EYE.hover || EYE.fix) eyeReset();
    syncEyeCalModal(false);
    return;
  }
  if (now - EYE.gazeAt > 800) {
    EYE.hover = null;
    EYE.fix = null;
    EYE.win.length = 0;
  }
  const C = EYE.cal;
  syncEyeCalModal(!!C);
  if (C) {
    const [fx, fy] = CAL_PTS[C.i];
    const tNow = C.lastT !== undefined ? C.lastT : performance.now() / 1000;
    const age = C.t0 < 0 ? 0 : Math.max(0, tNow - C.t0);
    const span = age > CAL_DWELL && C.got.length < 6 ? CAL_MAX_DWELL : CAL_DWELL;
    dot.style.left = `${fx * 100}%`;
    dot.style.top = `${fy * 100}%`;
    dot.style.setProperty('--k', String(clamp(1 - age / span, 0.15, 1)));
    const msg = faceSeen() || C.t0 >= 0
      ? `Look at the dot until it closes · ${C.i + 1} of ${CAL_PTS.length} · Esc stops`
      : 'No face found. Face the camera, about an arm’s length away.';
    if (text.textContent !== msg) text.textContent = msg;
  }
}

/* ---- Recorder UI ---- */
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const toPts = (a) => a.map(([x, y, z]) => ({ x, y, z }));
export const recSamples = () => REC.clips.flatMap((c) => c.frames.flatMap((f) => f.hands.map((h) => ({ label: c.label, pose: handPose(toPts(h.world)) }))));

export function setPoseTh(th) {
  app.poseTh = { ...th };
  try { localStorage.setItem(TH_KEY, JSON.stringify(app.poseTh)); } catch {}
}

function drawMatrix(cf, title) {
  const box = $('rec-matrix');
  box.textContent = '';
  if (!cf.rows.length) return;
  const cap = document.createElement('p');
  cap.className = 'hint';
  cap.textContent = `${title}: mean per-pose accuracy ${(cf.macro * 100).toFixed(0)}% over ${cf.n} hand-frames. Rows are what you recorded, columns what was read.`;
  const t = document.createElement('table');
  const head = t.insertRow();
  const short = (k) => ({ relaxed: 'relax', bunched: 'bunch' }[k] || k);
  head.appendChild(document.createElement('th'));
  for (const b of POSES) {
    const th = document.createElement('th');
    th.textContent = short(b);
    head.appendChild(th);
  }
  for (const a of cf.rows) {
    const row = t.insertRow();
    const th = document.createElement('th');
    th.textContent = short(a);
    row.appendChild(th);
    for (const b of POSES) {
      const td = row.insertCell();
      td.textContent = cf.m[a][b] || '·';
      if (a === b) td.className = 'hit';
    }
  }
  box.append(cap, t);
}

export function refreshRecorder(redraw = false) {
  const live = mpCamera() && flow.phase === 'tracking';
  const a = REC.active;
  if (a && performance.now() > a.until + 500) {
    endRecording();
    return;
  }
  $('rec-go').disabled = !live || !!a;
  $('rec-go').textContent = a ? (performance.now() < a.at ? 'Get ready…' : 'Recording…') : 'Record 3 s';
  $('rec-fit').disabled = $('rec-export').disabled = $('rec-clear').disabled = !REC.clips.length;
  if (!redraw) return;
  if (!REC.clips.length) {
    $('rec-matrix').textContent = '';
    return;
  }
  const counts = POSES.map((p) => [p, REC.clips.filter((c) => c.label === p).length])
    .filter(([, k]) => k)
    .map(([p, k]) => `${p} ×${k}`)
    .join(', ');
  drawMatrix(confusion(recSamples(), app.poseTh), `${counts}. Current thresholds`);
}

export function startRecording(label, secs = 3, lead = 1000) {
  const t = performance.now();
  REC.active = { label, at: t + lead, until: t + lead + secs * 1000, frames: [] };
  refreshRecorder();
}

export function endRecording() {
  const a = REC.active;
  REC.active = null;
  if (a && a.frames.length) REC.clips.push({ label: a.label, frames: a.frames });
  refreshRecorder(true);
}

export function feedRecorder(now, hands) {
  const a = REC.active;
  if (!a || now < a.at) return;
  if (now > a.until) {
    endRecording();
    return;
  }
  if (!hands.length) return;
  a.frames.push({
    t: Math.round(now - a.at),
    age: lat.age === null ? null : Math.round(lat.age),
    inf: Math.round(lat.infMs),
    hands: hands.map((h) => ({
      gesture: h.gesture,
      score: r5(h.score),
      read: h.poseName,
      world: h.wl.map((p) => [r5(p.x), r5(p.y), r5(p.z)]),
      image: h.lm.map((p) => [r5(p.x), r5(p.y), r5(p.z)]),
    })),
  });
}

export function fitRecorded() {
  const s = recSamples();
  const before = confusion(s, app.poseTh);
  const th = fitThresholds(s, app.poseTh);
  const after = confusion(s, th);
  setPoseTh(th);
  drawMatrix(after, `Fitted (was ${(before.macro * 100).toFixed(0)}%)`);
  return { before: before.macro, after: after.macro, th };
}

export function exportRecording(camInfo) {
  const s = recSamples();
  const body = {
    app: 'gesture-cloud',
    version: 2,
    recorded: new Date().toISOString(),
    poses: POSES,
    thresholds: app.poseTh,
    confusion: confusion(s, app.poseTh),
    camera: camInfo(),
    clips: REC.clips,
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(body)], { type: 'application/json' }));
  a.download = `gestures-${body.recorded.slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return body;
}

let statsKind = '';
function buildStats(kind) {
  statsKind = kind;
  const dl = $('stats');
  dl.textContent = '';
  for (const [id, label] of STATS[kind]) {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.id = id;
    dd.textContent = '–';
    dl.append(dt, dd);
  }
}

const setv = (id, v) => { const el = $(id); if (el) el.textContent = v; };
let panelTick = 0;
let lastSelGen = -1;
let lastUndoLen = -1;

export function syncActionButtons() {
  if (SEL.gen !== lastSelGen || VOICE.undo.length !== lastUndoLen) {
    lastSelGen = SEL.gen;
    lastUndoLen = VOICE.undo.length;
    refreshButtons();
  }
}

export function refreshPanel(now, visionFps, camInfo) {
  syncActionButtons();
  if (now - panelTick < 120) return;
  panelTick = now;
  const mpOn = mpCamera();
  const c = primary();
  if (statsKind !== (mpOn ? 'mediapipe' : 'classic')) buildStats(mpOn ? 'mediapipe' : 'classic');
  $('needle').style.left = `${(c.active ? c.o : 0.5) * 100}%`;
  const m = $('mode');
  if (c.active && c.act !== 'none') {
    m.className = c.act;
    m.textContent = ACT_TEXT[c.act];
  } else {
    m.className = c.mode;
    m.textContent = { fist: 'fist · gather', open: 'open · scatter', neutral: 'relaxed · no force', none: 'no hand' }[c.mode];
  }
  setv('v-sel', `${SEL.count.toLocaleString()} · ${VIEW.z.toFixed(1)}×`);
  setv('v-open', c.active ? c.o.toFixed(2) : '–');
  setv('v-fps', app.source !== 'mouse' ? String(visionFps) : '–');
  if (app.source === 'camera') {
    setv('v-lat', lat.ring.length ? `${pct(lat.ring, 0.5).toFixed(0)} · ${pct(lat.ring, 0.95).toFixed(0)} ms` : lat.clock === 'poll' ? 'no capture time' : '–');
    setv('v-inf', lat.inf.length ? `${pct(lat.inf, 0.5).toFixed(1)} ms` : '–');
    const ci = camInfo();
    setv('v-cam', ci.width ? `${ci.width}×${ci.height} @ ${Math.round(ci.frameRate || 0)} · ${lat.clock}` : '–');
  } else {
    for (const id of ['v-lat', 'v-inf', 'v-cam']) setv(id, '–');
  }
  if (mpOn) {
    const h = c.active && c.hand;
    setv('v-gesture', h ? `${h.gesture.replace('_', ' ')} ${h.score.toFixed(2)}` : '–');
    setv('v-pose', h ? h.poseName : '–');
    setv('v-pinch', h ? `${h.pose.pinch.toFixed(2)} · ${h.pose.bunch.toFixed(2)}` : '–');
    setv('v-ext', h ? h.feat[0].toFixed(2) : '–');
    setv('v-spread', h ? h.feat[1].toFixed(2) : '–');
    setv('v-thumb', h ? h.feat[2].toFixed(2) : '–');
    setv('v-hands', String(mp.hands.length));
    setv(
      'v-eyes',
      !EYE.on ? 'off' : !EYE.face ? 'loading' : EYE.cal ? `calibrating ${EYE.cal.i + 1}/${CAL_PTS.length}`
        : `${EYE.model ? `±${Math.round(EYE.model.err)} px` : 'not calibrated'} · ${faceSeen() ? 'face' : 'no face'} · ${EYE.slow.toFixed(1)} ms${EYE.slow > 14 ? ', every other frame' : ''}`
    );
  } else {
    const res = ctl.res;
    const live = app.source !== 'mouse' && res && res.found;
    setv('v-fingers', live ? String(res.fingers) : '–');
    setv('v-sol', live ? res.solidity.toFixed(2) : '–');
    setv('v-depth', live ? res.depth.toFixed(2) : '–');
  }
  $('camcap').textContent = mpOn
    ? `Camera, mirrored. MediaPipe hand landmarks${mp.delegate ? ` (${mp.delegate})` : ''}, up to two hands.`
    : app.source === 'camera'
      ? `Camera, mirrored, analysed at ${V.w}×${V.h}. Amber is the hand blob.`
      : app.source === 'synthetic'
        ? 'Synthetic hand, through the same pipeline as the camera.'
        : '';
  if (flow.phase === 'tracking') refreshStatus();
  else refreshButtons();
  refreshRecorder();
  refreshSolarUI();
  refreshGuide(now);
}

let lastFactId = '';

export function syncCamOpen() {
  if (typeof document !== 'undefined') {
    document.body.classList.toggle('cam-open', app.camVisible && app.source !== 'mouse');
  }
}

export function buildPlanetBar(onSelectPlanet) {
  const bar = $('planet-bar');
  if (!bar) return;
  bar.textContent = '';
  for (const p of PLANETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'planet-pill';
    btn.dataset.id = p.id;
    btn.setAttribute('aria-pressed', 'false');
    const dot = document.createElement('i');
    dot.setAttribute('aria-hidden', 'true');
    dot.style.backgroundColor = p.color;
    const label = document.createElement('span');
    label.textContent = p.id === 'sun' ? 'Sun' : p.name;
    btn.append(dot, label);
    btn.onclick = () => onSelectPlanet(p.id);
    bar.append(btn);
  }
}

export function refreshSolarUI() {
  const playBtn = $('solar-play');
  if (!playBtn) return;

  playBtn.setAttribute('aria-pressed', String(SOLAR.playing));
  if (playBtn.firstChild) playBtn.firstChild.textContent = SOLAR.playing ? 'Orbits: Play ' : 'Orbits: Paused ';

  const speedText = SOLAR.speed % 1 === 0 ? `${SOLAR.speed}×` : `${SOLAR.speed.toFixed(1)}×`;
  $('solar-speed').textContent = `Speed: ${speedText}`;
  $('solar-scale').setAttribute('aria-pressed', String(SOLAR.trueScale));
  $('solar-scale').textContent = SOLAR.trueScale ? 'Size: True Scale' : 'Size: Kid View';
  $('solar-orbits').setAttribute('aria-pressed', String(SOLAR.showOrbits));
  $('solar-autoread').setAttribute('aria-pressed', String(SOLAR.autoRead));
  $('solar-quiz').setAttribute('aria-pressed', String(SOLAR.quiz.active));
  $('solar-quiz').textContent = SOLAR.quiz.active ? 'End Mission' : 'Space Mission';

  const bar = $('planet-bar');
  bar.hidden = !SOLAR.showPlanets;
  for (const btn of bar.children) {
    const id = btn.dataset.id;
    btn.setAttribute('aria-pressed', String(id === SOLAR.selectedId && SOLAR.showPlanets));
    btn.classList.toggle('solved', SOLAR.quiz.solved.has(id));
  }

  const Q = SOLAR.quiz;
  const quizCard = $('quiz-card');
  quizCard.hidden = !Q.active || !SOLAR.showPlanets;
  if (Q.active && SOLAR.showPlanets) {
    const prompt = currentQuizPrompt();
    $('quiz-progress').textContent = prompt ? `Mission ${prompt.num} of ${prompt.total}` : 'Mission Complete!';
    $('quiz-score').textContent = prompt ? `★ ${Q.score}` : `★ ${Q.score} / ${Q.order.length}`;
    $('quiz-clue').textContent = prompt
      ? prompt.clue
      : `Amazing explorer! You solved ${Q.score} out of ${Q.order.length} space clues!`;
    const fb = $('quiz-feedback');
    fb.textContent = Q.feedback || '';
    fb.className = Q.feedbackKind || '';
    $('quiz-skip').textContent = prompt ? 'Next Clue' : 'Play Again';
  }

  const p = SOLAR.showPlanets && SOLAR.selectedId ? PLANET_MAP[SOLAR.selectedId] : null;
  const factCard = $('fact-card');
  factCard.hidden = !p;
  if (typeof document !== 'undefined') document.body.classList.toggle('fact-open', !!p);
  if (!p) {
    lastFactId = '';
    return;
  }
  if (lastFactId === p.id) return;
  lastFactId = p.id;

  const badge = $('fact-badge');
  badge.style.backgroundColor = p.color;
  badge.style.boxShadow = `0 0 12px ${p.accent || p.color}`;
  $('fact-name').textContent = p.name;
  $('fact-kind').textContent = p.kind;

  const cmp = $('fact-compare');
  cmp.textContent = '';
  const cmpTitle = document.createElement('div');
  cmpTitle.textContent = p.id === 'earth'
    ? 'Home planet! Baseline diameter: 1.0× Earth (12,742 km).'
    : p.earthSize >= 1
      ? `Diameter: ${p.earthSize}× wider than Earth!`
      : `Diameter: ${p.earthSize}× Earth’s width (smaller than Earth!)`;
  const bars = document.createElement('div');
  bars.className = 'cmp-bars';
  const unit = p.earthSize > 30 ? 3.2 : p.earthSize > 3 ? 2.8 : 14;
  const earthPx = clamp(Math.round(unit), 4, 14);
  const bodyPx = p.id === 'sun' ? 32 : clamp(Math.round(unit * p.earthSize), 4, 31);
  const mkDot = (px, col) => {
    const s = document.createElement('span');
    s.className = 'cmp-dot';
    s.style.width = `${px}px`;
    s.style.height = `${px}px`;
    s.style.backgroundColor = col;
    return s;
  };
  const eLabel = document.createElement('span');
  eLabel.textContent = 'Earth';
  const pLabel = document.createElement('span');
  pLabel.textContent = p.id === 'sun' ? 'Sun' : p.name;
  bars.append(mkDot(earthPx, '#4b9cff'), eLabel, mkDot(bodyPx, p.color), pLabel);
  cmp.append(cmpTitle, bars);

  const stats = $('fact-stats');
  stats.textContent = '';
  for (const [label, val] of [
    ['Distance', p.distLabel],
    ['Day length', p.dayLen],
    ['Orbit year', p.yearLen],
    ['Temperature', p.temp],
    ['Moons', p.moonsCount],
  ]) {
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = val;
    stats.append(dt, dd);
  }

  const list = $('fact-list');
  list.textContent = '';
  for (const fact of p.facts) {
    const li = document.createElement('li');
    li.textContent = fact;
    list.append(li);
  }
}

export function setDragMode(m, quiet, setSourceFn) {
  app.dragMode = m;
  $('drag-view').setAttribute('aria-pressed', String(m === 'view'));
  $('drag-points').setAttribute('aria-pressed', String(m === 'points'));
  document.body.classList.toggle('drag-view', m === 'view');
  if (m === 'points' && app.source !== 'mouse' && setSourceFn) setSourceFn('mouse');
  if (!quiet) {
    say(
      m === 'view'
        ? `Drag to pan, scroll or pinch to zoom, ${MOD_LABEL} to lasso, double-click to reset.`
        : 'Drag to gather points, right-drag to scatter. Scroll or pinch still zooms.',
      3000
    );
  }
}

export function wireUI(actions) {
  const {
    startCamera, setSource, setEngine, requestBackground, requestColour, requestPose,
    setShape, toggleShape, loadShapePicture, setEyes, startEyeCal,
    stopEyeCal, forgetGaze, dropGrab, setVoice, selfTest, loadFile, camInfo,
    zoomAt, toWorldX, toWorldY, clampView, setView, resize,
    selectPlanet, stepSelectedPlanet, resetSolarView, resetSolarCloud,
    toggleOrbitPlay, stepOrbitSpeed, toggleSolarScale, toggleOrbits, toggleAutoRead,
    startSolarQuiz, stopSolarQuiz, nextQuizClue, readSelectedFact,
  } = actions;

  $('src-camera').onclick = () => startCamera();
  $('src-synth').onclick = () => { app.camTok++; setSource('synthetic'); };
  $('src-mouse').onclick = () => { app.camTok++; setSource('mouse'); };
  $('eng-mp').onclick = () => setEngine('mediapipe');
  $('eng-classic').onclick = () => setEngine('classic');
  $('cal-bg').onclick = requestBackground;
  $('cal-colour').onclick = () => requestColour();
  $('cal-fist').onclick = () => requestPose('fist');
  $('cal-open').onclick = () => requestPose('open');
  $('cal-clear').onclick = () => { Calib.fist = Calib.open = Calib.pending = null; refreshStatus(); };

  for (const p of POSES) {
    const o = document.createElement('option');
    o.value = o.textContent = p;
    $('rec-label').append(o);
  }
  $('rec-go').onclick = () => startRecording($('rec-label').value);
  $('rec-fit').onclick = () => fitRecorded();
  $('rec-export').onclick = () => exportRecording(camInfo);
  $('rec-reset').onclick = () => { setPoseTh(POSE_TH_DEFAULT); refreshRecorder(true); };
  $('rec-clear').onclick = () => { REC.clips = []; refreshRecorder(true); };

  $('cloud-new').onclick = () => resetSolarCloud();
  $('view-reset').onclick = () => resetSolarView(true);
  $('solar-quiz').onclick = () => (SOLAR.quiz.active ? stopSolarQuiz() : startSolarQuiz());
  $('solar-play').onclick = () => toggleOrbitPlay();
  $('solar-speed').onclick = () => stepOrbitSpeed();
  $('solar-scale').onclick = () => toggleSolarScale();
  $('solar-orbits').onclick = () => toggleOrbits();
  $('solar-autoread').onclick = () => toggleAutoRead();
  $('quiz-skip').onclick = () => nextQuizClue();
  $('quiz-stop').onclick = () => stopSolarQuiz();
  $('fact-close').onclick = () => selectPlanet(null);
  $('fact-prev').onclick = () => stepSelectedPlanet(-1);
  $('fact-next').onclick = () => stepSelectedPlanet(1);
  $('fact-read').onclick = () => readSelectedFact();
  $('sel-clear').onclick = () => {
    if (SEL.count) {
      pushUndo();
      selClear();
      say('Selection cleared.', 2000);
      refreshButtons();
    }
  };
  if ($('sel-undo')) {
    $('sel-undo').onclick = () => {
      const next = VOICE.undo[VOICE.undo.length - 1];
      if (undoState()) {
        say(next && next.restoreView ? 'View undone.' : 'Selection undone.', 2000);
        refreshButtons();
      }
    };
  }

  for (const m of ['off', 'hand', 'camera', 'picture']) {
    $(`draw-${m}`).onclick = () => (m === 'picture' && app.shapeMode === 'picture' ? $('draw-pic-file').click() : setShape(m));
  }
  $('draw-pic-file').onchange = (e) => { loadShapePicture(e.target.files[0]); e.target.value = ''; };
  $('eyes').onclick = () => setEyes(!EYE.on);
  $('eye-cal').onclick = () => startEyeCal();
  $('eye-forget').onclick = () => forgetGaze();
  $('eyecal-cancel').onclick = () => stopEyeCal();
  $('eyecal').addEventListener('cancel', (e) => {
    e.preventDefault();
    stopEyeCal();
  });
  $('eyecal').addEventListener('close', () => {
    if (EYE.cal) stopEyeCal();
  });
  $('mic').onclick = () => setVoice(!VOICE.on);
  $('cam-view').onclick = () => toggleCamView();

  function toggleCamView() {
    app.camVisible = !app.camVisible;
    $('cam-view').setAttribute('aria-pressed', String(app.camVisible));
    $('camfig').classList.toggle('hidden', !app.camVisible || app.source === 'mouse');
    syncCamOpen();
  }

  $('panel-min').onclick = togglePanel;
  $('guide-hide').onclick = toggleGuide;
  $('guide-show').onclick = toggleGuide;
  $('guide-cam').onclick = () => startCamera();
  $('selftest').onclick = async () => {
    const out = $('selftest-out');
    out.className = '';
    out.textContent = 'Running the synthetic hand through the detector…';
    const r = await selfTest();
    if (!r) return;
    out.className = r.pass ? 'pass' : 'fail';
    out.textContent = `${r.pass ? 'Pass' : 'Fail'}. Hand found in ${(r.found * 100).toFixed(0)}% of frames. Openness tracks the truth at r = ${r.correlation.toFixed(2)}. `
      + `Fist reads ${r.fistOpenness.toFixed(2)}, open reads ${r.openOpenness.toFixed(2)}. Palm position is off by ${(r.positionError * 100).toFixed(1)}% of the frame width.`;
  };

  document.querySelectorAll('input[data-key]').forEach((el) => {
    const key = el.dataset.key;
    const out = document.querySelector(`output[data-for="${key}"]`);
    el.value = S[key];
    out.textContent = el.value;
    el.oninput = () => {
      S[key] = +el.value;
      out.textContent = el.value;
    };
  });

  addEventListener('keydown', (e) => {
    if (EYE.cal) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space' || e.key === ' ') {
      if (e.target && e.target.closest && e.target.closest('button, summary, a')) return;
      e.preventDefault();
      toggleOrbitPlay();
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'b') requestBackground();
    else if (k === 'c') requestColour();
    else if (k === '1') requestPose('fist');
    else if (k === '2') requestPose('open');
    else if (k === '0') $('cal-clear').click();
    else if (k === 'r') $('cloud-new').click();
    else if (k === 'm') app.showMask = !app.showMask;
    else if (k === 'h') togglePanel();
    else if (k === 'g') toggleGuide();
    else if (k === 'z') resetSolarView(true);
    else if (k === 'u') { if (undoState()) { say('Undone.', 1500); refreshButtons(); } }
    else if (k === 'arrowleft' && SOLAR.selectedId) stepSelectedPlanet(-1);
    else if (k === 'arrowright' && SOLAR.selectedId) stepSelectedPlanet(1);
    else if (k === 'escape') {
      if (EYE.cal) stopEyeCal();
      else if (EYE.grab) dropGrab();
      else if (SEL.count) { pushUndo(); selClear(); say('Selection cleared.', 2000); refreshButtons(); }
      else if (SOLAR.selectedId) selectPlanet(null);
      else if (SOLAR.quiz.active) stopSolarQuiz();
    }
    else if (k === 'e') setEyes(!EYE.on);
    else if (k === 'k') {
      if (eyesLive()) startEyeCal();
      else if (EYE.on) say('Loading the face model for eye tracking…', 2000);
      else say('Turn eye tracking on first (E).', 2000);
    }
    else if (k === 's') toggleShape();
    else if (k === 't') setVoice(!VOICE.on);
    else if (k === 'v') toggleCamView();
    else if (k === 'shift') mouse.shift = true;
  });
  addEventListener('keyup', (e) => { if (e.key === 'Shift') mouse.shift = false; });

  const UI_SEL = '#panel, #camfig, #guide, #eyecal, #planet-bar, #fact-card, #quiz-card';
  const movesPoints = () => app.dragMode === 'points' && app.source === 'mouse';

  function endMouseDrags(buttons) {
    if (mouse.lasso && !(buttons & 1)) {
      mouse.lasso = false;
      finishLasso('mouse', (id) => selectPlanet(id, { zoom: true }));
      refreshButtons();
    }
    if (mouse.pan && !(buttons & mouse.panBtn)) {
      mouse.pan = false;
      document.body.classList.remove('panning');
    }
  }

  function startPan(btnMask) {
    mouse.pan = true;
    mouse.panBtn = btnMask;
    document.body.classList.add('panning');
  }

  function panBy(dx, dy) {
    VIEW.x += dx;
    VIEW.y += dy;
    clampView();
  }

  function pinchRef() {
    const [a, b] = [...TOUCH.pts.values()];
    return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }

  function touchDown(e) {
    TOUCH.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (TOUCH.pts.size === 1) {
      TOUCH.downAt = performance.now();
      TOUCH.downX = e.clientX;
      TOUCH.downY = e.clientY;
      TOUCH.moved = 0;
    }
    if (TOUCH.pts.size === 2) {
      TOUCH.pinch = pinchRef();
      TOUCH.moved = 99;
      mouse.buttons = 0;
      mouse.inside = false;
      if (mouse.lasso) {
        mouse.lasso = false;
        G.lasso = null;
      }
    } else if (TOUCH.pts.size === 1) {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      if (movesPoints()) {
        mouse.inside = true;
        mouse.buttons = 1;
      }
    }
  }

  function touchMove(e) {
    const t = TOUCH.pts.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    t.x = e.clientX;
    t.y = e.clientY;
    TOUCH.moved += Math.abs(dx) + Math.abs(dy);
    if (TOUCH.pts.size >= 2 && TOUCH.pinch) {
      const p0 = TOUCH.pinch;
      const p1 = pinchRef();
      setView(VIEW.z * (p1.d / p0.d), toWorldX(p0.mx), toWorldY(p0.my), p1.mx, p1.my, true);
      TOUCH.pinch = p1;
      mouse.wheelAt = performance.now();
    } else if (TOUCH.pts.size === 1) {
      if (movesPoints()) {
        mouse.x = e.clientX;
        mouse.y = e.clientY;
        mouse.inside = true;
      } else {
        panBy(dx, dy);
      }
    }
  }

  function touchUp(e) {
    if (!TOUCH.pts.delete(e.pointerId)) return;
    if (TOUCH.pts.size < 2) TOUCH.pinch = null;
    if (TOUCH.pts.size === 0) {
      mouse.buttons = 0;
      mouse.inside = false;
      const now = performance.now();
      const tap = now - TOUCH.downAt < 250 && TOUCH.moved < 12;
      const hit = tap && SOLAR.showPlanets ? planetAtScreen(e.clientX, e.clientY, 28) : null;
      if (hit) {
        TOUCH.lastTap = 0;
        selectPlanet(hit.id, { zoom: true });
      } else if (tap && now - TOUCH.lastTap < 320 && Math.hypot(e.clientX - TOUCH.lastX, e.clientY - TOUCH.lastY) < 40) {
        TOUCH.lastTap = 0;
        if (!movesPoints()) resetSolarView(true);
      } else if (tap) {
        TOUCH.lastTap = now;
        TOUCH.lastX = e.clientX;
        TOUCH.lastY = e.clientY;
      }
    }
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      touchMove(e);
      return;
    }
    if (mouse.pan && (e.buttons & mouse.panBtn)) panBy(e.clientX - mouse.x, e.clientY - mouse.y);
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.inside = true;
    mouse.shift = e.shiftKey;
    if (mouse.clickCandidate && Math.hypot(e.clientX - mouse.downX, e.clientY - mouse.downY) >= 8) {
      mouse.clickCandidate = false;
    }
    if (!e.buttons && !mouse.lasso && !mouse.pan) {
      const onUi = e.target && e.target.closest && e.target.closest(UI_SEL);
      const hp = !onUi && SOLAR.showPlanets ? planetAtScreen(e.clientX, e.clientY, 16) : null;
      SOLAR.hoveredId = hp ? hp.id : null;
      document.body.classList.toggle('planet-hover', !!hp);
    }
    if (mouse.lasso) lassoAdd('mouse', e.clientX, e.clientY);
  });

  addEventListener('pointerdown', (e) => {
    if (e.target.closest(UI_SEL)) return;
    if (e.target && e.target.setPointerCapture) {
      try { e.target.setPointerCapture(e.pointerId); } catch {}
    }
    if (e.pointerType === 'touch') {
      touchDown(e);
      return;
    }
    mouse.buttons = e.buttons;
    mouse.shift = e.shiftKey;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.inside = true;
    mouse.clickCandidate = false;
    // Check Ctrl/Cmd lasso BEFORE !movesPoints() so Ctrl+drag works in Pan & zoom mode too!
    if (e.button === 1) {
      startPan(4);
      e.preventDefault();
    } else if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
      mouse.lasso = true;
      G.lasso = { owner: 'mouse', pts: [toWorldX(e.clientX), toWorldY(e.clientY)] };
      e.preventDefault();
    } else if (e.button === 0) {
      mouse.downX = e.clientX;
      mouse.downY = e.clientY;
      mouse.clickCandidate = true;
      if (!movesPoints()) startPan(1);
    }
  });

  addEventListener('mousedown', (e) => {
    if (e.button === 1 && !e.target.closest(UI_SEL)) e.preventDefault();
  });

  addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') {
      touchUp(e);
      return;
    }
    const wasClick = mouse.clickCandidate && e.button === 0 && !mouse.lasso
      && Math.hypot(e.clientX - mouse.downX, e.clientY - mouse.downY) < 8;
    mouse.clickCandidate = false;
    mouse.buttons = e.buttons;
    endMouseDrags(e.buttons);
    if (wasClick && SOLAR.showPlanets && !(e.target && e.target.closest && e.target.closest(UI_SEL))) {
      const hit = planetAtScreen(e.clientX, e.clientY, 20);
      if (hit) selectPlanet(hit.id, { zoom: true });
    }
    const inView = e.clientX >= 0 && e.clientX <= DIM.W && e.clientY >= 0 && e.clientY <= DIM.H;
    if (!inView && !mouse.lasso && !mouse.pan && !e.buttons) {
      mouse.inside = false;
    }
  });

  addEventListener('pointercancel', (e) => {
    mouse.clickCandidate = false;
    if (e.pointerType === 'touch') touchUp(e);
    else {
      mouse.buttons = 0;
      endMouseDrags(0);
    }
  });

  addEventListener('dblclick', (e) => {
    if (!e.target.closest(UI_SEL) && !movesPoints() && !(SOLAR.showPlanets && planetAtScreen(e.clientX, e.clientY, 20))) {
      resetSolarView(true);
    }
  });

  document.documentElement.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    SOLAR.hoveredId = null;
    document.body.classList.remove('planet-hover');
    if (!mouse.lasso && !mouse.pan && !mouse.buttons) {
      mouse.inside = false;
    }
  });

  addEventListener('contextmenu', (e) => {
    if (!e.target.closest('#panel')) e.preventDefault();
  });

  addEventListener('blur', () => {
    mouse.buttons = 0;
    mouse.shift = false;
    mouse.inside = false;
    endMouseDrags(0);
    TOUCH.pts.clear();
    TOUCH.pinch = null;
  });

  addEventListener('wheel', (e) => {
    if (e.target.closest(UI_SEL)) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? DIM.H : 1;
    zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
    mouse.wheelAt = performance.now();
  }, { passive: false });

  $('drag-view').onclick = () => setDragMode('view', false, setSource);
  $('drag-points').onclick = () => setDragMode('points', false, setSource);
  addEventListener('resize', resize);

  $('file').onchange = (e) => loadFile(e.target.files[0]);
  const drop = $('drop');
  addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('on'); });
  addEventListener('dragleave', (e) => { if (e.target === drop) drop.classList.remove('on'); });
  addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('on'); loadFile(e.dataTransfer.files[0]); });

  return { toggleCamView };
}
