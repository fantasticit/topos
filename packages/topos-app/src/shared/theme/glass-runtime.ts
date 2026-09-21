import {
  applyGlassMode,
  installGlassMode,
  type GlassMode,
  type TransparencyQuery,
} from '@/shared/theme/glass-capability.js';

interface HyaliteOptions {
  readonly bevel?: number;
  readonly thickness?: number;
  readonly slope?: number;
  readonly shape?: 'circle' | 'squircle' | 'lip';
  readonly blur?: number;
  readonly dispersion?: number;
  readonly shade?: number;
  readonly rim?: number;
  readonly edgeW?: number;
  readonly sat?: number;
  readonly edge?: number;
  readonly light?: number;
  readonly smooth?: number;
  readonly materialize?: number;
  readonly settle?: number;
}

interface GlassWatcher {
  stop(): void;
}

export interface GlassEngine {
  supported(): boolean;
  watch(root: Element, selector: string, options?: HyaliteOptions): GlassWatcher;
}

interface GlassRuntimeOptions {
  readonly root: HTMLElement;
  readonly surfaces: Element;
  readonly query: TransparencyQuery;
  readonly chromiumCandidate: boolean;
  readonly loadEngine: () => Promise<GlassEngine>;
}

const SURFACES: readonly { readonly selector: string; readonly options: HyaliteOptions }[] = [
  {
    selector: "[data-glass-surface='workspace']",
    options: {
      bevel: 18,
      thickness: 10,
      slope: 0.72,
      shape: 'squircle',
      blur: 3,
      dispersion: 0.15,
      shade: 0.12,
      rim: 0.32,
      edgeW: 4,
      sat: 0.98,
      edge: 0.18,
      light: -140,
      smooth: 1,
      settle: 140,
    },
  },
  {
    selector: "[data-glass-surface='navigation']",
    options: {
      bevel: 24,
      thickness: 17,
      slope: 0.88,
      shape: 'squircle',
      blur: 5,
      dispersion: 0.3,
      shade: 0.18,
      rim: 0.62,
      edgeW: 5,
      sat: 0.96,
      edge: 0.3,
      light: -140,
      smooth: 1,
      settle: 120,
    },
  },
  {
    selector: "[data-glass-surface='composer']",
    options: {
      bevel: 22,
      thickness: 18,
      slope: 0.94,
      shape: 'squircle',
      blur: 7,
      dispersion: 0.42,
      shade: 0.22,
      rim: 0.76,
      edgeW: 5,
      sat: 0.94,
      edge: 0.4,
      light: -140,
      smooth: 1,
      materialize: 120,
      settle: 90,
    },
  },
  {
    selector:
      "[data-glass-surface='overlay'], .ant-dropdown-menu, .ant-select-dropdown, .ant-popover-container, [data-document-overlay] > [data-overlay-motion] > *",
    options: {
      bevel: 18,
      thickness: 15,
      slope: 0.9,
      shape: 'squircle',
      blur: 9,
      dispersion: 0.35,
      shade: 0.2,
      rim: 0.7,
      edgeW: 4,
      sat: 0.95,
      edge: 0.38,
      light: -140,
      smooth: 1,
      materialize: 110,
      settle: 90,
    },
  },
] as const;

/** 按平台能力按需装载折射引擎，并统一管理四档玻璃表面的生命周期。 */
export async function startGlassRuntime(options: GlassRuntimeOptions): Promise<() => void> {
  const engine = await loadAvailableEngine(options);
  const svgBackdropFilter = engine?.supported() === true;
  let watchers: GlassWatcher[] = [];

  const stopWatchers = (): void => {
    watchers.forEach((watcher) => watcher.stop());
    watchers = [];
  };
  const syncWatchers = (mode: GlassMode): void => {
    stopWatchers();
    if (mode === 'refracted' && engine) {
      watchers = SURFACES.map((surface) =>
        engine.watch(options.surfaces, surface.selector, surface.options),
      );
    }
  };
  const stopMode = installGlassMode({
    root: options.root,
    query: options.query,
    nativeGlass: false,
    svgBackdropFilter,
    onModeChange: syncWatchers,
  });

  return () => {
    stopMode();
    stopWatchers();
  };
}

async function loadAvailableEngine(options: GlassRuntimeOptions): Promise<GlassEngine | undefined> {
  if (!options.chromiumCandidate) {
    return undefined;
  }
  try {
    return await options.loadEngine();
  } catch {
    return undefined;
  }
}

function chromiumGlassCandidate(host: Window): boolean {
  const chromium = /(?:Chrome|Chromium|Edg)\//u.test(host.navigator.userAgent);
  const css = (host as unknown as { readonly CSS?: typeof CSS }).CSS;
  return chromium && css?.supports('backdrop-filter', 'url("#topos-glass-probe")') === true;
}

async function loadHyalite(host: Window): Promise<GlassEngine> {
  await import('./vendor/hyalite-0.5.0/hyalite.min.js');
  const engine = (host as unknown as { readonly Hyalite?: GlassEngine }).Hyalite;
  if (engine === undefined) {
    throw new Error('Hyalite did not register its browser API');
  }
  return engine;
}

/** 浏览器入口只在可能支持 SVG 背景滤镜的平台下载折射引擎。 */
export function startBrowserGlassRuntime(host: Window = window): void {
  const media = host.matchMedia('(prefers-reduced-transparency: reduce)');
  const query: TransparencyQuery = {
    get matches() {
      return media.matches;
    },
    addEventListener: (_type, listener) => media.addEventListener('change', listener),
    removeEventListener: (_type, listener) => media.removeEventListener('change', listener),
  };
  applyGlassMode(host.document.documentElement, {
    reducedTransparency: media.matches,
    nativeGlass: false,
    svgBackdropFilter: false,
  });
  void startGlassRuntime({
    root: host.document.documentElement,
    surfaces: host.document.body,
    query,
    chromiumCandidate: chromiumGlassCandidate(host),
    loadEngine: () => loadHyalite(host),
  });
}
