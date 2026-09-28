import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  PET_SQUASH_MS,
  petSquashScale,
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

/** 把编排器、播放器、画面与舞台装配到一只桌宠上，返回编排器引用给指针事件使用。 */
export function usePetDirector(refs: PetDirectorRefs, config: PetDirectorConfig) {
  const directorRef = useRef<PetDirector | null>(null);
  const offsetRef = useRef<PetPoint>({ x: 0, y: 0 });
  const phaseRef = useRef(config.phase);
  phaseRef.current = config.phase;
  const busyRef = useRef(config.onInputBusy);
  busyRef.current = config.onInputBusy;
  const { atlas, motion, petId, reducedMotion, windowPort } = config;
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
    const squash = squashOf(refs.visual);
    const director = new PetDirector({
      motion,
      player: port,
      stage,
      clock: browserPetClock,
      random: Math.random,
      reducedMotion,
      atlas,
      onSquash: squash.run,
      onInputBusy: (busy) => busyRef.current?.(busy),
    });
    directorRef.current = director;
    director.start(phaseRef.current);
    return () => {
      director.dispose();
      squash.stop();
      clipPlayer.dispose();
      directorRef.current = null;
    };
  }, [atlas, motion, petId, reducedMotion, refs, webgl, windowPort]);

  useEffect(() => {
    directorRef.current?.setPhase(config.phase);
  }, [config.phase]);

  return directorRef;
}
