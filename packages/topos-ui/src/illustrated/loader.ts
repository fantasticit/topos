import { ART_NAMES } from './art-names.js';

export type ArtworkKind = 'button' | 'toggle' | 'slider' | 'checkbox' | 'input' | 'progress';

export interface ArtworkElement extends HTMLElement {
  ready?: boolean;
  value?: string | number;
  checked?: boolean;
  set?(value: number | boolean, quiet?: boolean): void;
  impact?(): void;
  changed?(quiet?: boolean): void;
  frame?(time: number, delta: number): void;
  disconnectedCallback?(): void;
  fit?(): void;
}

interface IllustrationClock {
  readonly now: number;
  readonly calm: boolean;
  paused: boolean;
  art(name: string): HTMLImageElement | undefined;
}

const loaders = {
  button: () => import('@topos/rubber-hose-assets/button'),
  toggle: () => import('@topos/rubber-hose-assets/toggle'),
  slider: () => import('@topos/rubber-hose-assets/slider'),
  checkbox: () => import('@topos/rubber-hose-assets/checkbox'),
  input: () => import('@topos/rubber-hose-assets/input'),
  progress: () => import('@topos/rubber-hose-assets/progress'),
};
let configured = false;

export function illustrationClock(): IllustrationClock | undefined {
  return (window as Window & { RubberHose?: IllustrationClock }).RubberHose;
}

export async function loadArtwork(kind: ArtworkKind): Promise<void> {
  if (customElements.get(`hose-${kind}`) === undefined) {
    const module = await loaders[kind]();
    module.register();
  }
  const clock = illustrationClock();
  await Promise.allSettled(ART_NAMES[kind].map((name) => clock?.art(name)?.decode()));
  if (!configured && clock !== undefined) {
    const systemCalm = Object.getOwnPropertyDescriptor(clock, 'calm')?.get;
    Object.defineProperty(clock, 'calm', {
      get: () =>
        systemCalm?.call(clock) === true || document.documentElement.dataset['motion'] === 'reduce',
    });
    configured = true;
  }
}
