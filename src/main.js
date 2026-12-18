import { SHAPES, STIP, createRenderer, setCloud, stepPhysics, stippleTable } from './cloud.js';
import {
  CAL_PTS, EYE_KEY, clusterAt, faceFeatures, gazePredict, isValidGazeModel,
  ridgeFit, stepCalibration, stepFixation,
} from './gaze.js';
import {
  createEyeGrabCallbacks, createGestureController, controlFromMP, controlFromMouse,
  controlFromVision, predictCtls, predictLead, resetCtl, resetVisionClock,
} from './gestures.js';
import { isSoftwareWebGL, mix } from './math.js';
import { cloudFromCSV, cloudFromImage } from './parsers.js';
import { classifyPose, confusion, fitThresholds, handPose } from './pose.js';
import {
  PLANETS, PLANET_MAP, SOLAR, answerQuiz, currentQuizPrompt, initSolarBodies,
  planetAtScreen, solarAsteroidCloud, speakFact, startQuiz, stepSolar, stopQuiz,
  stopSpeech,
} from './solar.js';
import {
  Calib, DIM, EYE, P, REC, S, SEL, V, VIEW, VOICE, app, clampView, ctls, ctl,
  eyesLive, flow, lat, mp, mpCamera, pct, primary, resetView, ringPush,
  say, selCentroid, setView, simActive, toScreenX, toScreenY, toWorldX,
  toWorldY, zoomAt,
} from './state.js';
import {
  applyUi, buildPlanetBar, coachLine, drawCamView, drawCamViewMP, drawGlyphs, drawHud, exportRecording,
  eyeTick, feedRecorder, fitRecorded, recSamples, refreshButtons, refreshEngineUI,
  refreshEyesUI, refreshPanel, refreshSolarUI, refreshStatus, setDragMode, sizeCam,
  startRecording, syncActionButtons, syncCamOpen, syncEyeCalModal, ui, wireUI,
} from './ui.js';
import {
  animateView, fixationAt, noteFixation, refreshVoiceUI, setVoice, setVoiceHooks,
  simSpeech, voiceTick,
} from './voice.js';
import {
  adaptBackground, analyzeClassic, classicFeaturesOf, feedBackground,
  opennessClassic, projectCalib, sampleBox, sampleColour, startBackgroundCapture,
  visionResize,
} from './vision-classic.js';

const $ = (id) => document.getElementById(id);
const mk = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

const MP_DIR = './vendor/mediapipe-1.2.3';
const SW = 320;
const SH = 240;
const SKIN = '#c8977a';
const SLEEVE = '#6e3131';

const synth = {
  canvas: mk(SW, SH),
  ctx: null,
  scene: null,
  noise: [],
  f: 0,
  t0: 0,
  last: 0,
};
synth.ctx = synth.canvas.getContext('2d');

(function buildSynthetic() {
  const c = mk(SW, SH);
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, SH);
  g.addColorStop(0, '#6d7780');
  g.addColorStop(1, '#4c555e');
  x.fillStyle = g;
  x.fillRect(0, 0, SW, SH);
  x.fillStyle = '#8b6a4c';
  x.fillRect(SW * 0.62, SH * 0.12, SW * 0.34, SH * 0.06);
  x.fillStyle = '#2f4a3a';
  x.beginPath();
  x.ellipse(SW * 0.14, SH * 1.05, SW * 0.16, SH * 0.4, 0, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = SKIN;
  x.beginPath();
  x.ellipse(SW * 0.13, SH * 0.4, SW * 0.07, SH * 0.14, 0, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#3a2a22';
  x.beginPath();
  x.ellipse(SW * 0.13, SH * 0.3, SW * 0.075, SH * 0.07, 0, Math.PI, 0);
  x.fill();
  synth.scene = c;

  let seed = 7;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let t = 0; t < 4; t++) {
    const n = mk(SW, SH);
    const nx = n.getContext('2d');
    const im = nx.createImageData(SW, SH);
    for (let i = 0; i < im.data.length; i += 4) {
      const v = rng() < 0.5 ? 0 : 255;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
      im.data[i + 3] = rng() * 22;
    }
    nx.putImageData(im, 0, 0);
    synth.noise.push(n);
  }
})();

function synthPose(t) {
  return {
    x: 0.6 + 0.17 * Math.sin(0.55 * t),
    y: 0.5 + 0.1 * Math.sin(0.83 * t + 1),
    g: Math.max(0, Math.min(1, 0.5 + 0.75 * Math.sin(1.1 * t))),
  };
}

