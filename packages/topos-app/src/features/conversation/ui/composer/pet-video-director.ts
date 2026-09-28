import {
  PET_SQUASH_DEPTH,
  petPhaseFinaleClip,
  petVideoMoveProgress,
  petVideoStatusOf,
  pickPetVideoClip,
  planPetVideoMove,
  rollPetVideoAmbient,
  type DesktopPetVideoProfile,
  type PetFacing,
  type PetPhase,
  type PetTouchRegion,
  type PetVideoMovePlan,
  type PetVideoStatus,
} from '@topos/plugin-desktop-pet/browser';

import type { PetClock } from '@/features/conversation/ui/composer/pet-clip-player.js';
import {
  PET_REDUCED_MOTION_HOLD_MS,
  type PetPoint,
  type PetStage,
} from '@/features/conversation/ui/composer/pet-director-ports.js';
import {
  PetGestures,
  type PetGestureHost,
} from '@/features/conversation/ui/composer/pet-gestures.js';
import type { PetVideoRequest } from '@/features/conversation/ui/composer/pet-video-player.js';

/** 编排器眼里的视频播放器。 */
export interface PetVideoPlayerPort {
  readonly clip: string | null;
  play(request: PetVideoRequest): void;
}

export interface PetVideoDirectorOptions {
  readonly profile: DesktopPetVideoProfile;
  readonly player: PetVideoPlayerPort;
  readonly stage: PetStage;
  readonly clock: PetClock;
  readonly random: () => number;
  readonly reducedMotion: boolean;
  /** 视频舞台宽（px，整张 16:9 画布显示出来的宽，参考的 `--dsh-pet-size`）：行走距离按它缩放。 */
  readonly width: () => number;
  readonly onSquash: (depth: number) => void;
  readonly onInterrupt?: (() => void) | undefined;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
  /** 双击：独立窗口开关快捷菜单。 */
  readonly onDoubleTap?: (() => void) | undefined;
}

type Mode = 'ambient' | 'status' | 'reaction' | 'drag' | 'throw' | 'move';

interface Play {
  readonly loop?: boolean;
  /** 自然衔接（上一段播完）才淡入；缺省按「是不是从播完回调里发起」判断。 */
  readonly crossfade?: boolean;
  readonly onEnded?: () => void;
  readonly onReady?: (video: HTMLVideoElement) => void;
}

/**
 * 视频桌宠编排器：严格参照 dsh-pet 的 `PetSprite`。
 * - 片段播完按权重抽下一段（待机 / 转身 / 行走 / 分类动作），转身播完翻转朝向，朝右整体镜像；
 * - 行走：输入框旁按 `currentTime` 平移（首尾静止段原地），独立窗口原地播；
 * - 点击挤压 + 回应，头部与腿脚优先用触摸片段，左右两侧触发行走；拖拽播拎起片段；
 * - 任务状态档位接管动作链，互动后回到当时最新的状态。
 */
export class PetVideoDirector implements PetGestureHost {
  private mode: Mode = 'ambient';
  private phase: PetPhase | undefined;
  private status: PetVideoStatus | null = null;
  private statusSpent = false;
  private facing: PetFacing = 'left';
  private lastClip: string | null = null;
  private loop: number | null = null;
  private generation = 0;
  private disposed = false;
  /** 正在执行某段的播完回调：此时发起的下一段是自然衔接，可以淡入。 */
  private chaining = false;
  /** 行走在输入框旁平移中：被打断时要把走到的位置落定，否则下次重建会跳回起点。 */
  private walking = false;
  private readonly gestures: PetGestures;

  constructor(private readonly options: PetVideoDirectorOptions) {
    this.gestures = new PetGestures(options, this);
  }

  start(phase: PetPhase | undefined): void {
    this.phase = phase;
    this.status = petVideoStatusOf(phase);
    this.resume();
  }

  setPhase(next: PetPhase | undefined): void {
    const previous = this.phase;
    if (previous === next) {
      return;
    }
    this.phase = next;
    this.status = petVideoStatusOf(next);
    this.statusSpent = false;
    if (this.mode === 'drag' || this.mode === 'throw' || this.mode === 'reaction') {
      return;
    }
    const success = this.pool('success');
    if (this.status === null && petPhaseFinaleClip(previous, next) !== null && success.length > 0) {
      this.stopLoop();
      this.mode = 'reaction';
      this.playOnce(success);
      return;
    }
    if (this.status !== null || this.mode === 'status') {
      this.resume();
    }
  }

