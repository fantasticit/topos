/** `@topos/plugin-desktop-pet` 拥有的播放时间轴。 */
/**
 * 一段片段的播放时间轴：只回答「此刻该画第几帧、播完没有」。
 *
 * 三种形态：一次（播到末帧即结束）、循环、保持（播到 `holdAt` 停住，`release` 后从那一帧
 * 接着播完）。保持对应参考 dsh-pet 拖拽时停在「被拎起」那一帧的行为。
 */
export interface PetClipTiming {
  readonly frameCount: number;
  /** 单帧时长（ms），已计入播放倍率。 */
  readonly frameDuration: number;
  readonly loop: boolean;
  readonly holdAt?: number | undefined;
}

export interface PetClipSample {
  readonly frame: number;
  readonly ended: boolean;
}

export class PetClipTimeline {
  private origin: number;
  private offsetFrame = 0;
  private holding: boolean;

  constructor(
    readonly timing: PetClipTiming,
    startedAt: number,
  ) {
    this.origin = startedAt;
    this.holding = timing.holdAt !== undefined;
  }

  get held(): boolean {
    return this.holding;
  }

  /** 从保持帧接着播；不在保持中时什么都不做。 */
  release(now: number): void {
    if (!this.holding) {
      return;
    }
    this.offsetFrame = this.sample(now).frame;
    this.origin = now;
    this.holding = false;
  }

  sample(now: number): PetClipSample {
    const { frameCount, frameDuration, loop, holdAt } = this.timing;
    // 时长为 0（减少动态效果）时停在首帧；单帧片段照样占一个帧时长，否则会在播放的同一刻
    // 同步「播完」，编排器立刻接下一段，单帧的待机片段就成了无限同步递归。
    if (frameDuration <= 0) {
      return { frame: 0, ended: !loop && !this.holding };
    }
    const advanced = this.offsetFrame + Math.floor(Math.max(0, now - this.origin) / frameDuration);
    if (this.holding && holdAt !== undefined) {
      return { frame: Math.min(advanced, holdAt, frameCount - 1), ended: false };
    }
    if (loop) {
      return { frame: advanced % frameCount, ended: false };
    }
    return { frame: Math.min(advanced, frameCount - 1), ended: advanced >= frameCount };
  }
}
