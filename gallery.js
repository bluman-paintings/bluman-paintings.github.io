// Virtual painting gallery — a walkable 3D room built with Three.js.
// Paintings and their texts come from paintings.json; images live in images/.
import * as THREE from './vendor/three.module.min.js';

const $ = (s, root = document) => root.querySelector(s);
const isTouch = matchMedia('(pointer: coarse)').matches;

// ---------- Frame styles ----------
// "none" = bare canvas with white (unpainted) edges; the others are thin floater frames.
const FRAMES = {
  none:  {},
  black: { color: '#1f1d1a', roughness: 0.5, width: 0.018, gap: '#141210' },
  oak:   { color: '#c9a77c', roughness: 0.7, width: 0.02,  gap: '#3a2e22' },
  white: { color: '#f3f1ec', roughness: 0.8, width: 0.02,  gap: '#8c877e' },
};
// Try a style without editing the JSON: add ?frame=oak (or none/black/white) to the URL.
const frameOverride = new URLSearchParams(location.search).get('frame');
let galleryFrame = 'none';

// ---------- Room constants (metres) ----------
const EYE = 1.6;          // eye height and painting centre height
const ROOM_W = 7;         // corridor width
const CEIL = 4;           // ceiling height
const START = 3.4;        // free space before the first paintings
const BACK = 1.5;         // back wall position (z)
const WALK = 2.4, RUN = 4.8;
const WALK_TOUCH = 3.4;       // phones: a bit quicker, the stick is less precise than keys
const PAD = 0.45;         // how close the visitor may get to a wall
const DEFAULT_MEDIUM = 'Acrylic on canvas';
// Second room (works on paper), behind the entrance wall, reached through a doorway.
const R2_D = 6;           // depth of the second room
const R2_W = 5.6;         // width of the second room
const DOOR_W = 2.0, DOOR_H = 2.7;
const A4 = { w: 0.21, h: 0.297 };
let hasRoom2 = false;
const mats = {};

// ---------- Renderer / scene / camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
$('#app').appendChild(renderer.domElement);
const canvas = renderer.domElement;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color('#ece8e1');
const camera = new THREE.PerspectiveCamera(isTouch ? 68 : 60, innerWidth / innerHeight, 0.05, 200);
camera.rotation.order = 'YXZ';

// ---------- Small helpers ----------
const clamp = THREE.MathUtils.clamp;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function canvasTexture(w, h, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  return t;
}

