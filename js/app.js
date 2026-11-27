import { TYPES, HEADS, PROFILES, PROFILE_NAMES, defaultState, defaultKey, headSize, freeFromPins, warnings, clone, clamp } from './model.js';
import { createEditor } from './editor.js';
import { createBuilder, toSTL } from './geometry.js';

const STORE = 'keyform.v1';
const $ = (s) => document.querySelector(s);

/** Merge saved data over defaults so a damaged or old file cannot break the app. */
function merge(base, data) {
  if (Array.isArray(base) || base === null) return data === undefined ? base : data;
  if (typeof base !== 'object') return typeof data === typeof base && (typeof data !== 'number' || Number.isFinite(data)) ? data : base;
  const out = { ...base };
  if (data && typeof data === 'object') for (const key of Object.keys(base)) out[key] = merge(base[key], data[key]);
  return out;
}
function sanitize(data) {
  const s = merge(defaultState(), data);
  if (!TYPES[s.type]) s.type = 'cylinder';
  s.pxPerMm = clamp(s.pxPerMm, 2, 20);
  return s;
}

let state;
try { state = sanitize(JSON.parse(localStorage.getItem(STORE))); } catch { state = defaultState(); }

const STEPS = [['screen', 'Screen'], ['shape', 'Outline'], ['teeth', 'Teeth'], ['profile', 'Profile'], ['export', '3D']];
let step = 'screen';
const view = { zoom: 1, mirror: false, face: 'top', pan: { x: 0, y: 0 }, anchor: {} };
let result = null;   // last generated model
let history = [JSON.stringify(state)];

const key = () => state.keys[state.type];
const hasProfile = () => state.type !== 'lever';

const editor = createEditor($('#canvas'), {
  state: () => state, key, step: () => step, view,
  change: () => { result = null; editor.render(); refreshLive(); },
  commit,
  refreshPanel: () => renderPanel(),
});

function persist() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage unavailable */ }
}
function commit() {
  const snap = JSON.stringify(state);
  if (snap !== history[history.length - 1]) {
    history.push(snap);
    if (history.length > 100) history.shift();
  }
  persist();
  $('#undo').disabled = history.length < 2;
}
function undo() {
  if (history.length < 2) return;
  history.pop();
  state = JSON.parse(history[history.length - 1]);
  result = null;
  persist();
  $('#undo').disabled = history.length < 2;
  renderAll();
}
function update(fn) {
  fn();
  result = null;
  commit();
  renderAll();
}

/* ---------- panel widgets ---------- */

function h(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== false && k !== undefined));
  return e;
}
const group = (title, ...kids) => h('div', { className: 'group' }, title && h('h3', { textContent: title }), ...kids);
const row = (label, control) => h('label', { className: 'row' }, h('span', { textContent: label }), control);
function num(label, obj, prop, min, max, stepSize = 0.05, after) {
  const input = h('input', { type: 'number', min, max, step: stepSize, value: +(+obj[prop]).toFixed(3) });
  input.addEventListener('change', () => {
    const v = parseFloat(input.value);
    if (!Number.isFinite(v)) { renderPanel(); return; }
    update(() => { obj[prop] = clamp(v, min, max); after?.(); });
  });
  return row(label, input);
}
function check(label, obj, prop, after) {
  const input = h('input', { type: 'checkbox', checked: !!obj[prop] });
  input.addEventListener('change', () => update(() => { obj[prop] = input.checked; after?.(); }));
  return row(label, input);
}
function choose(label, options, value, onPick) {
  const sel = h('select', {}, ...Object.entries(options).map(([v, t]) => h('option', { value: v, textContent: t })));
  sel.value = value;
  sel.addEventListener('change', () => onPick(sel.value));
  return row(label, sel);
}
const btn = (text, onclick, extra = {}) => h('button', { textContent: text, onclick, ...extra });

const warnBox = h('div', { className: 'warn' });
function refreshLive() {
  const list = warnings(state.type, key(), state.print);
  warnBox.replaceChildren(...list.map((t) => h('div', { textContent: t })));
  warnBox.hidden = !list.length || step === 'screen';
}

