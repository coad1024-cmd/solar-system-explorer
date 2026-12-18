import test from 'node:test';
import assert from 'node:assert/strict';
import { onWords, setVoiceHooks, simSpeech, voiceTick } from '../../public/src/voice.js';
import { setCloud } from '../../public/src/cloud.js';
import { SOLAR, initSolarBodies } from '../../public/src/solar.js';
import { DIM, EYE, SEL, VIEW, VOICE, mouse, resetView, undoState, zoomAt } from '../../public/src/state.js';

function setupVoiceCloud() {
  const pts = [];
  for (let i = 0; i < 60; i++) {
    pts.push({ x: 0.5 + (i % 6) * 0.004, y: 0.5 + Math.floor(i / 6) * 0.004, c: [1, 1, 1] });
  }
  setCloud(pts);
  mouse.inside = true;
  mouse.x = 0.51 * DIM.W;
  mouse.y = 0.51 * DIM.H;
}

test('onWords buffers split two-word commands across result chunks and blocks merge across [unk]', () => {
  setupVoiceCloud();
  VOICE.acted = 0;
  VOICE.pendingWord = null;

  // Split "zoom in" across two result chunks
  onWords([{ word: 'zoom', conf: 0.9, t: 10.0 }]);
  assert.equal(VOICE.acted, 0);
  assert.equal(VOICE.pendingWord?.word, 'zoom');

  onWords([{ word: 'in', conf: 0.9, t: 10.4 }]);
  assert.equal(VOICE.acted, 1);
  assert.equal(VOICE.pendingWord, null);

  // Split "zoom" ... "[unk]" ... "out" must NOT merge across [unk]
  onWords([{ word: 'zoom', conf: 0.9, t: 12.0 }]);
  onWords([{ word: '[unk]', conf: 0.9, t: 12.2 }, { word: 'out', conf: 0.9, t: 12.3 }]);
  assert.equal(VOICE.acted, 1);

  mouse.inside = false;
});

test('voice undo restores view for enhance while selection undo preserves zoomed view', () => {
  setupVoiceCloud();
  VOICE.anim = null;
  VOICE.undo.length = 0;

  simSpeech('enhance', performance.now(), 0.95);
  assert.ok(VOICE.anim !== null);

  // Complete animation to z = 2 centered on cluster
  VIEW.z = 2;
  VIEW.x = -0.5 * DIM.W;
  VIEW.y = -0.5 * DIM.H;
  VOICE.anim = null;
  simSpeech('select', performance.now(), 0.95);
  assert.ok(SEL.count > 0);

  // Zoom manually to 3x, then undo selection: view stays 3x!
  VIEW.z = 3;
  assert.equal(undoState(), true);
  assert.equal(SEL.count, 0);
  assert.equal(VIEW.z, 3);

  // Undo enhance: view returns to 1x!
  assert.equal(undoState(), true);
  assert.equal(VIEW.z, 1);

  mouse.inside = false;
});

test('resetView and manual view changes before first voiceTick cancel VOICE.anim cleanly', () => {
  setupVoiceCloud();
  VOICE.anim = null;
  VOICE.undo.length = 0;

  // 1. resetView() immediately after enhance from 1x must clear VOICE.anim so voiceTick never overwrites
  simSpeech('enhance', performance.now(), 0.95);
  assert.ok(VOICE.anim !== null);
  assert.deepEqual(VOICE.anim.set, { z: 1, x: 0, y: 0 });
  resetView();
  assert.equal(VOICE.anim, null);
  voiceTick(performance.now() + 200);
  voiceTick(performance.now() + 500);
  assert.deepEqual({ ...VIEW }, { z: 1, x: 0, y: 0 });

  // 2. resetView() immediately after back/reset from zoomed state must not get overwritten
  VIEW.z = 2;
  VIEW.x = -120;
  VIEW.y = -80;
  VOICE.back = [{ z: 1, x: 0, y: 0 }];
  simSpeech('back', performance.now(), 0.95);
  assert.ok(VOICE.anim !== null);
  resetView();
  assert.equal(VOICE.anim, null);
  voiceTick(performance.now() + 250);
  assert.deepEqual({ ...VIEW }, { z: 1, x: 0, y: 0 });

  simSpeech('enhance', performance.now(), 0.95);
  voiceTick(performance.now() + 450);
  assert.ok(VIEW.z > 1.5);
  simSpeech('reset', performance.now(), 0.95);
  assert.ok(VOICE.anim !== null);
  resetView();
  assert.equal(VOICE.anim, null);
  voiceTick(performance.now() + 200);
  assert.deepEqual({ ...VIEW }, { z: 1, x: 0, y: 0 });

  // 3. Manual zoomAt before first voiceTick must cancel VOICE.anim instead of overwriting
  simSpeech('enhance', performance.now(), 0.95);
  zoomAt(1.5, DIM.W / 2, DIM.H / 2);
  const manualView = { ...VIEW };
  voiceTick(performance.now() + 200);
  assert.equal(VOICE.anim, null);
  assert.deepEqual({ ...VIEW }, manualView);

  // 4. Negative (now - t0) in voiceTick must clamp k >= 0 and not zoom backwards
  resetView();
  simSpeech('enhance', performance.now(), 0.95);
  const t0 = VOICE.anim.t0;
  voiceTick(t0 - 5);
  assert.ok(VIEW.z >= 1);
  resetView();

  mouse.inside = false;
});

test('voice calibrate distinguishes loading face model from eye tracking off', () => {
  setupVoiceCloud();
  const prevOn = EYE.on;
  const prevFace = EYE.face;
  const prevSim = EYE.simUntil;
  try {
    EYE.on = false;
    EYE.face = null;
    EYE.simUntil = 0;
    simSpeech('calibrate', performance.now(), 0.95);
    assert.ok(VOICE.cap?.text.includes('turn eye tracking on first'));

    EYE.on = true;
    EYE.face = null;
    simSpeech('calibrate', performance.now(), 0.95);
    assert.ok(VOICE.cap?.text.includes('loading the face model'));
  } finally {
    EYE.on = prevOn;
    EYE.face = prevFace;
    EYE.simUntil = prevSim;
    mouse.inside = false;
  }
});

test('voice commands dispatch planet navigation and orbit playback controls', () => {
  initSolarBodies();
  const calls = [];
  setVoiceHooks({
    selectPlanet: (id, opts) => calls.push(['select', id, opts]),
    setOrbitPlaying: (on) => calls.push(['play', on]),
    stepOrbitSpeed: (dir) => calls.push(['speed', dir]),
    startQuiz: () => calls.push(['quiz']),
    readFact: () => calls.push(['read']),
  });
  try {
    SOLAR.showPlanets = true;
    const t0 = performance.now();
    simSpeech('saturn', t0, 0.95);
    simSpeech('pause', t0 + 100, 0.95);
    simSpeech('faster', t0 + 200, 0.95);
    simSpeech('quiz', t0 + 300, 0.95);
    simSpeech('read', t0 + 400, 0.95);
    assert.deepEqual(calls, [
      ['select', 'saturn', { zoom: true }],
      ['play', false],
      ['speed', 1],
      ['quiz'],
      ['read'],
    ]);
  } finally {
    setVoiceHooks({});
    resetView();
  }
});
