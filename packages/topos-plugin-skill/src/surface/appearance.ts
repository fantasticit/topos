import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export interface SkillSurfaceAppearance {
  readonly scheme: 'light' | 'dark';
  readonly typeSize?: number | undefined;
  readonly fontSmoothing?: boolean | undefined;
}

export async function surfaceAppearanceOf(
  client: Pick<PluginSurfaceClient, 'call'>,
): Promise<SkillSurfaceAppearance> {
  try {
    const value = (await client.call('appearance.tokens')) as {
      readonly appearance?: {
        readonly scheme?: unknown;
        readonly typeSize?: unknown;
        readonly fontSmoothing?: unknown;
      };
    } | null;
    const appearance = value?.appearance;
    return {
      scheme: appearance?.scheme === 'dark' ? 'dark' : 'light',
      ...(typeof appearance?.typeSize === 'number' ? { typeSize: appearance.typeSize } : {}),
      ...(typeof appearance?.fontSmoothing === 'boolean'
        ? { fontSmoothing: appearance.fontSmoothing }
        : {}),
    };
  } catch {
    return { scheme: 'light' };
  }
}

export function paintSurfaceRoot(root: HTMLElement, appearance: SkillSurfaceAppearance): void {
  root.dataset['scheme'] = appearance.scheme;
  root.style.colorScheme = appearance.scheme;
  root.dataset['fontSmoothing'] = appearance.fontSmoothing === false ? 'off' : 'on';
  if (appearance.typeSize !== undefined) {
    root.style.setProperty('--type-size', `${String(appearance.typeSize)}px`);
  }
}
