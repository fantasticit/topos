import type { PetBounds } from '@topos/plugin-desktop-pet/browser';

import type {
  PetClipSource,
  PetClock,
  PetSurface,
  PetSurfaceLayer,
} from '@/features/conversation/ui/composer/pet-clip-player.js';
import type { PetPoint, PetStage } from '@/features/conversation/ui/composer/pet-director.js';

/** 手动推进的时钟：`advance` 逐帧（16ms）推进并执行到期的帧回调与定时器。 */
export class FakePetClock implements PetClock {
  current = 0;
  private handle = 0;
  private frames = new Map<number, (now: number) => void>();
  private timers: { at: number; callback: () => void }[] = [];

  now(): number {
    return this.current;
  }

  requestFrame(callback: (now: number) => void): number {
    this.handle += 1;
    this.frames.set(this.handle, callback);
    return this.handle;
  }

  cancelFrame(handle: number): void {
    this.frames.delete(handle);
  }

  setTimeout(callback: () => void, delay: number): number {
    this.timers.push({ at: this.current + delay, callback });
    return 0;
  }

  get pendingFrames(): number {
    return this.frames.size;
  }

  advance(ms: number, step = 16): void {
    const end = this.current + ms;
    while (this.current < end) {
      this.current = Math.min(end, this.current + step);
      const due = [...this.frames.values()];
      this.frames.clear();
      due.forEach((callback) => callback(this.current));
      const ready = this.timers.filter((timer) => timer.at <= this.current);
      this.timers = this.timers.filter((timer) => timer.at > this.current);
      ready.forEach((timer) => timer.callback());
    }
  }
}

/** 记录每次绘制的画面；`ready` 之外的地址要等 `resolve` 才算加载完成。 */
export class FakePetSurface implements PetSurface {
  readonly draws: PetSurfaceLayer[][] = [];
  readonly ready = new Set<string>();
  readonly waiting = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();

  has(url: string): boolean {
    return this.ready.has(url);
  }

  load(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.set(url, {
        resolve: () => {
          this.ready.add(url);
          resolve();
        },
        reject,
      });
    });
  }

  draw(layers: readonly PetSurfaceLayer[]): void {
    this.draws.push([...layers]);
  }

  dispose(): void {}

  get last(): PetSurfaceLayer[] {
    return this.draws[this.draws.length - 1] ?? [];
  }
}

export function fakeSource(url: string, frameCount = 12, fps = 24): PetClipSource {
  return { url, columns: 12, rows: Math.ceil(frameCount / 12), frameCount, fps };
}

/** 记录移动轨迹的舞台。 */
export class FakePetStage implements PetStage {
  point: PetPoint;
  settled = 0;
  /** 模拟原生光标；`null` 表示舞台量不到，编排器退回视口坐标。 */
  live: PetPoint | null = null;
  tracking = false;
  readonly moves: PetPoint[] = [];

  constructor(
    initial: PetPoint,
    private readonly area: PetBounds,
  ) {
    this.point = initial;
  }

  position(): PetPoint {
    return this.point;
  }

  bounds(): PetBounds {
    return this.area;
  }

  moveTo(x: number, y: number): void {
    this.point = { x, y };
    this.moves.push(this.point);
  }

  settle(): void {
    this.settled += 1;
  }

  pointerOrigin(): PetPoint {
    return { x: 0, y: 0 };
  }

  livePointer(): PetPoint | null {
    return this.tracking ? this.live : null;
  }

  trackPointer(active: boolean): void {
    this.tracking = active;
  }
}

/** 按顺序吐出预设值的随机数源，用完后恒为最后一个。 */
export function scriptedRandom(values: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = values[Math.min(index, values.length - 1)] ?? 0;
    index += 1;
    return value;
  };
}
