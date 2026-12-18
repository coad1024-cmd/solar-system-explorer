import { clamp, mix, mulberry32 } from './math.js';
import { DIM, EYE, VIEW, VOICE, app, resetView, say } from './state.js';

export const PLANETS = [
  {
    id: 'sun',
    name: 'The Sun',
    kind: 'Yellow Dwarf Star',
    order: 0,
    orbitNorm: 0,
    periodDays: 0,
    startAngle: 0,
    kidR: 32,
    earthSize: 109,
    moonsCount: '0 (8 planets orbit it!)',
    dayLen: '25 Earth days',
    yearLen: '230M years around galaxy',
    temp: '5,500 °C surface',
    distLabel: 'Center of Solar System',
    color: '#ffb833',
    accent: '#ff5e1a',
    moons: [],
    facts: [
      'The Sun holds 99.86% of all the mass in our entire Solar System!',
      'About 1.3 million Earths could fit inside the Sun.',
      'Sunlight takes about 8 minutes and 20 seconds to travel to Earth.',
    ],
    clues: [
      'I am a glowing star at the very center of the Solar System!',
      'Over 1 million Earths could fit inside me, and my light warms every planet.',
    ],
  },
  {
    id: 'mercury',
    name: 'Mercury',
    kind: 'Rocky Planet',
    order: 1,
    orbitNorm: 0.16,
    periodDays: 88,
    startAngle: 0.6,
    kidR: 7.5,
    earthSize: 0.38,
    moonsCount: '0',
    dayLen: '59 Earth days',
    yearLen: '88 Earth days',
    temp: '-180 °C to 430 °C',
    distLabel: '0.39 AU (Closest)',
    color: '#b4aca3',
    accent: '#787169',
    moons: [],
    facts: [
      'Mercury is the smallest planet and the closest one to the Sun.',
      'A year on Mercury is just 88 Earth days because it races around the Sun!',
      'With almost no air to trap heat, nights freeze to -180 °C even though days reach 430 °C.',
    ],
    clues: [
      'I am the smallest planet and the closest neighbor to the Sun!',
      'My year is only 88 Earth days long, and I have zero moons.',
    ],
  },
  {
    id: 'venus',
    name: 'Venus',
    kind: 'Rocky Planet',
    order: 2,
    orbitNorm: 0.23,
    periodDays: 225,
    startAngle: 2.3,
    kidR: 11.5,
    earthSize: 0.95,
    moonsCount: '0',
    dayLen: '243 Earth days (backwards!)',
    yearLen: '225 Earth days',
    temp: '465 °C (Hottest!)',
    distLabel: '0.72 AU',
    color: '#ecc278',
    accent: '#c98e46',
    moons: [],
    facts: [
      'Venus is the hottest planet in the Solar System because thick clouds trap heat like a blanket.',
      'Venus spins backwards compared to almost every other planet—the Sun rises in the west!',
      'One day (spin) on Venus lasts longer than its entire year around the Sun.',
    ],
    clues: [
      'I am the hottest planet (465 °C!) wrapped in thick golden clouds.',
      'I spin backwards so the Sun rises in my west, and my day is longer than my year!',
    ],
  },
  {
    id: 'earth',
    name: 'Earth',
    kind: 'Rocky Planet',
    order: 3,
    orbitNorm: 0.31,
    periodDays: 365.25,
    startAngle: 4.1,
    kidR: 12.5,
    earthSize: 1.0,
    moonsCount: '1 (The Moon)',
    dayLen: '24 hours',
    yearLen: '365 days',
    temp: '15 °C average',
    distLabel: '1.00 AU (Our Home)',
    color: '#4f9be8',
    accent: '#6dc466',
    moons: [{ name: 'Moon', r: 3.4, orbit: 21, speed: 3.5, color: '#dfe4ed' }],
    facts: [
      'Earth is the only known world with liquid oceans on its surface and living creatures!',
      'Over 70% of Earth is covered in water, giving it a bright blue marble glow from space.',
      'Our Moon pulls on Earth’s oceans every day to create high and low tides.',
    ],
    clues: [
      'I am the blue-and-green home planet with liquid oceans and life!',
      'I am the 3rd planet from the Sun and have one bright Moon that makes ocean tides.',
    ],
  },
  {
    id: 'mars',
    name: 'Mars',
    kind: 'Rocky Planet',
    order: 4,
    orbitNorm: 0.40,
    periodDays: 687,
    startAngle: 5.4,
    kidR: 9.5,
    earthSize: 0.53,
    moonsCount: '2 (Phobos & Deimos)',
    dayLen: '24.6 hours',
    yearLen: '687 Earth days',
    temp: '-65 °C average',
    distLabel: '1.52 AU',
    color: '#e26a4a',
    accent: '#9c3a25',
    moons: [
      { name: 'Phobos', r: 2.0, orbit: 15, speed: 5.2, color: '#bfa595' },
      { name: 'Deimos', r: 1.6, orbit: 21, speed: 3.1, color: '#9e8b7e' },
    ],
    facts: [
      'Mars looks rusty red because its soil is full of iron oxide—the same stuff as rust!',
      'Olympus Mons on Mars is the tallest volcano in the Solar System—nearly 3× taller than Mount Everest.',
      'NASA rovers like Perseverance and Curiosity drive across Mars taking photos right now.',
    ],
    clues: [
      'I am called the Red Planet because rusty iron dust covers my ground!',
      'I am home to Olympus Mons, the tallest volcano in the Solar System.',
    ],
  },
  {
    id: 'jupiter',
    name: 'Jupiter',
    kind: 'Gas Giant',
    order: 5,
    orbitNorm: 0.59,
    periodDays: 4333,
    startAngle: 1.15,
    kidR: 25,
    earthSize: 11.2,
    moonsCount: '95+',
    dayLen: '9.9 hours (Fastest!)',
    yearLen: '11.9 Earth years',
    temp: '-110 °C cloud tops',
    distLabel: '5.20 AU',
    color: '#dfa972',
    accent: '#c76443',
    moons: [
      { name: 'Io', r: 2.6, orbit: 33, speed: 5.0, color: '#f2d06b' },
      { name: 'Europa', r: 2.4, orbit: 39, speed: 3.6, color: '#e4dac9' },
      { name: 'Ganymede', r: 3.2, orbit: 46, speed: 2.5, color: '#b5aca0' },
      { name: 'Callisto', r: 2.9, orbit: 53, speed: 1.7, color: '#8e867d' },
    ],
    facts: [
      'Jupiter is the biggest planet—11 Earths lined up side-by-side could fit across its middle!',
      'Its Great Red Spot is a giant hurricane bigger than Earth that has raged for over 300 years.',
      'Jupiter spins faster than any other planet, completing a whole day in under 10 hours.',
    ],
    clues: [
      'I am the giant striped planet with a storm called the Great Red Spot!',
      'I am the largest planet of all, and I spin faster than any other—a day is under 10 hours!',
    ],
  },
  {
    id: 'saturn',
    name: 'Saturn',
    kind: 'Gas Giant',
    order: 6,
    orbitNorm: 0.74,
    periodDays: 10759,
    startAngle: 3.45,
    kidR: 21,
    earthSize: 9.45,
    moonsCount: '146+ (Most!)',
    dayLen: '10.7 hours',
    yearLen: '29.5 Earth years',
    temp: '-140 °C cloud tops',
    distLabel: '9.58 AU',
    color: '#e8cd8b',
    accent: '#b99b5d',
    hasRing: true,
    ringTilt: 0.34,
    ringColor: '#ead8ad',
    moons: [
      { name: 'Enceladus', r: 2.2, orbit: 45, speed: 3.8, color: '#eef7ff' },
      { name: 'Titan', r: 3.5, orbit: 53, speed: 2.1, color: '#e0a958' },
    ],
    facts: [
      'Saturn’s dazzling rings are made of billions of chunks of ice and rock—some as tiny as dust and some as big as houses!',
      'Saturn is so light and fluffy for its size that it is less dense than water.',
      'Its giant moon Titan has thick orange skies and lakes of liquid methane.',
    ],
    clues: [
      'I am famous for my wide, shimmering rings made of ice and rock!',
      'I have over 146 moons—more than any other planet—and I am less dense than water.',
    ],
  },
  {
    id: 'uranus',
    name: 'Uranus',
    kind: 'Ice Giant',
    order: 7,
    orbitNorm: 0.86,
    periodDays: 30687,
    startAngle: 5.8,
    kidR: 15,
    earthSize: 4.0,
    moonsCount: '28',
    dayLen: '17.2 hours (Tilted 98°!)',
    yearLen: '84 Earth years',
    temp: '-195 °C cloud tops',
    distLabel: '19.2 AU',
    color: '#8ce2eb',
    accent: '#59b5c4',
    hasRing: true,
    ringTilt: 1.18,
    ringColor: '#a3ebf2',
    moons: [{ name: 'Titania', r: 2.3, orbit: 25, speed: 2.8, color: '#cde0e8' }],
    facts: [
      'Uranus is knocked completely on its side (98° tilt!), so it rolls around the Sun like a bowling ball.',
      'Methane gas in its atmosphere absorbs red light, giving Uranus its cool icy-cyan color.',
      'Uranus has 13 faint rings and spins on its side with 42-year-long summers and winters.',
    ],
    clues: [
      'I am the pale cyan ice giant that rolls on my side like a ball (98° tilt)!',
      'I am the 7th planet from the Sun with faint vertical-looking rings.',
    ],
  },
  {
    id: 'neptune',
    name: 'Neptune',
    kind: 'Ice Giant',
    order: 8,
    orbitNorm: 0.96,
    periodDays: 60190,
    startAngle: 2.0,
    kidR: 14.5,
    earthSize: 3.88,
    moonsCount: '16',
    dayLen: '16.1 hours',
    yearLen: '165 Earth years',
    temp: '-200 °C (Windiest!)',
    distLabel: '30.1 AU',
    color: '#4c7be8',
    accent: '#284aa6',
    moons: [{ name: 'Triton', r: 2.6, orbit: 25, speed: -2.7, color: '#d7e0eb' }],
    facts: [
      'Neptune has the fastest winds in the Solar System—supersonic gusts reaching over 2,000 km/h!',
      'It is so far from the Sun that one Neptunian year takes 165 Earth years.',
      'Neptune was the first planet discovered using math predictions before anyone saw it in a telescope.',
    ],
    clues: [
      'I am the deep-blue 8th planet with the fastest supersonic winds in the Solar System!',
      'Astronomers found me using math first, and my year lasts 165 Earth years.',
    ],
  },
  {
    id: 'pluto',
    name: 'Pluto',
    kind: 'Dwarf Planet',
    order: 9,
    orbitNorm: 1.07,
    periodDays: 90560,
    startAngle: 4.9,
    kidR: 6.5,
    earthSize: 0.19,
    moonsCount: '5 (Charon)',
    dayLen: '6.4 Earth days',
    yearLen: '248 Earth years',
    temp: '-229 °C',
    distLabel: '39.5 AU (Kuiper Belt)',
    color: '#d8c5b2',
    accent: '#917865',
    moons: [{ name: 'Charon', r: 2.5, orbit: 13, speed: 2.3, color: '#b8aea6' }],
    facts: [
      'Pluto is a dwarf planet in the icy Kuiper Belt—smaller than Earth’s Moon!',
      'NASA’s New Horizons spacecraft revealed a giant bright heart-shaped nitrogen glacier on Pluto.',
      'Its largest moon Charon is half as wide as Pluto, so they dance around each other like twins.',
    ],
    clues: [
      'I am an icy dwarf planet in the Kuiper Belt with a giant heart-shaped glacier!',
      'I am smaller than Earth’s Moon and orbit farthest out with my big moon Charon.',
    ],
  },
];