function rng(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

// Light oak planks, running along the corridor (texture v axis).
function woodTexture() {
  const rnd = rng(7);
  const t = canvasTexture(1024, 1024, (g, w, h) => {
    const cols = 6, pw = w / cols;
    for (let c = 0; c < cols; c++) {
      let y = -rnd() * h;
      while (y < h) {
        const len = h * (0.45 + rnd() * 0.5);
        g.fillStyle = `hsl(${30 + rnd() * 6}, ${30 + rnd() * 10}%, ${66 + rnd() * 8}%)`;
        g.fillRect(c * pw, y, pw, len);
        g.lineWidth = 1.2;
        for (let k = 0; k < 9; k++) {
          g.strokeStyle = `rgba(110, 72, 38, ${0.05 + rnd() * 0.07})`;
          const x = c * pw + rnd() * pw;
          g.beginPath();
          g.moveTo(x, y);
          g.bezierCurveTo(x + (rnd() - 0.5) * 10, y + len * 0.33, x + (rnd() - 0.5) * 10, y + len * 0.66, x + (rnd() - 0.5) * 6, y + len);
          g.stroke();
        }
        g.fillStyle = 'rgba(70, 45, 20, 0.28)';
        g.fillRect(c * pw, y, pw, 2);
        y += len;
      }
      g.fillStyle = 'rgba(70, 45, 20, 0.3)';
      g.fillRect(c * pw, 0, 2, h);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Soft radial glow used for the "spotlight pool" on the wall.
// Drawn pixel by pixel with a smooth falloff and a little grain, so the faint
// pool doesn't show as stepped rings (banding) on phone screens.
const glowTexture = canvasTexture(512, 512, (g, w, h) => {
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - w / 2 + 0.5, y - h / 2 + 0.5) / (w / 2);
      const t = Math.max(0, 1 - r);
      const a = t * t * (3 - 2 * t) * (0.55 + 0.45 * t);          // smooth to 0 at the rim
      const v = Math.min(255, Math.max(0, a * 255 + (Math.random() - 0.5) * 3));
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = v;
    }
  }
  g.putImageData(img, 0, 0);
});

// Blurred rectangle used as a fake drop shadow behind each painting.
const shadowTexture = canvasTexture(256, 256, (g, w, h) => {
  g.filter = 'blur(14px)';
  g.fillStyle = '#000';
  g.fillRect(40, 40, w - 80, h - 80);
});

const FONT = 'Archivo, "Helvetica Neue", Arial, sans-serif';
const INK = '#111111', CORAL = '#ff4a2b', COBALT = '#2a46ff';

// Wall label: number, title, medium and size, in the site's grotesk.
function labelTexture(p, num) {
  return canvasTexture(1024, 512, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#8a8984';
    g.font = `500 44px ${FONT}`;
    g.fillText(String(num), 56, 120);
    g.fillStyle = INK;
    g.font = `600 72px ${FONT}`;
    let title = p.title || 'Untitled';
    while (g.measureText(title).width > w - 112 && title.length > 4) title = title.slice(0, -2).trimEnd() + '…';
    g.fillText(title, 56, 270);
    g.fillStyle = '#6f6e6a';
    g.font = `500 44px ${FONT}`;
    const line2 = [p.year, p.medium || DEFAULT_MEDIUM].filter(Boolean).join(', ');
    g.fillText(line2, 56, 360);
    if (p.size) g.fillText(p.size, 56, 428);
  });
}

// Discreet title lettered on the wall near the entrance.
function titleTexture(meta, _palette, count) {
  return canvasTexture(2048, 1024, (g) => {
    g.fillStyle = INK;
    g.font = `600 150px ${FONT}`;
    g.fillText(meta.title || 'Gallery', 70, 300);
    // The same flat colour band as on the welcome screen (same widths and order).
    const x0 = 76, x1 = 1900, top = 360, bh = 190;
    if (_palette.length) {
      const rnd = rng(3);
      const flex = _palette.map(() => { const f = 1 + Math.floor(rnd() * 3); rnd(); return f; });
      const unit = (x1 - x0) / flex.reduce((a, b) => a + b, 0);
      let x = x0;
      _palette.forEach((c, i) => {
        g.fillStyle = c;
        g.fillRect(x, top, unit * flex[i] + 0.8, bh);
        x += unit * flex[i];
      });
    }
    g.fillStyle = INK;
    g.fillRect(x0, top + bh, x1 - x0, 5);
  });
}

// A few vivid, distinct colours from a painting (for the colour bands and swatches).
function paletteOf(image, n = 3) {
  const c = document.createElement('canvas');
  c.width = 24; c.height = 30;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const px = [];
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    px.push({ r, g: gg, b, s: mx ? (mx - mn) / mx : 0, v: mx });
  }
  const dist = (a, b) => (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2;
  const score = (q) => q.s ** 1.6 * q.v;
  const pool = px.filter((q) => q.v > 70).sort((a, b) => score(b) - score(a)).slice(0, Math.ceil(px.length * 0.4));
  const out = [pool[0] || px[0]];
  while (out.length < n && pool.length) {
    out.push(pool.reduce((best, q) => {
      const dq = Math.min(...out.map((o) => dist(o, q)));
      return dq > best.d ? { q, d: dq } : best;
    }, { q: pool[0], d: -1 }).q);
  }
  return out.map((q) => `rgb(${q.r},${q.g},${q.b})`);
}

function drawSpaced(g, text, x, y, spacing) {
  for (const ch of text) {
    g.fillText(ch, x, y);
    x += g.measureText(ch).width + spacing;
  }
}

// "80 × 60 cm" → metres. Uses the image's proportions so nothing is ever stretched;
// the longest side of the painting is matched to the longest number given.
function physicalSize(p, aspect) {
  let long = null;
  const m = String(p.size || '').match(/(\d+(?:[.,]\d+)?)\s*[×xX*]\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|in|")?/);
  if (m) {
    const unit = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254 }[m[3] || 'cm'];
    long = Math.max(parseFloat(m[1].replace(',', '.')), parseFloat(m[2].replace(',', '.'))) * unit;
  }
  long = clamp(long || 0.9, 0.25, 2.6);
  return aspect >= 1 ? { w: long, h: long / aspect } : { w: long * aspect, h: long };
}

// ---------- UI references ----------
const overlay = $('#overlay');
const enterBtn = $('#enter');
const panel = $('#panel');
const hoverEl = $('#hover');
const touchHint = $('#touch-hint');

$('#help').innerHTML = isTouch
  ? 'Left joystick to walk · right joystick to look around<br>(or drag anywhere) · tap a painting to see it up close'
  : 'Walk with <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>Z</kbd><kbd>Q</kbd><kbd>S</kbd><kbd>D</kbd> or the arrow keys · look with the mouse<br>' +
    'Hold <kbd>Shift</kbd> to walk faster · click a painting to see it up close · <kbd>Esc</kbd> to pause';

// ---------- State ----------
let state = 'intro';        // intro | walking | paused | viewing
let items = [];             // placed paintings
let pickables = [];
let floorMesh;
let roomLength = 10;
let current = -1;
let yaw = 0.3, pitch = 0;
const velocity = new THREE.Vector3();
const keys = new Set();
let tween = null;
const viewOffset = { x: 0, y: 0, tx: 0, ty: 0 };

// Size the big welcome title so it spans the full width.
function fitTitle() {
  const h1 = $('#g-title');
  const word = h1.dataset.word || (h1.dataset.word = h1.textContent.trim());
  // Tall screens (phones): stack the name on two lines so it fills the space.
  const stack = innerWidth / innerHeight < 0.8 && word.length > 3;
  const cut = Math.ceil(word.length / 2);
  h1.innerHTML = stack ? `${word.slice(0, cut)}<br>${word.slice(cut)}` : word;
  h1.style.fontSize = '100px';
  const avail = h1.parentElement.clientWidth - parseFloat(getComputedStyle(h1.parentElement).paddingLeft) * 2;
  const size = 100 * avail / h1.scrollWidth;
  h1.style.fontSize = `${Math.min(size, innerHeight * (stack ? 0.3 : 0.5))}px`;
}

// Colour bars on the welcome screen (grey while loading, then the paintings' own colours).
function drawBars(colors) {
  const el = $('#bars');
  const rnd = rng(3);
  if (el.children.length !== colors.length) {
    el.innerHTML = '';
    colors.forEach(() => {
      const b = document.createElement('i');
      b.style.flex = String(1 + Math.floor(rnd() * 3));
      rnd(); // keeps the widths in step with the entrance wall band
      el.appendChild(b);
    });
  }
  colors.forEach((c, i) => (el.children[i].style.backgroundColor = c));
}

// ---------- Build the gallery ----------
async function init() {
  const data = await fetch('paintings.json', { cache: 'no-cache' }).then((r) => r.json());
  const meta = data.gallery || {};
  if (meta.frame) galleryFrame = meta.frame;
  const list = (data.paintings || []).filter((p) => p && p.file);

  document.title = [meta.title, meta.subtitle].filter(Boolean).join(' — ') || 'Gallery';
  $('#g-title').textContent = meta.title || 'Gallery';
  delete $('#g-title').dataset.word;
  $('#g-subtitle').textContent = meta.subtitle || '';
  $('#g-artist').textContent = meta.artist || '';
  const paper = data.paper && Array.isArray(data.paper.walls) ? data.paper : null;
  const paperFiles = paper ? paper.walls.flatMap((w) => w.files || []) : [];
  $('#g-count').textContent = paperFiles.length
    ? `${list.length} paintings · ${paperFiles.length} works on paper`
    : `${list.length} works`;
  drawBars(Array.from({ length: 26 }, () => '#e2e1dc'));


  // Make sure the web fonts are ready before drawing labels into textures.
  try {
    await Promise.all([
      document.fonts.load('900 100px Archivo'),
      document.fonts.load('700 72px Archivo'),
      document.fonts.load('500 44px Archivo'),
    ]);
  } catch { /* fall back to system fonts */ }

  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => {
    enterBtn.textContent = `Loading ${loaded} / ${total}`;
  };
  const loader = new THREE.TextureLoader(manager);
  const load = (file) =>
    loader.loadAsync('images/' + encodeURI(file)).catch(() => {
      console.warn(`Could not load images/${file}, skipping it.`);
      return null;
    });
  const [textures, paperTextures] = await Promise.all([
    Promise.all(list.map((p) => load(p.file))),
    Promise.all(paperFiles.map(load)),
  ]);

  items = [];
  list.forEach((p, i) => {
    const tex = textures[i];
    if (!tex) return;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const aspect = tex.image.width / tex.image.height;
    let colors = [];
    try { colors = paletteOf(tex.image); } catch { /* ignore */ }
    items.push({ p, tex, colors, ...physicalSize(p, aspect) });
  });

  // All the paintings' colours, ordered by hue so they read as one rhythmic band.
  const hue = (c) => {
    const [r, g, b] = c.match(/\d+/g).map(Number);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn || 1;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return ((h * 60) + 360 + 20) % 360; // start the wheel just before red
  };
  const palette = items.flatMap((it) => it.colors).sort((a, b) => hue(a) - hue(b));
  if (palette.length) drawBars(palette);
  hasRoom2 = paperFiles.length > 0;
  buildRoom(meta, palette);
  if (hasRoom2) buildPaperRoom(paper, paperTextures);
  items.forEach((it, i) => (it.index = i));

  camera.position.set(0.9, EYE, 0.6);
  enterBtn.disabled = false;
  enterBtn.textContent = 'Enter the gallery';
}

function buildRoom(meta, palette = []) {
  const n = items.length;
  const endItem = n > 2 ? items[n - 1] : null; // the last painting always faces you at the end of the hall
  const side = endItem ? items.slice(0, -1) : items;
  const maxW = Math.max(1, ...side.map((i) => i.w));
  const spacing = Math.max(3.6, maxW + 2);
  const slots = Math.ceil(side.length / 2);
  roomLength = START + slots * spacing + (endItem ? 4.5 : 2);
  const L = roomLength;
  const depth = L + BACK;
  const midZ = (BACK - L) / 2;

  // Materials
  const wallMat = new THREE.MeshStandardMaterial({ color: '#f4f2ed', roughness: 0.95, dithering: true });
  const ceilMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#dedad3', roughness: 1, dithering: true });
  const floorTex = woodTexture();
  floorTex.repeat.set(ROOM_W / 1.2, depth / 2.4);
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0 });
  const baseMat = new THREE.MeshStandardMaterial({ color: '#d8d3c9', roughness: 0.8 });
  Object.assign(mats, { wallMat, ceilMat, floorMat, baseMat });

  // Floor + ceiling
  floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_W, depth), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(0, 0, midZ);
  floorMesh.userData.floor = true;
  scene.add(floorMesh);

  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(ROOM_W, depth), ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(0, CEIL, midZ);
  scene.add(ceil);

  // Walls: [width, x, z, rotationY]
  const walls = [
    [depth, -ROOM_W / 2, midZ, Math.PI / 2],
    [depth, ROOM_W / 2, midZ, -Math.PI / 2],
    [ROOM_W, 0, -L, 0],
    ...(hasRoom2 ? [] : [[ROOM_W, 0, BACK, Math.PI]]),
  ];
  for (const [w, x, z, ry] of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, CEIL), wallMat);
    wall.position.set(x, CEIL / 2, z);
    wall.rotation.y = ry;
    scene.add(wall);
    pickables.push(wall);
    // baseboard
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, 0.02), baseMat);
    base.position.set(x, 0.045, z);
    base.rotation.y = ry;
    base.translateZ(0.01);
    scene.add(base);
  }
  pickables.push(floorMesh);

  // Lighting: soft sky light + a row of ceiling lights down the middle.
  scene.add(new THREE.HemisphereLight('#ffffff', '#c9b79c', 1.5));
  const lampMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  for (let z = 0; z > -L; z -= 4.5) {
    const light = new THREE.PointLight('#fff4e6', 9, 0, 2);
    light.position.set(0, CEIL - 0.3, z - 1);
    scene.add(light);
    const panelLamp = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 2.2), lampMat);
    panelLamp.rotation.x = Math.PI / 2;
    panelLamp.position.set(0, CEIL - 0.005, z - 1);
    scene.add(panelLamp);
  }

  // Title on the left wall near the entrance
  const title = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 1.2),
    new THREE.MeshBasicMaterial({ map: titleTexture(meta, palette, items.length), transparent: true, toneMapped: false })
  );
  title.position.set(-ROOM_W / 2 + 0.004, 1.85, -1.6);
  title.rotation.y = Math.PI / 2;
  scene.add(title);

  // Hang the paintings
  items.forEach((it, i) => (it.num = i + 1));
  side.forEach((it, i) => {
    const left = i % 2 === 0;
    const k = Math.floor(i / 2);
    const z = -(START + k * spacing + spacing / 2);
    const x = left ? -ROOM_W / 2 : ROOM_W / 2;
    hang(it, new THREE.Vector3(x, 0, z), left ? Math.PI / 2 : -Math.PI / 2);
  });
  if (endItem) hang(endItem, new THREE.Vector3(0, 0, -L), 0);

  // JSON order = walking order (left, right, left, … then the end wall), so "Next" follows the room.
  items.forEach((it, i) => (it.index = i));
}

