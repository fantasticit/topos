import { useCallback, useEffect, useRef, useState } from 'react';

import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import {
  petAnimationSample,
  petTimelineFrame,
  PetWebglRenderer,
  type PetWebglSources,
} from '@/features/conversation/ui/composer/pet-webgl-renderer.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

export function PetWebglSprite(props: {
  readonly sources: PetWebglSources;
  readonly loop: boolean;
  readonly reducedMotion: boolean;
  readonly motion: string;
  readonly sequence: number;
  readonly onComplete: () => void;
}) {
  const { sources, loop, reducedMotion, motion, sequence, onComplete } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<PetWebglRenderer | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackFrame, setFallbackFrame] = useState(0);
  const sourceKey = [
    sources.primary.url,
    motion,
    sequence,
    sources.primary.row,
    sources.primary.frameCount,
    sources.primary.frameDuration,
    loop,
  ].join(':');
  const timelineRef = useRef({ key: sourceKey, startedAt: performance.now() });
  if (timelineRef.current.key !== sourceKey) {
    timelineRef.current = { key: sourceKey, startedAt: performance.now() };
  }
  const startedAt = timelineRef.current.startedAt;
  const completionRef = useRef({ key: sourceKey, complete: false });
  if (completionRef.current.key !== sourceKey) {
    completionRef.current = { key: sourceKey, complete: false };
  }
  const completeOnce = useCallback(() => {
    if (completionRef.current.complete) {
      return;
    }
    completionRef.current.complete = true;
    onComplete();
  }, [onComplete]);
  const sourceCache = useRef({ key: sourceKey, sources });
  if (sourceCache.current.key !== sourceKey) {
    sourceCache.current = { key: sourceKey, sources };
  }
  const stableSources = sourceCache.current.sources;
  const fallback = stableSources.fallback ?? stableSources.primary;
  const fallbackPose = petTimelineFrame(fallbackFrame, fallback.frameSequence);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return undefined;
    }
    const renderer = rendererRef.current ?? new PetWebglRenderer(canvas);
    rendererRef.current = renderer;
    renderer.start(stableSources, {
      loop,
      reducedMotion,
      startedAt,
      onReady: () => {
        setError(null);
        setReady(true);
      },
      onUnavailable: (reason) => {
        setError(reason instanceof Error ? reason.message : 'WebGL renderer unavailable');
        setReady(false);
      },
      onComplete: completeOnce,
    });
    return undefined;
  }, [completeOnce, loop, reducedMotion, sourceKey, stableSources, startedAt]);

  useEffect(
    () => () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    },
    [],
  );

  useEffect(() => {
    let elapsed = reducedMotion ? 0 : Math.max(0, performance.now() - startedAt);
    const sample = () =>
      petAnimationSample(elapsed, fallback.frameDuration, fallback.frameCount, loop);
    const initial = sample();
    setFallbackFrame(initial.frame);
    if (ready || reducedMotion || fallback.frameDuration <= 0) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      elapsed += fallback.frameDuration;
      const current = sample();
      setFallbackFrame(current.frame);
      if (current.complete) {
        window.clearInterval(timer);
        completeOnce();
      }
    }, fallback.frameDuration);
    return () => window.clearInterval(timer);
  }, [completeOnce, fallback, loop, ready, reducedMotion, sourceKey, startedAt]);

  return (
    <span className={styles.spriteStack} aria-hidden="true">
      <span
        className={`${styles.image ?? ''} ${styles.sprite ?? ''} ${styles.spriteFallback ?? ''}`}
        data-pet-renderer="dom-fallback"
        data-pet-motion={motion}
        data-pet-sprite-row={fallback.row}
        data-pet-frame-index={fallbackPose}
        data-pet-frame-count={fallback.frameCount}
        data-pet-frame-duration={fallback.frameDuration}
        data-pet-hidden={ready ? 'true' : undefined}
        style={petSpriteStyle({
          sheet: fallback.url,
          columns: fallback.columns,
          rows: fallback.rows,
          row: fallback.row,
          frameIndex: fallbackPose,
        })}
      />
      <canvas
        ref={canvasRef}
        className={styles.webglSprite}
        data-pet-renderer="webgl"
        data-pet-ready={ready ? 'true' : 'false'}
        data-pet-source={stableSources.primary.url}
        data-pet-frame-count={stableSources.primary.frameCount}
        data-pet-frame-duration={stableSources.primary.frameDuration}
        data-pet-loop={loop ? 'true' : 'false'}
        data-pet-frame-interpolation="false"
        data-pet-error={error ?? undefined}
      />
    </span>
  );
}
