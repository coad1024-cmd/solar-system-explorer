import { clusterAt } from './gaze.js';
import { PLANETS, SOLAR, planetAtScreen } from './solar.js';
import {
  DIM, EYE, P, SEL, VIEW, VOICE, clampView, eyesLive, mouse, pushUndo,
  say, selClear, selSet, setView, toWorldX, toWorldY, undoState, viewMoved,
} from './state.js';

export const VOSK_JS = './vendor/vosk-browser-0.0.8/vosk.js';
export const VOSK_MODEL = './models/vosk-model-small-en-us-0.15.tar.gz';
export const VOSK_WORKER = './vendor/vosk-browser-0.0.8/vosk-worker.js';

let hooks = {
  startEyeCal: () => {},
  selectPlanet: null,
  resetSolarView: null,
  setOrbitPlaying: null,
  stepOrbitSpeed: null,
  startQuiz: null,
  readFact: null,
};

export function setVoiceHooks(next) {
  hooks = { ...hooks, ...next };
}

export function centroidScreen(idx) {
  let x = 0;
  let y = 0;
  for (const i of idx) {
    x += P.pos[2 * i];
    y += P.pos[2 * i + 1];
  }
  return [(x / idx.length) * VIEW.z + VIEW.x, (y / idx.length) * VIEW.z + VIEW.y];
}

export function noteFixation(F, t, fresh) {
  const h = VOICE.hist;
  const wx = toWorldX(F.x);
  const wy = toWorldY(F.y);
  if (fresh || !h.length) h.push({ t0: t, t1: t, wx, wy });
  else {
    const e = h[h.length - 1];
    e.t1 = t;
    e.wx = wx;
    e.wy = wy;
  }
  while (h.length && t - h[0].t1 > 3) h.shift();
}

export function fixationAt(T) {
  const h = VOICE.hist;
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i];
    if (e.t0 - 0.05 <= T && T <= e.t1 + 0.05) return e;
    if (e.t1 < T) return T - e.t1 < 0.4 ? e : null;
  }
  return null;
}

export function referentAt(T) {
  let sx;
  let sy;
  let how;
  if (eyesLive()) {
    const e = fixationAt(T);
    if (!e) return { why: 'look at the points as you say it' };
    sx = e.wx * VIEW.z + VIEW.x;
    sy = e.wy * VIEW.z + VIEW.y;
    how = 'gaze';
  } else if (mouse.inside) {
    sx = mouse.x;
    sy = mouse.y;
    how = 'mouse';
  } else {
    sx = DIM.W / 2;
    sy = DIM.H / 2;
    how = 'centre';
  }

  const planet = planetAtScreen(sx, sy, 48);
  const r = 0.08 * Math.min(DIM.W, DIM.H);
  const r2 = r * r;
  const z = VIEW.z;
  let near = 0;
  for (let i = 0; i < P.n && near < 3; i++) {
    const dx = P.pos[2 * i] * z + VIEW.x - sx;
    const dy = P.pos[2 * i + 1] * z + VIEW.y - sy;
    if (dx * dx + dy * dy < r2) near++;
  }
  if (near < 3 && !planet) return { why: how === 'gaze' ? 'nothing where you looked' : 'nothing there' };
  const cl = near >= 3 ? clusterAt(EYE, P, VIEW, SEL, DIM.W, DIM.H, sx, sy) : null;
  return { sx, sy, how, cl, planet };
}

function settleVoiceAnimation() {
  const a = VOICE.anim;
  if (!a) return;
  VOICE.anim = null;
  if (a.set && (VIEW.z !== a.set.z || VIEW.x !== a.set.x || VIEW.y !== a.set.y)) return;
  if (a.targetId) {
    const b = SOLAR.bodies.get(a.targetId);
    if (b) {
      a.wx = b.wx;
      a.wy = b.wy;
    }
  }
  if (a.wx === null) {
    VIEW.z = a.z1;
    VIEW.x = 0;
    VIEW.y = 0;
  } else {
    setView(a.z1, a.wx, a.wy, a.tx, a.ty, true);
  }
}

export function animateView(z1, sx, sy, tx, ty, home = false, targetId = null) {
  const now = performance.now();
  const b = targetId ? SOLAR.bodies.get(targetId) : null;
  VOICE.anim = {
    t0: now,
    z0: VIEW.z,
    z1,
    wx: home ? null : b ? b.wx : toWorldX(sx),
    wy: home ? null : b ? b.wy : toWorldY(sy),
    sx,
    sy,
    tx,
    ty,
    targetId,
    from: { ...VIEW },
    set: { ...VIEW },
  };
  VOICE.freezeUntil = now + 550;
  EYE.win.length = 0;
  EYE.fix = null;
}

