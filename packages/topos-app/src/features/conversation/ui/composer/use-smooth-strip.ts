import { useEffect, useState } from 'react';

import {
  desktopPetRowFrameCount,
  desktopPetSpriteRow,
} from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';
import {
  isInstalledDesktopPet,
  SMOOTH_FRAME_FACTOR,
  type DesktopPetChoice,
} from '@/features/preferences/model/index.js';

/** 本次运行内已加载完成的补帧条带；加载只做一次，失败的条带不再重试，按原有帧数播放。 */
const loaded = new Set<string>();
const requested = new Set<string>();
const listeners = new Set<() => void>();

function request(url: string): void {
  if (requested.has(url)) {
    return;
  }
  requested.add(url);
  const image = new Image();
  image.onload = () => {
    loaded.add(url);
    listeners.forEach((notify) => notify());
  };
  image.src = url;
}

/**
 * 启用中的桌宠预取自己全部动作行的补帧条带（S6），返回当前行已就绪的条带地址；未就绪或
 * 加载失败时返回 undefined，调用方按原有帧数播放。只有正在播放的那一行会被绘制与解码。
 */
function useSmoothStrip(rows: readonly string[] | undefined, row: number): string | undefined {
  const [, rerender] = useState(0);
  useEffect(() => {
    if (rows === undefined) {
      return undefined;
    }
    const notify = () => rerender((version) => version + 1);
    listeners.add(notify);
    rows.forEach(request);
    return () => {
      listeners.delete(notify);
    };
  }, [rows]);
  const url = rows?.[row];
  return url !== undefined && loaded.has(url) ? url : undefined;
}

export interface SmoothSprite {
  /** 当前行已就绪的补帧条带；未就绪时为 undefined，按原有帧数播放。 */
  readonly strip: { readonly url: string; readonly frames: number } | undefined;
  /** 交给动作计划的帧数倍数：条带就绪时为 {@link SMOOTH_FRAME_FACTOR}，否则为 1。 */
  readonly factor: number;
}

/**
 * 补帧与高清图集同一规则：只给启用中的桌宠（不含设置页预览）；减少动态效果时本就停在首帧，
 * 不必预取。
 */
export function useSmoothSprite(
  pet: DesktopPetChoice,
  visual: DesktopPetVisualState,
  options: { readonly preview: boolean; readonly reducedMotion: boolean },
): SmoothSprite {
  const rows =
    isInstalledDesktopPet(pet) && !options.preview && !options.reducedMotion
      ? pet.smoothRows
      : undefined;
  const row = desktopPetSpriteRow(visual);
  const url = useSmoothStrip(rows, row);
  if (url === undefined) {
    return { strip: undefined, factor: 1 };
  }
  return {
    strip: { url, frames: desktopPetRowFrameCount(row) * SMOOTH_FRAME_FACTOR },
    factor: SMOOTH_FRAME_FACTOR,
  };
}
