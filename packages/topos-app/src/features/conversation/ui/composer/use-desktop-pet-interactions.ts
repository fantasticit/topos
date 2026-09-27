import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject } from 'react';

import type {
  DesktopPetAction,
  DesktopPetInteractionState,
  DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';
import { isDesktopPetInteractionState } from '@/features/conversation/model/desktop-pet-state.js';
import {
  applyTouchPoint,
  type PetTouchPoint,
} from '@/features/conversation/ui/composer/desktop-pet-interaction.js';

export interface DesktopPetInteractionRequest {
  readonly interaction: DesktopPetInteractionState;
  readonly hovering: boolean;
  readonly touch: PetTouchPoint | null;
}

export function useDesktopPetMotionGeneration() {
  const [sequence, setSequence] = useState(0);
  const currentRef = useRef(0);
  const advance = useCallback(() => {
    currentRef.current += 1;
    setSequence(currentRef.current);
  }, []);
  const complete = useCallback((generation: number, callback: () => void) => {
    if (currentRef.current === generation) {
      callback();
    }
  }, []);
  return { advance, complete, sequence } as const;
}

export function useGuardedMotionCompletion(options: {
  readonly complete: (generation: number, callback: () => void) => void;
  readonly finishInteraction: () => void;
  readonly sequence: number;
  readonly stopStageMotion: () => void;
  readonly visual: DesktopPetVisualState;
}) {
  const { complete, finishInteraction, sequence, stopStageMotion, visual } = options;
  return useCallback(
    () =>
      complete(
        sequence,
        isDesktopPetInteractionState(visual) ? finishInteraction : stopStageMotion,
      ),
    [complete, finishInteraction, sequence, stopStageMotion, visual],
  );
}

export function useSyntheticClickGuard() {
  const suppressedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const suppress = useCallback(() => {
    suppressedRef.current = true;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      suppressedRef.current = false;
      timerRef.current = null;
    }, 0);
  }, []);
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );
  return { suppressedRef, suppress } as const;
}

export function useDesktopPetInteractions(options: {
  readonly advanceSequence: () => void;
  readonly dispatch: Dispatch<DesktopPetAction>;
  readonly petRef: RefObject<HTMLButtonElement | null>;
  readonly stopStageMotion: () => void;
}) {
  const { advanceSequence, dispatch, petRef, stopStageMotion } = options;
  const activeRef = useRef(false);
  const applyRequest = useCallback(
    (request: DesktopPetInteractionRequest) => {
      advanceSequence();
      if (request.touch && petRef.current) {
        applyTouchPoint(petRef.current, request.touch);
      }
      dispatch({
        type: 'interacted',
        interaction: request.interaction,
        hovering: request.hovering,
      });
    },
    [advanceSequence, dispatch, petRef],
  );
  const play = useCallback(
    (request: DesktopPetInteractionRequest) => {
      activeRef.current = true;
      stopStageMotion();
      applyRequest(request);
    },
    [applyRequest, stopStageMotion],
  );
  const finish = useCallback(() => {
    activeRef.current = false;
    stopStageMotion();
    dispatch({ type: 'motion-finished' });
  }, [dispatch, stopStageMotion]);
  const playDirectional = useCallback(
    (request: DesktopPetInteractionRequest) => {
      activeRef.current = true;
      stopStageMotion();
      applyRequest(request);
    },
    [applyRequest, stopStageMotion],
  );
  const finishDirectional = useCallback(() => {
    activeRef.current = false;
    stopStageMotion();
    dispatch({ type: 'motion-finished' });
  }, [dispatch, stopStageMotion]);

  return { finish, finishDirectional, play, playDirectional } as const;
}
