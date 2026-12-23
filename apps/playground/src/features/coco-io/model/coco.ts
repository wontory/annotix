import {
  type Annotation,
  type BBoxShape,
  ellipseRing,
  type KeypointsShape,
  MaskData,
  type PolygonShape,
  type Rect,
  type Shape,
  shapeArea,
} from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { CLASSES, classColor, isPrediction } from '@/entities/annotation';
import type { History } from '@/shared/lib';

/**
 * COCO import/export, written as an app would: annotix only draws, the format is yours.
 * Standard fields carry what COCO can express (bbox, polygons, RLE masks, keypoints);
 * what it can't (rotated boxes, ellipses, polylines, our ids) rides along in `attributes`,
 * so a round trip through this app is lossless and other tools still read the rest.
 */

interface CocoRle {
  size: [number, number];
  counts: number[];
}
interface CocoAnnotation {
  id: number;
  image_id: number;
  category_id: number;
  bbox: [number, number, number, number];
  area: number;
  iscrowd: 0 | 1;
  segmentation: number[][] | CocoRle;
  keypoints?: number[];
  num_keypoints?: number;
  attributes?: { annotix_id?: string; annotix_shape?: Shape };
}
interface CocoCategory {
  id: number;
  name: string;
  keypoints?: string[];
  skeleton?: [number, number][];
}
export interface CocoFile {
  images: { id: number; width: number; height: number; file_name: string }[];
  categories: CocoCategory[];
  annotations: CocoAnnotation[];
}

const round = (v: number) => Math.round(v * 100) / 100;
const flat = (pts: readonly number[]) => pts.map(round);

/** COCO uncompressed RLE of a region: column-major runs over the whole image, starting with 0s. */
function rleOf(bits: Uint8Array, r: Rect, image: { width: number; height: number }): CocoRle {
  const { width: W, height: H } = image;
  const counts: number[] = [];
  let cur = 0; // value of the run being counted; COCO counts start with a run of 0s
  let run = 0;
  const emit = (v: number, len: number) => {
    if (len <= 0) return;
    if (v === cur) run += len;
    else {
      counts.push(run);
      run = len;
      cur = v;
    }
  };
  emit(0, r.x * H); // whole columns left of the region
  for (let x = 0; x < r.width; x++) {
    emit(0, r.y); // above
    for (let y = 0; y < r.height; y++) emit(bits[y * r.width + x] ? 1 : 0, 1);
    emit(0, H - r.y - r.height); // below
  }
  emit(0, (W - r.x - r.width) * H);
  counts.push(run);
  return { size: [H, W], counts };
}

/** Decode an uncompressed RLE into the bounding region only (`bbox`), row-major. */
function decodeRle(rle: CocoRle, r: Rect): Uint8Array {
  const [H] = rle.size;
  const out = new Uint8Array(r.width * r.height);
  let pos = 0;
  let v = 0;
  for (const n of rle.counts) {
    if (v === 1) {
      for (let p = pos; p < pos + n; p++) {
        const x = Math.floor(p / H) - r.x;
        const y = (p % H) - r.y;
        if (x >= 0 && y >= 0 && x < r.width && y < r.height) out[y * r.width + x] = 255;
      }
    }
    pos += n;
    v ^= 1;
  }
  return out;
}

const intRect = (b: Rect): Rect => {
  const x = Math.max(0, Math.floor(b.x));
  const y = Math.max(0, Math.floor(b.y));
  return { x, y, width: Math.ceil(b.x + b.width) - x, height: Math.ceil(b.y + b.height) - y };
};