// Shared material for the unpainted canvas sides: off-white gesso with a subtle linen weave.
let edgeMatCache;
function canvasEdgeMaterial() {
  if (edgeMatCache) return edgeMatCache;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f2efe8';
  g.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 64; i += 2) {
    g.fillStyle = `rgba(120,110,95,${0.05 + Math.random() * 0.04})`;
    g.fillRect(i, 0, 1, 64);
    g.fillStyle = `rgba(120,110,95,${0.04 + Math.random() * 0.04})`;
    g.fillRect(0, i, 64, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  edgeMatCache = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55 });
  return edgeMatCache;
}

function hang(it, wallPoint, rotY) {
  const { w, h, p } = it;
  const centerY = Math.max(EYE, h / 2 + 0.45);
  const group = new THREE.Group();
  group.position.set(wallPoint.x, centerY, wallPoint.z);
  group.rotation.y = rotY;
  scene.add(group);

  const canvasDepth = 0.035;

  // Fake drop shadow
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(w * 1.25 + 0.12, h * 1.25 + 0.12),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, opacity: 0.28, depthWrite: false })
  );
  shadow.position.set(0.015, -0.035, 0.003);
  group.add(shadow);

  // Warm light pool from the track spot
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.max(w, h) * 2.4 + 0.8, Math.max(w, h) * 2.4 + 0.8),
    new THREE.MeshBasicMaterial({
      map: glowTexture, color: '#ffe3bd', transparent: true, opacity: 0.16, dithering: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  pool.position.set(0, 0.12, 0.002);
  group.add(pool);

  // Canvas: a shallow box with the photo on the front face (unlit, so colours stay true).
  // The sides are bare primed canvas (white gesso with a faint weave), like an unpainted edge.
  const geo = new THREE.BoxGeometry(w, h, canvasDepth);
  const frontMat = new THREE.MeshBasicMaterial({ map: it.tex, toneMapped: false, color: new THREE.Color(0.97, 0.97, 0.97) });
  const edgeMat = canvasEdgeMaterial();
  const box = new THREE.Mesh(geo, [edgeMat, edgeMat, edgeMat, edgeMat, frontMat, edgeMat]);
  box.position.z = canvasDepth / 2 + 0.008;
  box.userData.item = it;
  group.add(box);
  pickables.push(box);

  // Frame: per painting ("frame" in paintings.json), else the gallery default.
  const style = FRAMES[frameOverride || p.frame || galleryFrame] || FRAMES.none;
  if (style.color) {
    const frameMat = new THREE.MeshStandardMaterial({ color: style.color, roughness: style.roughness });
    const gap = 0.008, fw = style.width, fd = canvasDepth + 0.012;
    const outerW = w + 2 * (gap + fw), outerH = h + 2 * (gap + fw);
    const bars = [
      [outerW, fw, 0, h / 2 + gap + fw / 2],
      [outerW, fw, 0, -(h / 2 + gap + fw / 2)],
      [fw, h + 2 * gap, -(w / 2 + gap + fw / 2), 0],
      [fw, h + 2 * gap, w / 2 + gap + fw / 2, 0],
    ];
    for (const [bw, bh, bx, by] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, fd), frameMat);
      bar.position.set(bx, by, fd / 2);
      group.add(bar);
    }
    // shadowy backing visible through the gap between canvas and frame
    const backing = new THREE.Mesh(new THREE.PlaneGeometry(outerW, outerH), new THREE.MeshBasicMaterial({ color: style.gap }));
    backing.position.z = 0.004;
    group.add(backing);
  }

  // Ceiling track spot pointing at the painting
  const spot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.045, 0.16, 20),
    new THREE.MeshStandardMaterial({ color: '#4a4744', roughness: 0.5, metalness: 0.2 })
  );
  spot.position.set(0, CEIL - centerY - 0.12, 1.1);
  spot.rotation.x = -0.75;
  group.add(spot);

  // Wall label
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.26, 0.13),
    new THREE.MeshBasicMaterial({ map: labelTexture(p, it.num), toneMapped: false })
  );
  label.position.set(w / 2 + 0.3, EYE - 0.28 - centerY, 0.006);
  group.add(label);

  // Where it hangs and which way it faces (for the camera glide)
  group.updateMatrixWorld(true);
  it.center = group.localToWorld(new THREE.Vector3(0, 0, canvasDepth));
  it.normal = new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion);
}

