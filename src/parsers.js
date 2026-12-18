import { gauss, mulberry32 } from './math.js';

export const PALETTE = ['#f0a23b', '#e8644f', '#9cc35a', '#5aa7e8', '#e07fb6', '#e9d7a1', '#4fbf9a'];
export const OTHER = '#5d6773';
export const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export function cloudClusters(seed, W = 1280, H = 800) {
  const rng = mulberry32(seed);
  const pts = [];
  const centres = [];
  const ar = W / (H || 1);
  for (let k = 0; k < 7; k++) {
    let c;
    let tries = 0;
    do {
      c = [0.14 + 0.72 * rng(), 0.16 + 0.68 * rng()];
    } while (tries++ < 60 && centres.some((o) => Math.hypot(o[0] - c[0], (o[1] - c[1]) / ar) < 0.15));
    centres.push(c);
    const n = 700 + ((rng() * 900) | 0);
    const sx = 0.02 + 0.045 * rng();
    const sy = 0.02 + 0.045 * rng();
    const th = rng() * Math.PI;
    const col = hex(PALETTE[k]);
    const ct = Math.cos(th);
    const sn = Math.sin(th);
    for (let i = 0; i < n; i++) {
      const u = gauss(rng) * sx;
      const v = gauss(rng) * sy;
      pts.push({ x: c[0] + u * ct - v * sn, y: c[1] + (u * sn + v * ct) * ar, c: col });
    }
  }
  const dim = hex(OTHER);
  for (let i = 0; i < 1200; i++) pts.push({ x: rng(), y: rng(), c: dim });
  return pts;
}

export function parseDelimited(text, sep) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.trim() === '') {
      field = '';
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }
  return rows;
}

function detectDelimiter(sampleLine) {
  const counts = [',', '\t', ';'].map((sep) => ({
    sep,
    count: parseDelimited(sampleLine, sep)[0]?.length || 0,
  }));
  counts.sort((a, b) => b.count - a.count);
  return counts[0].sep;
}

export function cloudFromCSV(text) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('the CSV has no rows');
  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  const sep = detectDelimiter(firstLine);
  let rows = parseDelimited(trimmed, sep);
  if (rows.length < 2) throw new Error('the CSV has no rows');

  const isNum = (s) => s !== '' && s !== undefined && Number.isFinite(+s);
  if (rows[0].filter(isNum).length < rows[1].filter(isNum).length) rows = rows.slice(1);
  if (!rows.length) throw new Error('the CSV has no data rows');

  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const numeric = [];
  for (let c = 0; c < cols; c++) {
    if (rows.filter((r) => isNum(r[c])).length >= rows.length * 0.9) numeric.push(c);
  }
  if (numeric.length < 2) throw new Error('need two numeric columns');
  const [cx, cy] = numeric;
  const cat = [...Array(cols).keys()].find((c) => !numeric.includes(c));
  rows = rows.filter((r) => isNum(r[cx]) && isNum(r[cy])).slice(0, 60000);
  if (!rows.length) throw new Error('the CSV has no valid numeric rows');

  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const r of rows) {
    const x = +r[cx];
    const y = +r[cy];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }

  const cats = new Map();
  const dim = hex(OTHER);
  return rows.map((r) => {
    let c = hex(PALETTE[0]);
    if (cat !== undefined) {
      const label = r[cat] ?? '';
      if (!cats.has(label)) {
        cats.set(label, cats.size < PALETTE.length ? hex(PALETTE[cats.size]) : dim);
      }
      c = cats.get(label);
    }
    return {
      x: 0.1 + 0.8 * ((+r[cx] - x0) / (x1 - x0 || 1)),
      y: 0.9 - 0.8 * ((+r[cy] - y0) / (y1 - y0 || 1)),
      c,
    };
  });
}

export async function cloudFromImage(file, W, H, mkCanvas) {
  const bmp = await createImageBitmap(file);
  try {
    const ar = bmp.width / (bmp.height || 1);
    const gw = Math.max(8, Math.round(Math.sqrt(16000 * ar)));
    const gh = Math.max(8, Math.round(gw / ar));
    const c = mkCanvas(gw, gh);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0, gw, gh);
    const d = x.getImageData(0, 0, gw, gh).data;
    const fit = Math.min((0.8 * W) / gw, (0.8 * H) / gh);
    const pts = [];
    for (let y = 0; y < gh; y++) {
      for (let xx = 0; xx < gw; xx++) {
        const j = (y * gw + xx) * 4;
        if (d[j + 3] < 40 || 0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2] < 14) continue;
        pts.push({
          x: 0.5 + ((xx - gw / 2) * fit) / W,
          y: 0.5 + ((y - gh / 2) * fit) / H,
          c: [d[j] / 255, d[j + 1] / 255, d[j + 2] / 255],
        });
      }
    }
    if (!pts.length) throw new Error('the image has no visible pixels');
    return pts;
  } finally {
    bmp.close();
  }
}
