// Solid modelling with Manifold. Every result is a watertight mesh lying on z = 0.
import { bladeOutline, groovePolygon, clone } from './model.js';

const SEG = 64;

export function createBuilder(wasm) {
  const { Manifold, CrossSection } = wasm;

  const poly = (pts) => CrossSection.ofPolygons([pts], 'NonZero');
  const rect = (x0, y0, x1, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
  const circle = (x, y, r) => CrossSection.circle(r, SEG).translate([x, y]);
  const round = (x0, y0, x1, y1, r) => {
    const rr = Math.max(0.01, Math.min(r, (x1 - x0) / 2 - 0.01, (y1 - y0) / 2 - 0.01));
    return rect(x0 + rr, y0 + rr, x1 - rr, y1 - rr).offset(rr, 'Round', 2, SEG);
  };
  const slab = (cs, z0, z1) => Manifold.extrude(cs, z1 - z0).translate([0, 0, z0]);

  /** 2D head outline, ending at x = 0. cy is the blade centre line. */
  function headShape(h, cy, neckHalf) {
    const x1 = -h.neck, x0 = x1 - h.len, mid = (x0 + x1) / 2, w = h.width / 2;
    let bow;
    if (h.style === 'round') bow = CrossSection.circle(1, SEG).scale([h.len / 2, w]).translate([mid, cy]);
    else if (h.style === 'square') bow = round(x0, cy - w, x1, cy + w, 4);
    else if (h.style === 'wide') bow = round(x0, cy - w, x1, cy + w, Math.min(h.len, h.width) / 2.4);
    else if (h.style === 'tag') bow = round(x0, cy - w, x1, cy + w, 3);
    else bow = round(x0, cy - w, x1, cy + w, 6);
    const neck = rect(x1 - Math.min(5, h.len / 3), cy - neckHalf, 0, cy + neckHalf);
    // morphological closing fillets the inside corners where cracks would start
    const R = 1.5;
    let shape = bow.add(neck).offset(R, 'Round', 2, SEG).offset(-R, 'Round', 2, SEG);
    shape = shape.intersect(rect(x0 - 5, cy - 100, 0, cy + 100));
    return shape;
  }

  function holeCentre(h, cy) {
    const r = h.holeD / 2;
    return { x: -h.neck - h.len + r + 2.5, y: cy, r };
  }

  /** Chamfer the bottom edges so first-layer squish does not widen the key. */
  function chamferBottom(solid, size) {
    if (size <= 0.001) return solid;
    const base = solid.slice(0.001);
    const outer = base.offset(0.5, 'Miter', 2);
    const steps = 3;
    const cutters = [];
    for (let i = 0; i < steps; i++) {
      const inset = size * (1 - i / steps);
      const ring = outer.subtract(base.offset(-inset, 'Miter', 2));
      const z0 = i === 0 ? -0.1 : (size * i) / steps;
      cutters.push(slab(ring, z0, (size * (i + 1)) / steps));
    }
    return solid.subtract(Manifold.union(cutters));
  }

  function dimpleCutter(k, d, face, c) {
    const half = ((k.dimpleAngle / 2) * Math.PI) / 180;
    const over = 0.6;
    const bottomR = k.dimpleFlat / 2 + c;
    const depth = d.d;
    const topR = bottomR + (depth + over) * Math.tan(half);
    const cone = Manifold.cylinder(depth + over, bottomR, topR, 40);
    // faces move inward by c, and the pin seat moves with them
    if (face === 'top') return cone.translate([d.x, d.y, k.T - c - depth]);
    return cone.mirror([0, 0, 1]).translate([d.x, d.y, c + depth]);
  }

  function blade(type, k, print) {
    const c = print.clearance;
    let outline = poly(bladeOutline(type, k));
    // Clearance: the uncut bottom edge moves up. Bitting heights stay exactly as drawn.
    // short tongue into the head so the two always fuse into one body
    outline = outline.add(rect(-0.05, type === 'double' ? 0.3 : c, 0.01, type === 'double' ? k.H - 0.3 : k.H));
    if (type !== 'double') outline = outline.intersect(rect(-1, c, k.L + 1, k.H + 5));
    let body = slab(outline, c, k.T - c);
    const cutters = [];
    for (const g of k.grooves || []) {
      let cs = poly(groovePolygon(g, k.T));
      if (c > 0) cs = cs.offset(c, 'Miter', 2);
      // extrude along z, then rotate so profile (y, z) runs along x
      cutters.push(
        Manifold.extrude(cs, k.L + 2).rotate([90, 0, 90]).translate([-0.06, 0, 0]),
      );
    }
    if (type === 'dimple') {
      for (const d of k.dimples) {
        if (k.mirrorFaces) {
          cutters.push(dimpleCutter(k, d, 'top', c));
          cutters.push(dimpleCutter(k, { ...d, y: k.H - d.y }, 'bottom', c));
        } else cutters.push(dimpleCutter(k, d, d.face, c));
      }
    }
    if (cutters.length) body = body.subtract(Manifold.union(cutters));
    return body.translate([0, 0, -c]);
  }

  function flatKey(type, k, print, dots = 0) {
    const c = print.clearance;
    const h = k.head;
    const cy = k.H / 2;
    let head2d = headShape(h, cy, k.H / 2 + h.stop);
    const holes = [];
    if (h.hole) { const o = holeCentre(h, cy); holes.push(circle(o.x, o.y, o.r)); }
    for (let i = 0; i < dots; i++) holes.push(circle(-h.neck - 3, cy + (i - (dots - 1) / 2) * 2.6, 0.8));
    for (const o of holes) head2d = head2d.subtract(o);
    const thick = Math.max(h.thick, k.T - 2 * c);
    const solid = Manifold.union([slab(head2d, 0, thick), blade(type, k, print)]);
    return chamferBottom(solid, print.chamfer);
  }

  /** Interior door (lever / BB) key, built around the shaft axis. */
  function leverSolid(k, print, dots = 0) {
    const c = print.clearance;
    const r = k.shaftD / 2 - c;
    const h = k.head;
    const t = k.bitT - 2 * c;
    const alongX = (len, radius, x) => Manifold.cylinder(len, radius, radius, SEG).rotate([0, 90, 0]).translate([x, 0, 0]);
    const parts = [alongX(k.shaftL - 0.8 + 0.5, r, -0.5)];
    parts.push(Manifold.cylinder(0.8, r, Math.max(0.5, r - 0.8), SEG).rotate([0, 90, 0]).translate([k.shaftL - 0.801, 0, 0]));
    if (k.collar) parts.push(alongX(2, r + 1.4, k.collarPos));

    // bit hangs below the axis (negative y); steps are cut from its outer edge
    const n = k.steps.length;
    const w = k.bitLen / n;
    const pts = [[k.bitStart, 0]];
    k.steps.forEach((s, i) => {
      const y = -(k.bitDrop - s);
      pts.push([k.bitStart + i * w, y], [k.bitStart + (i + 1) * w, y]);
    });
    pts.push([k.bitStart + k.bitLen, 0]);
    parts.push(slab(poly(pts), -t / 2, t / 2));

    const headT = Math.max(h.thick, k.shaftD) - 2 * c;
    let head2d = headShape(h, 0, r + 1.2);
    const holes = [];
    if (h.hole) { const o = holeCentre(h, 0); holes.push(circle(o.x, o.y, o.r)); }
    for (let i = 0; i < dots; i++) holes.push(circle(-h.neck - 3, (i - (dots - 1) / 2) * 2.6, 0.8));
    for (const o of holes) head2d = head2d.subtract(o);
    parts.push(slab(head2d, -headT / 2, headT / 2));
    return { solid: Manifold.union(parts), r, headT };
  }

  /** Positions of the 1.75 mm filament pins that align the two halves. */
  function leverPins(k) {
    const h = k.head;
    const x = -h.neck - Math.min(5, h.len / 3);
    const dy = Math.min(h.width / 2 - 4, 6);
    return [[x, dy], [x, -dy], [Math.min(k.bitStart - 5, k.shaftL * 0.4), 0]];
  }

  function leverKey(k, print, dots = 0) {
    const { solid, r, headT } = leverSolid(k, print, dots);
    const big = 400;
    const box = (z0) => Manifold.cube([big, big, big]).translate([-big / 2, -big / 2, z0]);
    if (!print.leverSplit) {
      // one piece: small flat under the shaft for bed adhesion, bit needs slicer supports
      const floor = -(headT / 2);
      const flat = Math.max(floor, -r + 0.5);
      let s = solid.subtract(box(flat - big).intersect(Manifold.cube([k.shaftL + 1, big, big]).translate([0, -big / 2, -big])));
      s = s.translate([0, 0, -s.boundingBox().min[2]]);
      return [s];
    }
    const holes = Manifold.union(leverPins(k).map(([x, y]) =>
      Manifold.cylinder(3.2, 0.98, 0.98, 32).translate([x, y, -1.6])));
    const cut = solid.subtract(holes);
    const a = chamferBottom(cut.intersect(box(0)), print.chamfer);
    // second half is flipped so that its split face also lies on the bed
    const b = chamferBottom(cut.intersect(box(-big)).rotate([180, 0, 0]), print.chamfer);
    return [a, b];
  }

  /** Lay parts out side by side on the bed. */
  function arrange(parts, gap = 4) {
    let y = 0;
    return parts.map((p) => {
      const bb = p.boundingBox();
      const moved = p.translate([-bb.min[0], y - bb.min[1], -bb.min[2]]);
      y += bb.max[1] - bb.min[1] + gap;
      return moved;
    });
  }

  const TEST_CLEARANCES = [0.05, 0.1, 0.15, 0.2];

  function build(type, key, print) {
    const k = clone(key);
    const variants = print.testSet
      ? TEST_CLEARANCES.map((clearance, i) => ({ print: { ...print, clearance }, dots: i + 1 }))
      : [{ print, dots: 0 }];
    const parts = [];
    for (const v of variants) {
      if (type === 'lever') parts.push(...leverKey(k, v.print, v.dots));
      else parts.push(flatKey(type, k, v.print, v.dots));
    }
    const bodies = parts.reduce((n, p) => n + p.decompose().length, 0);
    const solid = Manifold.compose(arrange(parts));
    const bb = solid.boundingBox();
    return {
      mesh: solid.getMesh(),
      status: solid.status(),
      volume: solid.volume(),
      size: [0, 1, 2].map((i) => bb.max[i] - bb.min[i]),
      parts: parts.length,
      bodies,
    };
  }

  return { build };
}

/** Binary STL. */
export function toSTL(mesh) {
  const { triVerts, vertProperties, numProp } = mesh;
  const count = triVerts.length / 3;
  const view = new DataView(new ArrayBuffer(84 + count * 50));
  view.setUint32(80, count, true);
  let o = 84;
  for (let t = 0; t < count; t++) {
    const v = [0, 1, 2].map((j) => {
      const i = triVerts[t * 3 + j] * numProp;
      return [vertProperties[i], vertProperties[i + 1], vertProperties[i + 2]];
    });
    const a = v[1].map((x, i) => x - v[0][i]);
    const b = v[2].map((x, i) => x - v[0][i]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = Math.hypot(...n) || 1;
    for (const x of [...n.map((q) => q / len), ...v.flat()]) { view.setFloat32(o, x, true); o += 4; }
    o += 2;
  }
  return view.buffer;
}