// ---------- Second room: works on paper, hung in grids ----------
function textPlate(lines, w = 1024, h = 256) {
  return canvasTexture(w, h, (g) => {
    g.clearRect(0, 0, w, h);
    g.textAlign = 'center';
    lines.forEach(([text, font, color, y]) => { g.font = font; g.fillStyle = color; g.fillText(text, w / 2, y); });
  });
}

function buildPaperRoom(paper, textures) {
  const z0 = BACK, z1 = BACK + R2_D, midZ = (z0 + z1) / 2;
  const { wallMat, ceilMat, floorMat, baseMat } = mats;
  const T = 0.2; // thickness of the wall between the rooms

  // Floor + ceiling
  const floorTex = floorMat.map.clone();
  floorTex.needsUpdate = true;
  floorTex.repeat.set(R2_W / 1.2, R2_D / 2.4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(R2_W, R2_D), floorMat.clone());
  floor.material.map = floorTex;
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, midZ);
  floor.userData.floor = true;
  scene.add(floor);
  pickables.push(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(R2_W, R2_D), ceilMat);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.set(0, CEIL, midZ);
  scene.add(ceil);

  // Outer walls of room 2
  const walls = [
    [R2_D, -R2_W / 2, midZ, Math.PI / 2],
    [R2_D, R2_W / 2, midZ, -Math.PI / 2],
    [R2_W, 0, z1, Math.PI],
  ];
  for (const [w, x, z, ry] of walls) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, CEIL), wallMat);
    wall.position.set(x, CEIL / 2, z);
    wall.rotation.y = ry;
    scene.add(wall);
    pickables.push(wall);
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, 0.02), baseMat);
    base.position.set(x, 0.045, z);
    base.rotation.y = ry;
    base.translateZ(0.01);
    scene.add(base);
  }

  // The wall between the rooms, with a doorway in the middle
  const sideW = (ROOM_W - DOOR_W) / 2;
  const blocks = [
    [sideW, CEIL, -(DOOR_W / 2 + sideW / 2), CEIL / 2],
    [sideW, CEIL, DOOR_W / 2 + sideW / 2, CEIL / 2],
    [DOOR_W, CEIL - DOOR_H, 0, (DOOR_H + CEIL) / 2],
  ];
  for (const [w, h, x, y] of blocks) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, T), wallMat);
    b.position.set(x, y, z0);
    scene.add(b);
    pickables.push(b);
    if (y === CEIL / 2) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.09, T + 0.04), baseMat);
      base.position.set(x, 0.045, z0);
      scene.add(base);
    }
  }
  // Small sign above the doorway, on both sides
  const sign = textPlate([['Works on paper', `500 92px ${FONT}`, '#4a4946', 150]]);
  for (const [z, ry] of [[z0 - T / 2 - 0.003, Math.PI], [z0 + T / 2 + 0.003, 0]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.3), new THREE.MeshBasicMaterial({ map: sign, transparent: true, toneMapped: false }));
    m.position.set(0, DOOR_H + 0.28, z);
    m.rotation.y = ry;
    scene.add(m);
  }

  // Lights
  const lampMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  for (const z of [z0 + 1.8, z0 + 4.4]) {
    const light = new THREE.PointLight('#fff4e6', 9, 0, 2);
    light.position.set(0, CEIL - 0.3, z);
    scene.add(light);
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 2.2), lampMat);
    lamp.rotation.x = Math.PI / 2;
    lamp.position.set(0, CEIL - 0.005, z);
    scene.add(lamp);
  }

  // Grids
  const where = {
    far: { p: new THREE.Vector3(0, 0, z1), ry: Math.PI, maxD: R2_D - 1 },
    left: { p: new THREE.Vector3(R2_W / 2, 0, midZ), ry: -Math.PI / 2, maxD: R2_W - 2 * PAD },
    right: { p: new THREE.Vector3(-R2_W / 2, 0, midZ), ry: Math.PI / 2, maxD: R2_W - 2 * PAD },
  };
  let k = 0;
  for (const wall of paper.walls) {
    const files = wall.files || [];
    const texs = textures.slice(k, k + files.length);
    k += files.length;
    const at = where[wall.wall] || where.far;
    const cols = wall.cols || Math.ceil(Math.sqrt(files.length));
    const rows = wall.rows || Math.ceil(files.length / cols);
    hangGrid(files, texs, rows, cols, at, paper);
  }
}

