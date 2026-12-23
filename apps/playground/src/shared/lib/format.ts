/** `0xRRGGBB` → `#rrggbb`. */
export const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Bytes as KB below a megabyte, MB above. */
export function mb(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)}MB`
    : `${(bytes / 1024).toFixed(0)}KB`;
}
