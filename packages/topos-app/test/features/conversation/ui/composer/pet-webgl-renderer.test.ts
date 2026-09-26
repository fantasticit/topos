import { describe, expect, it } from 'vitest';

import {
  petAnimationBlendSample,
  petAnimationSample,
  petTextureFitsLimit,
  petTextureRegion,
  petWebglSource,
} from '@/features/conversation/ui/composer/pet-webgl-renderer.js';

describe('桌宠 WebGL 时间轴', () => {
  it('循环动作在两个 RIFE 帧之间返回连续补间进度，并让末帧衔接首帧', () => {
    expect(petAnimationBlendSample(63.5, 127, 18, true)).toEqual({
      frame: 0,
      nextFrame: 1,
      progress: 0.5,
      complete: false,
    });
    expect(petAnimationBlendSample(17 * 127 + 63.5, 127, 18, true)).toEqual({
      frame: 17,
      nextFrame: 0,
      progress: 0.5,
      complete: false,
    });
  });

  it('重影门槛拒绝的边保持硬切，不再由 GPU 重新淡化', () => {
    expect(petAnimationBlendSample(2.5 * 127, 127, 18, true, [2, 8])).toEqual({
      frame: 2,
      nextFrame: 2,
      progress: 0,
      complete: false,
    });
    expect(petAnimationBlendSample(3.5 * 127, 127, 18, true, [2, 8])).toEqual({
      frame: 3,
      nextFrame: 4,
      progress: 0.5,
      complete: false,
    });
  });

  it('一次性动作不越过末帧补间，并保留末帧停留时间', () => {
    expect(petAnimationBlendSample(8.5 * 127, 127, 10, false)).toEqual({
      frame: 8,
      nextFrame: 9,
      progress: 0.5,
      complete: false,
    });
    expect(petAnimationBlendSample(9.5 * 127, 127, 10, false)).toEqual({
      frame: 9,
      nextFrame: 9,
      progress: 0,
      complete: false,
    });
    expect(petAnimationBlendSample(10 * 127, 127, 10, false)).toEqual({
      frame: 9,
      nextFrame: 9,
      progress: 0,
      complete: true,
    });
  });

  it('按绝对时间选帧，长任务后直接追到当前帧而不累计漂移', () => {
    expect(petAnimationSample(0, 127, 18, true)).toEqual({ frame: 0, complete: false });
    expect(petAnimationSample(1_143, 127, 18, true)).toEqual({ frame: 9, complete: false });
    expect(petAnimationSample(2_286, 127, 18, true)).toEqual({ frame: 0, complete: false });
  });

  it('一次性动作让末帧完整停留一帧后，只报告完成状态', () => {
    expect(petAnimationSample(1_269, 127, 10, false)).toEqual({ frame: 9, complete: false });
    expect(petAnimationSample(1_270, 127, 10, false)).toEqual({ frame: 9, complete: true });
    expect(petAnimationSample(8_000, 127, 10, false)).toEqual({ frame: 9, complete: true });
  });
});

describe('桌宠 WebGL 纹理裁帧', () => {
  it('超出设备纹理上限的高清条带必须降级，不能隐藏 DOM 后留空白', () => {
    expect(petTextureFitsLimit({ width: 13_824, height: 624 }, 8_192)).toBe(false);
    expect(petTextureFitsLimit({ width: 6_912, height: 1_248 }, 8_192)).toBe(true);
    expect(petTextureFitsLimit({ width: 13_824, height: 624 }, 16_384)).toBe(true);
  });

  it('动作条带按单行帧数裁出 UV 区域', () => {
    expect(petTextureRegion({ columns: 18, rows: 1, row: 0, frame: 9 })).toEqual({
      offsetX: 0.5,
      offsetY: 0,
      scaleX: 1 / 18,
      scaleY: 1,
    });
  });

  it('标准图集按 8×11 裁帧，供用户安装宠物复用同一渲染器', () => {
    expect(petTextureRegion({ columns: 8, rows: 11, row: 7, frame: 5 })).toEqual({
      offsetX: 5 / 8,
      offsetY: 7 / 11,
      scaleX: 1 / 8,
      scaleY: 1 / 11,
    });
  });

  it('多行高清动作纹理按线性帧号换行裁切', () => {
    expect(
      petTextureRegion({ columns: 12, rows: 2, row: 0, frame: 17, linearFrames: true }),
    ).toEqual({ offsetX: 5 / 12, offsetY: 1 / 2, scaleX: 1 / 12, scaleY: 1 / 2 });
  });
});

describe('桌宠 WebGL 资源选择', () => {
  it('只有明确登记的高清条带会启用刷新率补间', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 6,
        frameDuration: 380,
        smoothRow: '/row-7.webp',
        smoothFactor: 3,
        smoothFrameInterpolation: true,
        smoothBlockedBlendFrames: [2, 8],
      }).primary,
    ).toMatchObject({ interpolate: true, blockedBlendFrames: [2, 8] });
  });

  it('内置宠物只选择当前动作条带，并以标准图集降级', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 6,
        frameDuration: 380,
        smoothRow: '/row-7.webp',
        smoothFactor: 3,
      }),
    ).toEqual({
      primary: {
        url: '/row-7.webp',
        columns: 18,
        rows: 1,
        row: 0,
        frameCount: 18,
        frameDuration: 127,
      },
      fallback: {
        url: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 6,
        frameDuration: 380,
      },
    });
  });

  it('没有条带的用户宠物直接使用标准图集', () => {
    expect(
      petWebglSource({
        spritesheet: '/user-atlas.webp',
        columns: 8,
        rows: 11,
        row: 3,
        frameCount: 4,
        frameDuration: 380,
        smoothFactor: 3,
      }),
    ).toEqual({
      primary: {
        url: '/user-atlas.webp',
        columns: 8,
        rows: 11,
        row: 3,
        frameCount: 4,
        frameDuration: 380,
      },
    });
  });

  it('静止态只播放首帧，但按条带真实 18 列裁帧', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 0,
        frameCount: 1,
        frameDuration: 0,
        smoothRow: '/row-0.webp',
        smoothKeyFrameCount: 6,
        smoothFactor: 3,
      }).primary,
    ).toMatchObject({ columns: 18, frameCount: 1, frameDuration: 0 });
  });

  it('一次性互动按条带真实列数裁帧，只播放到最后一个原帧', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 3,
        frameCount: 4,
        frameDuration: 380,
        loop: false,
        smoothRow: '/row-3.webp',
        smoothKeyFrameCount: 4,
        smoothFactor: 3,
      }).primary,
    ).toMatchObject({ columns: 12, frameCount: 10, frameDuration: 127 });
  });

  it('新高清纹理最多 12 列，24 帧分两行避免超过 8192px 上限', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 1,
        frameCount: 8,
        frameDuration: 380,
        smoothRow: '/row-1.webp',
        smoothKeyFrameCount: 8,
        smoothTextureColumns: 12,
        smoothFactor: 3,
      }).primary,
    ).toMatchObject({ columns: 12, rows: 2, linearFrames: true, frameCount: 24 });
  });
});