function hangGrid(files, texs, rows, cols, at, paper) {
  const gx = 0.05, gy = 0.06;
  const gw = cols * A4.w + (cols - 1) * gx, gh = rows * A4.h + (rows - 1) * gy;
  const centerY = Math.max(EYE, gh / 2 + 0.7);
  const group = new THREE.Group();
  group.position.set(at.p.x, centerY, at.p.z);
  group.rotation.y = at.ry;
  scene.add(group);

  // One soft pool of light and a few track spots for the whole grid
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(gw * 1.25 + 0.7, gh * 1.25 + 0.7),
    new THREE.MeshBasicMaterial({ map: glowTexture, color: '#fff1e0', transparent: true, opacity: 0.08, dithering: true, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  pool.position.set(0, 0.1, 0.002);
  group.add(pool);
  const spotMat = new THREE.MeshStandardMaterial({ color: '#4a4744', roughness: 0.5, metalness: 0.2 });
  const nSpots = Math.max(2, Math.round(gw / 1.1));
  for (let i = 0; i < nSpots; i++) {
    const spot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.16, 20), spotMat);
    spot.position.set((i - (nSpots - 1) / 2) * (gw / nSpots), CEIL - centerY - 0.12, 1.1);
    spot.rotation.x = -0.75;
    group.add(spot);
  }

  const edgeMat = new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.9, emissive: '#ffffff', emissiveIntensity: 0.35 });
  const depth = 0.004;
  files.forEach((file, i) => {
    const tex = texs[i];
    if (!tex) return;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    const r = Math.floor(i / cols), c = i % cols;
    const x = -gw / 2 + A4.w / 2 + c * (A4.w + gx);
    const y = gh / 2 - A4.h / 2 - r * (A4.h + gy);

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(A4.w * 1.3 + 0.04, A4.h * 1.3 + 0.04),
      new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, opacity: 0.22, depthWrite: false })
    );
    shadow.position.set(x + 0.006, y - 0.012, 0.003);
    group.add(shadow);

    const front = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color(0.97, 0.97, 0.97) });
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(A4.w, A4.h, depth), [edgeMat, edgeMat, edgeMat, edgeMat, front, edgeMat]);
    sheet.position.set(x, y, 0.012);
    group.add(sheet);

    const it = {
      p: { file, title: 'Untitled', medium: paper.medium || 'Acrylic on paper', size: paper.size || '21 × 29.7 cm' },
      tex, colors: [], w: A4.w, h: A4.h, minD: 0.75, maxD: at.maxD, paper: true,
    };
    sheet.userData.item = it;
    pickables.push(sheet);
    group.updateMatrixWorld(true);
    it.center = group.localToWorld(new THREE.Vector3(x, y, 0.014));
    it.normal = new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion);
    items.push(it);
  });

  // One discreet label for the wall
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.26, 0.13),
    new THREE.MeshBasicMaterial({ map: labelTexture({ title: paper.title || 'Works on paper', medium: paper.medium, size: `${files.length} × A4` }, ''), toneMapped: false })
  );
  label.position.set(gw / 2 + 0.3, EYE - 0.28 - centerY, 0.006);
  group.add(label);
}

