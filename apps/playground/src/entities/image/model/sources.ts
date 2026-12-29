import type { Size } from '@annotix/core';

export type Source = 'landscape' | 'slide' | 'gigapixel' | 'photo';

/**
 * A real whole-slide image: TCGA-DU-7300 (TCGA-LGG, FFPE H&E, CC BY 3.0) from the NCI Imaging
 * Data Commons, read straight from its public DICOMweb proxy for viewers (CORS enabled).
 * The DICOM pyramid has 1×, 4×, 16× and 32× levels of 240 px frames plus a thumbnail.
 */
export const SLIDE = {
  width: 111_552,
  height: 63_155,
  dicomweb:
    'https://proxy.imaging.datacommons.cancer.gov/current/viewer-only-no-downloads-see-tinyurl-dot-com-slash-3j3d9jyp/dicomWeb',
  study: '2.25.147491078891690248552488589436202370211',
  series: '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.2.0',
  frame: 240,
  /** Downsample → SOP Instance UID, finest first. */
  levels: [
    [1, '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.8.0'],
    [4, '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.22.0'],
    [16, '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.29.0'],
    [32, '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.36.0'],
  ] as const,
  /** One 1024 × 579 frame of the whole slide. */
  thumbnail: '1.3.6.1.4.1.5962.99.1.1471805016.1464679391.1637854377560.15.0',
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
    label: 'Tower of Babel',
    detail: '660 MP painting · OpenSeadragon',
    size: { width: 30_000, height: 21_952 },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  slide: {
    label: 'Pathology slide',
    detail: '7 GP · TCGA-LGG (NCI IDC, CC BY 3.0)',
    size: { width: SLIDE.width, height: SLIDE.height },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  gigapixel: {
    label: 'Synthetic gigapixel',
    detail: '40 GP · generated offline',
    size: { width: 200_000, height: 200_000 },
    counts: [1_000, 10_000, 100_000, 300_000],
  },
  photo: {
    label: 'Plain image',
    detail: '24 MP · PixiJS viewport',
    size: { width: 6000, height: 4000 },
    counts: [100, 1_000, 10_000, 50_000],
  },
};

export function isSource(value: string | null): value is Source {
  return value !== null && value in SOURCES;
}

export const SOURCE_IDS = Object.keys(SOURCES).filter(isSource);
