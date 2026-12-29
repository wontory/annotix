import { describe, expect, it } from 'vitest';

import { Emitter } from '../src';

describe('Emitter', () => {
  it('runs listeners by priority, then in subscription order', () => {
    const emitter = new Emitter<{ change: number }>();
    const order: string[] = [];
    emitter.on('change', () => order.push('first'));
    emitter.on('change', () => order.push('second'));
    emitter.on('change', () => order.push('urgent'), 10);
    emitter.emit('change', 1);
    expect(order).toEqual(['urgent', 'first', 'second']);
  });

  it('removes only its own registration of a listener added twice', () => {
    const emitter = new Emitter<{ change: number }>();
    const order: string[] = [];
    const listener = () => order.push('twice');
    emitter.on('change', listener, 10);
    emitter.on('change', () => order.push('middle'), 5);
    const removeLast = emitter.on('change', listener);
    removeLast();
    removeLast();
    emitter.emit('change', 1);
    expect(order).toEqual(['twice', 'middle']);
  });
});
