import { clamp, clamp01, d3, lin } from './math.js';

export const FINGERS = [[5, 8], [9, 12], [13, 16], [17, 20]]; // [knuckle, tip]: index, middle, ring, little

export const POSES = ['open', 'flat', 'relaxed', 'fist', 'point', 'pinch', 'bunched'];

export const POSE_TH_DEFAULT = {
  bunch: 0.42,
  bunchExt: 0.38,
  pinch: 0.34,
  pinchExt: 0.14,
  pointIdx: 0.55,
  pointRest: 0.42,
  fist: 0.32,
  open: 0.64,
  flatExt: 0.65,
  flatSpread: 0.42,
};

export const POSE_TH_RANGE = {
  bunch: [0.1, 1.2],
  bunchExt: [0, 0.8],
  pinch: [0.05, 1],
  pinchExt: [0, 0.8],
  pointIdx: [0.2, 1],
  pointRest: [0.05, 0.7],
  fist: [0.05, 0.6],
  open: [0.4, 0.95],
  flatExt: [0.4, 0.95],
  flatSpread: [0.05, 0.8],
};

export function fingerExt(L) {
  return FINGERS.map(([m, t]) => lin(d3(L[0], L[t]) / (d3(L[0], L[m]) || 1e-6), 1.0, 1.65));
}

export function mpFeatures(L, ext = fingerExt(L)) {
  const dir = FINGERS.map(([m, t]) => {
    const x = L[t].x - L[m].x;
    const y = L[t].y - L[m].y;
    const z = (L[t].z || 0) - (L[m].z || 0);
    const n = Math.hypot(x, y, z) || 1;
    return [x / n, y / n, z / n];
  });
  let sw = 0;
  let sa = 0;
  for (let k = 0; k < 3; k++) {
    const a = dir[k];
    const b = dir[k + 1];
    const w = ext[k] * ext[k + 1];
    const ang = (Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) * 180) / Math.PI;
    sa += w * lin(ang, 5, 16);
    sw += w;
  }
  const spread = sw < 0.2 ? 0 : sa / sw;
  const palm = d3(L[5], L[17]) || 1e-6;
  const thumb = lin(d3(L[4], L[5]) / palm, 0.45, 1.15);
  return [(ext[0] + ext[1] + ext[2] + ext[3]) / 4, spread, thumb];
}

export const opennessMP = (f) => clamp01(0.6 * f[0] + 0.2 * f[1] + 0.2 * f[2]);

export function handPose(L) {
  const ext = fingerExt(L);
  const palm = d3(L[5], L[17]) || 1e-3;
  const tips = [4, 8, 12, 16, 20];
  const c = { x: 0, y: 0, z: 0 };
  for (const i of tips) {
    c.x += L[i].x / 5;
    c.y += L[i].y / 5;
    c.z += (L[i].z || 0) / 5;
  }
  let bunch = 0;
  for (const i of tips) bunch += d3(L[i], c) / 5;
  const feat = mpFeatures(L, ext);
  const idxFwd = d3(L[0], L[8]) >= d3(L[0], L[6]) * 0.97;
  const thumbPip = d3(L[4], L[6]) / palm;
  return {
    ext,
    pinch: d3(L[4], L[8]) / palm,
    bunch: bunch / palm,
    o: opennessMP(feat),
    feat,
    idxFwd,
    thumbPip,
  };
}

// Classify static pose from handPose() metrics.
// Separates curled-rest precision pinches from fists (which fold index tip behind PIP and
// tuck the thumb near index PIP), widens flat-palm finger angle tolerance, and catches open
// palms even when the thumb is not fully abducted.
export function classifyPose(p, th = POSE_TH_DEFAULT) {
  const rest = (p.ext[1] + p.ext[2] + p.ext[3]) / 3;
  const meanExt = (p.ext[0] + rest * 3) / 4;
  if (p.bunch < th.bunch && meanExt > th.bunchExt && rest > 0.40) return 'bunched';
  const curledRest = rest < 0.30;
  const pinchLim = curledRest ? th.pinch * 0.85 : th.pinch;
  const forwardPinch = p.idxFwd === undefined || p.idxFwd || rest > 0.40;
  const tipCloserThanPip = p.thumbPip === undefined || p.pinch < 0.22 || p.pinch <= p.thumbPip * 1.08 || rest > 0.40;
  if (p.pinch < pinchLim && p.ext[0] > th.pinchExt && (!curledRest || (forwardPinch && tipCloserThanPip))) {
    return 'pinch';
  }
  if (p.ext[0] > th.pointIdx && rest < th.pointRest && p.ext[0] > rest + 0.20) return 'point';
  if (p.feat && meanExt > th.flatExt && p.feat[1] < th.flatSpread) return 'flat';
  if (p.o < th.fist) return 'fist';
  if (p.o > th.open || (p.feat && meanExt > th.flatExt && p.feat[1] >= th.flatSpread && p.o > th.open - 0.12)) {
    return 'open';
  }
  return 'relaxed';
}

export function stickyTh(pose, base = POSE_TH_DEFAULT) {
  const th = { ...base };
  if (pose === 'pinch') {
    th.pinch *= 1.35;
    th.pinchExt *= 0.8;
  } else if (pose === 'point') {
    th.pointIdx *= 0.82;
    th.pointRest *= 1.25;
  } else if (pose === 'flat') {
    th.flatSpread *= 1.25;
    th.flatExt *= 0.88;
  }
  return th;
}

export function confusion(samples, th = POSE_TH_DEFAULT) {
  const m = Object.fromEntries(POSES.map((a) => [a, Object.fromEntries(POSES.map((b) => [b, 0]))]));
  for (const { label, pose } of samples) {
    if (m[label]) m[label][classifyPose(pose, th)]++;
  }
  const rows = POSES.filter((a) => POSES.some((b) => m[a][b]));
  const recall = Object.fromEntries(
    rows.map((a) => {
      const n = POSES.reduce((k, b) => k + m[a][b], 0);
      return [a, m[a][a] / n];
    })
  );
  const macro = rows.length ? rows.reduce((k, a) => k + recall[a], 0) / rows.length : 0;
  return { m, rows, recall, macro, n: samples.length };
}

export function fitThresholds(samples, start = POSE_TH_DEFAULT) {
  const th = { ...start };
  let best = confusion(samples, th).macro;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const [k, [lo, hi]] of Object.entries(POSE_TH_RANGE)) {
      for (let i = 0; i <= 40; i++) {
        const v = +(lo + ((hi - lo) * i) / 40).toFixed(3);
        const old = th[k];
        th[k] = v;
        if (th.open < th.fist + 0.05) {
          th[k] = old;
          continue;
        }
        const sc = confusion(samples, th).macro;
        if (sc > best + 1e-9) {
          best = sc;
          moved = true;
        } else {
          th[k] = old;
        }
      }
    }
    if (!moved) break;
  }
  return th;
}