export const PLANET_MAP = Object.fromEntries(PLANETS.map((p) => [p.id, p]));

export const SOLAR = {
  showPlanets: true,
  playing: true,
  speed: 1,
  t: 0,
  trueScale: false,
  showOrbits: true,
  showLabels: true,
  autoRead: false,
  selectedId: null,
  hoveredId: null,
  followSelected: true,
  bodies: new Map(),
  stars: null,
  quiz: {
    active: false,
    order: [],
    idx: 0,
    score: 0,
    streak: 0,
    solved: new Set(),
    feedback: '',
    feedbackKind: '',
    celebrateUntil: 0,
  },
};

const STARS = (() => {
  const rng = mulberry32(90210);
  const out = [];
  for (let i = 0; i < 240; i++) {
    out.push({
      x: rng(),
      y: rng(),
      r: 0.6 + rng() * 1.5,
      a: 0.25 + rng() * 0.65,
      phase: rng() * Math.PI * 2,
      tint: i % 9 === 0 ? '#ffd7a8' : i % 7 === 0 ? '#b7d4ff' : '#eef2f7',
    });
  }
  return out;
})();

export function solarBaseScale(W = DIM.W, H = DIM.H) {
  return Math.min(W, H) * 0.42;
}

export function planetRadius(p) {
  if (!SOLAR.trueScale) return p.kidR;
  if (p.id === 'sun') return 68;
  return clamp(p.earthSize * 3.1, 2.2, 36);
}

