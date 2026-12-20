// World's Worst Guard Dog: The Snack Heist
// A completely wordless cartoon, rasterized from scratch in pure TypeScript.
// No dependencies, no network, no external assets or fonts: every pixel is
// computed here and encoded as a PNG with node:zlib + a hand-written CRC32.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const W = 1024;
const H = 1024;
const buf = new Uint8ClampedArray(W * H * 4);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const shade = (c: RGB, f: number): RGB => [c[0] * f, c[1] * f, c[2] * f];

const INK = hex("#3a2418"); // warm dark-brown outline used everywhere

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  const ia = 1 - a;
  buf[i] = c[0] * a + buf[i] * ia;
  buf[i + 1] = c[1] * a + buf[i + 1] * ia;
  buf[i + 2] = c[2] * a + buf[i + 2] * ia;
  buf[i + 3] = 255;
}

// Generic SDF shape: dist(x,y) < 0 inside. Anti-aliased edge, optional
// inner outline band of width ow in outline colour oc.
function shape(
  x0: number, y0: number, x1: number, y1: number,
  dist: (x: number, y: number) => number,
  fill: RGB, ow = 0, oc: RGB = INK, alpha = 1,
): void {
  const xa = Math.max(0, Math.floor(x0)), xb = Math.min(W - 1, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H - 1, Math.ceil(y1));
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const d = dist(x + 0.5, y + 0.5);
      const cov = Math.min(1, Math.max(0, 0.5 - d));
      if (cov <= 0) continue;
      let c = fill;
      if (ow > 0) {
        const t = Math.min(1, Math.max(0, (d + ow) / 1.5 + 0.5));
        c = mix(fill, oc, t);
      }
      blend(x, y, c, cov * alpha);
    }
  }
}

const rotPt = (x: number, y: number, cx: number, cy: number, r: number): [number, number] => {
  const c = Math.cos(r), s = Math.sin(r);
  const dx = x - cx, dy = y - cy;
  return [dx * c + dy * s, -dx * s + dy * c];
};

// Ellipse (optionally rotated). Distance is an approximation, plenty for AA.
function ell(cx: number, cy: number, rx: number, ry: number, fill: RGB,
             ow = 0, rot = 0, oc: RGB = INK, alpha = 1): void {
  const m = Math.max(rx, ry) + 3;
  shape(cx - m, cy - m, cx + m, cy + m, (x, y) => {
    const [lx, ly] = rot ? rotPt(x, y, cx, cy, rot) : [x - cx, y - cy];
    const q = Math.hypot(lx / rx, ly / ry);
    return (q - 1) * Math.min(rx, ry);
  }, fill, ow, oc, alpha);
}
const circ = (cx: number, cy: number, r: number, fill: RGB, ow = 0, oc: RGB = INK, alpha = 1) =>
  ell(cx, cy, r, r, fill, ow, 0, oc, alpha);

// Rounded rectangle centred at (cx,cy), size w x h, corner radius r.
function rrect(cx: number, cy: number, w: number, h: number, r: number, fill: RGB,
               ow = 0, rot = 0, oc: RGB = INK, alpha = 1): void {
  const ex = rot ? (Math.abs(Math.cos(rot)) * w + Math.abs(Math.sin(rot)) * h) / 2 + 3 : w / 2 + 3;
  const ey = rot ? (Math.abs(Math.sin(rot)) * w + Math.abs(Math.cos(rot)) * h) / 2 + 3 : h / 2 + 3;
  shape(cx - ex, cy - ey, cx + ex, cy + ey, (x, y) => {
    const [lx, ly] = rot ? rotPt(x, y, cx, cy, rot) : [x - cx, y - cy];
    const qx = Math.abs(lx) - (w / 2 - r), qy = Math.abs(ly) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }, fill, ow, oc, alpha);
}
const rect = (x: number, y: number, w: number, h: number, fill: RGB, alpha = 1) =>
  rrect(x + w / 2, y + h / 2, w, h, 0.01, fill, 0, 0, INK, alpha);

// Polygon with outline from distance-to-edge.
function poly(pts: [number, number][], fill: RGB, ow = 0, oc: RGB = INK, alpha = 1): void {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [px, py] of pts) {
    x0 = Math.min(x0, px); y0 = Math.min(y0, py);
    x1 = Math.max(x1, px); y1 = Math.max(y1, py);
  }
  shape(x0 - 3, y0 - 3, x1 + 3, y1 + 3, (x, y) => {
    let inside = false, dmin = 1e9;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[j], [bx, by] = pts[i];
      if ((by > y) !== (ay > y) && x < ((ax - bx) * (y - by)) / (ay - by) + bx) inside = !inside;
      const vx = bx - ax, vy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
      dmin = Math.min(dmin, Math.hypot(x - (ax + vx * t), y - (ay + vy * t)));
    }
    return inside ? -dmin : dmin;
  }, fill, ow, oc, alpha);
}

