import { useEffect, useRef } from 'react';

import { DESKTOP_PET_PLAYBACK_SLOWDOWN } from '@/features/conversation/model/desktop-pet-motion.js';
import { PetVideoDeck } from '@/features/conversation/ui/composer/pet-video-deck.js';
import type { DesktopPetVideoAction } from '@/shared/lib/desktop-pet-motion.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

export function PetVideoSprite(props: {
  readonly action: DesktopPetVideoAction;
  readonly generation: number;
  readonly loop: boolean;
  readonly reducedMotion: boolean;
  readonly motion: string;
  readonly onComplete: () => void;
}) {
  const firstRef = useRef<HTMLVideoElement | null>(null);
  const secondRef = useRef<HTMLVideoElement | null>(null);
  const deckRef = useRef<PetVideoDeck | null>(null);
  const completionRef = useRef(props.onComplete);
  completionRef.current = props.onComplete;

  useEffect(() => {
    const first = firstRef.current;
    const second = secondRef.current;
    if (first === null || second === null) {
      return undefined;
    }
    const deck = new PetVideoDeck(first, second);
    deckRef.current = deck;
    return () => {
      deck.dispose();
      deckRef.current = null;
    };
  }, []);

  useEffect(() => {
    deckRef.current?.play({
      generation: props.generation,
      src: props.action.src,
      loop: props.loop,
      playbackRate: 1 / DESKTOP_PET_PLAYBACK_SLOWDOWN,
      reducedMotion: props.reducedMotion,
      onComplete: () => completionRef.current(),
    });
  }, [props.action.src, props.generation, props.loop, props.reducedMotion]);

  useEffect(() => {
    const onVisibility = () => deckRef.current?.setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return (
    <span
      className={styles.videoStack}
      aria-hidden="true"
      data-pet-renderer="video-deck"
      data-pet-motion={props.motion}
      data-pet-video-action={props.action.id}
      data-pet-video-generation={props.generation}
    >
      <img className={styles.videoPoster} src={props.action.poster} alt="" />
      <video ref={firstRef} className={styles.videoSlot} />
      <video ref={secondRef} className={styles.videoSlot} />
    </span>
  );
}
