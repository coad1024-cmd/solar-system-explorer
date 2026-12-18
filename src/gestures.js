import { clamp, clamp01, mix } from './math.js';
import { classifyPose, opennessMP, stickyTh } from './pose.js';
import { opennessClassic, projectCalib } from './vision-classic.js';
import { SOLAR, bodyScreenPos, planetAtScreen } from './solar.js';
import {
  Calib, DIM, EYE, G, P, S, SEL, V, VIEW, VOICE, app,
  clampView, ctl, ctls, eyesLive, flow, lat, mp, mouse, posCutoff,
  pushUndo, resetView, say, selCentroid, selClear, selPaint, selPolygon,
  selSet, selectedNear, setView, simActive, toScreenX, toScreenY, toWorldX,
  toWorldY, usingMouse, viewMoved,
} from './state.js';

export const ACT_OF = {
  fist: 'gather',
  open: 'scatter',
  flat: 'pan',
  pinch: 'select',
  point: 'draw',
  relaxed: 'hover',
  bunched: 'hover',
  none: 'none',
};

export const HOLD = {
  pinch: 0.075,
  point: 0.12,
  flat: 0.12,
  fist: 0.06,
  open: 0.06,
  relaxed: 0.14,
  bunched: 0.12,
};

export const ACT_COLOUR = {
  gather: '#5aa7e8',
  scatter: '#f0a23b',
  select: '#9cc35a',
  draw: '#9cc35a',
  pan: '#e9ebee',
  zoom: '#e9ebee',
  hover: '#8f99a4',
  none: '#8f99a4',
  clear: '#e9ebee',
  look: '#4fbf9a',
  grab: '#5aa7e8',
  move: '#4fbf9a',
  drop: '#f0a23b',
};

export function sFromO(o) {
  return o > 0.6 ? (o - 0.6) / 0.4 : o < 0.4 ? -(0.4 - o) / 0.4 : 0;
}

export function updateMode(c) {
  const o = c.o;
  const m = c.mode;
  if (!c.active) c.mode = 'none';
  else if (o < 0.3) c.mode = 'fist';
  else if (o > 0.7) c.mode = 'open';
  else if (m === 'none' || (m === 'fist' && o > 0.42) || (m === 'open' && o < 0.58)) c.mode = 'neutral';
}

let activeLeaveHandler = null;

export function resetCtl(c, notifyLeave = true) {
  const prevAct = c.act;
  c.active = false;
  c.s = 0;
  c.vx = 0;
  c.vy = 0;
  c.hand = null;
  c.res = null;
  c.pose = 'none';
  c.cand = 'none';
  c.candT = 0;
  c.act = 'none';
  c.spent = false;
  c.selPlanet = null;
  if (notifyLeave && prevAct !== 'none' && activeLeaveHandler) {
    activeLeaveHandler(c, prevAct, 'none');
  }
  c.pendingClear = false;
  c.selAdded = false;
  c.selMoved = false;
  for (const f of Object.values(c.f)) f.reset();
  updateMode(c);
}

export function driveCtl(c, sx, sy, o, R, t) {
  c.lost = 0;
  c.f.x.minCutoff = posCutoff();
  c.f.y.minCutoff = posCutoff();
  const x = c.f.x.filter(sx, t);
  const y = c.f.y.filter(sy, t);
  if (c.active && t > c.t) {
    const dt = t - c.t;
    c.vx = mix(c.vx, (x - c.fx) / dt, 0.4);
    c.vy = mix(c.vy, (y - c.fy) / dt, 0.4);
  }
  c.x = c.fx = x;
  c.y = c.fy = y;
  c.t = t;
  c.active = true;
  c.o = c.f.o.filter(o, t);
  c.R = clamp(c.f.R.filter(R, t) * S.reach, 80, 0.4 * Math.min(DIM.W, DIM.H));
  c.s = sFromO(c.o);
  updateMode(c);
}

export function loseCtl(c, dt) {
  c.lost += dt;
  if (c.lost > 0.3 && c.active) resetCtl(c);
  updateMode(c);
}

let lastVisionT = 0;
export function resetVisionClock() {
  lastVisionT = 0;
}
function visionDt(t) {
  const dt = lastVisionT ? clamp(t - lastVisionT, 0, 10) : 1 / 30;
  lastVisionT = t;
  return dt;
}

