import { dashLine } from '@annotix/core';
import earcut from 'earcut';
import { Color, Geometry, Mesh, Shader } from 'pixi.js';
import type { ColorSource } from 'pixi.js';

/** Screen-px offsets are stored as snorm16 in 1/64 px steps: up to ±512 px. */
const OFFSET_STEPS = 64;
const OFFSET_MAX = 32_767 / OFFSET_STEPS;

// aPosition is image px; aOffset is screen px along image-space directions, so strokes,
// points and dots keep their on-screen size at any zoom (and turn with the view).
const VERTEX = /* glsl */ `
in vec2 aPosition;
in vec2 aOffset;
in vec4 aColor;
out vec4 vColor;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;
void main() {
  mat3 m = uWorldTransformMatrix * uTransformMatrix;
  mat2 linear = mat2(m[0].xy, m[1].xy);
  float scale = length(m[0].xy);
  vec2 p = (m * vec3(aPosition, 1.0)).xy + linear * (aOffset * ${OFFSET_MAX.toFixed(4)}) / scale;
  gl_Position = vec4((uProjectionMatrix * vec3(p, 1.0)).xy, 0.0, 1.0);
  vColor = aColor * uColor;
}`;

const FRAGMENT = /* glsl */ `
in vec4 vColor;
out vec4 finalColor;
void main() {
  finalColor = vColor;
}`;

export type BuiltMesh = Mesh<Geometry, Shader>;

let shader: Shader | null = null;

/** One shader for every built mesh: positions and premultiplied per-vertex colors. */
function meshShader(): Shader {
  shader ??= Shader.from({ gl: { vertex: VERTEX, fragment: FRAGMENT }, resources: {} });
  return shader;
}

const rgbCache = new Map<unknown, number>();

/** Any Pixi color (number, CSS string, ...) as 0xRRGGBB; non-numbers are cached. */
function toRgb(color: ColorSource): number {
  if (typeof color === 'number') return color;
  let rgb = rgbCache.get(color);
  if (rgb === undefined) {
    rgb = new Color(color).toNumber();
    if (rgbCache.size > 4096) rgbCache.clear();
    rgbCache.set(color, rgb);
  }
  return rgb;
}

/** A color + alpha → premultiplied RGBA bytes as a little-endian uint32. */
export function packColor(color: ColorSource, alpha: number): number {
  const rgb = toRgb(color);
  const a = Math.max(0, Math.min(1, alpha));
  const red = Math.round(((rgb >> 16) & 0xff) * a);
  const green = Math.round(((rgb >> 8) & 0xff) * a);
  const b = Math.round((rgb & 0xff) * a);
  return ((Math.round(a * 255) << 24) | (b << 16) | (green << 8) | red) >>> 0;
}

/**
 * Writes triangles straight into typed arrays, for shapes drawn into chunks. Much cheaper
 * than Pixi `Graphics` (no instruction objects, no per-shape style conversion), and the
 * result is one compact mesh: 16 bytes per vertex plus indices.
 *
 * Coordinates are image px. Widths and radii are screen px: the shader applies them at the
 * current zoom, so a built mesh stays correct while zooming. Colors are from `packColor`.
 */
export class MeshBuilder {
  private positions = new Float32Array(4096 * 2);
  private off = new Int16Array(4096 * 2);
  private colors = new Uint32Array(4096);
  private idx = new Uint32Array(4096 * 3);
  private vn = 0;
  private iN = 0;
  /**
   * Set once something zoom-dependent was written (dashes are laid out in screen px at the
   * build zoom), so the mesh must be rebuilt when the zoom changes. Cleared by `take`.
   */
  baked = false;

  get vertexCount(): number {
    return this.vn;
  }

