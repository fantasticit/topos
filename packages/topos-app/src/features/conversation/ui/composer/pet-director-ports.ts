import {
  PET_CLIPS,
  petKeyframeSequence,
  type DesktopPetMotionProfile,
  type PetBounds,
  type PetClipId,
} from '@topos/plugin-desktop-pet/browser';

import type {
  PetClipRequest,
  PetClipSource,
} from '@/features/conversation/ui/composer/pet-clip-player.js';

/*
 * 编排器与外界的接口：舞台、播放器端口、图集，以及片段来源的计算。
 * 从 `pet-director.ts` 拆出来，编排器本身只留行为。
 */

export interface PetPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * 编排器眼里的舞台：桌宠盒左上角的位置、可活动范围与移动。
 * 输入框旁是相对锚点的偏移，独立窗口是窗口在屏幕上的位置。
 */
export interface PetStage {
  position(): PetPoint;
  bounds(): PetBounds;
  moveTo(x: number, y: number): void;
  /** 一次移动落定（松手、落地、漫游到达）。 */
  settle(): void;
  /**
   * 视口坐标到舞台坐标的原点。指针只用 `clientX/Y`：macOS 的 WebKit（桌面端的 WKWebView）
   * 里 `screenY` 是翻转的，指针上移时它反而增大。
   */
  pointerOrigin(): PetPoint;
  /**
   * 舞台自己量到的指针位置（舞台坐标）。独立窗口拖拽时窗口本身在动，视口坐标的原点跟着动，
   * 推算出的位置会随窗口位置的滞后来回跳；原生侧直接读全局光标才稳定。没有时返回 `null`。
   */
  livePointer?(): PetPoint | null;
  trackPointer?(active: boolean): void;
  /**
   * 拖拽是否带弹簧跟手与松手甩抛。独立窗口关掉：整个窗口被甩出去在桌面上撞墙、下落、反弹，
   * 实机验收看到的就是「窗口跳来跳去」；那里拖拽 1:1 跟手，松手原地放下。缺省为开。
   */
  readonly physics?: boolean;
}

/** 8×11 图集：跑步等片段直接取其中的真实关键帧。 */
export interface PetAtlas {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
}

export interface PetPlayerPort {
  readonly clip: PetClipId | null;
  /** 当前片段停在保持帧（拖拽拎起、飞行中）。 */
  readonly held: boolean;
  play(request: PetClipRequest): void;
  preload(source: PetClipSource): void;
  release(): void;
}

export function petClipSource(
  motion: DesktopPetMotionProfile,
  clip: PetClipId,
  atlas?: PetAtlas,
  loop = false,
  drop?: readonly number[],
): PetClipSource {
  const spec = PET_CLIPS[clip];
  const action = motion.actions[spec.row] ?? motion.actions[0];
  if (action === undefined) {
    throw new Error('桌宠动作清单为空');
  }
  if (atlas !== undefined) {
    const frameCount = Math.min(action.keyFrameCount, atlas.columns);
    return {
      url: atlas.url,
      columns: atlas.columns,
      rows: atlas.rows,
      offset: spec.row * atlas.columns,
      sequence: petKeyframeSequence(frameCount, spec.pingPong, loop, drop),
      frameCount,
      fps: spec.fps,
    };
  }
  const columns = action.textureColumns ?? action.textureFrameCount;
  return {
    url: action.strip,
    columns,
    rows: Math.ceil(action.textureFrameCount / columns),
    frameCount: action.textureFrameCount,
    fps: action.fps,
  };
}
