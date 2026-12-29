import { useEffect, useState } from 'react';

/**
 * True once the given faces (CSS `font` shorthands) have loaded for `text`. Canvas text bakes
 * glyphs on first use, so drawing before then would keep the fallback font for good. Fonts split
 * by unicode-range (CJK) only fetch the slices `text` touches, so pass every character that will
 * be drawn.
 */
export function useFontsReady(faces: readonly string[], text?: string): boolean {
  const key = faces.join('|');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all(key.split('|').map((face) => document.fonts.load(face, text)))
      // A missing font is no reason to show no labels: draw with the fallback.
      .catch(() => {})
      .then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [key, text]);
  return ready;
}