export function exportCoco(
  engine: Annotix,
  masks: Map<string, MaskData>,
  fileName: string,
): { file: CocoFile; extras: number } {
  const image = engine.viewport.imageSize;
  const categories: CocoCategory[] = CLASSES.map((c, i) => ({ id: i + 1, name: c.id }));
  const catOf = (cls?: string) =>
    Math.max(
      0,
      CLASSES.findIndex((c) => c.id === cls),
    ) + 1;
  const annotations: CocoAnnotation[] = [];
  let extras = 0;
  let n = 0;
  engine.forEach((a, b) => {
    // Overlaid model output is not part of the labels.
    if (isPrediction(a)) return;
    const s = a.shape;
    const base: CocoAnnotation = {
      id: ++n,
      image_id: 1,
      category_id: catOf(a.classId),
      bbox: [round(b.x), round(b.y), round(b.width), round(b.height)],
      area: 0,
      iscrowd: 0,
      segmentation: [],
      attributes: { annotix_id: a.id },
    };
    const keepShape = () => {
      (base.attributes as { annotix_shape?: Shape }).annotix_shape = s;
      extras++;
    };
    switch (s.type) {
      case 'bbox': {
        const box = s as BBoxShape;
        const { x, y, width: w, height: h } = box;
        base.area = round(w * h);
        if (box.rotation) {
          keepShape();
          const c = Math.cos(box.rotation);
          const sn = Math.sin(box.rotation);
          const cx = x + w / 2;
          const cy = y + h / 2;
          const pts: number[] = [];
          for (const [dx, dy] of [
            [-w / 2, -h / 2],
            [w / 2, -h / 2],
            [w / 2, h / 2],
            [-w / 2, h / 2],
          ] as const)
            pts.push(cx + dx * c - dy * sn, cy + dx * sn + dy * c);
          base.segmentation = [flat(pts)];
        } else base.segmentation = [flat([x, y, x + w, y, x + w, y + h, x, y + h])];
        break;
      }
      case 'ellipse':
        keepShape();
        base.area = round(shapeArea(s));
        base.segmentation = [flat(ellipseRing(s as never))];
        break;
      case 'polygon': {
        const rings = (s as PolygonShape).rings;
        base.area = round(shapeArea(s));
        if (rings.length === 1) base.segmentation = [flat(rings[0] as number[])];
        else {
          // COCO polygons have no holes: rasterize into an RLE instead.
          const r = intRect(b);
          const tmp = new MaskData(image);
          tmp.paintPolygon(rings);
          base.segmentation = rleOf(tmp.readRegion(r), r, image);
        }
        break;
      }
      case 'polyline':
        keepShape(); // not a COCO type: bbox + attributes only
        break;
      case 'keypoints': {
        const k = s as KeypointsShape;
        const kp: number[] = [];
        let visible = 0;
        for (let i = 0; i < k.points.length / 2; i++) {
          const v = k.visibility?.[i] ?? 2;
          if (v > 0) visible++;
          kp.push(round(k.points[i * 2] as number), round(k.points[i * 2 + 1] as number), v);
        }
        base.keypoints = kp;
        base.num_keypoints = visible;
        const cat = categories[base.category_id - 1] as CocoCategory;
        if (!cat.keypoints) {
          cat.keypoints = Array.from({ length: kp.length / 3 }, (_, i) => `p${i + 1}`);
          cat.skeleton = (k.edges ?? []).map(([p, q]) => [p + 1, q + 1]);
        }
        break;
      }
      case 'mask': {
        const m = masks.get(s.maskId as string);
        const mb = m?.getBounds();
        if (!m || !mb) return;
        base.bbox = [mb.x, mb.y, mb.width, mb.height];
        base.area = m.area();
        base.iscrowd = 1;
        base.segmentation = rleOf(m.readRegion(mb), mb, image);
        break;
      }
      default:
        keepShape();
    }
    annotations.push(base);
  });
  return {
    file: {
      images: [{ id: 1, width: image.width, height: image.height, file_name: fileName }],
      categories,
      annotations,
    },
    extras,
  };
}

