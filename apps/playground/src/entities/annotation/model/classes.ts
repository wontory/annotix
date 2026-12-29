/** The label classes of this example. Your product brings its own. */
export const CLASSES = [
  { id: 'cell', name: 'Cell', color: 0x4c8dff },
  { id: 'tumor', name: 'Tumor', color: 0xff5c5c },
  { id: 'vessel', name: 'Vessel', color: 0x2fc28a },
  { id: 'artifact', name: 'Artifact', color: 0xffb020 },
] as const;

export const classColor = (id: string | undefined) =>
  CLASSES.find((labelClass) => labelClass.id === id)?.color ?? 0xffffff;

export const className = (id?: string) =>
  CLASSES.find((labelClass) => labelClass.id === id)?.name ?? id ?? '';