export function voiceTick(now) {
  const a = VOICE.anim;
  if (!a) return;
  if (a.set && (VIEW.z !== a.set.z || VIEW.x !== a.set.x || VIEW.y !== a.set.y)) {
    VOICE.anim = null;
    return;
  }
  if (a.targetId) {
    const b = SOLAR.bodies.get(a.targetId);
    if (b) {
      a.wx = b.wx;
      a.wy = b.wy;
    }
  }
  const k = Math.max(0, Math.min(1, (now - a.t0) / 400));
  const e = 1 - (1 - k) ** 3;
  const z = a.z0 * (a.z1 / a.z0) ** e;
  if (a.wx === null) {
    VIEW.z = z;
    VIEW.x = a.from.x * (1 - e);
    VIEW.y = a.from.y * (1 - e);
  } else {
    setView(z, a.wx, a.wy, a.sx + (a.tx - a.sx) * e, a.sy + (a.ty - a.sy) * e, false);
  }
  a.set = { ...VIEW };
  if (k >= 1) {
    clampView();
    VOICE.anim = null;
  }
}

function enhance(ref) {
  settleVoiceAnimation();
  if (ref.planet && hooks.selectPlanet && !ref.cl) {
    pushUndo(true);
    VOICE.back.push({ ...VIEW });
    hooks.selectPlanet(ref.planet.id, { zoom: true });
    return `flying to ${ref.planet.name}`;
  }
  let [sx, sy] = [ref.sx, ref.sy];
  if (ref.cl && !ref.cl.sel) {
    const [cx, cy] = centroidScreen(ref.cl.idx);
    if (Math.hypot(cx - sx, cy - sy) < 0.15 * Math.min(DIM.W, DIM.H)) {
      [sx, sy] = [cx, cy];
    }
  }
  if (VIEW.z >= 12) return 'as close as it goes';
  pushUndo(true);
  VOICE.back.push({ ...VIEW });
  const z1 = Math.min(12, VIEW.z * 2);
  animateView(z1, sx, sy, DIM.W / 2, DIM.H / 2);
  return `enhance → ${z1 % 1 ? z1.toFixed(1) : z1}×`;
}

function viewBack() {
  settleVoiceAnimation();
  const v = VOICE.back.pop();
  if (!v && !viewMoved()) return 'already at the start';
  pushUndo(true);
  if (!v) {
    animateView(1, DIM.W / 2, DIM.H / 2, DIM.W / 2, DIM.H / 2, true);
    return 'view reset';
  }
  const wx = toWorldX(DIM.W / 2);
  const wy = toWorldY(DIM.H / 2);
  animateView(v.z, DIM.W / 2, DIM.H / 2, wx * v.z + v.x, wy * v.z + v.y);
  return `back → ${v.z % 1 ? v.z.toFixed(1) : v.z}×`;
}

function voiceSelect(ref, add) {
  if (ref.planet && hooks.selectPlanet && !ref.cl) {
    hooks.selectPlanet(ref.planet.id, { zoom: true });
    return `${ref.planet.name}`;
  }
  if (!ref.cl) return 'no planet or cluster there';
  pushUndo();
  const m = add ? SEL.m.slice() : new Uint8Array(P.n);
  for (const i of ref.cl.idx) m[i] = 1;
  let n = 0;
  for (let i = 0; i < P.n; i++) n += m[i];
  selSet(m, n);
  return `${add ? 'added' : 'selected'} ${ref.cl.idx.length.toLocaleString()}`;
}

function goPlanet(id) {
  if (!hooks.selectPlanet) return id;
  settleVoiceAnimation();
  pushUndo(true);
  VOICE.back.push({ ...VIEW });
  hooks.selectPlanet(id, { zoom: true });
  const p = PLANETS.find((x) => x.id === id);
  return p ? p.name : id;
}