  private reserve(verts: number, indices: number): void {
    if (this.vn + verts > this.colors.length) {
      const capacity = Math.max(this.colors.length * 2, this.vn + verts);
      const positions = new Float32Array(capacity * 2);
      positions.set(this.positions.subarray(0, this.vn * 2));
      const off = new Int16Array(capacity * 2);
      off.set(this.off.subarray(0, this.vn * 2));
      const colors = new Uint32Array(capacity);
      colors.set(this.colors.subarray(0, this.vn));
      this.positions = positions;
      this.off = off;
      this.colors = colors;
    }
    if (this.iN + indices > this.idx.length) {
      const index = new Uint32Array(Math.max(this.idx.length * 2, this.iN + indices));
      index.set(this.idx.subarray(0, this.iN));
      this.idx = index;
    }
  }

  /** (ox, oy) is a screen-px offset along image axes (keep it within ±512). */
  private vertex(x: number, y: number, color: number, ox = 0, oy = 0): number {
    const index = this.vn++;
    this.positions[index * 2] = x;
    this.positions[index * 2 + 1] = y;
    this.off[index * 2] = Math.round(ox * OFFSET_STEPS);
    this.off[index * 2 + 1] = Math.round(oy * OFFSET_STEPS);
    this.colors[index] = color;
    return index;
  }

  private tri(first: number, second: number, third: number): void {
    const i = this.iN;
    this.idx[i] = first;
    this.idx[i + 1] = second;
    this.idx[i + 2] = third;
    this.iN = i + 3;
  }

  /**
   * A square centered on (cx, cy): `half` image px plus `halfPx` screen px from the center to
   * each side. For dots that keep a minimum on-screen size.
   */
  fillSquare(cx: number, cy: number, half: number, halfPx: number, color: number): void {
    this.reserve(4, 6);
    const extent = Math.min(halfPx, OFFSET_MAX);
    const topLeft = this.vertex(cx - half, cy - half, color, -extent, -extent);
    const topRight = this.vertex(cx + half, cy - half, color, extent, -extent);
    const bottomRight = this.vertex(cx + half, cy + half, color, extent, extent);
    const bottomLeft = this.vertex(cx - half, cy + half, color, -extent, extent);
    this.tri(topLeft, topRight, bottomRight);
    this.tri(topLeft, bottomRight, bottomLeft);
  }

  fillRect(x: number, y: number, width: number, height: number, color: number): void {
    this.reserve(4, 6);
    const topLeft = this.vertex(x, y, color);
    const topRight = this.vertex(x + width, y, color);
    const bottomRight = this.vertex(x + width, y + height, color);
    const bottomLeft = this.vertex(x, y + height, color);
    this.tri(topLeft, topRight, bottomRight);
    this.tri(topLeft, bottomRight, bottomLeft);
  }

  /** A convex polygon (flat x,y list), as a fan. */
  fillConvex(points: ArrayLike<number>, color: number): void {
    const count = points.length >> 1;
    if (count < 3) return;
    this.reserve(count, (count - 2) * 3);
    const first = this.vn;
    for (let i = 0; i < count; i++) this.vertex(points[i * 2] ?? 0, points[i * 2 + 1] ?? 0, color);
    for (let i = 1; i < count - 1; i++) this.tri(first, first + i, first + i + 1);
  }

  /** A simple polygon: outer ring first, then holes (flat x,y lists). */
  fillPolygon(rings: readonly (readonly number[])[], color: number): void {
    const outer = rings[0];
    if (!outer || outer.length < 6) return;
    let flat: ArrayLike<number> = outer;
    let holes: number[] | undefined;
    if (rings.length > 1) {
      const all: number[] = [...outer];
      holes = [];
      for (const ring of rings.slice(1)) {
        holes.push(all.length / 2);
        for (const value of ring) all.push(value);
      }
      flat = all;
    }
    const tris = earcut(flat, holes, 2);
    const count = flat.length >> 1;
    this.reserve(count, tris.length);
    const first = this.vn;
    for (let i = 0; i < count; i++) this.vertex(flat[i * 2] ?? 0, flat[i * 2 + 1] ?? 0, color);
    for (let i = 0; i < tris.length; i += 3)
      this.tri(first + (tris[i] ?? 0), first + (tris[i + 1] ?? 0), first + (tris[i + 2] ?? 0));
  }

