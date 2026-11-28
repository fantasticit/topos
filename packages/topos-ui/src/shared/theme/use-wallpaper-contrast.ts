import { useEffect, useState } from 'react';
import { wallpaperVisibilityLimit, type Rgb } from './wallpaper-contrast.js';
import type { ColorScheme } from './theme.js';

/** 有界取样图片平均颜色；跨源或解码失败时保留最差端点上限。 */
export async function imageMeanRgb(src: string, scheme: ColorScheme): Promise<Rgb> {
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
export function useWallpaperVisibilityLimit(
  src: string | undefined,
  scheme: ColorScheme,
  average: boolean,
) {
  const [sample, setSample] = useState<{ src: string; scheme: ColorScheme; rgb: Rgb }>();
  useEffect(() => {
    let active = true;
    if (average && src) {
      void imageMeanRgb(src, scheme)
        .then((rgb) => {
          if (active) {
            setSample({ src, scheme, rgb });
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [src, scheme, average]);
  const rgb = average && sample?.src === src && sample?.scheme === scheme ? sample.rgb : undefined;
  return wallpaperVisibilityLimit(scheme, rgb);
}
