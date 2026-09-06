import type { AppShortcuts } from '@/features/preferences/model/app-shortcuts.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/composer-shortcut.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import type { SkinManifest } from '@/shared/theme/skin.js';

export interface AppearanceSnapshot extends Appearance {
  readonly scheme: 'light' | 'dark';
}

export type PreferenceAction =
  | { readonly type: 'scheme'; readonly scheme: AppearanceSnapshot['scheme'] }
  | { readonly type: 'appearance'; readonly appearance: Partial<Appearance> }
  | { readonly type: 'skin'; readonly skin: SkinManifest }
  | { readonly type: 'skins'; readonly skins: readonly SkinManifest[] }
  | { readonly type: 'forget-skin'; readonly id: string }
  | {
      readonly type: 'hydrate-appearance';
      readonly skins: readonly SkinManifest[];
      readonly appearance?: {
        readonly scheme?: AppearanceSnapshot['scheme'];
        readonly font?: string;
        readonly typeSize?: number;
        readonly skinId?: string;
      };
    }
  | { readonly type: 'app-shortcuts'; readonly shortcuts: AppShortcuts }
  | {
      readonly type: 'composer-send-shortcut';
      readonly shortcut: ComposerSendShortcut;
    }
  | {
      readonly type: 'begin-composer-send-shortcut-hydration';
      readonly requestId: number;
    }
  | {
      readonly type: 'hydrate-composer-send-shortcut';
      readonly requestId: number;
      readonly shortcut: ComposerSendShortcut | undefined;
    };
