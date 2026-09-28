import { useEffect, useRef, type RefObject } from 'react';
import type { DesktopPetVideoProfile, PetPhase } from '@topos/plugin-desktop-pet/browser';

import { browserPetClock } from '@/features/conversation/ui/composer/pet-clip-player.js';
import type { PetPoint } from '@/features/conversation/ui/composer/pet-director-ports.js';
import { petEffectsOf } from '@/features/conversation/ui/composer/pet-effects.js';
import {
  createPetStage,
  type PetWindowPort,
} from '@/features/conversation/ui/composer/pet-stage.js';
import { PetVideoDirector } from '@/features/conversation/ui/composer/pet-video-director.js';
import {
  canPlayHevcAlpha,
  PetVideoPlayer,
  type PetVideoRequest,
} from '@/features/conversation/ui/composer/pet-video-player.js';

export interface PetVideoRefs {
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly visual: RefObject<HTMLSpanElement | null>;
  readonly first: RefObject<HTMLVideoElement | null>;
  readonly second: RefObject<HTMLVideoElement | null>;
}

export interface PetVideoConfig {
  readonly petId: string;
  readonly profile: DesktopPetVideoProfile;
  readonly phase: PetPhase | undefined;
  readonly reducedMotion: boolean;
  readonly windowPort?: PetWindowPort | undefined;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
  readonly onDoubleTap?: (() => void) | undefined;
}

/** 把视频编排器、视频播放器、舞台与特效装配到一只桌宠上。 */
export function usePetVideoDirector(refs: PetVideoRefs, config: PetVideoConfig) {
  const directorRef = useRef<PetVideoDirector | null>(null);
  const offsetRef = useRef<PetPoint>({ x: 0, y: 0 });
  const phaseRef = useRef(config.phase);
  phaseRef.current = config.phase;
  const busyRef = useRef(config.onInputBusy);
  busyRef.current = config.onInputBusy;
  const doubleTapRef = useRef(config.onDoubleTap);
  doubleTapRef.current = config.onDoubleTap;
  const doubleTap = config.onDoubleTap !== undefined;
  const { petId, profile, reducedMotion, windowPort } = config;

  useEffect(() => {
    const button = refs.button.current;
    const first = refs.first.current;
    const second = refs.second.current;
    if (button === null || first === null || second === null) {
      return undefined;
    }
    const player = new PetVideoPlayer([first, second], profile, {
      reducedMotion,
      canPlayHevc: canPlayHevcAlpha(first, navigator.userAgent),
    });
    const port = {
      get clip() {
        return player.clip;
      },
      play: (request: PetVideoRequest) => {
        button.dataset.petClip = request.clip;
        player.play(request);
      },
    };
    const stage = createPetStage(button, windowPort, offsetRef);
    const effects = petEffectsOf(refs.visual);
    const visual = refs.visual.current;
    const director = new PetVideoDirector({
      profile,
      player: port,
      stage,
      clock: browserPetClock,
      random: Math.random,
      reducedMotion,
      // 行走距离按视频舞台（整张画布）宽缩放，不是按钮宽：参考的基准 462px 就是舞台宽。
      width: () => (visual ?? button).getBoundingClientRect().width,
      onSquash: effects.squash,
      onInterrupt: effects.stop,
      onInputBusy: (busy) => busyRef.current?.(busy),
      // 只有配了双击才识别：输入框旁的桌宠连点两下仍是两次点击。
      ...(doubleTap ? { onDoubleTap: () => doubleTapRef.current?.() } : {}),
    });
    directorRef.current = director;
    director.start(phaseRef.current);
    return () => {
      director.dispose();
      effects.stop();
      player.dispose();
      directorRef.current = null;
    };
  }, [doubleTap, petId, profile, reducedMotion, refs, windowPort]);

  useEffect(() => {
    directorRef.current?.setPhase(config.phase);
  }, [config.phase]);

  return directorRef;
}
