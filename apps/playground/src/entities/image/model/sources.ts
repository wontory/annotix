import type { Size } from '@annotix/core';

export type Source = 'landscape' | 'slide' | 'gigapixel' | 'photo';

/**
 * A real whole-slide image: OpenSlide's public test data (Hamamatsu NDPI "OS-1", H&E stain),
 * served as Deep Zoom tiles from the OpenSlide demo bucket (CORS enabled).
 */
export const SLIDE = {
  width: 122_880,
  height: 110_592,
  url: 'https://openslide-demo-site.s3.dualstack.us-east-2.amazonaws.com/hamamatsu/os-1/slide_files/',
};

export interface SourceInfo {
  /** Short name for the picker. */
  label: string;
  /** What it is and how it is shown, next to the picker. */
  detail: string;
  size: Size;
  counts: number[];
}

export const SOURCES: Record<Source, SourceInfo> = {
  // Bruegel, The Tower of Babel (1563), Google Art Project scan via Wikimedia Commons (public domain).
  // Tiles are generated locally: pnpm --filter @annotix/playground prepare:image
  landscape: {
    label: '바벨탑 (풍경화)',
    detail: '6.6억 px · OpenSeadragon',
    size: { width: 30_000, height: 21_952 },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  slide: {
    label: '병리 슬라이드',
    detail: '136억 px · OpenSlide 테스트 데이터',
    size: { width: SLIDE.width, height: SLIDE.height },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  gigapixel: {
    label: '합성 기가픽셀',
    detail: '400억 px · 오프라인 생성',
    size: { width: 200_000, height: 200_000 },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  photo: {
    label: '일반 이미지',
    detail: '2,400만 px · PixiJS 뷰포트',
    size: { width: 6000, height: 4000 },
    counts: [100, 1_000, 10_000, 50_000],
  },
};

export const isSource = (s: string | null): s is Source => !!s && s in SOURCES;

export const SOURCE_IDS = Object.keys(SOURCES).filter(isSource);
