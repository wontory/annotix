import { isSource, SOURCE_IDS, SOURCES } from '@/entities/image';
import type { Source } from '@/entities/image';
import { NativeSelect } from '@/shared/ui';

export function ImageSourcePicker({
  source,
  onSource,
}: {
  source: Source;
  onSource: (s: Source) => void;
}) {
  return (
    <NativeSelect
      aria-label="이미지"
      value={source}
      onChange={(e) => isSource(e.target.value) && onSource(e.target.value)}
    >
      {SOURCE_IDS.map((s) => (
        <option key={s} value={s}>
          {SOURCES[s].label}
        </option>
      ))}
    </NativeSelect>
  );
}
