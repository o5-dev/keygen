// Data model + pure 2D helpers. All units are millimetres.
// Blade: x = 0 at the shoulder, grows to the tip. y = 0 at the bottom edge. z = thickness.

export const TYPES = {
  cylinder: 'Cylinder',
  double: 'Double-sided',
  dimple: 'Dimple',
  flat: 'Flat',
  lever: 'Interior door',
};

export const HEADS = { round: 'Round', square: 'Square', wide: 'Wide grip', tag: 'Tag', mini: 'Mini' };

const HEAD_SIZES = {
  round: [24, 24], square: [20, 24], wide: [20, 32], tag: [36, 18], mini: [16, 18],
};

export function headSize(style) {
  const [len, width] = HEAD_SIZES[style];
  return { len, width };
}

const head = (style = 'round', thick = 3) => ({ style, ...headSize(style), thick, hole: true, holeD: 5, neck: 4, stop: 1.5 });

const pins = (depths, first = 5, spacing = 4) => ({ first, spacing, flat: 0.8, angle: 100, depths: [...depths] });

// Generic starting shapes only. Real keyway profiles differ per maker and must be matched by eye.
export const PROFILES = {
  plain: [],
  two: [
    { face: 'top', y0: 1.6, b0: 2.2, b1: 3.2, y1: 3.8, d: 0.7 },
    { face: 'bottom', y0: 3.6, b0: 4.2, b1: 5.2, y1: 5.8, d: 0.7 },
  ],
  three: [
    { face: 'top', y0: 1.2, b0: 1.8, b1: 2.6, y1: 3.2, d: 0.7 },
    { face: 'top', y0: 4.4, b0: 5.0, b1: 5.6, y1: 6.2, d: 0.5 },
    { face: 'bottom', y0: 2.6, b0: 3.3, b1: 4.3, y1: 5.0, d: 0.8 },
  ],
};
export const PROFILE_NAMES = { plain: 'Plain', two: '2 grooves', three: '3 grooves' };

export const clone = (o) => JSON.parse(JSON.stringify(o));

export function defaultKey(type) {
  if (type === 'lever') {
    return {
      shaftD: 5.8, shaftL: 42, bitStart: 28, bitLen: 11, bitDrop: 11, bitT: 2.8,
      steps: [0, 2, 1, 3, 0], collar: true, collarPos: 8,
      head: { ...head('wide', 5), neck: 3, stop: 0 },
    };
  }
  const base = {
    L: 29, H: 8.5, T: 2.2,
    tip: { y: 3.8, top: 3.5, bottom: 3 },
    head: head(),
    grooves: clone(PROFILES.two),
    mode: 'pins',
    top: pins([1.2, 2.2, 0.7, 1.8, 1.0]),
    freeTop: null,
  };
  if (type === 'double') {
    Object.assign(base, { L: 32, H: 9, T: 2.4, tip: { y: 4.5, top: 3, bottom: 3 }, symmetric: true });
    base.top = pins([0.6, 1.4, 0.9, 1.6, 0.7, 1.2], 5, 4);
    base.bottom = pins([0.6, 1.4, 0.9, 1.6, 0.7, 1.2], 5, 4);
    base.freeBottom = null;
    base.grooves = clone(PROFILES.plain);
  }
  if (type === 'flat') {
    Object.assign(base, { L: 24, H: 7, T: 1.8, tip: { y: 3.5, top: 2, bottom: 2 }, mode: 'free', grooves: [] });
    base.head = head('mini', 2.4);
    base.freeTop = [[0, 7], [4, 7], [5.5, 5.2], [7, 5.2], [8.5, 7], [11, 6], [12.5, 6], [14, 4.8], [16, 4.8], [18, 7], [22, 7]];
  }
  if (type === 'dimple') {
    Object.assign(base, { L: 31, H: 8.6, T: 3, tip: { y: 4.3, top: 2.5, bottom: 2.5 }, grooves: [], mirrorFaces: true, dimpleFlat: 0.7, dimpleAngle: 90 });
    base.head = head('square', 3.4);
    base.dimples = [6, 10, 14, 18, 22, 26].map((x, i) => ({ face: 'top', x, y: i % 2 ? 5.4 : 3.2, d: [0.7, 0.4, 0.9, 0.5, 0.8, 0.6][i] }));
    delete base.top;
  }
  return base;
}

