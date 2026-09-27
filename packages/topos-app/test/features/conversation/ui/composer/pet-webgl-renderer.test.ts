import { describe, expect, it } from 'vitest';

import {
  petAnimationSample,
  petTextureFitsLimit,
  petTextureRegion,
  petTimelineFrame,
  petWebglSource,
} from '@/features/conversation/ui/composer/pet-webgl-renderer.js';

const action = {
  id: 'working',
  row: 7,
  strip: '/row-7.webp',
  keyFrameCount: 6,
  textureFrameCount: 18,
  loopFrameCount: 18,
  onceFrameCount: 16,
  fps: 12,
  interpolate: true,
  blockedBlendFrames: [2, 8],
} as const;

describe('桌宠 WebGL 时间轴', () => {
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
  it('把时间线位置映射回动作行的真实姿势', () => {
    const sequence = [0, 1, 2, 3, 2, 1] as const;
    expect(sequence.map((_pose, frame) => petTimelineFrame(frame, sequence))).toEqual(sequence);
    expect(petTimelineFrame(4)).toBe(4);
  });

  it('超出设备纹理上限的高清条带必须降级，不能隐藏 DOM 后留空白', () => {
    expect(petTextureFitsLimit({ width: 6_912, height: 3_744 }, 4_096)).toBe(false);
    expect(petTextureFitsLimit({ width: 6_912, height: 3_744 }, 8_192)).toBe(true);
    expect(petTextureFitsLimit({ width: 2_304, height: 1_248 }, 4_096)).toBe(true);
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
  it('独立动作片段拒绝 GPU 双帧混合，即使旧清单仍携带补间字段', () => {
    const primary = petWebglSource({
      spritesheet: '/atlas.webp',
      columns: 8,
      rows: 11,
      row: 7,
      frameCount: 18,
      frameDuration: 83,
      action,
    }).primary;

    expect('interpolate' in primary).toBe(false);
    expect('blockedBlendFrames' in primary).toBe(false);
  });

  it('内置宠物只选择当前动作条带，并以标准图集降级', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 18,
        frameDuration: 83,
        action: { ...action, interpolate: false, blockedBlendFrames: [] },
      }),
    ).toEqual({
      primary: {
        url: '/row-7.webp',
        columns: 18,
        rows: 1,
        row: 0,
        frameCount: 18,
        frameDuration: 83,
      },
      fallback: {
        url: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 6,
        frameDuration: 249,
      },
    });
  });

  it('动作片段超出 GPU 上限时，标准图集降级仍保持单帧单轮廓', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 7,
        frameCount: 18,
        frameDuration: 83,
        action,
      }).fallback,
    ).toEqual({
      url: '/atlas.webp',
      columns: 8,
      rows: 11,
      row: 7,
      frameCount: 6,
      frameDuration: 249,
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

  it('独立关键帧优先使用高清图集，设备纹理不足时降级到标准图集', () => {
    expect(
      petWebglSource({
        spritesheet: '/atlas-hd.webp',
        fallbackSpritesheet: '/atlas.webp',
        columns: 8,
        rows: 11,
        row: 3,
        frameCount: 4,
        frameDuration: 380,
      }),
    ).toEqual({
      primary: {
        url: '/atlas-hd.webp',
        columns: 8,
        rows: 11,
        row: 3,
        frameCount: 4,
        frameDuration: 380,
      },
      fallback: {
        url: '/atlas.webp',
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
        action: { ...action, id: 'idle', row: 0, strip: '/row-0.webp' },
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
        frameCount: 10,
        frameDuration: 83,
        loop: false,
        action: {
          ...action,
          id: 'wave',
          row: 3,
          strip: '/row-3.webp',
          keyFrameCount: 4,
          textureFrameCount: 12,
          loopFrameCount: 12,
          onceFrameCount: 10,
        },
      }).primary,
    ).toMatchObject({ columns: 12, frameCount: 10, frameDuration: 83 });
  });

  it('九倍高清纹理最多 12 列，72 帧分六行避免超过 8192px 上限', () => {
    const primary = petWebglSource({
      spritesheet: '/atlas.webp',
      columns: 8,
      rows: 11,
      row: 1,
      frameCount: 72,
      frameDuration: 1000 / 24,
      action: {
        ...action,
        id: 'run-right',
        row: 1,
        strip: '/row-1.webp',
        keyFrameCount: 8,
        textureFrameCount: 72,
        textureColumns: 12,
        loopFrameCount: 72,
        onceFrameCount: 64,
        fps: 24,
        interpolate: false,
        blockedBlendFrames: [],
      },
    }).primary;
    expect(primary).toMatchObject({
      columns: 12,
      rows: 6,
      linearFrames: true,
      frameCount: 72,
    });
  });
});
