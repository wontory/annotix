import { ellipseRing, isBuiltinShape, MaskData, shapeArea } from '@annotix/core';
import type { Annotation, Rect, Shape } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';

import { classColor, CLASSES, isPrediction } from '@/entities/annotation';
import type { History } from '@/shared/lib';

/**
 * COCO import/export, written as an app would: Annotix only draws, the format belongs to the app.
 * Standard fields carry what COCO can express (bbox, polygons, RLE masks, keypoints);
 * what it cannot (rotated boxes, ellipses, polylines, Annotix ids) rides along in `attributes`,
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

const round = (value: number) => Math.round(value * 100) / 100;
const flat = (points: readonly number[]) => points.map(round);

/** COCO uncompressed RLE of a region: column-major runs over the whole image, starting with 0s. */
function rleOf(bits: Uint8Array, rect: Rect, image: { width: number; height: number }): CocoRle {
  const { width: imageWidth, height: imageHeight } = image;
  const counts: number[] = [];
  let current = 0; // value of the run being counted; COCO counts start with a run of 0s
  let run = 0;
  const emit = (value: number, length: number) => {
    if (length <= 0) return;
    if (value === current) run += length;
    else {
      counts.push(run);
      run = length;
      current = value;
    }
  };
  emit(0, rect.x * imageHeight); // whole columns left of the region
  for (let x = 0; x < rect.width; x++) {
    emit(0, rect.y); // above
    for (let y = 0; y < rect.height; y++) emit(bits[y * rect.width + x] ? 1 : 0, 1);
    emit(0, imageHeight - rect.y - rect.height); // below
  }
  emit(0, (imageWidth - rect.x - rect.width) * imageHeight);
  counts.push(run);
  return { size: [imageHeight, imageWidth], counts };
}

/** Decodes an uncompressed RLE into the bounding region only (`bbox`), row-major. */
function decodeRle(rle: CocoRle, rect: Rect): Uint8Array {
  const [imageHeight] = rle.size;
  const out = new Uint8Array(rect.width * rect.height);
  let position = 0;
  let value = 0;
  for (const runLength of rle.counts) {
    if (value === 1) {
      for (let offset = position; offset < position + runLength; offset++) {
        const x = Math.floor(offset / imageHeight) - rect.x;
        const y = (offset % imageHeight) - rect.y;
        if (x >= 0 && y >= 0 && x < rect.width && y < rect.height) out[y * rect.width + x] = 255;
      }
    }
    position += runLength;
    value ^= 1;
  }
  return out;
}

const intRect = (bounds: Rect): Rect => {
  const x = Math.max(0, Math.floor(bounds.x));
  const y = Math.max(0, Math.floor(bounds.y));
  return {
    x,
    y,
    width: Math.ceil(bounds.x + bounds.width) - x,
    height: Math.ceil(bounds.y + bounds.height) - y,
  };
};