export function defaultState() {
  const keys = {};
  for (const t of Object.keys(TYPES)) keys[t] = defaultKey(t);
  return {
    version: 1,
    pxPerMm: 96 / 25.4,
    type: 'cylinder',
    keys,
    print: { clearance: 0.1, chamfer: 0.25, testSet: false, leverSplit: true },
  };
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const pinX = (set, i) => set.first + i * set.spacing;

/** Height removed from an edge at position x by a set of pin cuts. */
function pinDepthAt(set, x) {
  const slope = Math.tan(((90 - set.angle / 2) * Math.PI) / 180); // rise per mm of flank
  let depth = 0;
  set.depths.forEach((d, i) => {
    const run = Math.max(0, Math.abs(x - pinX(set, i)) - set.flat / 2);
    depth = Math.max(depth, d - run * slope);
  });
  return depth;
}

/** Cut edge as a polyline [[x, depthFromEdge]] for x in [0, L]. */
function pinPolyline(set, L) {
  const n = Math.ceil(L / 0.05);
  const xs = new Set();
  for (let i = 0; i <= n; i++) xs.add((L * i) / n);
  set.depths.forEach((_, i) => {
    for (const x of [pinX(set, i) - set.flat / 2, pinX(set, i) + set.flat / 2]) if (x > 0 && x < L) xs.add(x);
  });
  const pts = [...xs].sort((a, b) => a - b).map((x) => [x, pinDepthAt(set, x)]);
  // drop collinear samples
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = out[out.length - 1], [bx, by] = pts[i], [cx, cy] = pts[i + 1];
    if (Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) > 1e-7) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Starting points for free-form editing, derived from the current pin cuts. */
export function freeFromPins(set, k, bottom) {
  const end = k.L - (bottom ? k.tip.bottom : k.tip.top);
  const y = (d) => +(bottom ? d : k.H - d).toFixed(2);
  const pts = [[0, y(0)]];
  if (set) {
    set.depths.forEach((_, i) => {
      for (const x of [pinX(set, i) - set.flat / 2, pinX(set, i) + set.flat / 2]) {
        if (x > 0 && x < end) pts.push([+x.toFixed(2), y(pinDepthAt(set, x))]);
      }
    });
  }
  pts.push([+end.toFixed(2), y(set ? pinDepthAt(set, end) : 0)]);
  return pts;
}

function interp(poly, x) {
  if (x <= poly[0][0]) return poly[0][1];
  for (let i = 1; i < poly.length; i++) {
    const [ax, ay] = poly[i - 1], [bx, by] = poly[i];
    if (x <= bx) return bx - ax < 1e-9 ? by : ay + ((by - ay) * (x - ax)) / (bx - ax);
  }
  return poly[poly.length - 1][1];
}

/**
 * Closed blade outline, counter-clockwise.
 * The bitting is intersected with the tip chamfers, so cuts can never poke outside the tip.
 */
export function bladeOutline(type, k) {
  const { L, H, tip } = k;
  const tipY = clamp(tip.y, 0.2, H - 0.2);
  const edge = (bottom) => {
    const flatY = bottom ? 0 : H;
    const len = clamp(bottom ? tip.bottom : tip.top, 0.05, L - 1);
    const cap = [[0, flatY], [L - len, flatY], [L, tipY]];
    let cut = null;
    const hasCuts = !bottom || type === 'double';
    if (hasCuts) {
      const set = bottom ? (k.symmetric ? k.top : k.bottom) : k.top;
      const free = bottom ? (k.symmetric && k.freeTop ? k.freeTop.map(([x, y]) => [x, H - y]) : k.freeBottom) : k.freeTop;
      if (k.mode === 'free' && free) {
        cut = [...free].sort((a, b) => a[0] - b[0]);
        const last = cut[cut.length - 1];
        if (last[0] < L) cut = [...cut, [L, last[1]]];
      } else if (set) {
        cut = pinPolyline(set, L).map(([x, d]) => [x, bottom ? d : H - d]);
      }
    }
    if (!cut) return cap;
    const xs = [...new Set([...cap, ...cut].map((p) => p[0]).filter((x) => x >= 0 && x <= L))].sort((a, b) => a - b);
    const pick = bottom ? Math.max : Math.min;
    const all = [];
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i];
      if (i > 0) { // add the crossing between the two lines, if any
        const p = xs[i - 1];
        const a = interp(cap, p) - interp(cut, p), b = interp(cap, x) - interp(cut, x);
        if (a * b < -1e-12) {
          const m = p + ((x - p) * a) / (a - b);
          all.push([m, interp(cap, m)]);
        }
      }
      all.push([x, pick(interp(cap, x), interp(cut, x))]);
    }
    all[all.length - 1] = [L, tipY];
    return all;
  };
  const bottom = edge(true);
  const top = edge(false).reverse();
  return [...bottom, ...top.slice(1)];
}

