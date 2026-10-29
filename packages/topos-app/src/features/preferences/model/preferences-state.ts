import type { AppShortcuts } from '@/features/preferences/model/app-shortcuts.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/composer-shortcut.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import type { SkinManifest } from '@/shared/theme/skin.js';
import type { SchemePreference } from '@/shared/theme/scheme-preference.js';

export interface AppearanceSnapshot extends Appearance {
  readonly scheme: 'light' | 'dark';
  readonly schemePreference?: SchemePreference | undefined;
}

/**
 * 盘上记着的那一份外观。**每一格都是可缺的**——老版本写下的配置里没有新加的格子，
 * 缺了就落回 `DEFAULT_APPEARANCE`，而不是让整份灌回作废。
 *
 * 与 `Appearance` 的差别只有两处：这里存的是 `skinId` 而不是整份皮肤（皮肤另有一条
 * `appearance.theme-packs`），以及多一个 `scheme`（那一格不属于 `Appearance`）。
 */
export interface StoredAppearance {
  readonly scheme?: AppearanceSnapshot['scheme'];
  readonly schemePreference?: SchemePreference;
  readonly font?: string;
  readonly typeSize?: number;
  readonly skinId?: string;
  readonly monoFont?: string;
  readonly codeSize?: number;
  readonly motion?: Appearance['motion'];
  readonly fontSmoothing?: boolean;
  readonly reduceTransparency?: boolean;
}

export type PreferenceAction =
  | { readonly type: 'scheme'; readonly scheme: AppearanceSnapshot['scheme'] }
  | { readonly type: 'scheme-preference'; readonly preference: SchemePreference }
  | { readonly type: 'system-scheme'; readonly scheme: AppearanceSnapshot['scheme'] }
  | { readonly type: 'appearance'; readonly appearance: Partial<Appearance> }
  | { readonly type: 'skin'; readonly skin: SkinManifest }
  | { readonly type: 'skins'; readonly skins: readonly SkinManifest[] }
  | { readonly type: 'forget-skin'; readonly id: string }
  | {
      readonly type: 'hydrate-appearance';
      readonly skins: readonly SkinManifest[];
      readonly appearance?: StoredAppearance;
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