/* ---------- panels per step ---------- */

const typeGroup = () => group('', choose('Key type', TYPES, state.type, (v) => {
  editor.select(null);
  view.pan = { x: 0, y: 0 };
  update(() => { state.type = v; });
}));

function screenPanel() {
  const slider = h('input', { type: 'range', min: 2, max: 12, step: 0.005, value: state.pxPerMm });
  const set = (v) => { state.pxPerMm = clamp(v, 2, 20); slider.value = state.pxPerMm; persist(); editor.render(); };
  slider.addEventListener('input', () => set(+slider.value));
  slider.addEventListener('change', commit);
  return [
    group('Match the card', slider, h('div', { className: 'btns' },
      btn('−', () => { set(state.pxPerMm - 0.01); commit(); }, { title: 'Smaller' }),
      btn('+', () => { set(state.pxPerMm + 0.01); commit(); }, { title: 'Larger' }))),
    typeGroup(),
    btn('Next', () => go('shape'), { className: 'primary' }),
  ];
}

function headGroup() {
  const hd = key().head;
  return group('Head',
    choose('Style', HEADS, hd.style, (v) => update(() => Object.assign(hd, { style: v }, headSize(v)))),
    num('Length', hd, 'len', 10, 50, 0.5),
    num('Width', hd, 'width', 10, 45, 0.5),
    num('Thickness', hd, 'thick', 1.5, 8, 0.2),
    num('Neck', hd, 'neck', 1.5, 10, 0.5),
    check('Ring hole', hd, 'hole'),
    hd.hole && num('Hole ⌀', hd, 'holeD', 2, 9, 0.5));
}

function shapePanel() {
  const k = key();
  const dims = state.type === 'lever'
    ? group('Shaft and bit',
      num('Shaft length', k, 'shaftL', 20, 90, 0.1, () => {
        k.bitLen = Math.min(k.bitLen, k.shaftL - 1);
        k.bitStart = Math.min(k.bitStart, k.shaftL - k.bitLen);
      }),
      num('Shaft ⌀', k, 'shaftD', 3, 12, 0.1),
      num('Bit position', k, 'bitStart', 1, k.shaftL - k.bitLen, 0.1),
      num('Bit length', k, 'bitLen', 3, k.shaftL - k.bitStart, 0.1),
      num('Axis to bit edge', k, 'bitDrop', 5, 25, 0.1),
      num('Bit thickness', k, 'bitT', 1.5, 6, 0.05),
      check('Collar', k, 'collar'),
      k.collar && num('Collar position', k, 'collarPos', 0, k.shaftL - 5, 0.5))
    : group('Blade',
      num('Length', k, 'L', 10, 70, 0.05),
      num('Height', k, 'H', 4, 16, 0.05, () => { k.tip.y = Math.min(k.tip.y, k.H - 0.2); }),
      num('Thickness', k, 'T', 1, 4.5, 0.05),
      num('Tip point height', k.tip, 'y', 0.2, k.H - 0.2),
      num('Tip top', k.tip, 'top', 0.05, k.L / 2),
      num('Tip bottom', k.tip, 'bottom', 0.05, k.L / 2),
      num('Shoulder stop', k.head, 'stop', 0, 5, 0.1));
  return [
    typeGroup(), dims, headGroup(), warnBox,
    btn('Reset this key', () => { if (confirm('Reset this key type to defaults?')) update(() => { state.keys[state.type] = defaultKey(state.type); }); }),
    btn('Next', () => go('teeth'), { className: 'primary' }),
  ];
}