function drawSynthetic(p, f) {
  const x = synth.ctx;
  x.drawImage(synth.scene, 0, 0);
  if (p) {
    const u = 26;
    const cx = p.x * SW;
    const cy = p.y * SH;
    const g = p.g;
    const line = (ax, ay, bx, by) => {
      x.beginPath();
      x.moveTo(ax, ay);
      x.lineTo(bx, by);
      x.stroke();
    };
    x.fillStyle = SLEEVE;
    x.fillRect(cx - 0.8 * u, cy + 1.25 * u, 1.6 * u, SH);
    x.fillStyle = SKIN;
    x.fillRect(cx - 0.68 * u, cy + 0.4 * u, 1.36 * u, 0.9 * u);
    x.beginPath();
    x.ellipse(cx, cy, 0.95 * u, 1.05 * u, 0, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = SKIN;
    x.lineCap = 'round';
    x.lineWidth = 0.42 * u;
    const spread = mix(0.03, 0.27, g);
    const L = mix(0.3, 1.85, g) * u;
    [0.92, 1.05, 1.0, 0.8].forEach((k, i) => {
      const off = i - 1.5;
      const a = -Math.PI / 2 + off * spread;
      const bx = cx + off * 0.45 * u;
      const by = cy - 0.72 * u;
      line(bx, by, bx + Math.cos(a) * L * k, by + Math.sin(a) * L * k);
    });
    x.lineWidth = 0.48 * u;
    const ta = mix(-Math.PI * 0.55, -Math.PI * 0.92, g);
    const TL = mix(0.35, 1.25, g) * u;
    const tx = cx - 0.75 * u;
    const ty = cy + 0.15 * u;
    line(tx, ty, tx + Math.cos(ta) * TL, ty + Math.sin(ta) * TL);
  }
  x.drawImage(synth.noise[f % synth.noise.length], 0, 0);
}

function grab(src, sw, sh) {
  const c = V.ctx;
  c.setTransform(-1, 0, 0, 1, V.w, 0);
  c.drawImage(src, 0, 0, sw, sh, 0, 0, V.w, V.h);
  c.setTransform(1, 0, 0, 1, 0, 0);
  V.frame = c.getImageData(0, 0, V.w, V.h);
  return V.frame.data;
}

const video = $('video');
const hud = $('hud');
const hctx = hud.getContext('2d');
const renderer = createRenderer($('gl'), resize);

function resize() {
  DIM.W = innerWidth;
  DIM.H = innerHeight;
  const dpr = window.devicePixelRatio || 1;
  for (const c of [renderer.getCanvas(), hud]) {
    c.width = Math.round(DIM.W * dpr);
    c.height = Math.round(DIM.H * dpr);
  }
  stepSolar(0);
}

function setPhase(p) {
  flow.phase = p;
  flow.t = performance.now();
  flow.hold = 0;
  flow.left = p === 'bg-wait' && app.source !== 'synthetic' ? 3 : 0;
  refreshStatus();
}

function requestBackground() {
  if (app.source === 'mouse' || mpCamera()) return;
  setPhase('bg-wait');
}

function requestColour() {
  if (app.source === 'mouse' || mpCamera() || !V.frame) return;
  if (sampleColour(V, V.frame.data)) {
    app.statusError = '';
    if (flow.phase !== 'bg-wait' && flow.phase !== 'bg-capture') setPhase('tracking');
    else refreshStatus();
  } else {
    app.statusError = 'Not enough usable colour in the box. Add light, and fill the box with your palm.';
    refreshStatus();
  }
}

function requestPose(which) {
  if (app.source === 'mouse' || flow.phase !== 'tracking') return;
  Calib.pending = { which, acc: null, n: 0, ctl: primary() };
  refreshStatus();
}

function feedCalib(f) {
  const p = Calib.pending;
  if (!p || !f) return;
  if (!p.acc) p.acc = f.map(() => 0);
  f.forEach((v, k) => { p.acc[k] += v; });
  if (++p.n >= 12) {
    Calib[p.which] = p.acc.map((v) => v / p.n);
    Calib.pending = null;
    refreshStatus();
  }
}

function autoColour() {
  if (flow.phase !== 'colour' || !V.bg) return;
  const { x, y, s } = sampleBox(V);
  let on = 0;
  for (let yy = y; yy < y + s; yy++) {
    for (let xx = x; xx < x + s; xx++) on += V.mask[yy * V.w + xx];
  }
  flow.hold = on >= s * s * 0.85 ? flow.hold + 1 : 0;
  if (flow.hold >= 15) requestColour();
}

function flowTick(now) {
  if (flow.phase === 'bg-wait') {
    const wait = app.source === 'synthetic' ? 0 : 3000;
    const left = Math.ceil((wait - (now - flow.t)) / 1000);
    if (left <= 0) {
      setPhase('bg-capture');
      startBackgroundCapture(V, () => setPhase(V.hist ? 'tracking' : 'colour'));
    } else if (left !== flow.left) {
      flow.left = left;
      refreshStatus();
    }
  }
}

function saveGazeModel(samples) {
  EYE.model = ridgeFit(samples, 0.01, DIM.W, DIM.H);
  persistGaze();
}

function persistGaze() {
  if (!EYE.model || !isValidGazeModel({ v: 1, ...EYE.model })) return;
  try {
    const { mu, sd, w, err } = EYE.model;
    localStorage.setItem(EYE_KEY, JSON.stringify({ v: 1, mu, sd, w, err }));
  } catch {}
}

function forgetGaze() {
  EYE.model = null;
  EYE.samples = [];
  EYE.recal = [];
  try { localStorage.removeItem(EYE_KEY); } catch {}
  say('Eye calibration forgotten.', 2000);
  refreshEyesUI();
}

const SPEEDS = [0.5, 1, 2, 4];

function planetFocusLayout(p) {
  const left = ui.panelMin || DIM.W <= 760 ? 16 : 340;
  const right = DIM.W <= 760 ? 16 : 348;
  const tx = DIM.W <= 760 ? DIM.W * 0.5 : left + Math.max(240, DIM.W - left - right) * 0.5;
  const ty = DIM.W <= 760 ? DIM.H * 0.34 : DIM.H * 0.48;
  const b = SOLAR.bodies.get(p.id);
  const r = SOLAR.trueScale && b ? b.r : p.kidR;
  const z = Math.min(7.5, Math.max(2.4, Math.round((68 / Math.max(r, 7)) * 10) / 10));
  return { tx, ty, z };
}

function selectPlanet(id, opts = {}) {
  const { zoom = true, quiet = false } = opts;
  if (!id) {
    SOLAR.selectedId = null;
    stopSpeech();
    refreshSolarUI();
    return null;
  }
  const p = PLANET_MAP[id];
  if (!p) return null;
  SOLAR.showPlanets = true;
  SOLAR.selectedId = id;
  const b = SOLAR.bodies.get(id);
  const qRes = SOLAR.quiz.active ? answerQuiz(id) : null;
  if (zoom && b) {
    const { tx, ty, z } = planetFocusLayout(p);
    animateView(z, b.wx * VIEW.z + VIEW.x, b.wy * VIEW.z + VIEW.y, tx, ty, false, id);
  }
  if (!quiet) {
    if (SOLAR.autoRead) {
      speakFact(`${p.name}, ${p.kind}. ${p.facts[0]}`);
    } else if (!qRes) {
      say(`${p.name}: ${p.facts[0]}`, 4500);
    }
  }
  refreshSolarUI();
  return p;
}

function stepSelectedPlanet(delta) {
  const cur = SOLAR.selectedId ? PLANET_MAP[SOLAR.selectedId] : null;
  const idx = cur ? PLANETS.findIndex((x) => x.id === cur.id) : (delta > 0 ? -1 : 0);
  const next = PLANETS[(idx + delta + PLANETS.length) % PLANETS.length];
  selectPlanet(next.id, { zoom: true });
}

function resetSolarView(clearSelection = true) {
  if (clearSelection) {
    SOLAR.selectedId = null;
    stopSpeech();
  }
  resetView();
  say('Solar System view reset.', 1500);
  refreshSolarUI();
}

function resetSolarCloud() {
  SOLAR.showPlanets = true;
  SOLAR.selectedId = null;
  initSolarBodies();
  setCloud(solarAsteroidCloud((Math.random() * 1e9) | 0, DIM.W, DIM.H));
  resetView();
  refreshButtons();
  refreshSolarUI();
  say('Solar System asteroids refreshed.', 2000);
}

function setOrbitPlaying(on) {
  SOLAR.playing = !!on;
  refreshSolarUI();
  say(SOLAR.playing ? 'Planets are orbiting.' : 'Orbits paused.', 1500);
}

function toggleOrbitPlay() {
  setOrbitPlaying(!SOLAR.playing);
}

function stepOrbitSpeed(dir = 1) {
  const i = SPEEDS.indexOf(SOLAR.speed);
  const next = SPEEDS[((i < 0 ? 1 : i) + (dir >= 0 ? 1 : SPEEDS.length - 1)) % SPEEDS.length];
  SOLAR.speed = next;
  refreshSolarUI();
  say(`Orbit speed: ${next}×.`, 1500);
}

function toggleSolarScale() {
  SOLAR.trueScale = !SOLAR.trueScale;
  stepSolar(0);
  refreshSolarUI();
  say(
    SOLAR.trueScale
      ? 'True Scale sizes! Notice how tiny rocky worlds look next to Jupiter and the Sun.'
      : 'Kid View sizes restored so every planet is easy to tap.',
    3500
  );
}

function toggleOrbits() {
  SOLAR.showOrbits = !SOLAR.showOrbits;
  refreshSolarUI();
}

function toggleAutoRead() {
  SOLAR.autoRead = !SOLAR.autoRead;
  if (!SOLAR.autoRead) {
    stopSpeech();
  } else if (SOLAR.selectedId && PLANET_MAP[SOLAR.selectedId]) {
    const p = PLANET_MAP[SOLAR.selectedId];
    speakFact(`${p.name}, ${p.kind}. ${p.facts[0]}`);
  }
  refreshSolarUI();
}

function readSelectedFact() {
  const p = SOLAR.selectedId ? PLANET_MAP[SOLAR.selectedId] : PLANETS[3];
  if (p) speakFact(`${p.name}. ${p.facts.join(' ')}`);
}

function startSolarQuiz() {
  SOLAR.showPlanets = true;
  startQuiz();
  refreshSolarUI();
}

function stopSolarQuiz() {
  stopQuiz();
  refreshSolarUI();
}

function nextQuizClue() {
  const Q = SOLAR.quiz;
  if (!Q.active || Q.idx >= Q.order.length) {
    startSolarQuiz();
    return;
  }
  Q.idx = (Q.idx + 1) % Q.order.length;
  Q.feedback = 'New clue! Pinch, click, look, or say its name.';
  Q.feedbackKind = '';
  refreshSolarUI();
}

const eyeCallbacks = createEyeGrabCallbacks({ saveGaze: saveGazeModel });
const { gestureStep, gestureReset, simHands } = createGestureController(eyeCallbacks, {
  onSelectPlanet: (id) => selectPlanet(id, { zoom: true }),
  onResetView: () => resetSolarView(true),
});
const { dropGrab, centroidScreen } = eyeCallbacks;

function eyeReset() {
  EYE.feat = null;
  EYE.seenAt = -1e9;
  EYE.gazeAt = -1e9;
  EYE.win.length = 0;
  EYE.fix = null;
  EYE.hover = null;
  EYE.hoverPlanet = null;
  if (EYE.grab) dropGrab(false);
  EYE.fx.reset();
  EYE.fy.reset();
}

function startEyeCal() {
  if (!eyesLive()) return;
  if (EYE.grab) dropGrab(false);
  EYE.cal = { i: 0, t0: -1, lastT: undefined, got: [], all: [] };
  EYE.hover = null;
  syncEyeCalModal(true);
  refreshEyesUI();
}

function stopEyeCal() {
  if (!EYE.cal) {
    syncEyeCalModal(false);
    return;
  }
  EYE.cal = null;
  syncEyeCalModal(false);
  say('Calibration stopped.', 2000);
  refreshEyesUI();
}

setVoiceHooks({
  startEyeCal,
  selectPlanet: (id, opts) => selectPlanet(id, opts),
  resetSolarView: (clearSel) => resetSolarView(clearSel),
  setOrbitPlaying,
  stepOrbitSpeed,
  startQuiz: startSolarQuiz,
  readFact: readSelectedFact,
});

function pickHover() {
  EYE.hoverAt = performance.now();
  const p = EYE.fix && SOLAR.showPlanets ? planetAtScreen(EYE.fix.x, EYE.fix.y, 48) : null;
  EYE.hoverPlanet = p ? p.id : null;
  EYE.hover = EYE.fix ? clusterAt(EYE, P, VIEW, SEL, DIM.W, DIM.H, EYE.fix.x, EYE.fix.y) : null;
}

function gazeAt(sx, sy, t) {
  stepFixation(EYE, DIM.W, DIM.H, sx, sy, t, VOICE.freezeUntil, noteFixation, pickHover);
}

function eyeFrame(f, open, t) {
  if (f) EYE.seenAt = performance.now();
  if (f && open < 0.1) f = null;
  if (f) EYE.feat = f;
  if (EYE.cal) {
    const res = stepCalibration(EYE, f, t, DIM.W, DIM.H);
    if (res.completed) {
      syncEyeCalModal(false);
      if (res.failed) {
        say('Calibration could not fit a steady gaze model. Please try again.', 4500);
      } else {
        persistGaze();
        say(`Calibrated: about ±${Math.round(EYE.model.err)} px on the dots. Look at a cluster of points to light it up.`, 4500);
      }
      refreshEyesUI();
    }
    return;
  }
  if (!f || !EYE.model) return;
  const [x, y] = gazePredict(EYE.model, f);
  gazeAt(x * DIM.W, y * DIM.H, t);
}

function mpBundle() {
  if (!mp.bundle) {
    mp.bundle = (async () => {
      const mod = await import(new URL(`${MP_DIR}/vision_bundle.mjs`, location.href).href);
      mp.files = await mod.FilesetResolver.forVisionTasks(new URL(`${MP_DIR}/wasm`, location.href).href);
      mp.mod = mod;
    })();
    mp.bundle.catch(() => { mp.bundle = null; });
  }
  return mp.bundle;
}

function loadFace() {
  if (!EYE.promise) {
    EYE.promise = (async () => {
      await mpBundle();
      const { FaceLandmarker } = mp.mod;
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: new URL('./models/face_landmarker.task', location.href).href, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFacialTransformationMatrixes: true,
        outputFaceBlendshapes: false,
      });
      // Match hand-worker.js: never run MediaPipe WebGL delegate on SwiftShader/software GL.
      const soft = isSoftwareWebGL();
      if (!soft) {
        try {
          EYE.face = await FaceLandmarker.createFromOptions(mp.files, opts('GPU'));
          EYE.delegate = 'GPU';
          return EYE.face;
        } catch {}
      }
      EYE.face = await FaceLandmarker.createFromOptions(mp.files, opts('CPU'));
      EYE.delegate = 'CPU';
      return EYE.face;
    })();
    EYE.promise.catch(() => { EYE.promise = null; });
  }
  return EYE.promise;
}