  pointerDown(client: PetPoint): void {
    this.gestures.pointerDown(client);
  }

  pointerMove(client: PetPoint): void {
    this.gestures.pointerMove(client);
  }

  pointerUp(ratio?: PetPoint): void {
    this.gestures.pointerUp(ratio);
  }

  pointerCancel(): void {
    this.gestures.pointerCancel();
  }

  stroke(point: PetPoint, ratio: PetPoint): void {
    this.gestures.stroke(point, ratio);
  }

  /** 键盘或辅助技术触发的点击。 */
  activate(): void {
    this.stopLoop();
    this.onTap('body');
  }

  dispose(): void {
    this.stopLoop();
    this.disposed = true;
    this.gestures.dispose();
  }

  // ---- 手势回调 ----

  onPress(): void {
    // 按下即作废进行中片段的回调：拖拽池为空时不会有新片段替它们作废，
    // 迟到的播完或行走就绪回调会在拖拽、甩抛途中启动动作链，和手势抢同一个舞台。
    this.generation += 1;
    this.stopLoop();
    this.options.onInterrupt?.();
  }

  /** 点中人物某个部位：两侧行走，头与腿脚优先触摸片段，身体从点击回应里随机抽。 */
  onTap(region: PetTouchRegion): void {
    this.mode = 'reaction';
    if ((region === 'left' || region === 'right') && this.walk(region)) {
      return;
    }
    // 参考 pendingSquash：等回应片段真正成为前台再压，不和切换叠在一起。
    this.playOnce(this.touchPool(region), undefined, () => {
      if (!this.options.reducedMotion) {
        this.options.onSquash(PET_SQUASH_DEPTH);
      }
    });
  }

  /** 拎起：播拖拽片段；播完停在末帧，直到松手（参考 handleEnded 的拖拽分支）。 */
  onDragStart(): void {
    this.mode = 'drag';
    const drag = this.options.profile.animations.drag;
    const clip = pickPetVideoClip(drag, this.options.random(), this.lastClip);
    if (clip !== undefined) {
      this.play(clip, {});
    }
  }

  onThrow(): void {
    this.mode = 'throw';
  }

  /** 落定：直接回到动作链或当时的状态（参考 onPointerUp 播一段待机）。 */
  onLanded(): void {
    this.mode = 'reaction';
    this.resume();
  }

  onCancelled(): void {
    this.resume();
  }

  onStroke(region: PetTouchRegion): void {
    this.stopLoop();
    this.mode = 'reaction';
    this.playOnce(this.touchPool(region === 'left' || region === 'right' ? 'body' : region));
  }

  canStroke(): boolean {
    return this.mode === 'ambient' || this.mode === 'status';
  }

  // ---- 动作链 ----

  /** 互动与状态片段结束后：有状态片段就回状态，否则进自主动作链（参考 resumeWorkStatusAnim）。 */
  private resume(): void {
    if (this.disposed || this.gestures.pressing) {
      return;
    }
    this.stopLoop();
    const status = this.status;
    const pool = status === null ? [] : this.pool(status.slot);
    if (status !== null && pool.length > 0 && !(this.statusSpent && !status.loop)) {
      this.mode = 'status';
      const clip = pickPetVideoClip(pool, this.options.random(), this.lastClip) ?? pool[0];
      // 多候选档位：播完一段轮换到下一段；单候选：无限循环（参考 nextWorkStatusAnim）。
      const rotate = pool.length > 1 || !status.loop;
      this.play(clip as string, {
        loop: !rotate,
        onEnded: () => {
          this.statusSpent = !status.loop;
          this.resume();
        },
      });
      return;
    }
    this.ambient();
  }

  /** 自主动作链的一步（参考 playIdle）。 */
  private ambient(): void {
    this.mode = 'ambient';
    const { animations, weights } = this.options.profile;
    if (this.options.reducedMotion) {
      this.play(animations.idle[0] as string, {});
      return;
    }
    const next = rollPetVideoAmbient(
      this.options.random(),
      weights,
      { turn: animations.turn.length > 0, move: animations.moves.length > 0 },
      animations.categories,
      this.facing,
    );
    if (next.kind === 'turn') {
      this.playOnce(animations.turn, () => {
        this.facing = this.facing === 'left' ? 'right' : 'left';
      });
      return;
    }
    if (next.kind === 'move' && this.walk(this.facing)) {
      return;
    }
    if (next.kind === 'action') {
      this.playOnce(next.category.actions);
      return;
    }
    this.playOnce(animations.idle);
  }

