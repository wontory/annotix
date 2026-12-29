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
const sourceFile = join(cacheDir, 'tower-of-babel.jpg');

if (existsSync(join(outDir, 'babel.dzi'))) {
  console.log('already prepared:', outDir);
  process.exit(0);
}
mkdirSync(cacheDir, { recursive: true });
if (!existsSync(sourceFile)) {
  console.log('downloading (~213 MB)…');
  const response = await fetch(SOURCE, { headers: { 'User-Agent': 'annotix-playground/0.1' } });
  if (!response.ok) throw new Error(`Download failed: ${response.status}.`);
  writeFileSync(sourceFile, Buffer.from(await response.arrayBuffer()));
}
console.log('tiling…');
mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
const info = await sharp(sourceFile, { limitInputPixels: false })
  .jpeg({ quality: 88, mozjpeg: true })
  .tile({ size: 510, overlap: 1, layout: 'dz' })
  .toFile(join(outDir, 'babel.dz'));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s`, info.width, 'x', info.height);