async function setEyes(on) {
  if (on && !mpCamera()) {
    say('Eye tracking needs the camera, with the MediaPipe engine.', 3500);
    on = false;
  }
  EYE.on = on;
  EYE.cal = null;
  syncEyeCalModal(false);
  eyeReset();
  refreshEyesUI();
  if (!on) return;
  try {
    await loadFace();
  } catch (e) {
    if (EYE.on) {
      EYE.on = false;
      say(`The face model could not load (${e && e.message ? e.message : e}).`, 5000);
      refreshEyesUI();
    }
    return;
  }
  if (!EYE.on) return;
  if (!EYE.model) startEyeCal();
  else say('Eye tracking on. Look at a cluster of points to light it up.', 3000);
  refreshEyesUI();
}

function faceTick(now) {
  if (EYE.slow > 14 && (EYE.skip ^= 1)) return;
  if (!video.videoWidth || !video.videoHeight) return;
  const t0 = performance.now();
  let r = null;
  EYE.ts = Math.max(EYE.ts + 1, Math.round(now));
  try {
    r = EYE.face.detectForVideo(video, EYE.ts);
    EYE.fails = 0;
  } catch (e) {
    eyeFrame(null, 0, now / 1000);
    if (++EYE.fails === 30) {
      console.warn('Face model keeps failing, eye tracking off:', e);
      EYE.fails = 0;
      setEyes(false);
      say('Eye tracking stopped: the face model keeps failing.', 5000);
    }
    return;
  }
  EYE.slow = mix(EYE.slow, performance.now() - t0, 0.1);
  const L = r && r.faceLandmarks && r.faceLandmarks[0];
  if (!L || L.length < 478) {
    eyeFrame(null, 0, now / 1000);
    return;
  }
  const { f, open } = faceFeatures(
    L,
    r.facialTransformationMatrixes && r.facialTransformationMatrixes[0],
    video.videoWidth / video.videoHeight
  );
  eyeFrame(f, open, now / 1000);
}