// Thick rounded line segment.
function capsule(x1: number, y1: number, x2: number, y2: number, r: number,
                 fill: RGB, ow = 0, oc: RGB = INK, alpha = 1): void {
  const vx = x2 - x1, vy = y2 - y1, len2 = vx * vx + vy * vy || 1;
  shape(Math.min(x1, x2) - r - 3, Math.min(y1, y2) - r - 3,
        Math.max(x1, x2) + r + 3, Math.max(y1, y2) + r + 3, (x, y) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * vx + (y - y1) * vy) / len2));
    return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - r;
  }, fill, ow, oc, alpha);
}

// Stroked polyline (for smiles, eye arcs, motion lines, tails).
function stroke(pts: [number, number][], r: number, fill: RGB, alpha = 1): void {
  for (let i = 0; i + 1 < pts.length; i++)
    capsule(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, fill, 0, INK, alpha);
  for (const [px, py] of pts) circ(px, py, r, fill, 0, INK, alpha);
}

// Arc points helper: angles in radians, y down.
function arcPts(cx: number, cy: number, rx: number, ry: number,
                a0: number, a1: number, n = 28): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}
// Quadratic bezier points.
function bez(p0: [number, number], p1: [number, number], p2: [number, number], n = 28): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
              u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return pts;
}
// Star polygon points.
function starPts(cx: number, cy: number, rO: number, rI: number, rot = -Math.PI / 2): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rO : rI, a = rot + (i * Math.PI) / 5;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}
// Heart shape from two lobes + a tapered body.
function heart(cx: number, cy: number, s: number, fill: RGB, ow = 0, alpha = 1): void {
  poly([[cx - s * 0.82, cy - s * 0.18], [cx + s * 0.82, cy - s * 0.18], [cx, cy + s * 0.95]],
       fill, 0, INK, alpha);
  circ(cx - s * 0.42, cy - s * 0.3, s * 0.47, fill, 0, INK, alpha);
  circ(cx + s * 0.42, cy - s * 0.3, s * 0.47, fill, 0, INK, alpha);
  if (ow > 0) { // outline only the outer silhouette
    stroke(arcPts(cx - s * 0.42, cy - s * 0.3, s * 0.47, s * 0.47, Math.PI * 0.85, Math.PI * 2.1), ow / 2, INK, alpha);
    stroke(arcPts(cx + s * 0.42, cy - s * 0.3, s * 0.47, s * 0.47, Math.PI * 0.9, Math.PI * 2.15), ow / 2, INK, alpha);
    capsule(cx - s * 0.8, cy - s * 0.05, cx, cy + s * 0.93, ow / 2, INK, 0, INK, alpha);
    capsule(cx + s * 0.8, cy - s * 0.05, cx, cy + s * 0.93, ow / 2, INK, 0, INK, alpha);
  }
  ell(cx - s * 0.42, cy - s * 0.42, s * 0.16, s * 0.1, hex("#ffffff"), 0, -0.5, INK, 0.55 * alpha);
}
// Soft drop shadow blob.
const shadow = (cx: number, cy: number, rx: number, ry: number, a = 0.22) =>
  ell(cx, cy, rx, ry, hex("#40260f"), 0, 0, INK, a);

// Deterministic pseudo-random for crumbs/stars (stable output every run).
let seed = 1234567;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

// ---- PNG encoder -----------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function encodePNG(): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    raw.set(buf.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, H);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return png;
}

