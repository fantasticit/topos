import { useCallback, useEffect, useRef, useState } from 'react';

import { desktopPetStageMotionDelay } from '@/features/conversation/model/desktop-pet-motion.js';
import {
  isDesktopPetInteractionState,
  type DesktopPetStableState,
  type DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';

export function useDesktopPetStageMotion(options: {
  readonly phase: UiSession['phase'] | undefined;
  readonly visual: DesktopPetVisualState;
  readonly stable: DesktopPetStableState;
  readonly preview: boolean;
  readonly reducedMotion: boolean;
  readonly onStart: () => void;
}) {
  const { onStart, phase, preview, reducedMotion, stable, visual } = options;
  const [active, setActive] = useState(
    ['running', 'queued', 'needs-input', 'error'].includes(phase ?? ''),
  );
  const previousVisualRef = useRef(visual);
  const start = useCallback(() => {
    setActive(true);
    onStart();
  }, [onStart]);
  const stop = useCallback(() => setActive(false), []);

  useEffect(() => {
    const previous = previousVisualRef.current;
    previousVisualRef.current = visual;
    if (visual === 'sitting' || visual === 'sleeping') {
      stop();
      return;
    }
    if (previous === visual || isDesktopPetInteractionState(visual)) {
      return;
    }
    if (visual === 'curious' && !isDesktopPetInteractionState(previous)) {
      start();
      return;
    }
    if (visual === stable && previous !== 'curious' && !isDesktopPetInteractionState(previous)) {
      start();
    }
  }, [stable, start, stop, visual]);

  useEffect(() => {
    if (reducedMotion || preview || active || visual !== stable) {
      return undefined;
    }
    const delay = desktopPetStageMotionDelay(stable, Math.random());
    if (delay === null) {
      return undefined;
    }
    const timer = window.setTimeout(start, delay);
    return () => window.clearTimeout(timer);
  }, [active, preview, reducedMotion, stable, start, visual]);

  return { active, stop } as const;
}