async function faceImage(url) {
  await loadFace();
  const img = new Image();
  img.src = url;
  await img.decode();
  const vopts = { numFaces: 1, outputFacialTransformationMatrixes: true, outputFaceBlendshapes: false };
  mp.busy = true;
  try {
    await EYE.face.setOptions({ ...vopts, runningMode: 'IMAGE' });
    const r = EYE.face.detect(img);
    const L = r.faceLandmarks[0];
    const M = r.facialTransformationMatrixes && r.facialTransformationMatrixes[0];
    return L ? { n: L.length, matrix: !!M, ...faceFeatures(L, M, img.naturalWidth / img.naturalHeight) } : { n: 0 };
  } finally {
    await EYE.face.setOptions({ ...vopts, runningMode: 'VIDEO' });
    mp.busy = false;
  }
}

function loadMP() {
  if (!mp.promise) {
    mp.promise = new Promise((resolve, reject) => {
      const w = new Worker('./hand-worker.js?v=2');
      w.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'ready') {
          mp.worker = mp.rec = w;
          mp.conns = m.conns;
          mp.delegate = m.delegate;
          mp.gpu = m.gpu;
          resolve(w);
        } else if (m.type === 'error' && m.during === 'init') {
          w.terminate();
          reject(new Error(m.message));
        } else {
          onHandWorker(m);
        }
      };
      w.onerror = (e) => {
        e.preventDefault();
        w.terminate();
        const msg = e.message || 'the hand model worker stopped';
        if (mp.worker !== w) {
          reject(new Error(msg));
          return;
        }
        mp.worker = mp.rec = null;
        mp.promise = null;
        mp.sent.clear();
        mp.fails = 0;
        mp.conns = null;
        mp.delegate = '';
        for (const p of mp.wait.values()) p.rej(new Error(msg));
        mp.wait.clear();
        app.engineNote = `MediaPipe stopped working (${msg}). Using Classic CV.`;
        setEngine('classic');
      };
      w.postMessage({ type: 'init', dir: MP_DIR, model: './models/gesture_recognizer.task', numHands: 2 });
    });
    mp.promise.catch(() => { mp.promise = null; });
  }
  return mp.promise;
}

function mpAsk(msg, transfer) {
  const id = mp.nextId++;
  return new Promise((res, rej) => {
    mp.wait.set(id, { res, rej });
    mp.worker.postMessage({ ...msg, id }, transfer);
  });
}

function onHandWorker(m) {
  const p = m.id !== undefined && mp.wait.get(m.id);
  if (p) {
    mp.wait.delete(m.id);
    if (m.type === 'error') p.rej(new Error(m.message));
    else p.res(m.r);
  } else if (m.type === 'hands') {
    mpResult(m.ts, m.r);
  } else if (m.type === 'refused') {
    if (mp.refused.length < 20) mp.refused.push({ uri: m.url, dir: m.directive });
  } else if (m.type === 'error' && m.during === 'frame') {
    mpResult(m.ts, null, m.message);
  }
}

async function mpImage(url) {
  await loadMP();
  const img = new Image();
  img.src = url;
  await img.decode();
  const bmp = await createImageBitmap(img);
  mp.busy = true;
  mp.sent.clear();
  try {
    const r = await mpAsk({ type: 'image', bitmap: bmp }, [bmp]);
    return r.worldLandmarks.map((wl, i) => {
      const g = r.gestures[i] && r.gestures[i][0];
      const pose = handPose(wl);
      return {
        gesture: g ? g.categoryName : 'None',
        score: g ? g.score : 0,
        feat: pose.feat,
        openness: pose.o,
        pose: classifyPose(pose, app.poseTh),
        metrics: pose,
        lm: r.landmarks[i],
      };
    });
  } finally {
    mp.busy = false;
  }
}

function mpSend(now, meta) {
  if (!video.videoWidth || !video.videoHeight) return;
  const w = mp.worker;
  mp.ts = Math.max(mp.ts + 1, Math.round(now));
  const f = { ts: mp.ts, now, t0: performance.now(), ct: (meta && (meta.captureTime || meta.receiveTime)) || null };
  mp.sent.set(f.ts, f);
  createImageBitmap(video).then((bmp) => {
    if (mp.sent.get(f.ts) === f && mp.worker === w) {
      w.postMessage({ type: 'frame', bitmap: bmp, ts: f.ts }, [bmp]);
    } else {
      bmp.close();
    }
  }, (e) => {
    if (mp.sent.get(f.ts) === f) mpResult(f.ts, null, e && e.message ? e.message : String(e));
  });
}

let visionFrames = 0;
let visionFps = 0;
let last = performance.now();
let fpsT = last;