  /**
   * A line along the points, `width` screen px wide at any zoom. Segments get square caps,
   * which also cover the corners: at the thin widths chunks use it reads as joined.
   */
  stroke(points: ArrayLike<number>, closed: boolean, width: number, color: number): void {
    const count = points.length >> 1;
    if (count < 2 || width <= 0) return;
    const segs = closed ? count : count - 1;
    this.reserve(segs * 4, segs * 6);
    const half = Math.min(width / 2, OFFSET_MAX / 2);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % count;
      const x0 = points[i * 2] ?? 0;
      const y0 = points[i * 2 + 1] ?? 0;
      const x1 = points[j * 2] ?? 0;
      const y1 = points[j * 2 + 1] ?? 0;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const ux = (dx / length) * half;
      const uy = (dy / length) * half;
      // Normal (-uy, ux); ends pushed out by half the width. All of it in screen px.
      const startLeft = this.vertex(x0, y0, color, -ux - uy, -uy + ux);
      const endLeft = this.vertex(x1, y1, color, ux - uy, uy + ux);
      const endRight = this.vertex(x1, y1, color, ux + uy, uy - ux);
      const startRight = this.vertex(x0, y0, color, -ux + uy, -uy - ux);
      this.tri(startLeft, endLeft, endRight);
      this.tri(startLeft, endRight, startRight);
    }
  }

  /**
   * `stroke` with dashes of `on`/`off` screen px, laid out for the zoom where one screen px
   * is `pixel` image px. Marks the mesh `baked`.
   */
  strokeDashed(
    points: ArrayLike<number>,
    closed: boolean,
    width: number,
    color: number,
    on: number,
    off: number,
    pixel: number,
  ): void {
    this.baked = true;
    for (const dash of dashLine(points, closed, on * pixel, off * pixel))
      this.stroke(dash, false, width, color);
  }

  /** A disc of `radius` screen px at any zoom (keypoints). */
  fillCircle(cx: number, cy: number, radius: number, color: number, segments = 12): void {
    this.reserve(segments + 1, segments * 3);
    const center = this.vertex(cx, cy, color);
    const rr = Math.min(radius, OFFSET_MAX);
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      this.vertex(cx, cy, color, Math.cos(angle) * rr, Math.sin(angle) * rr);
    }
    for (let i = 0; i < segments; i++)
      this.tri(center, center + 1 + i, center + 1 + ((i + 1) % segments));
  }

  /**
   * The geometry so far as trimmed copies (positions image px, offsets snorm16, colors
   * premultiplied RGBA, triangle indices), or undefined if empty. Resets the builder.
   */
  take(): MeshArrays | undefined {
    if (this.iN === 0) {
      this.vn = 0;
      this.baked = false;
      return undefined;
    }
    const out: MeshArrays = {
      positions: this.positions.slice(0, this.vn * 2),
      offsets: this.off.slice(0, this.vn * 2),
      colors: new Uint8Array(this.colors.buffer.slice(0, this.vn * 4)),
      indices: this.idx.slice(0, this.iN),
    };
    this.vn = 0;
    this.iN = 0;
    this.baked = false;
    return out;
  }

  /** The mesh so far, or undefined if empty. Resets the builder. */
  finish(): BuiltMesh | undefined {
    const arrays = this.take();
    if (!arrays) return undefined;
    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: arrays.positions, format: 'float32x2' },
        aOffset: { buffer: arrays.offsets, format: 'snorm16x2' },
        aColor: { buffer: arrays.colors, format: 'unorm8x4' },
      },
      indexBuffer: arrays.indices,
    });
    return new Mesh<Geometry, Shader>({ geometry, shader: meshShader() });
  }
}

export interface MeshArrays {
  readonly positions: Float32Array;
  readonly offsets: Int16Array;
  readonly colors: Uint8Array;
  readonly indices: Uint32Array;
}

/** Destroys a mesh from `MeshBuilder.finish` with its geometry (the shader is shared). */
export function destroyBuiltMesh(mesh: BuiltMesh): void {
  const geometry = mesh.geometry;
  mesh.destroy();
  geometry.destroy();
}
