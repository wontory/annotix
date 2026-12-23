import { css, sva } from '#styled-system/css/index.js';
import type { SystemStyleObject } from '#styled-system/types/index.js';

const cardRecipe = sva({
  slots: ['root', 'header', 'title', 'description', 'body', 'footer'],
  base: {
    root: {
      display: 'flex',
      flexDirection: 'column',
      gap: 'gap.section',
      padding: 'padding.surface',
      rounded: 'surface',
      borderWidth: 'divider',
      borderStyle: 'solid',
      borderColor: 'border.neutral.muted',
      bg: 'bg.raised.default',
      boxShadow: 'raised',
      color: 'fg.neutral.default',
      _highContrast: { borderColor: 'system.canvasText' },
    },
    header: {
      display: 'flex',
      flexDirection: 'column',
      gap: 'gap.inline',
    },
    title: {
      margin: 'padding.none',
      textStyle: 'title.s',
      color: 'fg.neutral.default',
      textWrap: 'balance',
    },
    description: {
      margin: 'padding.none',
      textStyle: 'body.m',
      color: 'fg.neutral.muted',
    },
    body: {
      display: 'flex',
      flexDirection: 'column',
      gap: 'gap.related',
      textStyle: 'body.m',
    },
    footer: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 'gap.related',
    },
  },
});

/**
 * A card surface for markup built outside React (HTML decorators): the card styles merged with
 * `overrides` into one class list, so an override replaces the card value instead of competing
 * with it.
 */
export const cardClass = (overrides: SystemStyleObject = {}) =>
  css(cardRecipe.raw().root as SystemStyleObject, overrides);
