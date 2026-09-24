import type { AppShortcuts } from '@/features/preferences/model/app-shortcuts.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/composer-shortcut.js';
import type { Appearance } from '@/shared/theme/appearance-types.js';
import type { SkinManifest } from '@/shared/theme/skin.js';
import type { InstalledDesktopPet } from '@/features/preferences/model/desktop-pet-catalog.js';

export interface AppearanceSnapshot extends Appearance {
  readonly scheme: 'light' | 'dark';
  /** 输入框旁是否显示小搭桌宠。与外观一起持久化，但不参与主题绘制。 */
  readonly petVisible: boolean;
  readonly selectedPetId: string;
  /** 桌宠相对标准尺寸的倍率。 */
  readonly petScale: number;
}

/**
 * 盘上记着的那一份外观。**每一格都是可缺的**——老版本写下的配置里没有新加的格子，
 * 缺了就落回 `DEFAULT_APPEARANCE`，而不是让整份灌回作废。
 *
 * 与 `Appearance` 的差别只有两处：这里存的是 `skinId` 而不是整份皮肤（皮肤另有一条
 * `desktop.skin.list`），以及多一个 `scheme`（那一格不属于 `Appearance`）。
 */
export interface StoredAppearance {
  readonly scheme?: AppearanceSnapshot['scheme'];
  readonly font?: string;
  readonly typeSize?: number;
  readonly skinId?: string;
  readonly monoFont?: string;
  readonly codeSize?: number;
  readonly motion?: Appearance['motion'];
  readonly fontSmoothing?: boolean;
  readonly petVisible?: boolean;
  readonly selectedPetId?: string;
  readonly petScale?: number;
}

export type PreferenceAction =
  | { readonly type: 'scheme'; readonly scheme: AppearanceSnapshot['scheme'] }
  | { readonly type: 'appearance'; readonly appearance: Partial<Appearance> }
  | { readonly type: 'pet-visibility'; readonly visible: boolean }
  | { readonly type: 'pet-selection'; readonly id: string }
  | { readonly type: 'pet-scale'; readonly scale: number }
  | { readonly type: 'pets'; readonly pets: readonly InstalledDesktopPet[] }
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
