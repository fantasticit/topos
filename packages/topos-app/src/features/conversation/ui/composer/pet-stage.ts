import type { PetBounds } from '@topos/plugin-desktop-pet/browser';

import type { PetPoint, PetStage } from '@/features/conversation/ui/composer/pet-director.js';

/** 与容器或屏幕工作区边缘保留的最小距离。 */
const STAGE_GUTTER = 8;
/**
 * 角色身体两侧的透明余量占盒宽的比例：边界按身体贴边而不是按整个盒子贴边
 * （参考 dsh-pet 的 `sideAllow`），桌宠能走到边缘，身体永不越界。
 */
export const PET_SIDE_ALLOWANCE = 0.2;

/**
 * 输入框旁的舞台：位置是相对缺省锚点的偏移（CSS `translate`），横向范围是输入区容器，
 * 纵向最低回到锚点——桌宠可以在输入区上方活动，但不能重新压住输入区。
 */
export class InlinePetStage implements PetStage {
  private offset: PetPoint;

  constructor(
    private readonly element: HTMLElement,
    initial: PetPoint,
    private readonly onSettle: (offset: PetPoint) => void,
  ) {
    this.offset = initial;
  }

  position(): PetPoint {
    return this.offset;
  }

  bounds(): PetBounds {
    const rect = this.element.getBoundingClientRect();
    const base = {
      left: rect.left - this.offset.x,
      right: rect.right - this.offset.x,
      top: rect.top - this.offset.y,
    };
    const container = this.element.offsetParent?.getBoundingClientRect() ?? {
      left: 0,
      right: window.innerWidth,
    };
    const side = rect.width * PET_SIDE_ALLOWANCE;
    const left = Math.max(container.left, 0) + STAGE_GUTTER;
    const right = Math.min(container.right, window.innerWidth) - STAGE_GUTTER;
    const minX = left - base.left - side;
    const maxX = Math.max(minX, right - base.right + side);
    return { minX, maxX, minY: Math.min(0, STAGE_GUTTER - base.top), maxY: 0 };
  }

  moveTo(x: number, y: number): void {
    this.offset = { x, y };
    this.element.style.setProperty('--pet-drag-x', `${x.toFixed(2)}px`);
    this.element.style.setProperty('--pet-drag-y', `${y.toFixed(2)}px`);
  }

  settle(): void {
    this.onSettle(this.offset);
  }

  /** 视口不随桌宠移动，视口坐标本身就是稳定的参照系。 */
  pointerOrigin(): PetPoint {
    return { x: 0, y: 0 };
  }
}

export interface PetScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PetWindowGeometry {
  readonly window: PetScreenRect;
  readonly workArea: PetScreenRect;
}

export interface PetWindowPort {
  geometry(): Promise<PetWindowGeometry | null>;
  moveTo(x: number, y: number): Promise<boolean>;
  /** 全局光标位置（与窗口位置同一坐标系）；取不到返回 `null`。 */
  cursor?(): Promise<PetPoint | null>;
}

/**
 * 独立窗口的舞台：位置是窗口在屏幕上的逻辑坐标，范围是窗口所在显示器的工作区，
 * 身体可以贴到工作区边缘（窗口的透明余量允许越出）。移动按帧合并，同一时刻只有一条
 * 原生调用在路上，永远发送最新的目标（参考 dsh-pet 每帧 `setContentBounds`）。
 */
export class WindowPetStage implements PetStage {
  /** 独立窗口不做弹簧与甩抛：拖拽 1:1 跟手，松手原地放下（见 `PetStage.physics`）。 */
  readonly physics = false;
  private current: PetPoint = { x: 0, y: 0 };
  /** 原生侧已经确认到位的窗口位置：指针事件的视口坐标以它为原点。 */
  private confirmed: PetPoint = { x: 0, y: 0 };
  private workArea: PetScreenRect | null = null;
  private inFlight = false;
  private queued: PetPoint | null = null;
  private tracking = false;
  private trackSession = 0;
  private cursor: PetPoint | null = null;

  constructor(
    private readonly port: PetWindowPort,
    private readonly body: () => DOMRect | null,
  ) {}

  /** 从原生侧取回窗口位置与工作区；失败时保持现状（舞台退化为原地不动）。 */
  async refresh(): Promise<void> {
    const geometry = await this.port.geometry();
    if (geometry === null) {
      return;
    }
    this.workArea = geometry.workArea;
    if (!this.inFlight && this.queued === null) {
      this.current = { x: geometry.window.x, y: geometry.window.y };
      this.confirmed = this.current;
    }
  }

  position(): PetPoint {
    return this.current;
  }

  bounds(): PetBounds {
    const area = this.workArea;
    const body = this.body();
    if (area === null || body === null) {
      return {
        minX: this.current.x,
        maxX: this.current.x,
        minY: this.current.y,
        maxY: this.current.y,
      };
    }
    const side = body.width * PET_SIDE_ALLOWANCE;
    return {
      minX: area.x - body.left - side,
      maxX: Math.max(area.x - body.left - side, area.x + area.width - body.right + side),
      minY: area.y - body.top,
      maxY: Math.max(area.y - body.top, area.y + area.height - body.bottom),
    };
  }

  moveTo(x: number, y: number): void {
    this.current = { x, y };
    this.queued = { x: Math.round(x), y: Math.round(y) };
    this.flush();
  }

  settle(): void {
    void this.refresh();
  }

  pointerOrigin(): PetPoint {
    return this.confirmed;
  }

  livePointer(): PetPoint | null {
    return this.tracking ? this.cursor : null;
  }

  /** 按压期间逐次读取原生光标：上一次返回后才发下一次，不堆积调用。 */
  trackPointer(active: boolean): void {
    this.cursor = null;
    if (this.tracking === active) {
      return;
    }
    this.tracking = active;
    // 每次开始按压换一个代号：上一轮尚未返回的读取回来后发现代号变了就停，不会并行出两条轮询。
    const session = ++this.trackSession;
    const read = this.port.cursor?.bind(this.port);
    if (!active || read === undefined) {
      return;
    }
    const live = () => this.tracking && this.trackSession === session;
    const poll = () => {
      if (!live()) {
        return;
      }
      void read().then((point) => {
        if (live() && point !== null) {
          this.cursor = point;
        }
        if (live()) {
          requestAnimationFrame(poll);
        }
      });
    };
    poll();
  }

  private flush(): void {
    if (this.inFlight || this.queued === null) {
      return;
    }
    const target = this.queued;
    this.queued = null;
    this.inFlight = true;
    void this.port
      .moveTo(target.x, target.y)
      .then((moved) => {
        if (moved) {
          this.confirmed = target;
        }
      })
      .finally(() => {
        this.inFlight = false;
        this.flush();
      });
  }
}

/**
 * 按宿主选舞台：给了窗口移动口就是独立窗口（位置取原生侧），否则是输入框旁（从上次落定的偏移接着来）。
 */
export function createPetStage(
  button: HTMLElement,
  windowPort: PetWindowPort | undefined,
  offset: { current: PetPoint },
): InlinePetStage | WindowPetStage {
  if (windowPort !== undefined) {
    const stage = new WindowPetStage(windowPort, () => button.getBoundingClientRect());
    void stage.refresh();
    return stage;
  }
  const stage = new InlinePetStage(button, offset.current, (next) => {
    offset.current = next;
  });
  stage.moveTo(offset.current.x, offset.current.y);
  return stage;
}
