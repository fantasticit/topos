import type { DesktopAppearance } from './desktop-config.js';

function optionalText(params: Record<string, unknown>, key: string): string | undefined {
  const value = params[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 外观补丁逐项挑，坏的一项当没给；空字体也不会落成空的 `font-family`。 */
export function appearancePatchOf(params: Record<string, unknown>): DesktopAppearance {
  const text = (key: string): Record<string, string> => {
    const value = optionalText(params, key);
    return value === undefined ? {} : { [key]: value };
  };
  const number = (key: string): Record<string, number> =>
    typeof params[key] === 'number' ? { [key]: params[key] } : {};
  const motion = params.motion;
  return {
    ...(params.scheme === 'light' || params.scheme === 'dark' ? { scheme: params.scheme } : {}),
    ...(motion === 'system' || motion === 'reduce' ? { motion } : {}),
    ...text('font'),
    ...text('skinId'),
    ...text('monoFont'),
    ...text('selectedPetId'),
    ...number('typeSize'),
    ...number('codeSize'),
    ...(typeof params.petScale === 'number' &&
    Number.isFinite(params.petScale) &&
    params.petScale >= 0.7 &&
    params.petScale <= 1.4
      ? { petScale: params.petScale }
      : {}),
    ...(typeof params.fontSmoothing === 'boolean' ? { fontSmoothing: params.fontSmoothing } : {}),
    ...(typeof params.petVisible === 'boolean' ? { petVisible: params.petVisible } : {}),
  };
}