// ---------- Movement ----------
// Keep the visitor inside the rooms. With a second room, the only way through the
// wall at z = BACK is the doorway; "from" is where they are coming from.
function clampToRoom(v, from = camera.position) {
  v.z = clamp(v.z, -roomLength + PAD, hasRoom2 ? BACK + R2_D - PAD : BACK - PAD);
  const halfW = hasRoom2 && v.z > BACK ? R2_W / 2 : ROOM_W / 2;
  v.x = clamp(v.x, -halfW + PAD, halfW - PAD);
  if (hasRoom2) {
    const lane = DOOR_W / 2 - 0.3;
    const sideFrom = from.z < BACK, sideTo = v.z < BACK;
    if (sideFrom !== sideTo) {
      // Crossing the wall: only allowed through the doorway.
      const t = (BACK - from.z) / (v.z - from.z || 1e-6);
      const xCross = from.x + (v.x - from.x) * t;
      if (Math.abs(xCross) > lane) v.z = sideFrom ? BACK - PAD : BACK + PAD;
    }
    // The wall (plus a margin) blocks z in (BACK - PAD, BACK + PAD), except in the doorway lane.
    if (Math.abs(v.z - BACK) < PAD && Math.abs(v.x) > lane) {
      const fromInDoor = Math.abs(from.z - BACK) < PAD && Math.abs(from.x) <= lane + 1e-6;
      if (fromInDoor) v.x = clamp(v.x, -lane, lane);        // sliding sideways inside the doorway
      else v.z = from.z < BACK ? BACK - PAD : BACK + PAD;   // walking into the wall: stop at it
    }
  }
  return v;
}

const sideOf = (v) => (hasRoom2 && v.z > BACK ? 2 : 1);


function updateMovement(dt) {
  const k = (c) => (keys.has(c) ? 1 : 0);
  // Right stick: turn at a speed proportional to how far it is pushed.
  yaw -= lookStick.x * Math.abs(lookStick.x) * 2.2 * dt;
  pitch = clamp(pitch + lookStick.y * Math.abs(lookStick.y) * 1.4 * dt, -1.2, 1.2);
  let f = k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown') + joy.y;
  let s = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft') + joy.x;
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN : isTouch ? WALK_TOUCH : WALK;
  const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const want = fwd.multiplyScalar(f).add(right.multiplyScalar(s));
  if (want.lengthSq() > 1) want.normalize();
  want.multiplyScalar(speed);
  velocity.lerp(want, 1 - Math.exp(-10 * dt));
  const from = camera.position.clone();
  camera.position.addScaledVector(velocity, dt);
  clampToRoom(camera.position, from);
  // After looking closely at a small work the eye may be higher or lower: drift back.
  camera.position.y += (EYE - camera.position.y) * (1 - Math.exp(-4 * dt));
}

function glideTo(pos, toYaw, toPitch, dur, done) {
  velocity.set(0, 0, 0);
  tween = {
    t: 0, dur,
    p0: camera.position.clone(), p1: pos.clone(),
    y0: yaw, y1: yaw + wrapAngle(toYaw - yaw),
    q0: pitch, q1: toPitch, done,
  };
}

function stepTween(dt) {
  tween.t = Math.min(1, tween.t + dt / tween.dur);
  const e = ease(tween.t);
  camera.position.lerpVectors(tween.p0, tween.p1, e);
  yaw = tween.y0 + (tween.y1 - tween.y0) * e;
  pitch = tween.q0 + (tween.q1 - tween.q0) * e;
  if (tween.t >= 1) {
    const done = tween.done;
    tween = null;
    done && done();
  }
}

function walkTo(point) {
  const target = clampToRoom(point.clone());
  target.y = EYE;
  const dist = target.distanceTo(camera.position);
  glideTo(target, yaw, pitch, clamp(dist / 3, 0.4, 2.5));
}

// ---------- Viewing a painting ----------
function isNarrow() {
  return innerWidth <= 720;
}

