import {
  estimatePetReleaseVelocity,
  PET_DRAG_THRESHOLD,
  PET_STROKE_DISTANCE,
  PET_STROKE_GAP_MS,
  petLandingSquash,
  petSpringStep,
  petTouchRegion,
  stepPetThrow,
  trimPetTrail,
  type PetDragSample,
  type PetTouchRegion,
} from '@topos/plugin-desktop-pet/browser';

import type { PetClock } from '@/features/conversation/ui/composer/pet-clip-player.js';
import type { PetPoint, PetStage } from '@/features/conversation/ui/composer/pet-director-ports.js';

/**
 * 手势对编排器的回调：手势只管「手在做什么、桌宠被移到哪」，播什么片段由编排器决定。
 * 两套引擎（v2 图集、v3 视频）共用同一份手势。
 */
export interface PetGestureHost {
  /** 按下：编排器停掉自己的帧循环与特效。 */
  onPress(): void;
  /** 未过拖拽阈值就松开：点中了人物的哪个部位。 */
  onTap(region: PetTouchRegion): void;
  /** 越过拖拽阈值：开始拎起。 */
  onDragStart(): void;
  /** 快甩出手：桌宠进入抛物线飞行。 */
  onThrow(): void;
  /** 轻放或飞行落定：桌宠已经停在地上。 */
  onLanded(): void;
  /** 按下后被系统打断、没有拖动：交还动作链。 */
  onCancelled(): void;
  /** 抚摸够了某个部位。 */
  onStroke(region: PetTouchRegion): void;
  /** 编排器此刻是否接受抚摸（回应播放中不打断）。 */
  canStroke(): boolean;
}

export interface PetGestureOptions {
  readonly stage: PetStage;
  readonly clock: PetClock;
  readonly reducedMotion: boolean;
  readonly onSquash: (depth: number) => void;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
  /**
   * 双击：配了才识别（独立窗口据此开关快捷菜单）。第二下不再当点击回应，而是交还动作链再回调；
   * 没配时连点两下就是两次点击。
   */
  readonly onDoubleTap?: (() => void) | undefined;
}

/** 两次点击算作双击的最大间隔与最大距离（px）。 */
export const PET_DOUBLE_TAP_MS = 350;
export const PET_DOUBLE_TAP_SLOP = 16;

interface Press {
  readonly start: PetPoint;
  /** 第一次拿到原生光标时的位置；之后的位移都以它为起点，两种坐标来源不混用。 */
  liveStart: PetPoint | null;
  delta: PetPoint;
  readonly box: PetPoint;
  dragging: boolean;
  trail: PetDragSample[];
  target: PetPoint;
}

interface StrokeTrail {
  readonly region: PetTouchRegion;
  point: PetPoint;
  distance: number;
  at: number;
}

const MAX_FOLLOW_DT = 1 / 30;
/** 轻放落地的挤压深度：比点击（0.55）轻得多，只是「放下了」的触感。 */
export const PET_GENTLE_LANDING = 0.88;

/**
 * 按压、拖拽、甩抛与抚摸（参考 dsh-pet 的 `onPointerDown` / `startDragFollow` / `startThrow`）。
 * 拖拽跟手：输入框旁用过阻尼弹簧，独立窗口 1:1；松手：输入框旁按轨迹估速甩抛，独立窗口原地放下。
 */
export class PetGestures {
  private press: Press | null = null;
  private stroking: StrokeTrail | null = null;
  private loop: number | null = null;
  private flying = false;
  private busy = false;
  private disposed = false;
  /** 上一次点击（未拖动的松开）：用于识别双击。 */
  private lastTap: { readonly at: number; readonly point: PetPoint } | null = null;

  constructor(
    private readonly options: PetGestureOptions,
    private readonly host: PetGestureHost,
  ) {}

  /** 正在按住（包括拖拽中）。 */
  get pressing(): boolean {
    return this.press !== null;
  }

  /** `client` 是视口坐标（`clientX/Y`）。 */
  pointerDown(client: PetPoint): void {
    const point = this.toStage(client);
    this.cancelLoop();
    this.host.onPress();
    if (this.flying) {
      this.flying = false;
      this.options.stage.settle();
    }
    const box = this.options.stage.position();
    this.press = {
      start: point,
      liveStart: null,
      delta: { x: 0, y: 0 },
      box,
      dragging: false,
      trail: [],
      target: box,
    };
    this.options.stage.trackPointer?.(true);
    this.setBusy(true);
  }

