import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLANETS, PLANET_MAP, SOLAR, answerQuiz, bodyScreenPos, closestPlanetTo,
  currentQuizPrompt, initSolarBodies, planetAtScreen, solarAsteroidCloud,
  startQuiz, stepSolar, stopQuiz,
} from '../../public/src/solar.js';
import { DIM, VIEW, VOICE, resetView, setView } from '../../public/src/state.js';

function resetSolarState() {
  resetView();
  SOLAR.showPlanets = true;
  SOLAR.playing = true;
  SOLAR.speed = 1;
  SOLAR.t = 0;
  SOLAR.trueScale = false;
  SOLAR.selectedId = null;
  SOLAR.followSelected = true;
  stopQuiz();
  initSolarBodies();
}

test('PLANETS catalog covers Sun through Pluto with kid-friendly facts and quiz clues', () => {
  assert.equal(PLANETS.length, 10);
  assert.equal(PLANETS[0].id, 'sun');
  assert.equal(PLANETS[3].id, 'earth');
  assert.equal(PLANETS[9].id, 'pluto');
  for (let i = 0; i < PLANETS.length; i++) {
    const p = PLANETS[i];
    assert.equal(PLANET_MAP[p.id], p);
    assert.equal(p.order, i);
    assert.ok(p.facts.length >= 3, `${p.id} needs >= 3 facts`);
    assert.ok(p.clues.length >= 2, `${p.id} needs >= 2 clues`);
    assert.ok(p.earthSize > 0);
  }
});

test('stepSolar advances orbits in Kepler order, obeys pause/speed, and follows selected planet', () => {
  resetSolarState();
  const a0Merc = SOLAR.bodies.get('mercury').ang;
  const a0Earth = SOLAR.bodies.get('earth').ang;
  const a0Jup = SOLAR.bodies.get('jupiter').ang;

  stepSolar(0.5);
  const dMerc = SOLAR.bodies.get('mercury').ang - a0Merc;
  const dEarth = SOLAR.bodies.get('earth').ang - a0Earth;
  const dJup = SOLAR.bodies.get('jupiter').ang - a0Jup;
  assert.ok(dMerc > dEarth && dEarth > dJup && dJup > 0, 'Kepler angular speed ordering failed');

  SOLAR.playing = false;
  const pausedAng = SOLAR.bodies.get('earth').ang;
  stepSolar(1.0);
  assert.equal(SOLAR.bodies.get('earth').ang, pausedAng);

  // Follow selected orbiting planet when !VOICE.anim
  SOLAR.playing = true;
  SOLAR.speed = 2;
  SOLAR.selectedId = 'earth';
  const beforeScreen = bodyScreenPos('earth');
  VOICE.anim = null;
  stepSolar(0.25);
  const afterScreen = bodyScreenPos('earth');
  assert.ok(Math.hypot(afterScreen.sx - beforeScreen.sx, afterScreen.sy - beforeScreen.sy) < 1e-6);

  // Skip delta-follow while VOICE.anim glides camera onto target
  VOICE.anim = { targetId: 'earth' };
  const vxBefore = VIEW.x;
  stepSolar(0.25);
  assert.equal(VIEW.x, vxBefore);
  VOICE.anim = null;
  resetSolarState();
});

test('planetAtScreen and closestPlanetTo locate planets accurately under zoom and pan', () => {
  resetSolarState();
  const saturn = SOLAR.bodies.get('saturn');
  setView(2.5, saturn.wx, saturn.wy, DIM.W * 0.45, DIM.H * 0.5, false);
  const hit = planetAtScreen(DIM.W * 0.45, DIM.H * 0.5, 16);
  assert.equal(hit?.id, 'saturn');

  const nearMars = SOLAR.bodies.get('mars');
  assert.equal(closestPlanetTo(nearMars.wx + 4, nearMars.wy - 3, 25)?.id, 'mars');
  assert.equal(closestPlanetTo(nearMars.wx + 500, nearMars.wy + 500, 25), null);
  resetSolarState();
});

test('solarAsteroidCloud produces deterministic normalized belt and corona points', () => {
  const a = solarAsteroidCloud(20261218, 1280, 800);
  const b = solarAsteroidCloud(20261218, 1280, 800);
  assert.equal(a.length, 2750);
  assert.deepEqual(a[0], b[0]);
  assert.deepEqual(a[2749], b[2749]);
  for (const pt of [a[0], a[1600], a[2300], a[2749]]) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
    assert.equal(pt.c.length, 3);
  }
});

test('Space Mission quiz scores correct picks, gives distance hints, and completes cleanly', () => {
  resetSolarState();
  startQuiz();
  assert.equal(SOLAR.quiz.active, true);
  assert.equal(SOLAR.quiz.order.length, PLANETS.length);

  const p1 = currentQuizPrompt();
  assert.equal(p1.num, 1);
  assert.equal(p1.total, 10);

  const wrongId = p1.target.id === 'sun' ? 'neptune' : 'sun';
  const wrongRes = answerQuiz(wrongId);
  assert.equal(wrongRes.correct, false);
  assert.equal(SOLAR.quiz.feedbackKind, 'hint');
  assert.equal(SOLAR.quiz.score, 0);

  for (let i = 0; i < PLANETS.length; i++) {
    const cur = currentQuizPrompt();
    const res = answerQuiz(cur.target.id);
    assert.equal(res.correct, true);
    assert.equal(res.finished, i === PLANETS.length - 1);
  }
  assert.equal(SOLAR.quiz.score, 10);
  assert.equal(currentQuizPrompt(), null);
  assert.equal(SOLAR.quiz.feedbackKind, 'pass');
  stopQuiz();
  assert.equal(SOLAR.quiz.active, false);
});
