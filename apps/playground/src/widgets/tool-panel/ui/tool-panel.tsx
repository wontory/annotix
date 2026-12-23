import { Fragment } from 'react';

import { css } from '#styled-system/css/index.js';

import type { ToolId } from '@/features/annotate';
import { Icon, type IconName, Kbd, Separator, Slider, Switch, Toggle, Tooltip } from '@/shared/ui';

export const TOOLS: { id: ToolId; label: string; key: string; group: number }[] = [
  { id: 'pan', label: '이동', key: 'h', group: 0 },
  { id: 'select', label: '선택', key: 'v', group: 0 },
  { id: 'bbox', label: '박스', key: 'b', group: 1 },
  { id: 'ellipse', label: '원/타원', key: 'e', group: 1 },
  { id: 'polygon', label: '폴리곤', key: 'p', group: 1 },
  { id: 'brush', label: '브러시', key: 'm', group: 2 },
  { id: 'eraser', label: '지우개', key: 'x', group: 2 },
  { id: 'wand', label: '마술봉', key: 'w', group: 2 },
  { id: 'measure', label: '자 (거리)', key: 'r', group: 3 },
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

export function ToolRail({ tool, onTool }: { tool: ToolId; onTool: (t: ToolId) => void }) {
  return (
    <fieldset className={s.rail} aria-label="도구">
      {TOOLS.map((t, i) => (
        <Fragment key={t.id}>
          {i > 0 && TOOLS[i - 1]?.group !== t.group && <Separator />}
          <Tooltip
            placement="right"
            content={
              <>
                {t.label} <span className={s.tipKey}>{t.key.toUpperCase()}</span>
              </>
            }
          >
            {(trigger) => (
              <Toggle
                {...trigger}
                size="md"
                aria-label={t.label}
                pressed={tool === t.id}
                onPressedChange={() => onTool(t.id)}
              >
                <Icon name={t.id as IconName} />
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
  onBrushSize: (n: number) => void;
  wandTolerance: number;
  onWandTolerance: (n: number) => void;
  keepInImage: boolean;
  onKeepInImage: (on: boolean) => void;
}

/** The bar over the viewer: what the current tool does and its settings. */
export function ToolOptions(p: ToolOptionsProps) {
  const t = TOOLS.find((x) => x.id === p.tool);
  const hint = hintFor(p.tool);
  return (
    <div className={s.bar} role="toolbar" aria-label="도구 옵션">
      <span className={s.name}>
        <Icon name={p.tool as IconName} />
        {t?.label}
        <Kbd>{t?.key.toUpperCase()}</Kbd>
      </span>
      {(p.tool === 'brush' || p.tool === 'eraser') && (
        <Slider
          inline
          size="sm"
          className={s.slider}
          label="크기"
          min={2}
          max={200}
          value={p.brushSize}
          format={(v) => `${v}px`}
          onValueChange={p.onBrushSize}
        />
      )}
      {p.tool === 'wand' && (
        <Slider
          inline
          size="sm"
          className={s.slider}
          label="색 허용 범위"
          min={1}
          max={60}
          value={p.wandTolerance}
          format={(v) => `${v}%`}
          onValueChange={p.onWandTolerance}
        />
      )}
      {DRAWS.has(p.tool) && (
        <Switch size="sm" checked={p.keepInImage} onCheckedChange={p.onKeepInImage}>
          이미지 밖으로 못 나가게
        </Switch>
      )}
      <Separator orientation="vertical" />
      <p className={`hint ${s.hint}`} title={hint}>
        {hint}
      </p>
    </div>
  );
}

function hintFor(t: ToolId): string {
  switch (t) {
    case 'pan':
      return '드래그로 이동, 휠로 확대/축소';
    case 'select':
      return '클릭 선택 → 핸들로 크기·회전·꼭짓점 편집, 몸통 드래그로 이동(Shift 축 고정). 방향키 미세 이동, 1~4 클래스 변경, Shift+클릭·드래그로 여러 개 선택, Alt+클릭·더블클릭 꼭짓점 삭제';
    case 'bbox':
    case 'ellipse':
      return '드래그해서 그리기. Shift를 누르면 정사각형/정원';
    case 'polygon':
      return '클릭으로 꼭짓점 추가. 첫 점을 누르거나 더블클릭/Enter로 완료, Esc로 취소';
    case 'wand':
      return '비슷한 색 영역을 폴리곤으로. 올리면 미리보기, 클릭으로 만들기. Shift+클릭 더하기, Alt+클릭 빼기. 확대할수록 정밀합니다';
    case 'measure':
      return '드래그해서 거리 측정 (이미지 px). Shift로 15° 단위 고정, Esc로 지우기';
    case 'brush':
    case 'eraser':
      return t === 'brush'
        ? '한 번 그을 때마다 새 마스크 객체. Shift+드래그는 선택된 마스크에 더해 칠하기. [ ] 크기'
        : '선택된 마스크(없으면 누른 곳의 마스크)를 지웁니다. [ ] 크기';
  }
}
