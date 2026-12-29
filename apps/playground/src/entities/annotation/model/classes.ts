/** The label classes of this example. A real product brings its own. */
export const CLASSES = [
  { id: 'cell', name: 'Cell', color: 0x4c8dff },
  { id: 'tumor', name: 'Tumor', color: 0xff5c5c },
  { id: 'vessel', name: 'Vessel', color: 0x2fc28a },
  { id: 'artifact', name: 'Artifact', color: 0xffb020 },
] as const;

/** Color of a class as `0xRRGGBB`; white for an unknown one. */
export function classColor(id: string | undefined): number {
  return CLASSES.find((labelClass) => labelClass.id === id)?.color ?? 0xffffff;
}

/** Display name of a class; the id itself for an unknown one. */
export function className(id: string | undefined): string {
  return CLASSES.find((labelClass) => labelClass.id === id)?.name ?? id ?? '';
}
