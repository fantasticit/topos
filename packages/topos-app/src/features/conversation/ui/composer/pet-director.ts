import {
  estimatePetReleaseVelocity,
  nextPetClickReaction,
  PET_AMBIENT_ACTIONS,
  PET_CLIPS,
  PET_DRAG_THRESHOLD,
  PET_SQUASH_DEPTH,
  petClipCrossfades,
  petJumpApexFrame,
  petLandingSquash,
  petPhaseFinaleClip,
  petRoamPosition,
  petSpringStep,
  petStatusClip,
  pickWeightedClip,
  planPetRoam,
  rollPetAmbient,
  stepPetThrow,
  trimPetTrail,
  type DesktopPetMotionProfile,
  type PetBounds,
  type PetClipId,
  type PetDragSample,
  type PetFacing,
  type PetPhase,
  type PetRoamPlan,
  type PetStatusClip,
} from '@topos/plugin-desktop-pet/browser';

import type {
  PetClipRequest,
  PetClipSource,
  PetClock,
} from '@/features/conversation/ui/composer/pet-clip-player.js';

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
   * 里 `screenY` 是翻转的，指针上移时它反而增大。独立窗口随拖拽移动，视口原点就是窗口位置。
   */
  pointerOrigin(): PetPoint;
}

export interface PetPlayerPort {
  readonly clip: PetClipId | null;
  /** 当前片段停在保持帧（拖拽拎起、飞行中）。 */
  readonly held: boolean;
  play(request: PetClipRequest): void;
  preload(source: PetClipSource): void;
  release(): void;
}

export interface PetDirectorOptions {
  readonly motion: DesktopPetMotionProfile;
  readonly player: PetPlayerPort;
  readonly stage: PetStage;
  readonly clock: PetClock;
  readonly random: () => number;
  readonly reducedMotion: boolean;
  /** 桌宠盒宽（px），漫游距离与速度以它为单位。 */
  readonly width: () => number;
  readonly onSquash: (depth: number) => void;
  /** 「正在使用输入」变化：独立窗口据此保持整窗可交互。 */
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
}

type Mode = 'ambient' | 'status' | 'reaction' | 'drag' | 'throw' | 'roam';

interface Press {
  readonly start: PetPoint;
  readonly box: PetPoint;
  dragging: boolean;
  trail: PetDragSample[];
  target: PetPoint;
}

const MAX_FOLLOW_DT = 1 / 30;