function mpResult(ts, r, err) {
  const f = mp.sent.get(ts);
  if (!f) return;
  for (const k of mp.sent.keys()) if (k <= ts) mp.sent.delete(k);
  if (app.engine !== 'mediapipe' || app.source !== 'camera' || !app.stream || app.busy || mp.busy || flow.phase !== 'tracking') return;
  if (err) {
    if (++mp.fails === 30) {
      console.warn('MediaPipe inference keeps failing, using Classic CV:', err);
      app.engineNote = `MediaPipe stopped working (${err}). Using Classic CV.`;
      mp.fails = 0;
      setEngine('classic');
      return;
    }
  } else {
    mp.fails = 0;
    const done = performance.now();
    lat.hasCapture = !!f.ct;
    lat.age = f.ct ? f.t0 - f.ct : null;
    lat.infMs = done - f.t0;
    ringPush(lat.inf, lat.infMs);
    if (f.ct) ringPush(lat.ring, done - f.ct);
    lat.capAt = f.ct || f.now;
  }
  mpHands(r, f.now);
  feedRecorder(f.now, mp.hands);
}

function mpHands(r, now) {
  visionFrames++;
  const hands = [];
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  if (r) {
    for (let i = 0; i < r.landmarks.length; i++) {
      const lm = r.landmarks[i];
      const g = r.gestures[i] && r.gestures[i][0];
      let cx = 0;
      let cy = 0;
      for (const q of [0, 5, 9, 13, 17]) {
        cx += lm[q].x;
        cy += lm[q].y;
      }
      cx /= 5;
      cy /= 5;
      const pose = handPose(r.worldLandmarks[i]);
      const poseForClass = Calib.fist && Calib.open
        ? { ...pose, o: projectCalib(Calib, pose.feat, pose.o) }
        : pose;
      hands.push({
        lm,
        wl: r.worldLandmarks[i],
        feat: pose.feat,
        pose: poseForClass,
        poseName: classifyPose(poseForClass, app.poseTh),
        gesture: g ? g.categoryName : 'None',
        score: g ? g.score : 0,
        sx: toScreenX(1 - cx),
        sy: toScreenY(cy),
        palm: Math.hypot((lm[5].x - lm[17].x) * vw, (lm[5].y - lm[17].y) * vh) / Math.min(vw, vh),
        ctl: null,
        tipI: { x: toScreenX(1 - lm[8].x), y: toScreenY(lm[8].y) },
        pinchPt: { x: toScreenX(1 - (lm[4].x + lm[8].x) / 2), y: toScreenY((lm[4].y + lm[8].y) / 2) },
      });
    }
  }
  mp.hands = hands;
  controlFromMP(hands, now / 1000);
  gestureStep(now / 1000);
  if (EYE.on && EYE.face && !EYE.queued) {
    EYE.queued = true;
    setTimeout(() => {
      EYE.queued = false;
      if (EYE.on && EYE.face && app.stream && !mp.busy) faceTick(performance.now());
    }, 0);
  }
  const pc = Calib.pending ? Calib.pending.ctl : null;
  feedCalib(pc && pc.active && pc.hand ? pc.hand.feat : null);
  drawCamViewMP(hands, video);
}

function measuredFrame(now, meta, work) {
  const t0 = performance.now();
  const ct = meta && (meta.captureTime || meta.receiveTime);
  lat.hasCapture = !!ct;
  lat.age = ct ? t0 - ct : null;
  work();
  lat.infMs = performance.now() - t0;
  lat.capAt = ct || now;
  ringPush(lat.inf, lat.infMs);
  if (ct) ringPush(lat.ring, lat.age + lat.infMs);
}

const rv = { ok: 'requestVideoFrameCallback' in HTMLVideoElement.prototype, handle: 0, last: 0 };

function armFrameCallback() {
  if (rv.ok && app.stream) rv.handle = video.requestVideoFrameCallback(onVideoFrame);
}

function onVideoFrame(now, meta) {
  if (!app.stream) return;
  armFrameCallback();
  app.lastVideoTime = video.currentTime;
  cameraFrame(now, meta);
  rv.last = performance.now();
}

function cameraFrame(now, meta) {
  if (app.busy || app.source !== 'camera') return;
  if (!video.videoWidth || !video.videoHeight) return;
  if (app.engine !== 'mediapipe') {
    measuredFrame(now, meta, () => visionTick(video, video.videoWidth, video.videoHeight, now));
  } else if (flow.phase === 'tracking' && mp.rec && !mp.busy) {
    let lastSent = 0;
    for (const f of mp.sent.values()) lastSent = Math.max(lastSent, f.t0);
    if (!mp.sent.size || (performance.now() - lastSent > 2000 && mp.sent.size < 8)) mpSend(now, meta);
  }
}

function stopCamera() {
  if (app.stream) {
    app.stream.getTracks().forEach((t) => t.stop());
    app.stream = null;
  }
  if (rv.handle) {
    video.cancelVideoFrameCallback(rv.handle);
    rv.handle = 0;
  }
  video.srcObject = null;
  app.lastVideoTime = -1;
  lat.ring.length = 0;
  lat.inf.length = 0;
  lat.capAt = 0;
  mp.sent.clear();
  if (EYE.on) {
    EYE.on = false;
    EYE.cal = null;
    syncEyeCalModal(false);
    eyeReset();
    refreshEyesUI();
  }
  gestureReset();
  ctls.forEach((c) => resetCtl(c, false));
  resetVisionClock();
  mp.hands = [];
  STIP.cam = null;
}

function waitForVideoDimensions(timeoutMs = 2500) {
  if (video.videoWidth > 0 && video.videoHeight > 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const start = performance.now();
    function check() {
      if (!app.stream) { resolve(false); return; }
      if (video.videoWidth > 0 && video.videoHeight > 0) { resolve(true); return; }
      if (performance.now() - start > timeoutMs) { resolve(false); return; }
      requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  });
}

async function startEngine() {
  if (app.engine !== 'mediapipe') {
    await waitForVideoDimensions();
    if (app.source !== 'camera' || app.engine !== 'classic') return;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const targetH = Math.max(12, Math.round((192 * vh) / vw));
    visionResize(V, 192, targetH, mk);
    sizeCam(V.w, V.h);
    setPhase('bg-wait');
    return;
  }
  setPhase('loading');
  try {
    await loadMP();
    if (app.source === 'camera' && app.engine === 'mediapipe') setPhase('tracking');
  } catch (e) {
    if (app.source !== 'camera' || app.engine !== 'mediapipe') return;
    console.warn('MediaPipe failed to load, using Classic CV:', e);
    app.engineNote = `MediaPipe could not load (${e && e.message ? e.message : e}). Using Classic CV.`;
    setEngine('classic');
  }
}