function pinGroup(title, set) {
  const k = key();
  const resize = (d) => update(() => {
    if (d > 0 && set.depths.length < 12) set.depths.push(set.depths[set.depths.length - 1] ?? 1);
    if (d < 0 && set.depths.length > 1) set.depths.pop();
  });
  return group(title,
    h('div', { className: 'row' }, h('span', { textContent: `Cuts: ${set.depths.length}` }),
      h('span', { className: 'btns' }, btn('−', () => resize(-1), { title: 'Remove cut' }), btn('+', () => resize(1), { title: 'Add cut' }))),
    num('First cut', set, 'first', 0.5, k.L, 0.05),
    num('Spacing', set, 'spacing', 1, 10, 0.05),
    num('Flat width', set, 'flat', 0, 3, 0.05),
    num('Cut angle °', set, 'angle', 60, 140, 1),
    ...set.depths.map((_, i) => num(`Depth ${i + 1}`, set.depths, i, 0, k.H - 2, 0.05)));
}

function teethPanel() {
  const k = key();
  const out = [];
  const sel = editor.selected;
  if (state.type === 'lever') {
    const resize = (d) => update(() => {
      if (d > 0 && k.steps.length < 10) k.steps.push(0);
      if (d < 0 && k.steps.length > 1) k.steps.pop();
    });
    out.push(group('Bit steps',
      h('div', { className: 'btns' }, btn('Remove', () => resize(-1)), btn('Add', () => resize(1))),
      ...k.steps.map((_, i) => num(`Step ${i + 1}`, k.steps, i, 0, k.bitDrop - k.shaftD / 2 - 0.5, 0.05))));
  } else if (state.type === 'dimple') {
    const i = sel?.startsWith('dimple') ? +sel.slice(6) : -1;
    const d = k.dimples[i];
    out.push(group('Dimples',
      check('Same on both faces', k, 'mirrorFaces'),
      !k.mirrorFaces && choose('Editing face', { top: 'Top', bottom: 'Bottom' }, view.face, (v) => { view.face = v; editor.select(null); renderAll(); }),
      h('div', { className: 'btns' },
        btn('Add', () => update(() => {
          k.dimples.push({ face: view.face, x: +(k.L / 2).toFixed(2), y: +(k.H / 2).toFixed(2), d: 0.6 });
          editor.select(`dimple${k.dimples.length - 1}`);
        })),
        btn('Remove', () => update(() => { k.dimples.splice(i, 1); editor.select(null); }), { disabled: !d }))));
    if (d) out.push(group(`Dimple ${i + 1}`,
      num('From shoulder', d, 'x', 1, k.L - 1),
      num('From bottom', d, 'y', 0.5, k.H - 0.5),
      num('Depth', d, 'd', 0.1, k.T - 0.8)));
    out.push(group('All dimples', num('Tip flat ⌀', k, 'dimpleFlat', 0.1, 2, 0.05), num('Angle °', k, 'dimpleAngle', 60, 140, 1)));
  } else {
    const dbl = state.type === 'double';
    const seedFree = () => {
      k.freeTop = freeFromPins(k.top, k, false);
      if (dbl) k.freeBottom = freeFromPins(k.symmetric ? k.top : k.bottom, k, true);
    };
    if (state.type !== 'flat') {
      out.push(group('', choose('Editing', { pins: 'Pin cuts', free: 'Free shape' }, k.mode, (v) => update(() => {
        k.mode = v;
        editor.select(null);
        if (v === 'free' && !k.freeTop) seedFree();
      })),
      dbl && check('Mirror both edges', k, 'symmetric', () => {
        editor.select(null);
        if (!k.symmetric) {
          k.bottom = clone(k.top);
          if (k.freeTop) k.freeBottom = k.freeTop.map(([x, y]) => [x, +(k.H - y).toFixed(2)]);
        }
      })));
    }
    if (k.mode === 'free') {
      const m = sel?.match(/^(top|bottom)-p(\d+)$/);
      const arr = m && (m[1] === 'top' ? k.freeTop : k.freeBottom);
      const p = arr?.[+m[2]];
      if (p || state.type !== 'flat') out.push(group('Points',
        p && num('From shoulder', p, 0, 0, k.L),
        p && num('Height', p, 1, 0, k.H),
        p && btn('Delete point', () => update(() => { arr.splice(+m[2], 1); editor.select(null); }), { disabled: arr.length <= 2 }),
        state.type !== 'flat' && btn('Copy from pin cuts', () => update(() => { seedFree(); editor.select(null); }))));
    } else {
      out.push(pinGroup(dbl && !k.symmetric ? 'Top edge' : 'Cuts', k.top));
      if (dbl && !k.symmetric) out.push(pinGroup('Bottom edge', k.bottom));
    }
  }
  return [...out, warnBox, btn('Next', () => go(hasProfile() ? 'profile' : 'export'), { className: 'primary' })];
}

