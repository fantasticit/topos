import {
  extractPalette,
  NATIVE_SKIN,
  nativeStyleKey,
  skinToChannels,
  userSkinOf,
  type PixelBuffer,
  type SkinManifest,
} from './skin.js';
import { THEME_ROLES, type ColorScheme } from './theme.js';

export interface Appearance {
  readonly font: string;
  readonly typeSize: number;
  readonly skin: SkinManifest;
}

export const DEFAULT_APPEARANCE: Appearance = {
  font: 'ui-sans-serif, system-ui, sans-serif',
  typeSize: 15,
  skin: NATIVE_SKIN,
};

const SIZE_MIN = 10;
const SIZE_MAX = 32;

export const TYPE_SIZE_STEPS = [12, 15, 16, 17, 18, 20, 22] as const;

export function clampTypeSize(value: number): number {
  if (Number.isNaN(value)) {
    return DEFAULT_APPEARANCE.typeSize;
  }
  return Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(value)));
}

export function snapTypeSize(value: number): number {
  const clamped = clampTypeSize(value);
  return TYPE_SIZE_STEPS.reduce((best, step) =>
    Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best,
  );
}

export function applyAppearance(
  root: HTMLElement,
  appearance: Appearance,
  scheme: ColorScheme = appearance.skin.appearance,
): void {
  root.dataset.font = appearance.font;
  root.dataset.size = String(appearance.typeSize);
  root.dataset.skin = appearance.skin.id;
  root.style.setProperty('--font', appearance.font);
  root.style.setProperty('--type-size', `${appearance.typeSize}px`);
  const hero = appearance.skin.hero;
  if (appearance.skin.origin === 'native' || hero === null || hero === '') {
    root.dataset.bgImage = 'off';
    root.dataset.bgMask = 'off';
    root.style.removeProperty('--bg-image');
    if (appearance.skin.origin === 'native' && appearance.skin.id !== NATIVE_SKIN.id) {
      root.dataset.nativeStyle = nativeStyleKey(appearance.skin);
      writeChannels(root, appearance.skin.colors, scheme);
      return;
    }
    delete root.dataset.nativeStyle;
    clearChannels(root);
    return;
  }
  delete root.dataset.nativeStyle;
  root.dataset.bgImage = 'on';
  root.dataset.bgMask = 'on';
  root.style.setProperty('--bg-image', `url(${JSON.stringify(hero)})`);
  writeChannels(root, appearance.skin.colors, scheme);
}

function writeChannels(
  root: HTMLElement,
  colors: Appearance['skin']['colors'],
  scheme: ColorScheme,
): void {
  const channels = skinToChannels(colors, scheme);
  for (const role of THEME_ROLES) {
    root.style.setProperty(`--${role}`, channels[role]);
  }
  root.style.setProperty('--subtle', channels.subtle);
}

function clearChannels(root: HTMLElement): void {
  for (const role of THEME_ROLES) {
    root.style.removeProperty(`--${role}`);
  }
  root.style.removeProperty('--subtle');
}

export async function skinFromImageFile(
  file: File,
  scheme: ColorScheme,
): Promise<SkinManifest | undefined> {
  const hero = await readImageFile(file);
  if (hero === undefined) {
    return undefined;
  }
  const pixels = await pixelsFromDataUrl(hero);
  return userSkinOf(hero, pixels === undefined ? fallbackPalette(scheme) : extractPalette(pixels));
}

function fallbackPalette(scheme: ColorScheme): {
  readonly appearance: ColorScheme;
  readonly colors: SkinManifest['colors'];
} {
  return {
    appearance: scheme,
    colors:
      scheme === 'dark'
        ? { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' }
        : NATIVE_SKIN.colors,
  };
}

async function pixelsFromDataUrl(url: string): Promise<PixelBuffer | undefined> {
  if (typeof createImageBitmap !== 'function') {
    return undefined;
  }
  try {
    const response = await fetch(url);
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      bitmap.close();
      return undefined;
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  } catch {
    return undefined;
  }
}

export function readImageFile(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : undefined);
    };
    reader.onerror = () => {
      resolve(undefined);
    };
    reader.readAsDataURL(file);
  });
}