export function controlFromVision(res, t) {
  const fdt = visionDt(t);
  ctl.res = res;
  if (res.found && flow.phase === 'tracking') {
    V.track = { x: res.x, y: res.y };
    driveCtl(ctl, toScreenX(res.x / V.w), toScreenY(res.y / V.h), opennessClassic(Calib, res), (res.r / V.w) * DIM.W * 2.6, t);
  } else {
    loseCtl(ctl, fdt);
    if (ctl.lost > 1.5 && V.hist) V.track = { x: V.w / 2, y: V.h / 2 };
  }
}

export function controlFromMP(hands, t) {
  const fdt = visionDt(t);
  for (const c of ctls) {
    if (c.active && c.lost > 0 && c.lost + fdt > 0.3) resetCtl(c);
  }
  const free = new Set(ctls);
  const pairs = [];
  const gate = 0.25 * DIM.W;
  hands.forEach((h, i) => ctls.forEach((c) => {
    if (c.active) {
      const d = Math.hypot(c.fx - h.sx, c.fy - h.sy);
      if (d < gate) pairs.push({ i, c, d });
    }
  }));
  pairs.sort((a, b) => a.d - b.d);
  for (const { i, c } of pairs) {
    if (!hands[i].ctl && free.has(c)) {
      hands[i].ctl = c;
      free.delete(c);
    }
  }
  // Fast-move rescue: if an active controller was present on the previous frame (lost < 0.15s)
  // and its hand moved farther than `gate` in one inference step, keep it on the same controller
  // instead of spawning a ghost controller on ctls[1].
  const activeFreeCount = [...free].filter((c) => c.active).length;
  const fastPairs = [];
  const fastGate = 0.65 * DIM.W;
  hands.forEach((h, i) => {
    if (h.ctl) return;
    for (const c of free) {
      if (c.active && c.lost < 0.15) {
        const d = Math.hypot(c.fx - h.sx, c.fy - h.sy);
        if (d < fastGate || (hands.length === 1 && activeFreeCount === 1)) {
          fastPairs.push({ i, c, d });
        }
      }
    }
  });
  fastPairs.sort((a, b) => a.d - b.d);
  for (const { i, c } of fastPairs) {
    if (!hands[i].ctl && free.has(c)) {
      hands[i].ctl = c;
      free.delete(c);
    }
  }
  for (const h of hands) {
    if (!h.ctl) {
      const c = ctls.find((k) => free.has(k) && !k.active) || ctls.find((k) => free.has(k));
      if (c) {
        if (c.active) resetCtl(c);
        h.ctl = c;
        free.delete(c);
      }
    }
  }
  for (const h of hands) {
    if (h.ctl) {
      h.ctl.hand = h;
      driveCtl(
        h.ctl,
        h.sx,
        h.sy,
        projectCalib(Calib, h.feat, opennessMP(h.feat)),
        h.palm * Math.min(DIM.W, DIM.H) * 1.6,
        t
      );
    }
  }
  for (const c of free) {
    c.hand = null;
    loseCtl(c, fdt);
  }
}

const PREDICT_CAP = 0.06;
export const predictLead = (ageMs, k = S.predict) => k * clamp(ageMs / 1000, 0, PREDICT_CAP);

export function predictCtls() {
  if (app.source !== 'camera' || simActive() || !lat.capAt) return;
  const lead = predictLead(performance.now() - lat.capAt);
  for (const c of ctls) {
    if (c.active) {
      const maxJump = Math.min(0.35 * c.R, 60);
      const dx = c.f.x.dx * lead;
      const dy = c.f.y.dx * lead;
      const mag = Math.hypot(dx, dy);
      const scale = mag > maxJump ? maxJump / mag : 1;
      c.x = c.fx + dx * scale;
      c.y = c.fy + dy * scale;
    }
  }
}

