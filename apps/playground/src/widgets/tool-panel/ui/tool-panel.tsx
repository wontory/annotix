import { Fragment } from 'react';

import { css } from '#styled-system/css/index.js';

import type { ToolId } from '@/features/annotate';
import { Icon, Kbd, Separator, Slider, Switch, Toggle, Tooltip } from '@/shared/ui';

export const TOOLS: { id: ToolId; label: string; key: string; group: number }[] = [
  { id: 'pan', label: 'Pan', key: 'h', group: 0 },
  { id: 'select', label: 'Select', key: 'v', group: 0 },
  { id: 'bbox', label: 'Box', key: 'b', group: 1 },
  { id: 'ellipse', label: 'Ellipse', key: 'e', group: 1 },
  { id: 'polygon', label: 'Polygon', key: 'p', group: 1 },
  { id: 'brush', label: 'Brush', key: 'm', group: 2 },
  { id: 'eraser', label: 'Eraser', key: 'x', group: 2 },
  { id: 'wand', label: 'Magic wand', key: 'w', group: 2 },
  { id: 'measure', label: 'Ruler', key: 'r', group: 3 },
];

// Tools that create or move shapes: the only ones the image-bounds clamp applies to.
const DRAWS = new Set<ToolId>(['select', 'bbox', 'ellipse', 'polygon', 'brush', 'wand']);

const s = {
  rail: css({
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 'padding.compact',
    margin: 'padding.none',
    paddingBlock: 'padding.control',
    paddingInline: 'padding.control',
    border: 'none',
    borderInlineEndWidth: 'divider',
    borderInlineEndStyle: 'solid',
    borderInlineEndColor: 'border.neutral.muted',
    bg: 'bg.raised.default',
    '& > hr': {
      alignSelf: 'stretch',
      marginInline: 'padding.control',
      marginBlock: 'padding.compact',
    },
    '& button': { width: 'control.lg', height: 'control.lg' },
    '& button > svg': { width: 'icon.md', height: 'icon.md' },
    // Idle tools are bare icons; the active one keeps the pressed look.
    '& button:not([data-state=on])': {
      borderColor: 'bg.transparent.default',
      bg: 'bg.transparent.default',
    },
  }),
  tipKey: css({
    color: 'fg.onEmphasis.default',
    opacity: 0.7,
    textStyle: 'code',
    fontSize: '[11px]',
  }),
  bar: css({
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.distinct',
    minHeight: 'control.xl',
    paddingInline: 'padding.surface',
    borderBlockEndWidth: 'divider',
    borderBlockEndStyle: 'solid',
    borderBlockEndColor: 'border.neutral.muted',
    bg: 'bg.raised.default',
    minWidth: '0',
  }),
  name: css({
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.inline',
    textStyle: 'label.m',
    whiteSpace: 'nowrap',
    '& > svg': { width: 'icon.sm', height: 'icon.sm', color: 'fg.primary.default' },
  }),
  slider: css({ width: '[240px]', flexShrink: 0 }),
  hint: css({
    flex: '1',
    minWidth: '0',
    margin: 'padding.none',
    textStyle: 'body.s',
    color: 'fg.neutral.subtle',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
};

export interface ToolRailProps {
  tool: ToolId;
  onTool: (tool: ToolId) => void;
}

/** The column of tool buttons beside the viewer, each with its shortcut in a tooltip. */
export function ToolRail({ tool, onTool }: ToolRailProps) {
  return (
    <fieldset className={s.rail} aria-label="Tools">
      {TOOLS.map((item, i) => (
        <Fragment key={item.id}>
          {i > 0 && TOOLS[i - 1]?.group !== item.group && <Separator />}
          <Tooltip
            placement="right"
            content={
              <>
                {item.label} <span className={s.tipKey}>{item.key.toUpperCase()}</span>
              </>
            }
          >
            {(trigger) => (
              <Toggle
                {...trigger}
                size="md"
                aria-label={item.label}
                pressed={tool === item.id}
                onPressedChange={() => onTool(item.id)}
              >
                <Icon name={item.id} />
              </Toggle>
            )}
          </Tooltip>
        </Fragment>
      ))}
    </fieldset>
  );
}

export interface ToolOptionsProps {
  tool: ToolId;
  brushSize: number;
  onBrushSize: (size: number) => void;
  wandTolerance: number;
  onWandTolerance: (tolerance: number) => void;
  keepInImage: boolean;
  onKeepInImage: (on: boolean) => void;
}

/** The bar over the viewer: what the current tool does and its settings. */
export function ToolOptions({
  tool,
  brushSize,
  onBrushSize,
  wandTolerance,
  onWandTolerance,
  keepInImage,
  onKeepInImage,
}: ToolOptionsProps) {
  const current = TOOLS.find((item) => item.id === tool);
  const hint = hintFor(tool);
  return (
    <div className={s.bar} role="toolbar" aria-label="Tool options">
      <span className={s.name}>
        <Icon name={tool} />
        {current?.label}
        <Kbd>{current?.key.toUpperCase()}</Kbd>
      </span>
      {(tool === 'brush' || tool === 'eraser') && (
        <Slider
          inline
          size="sm"
          className={s.slider}
          label="Size"
          min={2}
          max={200}
          value={brushSize}
          format={(value) => `${value} px`}
          onValueChange={onBrushSize}
        />
      )}
      {tool === 'wand' && (
        <Slider
          inline
          size="sm"
          className={s.slider}
          label="Color tolerance"
          min={1}
          max={60}
          value={wandTolerance}
          format={(value) => `${value}%`}
          onValueChange={onWandTolerance}
        />
      )}
      {DRAWS.has(tool) && (
        <Switch size="sm" checked={keepInImage} onCheckedChange={onKeepInImage}>
          Keep inside the image
        </Switch>
      )}
      <Separator orientation="vertical" />
      <p className={s.hint} title={hint}>
        {hint}
      </p>
    </div>
  );
}

function hintFor(tool: ToolId): string {
  switch (tool) {
    case 'pan':
      return 'Drag to pan, scroll to zoom';
    case 'select':
      return 'Click to select, then resize, rotate or edit vertices with the handles; drag the body to move (Shift locks the axis). Arrows nudge, 1–4 change the class, Shift+click or drag selects several, Alt+click or double-click deletes a vertex';
    case 'bbox':
    case 'ellipse':
      return 'Drag to draw. Hold Shift for a square or circle';
    case 'polygon':
      return 'Click to add vertices. Click the first point, double-click or press Enter to finish, Esc to cancel';
    case 'wand':
      return 'Turns an area of similar color into a polygon. Hover to preview, click to create, Shift+click to add, Alt+click to subtract. Zoom in for more precision';
    case 'measure':
      return 'Drag to measure a distance (image px). Shift snaps to 15°, Esc clears';
    case 'brush':
    case 'eraser':
      return tool === 'brush'
        ? 'Each stroke makes a new mask. Shift+drag paints onto the selected mask. [ ] size'
        : 'Erases the selected mask, or the one you press on. [ ] size';
  }
}
