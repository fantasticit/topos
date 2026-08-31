import { readFile, stat } from 'node:fs/promises';
import {
  imageMediaTypeOf,
  resolveWithinWorkspace,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
  type PluginRuntimeContext,
} from '@topos/core';
import { APP_THEME_CONFIG_KEY, appThemeToolExtension } from './runtime.js';
import {
  APP_THEME_TOOL_NAMES,
  type AppThemeConfig,
  type AppearanceSettings,
  type HeroSource,
} from './config.js';
import { MAX_HERO_BYTES, themesRoot } from './store.js';
import { installThemeWatch } from './process-lifecycle.js';
import { APP_THEME_CONTROL_METHODS, runAppThemeControl } from './control.js';

function appearanceOf(value: unknown): AppearanceSettings {
  return typeof value === 'object' && value !== null ? (value as AppearanceSettings) : {};
}

function heroFor(context: PluginRuntimeContext): HeroSource {
  const workspace = context.run.session.workspace;
  return async (ref) => {
    const at = resolveWithinWorkspace(workspace.scope.root, ref, workspace.process.pathResolver);
    const info = await stat(at);
    if (info.size > MAX_HERO_BYTES) {
      throw new Error(`${ref} 超过壁纸大小上限。请选择较小的图片后重试。`);
    }
    const bytes = await readFile(at).catch(() => undefined);
    if (bytes === undefined) {
      return undefined;
    }
    const mediaType = imageMediaTypeOf(bytes);
    return mediaType === undefined ? undefined : { bytes, mediaType };
  };
}

export function appThemeRuntimeConfig(context: PluginRuntimeContext): AppThemeConfig | undefined {
  const { run, config, services } = context;
  if (
    services.hostKind !== 'desktop' ||
    config.ask === undefined ||
    services.updateConfiguration === undefined
  ) {
    return undefined;
  }
  const update = services.updateConfiguration;
  return {
    home: run.session.workspace.process.home,
    ask: config.ask,
    signal: run.signal,
    hero: heroFor(context),
    appearance: {
      read: () => appearanceOf(services.configuration?.('desktop')?.appearance),
      write: (patch) =>
        update('desktop', {
          appearance: {
            ...appearanceOf(services.configuration?.('desktop')?.appearance),
            ...patch,
          },
        }),
    },
    onApplied: () => undefined,
  };
}

export const APP_THEME_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: '@topos/plugin-app-theme',
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [...APP_THEME_TOOL_NAMES],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [],
      commands: [],
      capabilities: ['app-theme'],
      runtime: ['app-theme.runtime'],
      lifecycle: ['app-theme.watch'],
      control: [...APP_THEME_CONTROL_METHODS],
    },
  },
  activate(registry) {
    registry.addProcessLifecycle({ id: 'app-theme.watch', install: installThemeWatch });
    registry.addCapability({
      id: 'app-theme',
      label: '界面外观',
      description: '创建和应用主题，调整界面排版。',
      envKey: 'TOPOS_DESKTOP_THEME',
      requires: [],
    });
    for (const name of APP_THEME_CONTROL_METHODS) {
      registry.addControlMethod({
        name,
        run: (context, params) => runAppThemeControl(context, name, params),
      });
    }
    registry.addRuntimeContext({
      id: 'app-theme.runtime',
      contribute(context) {
        const config = appThemeRuntimeConfig(context);
        return config === undefined
          ? {}
          : {
              extensions: { [APP_THEME_CONFIG_KEY]: config },
              toolExtensions: [appThemeToolExtension()],
              runtimeWritableRoots: [themesRoot(config.home)],
            };
      },
    });
  },
};
