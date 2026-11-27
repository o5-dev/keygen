// True-scale SVG editor. World units are millimetres, y points up.
import { bladeOutline, groovePolygon, pinX, clamp } from './model.js';

const NS = 'http://www.w3.org/2000/svg';
const snap = (v, step = 0.05) => +(Math.round(v / step) * step).toFixed(3);
const CARD = { w: 85.6, h: 53.98, r: 3.18 }; // ISO/IEC 7810 ID-1

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
}
const points = (pts) => pts.map((p) => `${p[0]},${p[1]}`).join(' ');

export function createEditor(svg, ctx) {
  // ctx: { state(), key(), step(), view, change(), commit(), refreshPanel() }
  let handles = [];
  let selected = null; // handle id
  let drag = null;

  const scale = () => {
    const s = ctx.state();
    return s.pxPerMm * (ctx.step() === 'screen' ? 1 : ctx.view.zoom);
  };

  /* ---------- handle definitions ---------- */

  function shapeHandles(type, k) {
    const hs = [];
    const h = k.head;
    const add = (id, x, y, move) => hs.push({ id, x, y, move });
    if (type === 'lever') {
      add('shaft', k.shaftL, 0, (x) => { k.shaftL = clamp(snap(x), k.bitStart + k.bitLen, 90); });
      add('diam', k.shaftL * 0.5, k.shaftD / 2, (_, y) => { k.shaftD = clamp(snap(y * 2), 3, 12); });
      add('bitStart', k.bitStart, -k.bitDrop / 2, (x) => { k.bitStart = clamp(snap(x), 1, k.shaftL - k.bitLen); });
      add('bitEnd', k.bitStart + k.bitLen, -k.bitDrop / 2, (x) => { k.bitLen = clamp(snap(x - k.bitStart), 3, k.shaftL - k.bitStart); });
      add('bitDrop', k.bitStart + k.bitLen, -k.bitDrop, (_, y) => { k.bitDrop = clamp(snap(-y), k.shaftD / 2 + 2, 25); });
      if (k.collar) add('collar', k.collarPos + 1, k.shaftD / 2 + 1.4, (x) => { k.collarPos = clamp(snap(x - 1), 0, k.shaftL - 5); });
    } else {
      add('tip', k.L, k.tip.y, (x, y) => {
        k.L = clamp(snap(x), 10, 70);
        k.tip.y = clamp(snap(y), 0.2, k.H - 0.2);
      });
      add('height', k.L * 0.3, k.H, (_, y) => {
        k.H = clamp(snap(y), 4, 16);
        k.tip.y = Math.min(k.tip.y, k.H - 0.2);
      });
      add('tipTop', k.L - k.tip.top, k.H, (x) => { k.tip.top = clamp(snap(k.L - x), 0.05, k.L / 2); });
      add('tipBottom', k.L - k.tip.bottom, 0, (x) => { k.tip.bottom = clamp(snap(k.L - x), 0.05, k.L / 2); });
      add('stop', -h.neck / 2, k.H + h.stop, (_, y) => { h.stop = clamp(snap(y - k.H), 0, 5); });
    }
    const cy = type === 'lever' ? 0 : k.H / 2;
    add('headLen', -h.neck - h.len, cy, (x) => { h.len = clamp(snap(-h.neck - x, 0.5), 10, 50); });
    add('headWidth', -h.neck - h.len / 2, cy + h.width / 2, (_, y) => { h.width = clamp(snap((y - cy) * 2, 0.5), 10, 45); });
    return hs;
  }

  function teethHandles(type, k) {
    const hs = [];
    if (type === 'lever') {
      const w = k.bitLen / k.steps.length;
      k.steps.forEach((s, i) => hs.push({
        id: `step${i}`, label: `${i + 1}`, x: k.bitStart + (i + 0.5) * w, y: -(k.bitDrop - s), value: s,
        move: (_, y) => { k.steps[i] = clamp(snap(y + k.bitDrop, 0.05), 0, k.bitDrop - k.shaftD / 2 - 0.5); },
        nudge: (dx, dy) => { k.steps[i] = clamp(snap(k.steps[i] + dy), 0, k.bitDrop - k.shaftD / 2 - 0.5); },
      }));
      return hs;
    }
    if (type === 'dimple') {
      k.dimples.forEach((d, i) => {
        if (!k.mirrorFaces && d.face !== ctx.view.face) return;
        const set = (x, y) => { d.x = clamp(snap(x), 1, k.L - 1); d.y = clamp(snap(y), 0.5, k.H - 0.5); };
        hs.push({ id: `dimple${i}`, dimple: i, x: d.x, y: d.y, move: set, nudge: (dx, dy) => set(d.x + dx, d.y + dy) });
      });
      return hs;
    }
    const edges = type === 'double' ? (k.symmetric ? ['top'] : ['top', 'bottom']) : ['top'];
    for (const edge of edges) {
      const bottom = edge === 'bottom';
      if (k.mode === 'free') {
        const arr = bottom ? k.freeBottom : k.freeTop;
        if (!arr) continue;
        arr.forEach((p, i) => {
          const set = (x, y) => {
            const lo = i ? arr[i - 1][0] : 0, hi = i < arr.length - 1 ? arr[i + 1][0] : k.L;
            p[0] = i === 0 ? 0 : clamp(snap(x), lo, hi);
            p[1] = clamp(snap(y), 0, k.H);
          };
          hs.push({ id: `${edge}-p${i}`, edge, point: i, x: p[0], y: p[1], move: set, nudge: (dx, dy) => set(p[0] + dx, p[1] + dy) });
        });
      } else {
        const s = k[edge];
        s.depths.forEach((d, i) => {
          const setDepth = (v) => { s.depths[i] = clamp(snap(v), 0, k.H - 2); };
          hs.push({
            id: `${edge}-c${i}`, edge, cut: i, label: `${i + 1}`, x: pinX(s, i), y: bottom ? d : k.H - d, value: d,
            move: (_, y) => setDepth(bottom ? y : k.H - y),
            // arrow down = deeper on the top edge
            nudge: (dx, dy) => setDepth(s.depths[i] + (bottom ? dy : -dy)),
          });
        });
      }
    }
    return hs;
  }

  function profileHandles(k) {
    const hs = [];
    k.grooves.forEach((g, i) => {
      const top = g.face === 'top';
      const face = top ? k.T : 0;
      const bz = top ? k.T - g.d : g.d;
      const y = (v) => clamp(snap(v), -1, k.H + 1);
      const depth = (z) => clamp(snap(top ? k.T - z : z), 0.1, k.T - 0.5);
      const add = (id, hx, hy, move) => hs.push({
        id: `g${i}-${id}`, groove: i, x: hx, y: hy, move,
        nudge: (dx, dy) => move(hx + dx, hy + dy),
      });
      // profile is shown end-on: horizontal = thickness (z), vertical = blade height (y)
      add('y0', face, g.y0, (_, v) => { g.y0 = y(v); });
      add('y1', face, g.y1, (_, v) => { g.y1 = y(v); });
      add('b0', bz, g.b0, (z, v) => { g.b0 = y(v); g.d = depth(z); });
      add('b1', bz, g.b1, (z, v) => { g.b1 = y(v); g.d = depth(z); });
    });
    return hs;
  }

  /* ---------- drawing ---------- */

  function headOutline(g, h, cy, neckHalf) {
    const x0 = -h.neck - h.len, w = h.width;
    if (h.style === 'round') el('ellipse', { class: 'part', cx: x0 + h.len / 2, cy, rx: h.len / 2, ry: w / 2 }, g);
    else {
      const r = { square: 4, wide: Math.min(h.len, w) / 2.4, tag: 3, mini: 6 }[h.style];
      el('rect', { class: 'part', x: x0, y: cy - w / 2, width: h.len, height: w, rx: Math.min(r, w / 2, h.len / 2) }, g);
    }
    el('rect', { class: 'part', x: -h.neck - 0.5, y: cy - neckHalf, width: h.neck + 0.5, height: neckHalf * 2 }, g);
    if (h.hole) el('circle', { class: 'cut', cx: x0 + h.holeD / 2 + 2.5, cy, r: h.holeD / 2 }, g);
  }

  function drawKey(g, type, k) {
    if (type === 'lever') {
      headOutline(g, k.head, 0, k.shaftD / 2 + 1.2);
      const r = k.shaftD / 2;
      el('polygon', { class: 'part', points: points([[0, r], [k.shaftL - 0.8, r], [k.shaftL, r - 0.8], [k.shaftL, -r + 0.8], [k.shaftL - 0.8, -r], [0, -r]]) }, g);
      if (k.collar) el('rect', { class: 'part', x: k.collarPos, y: -r - 1.4, width: 2, height: k.shaftD + 2.8 }, g);
      const w = k.bitLen / k.steps.length;
      const pts = [[k.bitStart, -r]];
      k.steps.forEach((s, i) => pts.push([k.bitStart + i * w, -(k.bitDrop - s)], [k.bitStart + (i + 1) * w, -(k.bitDrop - s)]));
      pts.push([k.bitStart + k.bitLen, -r]);
      el('polygon', { class: 'part', points: points(pts) }, g);
      el('line', { class: 'axis', x1: -k.head.neck, y1: 0, x2: k.shaftL + 3, y2: 0 }, g);
      return;
    }
    headOutline(g, k.head, k.H / 2, k.H / 2 + k.head.stop);
    el('polygon', { class: 'part', points: points(bladeOutline(type, k)) }, g);
    for (const gr of k.grooves) {
      for (const y of [gr.y0, gr.y1]) if (y > 0 && y < k.H) el('line', { class: 'axis', x1: 0, y1: y, x2: k.L - k.tip.top, y2: y }, g);
    }
  }

  function render() {
    svg.textContent = '';
    const s = ctx.state(), type = s.type, k = ctx.key(), step = ctx.step();
    const px = scale();
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W) return;
    const profile = step === 'profile';
    const mirror = ctx.view.mirror && !profile && step !== 'screen';
    const sx = mirror ? -px : px;
    const origin = originPx(W, H);
    const g = el('g', { transform: `translate(${origin.x} ${origin.y}) scale(${sx} ${-px})` }, svg);
    handles = [];

    if (step === 'screen') {
      el('rect', { class: 'part', x: -CARD.w / 2, y: -CARD.h / 2, width: CARD.w, height: CARD.h, rx: CARD.r }, g);
      const t = el('text', { x: origin.x, y: origin.y + 4, 'text-anchor': 'middle' }, svg);
      t.textContent = 'Bank card · 85.60 × 53.98 mm';
    } else if (profile) {
      el('rect', { class: 'part', x: 0, y: 0, width: k.T, height: k.H }, g);
      const clip = el('clipPath', { id: 'bladeclip' }, el('defs', {}, svg));
      el('rect', { x: -0.01, y: 0, width: k.T + 0.02, height: k.H }, clip);
      const gg = el('g', { 'clip-path': 'url(#bladeclip)' }, g);
      k.grooves.forEach((gr, i) => {
        const shape = el('polygon', {
          class: `groove${selected?.startsWith(`g${i}-`) || selected === `g${i}` ? ' sel' : ''}`,
          points: points(groovePolygon(gr, k.T).map(([y, z]) => [z, y])),
        }, gg);
        shape.dataset.groove = i;
      });
      handles = profileHandles(k);
    } else {
      drawKey(g, type, k);
      if (step === 'shape') handles = shapeHandles(type, k);
      if (step === 'teeth') {
        handles = teethHandles(type, k);
        if (type === 'dimple') {
          k.dimples.forEach((d, i) => {
            const here = k.mirrorFaces || d.face === ctx.view.face;
            const r = k.dimpleFlat / 2 + d.d * Math.tan(((k.dimpleAngle / 2) * Math.PI) / 180);
            el('circle', { class: `dimple${here ? '' : ' other'}${selected === `dimple${i}` ? ' sel' : ''}`, cx: d.x, cy: d.y, r }, g);
          });
        }
      }
    }

    const toPx = (x, y) => [origin.x + x * sx, origin.y - y * px];
    for (const h of handles) {
      const [cx, cy] = toPx(h.x, h.y);
      const isSel = h.id === selected;
      if (h.dimple === undefined) el('circle', { class: `handle${isSel ? ' sel' : ''}`, cx, cy, r: h.point !== undefined || h.groove !== undefined ? 4 : 5 }, svg);
      if (h.label && (isSel || ctx.view.zoom >= 3)) {
        const dy = h.edge === 'bottom' || type === 'lever' ? 20 : -12;
        const t = el('text', { x: cx, y: cy + dy, 'text-anchor': 'middle' }, svg);
        t.textContent = isSel && h.value !== undefined ? h.value.toFixed(2) : h.label;
      }
    }
    // 10 mm reference bar
    const y = H - 62;
    el('path', { d: `M16 ${y - 4}v8M16 ${y}h${10 * px}M${16 + 10 * px} ${y - 4}v8`, stroke: '#6b7385', fill: 'none' }, svg);
    el('text', { x: 16, y: y - 9 }, svg).textContent = '10 mm';
  }

  function originPx(W, H) {
    const s = ctx.state(), step = ctx.step(), k = ctx.key(), px = scale();
    if (step === 'screen') return { x: W / 2, y: H / 2 };
    if (step === 'profile') return { x: W / 2 - (k.T / 2) * px, y: H / 2 + (k.H / 2) * px };
    const x0 = -k.head.neck - k.head.len;
    const x1 = s.type === 'lever' ? k.shaftL : k.L;
    const cx = (x0 + x1) / 2;
    const cy = s.type === 'lever' ? -2 : k.H / 2;
    // anchored on the view centre captured at the last "center", so dragging never shifts the drawing
    const a = ctx.view.anchor[s.type] || (ctx.view.anchor[s.type] = { cx, cy });
    return { x: W / 2 - a.cx * px * (ctx.view.mirror ? -1 : 1) + ctx.view.pan.x, y: H / 2 + a.cy * px + ctx.view.pan.y };
  }

  /* ---------- input ---------- */

  function world(ev) {
    const r = svg.getBoundingClientRect(), px = scale();
    const o = originPx(r.width, r.height);
    const mirror = ctx.view.mirror && ctx.step() !== 'profile';
    const x = (ev.clientX - r.left - o.x) / (mirror ? -px : px);
    return [x, (o.y - (ev.clientY - r.top)) / px];
  }

  function nearest(wx, wy, radiusPx = 14) {
    let best = null, bd = radiusPx / scale();
    for (const h of handles) {
      const d = Math.hypot(h.x - wx, h.y - wy);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  const select = (id) => { selected = id; render(); ctx.refreshPanel(); };

  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const [wx, wy] = world(ev);
    const h = nearest(wx, wy);
    svg.setPointerCapture(ev.pointerId);
    if (h) {
      drag = { id: h.id, off: [h.x - wx, h.y - wy] };
      select(h.id);
    } else if (ev.target.dataset?.groove !== undefined) {
      const i = +ev.target.dataset.groove;
      drag = { groove: i, y: wy, start: { ...ctx.key().grooves[i] } };
      select(`g${i}`);
    } else if (!['screen', 'profile'].includes(ctx.step())) {
      drag = { pan: [ev.clientX - ctx.view.pan.x, ev.clientY - ctx.view.pan.y] };
      if (selected) select(null);
    }
  });

  svg.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (drag.pan) {
      ctx.view.pan = { x: ev.clientX - drag.pan[0], y: ev.clientY - drag.pan[1] };
      render();
      return;
    }
    const [wx, wy] = world(ev);
    if (drag.groove !== undefined) {
      const g = ctx.key().grooves[drag.groove], d = snap(wy - drag.y);
      for (const f of ['y0', 'y1', 'b0', 'b1']) g[f] = +(drag.start[f] + d).toFixed(3);
    } else {
      const h = handles.find((q) => q.id === drag.id);
      h?.move(wx + drag.off[0], wy + drag.off[1]);
    }
    drag.moved = true;
    ctx.change();
  });

  const end = () => {
    if (drag?.moved) ctx.commit();
    drag = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  // double click on a free-form edge adds a point
  svg.addEventListener('dblclick', (ev) => {
    const k = ctx.key(), type = ctx.state().type;
    if (ctx.step() !== 'teeth' || k.mode !== 'free' || type === 'dimple' || type === 'lever') return;
    const [x, y] = world(ev);
    if (x <= 0 || x >= k.L || nearest(x, y, 8)) return;
    const bottom = type === 'double' && !k.symmetric && y < k.H / 2;
    const arr = bottom ? k.freeBottom : k.freeTop;
    let i = arr.findIndex((p) => p[0] > x);
    if (i < 0) i = arr.length;
    arr.splice(i, 0, [snap(x), clamp(snap(y), 0, k.H)]);
    selected = `${bottom ? 'bottom' : 'top'}-p${i}`;
    ctx.change(); ctx.commit(); ctx.refreshPanel();
  });

  window.addEventListener('keydown', (ev) => {
    if (/INPUT|SELECT|TEXTAREA/.test(ev.target.tagName) || svg.style.display === 'none') return;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[ev.key];
    const h = handles.find((q) => q.id === selected);
    if (!dir || !h?.nudge) return;
    ev.preventDefault();
    const step = ev.shiftKey ? 0.5 : 0.05;
    const mirror = ctx.view.mirror && ctx.step() !== 'profile' ? -1 : 1;
    h.nudge(dir[0] * step * mirror, dir[1] * step);
    ctx.change(); ctx.commit(); ctx.refreshPanel();
  });

  return {
    render,
    get selected() { return selected; },
    select: (id) => { selected = id; },
  };
}
