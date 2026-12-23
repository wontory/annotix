/** The label classes of this example. Your product brings its own. */
export const CLASSES = [
  { id: 'cell', name: '세포', color: 0x4c8dff },
  { id: 'tumor', name: '종양', color: 0xff5c5c },
  { id: 'vessel', name: '혈관', color: 0x2fc28a },
  { id: 'artifact', name: '아티팩트', color: 0xffb020 },
] as const;

export const classColor = (id: string | undefined) =>
  CLASSES.find((c) => c.id === id)?.color ?? 0xffffff;

export const className = (id?: string) => CLASSES.find((c) => c.id === id)?.name ?? id ?? '';
