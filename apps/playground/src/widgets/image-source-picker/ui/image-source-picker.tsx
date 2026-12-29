import { SOURCE_IDS, SOURCES } from '@/entities/image';
import type { Source } from '@/entities/image';
import { Select } from '@/shared/ui';

const ITEMS = SOURCE_IDS.map((source) => [source, SOURCES[source].label] as const);

export interface ImageSourcePickerProps {
  source: Source;
  onSource: (source: Source) => void;
}

/** Picks the image to open. */
export function ImageSourcePicker({ source, onSource }: ImageSourcePickerProps) {
  return <Select label="Image" value={source} onValueChange={onSource} items={ITEMS} />;
}