  pointerMove(client: PetPoint): void {
    if (this.press !== null) {
      this.advance(this.press, client);
    }
  }

  /** `ratio` 是松开时指针在桌宠盒内的相对位置，决定点中了人物的哪个部位。 */
  pointerUp(ratio: PetPoint = { x: 0.5, y: 0.5 }): void {
    const press = this.release();
    if (press === null) {
      return;
    }
    if (!press.dragging) {
      this.tap(press.start, ratio);
      return;
    }
    this.cancelLoop();
    const velocity =
      this.options.reducedMotion || !this.physical()
        ? null
        : estimatePetReleaseVelocity(press.trail, this.options.clock.now());
    if (velocity === null) {
      // 轻放：原地落下，给一下轻微的落地挤压。
      if (!this.options.reducedMotion) {
        this.options.onSquash(PET_GENTLE_LANDING);
      }
      this.land();
      return;
    }
    this.throwFrom(this.options.stage.position(), velocity.vx, velocity.vy);
  }

  pointerCancel(): void {
    this.lastTap = null;
    const press = this.release();
    if (press?.dragging === true) {
      this.cancelLoop();
      this.land();
    } else if (press !== null) {
      this.host.onCancelled();
    }
  }

  /**
   * 抚摸：指针没有按下、在人物身上划动。同一部位累计划动够一段距离才回应，鼠标路过不算。
   * `point` 是视口坐标，`ratio` 是在桌宠盒内的相对位置。
   */
  stroke(point: PetPoint, ratio: PetPoint): void {
    if (this.press !== null || this.flying || !this.host.canStroke()) {
      this.stroking = null;
      return;
    }
    const region = petTouchRegion(ratio.x, ratio.y);
    const now = this.options.clock.now();
    const trail = this.stroking;
    if (trail === null || trail.region !== region || now - trail.at > PET_STROKE_GAP_MS) {
      this.stroking = { region, point, distance: 0, at: now };
      return;
    }
    trail.distance += Math.hypot(point.x - trail.point.x, point.y - trail.point.y);
    trail.point = point;
    trail.at = now;
    if (trail.distance >= PET_STROKE_DISTANCE) {
      this.stroking = null;
      this.host.onStroke(region);
    }
  }

  /** 按压中被销毁（切换宠物、上下文丢失）时也要交还输入占用，否则独立窗口会一直不穿透。 */
  dispose(): void {
    this.disposed = true;
    this.cancelLoop();
    this.release();
  }

  /** 第二下落在时限与距离内就是双击：不播第二个回应，交还动作链，再开关菜单。 */
  private tap(point: PetPoint, ratio: PetPoint): void {
    const now = this.options.clock.now();
    const last = this.lastTap;
    const double =
      this.options.onDoubleTap !== undefined &&
      last !== null &&
      now - last.at <= PET_DOUBLE_TAP_MS &&
      Math.hypot(point.x - last.point.x, point.y - last.point.y) <= PET_DOUBLE_TAP_SLOP;
    if (double) {
      this.lastTap = null;
      this.host.onCancelled();
      this.options.onDoubleTap?.();
      return;
    }
    this.lastTap = { at: now, point };
    this.host.onTap(petTouchRegion(ratio.x, ratio.y));
  }

  private release(): Press | null {
    const press = this.press;
    this.press = null;
    if (press !== null) {
      this.options.stage.trackPointer?.(false);
    }
    this.setBusy(false);
    return press;
  }

