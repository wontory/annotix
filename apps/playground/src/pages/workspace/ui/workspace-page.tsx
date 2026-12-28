import { isShapeType } from '@annotix/core';
import type { Annotation, ViewportAdapter } from '@annotix/core';
import { compareStyle } from '@annotix/pixi';
import type { Annotix } from '@annotix/pixi';
import { AnnotixView, useAnnotixSelection } from '@annotix/react';
import OpenSeadragon from 'openseadragon';
import { Fragment, isValidElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { css } from '#styled-system/css/index.js';

import {
  classColor,
  createMasks,
  generateAnnotations,
  imageLabel,
  infoTag,
  isLocked,
  isPrediction,
  LABEL_FONTS,
  LABEL_TEXT,
  maskLookup,
  predictionScore,
  selectionCard,
  toggleLock,
  unlocked,
  useClassCounts,
  useOutsideImage,
} from '@/entities/annotation';
import { createSourceViewport, SOURCES } from '@/entities/image';
import type { Source } from '@/entities/image';
import { Tools } from '@/features/annotate';
import type { ToolId } from '@/features/annotate';
import { addPredictions, removePredictions } from '@/features/compare-predictions';
import {
  canFitBox,
  canTracePolygon,
  clipToImage,
  fitRotatedBoxes,
  isOutsideImage,
  masksToPolygons,
  simplifyShapes,
  vertexCount,
} from '@/features/convert-shape';
import { flashClass } from '@/features/flash-class';
import { History, useFontsReady } from '@/shared/lib';
import { Button, Icon, Kbd, Logo, Separator, Tabs, Tooltip } from '@/shared/ui';
import type { Theme } from '@/shared/ui';
import { ClassPanel } from '@/widgets/class-panel';
import { DataPanel } from '@/widgets/data-panel';
import { DisplayPanel } from '@/widgets/display-panel';
import type { DisplayOptions } from '@/widgets/display-panel';
import { ImageAdjust } from '@/widgets/image-adjust';
import { ImageSourcePicker } from '@/widgets/image-source-picker';
import { LabelList } from '@/widgets/label-list';
import { Minimap } from '@/widgets/minimap';
import { OutsideImageNotice } from '@/widgets/outside-image-notice';
import { PerfPanel } from '@/widgets/perf-panel';
import { PredictionPanel } from '@/widgets/prediction-panel';
import type { PredictionOptions } from '@/widgets/prediction-panel';
import { SelectionSummary } from '@/widgets/selection-summary';
import { ShortcutHelp } from '@/widgets/shortcut-help';
import { StatusBar } from '@/widgets/status-bar';
import { ToolOptions, ToolRail } from '@/widgets/tool-panel';
import { ViewPanel } from '@/widgets/view-panel';

import { makeStyle } from '../lib/annotation-style';
import { useShortcuts } from '../model/use-shortcuts';

const s = {
  app: css({
    display: 'grid',
    gridTemplateAreas: '"head head head" "rail main side"',
    gridTemplateColumns: '[auto minmax(0, 1fr) 360px]',
    gridTemplateRows: '[auto minmax(0, 1fr)]',
    height: 'fill',
    bg: 'bg.canvas.default',
    color: 'fg.neutral.default',
    textStyle: 'body.m',
  }),
  header: css({
    gridArea: 'head',
    display: 'flex',
    alignItems: 'center',
    gap: 'gap.distinct',
    minHeight: 'control.xl',
    paddingInlineStart: 'padding.surface',
    paddingInlineEnd: 'padding.control',
    paddingBlock: 'padding.compact',
    borderBlockEndWidth: 'divider',
    borderBlockEndStyle: 'solid',
    borderBlockEndColor: 'border.neutral.muted',
    bg: 'bg.raised.default',
  }),
  title: css({
    display: 'flex',
    alignItems: 'baseline',
    gap: 'gap.inline',
    margin: 'padding.none',
    textStyle: 'title.s',
    whiteSpace: 'nowrap',
  }),
  subtitle: css({ textStyle: 'body.s', color: 'fg.neutral.subtle' }),
  source: css({ flex: '[0 0 200px]' }),
  detail: css({
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    textStyle: 'body.s',
    color: 'fg.neutral.subtle',
    fontVariantNumeric: 'tabular-nums',
  }),
  spacer: css({ flex: '1' }),
  actions: css({ display: 'flex', alignItems: 'center', gap: 'padding.compact' }),
  rail: css({ gridArea: 'rail', display: 'flex', minHeight: '0', overflowY: 'auto' }),
  main: css({
    gridArea: 'main',
    display: 'flex',
    flexDirection: 'column',
    minWidth: '0',
    minHeight: '0',
  }),
  stage: css({ flex: '1', minHeight: '0', width: 'fill', bg: 'bg.sunken.default' }),
  side: css({
    gridArea: 'side',
    display: 'flex',
    flexDirection: 'column',
    minHeight: '0',
    borderInlineStartWidth: 'divider',
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: 'border.neutral.muted',
    bg: 'bg.raised.default',
  }),
  tabs: css({ flex: '1' }),
};

/** Sections of one inspector tab, divided by rules. */
function stack(nodes: ReactNode[]) {
  return nodes.filter(Boolean).map((node, i) => (
    <Fragment key={isValidElement(node) ? node.key : i}>
      {i > 0 && <Separator />}
      {node}
    </Fragment>
  ));
}

const DEFAULT_DISPLAY: DisplayOptions = {
  fillAlpha: 0.12,
  showMasks: true,
  showTags: true,
  tagLook: 'badge',
  declutter: true,
  showCard: true,
  showImageLabel: false,
};

export interface WorkspacePageProps {
  source: Source;
  onSource: (source: Source) => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
}

export function WorkspacePage({ source, onSource, theme, onTheme }: WorkspacePageProps) {
  const config = SOURCES[source];
  const [engine, setEngine] = useState<Annotix>();
  const [tool, setTool] = useState<ToolId>('pan');
  const [classId, setClassId] = useState<string>('cell');
  const [brushSize, setBrushSize] = useState(24);
  const [wandTolerance, setWandTolerance] = useState(12);
  const [flashed, setFlashed] = useState<string>();
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [count, setCount] = useState(config.counts[1] ?? 0);
  const [loadMs, setLoadMs] = useState<number>();
  const [display, setDisplay] = useState(DEFAULT_DISPLAY);
  const [navLabels, setNavLabels] = useState(true);
  const [minimap, setMinimap] = useState(true);
  const [keepInImage, setKeepInImage] = useState(true);
  const [hiddenClasses, setHiddenClasses] = useState<ReadonlySet<string>>(new Set());
  const [help, setHelp] = useState(false);
  const [tab, setTab] = useState('labels');
  const [pred, setPred] = useState<PredictionOptions>({
    on: false,
    minScore: 0.5,
    show: 'both',
    fade: false,
  });
  const [predCount, setPredCount] = useState(0);
  const style = useMemo(() => {
    const base = makeStyle(hiddenClasses, display.fillAlpha);
    if (!pred.on) return base;
    // Predictions dashed and unfilled, filtered by score: all of it is the style function.
    return compareStyle({
      base,
      isPrediction,
      score: predictionScore,
      minScore: pred.minScore,
      show: pred.show,
      fadeByScore: pred.fade,
    });
  }, [hiddenClasses, display.fillAlpha, pred]);
  const selectedIds = useAnnotixSelection(engine);
  const classCounts = useClassCounts(engine);
  const outside = useOutsideImage(engine);
  const viewerRef = useRef<OpenSeadragon.Viewer>(undefined);
  const getViewer = useCallback(() => viewerRef.current, []);
  const store = useMemo(() => createMasks(config.size), [config.size]);
  const masks = store.masks;
  const loadedFor = useRef<Annotix>(undefined);
  // Mask pixels are colored per class by the app: follow a relabel on undo / redo too.
  const history = useMemo(
    () =>
      engine
        ? new History(engine, (annotation) => {
            if (isShapeType(annotation.shape, 'mask'))
              engine.setMaskStyle(annotation.shape.maskId, {
                color: classColor(annotation.classId),
              });
          })
        : undefined,
    [engine],
  );
  const engineRef = useRef<Annotix>(undefined);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  const createViewport = useCallback(
    (element: HTMLDivElement): Promise<ViewportAdapter> =>
      createSourceViewport(source, element, (viewer) => {
        viewerRef.current = viewer;
      }),
    [source],
  );

  // Load generated annotations imperatively: the fast path for big sets.
  useEffect(() => {
    if (!engine) return;
    const t0 = performance.now();
    // Keep mask objects (incl. ones painted by hand) across reloads of the generated set.
    const keep: Annotation[] =
      loadedFor.current === engine
        ? engine.getAll().filter((annotation) => annotation.shape.type === 'mask')
        : store.annotations;
    loadedFor.current = engine;
    engine.setAnnotations([...generateAnnotations(count, config.size), ...keep]);
    // Reports how long the engine took to load; it is the outside system here.
    // oxlint-disable-next-line react/set-state-in-effect
    setLoadMs(performance.now() - t0);
  }, [engine, count, config.size, store]);

  // Model output for the comparison demo; added again after the labels are reloaded.
  useEffect(() => {
    if (!engine || !pred.on) return;
    // oxlint-disable-next-line react/set-state-in-effect -- the engine is the outside system
    setPredCount(addPredictions(engine));
    return () => removePredictions(engine);
    // A reload replaces every annotation; loadMs changes right after it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- re-add after a reload
  }, [engine, pred.on, loadMs]);

  useEffect(() => {
    if (!engine) return;
    maskLookup.get = (id) => masks.get(id);
    for (const annotation of store.annotations) {
      const mask = masks.get(annotation.shape.maskId);
      if (mask)
        engine.addMask(annotation.shape.maskId, mask, {
          color: classColor(annotation.classId),
          alpha: 0.45,
        });
    }
    return () => {
      for (const id of masks.keys()) engine.removeMask(id);
    };
  }, [engine, masks, store]);

  useEffect(() => {
    if (!engine) return;
    for (const id of masks.keys()) engine.setMaskStyle(id, { visible: display.showMasks });
  }, [engine, display.showMasks, masks]);

  // Decorations: what to draw is up to the app; when and how many is up to annotix.
  const { showTags, tagLook, declutter, showImageLabel, showCard } = display;
  const fontsReady = useFontsReady(LABEL_FONTS, LABEL_TEXT);
  useEffect(() => {
    if (!engine || !showTags || !fontsReady) return;
    engine.addDecorator('info-tag', infoTag(tagLook, declutter));
    return () => engine.removeDecorator('info-tag');
  }, [engine, showTags, tagLook, declutter, fontsReady]);

  useEffect(() => {
    if (!engine || !showImageLabel) return;
    engine.addDecorator('image-label', imageLabel);
    return () => engine.removeDecorator('image-label');
  }, [engine, showImageLabel]);

  // Handy for debugging.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    Object.assign(window, {
      __annotix: engine,
      __viewer: viewerRef.current,
      __OpenSeadragon: OpenSeadragon,
    });
  }, [engine]);

  useEffect(() => {
    if (!engine || !history || !showCard) return;
    engine.addDecorator(
      'selection-card',
      selectionCard(
        {
          onDelete: (id) => {
            const annotation = engine.get(id);
            if (!annotation || isLocked(engine, id)) return;
            engine.remove(id);
            history.push({ kind: 'remove', annotation });
          },
          onFront: (id) => {
            history.group(() => {
              for (const c of engine.bringToFront([id])) history.push({ kind: 'change', ...c });
            });
          },
          onBack: (id) => {
            history.group(() => {
              for (const c of engine.sendToBack([id])) history.push({ kind: 'change', ...c });
            });
          },
          onToBox: (id) => fitRotatedBoxes(engine, history, [id], masks),
          canToBox: canFitBox,
          onToPolygon: (id) => masksToPolygons(engine, history, [id], masks),
          canToPolygon: canTracePolygon,
          onClip: (id) => clipToImage(engine, history, [id]),
          onLock: (id) => toggleLock(engine, [id]),
          // Tolerance in screen px: "what you can't see at this zoom".
          onSimplify: (id) => simplifyShapes(engine, history, [id], 1.5 * engine.pixelSize),
          vertexCount,
          isOutside: (annotation) => isOutsideImage(engine, annotation),
        },
        // Ask the engine, not React state: the card is decided before React re-renders.
        () => engine.getIdsWithState('selected').length === 1,
      ),
    );
    return () => engine.removeDecorator('selection-card');
  }, [engine, history, showCard, masks]);

  // One card for one selection; several selected → the side panel summarizes instead.
  const multi = selectedIds.length > 1;
  useEffect(() => {
    engine?.refreshDecorators();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- re-evaluate the card filter when single/multi flips
  }, [engine, multi]);

  useShortcuts(engineRef, history, {
    setTool,
    toggleHelp: () => setHelp((h) => !h),
    closeHelp: () => setHelp(false),
    resizeBrush: (d) => setBrushSize((n) => Math.min(200, Math.max(2, n + d))),
    pickClass: (cls) => {
      const current = engineRef.current;
      setClassId(cls);
      if (current) flashClass(current, cls, classColor(cls));
      setFlashed(cls);
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlashed(undefined), 1000);
      if (!current) return;
      // With a selection, the number also relabels it (one undo step for all).
      const relabel = () => {
        for (const id of unlocked(current, current.getIdsWithState('selected'))) {
          const before = current.get(id);
          if (!before || before.classId === cls) continue;
          const after = { ...before, classId: cls };
          current.update(after);
          if (isShapeType(after.shape, 'mask'))
            current.setMaskStyle(after.shape.maskId, { color: classColor(cls) });
          history?.push({ kind: 'change', before, after });
        }
      };
      if (history) history.group(relabel);
      else relabel();
    },
  });

  const labelsTab = stack([
    engine && outside.length > 0 && (
      <OutsideImageNotice key="outside" engine={engine} history={history} ids={outside} />
    ),
    <ClassPanel
      key="classes"
      classId={classId}
      onClassId={setClassId}
      counts={classCounts}
      hidden={hiddenClasses}
      onToggleHidden={(id) => {
        const next = new Set(hiddenClasses);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setHiddenClasses(next);
      }}
      flashed={flashed}
    />,
    engine && multi && (
      <SelectionSummary key="selection" engine={engine} history={history} masks={masks} />
    ),
    engine && <LabelList key="labels" engine={engine} />,
  ]);
  const displayTab = stack([
    <DisplayPanel
      key="display"
      display={display}
      onDisplay={(patch) => setDisplay((d) => ({ ...d, ...patch }))}
    />,
    <PredictionPanel
      key="predictions"
      options={pred}
      count={predCount}
      onOptions={(patch) => setPred((p) => ({ ...p, ...patch }))}
    />,
    <ViewPanel
      key="view"
      engine={engine}
      viewer={getViewer}
      minimap={minimap}
      onMinimap={setMinimap}
      navLabels={navLabels}
      onNavLabels={setNavLabels}
    />,
  ]);
  const imageTab = stack([<ImageAdjust key="image" engine={engine} gamma={source !== 'photo'} />]);
  const dataTab = stack([
    engine && (
      <DataPanel
        key="data"
        engine={engine}
        history={history}
        masks={masks}
        fileName={`${source}.jpg`}
      />
    ),
    <PerfPanel
      key="perf"
      engine={engine}
      counts={config.counts}
      count={count}
      onCount={setCount}
      loadMs={loadMs}
    />,
  ]);
  const nextTheme = theme === 'dark' ? 'light' : 'dark';

  return (
    <div className={s.app}>
      <header className={s.header}>
        <h1 className={s.title}>
          <Logo />
          Annotix <span className={s.subtitle}>Playground</span>
        </h1>
        <Separator orientation="vertical" />
        <div className={s.source}>
          <ImageSourcePicker source={source} onSource={onSource} />
        </div>
        <span className={s.detail}>
          {config.size.width.toLocaleString()} × {config.size.height.toLocaleString()} ·{' '}
          {config.detail}
        </span>
        <span className={s.spacer} />
        <div className={s.actions}>
          <Button variant="ghost" onClick={() => setHelp(true)}>
            <Icon name="keyboard" />
            Shortcuts <Kbd>?</Kbd>
          </Button>
          <Tooltip
            placement="bottom"
            content={nextTheme === 'light' ? 'Light theme' : 'Dark theme'}
          >
            {(trigger) => (
              <Button
                {...trigger}
                variant="ghost"
                aria-label={nextTheme === 'light' ? 'Light theme' : 'Dark theme'}
                onClick={() => onTheme(nextTheme)}
              >
                <Icon name={theme === 'dark' ? 'moon' : 'sun'} />
              </Button>
            )}
          </Tooltip>
        </div>
      </header>

      <nav className={s.rail} aria-label="Toolbar">
        <ToolRail tool={tool} onTool={setTool} />
      </nav>

      <main className={s.main}>
        <ToolOptions
          tool={tool}
          brushSize={brushSize}
          onBrushSize={setBrushSize}
          wandTolerance={wandTolerance}
          onWandTolerance={setWandTolerance}
          keepInImage={keepInImage}
          onKeepInImage={setKeepInImage}
        />
        <AnnotixView
          className={`stage ${s.stage}`}
          createViewport={createViewport}
          annotationStyle={style}
          onReady={setEngine}
          onError={(e) => console.error(e)}
        >
          {history && (
            <Tools
              tool={tool}
              classId={classId}
              brushSize={brushSize}
              wandTolerance={wandTolerance}
              history={history}
              masks={masks}
              keepInImage={keepInImage}
            />
          )}
          <StatusBar />
          {minimap && (
            <Minimap engine={engine} source={source} labels={navLabels} hidden={hiddenClasses} />
          )}
        </AnnotixView>
      </main>

      <aside className={s.side}>
        <Tabs
          className={s.tabs}
          label="Inspector"
          value={tab}
          onValueChange={setTab}
          items={[
            { value: 'labels', label: 'Labels', content: labelsTab },
            { value: 'display', label: 'Display', content: displayTab },
            { value: 'image', label: 'Image', content: imageTab },
            { value: 'data', label: 'Data', content: dataTab },
          ]}
        />
      </aside>
      <ShortcutHelp open={help} onClose={() => setHelp(false)} />
    </div>
  );
}