export function bodyOrbitRadius(p, W = DIM.W, H = DIM.H) {
  if (p.orbitNorm <= 0) return 0;
  const s = solarBaseScale(W, H);
  if (SOLAR.trueScale) {
    // Expand inner orbits slightly when Sun is large so Mercury never overlaps the Sun
    return Math.max(82, p.orbitNorm * s);
  }
  return p.orbitNorm * s;
}

export function initSolarBodies() {
  const cx = DIM.W / 2;
  const cy = DIM.H / 2;
  for (const p of PLANETS) {
    const r = bodyOrbitRadius(p);
    const ang = p.startAngle;
    SOLAR.bodies.set(p.id, {
      id: p.id,
      ang,
      wx: cx + Math.cos(ang) * r,
      wy: cy + Math.sin(ang) * r,
      r: planetRadius(p),
      orbitR: r,
      moons: p.moons.map((m, k) => ({ ...m, ang: k * 1.9 })),
    });
  }
}

initSolarBodies();

export function stepSolar(dt) {
  if (!SOLAR.bodies.size) initSolarBodies();
  const cx = DIM.W / 2;
  const cy = DIM.H / 2;
  const prev = SOLAR.selectedId ? SOLAR.bodies.get(SOLAR.selectedId) : null;
  const prevX = prev ? prev.wx : cx;
  const prevY = prev ? prev.wy : cy;

  const advance = SOLAR.playing ? dt * SOLAR.speed : 0;
  SOLAR.t += advance;

  for (const p of PLANETS) {
    const b = SOLAR.bodies.get(p.id);
    b.orbitR = bodyOrbitRadius(p);
    b.r = planetRadius(p);
    if (p.periodDays > 0 && advance > 0) {
      // Scale angular velocity via sublinear power so Kepler order holds while outer planets remain visibly alive
      const omega = (Math.PI * 2) / (26 * Math.pow(p.periodDays / 365.25, 0.62));
      b.ang = (b.ang + omega * advance) % (Math.PI * 2);
    }
    b.wx = cx + Math.cos(b.ang) * b.orbitR;
    b.wy = cy + Math.sin(b.ang) * b.orbitR;
    for (const m of b.moons) {
      m.ang = (m.ang + m.speed * advance * 0.45) % (Math.PI * 2);
    }
  }

  // Keep the inspected planet anchored while it orbits (except during an active camera glide)
  if (!VOICE.anim && SOLAR.followSelected && SOLAR.selectedId && prev) {
    const cur = SOLAR.bodies.get(SOLAR.selectedId);
    if (cur) {
      VIEW.x -= (cur.wx - prevX) * VIEW.z;
      VIEW.y -= (cur.wy - prevY) * VIEW.z;
    }
  }
}

