import type { PetClipId } from '@topos/plugin-desktop-pet/browser';

import { PetClipTimeline } from '@/features/conversation/ui/composer/pet-clip-timeline.js';

/** 一段片段的纹理：帧按行优先铺在 `columns × rows` 的网格里。 */
export interface PetClipSource {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
  /** 片段首帧在网格里的线性序号（图集里的某一行从 `行号 × 列数` 开始）。 */
  readonly offset?: number | undefined;
  /** 播放顺序（相对 `offset` 的帧序号）；缺省按 0…frameCount−1 顺序播。 */
  readonly sequence?: readonly number[] | undefined;
  readonly frameCount: number;
  readonly fps: number;
}

export interface PetClipRequest {
  readonly clip: PetClipId;
  readonly source: PetClipSource;
  readonly loop: boolean;
  readonly holdAt?: number | undefined;
  readonly onEnded?: (() => void) | undefined;
}

export interface PetSurfaceLayer {
  readonly url: string;
  readonly columns: number;
  readonly rows: number;
  readonly frame: number;
  readonly alpha: number;
}

/** 真正画东西的那一层：WebGL 或 DOM 降级。 */
export interface PetSurface {
  has(url: string): boolean;
  load(url: string, source: PetClipSource): Promise<void>;
  draw(layers: readonly PetSurfaceLayer[]): void;
  dispose(): void;
}

export interface PetClock {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(handle: number): void;
  setTimeout(callback: () => void, delay: number): number;
}

export const browserPetClock: PetClock = {
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  cancelFrame: (handle) => cancelAnimationFrame(handle),
  setTimeout: (callback, delay) => window.setTimeout(callback, delay),
};

interface ActiveClip {
  readonly request: PetClipRequest;
  readonly timeline: PetClipTimeline;
  endedFired: boolean;
}

/** 素材加载失败时延迟多久再交还给编排器，避免失败的片段被立刻反复请求。 */
const LOAD_FAILURE_BACKOFF_MS = 1_000;

function layerOf(request: PetClipRequest, frame: number, alpha: number): PetSurfaceLayer {
  const { url, columns, rows, offset = 0, sequence } = request.source;
  return { url, columns, rows, frame: offset + (sequence?.[frame] ?? frame), alpha };
}

/**
 * 双缓冲片段播放器（参考 dsh-pet `switchTo`）：
 * - 新片段纹理就绪前，旧片段继续播；就绪后一次性换前台，旧片段的结束回调随之作废；
 * - 片段之间一律硬切，不做交叉淡入；
 * - 片段播完只通知一次。
 */
export class PetClipPlayer {
  private active: ActiveClip | null = null;
  private pending: PetClipRequest | null = null;
  private frameHandle: number | null = null;
  private disposed = false;

  constructor(
    private readonly surface: PetSurface,
    private readonly clock: PetClock,
    private readonly reducedMotion: boolean,
  ) {}

  get clip(): PetClipId | null {
    return this.active?.request.clip ?? null;
  }

  get held(): boolean {
    return this.active?.timeline.held ?? false;
  }

  play(request: PetClipRequest): void {
    if (this.disposed) {
      return;
    }
    this.pending = request;
    if (this.surface.has(request.source.url)) {
      this.activate(request);
      return;
    }
    this.surface.load(request.source.url, request.source).then(
      () => {
        if (this.pending === request && !this.disposed) {
          this.activate(request);
        }
      },
      () => {
        if (this.pending !== request) {
          return;
        }
        this.pending = null;
        this.clock.setTimeout(() => {
          if (!this.disposed && this.pending === null) {
            request.onEnded?.();
          }
        }, LOAD_FAILURE_BACKOFF_MS);
      },
    );
  }

  preload(source: PetClipSource): void {
    if (!this.surface.has(source.url)) {
      this.surface.load(source.url, source).catch(() => undefined);
    }
  }

  /** 从保持帧接着播完（拖拽松手、抛掷落地）。 */
  release(): void {
    this.active?.timeline.release(this.clock.now());
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    this.pending = null;
    if (this.frameHandle !== null) {
      this.clock.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
    this.surface.dispose();
  }

  private activate(request: PetClipRequest): void {
    const now = this.clock.now();
    this.pending = null;
    const { fps, sequence } = request.source;
    const frameCount = sequence?.length ?? request.source.frameCount;
    this.active = {
      request,
      timeline: new PetClipTimeline(
        {
          frameCount,
          frameDuration: this.reducedMotion ? 0 : 1_000 / Math.max(fps, 0.01),
          loop: request.loop,
          holdAt: request.holdAt,
        },
        now,
      ),
      endedFired: false,
    };
    this.tick(now);
  }

  private schedule(): void {
    if (this.frameHandle === null && !this.disposed) {
      this.frameHandle = this.clock.requestFrame((now) => {
        this.frameHandle = null;
        this.tick(now);
      });
    }
  }

  private tick(now: number): void {
    const active = this.active;
    if (active === null || this.disposed) {
      return;
    }
    const sample = active.timeline.sample(now);
    // 任何时刻只画一个角色：不做交叉淡入，两个姿势叠在一起就是重影。
    this.surface.draw([layerOf(active.request, sample.frame, 1)]);
    if (this.reducedMotion) {
      return;
    }
    if (sample.ended && !active.endedFired) {
      active.endedFired = true;
      active.request.onEnded?.();
    }
    if (!sample.ended || this.active !== active) {
      this.schedule();
    }
  }
}