export const VOICE_CMDS = [
  [['enhance', 'zoom in'], true, (ref) => enhance(ref)],
  [['zoom out', 'back'], false, () => viewBack()],
  [['reset'], false, () => {
    settleVoiceAnimation();
    pushUndo(true);
    VOICE.back.length = 0;
    if (hooks.resetSolarView) hooks.resetSolarView(false);
    animateView(1, DIM.W / 2, DIM.H / 2, DIM.W / 2, DIM.H / 2, true);
    return 'view reset';
  }],
  [['select', 'select this'], true, (ref) => voiceSelect(ref, false)],
  [['also', 'add this'], true, (ref) => voiceSelect(ref, true)],
  [['clear'], false, () => {
    if (SOLAR.selectedId) SOLAR.selectedId = null;
    if (!SEL.count) return 'cleared';
    pushUndo();
    selClear();
    return 'selection cleared';
  }],
  [['undo'], false, () => (undoState() ? 'undone' : 'nothing to undo')],
  [['calibrate'], false, () => {
    if (!eyesLive()) return EYE.on ? 'loading the face model' : 'turn eye tracking on first (E)';
    hooks.startEyeCal();
    return 'calibrating';
  }],
  [['pause', 'stop'], false, () => {
    if (hooks.setOrbitPlaying) hooks.setOrbitPlaying(false);
    else SOLAR.playing = false;
    return 'orbits paused';
  }],
  [['play', 'go'], false, () => {
    if (hooks.setOrbitPlaying) hooks.setOrbitPlaying(true);
    else SOLAR.playing = true;
    return 'orbits playing';
  }],
  [['faster'], false, () => (hooks.stepOrbitSpeed ? hooks.stepOrbitSpeed(1) : 'faster')],
  [['slower'], false, () => (hooks.stepOrbitSpeed ? hooks.stepOrbitSpeed(-1) : 'slower')],
  [['quiz', 'mission'], false, () => {
    if (hooks.startQuiz) hooks.startQuiz();
    return 'space mission started';
  }],
  [['read'], false, () => {
    if (hooks.readFact) hooks.readFact();
    return 'reading fact';
  }],
  ...PLANETS.map((p) => [[p.id], false, () => goPlanet(p.id)]),
];

export const PHRASES = VOICE_CMDS.flatMap(([p]) => p);
const TWO_WORD_PREFIXES = new Set(PHRASES.filter((p) => p.includes(' ')).map((p) => p.split(' ')[0]));

export function caption(text, ref) {
  VOICE.cap = {
    text,
    until: performance.now() + 2200,
    wx: ref ? toWorldX(ref.sx) : null,
    wy: ref ? toWorldY(ref.sy) : null,
  };
  say(text[0].toUpperCase() + text.slice(1) + '.', 2200);
}

export function onWords(words) {
  VOICE.heard++;
  const startsWithUnk = words.length > 0 && words[0].word === '[unk]';
  const filtered = words.filter((x) => x.word !== '[unk]');
  const w = [];
  if (VOICE.pendingWord && !startsWithUnk && filtered.length && filtered[0].t - VOICE.pendingWord.t < 1.2) {
    w.push(VOICE.pendingWord);
  }
  VOICE.pendingWord = null;
  w.push(...filtered);

  for (let i = 0; i < w.length;) {
    const two = i + 1 < w.length ? `${w[i].word} ${w[i + 1].word}` : '';
    const len = PHRASES.includes(two) ? 2 : PHRASES.includes(w[i].word) ? 1 : 0;
    if (!len) {
      if (i === w.length - 1 && TWO_WORD_PREFIXES.has(w[i].word)) {
        VOICE.pendingWord = w[i];
      }
      i++;
      continue;
    }
    const phrase = len === 2 ? two : w[i].word;
    const conf = Math.min(w[i].conf, w[i + len - 1].conf);
    const T = w[i].t;
    i += len;
    if (conf < 0.6) {
      caption(`${phrase}?`, null);
      continue;
    }
    const [, place, run] = VOICE_CMDS.find(([p]) => p.includes(phrase));
    let ref = null;
    if (place) {
      ref = referentAt(T);
      if (ref.why) {
        caption(`${phrase}: ${ref.why}`, null);
        continue;
      }
    }
    const msg = run(ref);
    VOICE.acted++;
    caption(msg ? `${phrase} · ${msg}` : phrase, ref);
  }
}

export function simSpeech(text, at = performance.now(), conf = 1) {
  onWords(text.split(/\s+/).filter(Boolean).map((word, k) => ({ word, conf, t: (at + 350 * k) / 1000 })));
}

export function loadVosk() {
  if (!VOICE.promise) {
    VOICE.promise = (async () => {
      if (!window.Vosk) {
        await new Promise((ok, no) => {
          const s = document.createElement('script');
          s.src = VOSK_JS;
          s.onload = ok;
          s.onerror = () => no(new Error('speech library did not load'));
          document.head.appendChild(s);
        });
      }
      const Native = window.Worker;
      window.Worker = class extends Native {
        constructor(url, opts) {
          super(String(url).startsWith('blob:') ? VOSK_WORKER : url, opts);
        }
      };
      try {
        VOICE.model = await window.Vosk.createModel(new URL(VOSK_MODEL, location.href).href, -1);
      } finally {
        window.Worker = Native;
      }
      return VOICE.model;
    })();
    VOICE.promise.catch(() => { VOICE.promise = null; });
  }
  return VOICE.promise;
}

