export interface PetVideoRequest {
  readonly generation: number;
  readonly src: string;
  readonly loop: boolean;
  readonly playbackRate?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
  readonly onComplete?: ((generation: number) => void) | undefined;
}

type SlotIndex = 0 | 1;

/**
 * 两个媒体槽只负责动作边界：目标媒体先解码，随后一次性替换前台。
 * 视频自己的解码时钟推进帧；这里不创建逐帧计时器，也不进入 React state。
 */
export class PetVideoDeck {
  private readonly slots: readonly [HTMLVideoElement, HTMLVideoElement];
  private front: SlotIndex | null = null;
  private generation = 0;
  private requestId = 0;
  private visible = true;
  private disposed = false;

  constructor(first: HTMLVideoElement, second: HTMLVideoElement) {
    this.slots = [first, second];
    this.prepare(first);
    this.prepare(second);
  }

  play(request: PetVideoRequest): void {
    if (this.disposed || request.generation < this.generation) {
      return;
    }
    this.generation = request.generation;
    this.requestId += 1;
    const requestId = this.requestId;
    if (this.front !== null) {
      // 新命令已成为权威；旧片段可以继续显示到目标就绪，但绝不能再宣告动作完成。
      this.slots[this.front].onended = null;
    }
    if (request.reducedMotion) {
      this.front = null;
      for (const slot of this.slots) {
        this.resetPending(slot);
        slot.removeAttribute('data-pet-video-front');
        slot.pause();
      }
      return;
    }
    const targetIndex = this.front === 0 ? 1 : 0;
    const target = this.slots[targetIndex];
    this.resetPending(target);
    target.dataset.petVideoGeneration = String(request.generation);
    target.dataset.petVideoRequest = String(requestId);
    target.loop = request.loop;
    target.src = request.src;
    target.onloadeddata = () => this.activate(targetIndex, requestId, request);
    target.load();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.pauseAll();
      return;
    }
    const front = this.front === null ? null : this.slots[this.front];
    if (front !== null && front.dataset.petVideoReducedMotion !== 'true') {
      void front.play().catch(() => undefined);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.requestId += 1;
    for (const slot of this.slots) {
      this.resetPending(slot);
      slot.pause();
      slot.removeAttribute('src');
      slot.removeAttribute('data-pet-video-front');
      slot.removeAttribute('data-pet-video-generation');
      slot.removeAttribute('data-pet-video-request');
      slot.removeAttribute('data-pet-video-reduced-motion');
      slot.load();
    }
    this.front = null;
  }

  private activate(index: SlotIndex, requestId: number, request: PetVideoRequest): void {
    const target = this.slots[index];
    if (
      this.disposed ||
      requestId !== this.requestId ||
      request.generation !== this.generation ||
      target.dataset.petVideoRequest !== String(requestId)
    ) {
      return;
    }
    const old = this.front === null ? null : this.slots[this.front];
    if (old !== null && old !== target) {
      old.onended = null;
      old.removeAttribute('data-pet-video-front');
      old.pause();
    }
    this.front = index;
    // Chromium 会在换 src/load() 时把 playbackRate 重置为 1，必须在媒体就绪后再设置。
    target.playbackRate = request.playbackRate ?? 1;
    target.dataset.petVideoFront = 'true';
    target.dataset.petVideoReducedMotion = request.reducedMotion ? 'true' : 'false';
    target.onloadeddata = null;
    target.onended = request.loop
      ? null
      : () => {
          if (
            !this.disposed &&
            this.requestId === requestId &&
            this.front === index &&
            this.generation === request.generation
          ) {
            request.onComplete?.(request.generation);
          }
        };
    if (!this.visible) {
      target.pause();
      return;
    }
    void target.play().catch(() => undefined);
  }

  private pauseAll(): void {
    for (const slot of this.slots) {
      slot.pause();
    }
  }

  private prepare(slot: HTMLVideoElement): void {
    slot.muted = true;
    slot.autoplay = false;
    slot.playsInline = true;
    slot.preload = 'auto';
  }

  private resetPending(slot: HTMLVideoElement): void {
    slot.onloadeddata = null;
    slot.onended = null;
  }
}
