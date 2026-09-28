import {
  estimatePetReleaseVelocity,
  PET_CLICK_REACTIONS,
  PET_STROKE_DISTANCE,
  PET_STROKE_GAP_MS,
  petStrokeClip,
  petTouchRegion,
  type PetTouchRegion,
  PET_AMBIENT_ACTIONS,
  PET_CLIPS,
  PET_DRAG_THRESHOLD,
  PET_SQUASH_DEPTH,
  petKeyframeSequence,
  petJumpApexFrame,
  petLandingSquash,
  petPhaseFinaleClip,
  petSpringStep,
  petStatusClip,
  pickWeightedClip,
  planPetRun,
  rollPetAmbient,
  stepPetThrow,
  trimPetTrail,
  type DesktopPetMotionProfile,
  type PetBounds,
  type PetClipId,
  type PetDragSample,
  type PetPhase,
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

export interface PetDirectorOptions {
  readonly motion: DesktopPetMotionProfile;
  readonly player: PetPlayerPort;
  readonly stage: PetStage;
  readonly clock: PetClock;
  readonly random: () => number;
  readonly reducedMotion: boolean;
  readonly atlas?: PetAtlas | undefined;
  readonly onSquash: (depth: number) => void;
  /** 「正在使用输入」变化：独立窗口据此保持整窗可交互。 */
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
}

type Mode = 'ambient' | 'status' | 'reaction' | 'drag' | 'throw';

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

const MAX_FOLLOW_DT = 1 / 30;
/** 轻放落地的挤压深度：比点击（0.55）轻得多，只是「放下了」的触感。 */
const PET_GENTLE_LANDING = 0.88;

export function petClipSource(
  motion: DesktopPetMotionProfile,
  clip: PetClipId,
  atlas?: PetAtlas,
  loop = false,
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
      sequence: petKeyframeSequence(frameCount, spec.pingPong, loop),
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

/**
 * 桌宠编排器：参照 dsh-pet 的 `PetSprite`——片段首尾相接的自主动作链、
 * 点击挤压、拖拽弹簧跟手、甩抛物理，以及任务状态对动作链的接管。
 * 与参考的差异：跑步是原地动画，不移动桌宠（用户验收时的要求）。
 */
export class PetDirector {
  private mode: Mode = 'ambient';
  private phase: PetPhase | undefined;
  private status: PetStatusClip | null = null;
  private statusSpent = false;
  private lastAction: PetClipId | undefined;
  private lastReaction: PetClipId | null = null;
  private press: Press | null = null;
  private strokeTrail: {
    readonly region: PetTouchRegion;
    point: PetPoint;
    distance: number;
    at: number;
  } | null = null;
  private loop: number | null = null;
  private generation = 0;
  private busy = false;
  private disposed = false;

  constructor(private readonly options: PetDirectorOptions) {}

  start(phase: PetPhase | undefined): void {
    this.phase = phase;
    this.status = petStatusClip(phase);
    (['idle', 'wave', 'jump'] as const).forEach((clip) =>
      this.options.player.preload(this.source(clip)),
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
    if (this.mode === 'throw') {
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
    const press = this.press;
    if (press !== null) {
      this.advance(press, client);
    }
  }

  /** `ratio` 是松开时指针在桌宠盒内的相对位置，决定点中了人物的哪个部位。 */
  pointerUp(ratio: PetPoint = { x: 0.5, y: 0.5 }): void {
    const press = this.press;
    this.press = null;
    this.options.stage.trackPointer?.(false);
    this.setBusy(false);
    if (press === null) {
      return;
    }
    if (!press.dragging) {
      this.react(petTouchRegion(ratio.x, ratio.y));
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
    const press = this.press;
    this.press = null;
    this.options.stage.trackPointer?.(false);
    this.setBusy(false);
    if (press?.dragging === true) {
      this.cancelLoop();
      this.land();
    } else if (press !== null) {
      this.resume();
    }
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
      this.beginDrag();
    }
    const now = this.options.clock.now();
    press.trail = trimPetTrail([...press.trail, { t: now, x: point.x, y: point.y }], now);
    press.target = { x: press.box.x + press.delta.x, y: press.box.y + press.delta.y };
    if (this.options.reducedMotion || (press.dragging && !this.physical())) {
      this.options.stage.moveTo(press.target.x, press.target.y);
    }
  }

  /**
   * 抚摸：指针没有按下、在人物身上划动。同一部位累计划动够一段距离才回应，鼠标路过不算；
   * 正在播互动片段或被拖拽时不打断。`point` 是视口坐标，`ratio` 是在桌宠盒内的相对位置。
   */
  stroke(point: PetPoint, ratio: PetPoint): void {
    if (
      this.press !== null ||
      this.mode === 'reaction' ||
      this.mode === 'drag' ||
      this.mode === 'throw'
    ) {
      this.strokeTrail = null;
      return;
    }
    const region = petTouchRegion(ratio.x, ratio.y);
    const now = this.options.clock.now();
    const trail = this.strokeTrail;
    if (trail === null || trail.region !== region || now - trail.at > PET_STROKE_GAP_MS) {
      this.strokeTrail = { region, point, distance: 0, at: now };
      return;
    }
    trail.distance += Math.hypot(point.x - trail.point.x, point.y - trail.point.y);
    trail.point = point;
    trail.at = now;
    if (trail.distance < PET_STROKE_DISTANCE) {
      return;
    }
    this.strokeTrail = null;
    this.cancelLoop();
    this.mode = 'reaction';
    this.play(petStrokeClip(region), { onEnded: () => this.resume() });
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

  /**
   * 点中人物某个部位：两侧原地往那边跑；头和腿脚各有固定回应；身体从回应池里随机抽，
   * 避开刚播过的那段。
   */
  private react(region: PetTouchRegion = 'body'): void {
    this.mode = 'reaction';
    if ((region === 'left' || region === 'right') && !this.options.reducedMotion) {
      this.run(region === 'right' ? 'run-right' : 'run-left');
      return;
    }
    const reaction =
      region === 'body' || region === 'left' || region === 'right'
        ? pickWeightedClip(
            PET_CLICK_REACTIONS,
            this.options.random(),
            this.lastReaction ?? undefined,
          )
        : petStrokeClip(region);
    this.lastReaction = reaction;
    if (!this.options.reducedMotion) {
      this.options.onSquash(PET_SQUASH_DEPTH);
    }
    this.play(reaction, { onEnded: () => this.resume() });
  }

  private beginDrag(): void {
    this.mode = 'drag';
    // 空中接住时已经停在拎起帧，重播会从下蹲帧开始，看起来像被重新拎了一次。
    if (!(this.options.player.clip === 'jump' && this.options.player.held)) {
      const jump = this.source('jump');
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
    if (kind === 'move') {
      this.run();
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

  /** 原地跑步：朝向随机或由点击区域指定，播 3–5 个完整步态周期后回待机或当时的状态。 */
  private run(forced?: 'run-left' | 'run-right'): void {
    const plan = planPetRun(this.options.random());
    const clip = forced ?? (plan.facing === 'right' ? 'run-right' : 'run-left');
    const source = this.source(clip, true);
    const frames = source.sequence?.length ?? source.frameCount;
    const duration = (plan.cycles * frames * 1000) / source.fps;
    this.play(clip, { loop: true });
    const startedAt = this.options.clock.now();
    this.runLoop((now) => {
      if (now - startedAt < duration) {
        return true;
      }
      if (forced === undefined) {
        this.play('idle', { onEnded: () => this.resume() });
      } else {
        this.resume();
      }
      return false;
    });
  }

  private physical(): boolean {
    return this.options.stage.physics !== false;
  }

  private source(clip: PetClipId, loop = false): PetClipSource {
    return petClipSource(this.options.motion, clip, this.options.atlas, loop);
  }

  private play(
    clip: PetClipId,
    request: Pick<PetClipRequest, 'onEnded'> & { loop?: boolean; holdAt?: number },
  ): void {
    const generation = ++this.generation;
    const onEnded = request.onEnded;
    this.options.player.play({
      clip,
      source: this.source(clip, request.loop ?? false),
      loop: request.loop ?? false,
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