function syncShapeButtons() {
  for (const m of SHAPES) $(`draw-${m}`).setAttribute('aria-pressed', String(m === app.shapeMode));
}

function resetInactiveShapes(modes = ['hand', 'camera']) {
  if (modes.includes(app.shapeMode) && (app.shapeMode !== 'hand' || !simActive())) {
    app.shapeMode = 'off';
    syncShapeButtons();
  }
}

function setSource(next) {
  if (next !== 'camera') {
    if (app.camStarting) {
      app.camTok++;
      app.camStarting = false;
      const camBtn = $('src-camera');
      if (camBtn) {
        camBtn.disabled = false;
        camBtn.textContent = 'Camera';
      }
    }
    stopCamera();
  }
  app.simUntil = 0;
  app.source = next;
  if (next !== 'camera') resetInactiveShapes(['hand', 'camera']);
  app.statusError = '';
  ['camera', 'synth', 'mouse'].forEach((k) => {
    $(`src-${k}`).setAttribute('aria-pressed', String(next === (k === 'synth' ? 'synthetic' : k)));
  });
  gestureReset();
  ctls.forEach((c) => resetCtl(c, false));
  resetVisionClock();
  mp.hands = [];
  Calib.fist = Calib.open = Calib.pending = null;
  V.bgCapture = null;
  $('camfig').classList.toggle('hidden', next === 'mouse' || !app.camVisible);
  syncCamOpen();
  if (next === 'synthetic') {
    visionResize(V, 192, 144, mk);
    sizeCam(V.w, V.h);
    synth.f = 0;
    setPhase('bg-wait');
  } else if (next === 'mouse') {
    setPhase('idle');
  }
  if ($('drag-view')) {
    setDragMode(next === 'mouse' ? 'points' : 'view', true, setSource);
  }
  refreshButtons();
}

function setEngine(next) {
  if (next === 'mediapipe' && !app.mpPossible) return;
  if (next === app.engine) {
    refreshEngineUI();
    return;
  }
  app.engine = next;
  mp.sent.clear();
  if (next === 'mediapipe') app.engineNote = '';
  if (EYE.on) {
    EYE.on = false;
    EYE.cal = null;
    syncEyeCalModal(false);
    eyeReset();
    refreshEyesUI();
  }
  if (next !== 'mediapipe') {
    resetInactiveShapes(app.source === 'camera' || app.camStarting ? ['hand'] : ['hand', 'camera']);
  }
  gestureReset();
  ctls.forEach((c) => resetCtl(c, false));
  resetVisionClock();
  mp.hands = [];
  Calib.fist = Calib.open = Calib.pending = null;
  V.bgCapture = null;
  refreshEngineUI();
  if (app.source === 'camera' && app.stream) startEngine();
  else refreshStatus();
}

async function startCamera() {
  if (app.camStarting) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    app.statusError = 'This browser offers no camera here. Open the page from a file or http://localhost.';
    resetInactiveShapes(['hand', 'camera']);
    refreshStatus();
    return;
  }
  stopCamera();
  const tok = ++app.camTok;
  app.statusError = '';
  app.camStarting = true;
  const btn = $('src-camera');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  if (app.engine === 'mediapipe') loadMP().catch(() => {});
  try {
    const got = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 }, facingMode: 'user' },
    });
    if (tok !== app.camTok) {
      got.getTracks().forEach((t) => t.stop());
      return;
    }
    app.stream = got;
    video.srcObject = app.stream;
    await video.play();
    if (tok !== app.camTok) {
      stopCamera();
      return;
    }
    armFrameCallback();
    setSource('camera');
    await startEngine();
  } catch (e) {
    if (tok !== app.camTok) return;
    stopCamera();
    resetInactiveShapes(['hand', 'camera']);
    app.statusError = e.name === 'NotAllowedError'
      ? 'Camera permission was refused. Allow it for this page, then press Use my hands. The mouse works meanwhile.'
      : e.name === 'NotFoundError'
        ? 'No camera found.'
        : `Camera failed: ${e.message || e.name}`;
    refreshStatus();
  } finally {
    if (tok === app.camTok) {
      btn.disabled = false;
      btn.textContent = 'Camera';
      app.camStarting = false;
    }
  }
}

function setShape(mode) {
  if (!SHAPES.includes(mode)) return app.shapeMode;
  if (mode === 'picture' && !STIP.pic) {
    $('draw-pic-file').click();
    return app.shapeMode;
  }
  if (mode === 'hand' && !simActive() && !mpCamera()) {
    if (!app.mpPossible) {
      say('Hand shape needs the MediaPipe camera engine over http(s).', 3500);
      return app.shapeMode;
    }
    if (app.engine !== 'mediapipe') setEngine('mediapipe');
    if (!app.stream) startCamera();
    if (!app.stream && !app.camStarting) return app.shapeMode;
  }
  if (mode === 'camera' && !app.stream) {
    startCamera();
    if (!app.stream && !app.camStarting) return app.shapeMode;
  }
  app.shapeMode = mode;
  syncShapeButtons();
  const labels = {
    off: 'The points are your data again.',
    hand: 'The points are your hand. Make a shape: a fist, a point, a peace sign. Press S to let them go.',
    camera: 'The points draw your camera: brighter spots get more points. Press S to let them go.',
    picture: 'The points draw your picture. Press S to let them go.',
  };
  say(labels[mode], 2500);
  return app.shapeMode;
}

function toggleShape() {
  setShape(app.shapeMode === 'off' ? 'hand' : 'off');
}

async function loadShapePicture(file) {
  if (!file) return;
  try {
    const bmp = await createImageBitmap(file);
    try {
      STIP.pic = stippleTable(bmp, bmp.width, bmp.height, false);
    } finally {
      bmp.close();
    }
    setShape('picture');
  } catch (e) {
    say(`Could not read that picture (${e && e.message ? e.message : e}).`, 4000);
  }
}

async function loadFile(file) {
  if (!file) return;
  try {
    const pts = file.type.startsWith('image/')
      ? await cloudFromImage(file, DIM.W, DIM.H, mk)
      : cloudFromCSV(await file.text());
    SOLAR.showPlanets = false;
    SOLAR.selectedId = null;
    SOLAR.quiz.active = false;
    setCloud(pts);
    resetView();
    refreshButtons();
    refreshSolarUI();
  } catch (err) {
    app.statusError = `Could not load ${file.name}: ${err.message}`;
    refreshStatus();
    setTimeout(() => {
      app.statusError = '';
      refreshStatus();
    }, 5000);
  }
}