export function refreshVoiceUI() {
  if (typeof document === 'undefined') return;
  const $ = (id) => document.getElementById(id);
  const live = !!VOICE.rec;
  const micBtn = $('mic');
  if (!micBtn) return;
  micBtn.setAttribute('aria-pressed', String(VOICE.on));
  $('mic-pill').hidden = !VOICE.on;
  $('mic-pill-text').textContent = !live ? 'Voice: loading…' : VOICE.partial ? `Hearing: ${VOICE.partial}` : 'Voice on · listening';
  $('mic-note').textContent = !VOICE.on
    ? 'Off. When on, say a planet name (like “saturn” or “earth”), “enhance”, “zoom out”, “reset”, “pause”, “play”, “quiz”, or “read”. No audio leaves this tab.'
    : !live ? 'Loading the speech model from this site…'
    : 'Listening for: sun · mercury … pluto · enhance · zoom out · reset · pause · play · quiz · read.';
}

export function stopMic() {
  if (VOICE.node) {
    VOICE.node.onaudioprocess = null;
    VOICE.node.disconnect();
  }
  if (VOICE.src) VOICE.src.disconnect();
  if (VOICE.rec) {
    try { VOICE.rec.remove(); } catch {}
  }
  if (VOICE.stream) VOICE.stream.getTracks().forEach((t) => t.stop());
  if (VOICE.ctx) VOICE.ctx.close().catch(() => {});
  VOICE.node = null;
  VOICE.src = null;
  VOICE.rec = null;
  VOICE.stream = null;
  VOICE.ctx = null;
  VOICE.partial = '';
  VOICE.pendingWord = null;
  refreshVoiceUI();
}

export async function setVoice(on) {
  if (on === VOICE.on) return;
  VOICE.on = on;
  const gen = ++VOICE.gen;
  refreshVoiceUI();
  if (!on) {
    stopMic();
    return;
  }
  const stale = () => gen !== VOICE.gen;
  // Create and resume AudioContext synchronously inside user gesture activation before
  // awaiting 40 MB model fetch so Safari / strict Chrome autoplay never suspends it.
  let ctx = null;
  try {
    ctx = new AudioContext();
    ctx.resume().catch(() => {});
    VOICE.ctx = ctx;
  } catch (e) {
    VOICE.on = false;
    say(`Audio could not start (${e && e.message ? e.message : e}).`, 5000);
    refreshVoiceUI();
    return;
  }

  try {
    say('Loading speech recognition (about 40 MB the first time, then kept in this browser)…', 4000);
    const model = loadVosk();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      video: false,
    });
    if (stale()) {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
      return;
    }
    VOICE.stream = stream;
    await model;
    if (stale()) return;
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 250))]);
    if (stale()) return;
    const rec = (VOICE.rec = new VOICE.model.KaldiRecognizer(ctx.sampleRate, JSON.stringify([...PHRASES, '[unk]'])));
    rec.setWords(true);
    rec.on('result', (m) => {
      if (VOICE.rec !== rec) return;
      const r = m.result;
      VOICE.partial = '';
      refreshVoiceUI();
      if (!r || !r.result || !r.result.length) return;
      onWords(r.result.map((x) => ({ word: x.word, conf: x.conf, t: (VOICE.anchor + x.start * 1000) / 1000 })));
    });
    rec.on('partialresult', (m) => {
      if (VOICE.rec !== rec) return;
      const p = (m.result && m.result.partial) || '';
      if (p !== VOICE.partial) {
        VOICE.partial = p;
        refreshVoiceUI();
      }
    });
    rec.on('error', (m) => console.warn('speech:', m.error));
    VOICE.src = ctx.createMediaStreamSource(stream);
    const node = (VOICE.node = ctx.createScriptProcessor(4096, 1, 1));
    VOICE.sent = 0;
    VOICE.anchor = Infinity;
    node.onaudioprocess = (e) => {
      const b = e.inputBuffer;
      VOICE.sent += b.length;
      VOICE.anchor = Math.min(VOICE.anchor, performance.now() - (VOICE.sent / b.sampleRate) * 1000 - (ctx.baseLatency || 0) * 1000);
      try {
        rec.acceptWaveform(b);
      } catch (err) {
        console.warn('speech:', err);
      }
    };
    VOICE.src.connect(node);
    node.connect(ctx.destination);
    say(
      eyesLive()
        ? 'Voice on. Look at a cluster and say “enhance”, “select”, “back” or “undo”.'
        : 'Voice on. Say “enhance”, “back”, “reset” or “undo”. With eye tracking (E), “enhance” zooms where you look.',
      4500
    );
  } catch (e) {
    if (stale()) return;
    if (VOICE.on) {
      VOICE.on = false;
      say(`Voice could not start (${e && e.message ? e.message : e}).`, 5000);
    }
    stopMic();
  }
  refreshVoiceUI();
}
