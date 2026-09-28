import { describe, expect, test } from 'vitest';

import {
  alphaBox,
  anchorProblems,
  CANVAS,
  frameDifference,
  hasRealAlpha,
  mirrorFrame,
  normalization,
  safetyOverflow,
} from './metrics.mjs';

/** 一张画了实心矩形的透明帧。 */
function frameWith(
  rect: { left: number; right: number; top: number; bottom: number } | null,
  width = 64,
  height = 36,
  color = 200,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  if (rect !== null) {
    for (let y = rect.top; y <= rect.bottom; y += 1) {
      for (let x = rect.left; x <= rect.right; x += 1) {
        const i = (y * width + x) * 4;
        rgba.set([color, color, color, 255], i);
      }
    }
  }
  return rgba;
}

describe('帧度量', () => {
  test('包围盒取不透明像素，整帧透明为空', () => {
    expect(alphaBox(frameWith({ left: 3, right: 9, top: 2, bottom: 30 }), 64, 36)).toEqual({
      left: 3,
      right: 9,
      top: 2,
      bottom: 30,
    });
    expect(alphaBox(frameWith(null), 64, 36)).toBeNull();
  });

  test('只有同时存在透明与不透明像素才算有真实 alpha', () => {
    expect(hasRealAlpha(frameWith({ left: 0, right: 10, top: 0, bottom: 10 }))).toBe(true);
    expect(hasRealAlpha(frameWith(null))).toBe(false);
    expect(hasRealAlpha(frameWith({ left: 0, right: 63, top: 0, bottom: 35 }))).toBe(false);
  });

  test('帧差：相同为 0，透明区域里的 RGB 噪声不计入', () => {
    const a = frameWith({ left: 5, right: 20, top: 5, bottom: 30 });
    expect(frameDifference(a, a)).toBe(0);
    const noisy = new Uint8Array(a);
    noisy[0] = 250;
    noisy[1] = 250;
    expect(frameDifference(a, noisy)).toBe(0);
    const moved = frameWith({ left: 25, right: 40, top: 5, bottom: 30 });
    expect(frameDifference(a, moved)).toBeGreaterThan(8);
  });

  test('归一化：全局按待机站姿定缩放，按每段首帧对齐脚底与中心', () => {
    const idle = { left: 400, right: 599, top: 100, bottom: 659 };
    const clip = { left: 420, right: 619, top: 90, bottom: 669 };
    const plan = normalization(idle, clip);
    expect(plan.scale).toBeCloseTo(267 / 560, 6);
    expect(plan.x).toBe(Math.round(320 - 520 * plan.scale));
    expect(plan.y).toBe(Math.round(330 - 670 * plan.scale));
  });

  test('脚底线与中心在容差内无问题，超出时指出偏差', () => {
    const good = { left: 250, right: 389, top: 50, bottom: CANVAS.feetY - 1 };
    expect(anchorProblems(good)).toEqual([]);
    expect(anchorProblems({ ...good, bottom: CANVAS.feetY + 9 })).toHaveLength(1);
    expect(anchorProblems({ ...good, left: 300, right: 439 })).toHaveLength(1);
    expect(anchorProblems(null)).toEqual(['整帧透明']);
  });

  test('越出 10% 安全边的像素数：头顶与左右分别计', () => {
    expect(safetyOverflow({ left: 100, right: 540, top: 40, bottom: 329 })).toEqual({
      top: 0,
      side: 0,
    });
    expect(safetyOverflow({ left: 20, right: 540, top: 40, bottom: 329 })).toEqual({
      top: 0,
      side: 44,
    });
    expect(safetyOverflow({ left: 100, right: 596, top: 10, bottom: 329 })).toEqual({
      top: 26,
      side: 20,
    });
    expect(safetyOverflow(null)).toEqual({ top: 0, side: 0 });
  });

  test('镜像：左右翻转后再翻回来等于原帧', () => {
    const a = frameWith({ left: 2, right: 9, top: 3, bottom: 20 });
    const mirrored = mirrorFrame(a, 64, 36);
    expect(alphaBox(mirrored, 64, 36)).toEqual({ left: 54, right: 61, top: 3, bottom: 20 });
    expect(frameDifference(mirrorFrame(mirrored, 64, 36), a)).toBe(0);
  });
});
