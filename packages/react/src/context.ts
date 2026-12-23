import type { Annotix } from '@annotix/pixi';
import { createContext } from 'react';

/** Null until the engine of the closest `<AnnotixView>` is ready. */
export const EngineContext = createContext<Annotix | null>(null);
