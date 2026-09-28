import type { RefObject } from 'react';
import { PET_SQUASH_MS, petSquashScale } from '@topos/plugin-desktop-pet/browser';

import { PET_HOP_MS } from '@/features/conversation/ui/composer/pet-director-ports.js';

/*
 * 桌宠整体的挤压与程序化跳跃：只动视觉容器的纵向缩放与位移，画面仍是当前片段。
 * 图集与视频两套引擎共用。
 */

/** Q 弹挤压：贴地锚定的纵向压扁再回弹（参考 `startSquash`）。 */
function squashOf(visual: RefObject<HTMLElement | null>) {
  let frame: number | null = null;
  const run = (depth: number) => {
    const element = visual.current;
    if (element === null) {
      return;
    }
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / PET_SQUASH_MS);
      element.style.scale = progress >= 1 ? '' : `1 ${petSquashScale(progress, depth).toFixed(4)}`;
      frame = progress >= 1 ? null : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
  };
  return { run, stop };
}

/** 起跳前与落地后各压一下的时长占比，中间是腾空抛物线。 */
const HOP_CROUCH = 0.16;
/** 腾空高度：盒高的比例。 */
const HOP_HEIGHT = 0.2;

/**
 * 程序化跳跃：起跳前压一下 → 抛物线腾空（略微拉长）→ 落地压一下再回弹。
 * 只动整体的位移与纵向缩放，画面仍是当前片段的真实关键帧。
 */
function hopOf(visual: RefObject<HTMLElement | null>) {
  let frame: number | null = null;
  const run = () => {
    const element = visual.current;
    if (element === null) {
      return;
    }
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
    const height = element.getBoundingClientRect().height * HOP_HEIGHT;
    const startedAt = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / PET_HOP_MS);
      let lift = 0;
      let scale = 1;
      if (t < HOP_CROUCH) {
        scale = 1 - 0.12 * Math.sin((t / HOP_CROUCH) * Math.PI);
      } else if (t < 1 - HOP_CROUCH) {
        const air = (t - HOP_CROUCH) / (1 - HOP_CROUCH * 2);
        lift = 4 * air * (1 - air) * height;
        scale = 1 + 0.04 * Math.sin(air * Math.PI);
      } else {
        scale = 1 - 0.1 * Math.sin(((t - (1 - HOP_CROUCH)) / HOP_CROUCH) * Math.PI);
      }
      element.style.translate = t >= 1 ? '' : `0 ${(-lift).toFixed(2)}px`;
      element.style.scale = t >= 1 ? '' : `1 ${scale.toFixed(4)}`;
      frame = t >= 1 ? null : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
  };
  return { run, stop };
}

export interface PetEffects {
  readonly squash: (depth: number) => void;
  readonly hop: () => void;
  /** 停掉并复位（按下桌宠、销毁时）。 */
  readonly stop: () => void;
}

/** 挤压与程序化跳跃写的是同一个元素的缩放，同一时刻只留一个。 */
export function petEffectsOf(visual: RefObject<HTMLElement | null>): PetEffects {
  const squashEffect = squashOf(visual);
  const hopEffect = hopOf(visual);
  return {
    squash: (depth) => {
      hopEffect.stop();
      squashEffect.run(depth);
    },
    hop: () => {
      squashEffect.stop();
      hopEffect.run();
    },
    stop: () => {
      squashEffect.stop();
      hopEffect.stop();
      const element = visual.current;
      if (element !== null) {
        element.style.scale = '';
        element.style.translate = '';
      }
    },
  };
}
