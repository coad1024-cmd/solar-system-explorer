/* Hand model worker: MediaPipe GestureRecognizer off the main thread.
 * Start as a classic worker: new Worker('./hand-worker.js?v=2').
 * MediaPipe loads its wasm glue via importScripts (which module workers disallow),
 * and classic URL workers inherit the site's strict connect-src 'self' CSP.
 */
'use strict';

let rec = null;
let numHands = 2;
let chain = Promise.resolve();

const plainPts = (a) => a.map((p) => ({ x: p.x, y: p.y, z: p.z }));
const plain = (r) => ({
  landmarks: r.landmarks.map(plainPts),
  worldLandmarks: r.worldLandmarks.map(plainPts),
  gestures: r.gestures.map((gs) => gs.map((g) => ({ categoryName: g.categoryName, score: g.score }))),
});

function glRenderer() {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return name;
  } catch {
    return '';
  }
}

async function init(m) {
  const { FilesetResolver, GestureRecognizer } = await import(new URL(`${m.dir}/vision_bundle.mjs`, self.location.href).href);
  const files = await FilesetResolver.forVisionTasks(new URL(`${m.dir}/wasm`, self.location.href).href);
  numHands = m.numHands || 2;
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: new URL(m.model, self.location.href).href, delegate },
    runningMode: 'VIDEO',
    numHands,
  });
  const gpu = glRenderer();
  const soft = !gpu || /swiftshader|llvmpipe|software|mesa offscreen/i.test(gpu);
  let delegate = soft ? 'CPU' : 'GPU';
  if (!soft) {
    try {
      rec = await GestureRecognizer.createFromOptions(files, opts('GPU'));
    } catch {
      delegate = 'CPU';
    }
  }
  if (!rec) rec = await GestureRecognizer.createFromOptions(files, opts('CPU'));
  const conns = GestureRecognizer.HAND_CONNECTIONS.map((e) => ({ start: e.start, end: e.end }));
  self.postMessage({ type: 'ready', delegate, gpu, conns });
}

async function handle(m) {
  try {
    if (m.type === 'init') {
      if (!rec) await init(m);
      return;
    }
    if (!rec) throw new Error(`${m.type} before init`);
    if (m.type === 'frame') {
      const t0 = performance.now();
      const r = rec.recognizeForVideo(m.bitmap, m.ts);
      self.postMessage({ type: 'hands', ts: m.ts, inferenceMs: performance.now() - t0, r: plain(r) });
    } else if (m.type === 'image') {
      await rec.setOptions({ runningMode: 'IMAGE', numHands });
      try {
        self.postMessage({ type: 'image', id: m.id, r: plain(rec.recognize(m.bitmap)) });
      } finally {
        await rec.setOptions({ runningMode: 'VIDEO', numHands });
      }
    }
  } catch (e) {
    self.postMessage({ type: 'error', id: m.id, ts: m.ts, during: m.type, message: String((e && e.message) || e) });
  } finally {
    if (m.bitmap && m.bitmap.close) m.bitmap.close();
  }
}

let waiting = null;
self.addEventListener('securitypolicyviolation', (e) => {
  self.postMessage({ type: 'refused', url: e.blockedURI, directive: e.violatedDirective });
});
self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type !== 'frame') {
    chain = chain.then(() => handle(m));
    return;
  }
  if (waiting) {
    if (waiting.bitmap && waiting.bitmap.close) waiting.bitmap.close();
    waiting = m;
    return;
  }
  waiting = m;
  chain = chain.then(() => {
    const f = waiting;
    waiting = null;
    return handle(f);
  });
};