function openPainting(index) {
  const it = items[index];
  if (!it) return;
  current = index;
  state = 'viewing';
  if (document.pointerLockElement) document.exitPointerLock();
  document.body.classList.remove('aiming');

  const { p } = it;
  const group = groupOf(it);
  $('.count .n', panel).textContent = `${it.paper ? 'Paper' : 'Painting'} ${group.indexOf(it) + 1}`;
  $('.count .of', panel).textContent = `/ ${group.length}`;
  $('.swatch', panel).innerHTML = (it.colors || []).map((c) => `<i style="background:${c}"></i>`).join('');
  $('.title', panel).textContent = p.title || 'Untitled';
  $('.meta', panel).textContent = [p.year, p.medium || DEFAULT_MEDIUM, p.size].filter(Boolean).join(' · ');
  $('.desc', panel).textContent = p.description || '';
  $('.desc', panel).style.display = p.description ? '' : 'none';
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');

  // Frame the painting in the part of the screen the panel doesn't cover.
  const W = innerWidth, H = innerHeight;
  let fracX = 1, fracY = 1;
  if (isNarrow()) {
    const sheet = Math.min(panel.offsetHeight, H * 0.46);
    fracY = (H - sheet) / H;
    viewOffset.tx = 0; viewOffset.ty = sheet / 2;
  } else {
    const pw = panel.offsetWidth;
    fracX = (W - pw) / W;
    viewOffset.tx = pw / 2; viewOffset.ty = 0;
  }
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const hm = it.h + 0.45, wm = it.w + 0.5;
  let d = Math.max(hm / (2 * tan * fracY), wm / (2 * tan * camera.aspect * fracX));
  d = clamp(d, it.minD || 1.1, it.maxD || (it.normal.z > 0.5 ? roomLength - 1 : ROOM_W - 2 * PAD));

  const pos = it.center.clone().addScaledVector(it.normal, d);
  pos.y = it.paper ? clamp(it.center.y, 1.1, 2.2) : EYE;
  const dir = it.center.clone().sub(pos);
  const toYaw = Math.atan2(-dir.x, -dir.z);
  const toPitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
  if (sideOf(pos) !== sideOf(camera.position)) {
    // Walk through the doorway rather than through the wall.
    const goingIn = sideOf(pos) === 2;
    const door = new THREE.Vector3(0, EYE, BACK + (goingIn ? -0.6 : 0.6));
    const after = new THREE.Vector3(0, EYE, BACK + (goingIn ? 0.8 : -0.8));
    const doorYaw = goingIn ? Math.PI : 0;
    glideTo(door, doorYaw, 0, clamp(camera.position.distanceTo(door) / 3.5, 0.5, 2.5), () =>
      glideTo(after, doorYaw, 0, 0.45, () => glideTo(pos, toYaw, toPitch, clamp(after.distanceTo(pos) / 3.5, 0.6, 1.6)))
    );
  } else {
    glideTo(pos, toYaw, toPitch, 1.3);
  }
}

function closePainting(resume) {
  if (state !== 'viewing') return;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  viewOffset.tx = 0; viewOffset.ty = 0;
  current = -1;
  if (isTouch) {
    state = 'walking';
  } else if (resume) {
    state = 'walking';
    lockPointer();
  } else {
    pause();
  }
}

// Previous / Next stay within the same collection: paintings on canvas, or works on paper.
const groupOf = (it) => items.filter((o) => !!o.paper === !!it.paper);
function step(dir) {
  const it = items[current];
  if (!it) return;
  const group = groupOf(it);
  const k = group.indexOf(it);
  openPainting(group[(k + dir + group.length) % group.length].index);
}

$('.close', panel).addEventListener('click', () => closePainting(true));
$('.prev', panel).addEventListener('click', () => step(-1));
$('.next', panel).addEventListener('click', () => step(1));

// ---------- Overlay / pointer lock ----------
function lockPointer() {
  if (isTouch) return;
  try {
    const r = canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  } catch { /* ignore */ }
}

function pause() {
  state = 'paused';
  overlay.classList.add('paused');
  overlay.classList.remove('hidden');
  enterBtn.textContent = 'Continue';
}

enterBtn.addEventListener('click', () => {
  overlay.classList.add('hidden');
  state = 'walking';
  lockPointer();
  if (isTouch) {
    if (!(hintDone.moved && hintDone.looked)) touchHint.classList.remove('gone');
    setTimeout(() => touchHint.classList.add('gone'), 15000);
  }
});

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  document.body.classList.toggle('locked', locked);
  if (!locked) document.body.classList.remove('aiming');
  if (!locked && state === 'walking') pause();
});

// ---------- Picking ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(cx, cy) {
  ndc.set((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster.intersectObjects(pickables, false)[0] || null;
}

function handlePick(hit) {
  if (!hit) return;
  const it = hit.object.userData.item;
  if (it) {
    if (state === 'viewing' && it.index === current) return;
    openPainting(it.index);
  } else if (state === 'viewing') {
    closePainting(true);
  } else if (hit.object.userData.floor && !isTouch) {
    walkTo(hit.point);
  }
}

// ---------- Mouse & keyboard ----------
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas || tween) return;
  yaw -= e.movementX * 0.0022;
  pitch = clamp(pitch - e.movementY * 0.0022, -1.2, 1.2);
});

canvas.addEventListener('click', (e) => {
  if (isTouch) return;
  const locked = document.pointerLockElement === canvas;
  if (state === 'walking' && !locked) return lockPointer();
  if (state === 'walking') return handlePick(pick(innerWidth / 2, innerHeight / 2));
  if (state === 'viewing') {
    const hit = pick(e.clientX, e.clientY);
    if (hit && hit.object.userData.item) handlePick(hit);
    else closePainting(true);
  }
});

