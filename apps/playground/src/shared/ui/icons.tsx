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

// Line icons; size comes from the surrounding text (1em), color from currentColor.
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
  light: Sun,
  dark: Moon,
  keyboard: Keyboard,
  show: Eye,
  hide: EyeOff,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
}

/** Draws a line icon by name. Hidden from screen readers, so an icon-only button needs a label. */
export function Icon({ name }: IconProps) {
  const Glyph = ICONS[name];
  return <Glyph aria-hidden="true" focusable="false" size="1em" strokeWidth={1.75} />;
}