export function bodyScreenPos(id) {
  const b = SOLAR.bodies.get(id);
  if (!b) return null;
  return {
    sx: b.wx * VIEW.z + VIEW.x,
    sy: b.wy * VIEW.z + VIEW.y,
    sr: b.r * VIEW.z,
    wx: b.wx,
    wy: b.wy,
    r: b.r,
  };
}

export function planetAtScreen(sx, sy, hitPad = 18) {
  let best = null;
  let bestDist = Infinity;
  for (const p of PLANETS) {
    const sp = bodyScreenPos(p.id);
    if (!sp) continue;
    const hitR = Math.max(sp.sr + hitPad, 22);
    const d = Math.hypot(sx - sp.sx, sy - sp.sy);
    if (d <= hitR && d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

export function closestPlanetTo(wx, wy, maxWorldDist = Infinity) {
  let best = null;
  let bestDist = Infinity;
  for (const p of PLANETS) {
    const b = SOLAR.bodies.get(p.id);
    if (!b) continue;
    const d = Math.max(0, Math.hypot(wx - b.wx, wy - b.wy) - b.r);
    if (d <= maxWorldDist && d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

export function solarAsteroidCloud(seed = 20261218, W = DIM.W, H = DIM.H) {
  const rng = mulberry32(seed);
  const pts = [];
  // Compensate for toScreenX/Y's 1.3x normalization spread so belts align between Mars and Jupiter
  const s = solarBaseScale(W, H) / 1.3;

  // Main asteroid belt between Mars (0.40) and Jupiter (0.59)
  for (let i = 0; i < 1600; i++) {
    const a = rng() * Math.PI * 2;
    const rad = (0.46 + 0.065 * rng() + (rng() - 0.5) * 0.025) * s;
    const tone = 0.48 + 0.32 * rng();
    pts.push({
      x: 0.5 + (Math.cos(a) * rad) / W,
      y: 0.5 + (Math.sin(a) * rad) / H,
      c: [tone, tone * 0.9, tone * 0.8],
    });
  }

  // Outer Kuiper belt dust shimmer
  for (let i = 0; i < 700; i++) {
    const a = rng() * Math.PI * 2;
    const rad = (1.02 + 0.14 * rng()) * s;
    const b = 0.55 + 0.35 * rng();
    pts.push({
      x: 0.5 + (Math.cos(a) * rad) / W,
      y: 0.5 + (Math.sin(a) * rad) / H,
      c: [0.42 * b, 0.65 * b, 0.95 * b],
    });
  }

  // Warm solar corona sparkle near the Sun
  for (let i = 0; i < 450; i++) {
    const a = rng() * Math.PI * 2;
    const rad = (0.04 + 0.075 * Math.sqrt(rng())) * s;
    pts.push({
      x: 0.5 + (Math.cos(a) * rad) / W,
      y: 0.5 + (Math.sin(a) * rad) / H,
      c: [1.0, 0.68 + 0.25 * rng(), 0.2 + 0.3 * rng()],
    });
  }

  return pts;
}

/* ---- Space Mission Quiz ---- */
export function startQuiz() {
  const rng = mulberry32((Date.now() ^ 0x5f3759df) >>> 0);
  const order = PLANETS.map((p) => p.id);
  for (let i = order.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    [order[i], order[j]] = [order[j], order[i]];
  }
  SOLAR.quiz = {
    active: true,
    order,
    idx: 0,
    score: 0,
    streak: 0,
    solved: new Set(),
    feedback: 'Pinch, click, look, or say the planet name that matches the clue!',
    feedbackKind: '',
    celebrateUntil: 0,
  };
  SOLAR.selectedId = null;
  resetView();
  say('Space Mission started! Find the matching planet.', 2500);
}

export function stopQuiz() {
  SOLAR.quiz.active = false;
  SOLAR.quiz.feedback = '';
  SOLAR.quiz.feedbackKind = '';
}

export function currentQuizPrompt() {
  const Q = SOLAR.quiz;
  if (!Q.active || Q.idx >= Q.order.length) return null;
  const target = PLANET_MAP[Q.order[Q.idx]];
  const clue = target.clues[Q.idx % target.clues.length];
  return { target, clue, num: Q.idx + 1, total: Q.order.length };
}

export function answerQuiz(planetId) {
  const Q = SOLAR.quiz;
  if (!Q.active || Q.idx >= Q.order.length) return null;
  const targetId = Q.order[Q.idx];
  const guessed = PLANET_MAP[planetId];
  const target = PLANET_MAP[targetId];
  if (!guessed || !target) return null;

  if (planetId === targetId) {
    Q.score++;
    Q.streak++;
    Q.solved.add(targetId);
    Q.celebrateUntil = performance.now() + 1800;
    Q.idx++;
    if (Q.idx >= Q.order.length) {
      Q.feedback = `Mission complete! You discovered all ${Q.order.length} worlds!`;
      Q.feedbackKind = 'pass';
      say(`Mission complete! ${Q.score} out of ${Q.order.length}!`, 4000);
      return { correct: true, finished: true, target };
    }
    Q.feedback = `Awesome! That’s ${target.name}! Next clue ready.`;
    Q.feedbackKind = 'pass';
    say(`Correct! That is ${target.name}!`, 2500);
    return { correct: true, finished: false, target };
  }

  Q.streak = 0;
  const hint = guessed.order < target.order ? 'Try looking farther out from the Sun!' : 'Try looking closer to the Sun!';
  Q.feedback = `That’s ${guessed.name} (${guessed.kind}). ${hint}`;
  Q.feedbackKind = 'hint';
  say(`That’s ${guessed.name}. ${hint}`, 2500);
  return { correct: false, finished: false, target, guessed };
}

export function speakFact(text) {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) return false;
    window.speechSynthesis.cancel();
    const u = new window.SpeechSynthesisUtterance(text);
    u.rate = 0.96;
    u.pitch = 1.05;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeech() {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch {}
}

/* ---- Procedural 2D Canvas Rendering ---- */
function drawRingHalf(ctx, sx, sy, sr, tilt, ringCol, front) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(tilt);
  const rxOuter = sr * 2.15;
  const ryOuter = rxOuter * 0.34;
  const rxInner = sr * 1.35;
  const ryInner = rxInner * 0.34;
  ctx.beginPath();
  ctx.ellipse(0, 0, rxOuter, ryOuter, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
  ctx.ellipse(0, 0, rxInner, ryInner, 0, front ? Math.PI : Math.PI * 2, front ? 0 : Math.PI, true);
  ctx.closePath();
  ctx.fillStyle = ringCol;
  ctx.globalAlpha = 0.72;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = Math.max(1, sr * 0.04);
  ctx.beginPath();
  ctx.ellipse(0, 0, (rxOuter + rxInner) / 2, (ryOuter + ryInner) / 2, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPlanetSurface(ctx, p, sx, sy, sr, sunX, sunY, now) {
  if (p.id === 'sun') {
    const pulse = 1 + 0.03 * Math.sin(now * 0.003);
    const corona = ctx.createRadialGradient(sx, sy, sr * 0.6, sx, sy, sr * 2.6 * pulse);
    corona.addColorStop(0, 'rgba(255, 224, 130, 0.95)');
    corona.addColorStop(0.35, 'rgba(255, 162, 48, 0.55)');
    corona.addColorStop(0.7, 'rgba(255, 90, 20, 0.16)');
    corona.addColorStop(1, 'rgba(255, 80, 10, 0)');
    ctx.fillStyle = corona;
    ctx.beginPath();
    ctx.arc(sx, sy, sr * 2.6 * pulse, 0, Math.PI * 2);
    ctx.fill();

    const core = ctx.createRadialGradient(sx - sr * 0.2, sy - sr * 0.2, sr * 0.1, sx, sy, sr);
    core.addColorStop(0, '#fff7cf');
    core.addColorStop(0.55, '#ffc447');
    core.addColorStop(1, '#ff6d1f');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = p.color;
  ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);

  if (p.id === 'jupiter' || p.id === 'saturn') {
    const bands = p.id === 'jupiter'
      ? [[-0.6, 0.18, '#b97c50'], [-0.25, 0.2, '#f0d8b6'], [0.1, 0.16, '#c86a48'], [0.42, 0.18, '#e8c499']]
      : [[-0.5, 0.2, '#cbb37d'], [-0.1, 0.22, '#f4e3b8'], [0.35, 0.2, '#c8ad75']];
    for (const [oy, h, col] of bands) {
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.72;
      ctx.fillRect(sx - sr, sy + oy * sr, sr * 2, h * sr);
    }
    if (p.id === 'jupiter') {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = '#cf5236';
      ctx.beginPath();
      ctx.ellipse(sx + sr * 0.28, sy + sr * 0.24, sr * 0.24, sr * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (p.id === 'earth') {
    ctx.fillStyle = '#5ec464';
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.ellipse(sx - sr * 0.25, sy - sr * 0.15, sr * 0.34, sr * 0.28, 0.3, 0, Math.PI * 2);
    ctx.ellipse(sx + sr * 0.35, sy + sr * 0.15, sr * 0.26, sr * 0.36, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.ellipse(sx, sy - sr * 0.85, sr * 0.45, sr * 0.16, 0, 0, Math.PI * 2);
    ctx.ellipse(sx - sr * 0.1, sy + sr * 0.2, sr * 0.48, sr * 0.12, 0.15, 0, Math.PI * 2);
    ctx.fill();
  } else if (p.id === 'mars') {
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.arc(sx - sr * 0.28, sy + sr * 0.1, sr * 0.22, 0, Math.PI * 2);
    ctx.arc(sx + sr * 0.3, sy - sr * 0.2, sr * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5efe9';
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.ellipse(sx, sy - sr * 0.88, sr * 0.34, sr * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (p.id === 'mercury' || p.id === 'pluto') {
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.5;
    for (const [ox, oy, cr] of [[-0.3, -0.2, 0.2], [0.25, 0.25, 0.24], [0.15, -0.35, 0.14]]) {
      ctx.beginPath();
      ctx.arc(sx + ox * sr, sy + oy * sr, cr * sr, 0, Math.PI * 2);
      ctx.fill();
    }
    if (p.id === 'pluto') {
      ctx.fillStyle = '#f2e4d5';
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.ellipse(sx + sr * 0.12, sy + sr * 0.08, sr * 0.3, sr * 0.24, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (p.id === 'venus' || p.id === 'uranus' || p.id === 'neptune') {
    ctx.fillStyle = p.accent;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.ellipse(sx, sy - sr * 0.2, sr * 0.9, sr * 0.18, 0.15, 0, Math.PI * 2);
    ctx.ellipse(sx, sy + sr * 0.25, sr * 0.85, sr * 0.15, -0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Directional Sun shading (lit face points toward the Sun, opposite side gets soft night shadow)
  ctx.globalAlpha = 1;
  const dx = sunX - sx;
  const dy = sunY - sy;
  const d = Math.hypot(dx, dy) || 1;
  const lx = sx + (dx / d) * sr * 0.48;
  const ly = sy + (dy / d) * sr * 0.48;
  const shade = ctx.createRadialGradient(lx, ly, sr * 0.18, sx, sy, sr * 1.12);
  shade.addColorStop(0, 'rgba(255,255,255,0.22)');
  shade.addColorStop(0.55, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(5,8,16,0.72)');
  ctx.fillStyle = shade;
  ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
  ctx.restore();
}

export function drawSolar(ctx, now) {
  if (!SOLAR.showPlanets) return;
  if (!SOLAR.bodies.size) initSolarBodies();
  const sunPos = bodyScreenPos('sun');
  if (!sunPos) return;

  // Background stars with subtle parallax
  for (const st of STARS) {
    const px = ((st.x * DIM.W + VIEW.x * 0.08) % DIM.W + DIM.W) % DIM.W;
    const py = ((st.y * DIM.H + VIEW.y * 0.08) % DIM.H + DIM.H) % DIM.H;
    const tw = 0.72 + 0.28 * Math.sin(now * 0.002 + st.phase);
    ctx.globalAlpha = st.a * tw;
    ctx.fillStyle = st.tint;
    ctx.beginPath();
    ctx.arc(px, py, st.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Orbit rings
  if (SOLAR.showOrbits) {
    for (const p of PLANETS) {
      if (p.orbitNorm <= 0) continue;
      const b = SOLAR.bodies.get(p.id);
      if (!b) continue;
      const isFocus = SOLAR.selectedId === p.id || SOLAR.hoveredId === p.id || EYE.hoverPlanet === p.id;
      ctx.strokeStyle = isFocus ? p.color : 'rgba(166, 174, 184, 0.16)';
      ctx.lineWidth = isFocus ? 1.8 : 1;
      ctx.beginPath();
      ctx.arc(sunPos.sx, sunPos.sy, b.orbitR * VIEW.z, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Planets, rings, moons, and labels
  ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const p of PLANETS) {
    const sp = bodyScreenPos(p.id);
    const b = SOLAR.bodies.get(p.id);
    if (!sp || !b) continue;
    const { sx, sy, sr } = sp;
    if (sx < -sr * 3 || sx > DIM.W + sr * 3 || sy < -sr * 3 || sy > DIM.H + sr * 3) continue;

    const isSelected = SOLAR.selectedId === p.id;
    const isHovered = SOLAR.hoveredId === p.id || EYE.hoverPlanet === p.id;

    if (p.hasRing) drawRingHalf(ctx, sx, sy, sr, p.ringTilt || 0.34, p.ringColor, false);
    drawPlanetSurface(ctx, p, sx, sy, sr, sunPos.sx, sunPos.sy, now);
    if (p.hasRing) drawRingHalf(ctx, sx, sy, sr, p.ringTilt || 0.34, p.ringColor, true);

    // Orbiting moons
    for (const m of b.moons) {
      const mDist = Math.max(sr + 5, m.orbit * (SOLAR.trueScale ? 0.85 : 1) * VIEW.z);
      const mx = sx + Math.cos(m.ang) * mDist;
      const my = sy + Math.sin(m.ang) * mDist;
      const mr = clamp(m.r * Math.sqrt(VIEW.z), 1.8, 9);
      ctx.fillStyle = m.color;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
      if (isSelected && VIEW.z >= 1.8) {
        ctx.fillStyle = 'rgba(233, 235, 238, 0.8)';
        ctx.fillText(m.name, mx, my - mr - 5);
      }
    }

    // Hover / selection highlight ring
    if (isSelected || isHovered) {
      const ringR = Math.max(sr + 7, 16);
      ctx.strokeStyle = isSelected ? '#f0a23b' : '#4fbf9a';
      ctx.lineWidth = isSelected ? 2.5 : 2;
      ctx.setLineDash(isSelected ? [] : [5, 5]);
      ctx.beginPath();
      ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Planet name label
    const showThisLabel = SOLAR.showLabels && (p.id !== 'pluto' || VIEW.z > 0.7 || isSelected || isHovered);
    if (showThisLabel) {
      const labelY = clamp(sy + sr + 16, 18, DIM.H - 8);
      const labelX = clamp(sx, 40, DIM.W - 40);
      ctx.fillStyle = isSelected ? '#f0a23b' : isHovered ? '#4fbf9a' : 'rgba(233, 235, 238, 0.82)';
      ctx.fillText(p.name, labelX, labelY);
    }
  }

  // Celebratory ring burst on Space Mission discovery
  if (SOLAR.quiz.celebrateUntil > now && SOLAR.selectedId) {
    const sp = bodyScreenPos(SOLAR.selectedId);
    if (sp) {
      const k = 1 - (SOLAR.quiz.celebrateUntil - now) / 1800;
      ctx.save();
      ctx.strokeStyle = '#9cc35a';
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sp.sx, sp.sy, sp.sr + 10 + k * 70, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  void app;
}