export function exportCoco(
  engine: Annotix,
  masks: Map<string, MaskData>,
  fileName: string,
): { file: CocoFile; extras: number } {
  const image = engine.viewport.imageSize;
  const categories: CocoCategory[] = CLASSES.map((labelClass, i) => ({
    id: i + 1,
    name: labelClass.id,
  }));
  const categoryIdOf = (classId: string | undefined) =>
    Math.max(
      0,
      CLASSES.findIndex((labelClass) => labelClass.id === classId),
    ) + 1;
  const annotations: CocoAnnotation[] = [];
  let extras = 0;
  let nextId = 0;
  engine.forEach((annotation, bounds) => {
    // Overlaid model output is not part of the labels.
    if (isPrediction(annotation)) return;
    const shape = annotation.shape;
    const base: CocoAnnotation = {
      id: ++nextId,
      image_id: 1,
      category_id: categoryIdOf(annotation.classId),
      bbox: [round(bounds.x), round(bounds.y), round(bounds.width), round(bounds.height)],
      area: 0,
      iscrowd: 0,
      segmentation: [],
      attributes: { annotix_id: annotation.id },
    };
    const keepShape = () => {
      base.attributes = { ...base.attributes, annotix_shape: shape };
      extras++;
    };
    if (!isBuiltinShape(shape)) {
      keepShape();
      annotations.push(base);
      return;
    }
    switch (shape.type) {
      case 'bbox': {
        const { x, y, width: boxWidth, height: boxHeight, rotation } = shape;
        base.area = round(boxWidth * boxHeight);
        if (rotation) {
          keepShape();
          const cos = Math.cos(rotation);
          const sin = Math.sin(rotation);
          const cx = x + boxWidth / 2;
          const cy = y + boxHeight / 2;
          const points: number[] = [];
          for (const [dx, dy] of [
            [-boxWidth / 2, -boxHeight / 2],
            [boxWidth / 2, -boxHeight / 2],
            [boxWidth / 2, boxHeight / 2],
            [-boxWidth / 2, boxHeight / 2],
          ] as const)
            points.push(cx + dx * cos - dy * sin, cy + dx * sin + dy * cos);
          base.segmentation = [flat(points)];
        } else
          base.segmentation = [
            flat([x, y, x + boxWidth, y, x + boxWidth, y + boxHeight, x, y + boxHeight]),
          ];
        break;
      }
      case 'ellipse':
        keepShape();
        base.area = round(shapeArea(shape));
        base.segmentation = [flat(ellipseRing(shape))];
        break;
      case 'polygon': {
        const { rings } = shape;
        base.area = round(shapeArea(shape));
        if (rings.length === 1) base.segmentation = rings.map(flat);
        else {
          // COCO polygons have no holes: rasterize into an RLE instead.
          const rect = intRect(bounds);
          const scratch = new MaskData(image);
          scratch.paintPolygon(rings);
          base.segmentation = rleOf(scratch.readRegion(rect), rect, image);
        }
        break;
      }
      case 'polyline':
        keepShape(); // not a COCO type: bbox + attributes only
        break;
      case 'keypoints': {
        const keypoints: number[] = [];
        let visible = 0;
        for (let i = 0; i < shape.points.length / 2; i++) {
          const visibility = shape.visibility?.[i] ?? 2;
          if (visibility > 0) visible++;
          keypoints.push(
            round(shape.points[i * 2] ?? 0),
            round(shape.points[i * 2 + 1] ?? 0),
            visibility,
          );
        }
        base.keypoints = keypoints;
        base.num_keypoints = visible;
        const category = categories[base.category_id - 1];
        if (category && !category.keypoints) {
          category.keypoints = Array.from({ length: keypoints.length / 3 }, (_, i) => `p${i + 1}`);
          category.skeleton = (shape.edges ?? []).map(([from, to]) => [from + 1, to + 1]);
        }
        break;
      }
      case 'mask': {
        const mask = masks.get(shape.maskId);
        const rect = mask?.getBounds();
        if (!mask || !rect) return;
        base.bbox = [rect.x, rect.y, rect.width, rect.height];
        base.area = mask.area();
        base.iscrowd = 1;
        base.segmentation = rleOf(mask.readRegion(rect), rect, image);
        break;
      }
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
function isBoxRing(
  ring: readonly number[],
  [x, y, boxWidth, boxHeight]: CocoAnnotation['bbox'],
): boolean {
  if (ring.length !== 8) return false;
  const tolerance = 0.02;
  const xs = [x, x + boxWidth];
  const ys = [y, y + boxHeight];
  for (let i = 0; i < 8; i += 2)
    if (
      !xs.some((edge) => Math.abs((ring[i] ?? 0) - edge) < tolerance) ||
      !ys.some((edge) => Math.abs((ring[i + 1] ?? 0) - edge) < tolerance)
    )
      return false;
  return true;
}

export interface ImportResult {
  added: number;
  skipped: number;
}

/** Adds a COCO file's annotations for image 1 (or the only image) as one undo step. */
export function importCoco(
  engine: Annotix,
  history: History | undefined,
  masks: Map<string, MaskData>,
  file: CocoFile,
): ImportResult {
  const image = engine.viewport.imageSize;
  const imageId = file.images?.[0]?.id ?? 1;
  const categoryById = new Map((file.categories ?? []).map((category) => [category.id, category]));
  const classIdOf = (id: number) => {
    const name = categoryById.get(id)?.name;
    return (
      CLASSES.find((labelClass) => labelClass.id === name || labelClass.name === name)?.id ??
      name ??
      'cell'
    );
  };
  const made: Annotation[] = [];
  let skipped = 0;
  const stamp = Date.now().toString(36);
  for (const entry of file.annotations ?? []) {
    if (entry.image_id !== imageId) continue;
    const classId = classIdOf(entry.category_id);
    let id = entry.attributes?.annotix_id ?? `coco-${stamp}-${entry.id}`;
    if (engine.get(id)) id = `${id}-${stamp}`;
    const add = (shape: Shape, suffix = '') => made.push({ id: id + suffix, classId, shape });
    const segmentation = entry.segmentation;
    if (entry.attributes?.annotix_shape) add(entry.attributes.annotix_shape);
    else if (entry.keypoints && entry.keypoints.length > 0) {
      const points: number[] = [];
      const visibility: number[] = [];
      for (let i = 0; i + 2 < entry.keypoints.length; i += 3) {
        points.push(entry.keypoints[i] ?? 0, entry.keypoints[i + 1] ?? 0);
        visibility.push(entry.keypoints[i + 2] ?? 0);
      }
      const skeleton = categoryById.get(entry.category_id)?.skeleton ?? [];
      add({
        type: 'keypoints',
        points,
        visibility,
        edges: skeleton.map(([from, to]): [number, number] => [from - 1, to - 1]),
      });
    } else if (segmentation && !Array.isArray(segmentation)) {
      if (!Array.isArray(segmentation.counts)) {
        skipped++; // compressed RLE strings need pycocotools' LEB128 decoder; not shown here
        continue;
      }
      const rect = intRect({
        x: entry.bbox[0],
        y: entry.bbox[1],
        width: entry.bbox[2],
        height: entry.bbox[3],
      });
      const mask = new MaskData(image);
      mask.writeRegion(rect, decodeRle(segmentation, rect), { skipZero: true });
      masks.set(id, mask);
      engine.addMask(id, mask, { color: classColor(classId), alpha: 0.45 });
      add({ type: 'mask', maskId: id });
    } else if (
      Array.isArray(segmentation) &&
      segmentation.length === 1 &&
      isBoxRing(segmentation[0] ?? [], entry.bbox)
    ) {
      // A box exported with its corner polygon (as most tools do) comes back as a box.
      const [x, y, boxWidth, boxHeight] = entry.bbox;
      add({ type: 'bbox', x, y, width: boxWidth, height: boxHeight });
    } else if (Array.isArray(segmentation) && segmentation.length > 0) {
      // Several polygons are parts of one object; each becomes its own label here.
      segmentation.forEach((ring, i) => {
        if (ring.length >= 6)
          add({ type: 'polygon', rings: [ring] }, segmentation.length > 1 ? `-${i + 1}` : '');
      });
    } else if (entry.bbox) {
      const [x, y, boxWidth, boxHeight] = entry.bbox;
      add({ type: 'bbox', x, y, width: boxWidth, height: boxHeight });
    } else skipped++;
  }
  const run = () => {
    engine.add(made);
    for (const annotation of made) history?.push({ kind: 'add', annotation });
  };
  if (history) history.group(run);
  else run();
  return { added: made.length, skipped };
}
