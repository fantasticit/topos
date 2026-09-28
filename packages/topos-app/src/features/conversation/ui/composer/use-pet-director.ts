import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  PET_SQUASH_MS,
  petSquashScale,
  type PetKeyframeFixes,
  type DesktopPetMotionProfile,
  type PetPhase,
} from '@topos/plugin-desktop-pet/browser';

import {
  browserPetClock,
  PetClipPlayer,
  type PetClipRequest,
  type PetSurface,
} from '@/features/conversation/ui/composer/pet-clip-player.js';
import {
  PET_HOP_MS,
  PetDirector,
  type PetAtlas,
  type PetPoint,
} from '@/features/conversation/ui/composer/pet-director.js';
import { PetDomSurface } from '@/features/conversation/ui/composer/pet-dom-surface.js';
import {
  InlinePetStage,
  WindowPetStage,
  type PetWindowPort,
} from '@/features/conversation/ui/composer/pet-stage.js';
import { PetWebglSurface } from '@/features/conversation/ui/composer/pet-webgl-surface.js';

export interface PetDirectorRefs {
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly visual: RefObject<HTMLSpanElement | null>;
  readonly canvas: RefObject<HTMLCanvasElement | null>;
  readonly back: RefObject<HTMLSpanElement | null>;
  readonly front: RefObject<HTMLSpanElement | null>;
}

export interface PetDirectorConfig {
  readonly petId: string;
  readonly motion: DesktopPetMotionProfile;
  /** 8×11 图集（有高清版用高清版）：跑步取其中的真实关键帧。 */
  readonly atlas?: PetAtlas | undefined;
  readonly fixes?: PetKeyframeFixes | undefined;
  readonly phase: PetPhase | undefined;
  readonly reducedMotion: boolean;
  readonly windowPort?: PetWindowPort | undefined;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
}

function createSurface(refs: PetDirectorRefs, webgl: boolean, onLost: () => void): PetSurface {
  const canvas = refs.canvas.current;
  const back = refs.back.current;
  const front = refs.front.current;
  if (canvas !== null && !webgl) {
    canvas.dataset.petReady = 'false';
  }
  if (canvas !== null && webgl) {
    try {
      return new PetWebglSurface(canvas, onLost);
    } catch {
      canvas.dataset.petReady = 'false';
    }
  }
  if (back === null || front === null) {
    throw new Error('桌宠画面节点尚未挂载');
  }
  return new PetDomSurface([back, front]);
}

/** Q 弹挤压：贴地锚定的纵向压扁再回弹（参考 `startSquash`）。 */
function squashOf(visual: RefObject<HTMLSpanElement | null>) {
  let frame: number | null = null;
  const run = (depth: number) => {
    const element = visual.current;
    if (element === null) {
      return;
    }
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / PET_SQUASH_MS);
      element.style.scale = progress >= 1 ? '' : `1 ${petSquashScale(progress, depth).toFixed(4)}`;
      frame = progress >= 1 ? null : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
  };
  return { run, stop };
}

/** 起跳前与落地后各压一下的时长占比，中间是腾空抛物线。 */
const HOP_CROUCH = 0.16;
/** 腾空高度：盒高的比例。 */
const HOP_HEIGHT = 0.2;

/**
 * 程序化跳跃：起跳前压一下 → 抛物线腾空（略微拉长）→ 落地压一下再回弹。
 * 只动整体的位移与纵向缩放，画面仍是当前片段的真实关键帧。
 */
