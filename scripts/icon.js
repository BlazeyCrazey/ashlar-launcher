// Turns icon.svg (and icon-small.svg, up to 32 px) in src/assets into icon.ico and icon.png. Run with: npm run icon
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs/promises';

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const folder = new URL('../src/assets/', import.meta.url);

/** Classic icon bitmap: older Windows components cannot read PNG images below 256 px. */
function bitmap(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4;
  const out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0);
  out.writeInt32LE(size, 4);
  out.writeInt32LE(size * 2, 8); // colours plus mask
  out.writeUInt16LE(1, 12);
  out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4, 20);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const from = (y * size + x) * 4, to = 40 + ((size - 1 - y) * size + x) * 4; // bottom row first
    out.set([rgba[from + 2], rgba[from + 1], rgba[from], rgba[from + 3]], to);
    if (rgba[from + 3] === 0) out[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return out;
}

app.whenReady().then(async () => {
  const [large, small] = await Promise.all(['icon.svg', 'icon-small.svg'].map((name) => fs.readFile(new URL(name, folder), 'utf8')));
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const render = async (size) => {
    const svg = size <= 32 ? small : large;
    const sized = `data:image/svg+xml;base64,${Buffer.from(svg.replace('<svg ', `<svg width="${size}" height="${size}" `)).toString('base64')}`;
    const { png, rgba } = await win.webContents.executeJavaScript(`(async () => {
      const image = new Image(); image.src = ${JSON.stringify(sized)}; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = ${size};
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      return { png: canvas.toDataURL('image/png').split(',')[1], rgba: [...context.getImageData(0, 0, ${size}, ${size}).data] };
    })()`);
    return { png: Buffer.from(png, 'base64'), rgba };
  };
  const images = [];
  for (const size of SIZES) {
    const { png, rgba } = await render(size);
    images.push(size < 256 ? bitmap(size, rgba) : png);
  }

  const header = Buffer.alloc(6 + 16 * SIZES.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(SIZES.length, 4);
  let offset = header.length;
  SIZES.forEach((size, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at); // 0 means 256
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(images[i].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  await fs.writeFile(new URL('icon.ico', folder), Buffer.concat([header, ...images]));
  await fs.writeFile(new URL('icon.png', folder), (await render(512)).png);
}).then(() => app.exit(0), (e) => { console.error(e); app.exit(1); });
