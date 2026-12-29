import { css } from '#styled-system/css/index.js';

import { Button, Dialog, Kbd } from '@/shared/ui';

const SHORTCUTS: [string, string][] = [
  ['H / V', 'Pan · Select'],
  ['B / E / P', 'Box · Ellipse · Polygon'],
  ['M / X', 'Brush · Eraser'],
  ['R / W', 'Ruler · Magic wand'],
  ['1–4', 'Pick a class (also relabels the selection)'],
  ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
  ['Ctrl+C / Ctrl+V', 'Copy / paste the selection'],
  ['Delete', 'Delete the selection'],
  ['Ctrl+] / Ctrl+[', 'Bring to front / send to back'],
  ['Esc', 'Cancel a drag or drawing · Deselect'],
  ['Arrows (Shift)', 'Move the selection by 1 px (10 px)'],
  ['Shift + drag', 'Editing: keep ratio or axis / Select tool on empty space: select an area'],
  ['Alt + drag', 'Resize from the center'],
  ['Alt+click · Double-click', 'Delete a vertex'],
  ['Tab / Shift+Tab', 'Select the next / previous label in view'],
  ['L', 'Lock / unlock the selection (locked labels cannot be edited or deleted)'],
  ['F', 'Go to the selection'],
  ['0', 'Fit the whole image'],
  ['[ / ]', 'Brush size'],
  ['?', 'This help'],
];

const s = {
  list: css({
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    alignItems: 'baseline',
    columnGap: 'gap.distinct',
    rowGap: 'gap.related',
    margin: 'padding.none',
    textStyle: 'body.m',
  }),
  key: css({ margin: 'padding.none', whiteSpace: 'nowrap' }),
  desc: css({ margin: 'padding.none', color: 'fg.neutral.muted' }),
  footer: css({ display: 'flex', justifyContent: 'flex-end' }),
};

export interface ShortcutHelpProps {
  open: boolean;
  onClose: () => void;
}

/** The dialog that lists every keyboard shortcut. */
export function ShortcutHelp({ open, onClose }: ShortcutHelpProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Shortcuts"
      footer={
        <div className={s.footer}>
          <Button variant="solid" tone="primary" onClick={onClose}>
            Close <Kbd>Esc</Kbd>
          </Button>
        </div>
      }
    >
      <dl className={s.list}>
        {SHORTCUTS.map(([keys, description]) => (
          <div key={keys} style={{ display: 'contents' }}>
            <dt className={s.key}>
              <Kbd>{keys}</Kbd>
            </dt>
            <dd className={s.desc}>{description}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