export function controlFromMouse(dt) {
  const wasActive = ctl.active;
  ctl.active = mouse.inside;
  ctl.pose = 'none';
  ctl.act = 'none';
  ctl.selPlanet = null;
  const busyHand = mouse.lasso || mouse.pan;
  const spread = !busyHand && ((mouse.buttons & 2) || ((mouse.buttons & 1) && mouse.shift));
  const gather = !busyHand && (mouse.buttons & 1) && !mouse.shift;
  ctl.s = spread ? 1 : gather ? -1 : 0;
  ctl.o = spread ? 1 : gather ? 0 : 0.5;
  // Reset velocity when pointer first enters or touch begins so jumping across screen
  // between separate gestures never injects a huge impulse spike.
  if (!wasActive || dt <= 0) {
    ctl.vx = 0;
    ctl.vy = 0;
  } else {
    ctl.vx = mix(ctl.vx, (mouse.x - ctl.x) / dt, 0.3);
    ctl.vy = mix(ctl.vy, (mouse.y - ctl.y) / dt, 0.3);
  }
  ctl.x = mouse.x;
  ctl.y = mouse.y;
  ctl.R = 170 * S.reach;
  updateMode(ctl);
}

const zoomHint = () => (usingMouse()
  ? 'Scroll or pinch over them to zoom in.'
  : 'Pinch with both hands and pull apart to zoom in on them, or scroll over them.');
const selectedMsg = (n) => (n ? `Selected ${n.toLocaleString()} points. ${zoomHint()}` : '');

export const brushR = (c) => clamp(0.3 * c.R, 24, 72);

export function lassoAdd(owner, sx, sy) {
  const L = G.lasso;
  if (!L || L.owner !== owner) return;
  const n = L.pts.length;
  const wx = toWorldX(sx);
  const wy = toWorldY(sy);
  if (n >= 2400 || Math.hypot(wx - L.pts[n - 2], wy - L.pts[n - 1]) * VIEW.z < 4) return;
  L.pts.push(wx, wy);
}

function pointInPolygon(px, py, poly) {
  const k = poly.length / 2;
  let inside = false;
  for (let a = 0, b = k - 1; a < k; b = a++) {
    const ay = poly[2 * a + 1];
    const by = poly[2 * b + 1];
    if ((ay > py) !== (by > py) && px < poly[2 * a] + ((py - ay) * (poly[2 * b] - poly[2 * a])) / (by - ay)) {
      inside = !inside;
    }
  }
  return inside;
}

export function finishLasso(owner, onSelectPlanet = null) {
  const L = G.lasso;
  if (!L || L.owner !== owner) return;
  G.lasso = null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < L.pts.length; i += 2) {
    x0 = Math.min(x0, L.pts[i]);
    x1 = Math.max(x1, L.pts[i]);
    y0 = Math.min(y0, L.pts[i + 1]);
    y1 = Math.max(y1, L.pts[i + 1]);
  }
  if (L.pts.length < 12 || Math.max(x1 - x0, y1 - y0) * VIEW.z < 40) {
    say('That loop was too small. Draw a bigger one around a planet or asteroids.');
    return;
  }
  if (onSelectPlanet && SOLAR.showPlanets) {
    const inside = [];
    for (const [id, b] of SOLAR.bodies) {
      if (pointInPolygon(b.wx, b.wy, L.pts)) inside.push(id);
    }
    if (inside.length === 1) {
      onSelectPlanet(inside[0]);
      return;
    }
  }
  pushUndo();
  const n = selPolygon(L.pts);
  say(n ? selectedMsg(n) : 'No planet or asteroids inside that loop.');
}

export function createEyeGrabCallbacks({ saveGaze } = {}) {
  function centroidScreen(idx) {
    let x = 0;
    let y = 0;
    for (const i of idx) {
      x += P.pos[2 * i];
      y += P.pos[2 * i + 1];
    }
    return [(x / idx.length) * VIEW.z + VIEW.x, (y / idx.length) * VIEW.z + VIEW.y];
  }

  function startGrab(c) {
    const Hv = EYE.hover;
    if (!Hv || performance.now() - EYE.hoverAt > 1000 || EYE.grab || EYE.cal) return;
    const m = new Uint8Array(P.n);
    for (const i of Hv.idx) m[i] = 1;
    pushUndo();
    selSet(m.slice(), Hv.idx.length);
    const [cx, cy] = centroidScreen(Hv.idx);
    EYE.grab = { ctl: c, idx: Hv.idx, m, tx: cx, ty: cy, gen: P.gen };
    EYE.grabAt = performance.now();
    EYE.hover = null;
    if (EYE.model && EYE.samples.length >= 20 && EYE.fix && EYE.fix.f && saveGaze) {
      EYE.recal.push({ f: EYE.fix.f, x: cx / DIM.W, y: cy / DIM.H, w: 0.5 });
      if (EYE.recal.length > 60) EYE.recal.shift();
      saveGaze([...EYE.samples, ...EYE.recal]);
    }
    say(`Holding ${Hv.idx.length.toLocaleString()} points. Look where they should go, then open your hand.`, 3000);
  }

  function dropGrab(tell = true) {
    const g = EYE.grab;
    if (!g) return;
    EYE.grab = null;
    EYE.dropAt = performance.now();
    g.ctl.calm = true;
    if (g.gen !== P.gen) return;
    for (const i of g.idx) {
      P.home[2 * i] = P.pos[2 * i] / DIM.W;
      P.home[2 * i + 1] = P.pos[2 * i + 1] / DIM.H;
    }
    if (tell) say(`Dropped ${g.idx.length.toLocaleString()} points here. They stay selected; Esc clears.`, 3000);
  }

  return { startGrab, dropGrab, centroidScreen };
}