function profilePanel() {
  const k = key();
  const m = editor.selected?.match(/^g(\d+)/);
  const i = m ? +m[1] : -1;
  const g = k.grooves[i];
  const add = (face) => update(() => {
    const c = k.H / 2;
    k.grooves.push({ face, y0: c - 1.1, b0: c - 0.5, b1: c + 0.5, y1: c + 1.1, d: 0.6 });
    editor.select(`g${k.grooves.length - 1}`);
  });
  return [
    group('View from the tip',
      choose('Preset', { '': '—', ...PROFILE_NAMES }, '', (v) => v && update(() => { k.grooves = clone(PROFILES[v]); editor.select(null); })),
      num('Blade thickness', k, 'T', 1, 4.5, 0.05),
      num('Blade height', k, 'H', 4, 16, 0.05, () => { k.tip.y = Math.min(k.tip.y, k.H - 0.2); }),
      h('div', { className: 'btns' }, btn('+ Left', () => add('bottom')), btn('+ Right', () => add('top')))),
    g && group(`Groove ${i + 1} · ${g.face === 'top' ? 'right' : 'left'}`,
      num('Opening from', g, 'y0', -1, k.H + 1),
      num('Opening to', g, 'y1', -1, k.H + 1),
      num('Floor from', g, 'b0', -1, k.H + 1),
      num('Floor to', g, 'b1', -1, k.H + 1),
      num('Depth', g, 'd', 0.1, k.T - 0.5),
      btn('Delete groove', () => update(() => { k.grooves.splice(i, 1); editor.select(null); }))),
    warnBox,
    btn('Next', () => go('export'), { className: 'primary' }),
  ];
}

let builderPromise = null;
let preview = null;
let busy = false;
let message = '';

function getBuilder() {
  builderPromise ??= import('../vendor/manifold/manifold.js')
    .then((m) => m.default())
    .then((wasm) => { wasm.setup(); return createBuilder(wasm); })
    .catch((e) => { builderPromise = null; throw e; });
  return builderPromise;
}

async function generate() {
  busy = true; message = ''; renderAll();
  try {
    const builder = await getBuilder();
    const built = builder.build(state.type, key(), state.print);
    if (built.status !== 'NoError' || !(built.volume > 0)) throw new Error('Invalid shape');
    if (!preview) preview = (await import('./preview.js')).createPreview($('#preview'));
    result = built;
  } catch (e) {
    console.error(e);
    result = null;
    message = 'Could not generate the model. Check the dimensions.';
  }
  busy = false;
  renderAll();
  if (result && step === 'export') preview.show(result.mesh);
}

function download(data, name, mime) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportPanel() {
  const p = state.print;
  return [
    typeGroup(),
    group('Print fit',
      num('Clearance', p, 'clearance', 0, 0.4, 0.01),
      num('Bottom chamfer', p, 'chamfer', 0, 0.6, 0.05),
      check('Test set (4 fits)', p, 'testSet'),
      p.testSet && h('div', { className: 'info', textContent: '1–4 dots = 0.05 · 0.10 · 0.15 · 0.20 mm' }),
      state.type === 'lever' && check('Split in two halves', p, 'leverSplit'),
      state.type === 'lever' && h('div', { className: 'info', textContent: p.leverSplit ? 'Glue; align with 3 × 3 mm pieces of 1.75 filament.' : 'Needs supports under the bit.' })),
    group('Print settings',
      h('div', { className: 'info', textContent: 'Flat as exported · PETG or PA · 0.12 mm layers · 100 % infill · 4 walls' })),
    warnBox,
    message && h('div', { className: 'warn', textContent: message }),
    btn(busy ? 'Generating…' : 'Generate', generate, { className: 'primary', disabled: busy }),
    result && group('',
      h('div', { className: 'info', textContent: `${result.size.map((v) => v.toFixed(1)).join(' × ')} mm` }),
      result.bodies !== result.parts && h('div', { className: 'warn', textContent: 'Some pieces are detached. Check teeth and profile.' }),
      btn('Download STL', () => download(toSTL(result.mesh), `key-${state.type}${p.testSet ? '-test' : ''}.stl`, 'model/stl'), { className: 'primary' })),
  ];
}