  /**
   * 行走（参考 tryMove / startMoveDrive）：输入框旁按 `currentTime` 平移，独立窗口原地播。
   * 放不下（两边都越界）返回 false，调用方改播别的。
   */
  private walk(facing: PetFacing): boolean {
    const move = this.options.profile.animations.moves[0];
    if (move === undefined || this.options.reducedMotion) {
      return false;
    }
    const inPlace = this.options.stage.physics === false;
    const origin = this.options.stage.position();
    const bounds = this.options.stage.bounds();
    const plan = inPlace
      ? null
      : planPetVideoMove({
          x: origin.x,
          minX: bounds.minX,
          maxX: bounds.maxX,
          width: this.options.width(),
          facing,
          move,
          roll: this.options.random(),
        });
    if (!inPlace && plan === null) {
      return false;
    }
    const turned = plan !== null && plan.facing !== this.facing;
    this.facing = plan?.facing ?? facing;
    this.mode = 'move';
    this.walking = plan !== null;
    this.play(move.clip, {
      // 靠边掉头：新片段是反向镜像，淡入会把左右两个站姿叠在一起。
      ...(turned ? { crossfade: false } : {}),
      onEnded: () => {
        this.walking = false;
        this.options.stage.settle();
        this.resume();
      },
      ...(plan === null ? {} : { onReady: (video) => this.drive(plan, origin.y, video) }),
    });
    return true;
  }

  private drive(plan: PetVideoMovePlan, y: number, video: HTMLVideoElement): void {
    this.runLoop(() => {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
      const progress = petVideoMoveProgress(
        video.currentTime,
        duration,
        plan.leadSec,
        plan.tailSec,
      );
      this.options.stage.moveTo(plan.fromX + (plan.toX - plan.fromX) * progress, y);
      return progress < 1;
    });
  }

  private touchPool(region: PetTouchRegion): readonly string[] {
    const { clicks, touch } = this.options.profile.animations;
    let special: readonly string[] | undefined;
    if (region === 'head') {
      special = touch.head;
    } else if (region === 'feet') {
      special = touch.feet;
    }
    return special !== undefined && special.length > 0 ? special : clicks;
  }

  private pool(slot: keyof DesktopPetVideoProfile['animations']['workStatus']): readonly string[] {
    return this.options.profile.animations.workStatus[slot] ?? [];
  }

  /** 从池里抽一段播一次，播完回动作链；池空时直接回动作链。 */
  private playOnce(pool: readonly string[], afterEnd?: () => void, onFront?: () => void): void {
    const clip = pickPetVideoClip(pool, this.options.random(), this.lastClip);
    if (clip === undefined) {
      const generation = this.generation;
      this.options.clock.setTimeout(() => {
        if (generation === this.generation) {
          this.resume();
        }
      }, 0);
      return;
    }
    this.play(clip, {
      onEnded: () => {
        afterEnd?.();
        this.resume();
      },
      ...(onFront === undefined ? {} : { onReady: () => onFront() }),
    });
  }

  private play(clip: string, request: Play): void {
    const generation = ++this.generation;
    this.lastClip = clip;
    const guard = (callback: (() => void) | undefined) =>
      callback === undefined
        ? undefined
        : () => {
            if (generation === this.generation && !this.disposed) {
              this.chaining = true;
              try {
                callback();
              } finally {
                this.chaining = false;
              }
            }
          };
    // 减少动态效果时播放器停在首帧、从不通知播完；一次性片段由这里计时收尾。
    if (this.options.reducedMotion && request.onEnded !== undefined && request.loop !== true) {
      const onEnded = guard(request.onEnded);
      this.options.clock.setTimeout(() => {
        if (!this.gestures.pressing) {
          onEnded?.();
        }
      }, PET_REDUCED_MOTION_HOLD_MS);
    }
    this.options.player.play({
      clip,
      loop: request.loop ?? false,
      mirror: this.facing === 'right',
      crossfade: request.crossfade ?? this.chaining,
      onEnded: guard(request.onEnded),
      onReady:
        request.onReady === undefined
          ? undefined
          : (video) => {
              if (generation === this.generation && !this.disposed) {
                request.onReady?.(video);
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

  /** 打断：停掉帧循环；若打断的是行走，把走到的位置落定。 */
  private stopLoop(): void {
    this.cancelLoop();
    if (this.walking) {
      this.walking = false;
      this.options.stage.settle();
    }
  }

  private cancelLoop(): void {
    if (this.loop !== null) {
      this.options.clock.cancelFrame(this.loop);
      this.loop = null;
    }
  }
}