export function createGestureController(eyeCallbacks, { onSelectPlanet = null, onResetView = null } = {}) {
  const { startGrab, dropGrab } = eyeCallbacks;

  function zoomStart(a, b) {
    // Only revert G.snap if both pinches entered within a simultaneous-zoom window (< 0.25s)
    // and neither hand dragged deliberately to paint/clear; otherwise preserve the selection
    // and push G.snap to undo so paint-then-zoom remains undoable.
    const neitherClearedOrPainted = (a.pendingClear || !a.selAdded) && (b.pendingClear || !b.selAdded);
    const bothQuickEntry = Math.max(G.t - a.selT, G.t - b.selT) < 0.25
      && ((!a.selMoved && !b.selMoved) || neitherClearedOrPainted);
    if (G.snap) {
      if (bothQuickEntry) {
        selSet(G.snap.m, G.snap.count);
      } else if (G.snap.cleared || a.selAdded || b.selAdded || SEL.count !== G.snap.count) {
        VOICE.undo.push({
          view: { ...VIEW },
          m: G.snap.m,
          count: G.snap.count,
          gen: P.gen,
          back: VOICE.back.slice(),
          restoreView: false,
        });
        if (VOICE.undo.length > 30) VOICE.undo.shift();
      }
    }
    G.snap = null;
    const mx = (a.tx + b.tx) / 2;
    const my = (a.ty + b.ty) / 2;
    let wx = toWorldX(mx);
    let wy = toWorldY(my);
    let sx = mx;
    let sy = my;
    let onSel = false;
    if (SEL.count) {
      [wx, wy] = selCentroid();
      sx = wx * VIEW.z + VIEW.x;
      sy = wy * VIEW.z + VIEW.y;
      onSel = true;
    } else if (SOLAR.selectedId) {
      const sp = bodyScreenPos(SOLAR.selectedId);
      if (sp) {
        wx = sp.wx;
        wy = sp.wy;
        sx = sp.sx;
        sy = sp.sy;
        onSel = true;
      }
    }
    G.zoom = { a, b, d0: Math.hypot(a.tx - b.tx, a.ty - b.ty), z0: VIEW.z, wx, wy, sx, sy, onSel };
  }

  function zoomFrame() {
    const Z = G.zoom;
    const d = Math.hypot(Z.a.tx - Z.b.tx, Z.a.ty - Z.b.ty);
    const z = clamp((Z.z0 * (d + 40)) / (Z.d0 + 40), 0.3, 12);
    const k = Z.onSel ? clamp01((z / Z.z0 - 1) / 1.5) : 0;
    setView(z, Z.wx, Z.wy, mix(Z.sx, DIM.W / 2, k), mix(Z.sy, DIM.H / 2, k), true);
  }

  function zoomEnd() {
    for (const c of ctls) if (c.pose === 'pinch') c.spent = true;
    G.zoom = null;
    say(`Zoom ${VIEW.z.toFixed(1)}×.${viewMoved() ? ' Press Z to reset the view.' : ''}`, 2000);
  }

  function actLeave(c, from, to) {
    if (from === 'select' && to !== 'zoom') {
      const otherSelecting = ctls.some((k) => k !== c && k.act === 'select');
      if (!otherSelecting) {
        if (G.snap && (G.snap.cleared || c.selAdded || SEL.count !== G.snap.count)) {
          VOICE.undo.push({
            view: { ...VIEW },
            m: G.snap.m,
            count: G.snap.count,
            gen: P.gen,
            back: VOICE.back.slice(),
            restoreView: false,
          });
          if (VOICE.undo.length > 30) VOICE.undo.shift();
        }
        G.snap = null;
      }
      if (c.pendingClear) c.pendingClear = false;
      else if (!otherSelecting && !c.selPlanet) {
        if (SEL.count) say(selectedMsg(SEL.count));
        else if (c.selBefore) say('Selection cleared.');
      }
      c.selPlanet = null;
    } else if (from === 'draw') {
      finishLasso(c, onSelectPlanet);
      c.coolUntil = G.t + 0.4;
    } else if (from === 'gather' && EYE.grab && EYE.grab.ctl === c) {
      dropGrab();
    }
  }
  activeLeaveHandler = actLeave;

  function actEnter(c, to) {
    if (to === 'select') {
      const hitPlanet = onSelectPlanet ? planetAtScreen(c.tx, c.ty, 28) : null;
      if (hitPlanet) {
        c.selPlanet = hitPlanet.id;
        onSelectPlanet(hitPlanet.id);
        return;
      }
      c.selPlanet = null;
      const other = ctls.some((k) => k !== c && k.act === 'select');
      if (!other) G.snap = { m: SEL.m.slice(), count: SEL.count, cleared: false };
      c.selBefore = SEL.count;
      c.selT = G.t;
      c.selStartX = c.tx;
      c.selStartY = c.ty;
      c.selMoved = false;
      c.selAdded = false;
      c.pendingClear = !other && SEL.count > 0 && !selectedNear(toWorldX(c.tx), toWorldY(c.ty), brushR(c) / VIEW.z);
      c.lx = c.tx;
      c.ly = c.ty;
    } else if (to === 'draw') {
      if (!G.lasso) G.lasso = { owner: c, pts: [toWorldX(c.tx), toWorldY(c.ty)] };
    } else if (to === 'pan') {
      c.px = c.fx;
      c.py = c.fy;
    } else if (to === 'gather' && eyesLive()) {
      if (EYE.hoverPlanet && onSelectPlanet) {
        onSelectPlanet(EYE.hoverPlanet);
      } else {
        startGrab(c);
      }
    }
  }

  function actFrame(c, panScale = 1) {
    if (c.act === 'select') {
      if (c.selPlanet) return;
      if (Math.hypot(c.tx - c.selStartX, c.ty - c.selStartY) > 15) c.selMoved = true;
      if (c.pendingClear) {
        if (G.t - c.selT < 0.25) return;
        c.pendingClear = false;
        if (G.snap) G.snap.cleared = true;
        selClear();
      }
      const added = selPaint(toWorldX(c.lx), toWorldY(c.ly), toWorldX(c.tx), toWorldY(c.ty), brushR(c) / VIEW.z);
      if (added > 0) c.selAdded = true;
      c.lx = c.tx;
      c.ly = c.ty;
    } else if (c.act === 'draw') {
      lassoAdd(c, c.tx, c.ty);
    } else if (c.act === 'pan') {
      if (G.resetAt !== -1) {
        VIEW.x -= (c.fx - c.px) * S.pan * panScale;
        VIEW.y -= (c.fy - c.py) * S.pan * panScale;
        clampView();
      }
      c.px = c.fx;
      c.py = c.fy;
    }
  }

  function gestureStep(t) {
    G.t = t;
    for (const c of ctls) {
      let raw = 'none';
      if (c.active && !c.hand) raw = c.pose;
      else if (c.active) {
        const h = c.hand;
        const poseMetrics = Calib.fist && Calib.open && h.feat
          ? { ...h.pose, o: projectCalib(Calib, h.feat, h.pose.o) }
          : h.pose;
        raw = h.simPose || classifyPose(poseMetrics, stickyTh(c.pose, app.poseTh));
        const p = raw === 'pinch' ? h.pinchPt : h.tipI;
        c.f.tx.minCutoff = posCutoff();
        c.f.ty.minCutoff = posCutoff();
        c.tx = c.f.tx.filter(p.x, t);
        c.ty = c.f.ty.filter(p.y, t);
      } else {
        c.f.tx.reset();
        c.f.ty.reset();
      }
      if (raw === c.pose || raw === 'none') {
        c.pose = raw;
        c.cand = raw;
      } else if (raw !== c.cand) {
        c.cand = raw;
        c.candT = t;
      } else if (t - c.candT >= (HOLD[raw] || 0.08)) {
        c.pose = raw;
      }
      if (c.pose !== 'pinch') c.spent = false;
    }

    const pinching = ctls.filter((c) => c.pose === 'pinch' && !c.spent);
    if (pinching.length === 2 && !G.zoom) zoomStart(pinching[0], pinching[1]);
    else if (pinching.length < 2 && G.zoom) zoomEnd();

    const panCount = ctls.filter((k) => k.active && (k.pose === 'flat' || k.act === 'pan')).length || 1;
    const panScale = 1 / panCount;

    for (const c of ctls) {
      const act = c.pose === 'pinch'
        ? (G.zoom ? 'zoom' : c.spent || G.t < (c.coolUntil || 0) ? 'hover' : 'select')
        : ACT_OF[c.pose] || 'hover';
      if (act !== c.act) {
        const from = c.act;
        c.act = act;
        actLeave(c, from, act);
        actEnter(c, act);
      }
      actFrame(c, panScale);
      const s = sFromO(c.o);
      const holding = EYE.grab && EYE.grab.ctl === c;
      if (c.calm && act !== 'scatter') c.calm = false;
      if (c.active) {
        c.s = holding || c.calm ? 0 : act === 'gather' ? -Math.max(0.35, -s) : act === 'scatter' ? Math.max(0.35, s) : 0;
      }
    }

    if (G.zoom) zoomFrame();

    if (onSelectPlanet) {
      const hc = ctls.find((k) => k.active);
      if (hc) {
        const useTip = hc.act === 'select' || hc.act === 'draw';
        const hit = planetAtScreen(useTip ? hc.tx : hc.x, useTip ? hc.ty : hc.y, 28);
        SOLAR.hoveredId = hit ? hit.id : null;
      } else if (!usingMouse()) {
        SOLAR.hoveredId = null;
      }
    }

    // When hands leave the frame for > 0.5s, release any active eye-grab hold without
    // wiping out the user's painted/lassoed selection.
    if (ctls.some((c) => c.active)) G.handAt = t;
    else if (G.handAt !== null && t - G.handAt > 0.5) {
      G.handAt = null;
      if (EYE.grab) dropGrab(false);
    }

    const bothPan = ctls.every((c) => c.active && c.act === 'pan');
    if (!bothPan) G.resetAt = null;
    else if (G.resetAt === null) G.resetAt = t;
    else if (G.resetAt >= 0 && t - G.resetAt > 0.6) {
      G.resetAt = -1;
      if (viewMoved() || SOLAR.selectedId) {
        if (onResetView) onResetView();
        else resetView();
        say('View reset.', 1500);
      }
    }
  }

  function gestureReset() {
    G.zoom = null;
    G.lasso = null;
    G.snap = null;
    G.t = 0;
    G.resetAt = null;
    G.handAt = null;
    for (const c of ctls) {
      c.pose = 'none';
      c.cand = 'none';
      c.candT = 0;
      c.act = 'none';
      c.spent = false;
      c.selPlanet = null;
      c.selAdded = false;
      c.selMoved = false;
      c.pendingClear = false;
      c.coolUntil = 0;
      c.calm = false;
      c.f.tx.reset();
      c.f.ty.reset();
    }
  }

  function simHands(spec, t) {
    app.simUntil = performance.now() + 1500;
    const hands = spec.map((s) => {
      const o = s.o === undefined ? 0.5 : s.o;
      const tip = { x: s.tip[0], y: s.tip[1] };
      return {
        sx: s.x,
        sy: s.y,
        palm: 0.1,
        feat: [o, o, o],
        simPose: s.pose,
        tipI: tip,
        pinchPt: tip,
        gesture: 'sim',
        score: 1,
        poseName: s.pose,
        ctl: null,
        lm: s.lm,
      };
    });
    mp.hands = hands;
    controlFromMP(hands, t);
    gestureStep(t);
  }

  return { gestureStep, gestureReset, simHands };
}