async function selfTest() {
  if (app.busy) return null;
  app.busy = true;
  const saved = { w: V.w, h: V.h, hist: V.hist, bg: V.bg, track: V.track, fist: Calib.fist, open: Calib.open };
  try {
    visionResize(V, 192, 144, mk);
    Calib.fist = Calib.open = null;
    startBackgroundCapture(V);
    for (let f = 0; f < 8; f++) {
      drawSynthetic(null, f);
      feedBackground(V, grab(synth.canvas, SW, SH));
    }
    drawSynthetic({ x: 0.5, y: 0.5, g: 1 }, 8);
    if (!sampleColour(V, grab(synth.canvas, SW, SH))) throw new Error('colour sample failed');
    const rows = [];
    for (let f = 0; f < 300; f++) {
      const p = synthPose(f / 30);
      drawSynthetic(p, f);
      const res = analyzeClassic(V, grab(synth.canvas, SW, SH), S.skin, S.motion);
      if (res.found) V.track = { x: res.x, y: res.y };
      rows.push({
        g: p.g,
        found: res.found,
        o: res.found ? opennessClassic(Calib, res) : NaN,
        err: res.found ? Math.hypot(res.x - (1 - p.x) * V.w, res.y - p.y * V.h) / V.w : NaN,
      });
      if (f % 50 === 49) await new Promise((r) => setTimeout(r, 0));
    }
    const ok = rows.filter((r) => r.found);
    const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const mg = mean(ok.map((r) => r.g));
    const mo = mean(ok.map((r) => r.o));
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (const r of ok) {
      sxy += (r.g - mg) * (r.o - mo);
      sxx += (r.g - mg) ** 2;
      syy += (r.o - mo) ** 2;
    }
    const closed = ok.filter((r) => r.g < 0.15);
    const opened = ok.filter((r) => r.g > 0.85);
    const out = {
      found: ok.length / rows.length,
      correlation: sxy / Math.sqrt(sxx * syy),
      positionError: mean(ok.map((r) => r.err)),
      fistOpenness: mean(closed.map((r) => r.o)),
      openOpenness: mean(opened.map((r) => r.o)),
    };
    out.pass = out.found > 0.95 && out.correlation > 0.85 && out.positionError < 0.04 && out.fistOpenness < 0.3 && out.openOpenness > 0.7;
    return out;
  } finally {
    visionResize(V, saved.w, saved.h, mk);
    sizeCam(V.w, V.h);
    V.hist = saved.hist;
    V.bg = saved.bg;
    V.track = saved.track;
    Calib.fist = saved.fist;
    Calib.open = saved.open;
    synth.f = 0;
    app.busy = false;
  }
}

const camInfo = () => {
  const t = app.stream && app.stream.getVideoTracks()[0];
  const st = t ? t.getSettings() : {};
  return { width: st.width, height: st.height, frameRate: st.frameRate };
};

function visionTick(src, sw, sh, now) {
  const px = grab(src, sw, sh);
  visionFrames++;
  if (V.bgCapture) {
    feedBackground(V, px);
    drawCamView(null);
    return;
  }
  const res = analyzeClassic(V, px, S.skin, S.motion);
  adaptBackground(V, px, res, flow.phase);
  feedCalib(res.found ? classicFeaturesOf(res) : null);
  autoColour();
  controlFromVision(res, now / 1000);
  drawCamView(res);
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  voiceTick(now);
  if (!app.busy) {
    flowTick(now);
    const polling = !rv.ok || performance.now() - rv.last > 500;
    if (app.source === 'camera') {
      lat.clock = polling ? 'poll' : 'rvfc';
      if (polling && video.readyState >= 2 && video.currentTime !== app.lastVideoTime) {
        app.lastVideoTime = video.currentTime;
        cameraFrame(now, null);
      }
    } else if (app.source === 'synthetic' && now - synth.last >= 33) {
      synth.last = now;
      if (flow.phase !== 'tracking') drawSynthetic(flow.phase === 'colour' ? { x: 0.5, y: 0.5, g: 1 } : null, synth.f++);
      else {
        if (!synth.t0) synth.t0 = now;
        drawSynthetic(synthPose((now - synth.t0) / 1000), synth.f++);
      }
      if (flow.phase !== 'tracking') synth.t0 = 0;
      visionTick(synth.canvas, SW, SH, now);
    } else if (app.source === 'mouse' && !simActive()) {
      controlFromMouse(dt);
    }
  }
  if (now - fpsT >= 1000) {
    visionFps = visionFrames;
    visionFrames = 0;
    fpsT = now;
  }
  predictCtls();
  eyeTick(now, { eyeReset });
  if (SOLAR.showPlanets) stepSolar(dt);
  stepPhysics(dt, ctls, video);
  renderer.render();
  drawHud(hctx);
  refreshPanel(now, visionFps, camInfo);
  drawGlyphs(now);
}

wireUI({
  startCamera,
  setSource,
  setEngine,
  requestBackground,
  requestColour,
  requestPose,
  setShape,
  toggleShape,
  loadShapePicture,
  setEyes,
  startEyeCal,
  stopEyeCal,
  forgetGaze,
  dropGrab,
  setVoice,
  selfTest,
  loadFile,
  camInfo,
  zoomAt,
  toWorldX,
  toWorldY,
  clampView,
  setView,
  resize,
  selectPlanet,
  stepSelectedPlanet,
  resetSolarView,
  resetSolarCloud,
  toggleOrbitPlay,
  stepOrbitSpeed,
  toggleSolarScale,
  toggleOrbits,
  toggleAutoRead,
  startSolarQuiz,
  stopSolarQuiz,
  nextQuizClue,
  readSelectedFact,
});

