// @vitest-environment jsdom
import type { Annotation, ViewportAdapter } from '@annotix/core';
import type { Annotix } from '@annotix/pixi';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnnotixView, useAnnotix, useAnnotixEvent, useAnnotixSelection } from '../src';

type Listener = (event: unknown) => void;

interface FakeControls {
  emit(type: string, event: unknown): void;
  select(ids: string[], flags?: string[]): void;
}

/** Stands in for the engine: jsdom has no WebGL. Only has what the bindings call. */
function fakeEngine(): Annotix & FakeControls {
  const listeners = new Map<string, Set<Listener>>();
  let selected: string[] = [];
  return Object.assign(Object.create(null), {
    setAnnotations: vi.fn<(list: readonly Annotation[]) => void>(),
    add: vi.fn<(list: Annotation[]) => void>(),
    update: vi.fn<(list: Annotation[]) => void>(),
    remove: vi.fn<(ids: string[]) => void>(),
    setStyle: vi.fn<() => void>(),
    destroy: vi.fn<() => void>(),
    getIdsWithState: () => [...selected],
    on(type: string, listener: Listener) {
      const set = listeners.get(type) ?? new Set();
      listeners.set(type, set.add(listener));
      return () => set.delete(listener);
    },
    emit(type: string, event: unknown) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
    select(ids: string[], flags = ['selected']) {
      selected = ids;
      this.emit('statechange', { flags });
    },
  });
}

let engine: ReturnType<typeof fakeEngine>;
const createAnnotix = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('@annotix/pixi', () => ({ createAnnotix }));

const element = document.createElement('div');
const viewport: ViewportAdapter = {
  mountElement: element,
  eventElement: element,
  imageSize: { width: 100, height: 100 },
  getTransform: () => ({ x: 0, y: 0, scale: 1, rotation: 0 }),
  getSize: () => ({ width: 100, height: 100 }),
  setNavigationEnabled: () => {},
  onChange: () => () => {},
  destroy: () => {},
};
const box = (id: string): Annotation => ({
  id,
  shape: { type: 'bbox', x: 0, y: 0, width: 1, height: 1 },
});

beforeEach(() => {
  engine = fakeEngine();
  createAnnotix.mockReset().mockImplementation(() => Promise.resolve(engine));
});
afterEach(cleanup);

describe('AnnotixView', () => {
  it('creates the engine, gives it to its children and destroys it on unmount', async () => {
    function Child() {
      return <p>{useAnnotix() === engine ? 'ready' : 'wrong engine'}</p>;
    }
    const onReady = vi.fn<(engine: Annotix) => void>();
    const view = render(
      <AnnotixView createViewport={() => viewport} onReady={onReady}>
        <Child />
      </AnnotixView>,
    );
    expect(screen.queryByText('ready')).toBeNull();
    await screen.findByText('ready');
    expect(onReady).toHaveBeenCalledWith(engine);
    view.unmount();
    expect(engine.destroy).toHaveBeenCalledTimes(1);
  });

  it('sends only what changed between two lists', async () => {
    const [first, second, third] = [box('a'), box('b'), box('c')];
    const show = (list: Annotation[]) => (
      <AnnotixView createViewport={() => viewport} annotations={list} />
    );
    const view = render(show([first, second]));
    await waitFor(() => expect(engine.setAnnotations).toHaveBeenCalledWith([first, second]));

    const moved = box('b');
    view.rerender(show([moved, third]));
    expect(engine.remove).toHaveBeenCalledWith(['a']);
    expect(engine.add).toHaveBeenCalledWith([third]);
    expect(engine.update).toHaveBeenCalledWith([moved]);
    expect(engine.setAnnotations).toHaveBeenCalledTimes(1);
  });

  it('reports a viewport that fails to open', async () => {
    const error = new Error('no image');
    const onError = vi.fn<(error: unknown) => void>();
    render(<AnnotixView createViewport={() => Promise.reject(error)} onError={onError} />);
    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  });
});

describe('hooks', () => {
  it('useAnnotix throws outside a view', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useAnnotix())).toThrow('inside <AnnotixView>');
    quiet.mockRestore();
  });

  it('useAnnotixEvent calls the latest handler and unsubscribes', () => {
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    const hook = renderHook(({ handler }) => useAnnotixEvent(engine, 'viewchange', handler), {
      initialProps: { handler: first },
    });
    hook.rerender({ handler: second });
    engine.emit('viewchange', {});
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    hook.unmount();
    engine.emit('viewchange', {});
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('useAnnotixSelection follows the selected ids', () => {
    const { result } = renderHook(() => useAnnotixSelection(engine));
    expect(result.current).toEqual([]);
    act(() => engine.select(['a']));
    expect(result.current).toEqual(['a']);
    const before = result.current;
    act(() => engine.select(['a']));
    expect(result.current).toBe(before);
  });
});