function hopOf(visual: RefObject<HTMLSpanElement | null>) {
  let frame: number | null = null;
  const run = () => {
    const element = visual.current;
    if (element === null) {
      return;
    }
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
    const height = element.getBoundingClientRect().height * HOP_HEIGHT;
    const startedAt = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / PET_HOP_MS);
      let lift = 0;
      let scale = 1;
      if (t < HOP_CROUCH) {
        scale = 1 - 0.12 * Math.sin((t / HOP_CROUCH) * Math.PI);
      } else if (t < 1 - HOP_CROUCH) {
        const air = (t - HOP_CROUCH) / (1 - HOP_CROUCH * 2);
        lift = 4 * air * (1 - air) * height;
        scale = 1 + 0.04 * Math.sin(air * Math.PI);
      } else {
        scale = 1 - 0.1 * Math.sin(((t - (1 - HOP_CROUCH)) / HOP_CROUCH) * Math.PI);
      }
      element.style.translate = t >= 1 ? '' : `0 ${(-lift).toFixed(2)}px`;
      element.style.scale = t >= 1 ? '' : `1 ${scale.toFixed(4)}`;
      frame = t >= 1 ? null : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const stop = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
    }
  };
  return { run, stop };
}

/** 把编排器、播放器、画面与舞台装配到一只桌宠上，返回编排器引用给指针事件使用。 */
export function usePetDirector(refs: PetDirectorRefs, config: PetDirectorConfig) {
  const directorRef = useRef<PetDirector | null>(null);
  const offsetRef = useRef<PetPoint>({ x: 0, y: 0 });
  const phaseRef = useRef(config.phase);
  phaseRef.current = config.phase;
  const busyRef = useRef(config.onInputBusy);
  busyRef.current = config.onInputBusy;
  const { atlas, fixes, motion, petId, reducedMotion, windowPort } = config;
  // WebGL 上下文丢失后改用 DOM 画面接着播，编排状态从头开始但动作不中断。
  const [webgl, setWebgl] = useState(true);

  useEffect(() => {
    const button = refs.button.current;
    if (button === null) {
      return undefined;
    }
    const surface = createSurface(refs, webgl, () => setWebgl(false));
    const clipPlayer = new PetClipPlayer(surface, browserPetClock, reducedMotion);
    const port = {
      get clip() {
        return clipPlayer.clip;
      },
      get held() {
        return clipPlayer.held;
      },
      play: (request: PetClipRequest) => {
        button.dataset.petClip = request.clip;
        clipPlayer.play(request);
      },
      preload: clipPlayer.preload.bind(clipPlayer),
      release: clipPlayer.release.bind(clipPlayer),
    };
    const stage =
      windowPort === undefined
        ? new InlinePetStage(button, offsetRef.current, (offset) => {
            offsetRef.current = offset;
          })
        : new WindowPetStage(windowPort, () => button.getBoundingClientRect());
    if (stage instanceof InlinePetStage) {
      stage.moveTo(offsetRef.current.x, offsetRef.current.y);
    } else {
      void stage.refresh();
    }
    const squashEffect = squashOf(refs.visual);
    const hopEffect = hopOf(refs.visual);
    // 挤压与程序化跳跃写的是同一个元素的缩放，同一时刻只留一个。
    const stopEffects = () => {
      squashEffect.stop();
      hopEffect.stop();
      const element = refs.visual.current;
      if (element !== null) {
        element.style.scale = '';
        element.style.translate = '';
      }
    };
    const squash = {
      run: (depth: number) => {
        hopEffect.stop();
        squashEffect.run(depth);
      },
    };
    const hop = {
      run: () => {
        squashEffect.stop();
        hopEffect.run();
      },
    };
    const director = new PetDirector({
      motion,
      player: port,
      stage,
      clock: browserPetClock,
      random: Math.random,
      reducedMotion,
      atlas,
      fixes,
      onSquash: squash.run,
      onHop: hop.run,
      onInterrupt: stopEffects,
      onInputBusy: (busy) => busyRef.current?.(busy),
    });
    directorRef.current = director;
    director.start(phaseRef.current);
    return () => {
      director.dispose();
      stopEffects();
      clipPlayer.dispose();
      directorRef.current = null;
    };
  }, [atlas, fixes, motion, petId, reducedMotion, refs, webgl, windowPort]);

  useEffect(() => {
    directorRef.current?.setPhase(config.phase);
  }, [config.phase]);

  return directorRef;
}