/** Groove cross-section in (y, z) for a blade of thickness T. */
export function groovePolygon(g, T) {
  const over = 0.6;
  if (g.face === 'top') {
    return [[g.y0, T + over], [g.y0, T], [g.b0, T - g.d], [g.b1, T - g.d], [g.y1, T], [g.y1, T + over]];
  }
  return [[g.y0, -over], [g.y0, 0], [g.b0, g.d], [g.b1, g.d], [g.y1, 0], [g.y1, -over]];
}

/** Depth of material removed from one face at height y by the grooves. */
function grooveDepthAt(grooves, face, y, T) {
  let depth = 0;
  for (const g of grooves) {
    if (g.face !== face) continue;
    const poly = groovePolygon(g, T);
    const zs = [];
    for (let i = 0; i < poly.length; i++) {
      const [ay, az] = poly[i], [by, bz] = poly[(i + 1) % poly.length];
      if ((ay <= y && by > y) || (by <= y && ay > y)) zs.push(az + ((bz - az) * (y - ay)) / (by - ay));
    }
    if (zs.length) depth = Math.max(depth, face === 'top' ? T - Math.min(...zs) : Math.max(...zs));
  }
  return depth;
}

/** Short printability warnings. */
export function warnings(type, k, print) {
  const out = [];
  const c = print.clearance;
  if (type === 'lever') {
    if (k.bitT - 2 * c < 1.6) out.push('Bit is very thin');
    if (k.shaftD - 2 * c < 4) out.push('Shaft is very thin');
    return out;
  }
  if (k.grooves.length) {
    let web = Infinity;
    for (let y = 0.05; y < k.H; y += 0.05) {
      web = Math.min(web, k.T - 2 * c - grooveDepthAt(k.grooves, 'top', y, k.T) - grooveDepthAt(k.grooves, 'bottom', y, k.T));
    }
    if (web < 0.8) out.push(`Thin wall in profile: ${Math.max(0, web).toFixed(2)} mm`);
  }
  const poly = bladeOutline(type, k);
  let minH = Infinity;
  const crossing = (x) => {
    const ys = [];
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
      if ((ax <= x && bx > x) || (bx <= x && ax > x)) ys.push(ay + ((by - ay) * (x - ax)) / (bx - ax));
    }
    return ys.length ? Math.max(...ys) - Math.min(...ys) : Infinity;
  };
  for (let x = 0.1; x < k.L - Math.max(k.tip.top, k.tip.bottom); x += 0.1) minH = Math.min(minH, crossing(x));
  if (minH < 3.5) out.push(`Weak spot in blade: ${Math.max(0, minH).toFixed(1)} mm`);
  if (type === 'dimple') {
    const deepest = (face) => Math.max(0, ...k.dimples.filter((d) => k.mirrorFaces || d.face === face).map((d) => d.d));
    if (k.T - 2 * c - deepest('top') - (k.mirrorFaces ? 0 : deepest('bottom')) < 0.8) out.push('Dimple leaves a thin wall');
  }
  return out;
}