// ---- Snack props -----------------------------------------------------------
function cookie(cx: number, cy: number, r: number, rot = 0): void {
  circ(cx, cy, r, hex("#d99a55"), Math.max(3, r * 0.1));
  ell(cx - r * 0.3, cy - r * 0.35, r * 0.55, r * 0.4, hex("#eab26e"), 0, rot, INK, 0.8);
  const chips: [number, number][] = [[-0.45, -0.2], [0.3, -0.45], [0.5, 0.25], [-0.15, 0.4], [0.05, -0.05], [-0.55, 0.35]];
  for (const [dx, dy] of chips) {
    const c = Math.cos(rot), s = Math.sin(rot);
    circ(cx + (dx * c - dy * s) * r, cy + (dx * s + dy * c) * r, r * 0.13, hex("#6b3f22"));
  }
}
function donut(cx: number, cy: number, r: number, frosting: string, rot = 0): void {
  circ(cx, cy, r, hex("#e0a458"), Math.max(3, r * 0.09));
  // wobbly frosting blob
  const pts: [number, number][] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rot;
    const rr = r * (0.82 + 0.1 * Math.sin(a * 3 + rot * 5));
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  poly(pts, hex(frosting), 3);
  circ(cx, cy, r * 0.34, hex("#c98a44"), 3);
  const spr: [number, number, string][] = [[-0.5, -0.3, "#fff"], [0.45, -0.5, "#ffd34d"], [0.55, 0.35, "#7fd4ff"], [-0.4, 0.5, "#b6f09c"], [0.05, -0.65, "#fff"]];
  for (const [dx, dy, col] of spr)
    capsule(cx + dx * r - 5, cy + dy * r, cx + dx * r + 5, cy + dy * r + 3, 3, hex(col));
}
function cupcake(cx: number, cy: number, s: number): void {
  poly([[cx - s * 0.62, cy], [cx + s * 0.62, cy], [cx + s * 0.45, cy + s * 0.85], [cx - s * 0.45, cy + s * 0.85]],
       hex("#e2607a"), 4);
  for (const dx of [-0.35, 0, 0.35])
    capsule(cx + dx * s, cy + s * 0.1, cx + dx * s * 0.8, cy + s * 0.78, 3, hex("#c44a63"));
  ell(cx, cy - s * 0.12, s * 0.72, s * 0.42, hex("#fff3e0"), 4);
  ell(cx, cy - s * 0.48, s * 0.48, s * 0.34, hex("#fff8ec"), 4);
  circ(cx, cy - s * 0.88, s * 0.2, hex("#d92b3a"), 3);
  circ(cx - s * 0.07, cy - s * 0.95, s * 0.06, hex("#ffb3ba"));
}
function cheese(cx: number, cy: number, s: number, rot = 0): void {
  const c = Math.cos(rot), sn = Math.sin(rot);
  const P = (x: number, y: number): [number, number] => [cx + x * c - y * sn, cy + x * sn + y * c];
  poly([P(-s, s * 0.55), P(s, s * 0.55), P(s, -s * 0.15), P(-s, -s * 0.75)], hex("#ffc93c"), 4);
  for (const [dx, dy, r] of [[-0.45, 0.15, 0.2], [0.35, 0.3, 0.15], [0.55, -0.02, 0.11]] as [number, number, number][]) {
    const [hx, hy] = P(dx * s, dy * s);
    circ(hx, hy, r * s, hex("#e8a91c"), 2, hex("#c98a10"));
  }
}
function sparkle(cx: number, cy: number, s: number, col = "#ffd34d"): void {
  poly([[cx, cy - s], [cx + s * 0.22, cy - s * 0.22], [cx + s, cy], [cx + s * 0.22, cy + s * 0.22],
        [cx, cy + s], [cx - s * 0.22, cy + s * 0.22], [cx - s, cy], [cx - s * 0.22, cy - s * 0.22]],
       hex(col), 2);
}
function pawPrint(cx: number, cy: number, s: number, rot: number, a = 0.35): void {
  const c = Math.cos(rot), sn = Math.sin(rot);
  const P = (x: number, y: number): [number, number] => [cx + x * c - y * sn, cy + x * sn + y * c];
  const [mx, my] = P(0, s * 0.25);
  ell(mx, my, s * 0.55, s * 0.42, hex("#7a4a22"), 0, rot, INK, a);
  for (const dx of [-0.62, -0.22, 0.22, 0.62]) {
    const [tx, ty] = P(dx * s, -s * 0.42);
    ell(tx, ty, s * 0.17, s * 0.24, hex("#7a4a22"), 0, rot, INK, a);
  }
}

