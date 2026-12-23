import {
  Brush,
  Circle,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Keyboard,
  Moon,
  MousePointer2,
  Pentagon,
  Ruler,
  Square,
  Sun,
  WandSparkles,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/** Line icons; size comes from the surrounding text (1em), color from currentColor. */
const ICONS = {
  pan: Hand,
  select: MousePointer2,
  bbox: Square,
  ellipse: Circle,
  polygon: Pentagon,
  brush: Brush,
  eraser: Eraser,
  measure: Ruler,
  wand: WandSparkles,
  sun: Sun,
  moon: Moon,
  keyboard: Keyboard,
  show: Eye,
  hide: EyeOff,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  const C = ICONS[name];
  return <C aria-hidden="true" focusable="false" size={16} strokeWidth={1.75} />;
}