/** The 4-corner axis-aligned polygon of `bbox`, in any order. */
function isBoxRing(r: readonly number[], [x, y, w, h]: readonly number[]): boolean {
  if (r.length !== 8) return false;
  const eps = 0.02;
  const xs = [x as number, (x as number) + (w as number)];
  const ys = [y as number, (y as number) + (h as number)];
  for (let i = 0; i < 8; i += 2)
    if (
      !xs.some((v) => Math.abs((r[i] as number) - v) < eps) ||
      !ys.some((v) => Math.abs((r[i + 1] as number) - v) < eps)
    )
      return false;
  return true;
}

export interface ImportResult {
  added: number;
  skipped: number;
}

/** Add a COCO file's annotations for image 1 (or the only image) as one undo step. */
export function importCoco(
  engine: Annotix,
  history: History | null,
  masks: Map<string, MaskData>,
  file: CocoFile,
): ImportResult {
  const image = engine.viewport.imageSize;
  const imgId = file.images?.[0]?.id ?? 1;
  const cats = new Map((file.categories ?? []).map((c) => [c.id, c]));
  const clsOf = (id: number) => {
    const name = cats.get(id)?.name;
    return CLASSES.find((c) => c.id === name || c.name === name)?.id ?? name ?? 'cell';
  };
  const made: Annotation[] = [];
  let skipped = 0;
  const stamp = Date.now().toString(36);
  for (const c of file.annotations ?? []) {
    if (c.image_id !== imgId) continue;
    const cls = clsOf(c.category_id);
    let id = c.attributes?.annotix_id ?? `coco-${stamp}-${c.id}`;
    if (engine.get(id)) id = `${id}-${stamp}`;
    const add = (shape: Shape, suffix = '') => made.push({ id: id + suffix, classId: cls, shape });
    const seg = c.segmentation;
    if (c.attributes?.annotix_shape) add(c.attributes.annotix_shape);
    else if (c.keypoints?.length) {
      const pts: number[] = [];
      const visibility: number[] = [];
      for (let i = 0; i + 2 < c.keypoints.length; i += 3) {
        pts.push(c.keypoints[i] as number, c.keypoints[i + 1] as number);
        visibility.push(c.keypoints[i + 2] as number);
      }
      const sk = cats.get(c.category_id)?.skeleton ?? [];
      add({
        type: 'keypoints',
        points: pts,
        visibility,
        edges: sk.map(([p, q]) => [p - 1, q - 1] as [number, number]),
      });
    } else if (seg && !Array.isArray(seg)) {
      if (!Array.isArray(seg.counts)) {
        skipped++; // compressed RLE strings need pycocotools' LEB128 decoder; not shown here
        continue;
      }
      const r = intRect({ x: c.bbox[0], y: c.bbox[1], width: c.bbox[2], height: c.bbox[3] });
      const m = new MaskData(image);
      m.writeRegion(r, decodeRle(seg, r), { skipZero: true });
      masks.set(id, m);
      engine.addMask(id, m, { color: classColor(cls), alpha: 0.45 });
      add({ type: 'mask', maskId: id });
    } else if (Array.isArray(seg) && seg.length === 1 && isBoxRing(seg[0] as number[], c.bbox)) {
      // A box exported with its corner polygon (as most tools do) comes back as a box.
      const [x, y, w, h] = c.bbox;
      add({ type: 'bbox', x, y, width: w, height: h });
    } else if (Array.isArray(seg) && seg.length) {
      // Several polygons are parts of one object; each becomes its own label here.
      seg.forEach((ring, i) => {
        if (ring.length >= 6)
          add({ type: 'polygon', rings: [ring] }, seg.length > 1 ? `-${i + 1}` : '');
      });
    } else if (c.bbox) {
      const [x, y, w, h] = c.bbox;
      add({ type: 'bbox', x, y, width: w, height: h });
    } else skipped++;
  }
  const run = () => {
    engine.add(made);
    for (const a of made) history?.push({ kind: 'add', a });
  };
  if (history) history.group(run);
  else run();
  return { added: made.length, skipped };
}
