import { useEffect, useMemo, useState } from 'react';
import { wallpaperVisibilityLimit, type Rgb } from './wallpaper-contrast.js';
import type { ColorScheme } from './theme.js';

/** 首次加载取样全尺寸资源；失败不缓存，最多保留十六张图片的结果。 */
const samples = new Map<string, { src: string; promise: Promise<Rgb> }>();
const limits = new Map<string, { src: string; promise: Promise<number> }>();
export function imageMeanRgb(src: string, scheme: ColorScheme, id = src): Promise<Rgb> {
  const key = `${scheme}:${id}`;
  const cached = samples.get(key);
  if (cached?.src === src) {
    return cached.promise;
  }
  const pending = decodeMeanRgb(src, scheme).catch((error: unknown) => {
    samples.delete(key);
    throw error;
  });
  if (samples.size >= 16) {
    samples.delete(samples.keys().next().value!);
  }
  samples.set(key, { src, promise: pending });
  return pending;
}

async function decodeMeanRgb(src: string, scheme: ColorScheme): Promise<Rgb> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('图像分析不可用');
  }
  context.drawImage(image, 0, 0, 256, 256);
  const { data } = context.getImageData(0, 0, 256, 256);
  const sum = [0, 0, 0];
  const veil = scheme === 'light' ? 1 : 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) {
      sum[channel]! += (data[i + channel]! / 255) * alpha + veil * (1 - alpha);
    }
  }
  return sum.map((v) => v / (data.length / 4)) as unknown as Rgb;
}
/** 上限与取样共享有界缓存；资源不变时拖动、重挂载均不重新计算。 */
export function imageVisibilityLimit(src: string, scheme: ColorScheme, id = src): Promise<number> {
  const key = `${scheme}:${id}`;
  const cached = limits.get(key);
  if (cached?.src === src) {
    return cached.promise;
  }
  const promise = imageMeanRgb(src, scheme, id)
    .then((rgb) => wallpaperVisibilityLimit(scheme, rgb))
    .catch((error: unknown) => {
      limits.delete(key);
      throw error;
    });
  if (limits.size >= 16) {
    limits.delete(limits.keys().next().value!);
  }
  limits.set(key, { src, promise });
  return promise;
}
export function useWallpaperVisibilityLimit(
  src: string | undefined,
  scheme: ColorScheme,
  average: boolean,
  id?: string,
) {
  const [sample, setSample] = useState<{ src: string; scheme: ColorScheme; limit: number }>();
  useEffect(() => {
    let active = true;
    if (average && src) {
      void imageVisibilityLimit(src, scheme, id)
        .then((limit) => {
          if (active) {
            setSample({ src, scheme, limit });
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [src, scheme, average, id]);
  const fallback = useMemo(() => wallpaperVisibilityLimit(scheme), [scheme]);
  return average && sample?.src === src && sample?.scheme === scheme ? sample.limit : fallback;
}
