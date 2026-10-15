import type { SurfaceThemePack } from './model.js';
import { heroMediaOf } from '../hero-media.js';

type Rgb = readonly [number, number, number];

export interface PixelBuffer {
  readonly data: ArrayLike<number>;
}

export interface ExtractedPalette {
  readonly appearance: 'light' | 'dark';
  readonly colors: Readonly<{
    accent: string;
    secondary: string;
    surface: string;
    text: string;
  }>;
}

const FALLBACK_ACCENT: Rgb = [36, 201, 215];

export function extractImagePalette(image: PixelBuffer): ExtractedPalette {
  const ranked = rankHues(image);
  const accent = ranked[0]?.rgb ?? FALLBACK_ACCENT;
  const second =
    ranked.find((entry) => hueGap(entry.h, ranked[0]?.h ?? 0) > 50)?.rgb ??
    mixRgb(accent, [255, 255, 255], 0.35);
  const light = averageLuminance(image) > 128;
  return {
    appearance: light ? 'light' : 'dark',
    colors: {
      accent: hexOf(accent),
      secondary: hexOf(second),
      surface: hexOf(mixRgb(accent, light ? [252, 252, 255] : [12, 12, 18], light ? 0.92 : 0.86)),
      text: hexOf(mixRgb(accent, light ? [16, 24, 40] : [244, 246, 252], light ? 0.82 : 0.85)),
    },
  };
}

export function userThemePackOf(
  hero: string,
  palette: ExtractedPalette,
  name = '我的主题',
): SurfaceThemePack {
  let hash = 0;
  const span = Math.min(hero.length, 240);
  for (let index = 0; index < span; index += 1) {
    hash = (hash * 33 + (hero.codePointAt(index) ?? 0)) >>> 0;
  }
  return {
    schemaVersion: 1,
    id: `user-${hash.toString(16)}`,
    name,
    origin: 'user',
    appearance: palette.appearance,
    hero,
    colors: palette.colors,
  };
}

export async function themePackFromImage(file: File, scheme: 'light' | 'dark') {
  const hero = await readImageFile(file);
  if (hero === undefined) {
    return undefined;
  }
  const pixels = await pixelsFromDataUrl(hero);
  const fallback: ExtractedPalette = {
    appearance: scheme,
    colors:
      scheme === 'dark'
        ? { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' }
        : { accent: '#1B1B1F', secondary: '#6E6E78', surface: '#FFFFFF', text: '#1B1B1F' },
  };
  return userThemePackOf(hero, pixels === undefined ? fallback : extractImagePalette(pixels));
}

export function readImageFile(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) {
    return Promise.resolve(undefined);
  }
  return file.arrayBuffer().then((buffer) => dataUrlOf(new Uint8Array(buffer)));
}

function dataUrlOf(bytes: Uint8Array): string | undefined {
  const media = heroMediaOf(bytes);
  if (media === undefined) {
    return undefined;
  }
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.slice(offset, offset + 0x8000));
  }
  return `data:${media.mediaType};base64,${btoa(binary)}`;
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
    const context = canvas.getContext('2d');
    if (context === null) {
      bitmap.close();
      return undefined;
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return { data: context.getImageData(0, 0, canvas.width, canvas.height).data };
  } catch {
    return undefined;
  }
}

function rankHues(image: PixelBuffer): readonly { rgb: Rgb; h: number; w: number }[] {
  const buckets = new Map<number, { w: number; r: number; g: number; b: number; h: number }>();
  for (let index = 0; index < image.data.length; index += 4) {
    const red = image.data[index] ?? 0;
    const green = image.data[index + 1] ?? 0;
    const blue = image.data[index + 2] ?? 0;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    const saturation = max === 0 ? 0 : (max - min) / max;
    if (saturation < 0.18 || luminance < 24 || luminance > 245) {
      continue;
    }
    const delta = max - min || 1;
    const hue = hueTurns(red, green, blue, max, delta);
    const bucket = (Math.round(hue) % 6) * 2 + (saturation > 0.55 ? 1 : 0);
    const entry = buckets.get(bucket) ?? { w: 0, r: 0, g: 0, b: 0, h: hue * 60 };
    const weight = saturation * saturation;
    entry.w += weight;
    entry.r += red * weight;
    entry.g += green * weight;
    entry.b += blue * weight;
    buckets.set(bucket, entry);
  }
  return [...buckets.values()]
    .sort((left, right) => right.w - left.w)
    .map((entry) => ({
      rgb: [entry.r / entry.w, entry.g / entry.w, entry.b / entry.w] as Rgb,
      h: entry.h,
      w: entry.w,
    }));
}

function averageLuminance(image: PixelBuffer): number {
  let sum = 0;
  let count = 0;
  for (let index = 0; index < image.data.length; index += 4) {
    sum +=
      0.2126 * (image.data[index] ?? 0) +
      0.7152 * (image.data[index + 1] ?? 0) +
      0.0722 * (image.data[index + 2] ?? 0);
    count += 1;
  }
  return count === 0 ? 128 : sum / count;
}

function hueGap(left: number, right: number): number {
  const delta = Math.abs(left - right) % 360;
  return Math.min(delta, 360 - delta);
}

function mixRgb(left: Rgb, right: Rgb, amount: number): Rgb {
  return left.map(
    (value, index) => value + ((right[index] ?? 0) - value) * amount,
  ) as unknown as Rgb;
}

function hexOf(rgb: Rgb): string {
  return `#${rgb
    .map((value) =>
      Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
}

function hueTurns(red: number, green: number, blue: number, max: number, delta: number): number {
  if (max === red) {
    return (green - blue) / delta + (green < blue ? 6 : 0);
  }
  if (max === green) {
    return (blue - red) / delta + 2;
  }
  return (red - green) / delta + 4;
}
