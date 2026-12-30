// Draws a small block landscape. The same scene and seed always give the same picture.
const SCENES = {
  meadow: { sky: ['#8fc7dd', '#dcebd0'], top: '#7fae4a', side: '#7a5a3c', water: '#4f94bd', level: 2, extra: 'tree', leaf: '#4f8438' },
  autumn: { sky: ['#e7a977', '#f6ddb0'], top: '#b99a45', side: '#6f4f38', water: '#4c7f96', level: 2, extra: 'tree', leaf: '#c8642d' },
  desert: { sky: ['#f0b978', '#fbe6b8'], top: '#e2c988', side: '#c39a5c', water: null, level: 0, extra: 'cactus', leaf: '#5b8a45' },
  snow: { sky: ['#7f9fc4', '#dfeaf2'], top: '#eef4f6', side: '#8a94a0', water: '#a3cbe2', level: 2, extra: 'tree', leaf: '#3d6a5a' },
  ocean: { sky: ['#4d8fb8', '#bfe3e4'], top: '#dccb8d', side: '#b39a62', water: '#2f83ad', level: 4, extra: 'tree', leaf: '#5a9a4a' },
  nether: { sky: ['#2b0a10', '#8a2a1c'], top: '#8c3434', side: '#581f24', water: '#f08a24', level: 2, extra: 'crystal', leaf: '#ffc04d' },
  end: { sky: ['#0d0817', '#3a2752'], top: '#dfdfa6', side: '#a9a678', water: null, level: 0, extra: 'pillar', leaf: '#46345f' },
  cave: { sky: ['#0b1216', '#24414a'], top: '#5b6a70', side: '#3c484d', water: '#36b7a8', level: 2, extra: 'crystal', leaf: '#a884e8' },
};
export const SCENE_NAMES = { meadow: 'Meadow', autumn: 'Autumn forest', desert: 'Desert', snow: 'Snowfield', ocean: 'Coast', nether: 'Lava lands', end: 'Void islands', cave: 'Crystal cave' };

const shade = (hex, by) => `rgb(${[1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * by)))).join()})`;

export function drawScene(canvas, { scene = 'meadow', seed = 1 }, { cube = 14, horizon = 0.5 } = {}) {
  const look = SCENES[scene] ?? SCENES.meadow, c = canvas.getContext('2d'), { width: W, height: H } = canvas;
  const hash = (x, y, z = 0) => {
    let n = Math.imul(x + 7919, 374761393) ^ Math.imul(y + 104729, 668265263) ^ Math.imul(z + seed, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2 ** 32;
  };
  const noise = (x, y, z) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
    return (hash(i, j, z) * (1 - s) + hash(i + 1, j, z) * s) * (1 - t) + (hash(i, j + 1, z) * (1 - s) + hash(i + 1, j + 1, z) * s) * t;
  };
  const sky = c.createLinearGradient(0, 0, 0, H * (horizon + 0.25));
  sky.addColorStop(0, look.sky[0]); sky.addColorStop(1, look.sky[1]);
  c.fillStyle = sky; c.fillRect(0, 0, W, H);
  if (['end', 'cave', 'nether'].includes(scene)) for (let i = 0; i < W / 12; i++) { c.fillStyle = `rgba(255,255,255,${hash(i, 1) * 0.5})`; const d = cube / 9; c.fillRect(hash(i, 2) * W, hash(i, 3) * H * horizon, d, d); }
  else { c.fillStyle = 'rgba(255,255,255,.55)'; for (let i = 0; i < 4; i++) { const x = hash(i, 5) * W, y = H * (0.08 + hash(i, 6) * 0.22), w = cube * (3 + hash(i, 7) * 5); c.fillRect(x, y, w, cube * 0.7); c.fillRect(x + cube, y - cube * 0.6, w - cube * 2, cube * 0.7); } }

  const w = cube, h = cube / 2, face = (points, color) => { c.fillStyle = color; c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.fill(); };
  const block = (x, y, depth, top, side, scale = 1) => {
    const w = cube * scale, h = w / 2;
    face([[x - w, y], [x, y + h], [x, y + h + depth], [x - w, y + depth]], shade(side, 0.92));
    face([[x + w, y], [x, y + h], [x, y + h + depth], [x + w, y + depth]], shade(side, 0.68));
    face([[x, y - h], [x + w, y], [x, y + h], [x - w, y]], top);
  };
  const rows = Math.ceil((H * (1 - horizon)) / h) + 14, across = Math.ceil(W / w / 2) + 2, middle = Math.floor(W / 2);
  for (let d = 0; d < rows; d++) for (let a = -across * 2; a <= across * 2; a++) {
    if ((a + d) & 1) continue;
    const gx = (d + a) / 2, gy = (d - a) / 2, x = middle + a * w;
    if (x < -w || x > W + w) continue;
    const land = noise(gx / 7, gy / 7, 1) * 8 + noise(gx / 3, gy / 3, 2) * 2.5 - 1.5;
    const tall = Math.max(0, Math.round(scene === 'end' && land < 3 ? -9 : land)), floor = H * horizon + d * h;
    if (scene === 'end' && land < 3) continue;
    const wet = look.water && tall < look.level, z = wet ? look.level - 0.35 : tall, y = floor - z * cube;
    const bright = 0.93 + hash(gx, gy, 3) * 0.14, fade = 0.86 + 0.14 * Math.min(1, d / 14);
    block(x, y, scene === 'end' ? cube * 2.2 : H, shade(wet ? look.water : look.top, bright * fade), wet ? look.water : look.side);
    if (!wet && z < 40) { // a strip of the surface colour runs over the edge
      face([[x - w, y], [x, y + h], [x, y + h + cube * 0.3], [x - w, y + cube * 0.3]], shade(look.top, 0.8 * fade));
      face([[x + w, y], [x, y + h], [x, y + h + cube * 0.3], [x + w, y + cube * 0.3]], shade(look.top, 0.6 * fade));
    }
    if (wet || hash(gx, gy, 4) > 0.045) continue;
    const up = (n) => y - n * cube;
    if (look.extra === 'tree') { for (let n = 1; n <= 2; n++) block(x, up(n), cube, '#80613f', '#6b4f33'); block(x, up(3.6), cube * 1.4, shade(look.leaf, 1.12), look.leaf, 1.9); block(x, up(4.5), cube * 0.9, shade(look.leaf, 1.2), look.leaf, 1.05); }
    else for (let n = 1; n <= (look.extra === 'pillar' ? 5 : 1 + Math.round(hash(gx, gy, 5) * 2)); n++) block(x, up(n), cube, shade(look.leaf, 1.2), look.leaf);
  }
}

/** A canvas with an instance's landscape, sized for its place in the page. */
export function art(instance, width, height, options) {
  const canvas = document.createElement('canvas'), scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * scale; canvas.height = height * scale;
  canvas.setAttribute('aria-hidden', 'true');
  drawScene(canvas, { scene: instance.scene, seed: instance.seed ?? [...instance.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) }, { ...options, cube: (options?.cube ?? 14) * scale });
  return canvas;
}