// ---- The scene -------------------------------------------------------------
function draw(): void {
  // Warm night-kitchen wall with a lamp glow.
  const wallTop = hex("#f9dcb0"), wallBot = hex("#eda964");
  for (let y = 0; y < H; y++) rect(0, y, W, 1, mix(wallTop, wallBot, y / H));
  for (let i = 6; i >= 1; i--)
    ell(430, 420, i * 95, i * 80, hex("#fff3cf"), 0, 0, INK, 0.1);

  // Window (top right): moon, stars, hills, curtains.
  rrect(815, 218, 308, 336, 26, hex("#8a5a33"), 6);
  rrect(815, 218, 268, 296, 18, hex("#263a66"), 4);
  for (let i = 0; i < 42; i++) {
    const sx = 692 + rnd() * 246, sy = 86 + rnd() * 240;
    circ(sx, sy, 1.6 + rnd() * 2.2, hex("#fff6d8"), 0, INK, 0.55 + rnd() * 0.45);
  }
  circ(888, 142, 40, hex("#ffeeb8"), 4);
  circ(866, 128, 34, hex("#263a66"));
  circ(896, 156, 6, hex("#f2d98c")); circ(884, 132, 4, hex("#f2d98c"));
  poly([[681, 366], [760, 300], [845, 352], [920, 312], [949, 340], [949, 366]], hex("#1b2c4e"));
  for (const [tx, ty, ts] of [[730, 338, 26], [905, 330, 32]] as [number, number, number][])
    poly([[tx - ts * 0.5, ty], [tx + ts * 0.5, ty], [tx, ty - ts]], hex("#14233f"));
  capsule(815, 72, 815, 364, 7, hex("#8a5a33"));
  capsule(683, 218, 947, 218, 7, hex("#8a5a33"));
  capsule(655, 58, 975, 58, 8, hex("#6e4525"));
  circ(650, 58, 13, hex("#c9973f"), 4); circ(980, 58, 13, hex("#c9973f"), 4);
  for (const side of [-1, 1]) {
    const bx = 815 + side * 168;
    poly([[bx - side * 6, 62], [bx + side * 52, 62], [bx + side * 34, 250], [bx + side * 46, 392],
          [bx - side * 2, 392], [bx + side * 12, 240]], hex("#c9504f"), 5);
    for (let i = 0; i < 4; i++)
      capsule(bx + side * (8 + i * 11), 78, bx + side * (4 + i * 10), 378, 3, hex("#a83e3d"), 0, INK, 0.7);
    ell(bx + side * 22, 268, 30, 13, hex("#ffd34d"), 4, side * 0.25);
  }

  // Shelf with jars and a plant (top left).
  rrect(185, 158, 330, 20, 8, hex("#8a5a33"), 5);
  const jarCols = ["#e2607a", "#f2a541", "#7fb069"];
  jarCols.forEach((col, i) => {
    const jx = 78 + i * 74;
    rrect(jx, 104, 56, 88, 12, hex("#cfe8ef"), 4, 0, INK, 0.92);
    rrect(jx, 122, 46, 58, 9, hex(col));
    rrect(jx, 56, 60, 18, 7, hex("#c9504f"), 4);
    capsule(jx - 18, 78, jx - 18, 132, 4, hex("#ffffff"), 0, INK, 0.65);
  });
  poly([[272, 148], [326, 148], [316, 104], [282, 104]], hex("#c96f4a"), 4);
  for (const [lx, ly, lr] of [[282, 82, -0.7], [300, 66, 0], [318, 82, 0.7]] as [number, number, number][])
    ell(lx, ly, 13, 30, hex("#5d9c59"), 4, lr);

  // Hanging pans under the shelf.
  capsule(48, 205, 340, 205, 6, hex("#6e4525"));
  const pans: [number, number, string][] = [[96, 52, "#b87347"], [196, 62, "#9fb4c0"], [300, 48, "#c9973f"]];
  for (const [px, pr, col] of pans) {
    capsule(px, 205, px, 205 + pr * 0.55, 7, hex("#5b4632"));
    circ(px, 238 + pr * 0.55, pr, hex(col), 5);
    circ(px, 238 + pr * 0.55, pr * 0.72, shade(hex(col), 0.82), 3);
    ell(px - pr * 0.3, 218 + pr * 0.55, pr * 0.28, pr * 0.16, hex("#ffffff"), 0, -0.6, INK, 0.4);
  }

  // Security camera in the corner — the guard waves at it, naturally.
  capsule(28, 30, 86, 66, 10, hex("#5b4632"));
  rrect(112, 84, 96, 52, 16, hex("#e8e2d4"), 5, 0.42);
  circ(146, 102, 19, hex("#33518c"), 5);
  circ(146, 102, 9, hex("#16283f"));
  circ(140, 96, 4, hex("#bfe3ff"));
  circ(96, 66, 7, hex("#e23b3b"), 3);
  heart(196, 58, 20, hex("#f2607a"), 4);

  // Tiled backsplash.
  rect(0, 492, W, 164, hex("#5da294"));
  for (let row = 0; row < 4; row++)
    for (let colI = -1; colI < 9; colI++) {
      const tx = colI * 128 + (row % 2 ? 64 : 0), ty = 492 + row * 41;
      rrect(tx + 64, ty + 20.5, 120, 34, 7, (row + colI) % 2 ? hex("#7fc4b5") : hex("#8fd0c0"));
    }

  // Countertop, cabinets, floor.
  rect(0, 706, W, 242, hex("#6f9e7a"));
  for (const dx of [90, 330, 700, 885]) {
    rrect(dx, 838, 168, 196, 14, hex("#7fb08a"), 5);
    rrect(dx, 838, 128, 156, 10, hex("#74a67f"), 3);
    circ(dx + (dx < 500 ? 62 : -62), 838, 10, hex("#ffd34d"), 4);
  }
  rect(0, 706, W, 34, hex("#63906d"));
  rect(0, 948, W, 76, hex("#9a6238"));
  for (let i = 0; i < 7; i++) capsule(i * 160 + 20, 950, i * 160 - 30, 1024, 3, hex("#7d4f2a"), 0, INK, 0.8);
  ell(400, 988, 300, 42, hex("#c9504f"), 5);
  ell(400, 988, 248, 30, hex("#d96a63"), 3);
  rect(0, 640, W, 34, hex("#cf8a4a"));
  rect(0, 674, W, 34, hex("#a96a34"));
  capsule(0, 642, W, 642, 3, hex("#e8b078"));
  for (let i = 0; i < 9; i++)
    capsule(i * 125 + 14, 690, i * 125 + 92, 690, 3, hex("#8a5527"), 0, INK, 0.55);

  // Toaster with toast popping up (far left of the counter).
  shadow(102, 650, 74, 13);
  rrect(102, 602, 128, 92, 24, hex("#d96a63"), 6);
  rrect(102, 566, 104, 20, 9, hex("#8a4a42"), 4);
  rrect(84, 520, 62, 66, 16, hex("#f2c078"), 5, -0.16);
  rrect(84, 520, 44, 48, 12, hex("#fbe3ae"), 0, -0.16);
  circ(140, 612, 13, hex("#ffd34d"), 4);
  capsule(166, 588, 190, 588, 7, hex("#5b4632"));
  stroke(arcPts(84, 512, 52, 40, Math.PI * 1.15, Math.PI * 1.6), 5, hex("#8a5a33"), 0.8);
  stroke(arcPts(84, 512, 72, 56, Math.PI * 1.2, Math.PI * 1.55), 5, hex("#8a5a33"), 0.55);

  // Tipped cookie jar spilling its contents toward the thief.
  shadow(598, 652, 108, 14);
  rrect(592, 596, 168, 118, 30, hex("#cfe8ef"), 6, -0.42, INK, 0.9);
  ell(662, 562, 26, 52, hex("#a8ccd8"), 5, -0.42);
  cookie(585, 612, 34, 0.4); cookie(630, 588, 30, 1.2); cookie(560, 580, 27, 2.1);
  capsule(540, 552, 596, 612, 5, hex("#ffffff"), 0, INK, 0.6);
  cookie(700, 632, 30, 0.8); cookie(648, 640, 25, 2.4); cookie(742, 618, 22, 1.7);
  cheese(520, 626, 34, 0.15);

  // ---- The world's worst guard dog -----------------------------------------
  const GOLD = hex("#f4b95c"), GOLD_D = hex("#dd943a"), CREAM = hex("#fff1d6");
  shadow(400, 986, 275, 34, 0.28);
  // Wagging tail + motion arcs.
  const tail = bez([545, 855], [700, 845], [716, 706]);
  stroke(tail, 40, INK); stroke(tail, 31, GOLD);
  circ(716, 706, 31, CREAM, 5);
  for (const [r, a] of [[92, 0.7], [126, 0.45], [160, 0.28]] as [number, number][])
    stroke(arcPts(622, 786, r, r * 0.92, -0.55, 0.5), 7, hex("#8a5a33"), a);
  // Hind feet.
  ell(252, 968, 98, 40, GOLD, 6); ell(522, 968, 98, 40, GOLD, 6);
  for (const fx of [252, 522]) for (const dx of [-34, 0, 34])
    capsule(fx + dx, 940, fx + dx, 962, 4, GOLD_D);
  // Body + cream belly.
  ell(388, 738, 208, 278, GOLD, 7);
  ell(472, 760, 120, 230, GOLD_D, 0, 0.15, INK, 0.35);
  ell(382, 798, 128, 192, CREAM, 4, 0, hex("#e8cf9f"));
  // Left arm waving cheerfully (at the camera, obviously).
  capsule(222, 668, 126, 512, 58, INK); capsule(222, 668, 126, 512, 49, GOLD);
  circ(118, 486, 60, GOLD, 6);
  ell(118, 496, 26, 20, hex("#f2a7a7"), 3);
  for (const [tx, ty] of [[82, 452], [118, 440], [154, 452]] as [number, number][])
    ell(tx, ty, 13, 17, hex("#f2a7a7"), 3);
  stroke(arcPts(118, 486, 88, 88, Math.PI * 1.05, Math.PI * 1.5), 7, hex("#8a5a33"), 0.7);
  stroke(arcPts(118, 486, 116, 116, Math.PI * 1.1, Math.PI * 1.45), 7, hex("#8a5a33"), 0.45);
  // Right arm extended like a butler, offering snacks to the thief.
  capsule(548, 684, 694, 592, 57, INK); capsule(548, 684, 694, 592, 48, GOLD);
  // Ears.
  ell(222, 348, 64, 128, hex("#c97b34"), 6, 0.34);
  ell(556, 348, 64, 128, hex("#c97b34"), 6, -0.34);
  ell(232, 368, 32, 86, hex("#e8a868"), 0, 0.34);
  ell(546, 368, 32, 86, hex("#e8a868"), 0, -0.34);
  // Head.
  ell(389, 368, 196, 178, GOLD, 7);
  ell(300, 292, 120, 84, hex("#f9cd82"), 0, -0.4, INK, 0.75);
  poly([[206, 430], [164, 478], [214, 486], [196, 528], [252, 506]], GOLD, 5);
  poly([[572, 430], [614, 478], [564, 486], [582, 528], [526, 506]], GOLD, 5);
  // Blissfully half-closed eyes, raised brows, rosy cheeks.
  stroke(arcPts(298, 352, 44, 34, Math.PI * 1.02, Math.PI * 1.98), 9, INK);
  stroke(arcPts(480, 352, 44, 34, Math.PI * 1.02, Math.PI * 1.98), 9, INK);
  stroke(arcPts(298, 312, 40, 24, Math.PI * 1.1, Math.PI * 1.9), 8, hex("#a86a28"));
  stroke(arcPts(480, 312, 40, 24, Math.PI * 1.1, Math.PI * 1.9), 8, hex("#a86a28"));
  ell(242, 448, 42, 26, hex("#f28b82"), 0, 0, INK, 0.65);
  ell(536, 448, 42, 26, hex("#f28b82"), 0, 0, INK, 0.65);
  for (const [fx, fy] of [[268, 428], [292, 440], [486, 440], [510, 428]] as [number, number][])
    circ(fx, fy, 4, hex("#c97b34"));
  // Muzzle, nose, enormous proud grin with tongue lolling out.
  ell(389, 452, 120, 84, CREAM, 5, 0, hex("#e8cf9f"));
  ell(389, 410, 47, 35, hex("#4a2c20"), 5);
  ell(372, 398, 15, 9, hex("#ffffff"), 0, -0.4, INK, 0.85);
  capsule(389, 442, 389, 458, 5, hex("#c9a86a"));
  ell(389, 492, 80, 54, hex("#7c2d2d"), 6);
  rrect(389, 458, 88, 20, 9, hex("#ffffff"), 4);
  capsule(389, 450, 389, 466, 3, hex("#d8d8d8"));
  ell(404, 532, 46, 38, hex("#f28ba8"), 5, 0.18);
  capsule(404, 508, 410, 552, 4, hex("#d96a8a"));
  stroke(arcPts(300, 470, 34, 40, Math.PI * 0.4, Math.PI * 1.05), 6, hex("#c97b34"));
  stroke(arcPts(478, 470, 34, 40, Math.PI * -0.05, Math.PI * 0.6), 6, hex("#c97b34"));
  // Too-small guard cap, tilted at a jaunty angle. Star badge, no letters.
  const capDome = arcPts(398, 228, 104, 88, Math.PI * 1.02, Math.PI * 1.98, 30);
  poly([...capDome, [498, 232], [300, 224]], hex("#33518c"), 6);
  ell(452, 238, 92, 21, hex("#27406e"), 5, -0.1);
  circ(398, 142, 15, hex("#ffd34d"), 4);
  poly(starPts(398, 196, 26, 11), hex("#ffd34d"), 4);
  // Red collar with a big gold star tag.
  stroke(arcPts(389, 540, 152, 76, Math.PI * 0.12, Math.PI * 0.88), 30, INK);
  stroke(arcPts(389, 540, 152, 76, Math.PI * 0.12, Math.PI * 0.88), 21, hex("#d94f4f"));
  circ(389, 632, 12, hex("#c9973f"), 4);
  poly(starPts(389, 676, 40, 17), hex("#ffd34d"), 5);
  circ(376, 662, 7, hex("#fff3b0"));

  // ---- The tiny thief -------------------------------------------------------
  const GREY = hex("#9aa3ad"), GREY_D = hex("#6b7480"), MASK = hex("#3c434c");
  shadow(800, 658, 118, 15);
  // Big striped tail curling up behind.
  const rtail = bez([868, 620], [962, 600], [946, 452]);
  stroke(rtail, 44, INK); stroke(rtail, 35, GREY);
  for (const [tx, ty, tr] of [[922, 596, 0.9], [950, 540, 0.35], [948, 482, -0.1]] as [number, number, number][])
    capsule(tx - Math.cos(tr) * 30, ty - Math.sin(tr) * 30, tx + Math.cos(tr) * 30, ty + Math.sin(tr) * 30, 13, MASK);
  // Body, belly, feet.
  ell(796, 574, 104, 96, GREY, 6);
  ell(796, 602, 60, 64, hex("#eef1f4"), 3, 0, hex("#c3ccd4"));
  ell(742, 654, 40, 17, GREY_D, 5); ell(852, 654, 40, 17, GREY_D, 5);
  // Sausage-link scarf, worn with pride.
  const scarf: [number, number, number][] = [[738, 512, 0.7], [772, 532, 0.25], [812, 536, -0.15], [848, 520, -0.6], [862, 556, -1.2], [858, 596, -1.5]];
  for (const [sx, sy, sr] of scarf) ell(sx, sy, 30, 17, hex("#c65b4a"), 4, sr);
  for (const [sx, sy] of scarf) ell(sx - 8, sy - 6, 10, 5, hex("#e88a76"), 0, 0, INK, 0.8);
  // Head with bandit mask and stuffed cheeks.
  poly([[716, 424], [730, 342], [788, 398]], GREY, 6);
  poly([[876, 424], [862, 342], [804, 398]], GREY, 6);
  poly([[732, 410], [740, 366], [772, 400]], hex("#f2a7a7"), 3);
  poly([[860, 410], [852, 366], [820, 400]], hex("#f2a7a7"), 3);
  circ(796, 452, 95, GREY, 6);
  ell(724, 506, 34, 30, hex("#eef1f4"), 4);
  ell(868, 506, 34, 30, hex("#eef1f4"), 4);
  poly([[712, 452], [748, 424], [844, 424], [880, 452], [844, 486], [748, 486]], MASK, 4);
  // One eye wide with delight, the other winking.
  circ(762, 454, 17, hex("#ffffff"), 4);
  circ(756, 456, 8, hex("#20242a"));
  circ(753, 452, 3, hex("#ffffff"));
  stroke(arcPts(832, 456, 17, 12, Math.PI * 0.1, Math.PI * 0.9), 7, hex("#ffffff"));
  stroke(arcPts(762, 424, 18, 10, Math.PI * 1.15, Math.PI * 1.85), 6, MASK);
  ell(796, 508, 46, 32, hex("#eef1f4"), 4);
  ell(796, 492, 15, 11, hex("#33302e"), 3);
  stroke(arcPts(796, 504, 30, 24, Math.PI * 0.12, Math.PI * 0.88), 6, INK);
  poly([[782, 524], [798, 524], [790, 542]], hex("#ffffff"), 3);
  ell(738, 492, 20, 13, hex("#f28b82"), 0, 0, INK, 0.6);
  ell(854, 492, 20, 13, hex("#f28b82"), 0, 0, INK, 0.6);
  circ(724, 522, 4, hex("#6b3f22")); circ(866, 528, 4, hex("#6b3f22")); circ(748, 534, 3, hex("#6b3f22"));
  // Arm hugging an oversized cookie.
  cookie(756, 600, 54, 0.6);
  capsule(726, 552, 742, 596, 26, INK); capsule(726, 552, 742, 596, 19, GREY);
  circ(746, 606, 21, GREY_D, 4);
  // Other arm: thumbs up to its accomplice.
  capsule(866, 548, 904, 478, 27, INK); capsule(866, 548, 904, 478, 20, GREY);
  circ(908, 468, 24, GREY_D, 4);
  capsule(908, 464, 914, 420, 13, INK); capsule(908, 464, 914, 420, 8, GREY_D);
  sparkle(948, 408, 18);

  // Loot sack overflowing in front of the tail, bottom-right of the counter.
  shadow(940, 656, 62, 12);
  donut(916, 518, 29, "#7fd4ff", 0.5);
  cupcake(958, 506, 33);
  cookie(938, 484, 23, 1.1);
  poly([[898, 652], [894, 582], [916, 542], [940, 564], [964, 542], [986, 584], [982, 652]],
       hex("#a97c50"), 6);
  ell(940, 622, 42, 33, hex("#96693e"), 0, 0, INK, 0.8);
  capsule(914, 554, 966, 554, 8, hex("#7d4f2a"));
  poly(starPts(940, 612, 16, 7), hex("#7d4f2a"), 2, hex("#5f3c1e"));

  // The dog's paw presents the jar lid as a tray, cupcake on top.
  circ(706, 586, 56, GOLD, 6);
  for (const [tx, ty] of [[676, 556], [706, 546], [736, 556]] as [number, number][])
    capsule(tx, ty, tx, ty + 16, 4, GOLD_D);
  ell(706, 548, 74, 20, hex("#c9504f"), 5, -0.06);
  ell(706, 542, 58, 13, hex("#e0706a"), 0, -0.06);
  cupcake(706, 492, 44);

  // Flying snacks, hearts and sparkles: pure joy, zero guarding.
  donut(648, 318, 46, "#f28ba8", 0.7);
  stroke(arcPts(648, 318, 74, 62, Math.PI * 0.9, Math.PI * 1.45), 6, hex("#8a5a33"), 0.65);
  stroke(arcPts(648, 318, 96, 80, Math.PI * 0.95, Math.PI * 1.4), 6, hex("#8a5a33"), 0.4);
  cookie(596, 168, 38, 1.9);
  stroke(arcPts(596, 168, 64, 52, Math.PI * 0.15, Math.PI * 0.7), 6, hex("#8a5a33"), 0.6);
  cheese(668, 196, 28, -0.5);
  heart(612, 428, 26, hex("#f2607a"), 4);
  heart(668, 396, 18, hex("#f28ba8"), 4);
  heart(560, 360, 15, hex("#f2607a"), 3);
  sparkle(540, 250, 22); sparkle(730, 262, 17); sparkle(640, 500, 15);
  sparkle(196, 392, 16); sparkle(884, 300, 15);

  // Toppled guard bowl and untouched bone: the post, abandoned.
  shadow(838, 992, 96, 15, 0.28);
  poly([[762, 986], [792, 936], [884, 936], [914, 986]], hex("#4a7fb5"), 6);
  ell(838, 936, 46, 13, hex("#33587e"), 5);
  poly(starPts(838, 966, 17, 7), hex("#ffd34d"), 3);
  capsule(706, 982, 758, 966, 13, INK); capsule(706, 982, 758, 966, 9, hex("#f7ecd2"));
  for (const [bx, by] of [[698, 972], [700, 992], [764, 956], [766, 976]] as [number, number][])
    circ(bx, by, 14, hex("#f7ecd2"), 4);
  for (let i = 0; i < 16; i++)
    circ(730 + rnd() * 220, 962 + rnd() * 44, 4 + rnd() * 4, hex("#a96a34"), 2);

  // Paw prints and crumbs: evidence everywhere.
  pawPrint(300, 652, 20, 0.4); pawPrint(430, 646, 20, -0.3, 0.28);
  pawPrint(640, 978, 24, 0.9, 0.3); pawPrint(120, 972, 24, -0.5, 0.3);
  for (let i = 0; i < 14; i++)
    circ(24 + rnd() * 150, 628 + rnd() * 26, 2.5 + rnd() * 3.5, hex("#8a5527"), 0, INK, 0.75);
  for (let i = 0; i < 16; i++)
    circ(756 + rnd() * 240, 628 + rnd() * 26, 2.5 + rnd() * 3.5, hex("#8a5527"), 0, INK, 0.75);

  // Gentle vignette.
  for (const [vx, vy] of [[0, 0], [W, 0], [0, H], [W, H]] as [number, number][])
    ell(vx, vy, 340, 340, hex("#40260f"), 0, 0, INK, 0.13);
}

draw();

const outPath = process.env.OUTPUT_PATH || process.argv[2] || "/output/entry.png";
mkdirSync(dirname(outPath), { recursive: true });
const png = encodePNG();
writeFileSync(outPath, png);
console.log(`wrote ${outPath} (${png.length} bytes, ${W}x${H})`);
