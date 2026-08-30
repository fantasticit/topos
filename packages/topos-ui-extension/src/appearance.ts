import type { Surface } from './theme.js';

/** 纯视觉主题文档，不引用宿主状态或运行时配置。 */
export interface UiTheme {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly name: string;
  readonly origin: 'native' | 'builtin' | 'user';
  readonly appearance: 'light' | 'dark';
  readonly hero: string | null;
  readonly colors: {
    readonly accent: string;
    readonly secondary: string;
    readonly surface: string;
    readonly text: string;
  };
  readonly fonts?:
    { readonly sans?: string | undefined; readonly mono?: string | undefined } | undefined;
  readonly typeScale?: number | undefined;
  readonly radius?: Readonly<Record<string, number>> | undefined;
  readonly tones?: Readonly<Record<string, string>> | undefined;
}

export interface UiAppearanceSnapshot {
  readonly surface?: Surface | undefined;
  readonly scheme: 'light' | 'dark';
  readonly font: string;
  readonly typeSize: number;
  readonly theme: UiTheme;
  readonly themes: readonly UiTheme[];
  readonly nativeThemes: readonly UiTheme[];
}

export interface UiAppearanceChange {
  readonly themes?: readonly UiTheme[] | undefined;
  readonly scheme?: 'light' | 'dark' | undefined;
  readonly font?: string | undefined;
  readonly typeSize?: number | undefined;
  readonly theme?: UiTheme | undefined;
  readonly forgetThemeId?: string | undefined;
}

export interface UiAppearance {
  snapshot(): UiAppearanceSnapshot;
  subscribe(listener: () => void): () => void;
  apply(change: UiAppearanceChange): void;
  importImage(file: File): Promise<UiTheme | undefined>;
}