window.gestureCloud = {
  selfTest,
  setSource,
  setEngine,
  mpImage,
  simHands: (spec, t) => {
    simHands(spec, t);
    syncActionButtons();
  },
  predictLead,
  eyes: {
    set: setEyes,
    gaze: (x, y, t) => { EYE.simUntil = performance.now() + 1500; gazeAt(x, y, t); },
    face: (f, t) => { EYE.simUntil = performance.now() + 1500; eyeFrame(f, f ? 1 : 0, t); },
    calibrate: startEyeCal,
    fit: ridgeFit,
    predict: gazePredict,
    image: faceImage,
    state: () => ({
      on: EYE.on,
      live: eyesLive(),
      loaded: !!EYE.face,
      delegate: EYE.delegate,
      calibrated: !!EYE.model,
      err: EYE.model && EYE.model.err,
      cal: EYE.cal && { i: EYE.cal.i, target: CAL_PTS[EYE.cal.i] },
      fix: EYE.fix && { x: EYE.fix.x, y: EYE.fix.y, id: EYE.fix.id },
      hover: EYE.hover ? EYE.hover.idx.length : 0,
      grab: EYE.grab ? { n: EYE.grab.idx.length, tx: EYE.grab.tx, ty: EYE.grab.ty } : null,
      held: EYE.grab ? centroidScreen(EYE.grab.idx) : null,
      stored: localStorage.getItem(EYE_KEY),
    }),
    centroidOf: (from, to) => centroidScreen(Int32Array.from({ length: to - from }, (_, k) => from + k)),
    selCentre: () => {
      const [x, y] = selCentroid();
      return [x * VIEW.z + VIEW.x, y * VIEW.z + VIEW.y];
    },
  },
  voice: {
    set: setVoice,
    say: (...args) => {
      simSpeech(...args);
      syncActionButtons();
    },
    fixationAt,
    state: () => ({
      on: VOICE.on,
      live: !!VOICE.rec,
      loaded: !!VOICE.model,
      partial: VOICE.partial,
      heard: VOICE.heard,
      acted: VOICE.acted,
      caption: VOICE.cap && performance.now() < VOICE.cap.until ? VOICE.cap.text : '',
      anim: !!VOICE.anim,
      back: VOICE.back.length,
      undo: VOICE.undo.length,
      hist: VOICE.hist.length,
    }),
  },
  shape: (on) => setShape(on === true ? 'hand' : on === false ? 'off' : on === undefined ? app.shapeMode : on),
  view: () => ({ ...VIEW }),
  selected: () => SEL.count,
  coach: () => coachLine(performance.now()),
  chips: () => [...$('chips').children].map((el) => ({ act: el.dataset.act, on: el.classList.contains('on') })),
  ui: () => ({ ...ui }),
  acts: () => ctls.map((c) => ({ pose: c.pose, act: c.act, active: c.active })),
  pointScreen: (i) => [P.pos[2 * i] * VIEW.z + VIEW.x, P.pos[2 * i + 1] * VIEW.z + VIEW.y],
  selectedIn: (x, y, r) => {
    let k = 0;
    for (let i = 0; i < P.n; i++) {
      if (SEL.m[i] && Math.hypot(P.pos[2 * i] * VIEW.z + VIEW.x - x, P.pos[2 * i + 1] * VIEW.z + VIEW.y - y) < r) k++;
    }
    return k;
  },
  recorder: {
    start: startRecording,
    clips: () => REC.clips,
    active: () => !!REC.active,
    state: () => REC.active && { frames: REC.active.frames.length, at: REC.active.at, until: REC.active.until, now: performance.now() },
    confusion: () => confusion(recSamples(), app.poseTh),
    fit: fitRecorded,
    export: () => exportRecording(camInfo),
    thresholds: () => ({ ...app.poseTh }),
    classify: classifyPose,
    fitThresholds,
    confusionOf: confusion,
  },
  debug: () => {
    const c = primary();
    return {
      source: app.source,
      engine: app.engine,
      phase: flow.phase,
      renderer: renderer.kind(),
      points: P.n,
      visionFps,
      active: c.active,
      mode: c.mode,
      openness: c.o,
      x: c.x,
      y: c.y,
      R: c.R,
      modes: ctls.map((k) => k.mode),
      hands: mp.hands.length,
      gesture: c.hand ? c.hand.gesture : null,
      mpLoaded: !!mp.rec,
      mpWorker: !!mp.worker,
      mpDelegate: mp.delegate,
      mpGpu: mp.gpu,
      mpRefused: mp.refused,
      pose: c.hand ? c.hand.poseName : null,
      handPoses: mp.hands.map((h) => h.poseName),
      latency: { clock: lat.clock, hasCapture: lat.hasCapture, median: pct(lat.ring, 0.5), p95: pct(lat.ring, 0.95), inference: pct(lat.inf, 0.5), n: lat.ring.length },
      camera: camInfo(),
      found: mpCamera() ? mp.hands.length > 0 : !!(ctl.res && ctl.res.found),
      fingers: ctl.res && ctl.res.fingers,
      calibrated: { bg: !!V.bg, colour: !!V.hist },
      poses: { fist: !!Calib.fist, open: !!Calib.open, pending: !!Calib.pending },
    };
  },
  near: (x, y, r) => {
    let c = 0;
    for (let i = 0; i < P.n; i++) {
      if (Math.hypot(P.pos[2 * i] * VIEW.z + VIEW.x - x, P.pos[2 * i + 1] * VIEW.z + VIEW.y - y) < r) c++;
    }
    return c;
  },
  solar: {
    select: (id, opts) => selectPlanet(id, opts),
    reset: (clearSel = true) => resetSolarView(clearSel),
    setPlaying: setOrbitPlaying,
    stepSpeed: stepOrbitSpeed,
    toggleScale: toggleSolarScale,
    startQuiz: startSolarQuiz,
    stopQuiz: stopSolarQuiz,
    planetAtScreen,
    state: () => ({
      showPlanets: SOLAR.showPlanets,
      playing: SOLAR.playing,
      speed: SOLAR.speed,
      trueScale: SOLAR.trueScale,
      showOrbits: SOLAR.showOrbits,
      autoRead: SOLAR.autoRead,
      selectedId: SOLAR.selectedId,
      hoveredId: SOLAR.hoveredId,
      t: SOLAR.t,
      quiz: {
        active: SOLAR.quiz.active,
        idx: SOLAR.quiz.idx,
        score: SOLAR.quiz.score,
        solved: [...SOLAR.quiz.solved],
        prompt: currentQuizPrompt(),
      },
      bodies: [...SOLAR.bodies.values()].map((b) => ({
        id: b.id,
        ang: b.ang,
        wx: b.wx,
        wy: b.wy,
        r: b.r,
        orbitR: b.orbitR,
        sx: b.wx * VIEW.z + VIEW.x,
        sy: b.wy * VIEW.z + VIEW.y,
        sr: b.r * VIEW.z,
      })),
    }),
  },
};

resize();
visionResize(V, 192, 144, mk);
sizeCam(V.w, V.h);
initSolarBodies();
setCloud(solarAsteroidCloud(20261218, DIM.W, DIM.H));
buildPlanetBar((id) => selectPlanet(id, { zoom: true }));
refreshEngineUI();
setSource('mouse');
applyUi();
syncCamOpen();
refreshEyesUI();
refreshVoiceUI();
refreshSolarUI();
requestAnimationFrame(loop);

if (app.mpPossible && new URLSearchParams(location.search).get('input') !== 'mouse') startCamera();
