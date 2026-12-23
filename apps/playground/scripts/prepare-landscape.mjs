// Downloads a public-domain gigapixel painting from Wikimedia Commons and cuts it into
// Deep Zoom tiles under public/landscape/, which the playground serves as its default image.
// Run once: pnpm --filter @annotix/playground prepare:image
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cacheDir = join(root, '.cache');
const outDir = join(root, 'public', 'landscape');
const SOURCE =
  'https://upload.wikimedia.org/wikipedia/commons/f/fc/Pieter_Bruegel_the_Elder_-_The_Tower_of_Babel_%28Vienna%29_-_Google_Art_Project_-_edited.jpg';
const src = join(cacheDir, 'tower-of-babel.jpg');

if (existsSync(join(outDir, 'babel.dzi'))) {
  console.log('already prepared:', outDir);
  process.exit(0);
}
mkdirSync(cacheDir, { recursive: true });
if (!existsSync(src)) {
  console.log('downloading (~213 MB)…');
  const res = await fetch(SOURCE, { headers: { 'User-Agent': 'annotix-playground/0.1' } });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  writeFileSync(src, Buffer.from(await res.arrayBuffer()));
}
console.log('tiling…');
mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
const info = await sharp(src, { limitInputPixels: false })
  .jpeg({ quality: 88, mozjpeg: true })
  .tile({ size: 510, overlap: 1, layout: 'dz' })
  .toFile(join(outDir, 'babel.dz'));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`, info.width, 'x', info.height);