export function petClipSource(motion: DesktopPetMotionProfile, clip: PetClipId): PetClipSource {
  const action = motion.actions[PET_CLIPS[clip].row] ?? motion.actions[0];
  if (action === undefined) {
    throw new Error('桌宠动作清单为空');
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

/**
 * 桌宠编排器：严格参照 dsh-pet 的 `PetSprite`——片段首尾相接的自主动作链、
 * 点击挤压、拖拽弹簧跟手、甩抛物理、真实位移的漫游，以及任务状态对动作链的接管。
 */
export class PetDirector {
  private mode: Mode = 'ambient';
  private phase: PetPhase | undefined;
  private status: PetStatusClip | null = null;
  private statusSpent = false;
  private facing: PetFacing;
  private lastAction: PetClipId | undefined;
  private lastReaction: PetClipId | null = null;
  private press: Press | null = null;
  private loop: number | null = null;
  private generation = 0;
  private busy = false;
  private disposed = false;

  constructor(private readonly options: PetDirectorOptions) {
    this.facing = options.random() < 0.5 ? 'left' : 'right';
  }

  start(phase: PetPhase | undefined): void {
    this.phase = phase;
    this.status = petStatusClip(phase);
    (['idle', 'wave', 'jump'] as const).forEach((clip) =>
      this.options.player.preload(petClipSource(this.options.motion, clip)),
    );
    this.resume();
  }

  setPhase(next: PetPhase | undefined): void {
    const previous = this.phase;
    if (previous === next) {
      return;
    }
    this.phase = next;
    this.status = petStatusClip(next);
    this.statusSpent = false;
    if (this.mode === 'drag' || this.mode === 'throw' || this.mode === 'reaction') {
      return;
    }
    const finale = petPhaseFinaleClip(previous, next);
    if (this.status === null && finale !== null) {
      this.cancelLoop();
      this.play(finale, { onEnded: () => this.resume() });
      this.mode = 'reaction';
      return;
    }
    if (this.status !== null || this.mode === 'status') {
      this.resume();
    }
  }

  /** `client` 是视口坐标（`clientX/Y`）。 */
  pointerDown(client: PetPoint): void {
    const point = this.toStage(client);
    this.cancelLoop();
    if (this.mode === 'roam' || this.mode === 'throw') {
      this.options.stage.settle();
    }
    const box = this.options.stage.position();
    this.press = { start: point, box, dragging: false, trail: [], target: box };
    this.setBusy(true);
  }

  pointerMove(client: PetPoint): void {
    const press = this.press;
    if (press === null) {
      return;
    }
    const point = this.toStage(client);
    const dx = point.x - press.start.x;
    const dy = point.y - press.start.y;
    if (!press.dragging) {
      if (Math.hypot(dx, dy) < PET_DRAG_THRESHOLD) {
        return;
      }
      press.dragging = true;
      this.beginDrag();
    }
    const now = this.options.clock.now();
    press.trail = trimPetTrail([...press.trail, { t: now, x: point.x, y: point.y }], now);
    press.target = { x: press.box.x + dx, y: press.box.y + dy };
    if (this.options.reducedMotion) {
      this.options.stage.moveTo(press.target.x, press.target.y);
    }
  }

  pointerUp(): void {
    const press = this.press;
    this.press = null;
    this.setBusy(false);
    if (press === null) {
      return;
    }
    if (!press.dragging) {
      this.react();
      return;
    }
    this.cancelLoop();
    const velocity = this.options.reducedMotion
      ? null
      : estimatePetReleaseVelocity(press.trail, this.options.clock.now());
    if (velocity === null) {
      this.land();
      return;
    }
    this.throwFrom(this.options.stage.position(), velocity.vx, velocity.vy);
  }

  pointerCancel(): void {
    const press = this.press;
    this.press = null;
    this.setBusy(false);
    if (press?.dragging === true) {
      this.cancelLoop();
      this.land();
    } else if (press !== null) {
      this.resume();
    }
  }

  /** 键盘或辅助技术触发的点击。 */
  activate(): void {
    this.cancelLoop();
    this.react();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelLoop();
  }

  private react(): void {
    const reaction = nextPetClickReaction(this.lastReaction);
    this.lastReaction = reaction;
    this.mode = 'reaction';
    if (!this.options.reducedMotion) {
      this.options.onSquash(PET_SQUASH_DEPTH);
    }
    this.play(reaction, { onEnded: () => this.resume() });
  }

  private beginDrag(): void {
    this.mode = 'drag';
    // 空中接住时已经停在拎起帧，重播会从下蹲帧开始，看起来像被重新拎了一次。
    if (!(this.options.player.clip === 'jump' && this.options.player.held)) {
      const jump = petClipSource(this.options.motion, 'jump');
      this.play('jump', {
        holdAt: petJumpApexFrame(jump.frameCount),
        onEnded: () => this.resume(),
      });
    }
    if (!this.options.reducedMotion) {
      this.follow();
    }
  }

  /** 过阻尼弹簧追指针（参考 `startDragFollow`）。 */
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
      const current = this.options.stage.position();
      velocity.x = petSpringStep(velocity.x, current.x, press.target.x, dt);
      velocity.y = petSpringStep(velocity.y, current.y, press.target.y, dt);
      this.options.stage.moveTo(current.x + velocity.x * dt, current.y + velocity.y * dt);
      return true;
    });
  }

  /** 重力、撞边反弹、落地摩擦（参考 `startThrow`）。 */
  private throwFrom(start: PetPoint, vx: number, vy: number): void {
    this.mode = 'throw';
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
        this.land();
        return false;
      }
      return true;
    });
  }

  /** 松手、落定：播完拿起片段的后半段再回动作链。 */
  private land(): void {
    this.options.stage.settle();
    this.mode = 'reaction';
    if (this.options.player.clip === 'jump' && !this.options.reducedMotion) {
      this.options.player.release();
      return;
    }
    this.resume();
  }

  /** 互动与状态片段结束后：有状态片段就回状态，否则进自主动作链。 */
  private resume(): void {
    if (this.disposed || this.press !== null) {
      return;
    }
    this.cancelLoop();
    if (this.mode === 'roam') {
      this.options.stage.settle();
    }
    const status = this.status;
    if (status !== null && !(this.statusSpent && !status.loop)) {
      this.mode = 'status';
      this.play(status.clip, {
        loop: status.loop,
        onEnded: () => {
          this.statusSpent = true;
          this.resume();
        },
      });
      return;
    }
    this.ambient();
  }

  /** 自主动作链的一步（参考 `playIdle`）。 */
  private ambient(): void {
    this.mode = 'ambient';
    if (this.options.reducedMotion) {
      this.play('idle', {});
      return;
    }
    const kind = rollPetAmbient(this.options.random());
    if (kind === 'move' && this.roam()) {
      return;
    }
    if (kind === 'idle') {
      this.play('idle', { onEnded: () => this.resume() });
      return;
    }
    const action = pickWeightedClip(PET_AMBIENT_ACTIONS, this.options.random(), this.lastAction);
    this.lastAction = action;
    this.play(action, { onEnded: () => this.resume() });
  }

  /** 真实位移的漫游（参考 `tryMove` / `startMoveDrive`）；放不下返回 false。 */
  private roam(): boolean {
    const origin = this.options.stage.position();
    const plan = planPetRoam({
      x: origin.x,
      bounds: this.options.stage.bounds(),
      width: this.options.width(),
      facing: this.facing,
      roll: this.options.random(),
    });
    if (plan === null) {
      return false;
    }
    this.mode = 'roam';
    this.facing = plan.facing;
    this.play(plan.facing === 'right' ? 'run-right' : 'run-left', { loop: true });
    this.drive(plan, origin.y);
    return true;
  }

  private drive(plan: PetRoamPlan, y: number): void {
    const startedAt = this.options.clock.now();
    this.runLoop((now) => {
      const step = petRoamPosition(plan, now - startedAt);
      this.options.stage.moveTo(step.x, y);
      if (!step.done) {
        return true;
      }
      this.options.stage.settle();
      this.mode = 'ambient';
      this.play('idle', { onEnded: () => this.resume() });
      return false;
    });
  }

  private play(
    clip: PetClipId,
    request: Pick<PetClipRequest, 'onEnded'> & { loop?: boolean; holdAt?: number },
  ): void {
    const generation = ++this.generation;
    const onEnded = request.onEnded;
    this.options.player.play({
      clip,
      source: petClipSource(this.options.motion, clip),
      loop: request.loop ?? false,
      rate: PET_CLIPS[clip].playbackRate,
      crossfade: petClipCrossfades(this.options.player.clip, clip),
      holdAt: request.holdAt,
      onEnded:
        onEnded === undefined
          ? undefined
          : () => {
              if (generation === this.generation && !this.disposed) {
                onEnded();
              }
            },
    });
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