  /**
   * 推进一次按压：优先用舞台量到的原生指针，没有时用视口坐标推算。第一次拿到原生指针时，
   * 以「当前原生位置 − 已有位移」为起点接上，避免两种来源切换时位置跳一下。
   */
  private advance(press: Press, client: PetPoint | null): void {
    const live = this.options.stage.livePointer?.() ?? null;
    let point: PetPoint;
    if (live !== null) {
      press.liveStart ??= { x: live.x - press.delta.x, y: live.y - press.delta.y };
      point = live;
      press.delta = { x: live.x - press.liveStart.x, y: live.y - press.liveStart.y };
    } else if (client !== null) {
      point = this.toStage(client);
      press.delta = { x: point.x - press.start.x, y: point.y - press.start.y };
    } else {
      return;
    }
    if (!press.dragging) {
      if (Math.hypot(press.delta.x, press.delta.y) < PET_DRAG_THRESHOLD) {
        return;
      }
      press.dragging = true;
      // 拖过就不再是「连点」：否则点一下、小拖一下、再点一下，第三下会和第一下凑成双击。
      this.lastTap = null;
      this.host.onDragStart();
      if (!this.options.reducedMotion) {
        this.follow();
      }
    }
    const now = this.options.clock.now();
    press.trail = trimPetTrail([...press.trail, { t: now, x: point.x, y: point.y }], now);
    press.target = this.clamp({ x: press.box.x + press.delta.x, y: press.box.y + press.delta.y });
    if (this.options.reducedMotion || !this.physical()) {
      this.options.stage.moveTo(press.target.x, press.target.y);
    }
  }

  /** 过阻尼弹簧追指针（参考 `startDragFollow`）；独立窗口只逐帧读原生光标、直接跟手。 */
  private follow(): void {
    const velocity = { x: 0, y: 0 };
    let last = this.options.clock.now();
    this.runLoop((now) => {
      const press = this.press;
      if (press === null) {
        return false;
      }
      const dt = Math.min((now - last) / 1000, MAX_FOLLOW_DT);
      last = now;
      // 窗口在光标下移动时浏览器不一定再派发 pointermove，逐帧读一次原生指针。
      this.advance(press, null);
      if (!this.physical()) {
        return true;
      }
      const current = this.options.stage.position();
      velocity.x = petSpringStep(velocity.x, current.x, press.target.x, dt);
      velocity.y = petSpringStep(velocity.y, current.y, press.target.y, dt);
      this.options.stage.moveTo(current.x + velocity.x * dt, current.y + velocity.y * dt);
      return true;
    });
  }

  /** 重力、撞边反弹、落地摩擦（参考 `startThrow`）。 */
  private throwFrom(start: PetPoint, vx: number, vy: number): void {
    this.flying = true;
    this.host.onThrow();
    let state = { x: start.x, y: start.y, vx, vy };
    let last = this.options.clock.now();
    let wasGrounded = false;
    this.runLoop((now) => {
      const dt = (now - last) / 1000;
      last = now;
      const impact = state.vy;
      const next = stepPetThrow(state, dt, this.options.stage.bounds());
      state = next;
      this.options.stage.moveTo(next.x, next.y);
      if (next.bounced && next.grounded && !wasGrounded) {
        this.options.onSquash(petLandingSquash(impact));
      }
      wasGrounded = next.grounded;
      if (next.atRest) {
        this.flying = false;
        this.land();
        return false;
      }
      return true;
    });
  }

  private land(): void {
    const at = this.options.stage.position();
    const kept = this.clamp(at);
    if (kept.x !== at.x || kept.y !== at.y) {
      this.options.stage.moveTo(kept.x, kept.y);
    }
    this.options.stage.settle();
    this.host.onLanded();
  }

  /**
   * 输入框旁的桌宠拖拽与轻放都夹在可活动范围内：不压住输入区，也不留在视口外找不回来。
   * 独立窗口不夹——它的范围是窗口所在那块屏的工作区，夹住就拖不到另一块屏上去。
   */
  private clamp(point: PetPoint): PetPoint {
    if (!this.physical()) {
      return point;
    }
    const bounds = this.options.stage.bounds();
    return {
      x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
      y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y)),
    };
  }

  private physical(): boolean {
    return this.options.stage.physics !== false;
  }

  private runLoop(step: (now: number) => boolean): void {
    this.cancelLoop();
    const tick = (now: number) => {
      this.loop = null;
      if (!this.disposed && step(now)) {
        this.loop = this.options.clock.requestFrame(tick);
      }
    };
    this.loop = this.options.clock.requestFrame(tick);
  }

  private cancelLoop(): void {
    if (this.loop !== null) {
      this.options.clock.cancelFrame(this.loop);
      this.loop = null;
    }
  }

  private toStage(client: PetPoint): PetPoint {
    const origin = this.options.stage.pointerOrigin();
    return { x: client.x + origin.x, y: client.y + origin.y };
  }

  private setBusy(busy: boolean): void {
    if (this.busy !== busy) {
      this.busy = busy;
      this.options.onInputBusy?.(busy);
    }
  }
}