const PANELS = { screen: screenPanel, shape: shapePanel, teeth: teethPanel, profile: profilePanel, export: exportPanel };
const HINTS = {
  screen: 'Hold a bank card on the screen and match its size',
  shape: 'Lay the key on the screen · drag the dots',
  teeth: 'Drag the cuts · arrows = 0.05 mm',
  profile: 'Drag the grooves and corners',
  export: '',
};

function renderPanel() {
  const panel = $('#panel');
  const top = panel.scrollTop;
  panel.replaceChildren(...PANELS[step]().filter(Boolean));
  panel.scrollTop = top;
  refreshLive();
}

function renderAll() {
  if (step === 'profile' && !hasProfile()) step = 'teeth';
  $('#steps').replaceChildren(...STEPS.filter(([id]) => id !== 'profile' || hasProfile())
    .map(([id, name]) => btn(name, () => go(id), { className: id === step ? 'on' : '' })));
  const show3d = step === 'export' && !!result;
  $('#preview').hidden = !show3d;
  $('#canvas').style.display = show3d ? 'none' : '';
  $('#viewbar').hidden = step === 'export' || step === 'screen';
  $('#zoom').replaceChildren(...[1, 2, 4, 8].map((z) => btn(z === 1 ? '1:1' : `${z}×`, () => { view.zoom = z; view.pan = { x: 0, y: 0 }; renderAll(); }, { className: view.zoom === z ? 'on' : '' })));
  $('#mirror').className = view.mirror ? 'on' : '';
  $('#mirror').hidden = step === 'profile';
  $('#hint').textContent = step === 'teeth' && key().mode === 'free' && !['lever', 'dimple'].includes(state.type)
    ? 'Drag points · double-click adds one'
    : step === 'teeth' && state.type === 'dimple' ? 'Drag dimples · select one to set its depth' : HINTS[step];
  renderPanel();
  editor.render();
}

function setLock(on) {
  $('#stage').classList.toggle('locked', on);
  $('#lock').className = on ? 'on' : '';
  $('#lock').textContent = on ? 'Unlock' : 'Lock';
}

function go(id) {
  step = id;
  editor.select(null);
  view.pan = { x: 0, y: 0 };
  setLock(false);
  // true scale for laying the key on the glass, magnified for fine work
  view.zoom = id === 'teeth' ? 4 : id === 'profile' ? 8 : 1;
  renderAll();
  if (id === 'export' && result) preview.show(result.mesh);
}

$('#mirror').onclick = () => { view.mirror = !view.mirror; view.pan = { x: 0, y: 0 }; renderAll(); };
$('#center').onclick = () => { view.pan = { x: 0, y: 0 }; delete view.anchor[state.type]; editor.render(); };
$('#lock').onclick = () => setLock(!$('#stage').classList.contains('locked'));
$('#undo').onclick = undo;
$('#undo').disabled = true;
$('#save').onclick = () => download(JSON.stringify(state, null, 2), `key-design-${state.type}.json`, 'application/json');
$('#open').onclick = () => $('#file').click();
$('#file').onchange = async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data?.version !== 1) throw new Error('Unknown file');
    const next = sanitize(data);
    warnings(next.type, next.keys[next.type], next.print); // throws on malformed geometry
    editor.select(null);
    view.anchor = {};
    update(() => { state = next; });
  } catch { alert('This is not a Keyform design file.'); }
};
window.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && ev.target.tagName !== 'INPUT') { ev.preventDefault(); undo(); }
});
new ResizeObserver(() => editor.render()).observe($('#stage'));
renderAll();