addEventListener('keydown', (e) => {
  if (state === 'viewing') {
    if (e.code === 'ArrowRight') step(1);
    else if (e.code === 'ArrowLeft') step(-1);
    else if (e.code === 'Escape') closePainting(false);
    return;
  }
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// ---------- Touch: left stick walks, right stick looks (or drag anywhere), tap a painting ----------
const JOY_R = 46; // how far the knob can travel (px)
const hintDone = { moved: false, looked: false };
function checkHint() {
  if (hintDone.moved && hintDone.looked) touchHint.classList.add('gone');
}

// Two on-screen sticks: left walks, right turns the view. They are their own
// elements; pointer events cover real fingers and the mouse in the browser's
// mobile-preview mode alike.
function makeStick(el, onMove) {
  const knob = $('.knob', el);
  const st = { id: null, x: 0, y: 0, ox: 0, oy: 0 };
  el.addEventListener('pointerdown', (e) => {
    if (state !== 'walking') return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    Object.assign(st, { id: e.pointerId, ox: r.left + r.width / 2, oy: r.top + r.height / 2 });
    el.classList.add('active');
    move(e);
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === st.id) move(e); });
  el.addEventListener('pointerup', (e) => { if (e.pointerId === st.id) st.release(); });
  el.addEventListener('pointercancel', (e) => { if (e.pointerId === st.id) st.release(); });
  function move(e) {
    let dx = e.clientX - st.ox, dy = e.clientY - st.oy;
    const len = Math.hypot(dx, dy);
    if (len > JOY_R) { dx *= JOY_R / len; dy *= JOY_R / len; }
    // small dead zone so a resting thumb doesn't drift
    const nx = dx / JOY_R, ny = -dy / JOY_R;
    const mag = Math.hypot(nx, ny);
    const k = mag < 0.15 ? 0 : (mag - 0.15) / 0.85 / mag;
    st.x = nx * k;
    st.y = ny * k;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    if (mag > 0.3) onMove();
  }
  st.release = () => {
    Object.assign(st, { id: null, x: 0, y: 0 });
    knob.style.transform = '';
    el.classList.remove('active');
  };
  return st;
}

const joy = makeStick($('#joystick'), () => { hintDone.moved = true; checkHint(); });
const lookStick = makeStick($('#lookstick'), () => { hintDone.looked = true; checkHint(); });
function releaseSticks() {
  if (joy.id !== null) joy.release();
  if (lookStick.id !== null) lookStick.release();
}

// Look around by dragging on the scene; a quick tap opens a painting.
const lookTouch = { id: null, x: 0, y: 0 };
const taps = new Map();

canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    taps.set(t.identifier, { x: t.clientX, y: t.clientY, time: performance.now() });
    if (lookTouch.id === null) Object.assign(lookTouch, { id: t.identifier, x: t.clientX, y: t.clientY });
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  e.preventDefault();
  for (const t of e.changedTouches) {
    if (t.identifier !== lookTouch.id) continue;
    if (state === 'walking' && !tween) {
      yaw += (t.clientX - lookTouch.x) * 0.005;
      pitch = clamp(pitch + (t.clientY - lookTouch.y) * 0.005, -1.2, 1.2);
      hintDone.looked = true; checkHint();
    }
    lookTouch.x = t.clientX;
    lookTouch.y = t.clientY;
  }
}, { passive: false });

function endTouch(e) {
  for (const t of e.changedTouches) {
    if (t.identifier === lookTouch.id) lookTouch.id = null;
    const start = taps.get(t.identifier);
    taps.delete(t.identifier);
    if (start && performance.now() - start.time < 350 && Math.hypot(t.clientX - start.x, t.clientY - start.y) < 12) {
      if (state === 'walking' || state === 'viewing') handlePick(pick(t.clientX, t.clientY));
    }
  }
}
canvas.addEventListener('touchend', endTouch);
canvas.addEventListener('touchcancel', endTouch);

// ---------- Resize ----------
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  renderer.setSize(innerWidth, innerHeight);
  applyViewOffset();
});

function applyViewOffset() {
  if (Math.abs(viewOffset.x) < 0.5 && Math.abs(viewOffset.y) < 0.5) camera.clearViewOffset();
  else camera.setViewOffset(innerWidth, innerHeight, viewOffset.x, viewOffset.y, innerWidth, innerHeight);
  camera.updateProjectionMatrix();
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
let hoverFrame = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);

  if (tween) stepTween(dt);
  else if (state === 'walking') updateMovement(dt);
  else if (state === 'intro') yaw = 0.3 + Math.sin(performance.now() / 4000) * 0.12;

  camera.rotation.set(pitch, yaw, 0);
  document.body.classList.toggle('show-joy', isTouch && state === 'walking');
  if (state !== 'walking') releaseSticks();

  // Smoothly slide the framing when the info panel opens/closes.
  const a = 1 - Math.exp(-7 * dt);
  if (viewOffset.x !== viewOffset.tx || viewOffset.y !== viewOffset.ty) {
    viewOffset.x += (viewOffset.tx - viewOffset.x) * a;
    viewOffset.y += (viewOffset.ty - viewOffset.y) * a;
    if (Math.abs(viewOffset.tx - viewOffset.x) < 0.3) viewOffset.x = viewOffset.tx;
    if (Math.abs(viewOffset.ty - viewOffset.y) < 0.3) viewOffset.y = viewOffset.ty;
    applyViewOffset();
  }

  // Desktop: show "click to view" when the crosshair rests on a painting.
  if (document.pointerLockElement === canvas && state === 'walking' && ++hoverFrame % 6 === 0) {
    const hit = pick(innerWidth / 2, innerHeight / 2);
    const it = hit && hit.distance < 9 && hit.object.userData.item;
    document.body.classList.toggle('aiming', !!it);
    if (it) hoverEl.textContent = 'Click to view';
  }

  renderer.render(scene, camera);
});

init().catch((err) => {
  console.error(err);
  enterBtn.textContent = 'Could not load the gallery';
});

// Handy from the browser console: gallery.open(0), gallery.close()
window.gallery = { open: openPainting, close: () => closePainting(true), place: (x, z, y = 0, p = 0) => { camera.position.set(x, EYE, z); yaw = y; pitch = p; }, pos: () => camera.position.toArray().map((v) => +v.toFixed(2)), state: () => state };
