import { dashLine } from '@annotix/core';
import earcut from 'earcut';
import { Color, type ColorSource, Geometry, Mesh, Shader } from 'pixi.js';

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

let shader: Shader | null = null;

/** One shader for every built mesh: positions and premultiplied per-vertex colours. */
function meshShader(): Shader {
  shader ??= Shader.from({ gl: { vertex: VERTEX, fragment: FRAGMENT }, resources: {} });
  return shader;
}

const rgbCache = new Map<unknown, number>();

/** Any Pixi colour (number, CSS string, ...) as 0xRRGGBB; non-numbers are cached. */
function toRgb(c: ColorSource): number {
  if (typeof c === 'number') return c;
  let v = rgbCache.get(c);
  if (v === undefined) {
    v = new Color(c).toNumber();
    if (rgbCache.size > 4096) rgbCache.clear();
    rgbCache.set(c, v);
  }
  return v;
}

/** A colour + alpha → premultiplied RGBA bytes as a little-endian uint32. */
export function packColor(color: ColorSource, alpha: number): number {
  const rgb = toRgb(color);
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((rgb >> 16) & 0xff) * a);
  const g = Math.round(((rgb >> 8) & 0xff) * a);
  const b = Math.round((rgb & 0xff) * a);
  return ((Math.round(a * 255) << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/**
 * Writes triangles straight into typed arrays, for shapes drawn into chunks. Much cheaper
 * than Pixi `Graphics` (no instruction objects, no per-shape style conversion), and the
 * result is one compact mesh: 16 bytes per vertex plus indices.
 *
 * Coordinates are image px. Widths and radii are screen px: the shader applies them at the
 * current zoom, so a built mesh stays correct while zooming. Colours are from `packColor`.
 */
export class MeshBuilder {
  private pos = new Float32Array(4096 * 2);
  private off = new Int16Array(4096 * 2);
  private col = new Uint32Array(4096);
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
    if (this.vn + verts > this.col.length) {
      const n = Math.max(this.col.length * 2, this.vn + verts);
      const pos = new Float32Array(n * 2);
      pos.set(this.pos.subarray(0, this.vn * 2));
      const off = new Int16Array(n * 2);
      off.set(this.off.subarray(0, this.vn * 2));
      const col = new Uint32Array(n);
      col.set(this.col.subarray(0, this.vn));
      this.pos = pos;
      this.off = off;
      this.col = col;
    }
    if (this.iN + indices > this.idx.length) {
      const idx = new Uint32Array(Math.max(this.idx.length * 2, this.iN + indices));
      idx.set(this.idx.subarray(0, this.iN));
      this.idx = idx;
    }
  }

  /** (ox, oy) is a screen-px offset along image axes (keep it within ±512). */
  private vertex(x: number, y: number, color: number, ox = 0, oy = 0): number {
    const v = this.vn++;
    this.pos[v * 2] = x;
    this.pos[v * 2 + 1] = y;
    this.off[v * 2] = Math.round(ox * OFFSET_STEPS);
    this.off[v * 2 + 1] = Math.round(oy * OFFSET_STEPS);
    this.col[v] = color;
    return v;
  }

  private tri(a: number, b: number, c: number): void {
    const i = this.iN;
    this.idx[i] = a;
    this.idx[i + 1] = b;
    this.idx[i + 2] = c;
    this.iN = i + 3;
  }

  /**
   * A square centred on (cx, cy): `half` image px plus `halfPx` screen px from the centre to
   * each side. For dots that keep a minimum on-screen size.
   */
  fillSquare(cx: number, cy: number, half: number, halfPx: number, color: number): void {
    this.reserve(4, 6);
    const p = Math.min(halfPx, OFFSET_MAX);
    const a = this.vertex(cx - half, cy - half, color, -p, -p);
    const b = this.vertex(cx + half, cy - half, color, p, -p);
    const c = this.vertex(cx + half, cy + half, color, p, p);
    const d = this.vertex(cx - half, cy + half, color, -p, p);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  fillRect(x: number, y: number, w: number, h: number, color: number): void {
    this.reserve(4, 6);
    const a = this.vertex(x, y, color);
    const b = this.vertex(x + w, y, color);
    const c = this.vertex(x + w, y + h, color);
    const d = this.vertex(x, y + h, color);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** A convex polygon (flat x,y list), as a fan. */
  fillConvex(points: ArrayLike<number>, color: number): void {
    const n = points.length >> 1;
    if (n < 3) return;
    this.reserve(n, (n - 2) * 3);
    const first = this.vn;
    for (let i = 0; i < n; i++)
      this.vertex(points[i * 2] as number, points[i * 2 + 1] as number, color);
    for (let i = 1; i < n - 1; i++) this.tri(first, first + i, first + i + 1);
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
      for (let r = 1; r < rings.length; r++) {
        holes.push(all.length / 2);
        for (const v of rings[r] as number[]) all.push(v);
      }
      flat = all;
    }
    const tris = earcut(flat, holes, 2);
    const n = flat.length >> 1;
    this.reserve(n, tris.length);
    const first = this.vn;
    for (let i = 0; i < n; i++)
      this.vertex(flat[i * 2] as number, flat[i * 2 + 1] as number, color);
    for (let i = 0; i < tris.length; i += 3)
      this.tri(
        first + (tris[i] as number),
        first + (tris[i + 1] as number),
        first + (tris[i + 2] as number),
      );
  }

  /**
   * A line along the points, `width` screen px wide at any zoom. Segments get square caps,
   * which also cover the corners: at the thin widths chunks use it reads as joined.
   */
  stroke(points: ArrayLike<number>, closed: boolean, width: number, color: number): void {
    const n = points.length >> 1;
    if (n < 2 || width <= 0) return;
    const segs = closed ? n : n - 1;
    this.reserve(segs * 4, segs * 6);
    const h = Math.min(width / 2, OFFSET_MAX / 2);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const x0 = points[i * 2] as number;
      const y0 = points[i * 2 + 1] as number;
      const x1 = points[j * 2] as number;
      const y1 = points[j * 2 + 1] as number;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len === 0) continue;
      const ux = (dx / len) * h;
      const uy = (dy / len) * h;
      // Normal (-uy, ux); ends pushed out by half the width. All of it in screen px.
      const a = this.vertex(x0, y0, color, -ux - uy, -uy + ux);
      const b = this.vertex(x1, y1, color, ux - uy, uy + ux);
      const c = this.vertex(x1, y1, color, ux + uy, uy - ux);
      const d = this.vertex(x0, y0, color, -ux + uy, -uy - ux);
      this.tri(a, b, c);
      this.tri(a, c, d);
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
    for (const d of dashLine(points, closed, on * pixel, off * pixel))
      this.stroke(d, false, width, color);
  }

  /** A disc of radius `r` screen px at any zoom (keypoints). */
  fillCircle(cx: number, cy: number, r: number, color: number, segments = 12): void {
    this.reserve(segments + 1, segments * 3);
    const c = this.vertex(cx, cy, color);
    const rr = Math.min(r, OFFSET_MAX);
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      this.vertex(cx, cy, color, Math.cos(t) * rr, Math.sin(t) * rr);
    }
    for (let i = 0; i < segments; i++) this.tri(c, c + 1 + i, c + 1 + ((i + 1) % segments));
  }

  /**
   * The geometry so far as trimmed copies (positions image px, offsets snorm16, colours
   * premultiplied RGBA, triangle indices), or null if empty. Resets the builder.
   */
  take(): MeshArrays | null {
    if (this.iN === 0) {
      this.vn = 0;
      this.baked = false;
      return null;
    }
    const out: MeshArrays = {
      positions: this.pos.slice(0, this.vn * 2),
      offsets: this.off.slice(0, this.vn * 2),
      colors: new Uint8Array(this.col.buffer.slice(0, this.vn * 4)),
      indices: this.idx.slice(0, this.iN),
    };
    this.vn = 0;
    this.iN = 0;
    this.baked = false;
    return out;
  }

  /** The mesh so far, or null if empty. Resets the builder. */
  finish(): Mesh | null {
    const d = this.take();
    if (!d) return null;
    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: d.positions, format: 'float32x2' },
        aOffset: { buffer: d.offsets, format: 'snorm16x2' },
        aColor: { buffer: d.colors, format: 'unorm8x4' },
      },
      indexBuffer: d.indices,
    });
    return new Mesh({ geometry, shader: meshShader() } as never);
  }
}

export interface MeshArrays {
  positions: Float32Array;
  offsets: Int16Array;
  colors: Uint8Array;
  indices: Uint32Array;
}

/** Destroys a mesh from `MeshBuilder.finish` with its geometry (the shader is shared). */
export function destroyBuiltMesh(m: Mesh): void {
  const g = m.geometry;
  m.destroy();
  g.destroy();
}
