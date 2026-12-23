import { SOURCES, type Source } from '@/entities/image';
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
      onChange={(e) => onSource(e.target.value as Source)}
    >
      {(Object.keys(SOURCES) as Source[]).map((s) => (
        <option key={s} value={s}>
          {SOURCES[s].label}
        </option>
      ))}
    </NativeSelect>
  );
}
