import {
  PET_AMBIENT_ACTIONS,
  PET_CLICK_REACTIONS,
  PET_SQUASH_DEPTH,
  petJumpApexFrame,
  petPhaseFinaleClip,
  petStatusClip,
  petStrokeClip,
  pickWeightedClip,
  planPetRun,
  rollPetAmbient,
  type PetClipId,
  type PetPhase,
  type PetStatusClip,
  type PetTouchRegion,
} from '@topos/plugin-desktop-pet/browser';

import type {
  PetClipRequest,
  PetClipSource,
} from '@/features/conversation/ui/composer/pet-clip-player.js';
import {
  PET_HOP_MS,
  PET_REDUCED_MOTION_HOLD_MS,
  petClipSource,
  type PetDirectorOptions,
  type PetPoint,
} from '@/features/conversation/ui/composer/pet-director-ports.js';
import {
  PetGestures,
  type PetGestureHost,
} from '@/features/conversation/ui/composer/pet-gestures.js';

export {
  PET_HOP_MS,
  petClipSource,
  type PetDirectorOptions,
  type PetAtlas,
  type PetPlayerPort,
  type PetPoint,
  type PetStage,
} from '@/features/conversation/ui/composer/pet-director-ports.js';

type Mode = 'ambient' | 'status' | 'reaction' | 'drag' | 'throw';

/**
 * 桌宠编排器：参照 dsh-pet 的 `PetSprite`——片段首尾相接的自主动作链、
 * 点击挤压、拖拽弹簧跟手、甩抛物理，以及任务状态对动作链的接管。
 * 与参考的差异：跑步是原地动画，不移动桌宠（用户验收时的要求）。
 */
export class PetDirector implements PetGestureHost {
  private mode: Mode = 'ambient';
  private phase: PetPhase | undefined;
  private status: PetStatusClip | null = null;
  private statusSpent = false;
  private lastAction: PetClipId | undefined;
  private lastReaction: PetClipId | null = null;
  private loop: number | null = null;
  private generation = 0;
  private disposed = false;
  private readonly gestures: PetGestures;

  constructor(private readonly options: PetDirectorOptions) {
    this.gestures = new PetGestures(options, this);
  }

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
      this.mode = 'reaction';
      this.play(finale, { onEnded: () => this.resume() });
      return;
    }
    if (this.status !== null || this.mode === 'status') {
      this.resume();
    }
  }

  /** `client` 是视口坐标（`clientX/Y`）。 */
  pointerDown(client: PetPoint): void {
    this.gestures.pointerDown(client);
  }

  pointerMove(client: PetPoint): void {
    this.gestures.pointerMove(client);
  }

  /** `ratio` 是松开时指针在桌宠盒内的相对位置，决定点中了人物的哪个部位。 */
  pointerUp(ratio?: PetPoint): void {
    this.gestures.pointerUp(ratio);
  }

  pointerCancel(): void {
    this.gestures.pointerCancel();
  }

  /** 抚摸：指针没有按下、在人物身上划动。 */
  stroke(point: PetPoint, ratio: PetPoint): void {
    this.gestures.stroke(point, ratio);
  }

  /** 键盘或辅助技术触发的点击。 */
  activate(): void {
    this.cancelLoop();
    this.react();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelLoop();
    this.gestures.dispose();
  }

  // ---- 手势回调 ----

  onPress(): void {
    this.cancelLoop();
    this.options.onInterrupt?.();
  }

  onTap(region: PetTouchRegion): void {
    this.react(region);
  }

  /** 拎起：空中接住时已经停在拎起帧，重播会从下蹲帧开始，看起来像被重新拎了一次。 */
  onDragStart(): void {
    this.mode = 'drag';
    const hold = this.holdClip();
    if (!(this.options.player.clip === hold && this.options.player.held)) {
      this.play(hold, {
        holdAt: hold === 'jump' ? petJumpApexFrame(this.source('jump').frameCount) : 0,
        onEnded: () => this.resume(),
      });
    }
  }

  onThrow(): void {
    this.mode = 'throw';
  }

  /** 落定：播完拿起片段的后半段再回动作链。 */
  onLanded(): void {
    this.mode = 'reaction';
    if (this.options.player.clip === this.holdClip() && !this.options.reducedMotion) {
      this.options.player.release();
      return;
    }
    this.resume();
  }

  onCancelled(): void {
    this.resume();
  }

  onStroke(region: PetTouchRegion): void {
    this.cancelLoop();
    this.mode = 'reaction';
    this.perform(petStrokeClip(region));
  }

  canStroke(): boolean {
    return this.mode !== 'reaction' && this.mode !== 'drag' && this.mode !== 'throw';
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
    // 程序化跳跃自带起跳与落地的挤压，不再叠一次点击挤压。
    const hops = reaction === 'jump' && this.options.fixes?.fakeJump === true;
    if (!this.options.reducedMotion && !hops) {
      this.options.onSquash(PET_SQUASH_DEPTH);
    }
    this.perform(reaction);
  }

  /** 互动与状态片段结束后：有状态片段就回状态，否则进自主动作链。 */
  private resume(): void {
    if (this.disposed || this.gestures.pressing) {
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
    this.perform(action);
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

  /** 播一段一次性回应；假跳的宠物把「跳」换成程序化跳跃。 */
  private perform(clip: PetClipId): void {
    if (clip === 'jump' && this.options.fixes?.fakeJump === true) {
      this.hop();
      return;
    }
    this.play(clip, { onEnded: () => this.resume() });
  }

  /** 程序化跳跃：画面停在当前片段，整个人物按抛物线起落，结束后回到动作链或当时的状态。 */
  private hop(): void {
    if (this.options.reducedMotion || this.options.onHop === undefined) {
      this.resume();
      return;
    }
    this.options.onHop();
    const startedAt = this.options.clock.now();
    this.runLoop((now) => {
      if (now - startedAt < PET_HOP_MS) {
        return true;
      }
      this.resume();
      return false;
    });
  }

  /** 拖拽拎起时停住的片段：真跳停在腾空帧，假跳停在待机姿势（它的跳跃帧是被放大的）。 */
  private holdClip(): PetClipId {
    return this.options.fixes?.fakeJump === true ? 'idle' : 'jump';
  }

  private source(clip: PetClipId, loop = false): PetClipSource {
    return petClipSource(
      this.options.motion,
      clip,
      this.options.atlas,
      loop,
      this.options.fixes?.drop[clip],
    );
  }

  private play(
    clip: PetClipId,
    request: Pick<PetClipRequest, 'onEnded'> & { loop?: boolean; holdAt?: number },
  ): void {
    const generation = ++this.generation;
    const onEnded = request.onEnded;
    // 减少动态效果时播放器停在首帧、从不通知播完；一次性片段由这里计时收尾，
    // 否则编排器会永远停在「互动」里，再也不响应任务状态。
    if (this.options.reducedMotion && onEnded !== undefined && request.loop !== true) {
      this.options.clock.setTimeout(() => {
        if (generation === this.generation && !this.disposed && !this.gestures.pressing) {
          onEnded();
        }
      }, PET_REDUCED_MOTION_HOLD_MS);
    }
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
}
