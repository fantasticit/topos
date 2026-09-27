import { Button } from 'antd';
import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';

import {
  DEFAULT_DESKTOP_PET,
  isInstalledDesktopPet,
  type DesktopPetChoice,
} from '@/features/preferences/model/index.js';
import {
  DESKTOP_PET_PLAYBACK_SLOWDOWN,
  desktopPetFrameSequenceActive,
  desktopPetMotionPlan,
} from '@/features/conversation/model/desktop-pet-motion.js';
import {
  initialDesktopPetState,
  isDesktopPetInteractionState,
  nextDesktopPetBodyInteraction,
  reduceDesktopPetState,
  type DesktopPetInteractionState,
} from '@/features/conversation/model/desktop-pet-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { standalonePetContentSize } from '@/shared/lib/desktop-pet-scale.js';
import { InstalledPetVisual } from '@/features/conversation/ui/composer/InstalledPetVisual.js';
import {
  applyTouchPoint,
  directionalInteractionActive,
  interactionAt,
  INTERACTION_LABEL,
  STATE_LABEL,
  touchPointAt,
} from '@/features/conversation/ui/composer/desktop-pet-interaction.js';
import { TASK_PARTICLES } from '@/features/conversation/ui/composer/desktop-pet-particles.js';
import { PetThemeAura, themeAuraOf } from '@/features/conversation/ui/composer/PetThemeAura.js';
import {
  useDesktopPetInteractions,
  useDesktopPetMotionGeneration,
  useGuardedMotionCompletion,
  useSyntheticClickGuard,
} from '@/features/conversation/ui/composer/use-desktop-pet-interactions.js';
import { useDesktopPetStageMotion } from '@/features/conversation/ui/composer/use-desktop-pet-stage-motion.js';
import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

const WORKING_FRAMES = DEFAULT_DESKTOP_PET.assets.working;

const V1_FRAME_DURATION = 380 * DESKTOP_PET_PLAYBACK_SLOWDOWN;

const DRAG_THRESHOLD = 6;
const VIEWPORT_GUTTER = 8;
const SITTING_REST_DELAY = 4_800;

interface PetOffset {
  readonly x: number;
  readonly y: number;
}

interface PetDrag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly startOffset: PetOffset;
  readonly base: Pick<DOMRect, 'left' | 'right' | 'top'>;
  dragging: boolean;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function draggedOffset(drag: PetDrag, clientX: number, clientY: number): PetOffset {
  const desiredX = drag.startOffset.x + clientX - drag.startX;
  const desiredY = drag.startOffset.y + clientY - drag.startY;
  return {
    x: clamp(
      desiredX,
      VIEWPORT_GUTTER - drag.base.left,
      window.innerWidth - VIEWPORT_GUTTER - drag.base.right,
    ),
    /*
     * 向下最多回到缺省锚点。桌宠可以在输入区上方自由移动，但不能重新进入队列、编辑器
     * 与发送控件的命中区——拖拽能力不能把刚修好的遮挡问题重新交还给用户。
     */
    y: clamp(desiredY, VIEWPORT_GUTTER - drag.base.top, 0),
  };
}

export function DesktopPet(props: {
  readonly phase: UiSession['phase'] | undefined;
  readonly preview?: boolean;
  readonly standalone?: boolean;
  readonly onWindowDrag?: (() => Promise<boolean>) | undefined;
  readonly pet?: DesktopPetChoice | undefined;
  readonly scale?: number | undefined;
}) {
  const petScale = props.scale ?? 1;
  const standaloneSize = props.standalone ? standalonePetContentSize(petScale) : undefined;
  const pet = props.pet ?? DEFAULT_DESKTOP_PET;
  const installed = isInstalledDesktopPet(pet);
  const reducedMotion = usePrefersReducedMotion();
  const aura = themeAuraOf(pet, props.preview === true);
  const [state, dispatch] = useReducer(reduceDesktopPetState, props.phase, initialDesktopPetState);
  const [offset, setOffset] = useState<PetOffset>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [workingFramesReady, setWorkingFramesReady] = useState(false);
  const [workingFrameIndex, setWorkingFrameIndex] = useState(0);
  const { advance, complete, sequence } = useDesktopPetMotionGeneration();
  const dragRef = useRef<PetDrag | null>(null);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const { suppressedRef: suppressClickRef, suppress: suppressSyntheticClick } =
    useSyntheticClickGuard();
  const dragDirectionRef = useRef<'run-left' | 'run-right' | null>(null);
  const bodyInteractionRef = useRef<DesktopPetInteractionState | null>(null);
  const hoverExitTimerRef = useRef<number | null>(null);
  const loadedWorkingFramesRef = useRef(new Set<string>());
  const petRef = useRef<HTMLButtonElement | null>(null);
  const { active: stageMotionActive, stop: stopStageMotion } = useDesktopPetStageMotion({
    phase: props.phase,
    visual: state.visual,
    stable: state.stable,
    preview: props.preview === true,
    reducedMotion,
    onStart: advance,
  });
  const {
    finish: finishInteraction,
    finishDirectional: finishQueuedDirections,
    play: playInteraction,
    playDirectional: playDirectionalInteraction,
  } = useDesktopPetInteractions({
    advanceSequence: advance,
    dispatch,
    petRef,
    stopStageMotion,
  });
  const finishDirectionalInteraction = useCallback(() => {
    dragDirectionRef.current = null;
    setDragging(false);
    finishQueuedDirections();
  }, [finishQueuedDirections]);
  const onMotionComplete = useGuardedMotionCompletion({
    complete,
    finishInteraction,
    sequence,
    stopStageMotion,
    visual: state.visual,
  });

  const submitInteraction = useCallback(
    (button: HTMLElement, clientX: number, clientY: number, hovering: boolean) => {
      const hit = interactionAt(button, clientX, clientY);
      const interaction =
        hit.interaction === 'face-poke'
          ? nextDesktopPetBodyInteraction(bodyInteractionRef.current)
          : hit.interaction;
      if (hit.interaction === 'face-poke') {
        bodyInteractionRef.current = interaction;
      }
      playInteraction({ interaction, hovering, touch: hit.touch });
    },
    [playInteraction],
  );

  const cancelHoverExit = () => {
    if (hoverExitTimerRef.current !== null) {
      window.clearTimeout(hoverExitTimerRef.current);
      hoverExitTimerRef.current = null;
    }
  };

  useEffect(() => {
    dispatch({ type: 'phase-changed', phase: props.phase });
  }, [props.phase]);

  useEffect(
    () => () => {
      if (hoverExitTimerRef.current !== null) {
        window.clearTimeout(hoverExitTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (state.stable !== 'sitting' || state.visual !== 'sitting' || state.hovering) {
      return undefined;
    }
    const timer = window.setTimeout(() => dispatch({ type: 'settled' }), SITTING_REST_DELAY);
    return () => window.clearTimeout(timer);
  }, [state.hovering, state.stable, state.visual]);

  const label = STATE_LABEL[state.stable];
  const feedback =
    state.visual === 'curious' || isDesktopPetInteractionState(state.visual)
      ? INTERACTION_LABEL[state.visual]
      : label;
  const image =
    state.stable === 'sitting' || state.stable === 'sleeping'
      ? DEFAULT_DESKTOP_PET.assets.sitting
      : DEFAULT_DESKTOP_PET.assets.idle;
  const showV1Sequence =
    state.visual === 'working' ||
    state.visual === 'belly-bounce' ||
    state.visual === 'dash' ||
    state.visual === 'run-left' ||
    state.visual === 'run-right';
  const motionPlan = installed
    ? desktopPetMotionPlan(
        state.visual,
        pet.columns,
        props.preview ? undefined : pet.motion,
        stageMotionActive,
        directionalInteractionActive(dragging, state.visual),
        props.phase,
      )
    : null;
  const spriteRow = motionPlan?.spriteRow ?? 0;
  const spriteFrameCount = motionPlan?.frameCount ?? WORKING_FRAMES.length;
  const frameDuration = motionPlan?.frameDuration ?? (showV1Sequence ? V1_FRAME_DURATION : 0);
  const frameSequenceActive = desktopPetFrameSequenceActive(
    installed,
    showV1Sequence,
    stageMotionActive,
    state.visual,
  );
  const interactionDuration = isDesktopPetInteractionState(state.visual)
    ? (motionPlan?.duration ?? WORKING_FRAMES.length * V1_FRAME_DURATION)
    : null;

  useEffect(() => {
    setWorkingFrameIndex(0);
  }, [installed, pet.id, sequence, spriteRow, state.visual]);

  useEffect(() => {
    if (
      reducedMotion ||
      (installed && !props.preview) ||
      !frameSequenceActive ||
      (!installed && !workingFramesReady) ||
      frameDuration <= 0
    ) {
      return undefined;
    }
    let currentFrame = 0;
    const timer = window.setInterval(() => {
      if (currentFrame >= spriteFrameCount - 1) {
        window.clearInterval(timer);
        finishInteraction();
        return;
      }
      currentFrame = Math.min(currentFrame + 1, spriteFrameCount - 1);
      setWorkingFrameIndex(currentFrame);
    }, frameDuration);
    return () => window.clearInterval(timer);
  }, [
    finishInteraction,
    frameDuration,
    frameSequenceActive,
    installed,
    sequence,
    pet.id,
    props.preview,
    reducedMotion,
    spriteFrameCount,
    workingFramesReady,
  ]);

  useEffect(() => {
    if (interactionDuration === null || (frameSequenceActive && !reducedMotion)) {
      return undefined;
    }
    const timer = window.setTimeout(finishInteraction, interactionDuration);
    return () => window.clearTimeout(timer);
  }, [finishInteraction, frameSequenceActive, interactionDuration, sequence, reducedMotion]);

  return (
    <Button
      ref={petRef}
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-desktop-pet={state.visual}
      data-pet-id={pet.id}
      data-pet-version={installed ? pet.spriteVersionNumber : pet.version}
      data-pet-task-state={state.stable}
      data-pet-themed={aura === undefined ? undefined : 'true'}
      data-pet-placement="right"
      data-pet-preview-mode={props.preview ? 'true' : undefined}
      data-pet-standalone={props.standalone ? 'true' : undefined}
      data-pet-dragging={dragging ? 'true' : undefined}
      style={
        {
          '--pet-drag-x': `${offset.x}px`,
          '--pet-drag-y': `${offset.y}px`,
          '--pet-scale': petScale,
          '--pet-fx-counter-scale': props.standalone ? 1 / Math.max(petScale, 1) : 1,
          ...(standaloneSize === undefined ? {} : { width: `${standaloneSize}px`, scale: '1' }),
        } as CSSProperties
      }
      aria-label={`${pet.name}：${feedback}。拖动可移动，移动鼠标抚摸，点击互动`}
      title={`${pet.name} · ${feedback}`}
      onPointerDown={(event) => {
        if (event.button !== 0 || props.preview) {
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startOffset: offsetRef.current,
          base: {
            left: rect.left - offsetRef.current.x,
            right: rect.right - offsetRef.current.x,
            top: rect.top - offsetRef.current.y,
          },
          dragging: false,
        };
        dragDirectionRef.current = null;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerEnter={(event) => {
        cancelHoverExit();
        applyTouchPoint(
          event.currentTarget,
          touchPointAt(event.currentTarget, event.clientX, event.clientY),
        );
        dispatch({ type: 'hover-started' });
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) {
          return;
        }
        const deltaX = event.clientX - drag.startX;
        const deltaY = event.clientY - drag.startY;
        if (!drag.dragging && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) {
          return;
        }
        drag.dragging = true;
        setDragging(true);
        const direction = deltaX < 0 ? 'run-left' : 'run-right';
        if (dragDirectionRef.current !== direction) {
          dragDirectionRef.current = direction;
          playDirectionalInteraction({
            interaction: direction,
            hovering: true,
            touch: touchPointAt(event.currentTarget, event.clientX, event.clientY),
          });
        }
        if (props.onWindowDrag !== undefined) {
          suppressSyntheticClick();
          dragRef.current = null;
          void props.onWindowDrag().finally(finishDirectionalInteraction);
          event.preventDefault();
          return;
        }
        const nextOffset = draggedOffset(drag, event.clientX, event.clientY);
        offsetRef.current = nextOffset;
        event.currentTarget.style.setProperty('--pet-drag-x', `${nextOffset.x}px`);
        event.currentTarget.style.setProperty('--pet-drag-y', `${nextOffset.y}px`);
        event.preventDefault();
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) {
          return;
        }
        suppressSyntheticClick();
        dragDirectionRef.current = null;
        dragRef.current = null;
        if (drag.dragging) {
          setOffset(offsetRef.current);
          finishDirectionalInteraction();
        } else {
          setDragging(false);
          submitInteraction(event.currentTarget, event.clientX, event.clientY, true);
        }
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }}
      onPointerCancel={() => {
        const wasDragging = dragRef.current?.dragging === true;
        dragRef.current = null;
        dragDirectionRef.current = null;
        if (wasDragging) {
          finishDirectionalInteraction();
        } else {
          setDragging(false);
        }
      }}
      onPointerLeave={() => {
        if (dragRef.current === null) {
          cancelHoverExit();
          hoverExitTimerRef.current = window.setTimeout(() => {
            hoverExitTimerRef.current = null;
            dispatch({ type: 'hover-ended' });
          }, 600);
        }
      }}
      onClick={(event) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          event.preventDefault();
          return;
        }
        if (event.detail === 0) {
          const interaction = nextDesktopPetBodyInteraction(bodyInteractionRef.current);
          bodyInteractionRef.current = interaction;
          playInteraction({ interaction, hovering: false, touch: null });
          return;
        }
        submitInteraction(event.currentTarget, event.clientX, event.clientY, true);
      }}
      onDoubleClick={(event) => {
        playInteraction({
          interaction: 'dash',
          hovering: true,
          touch: touchPointAt(event.currentTarget, event.clientX, event.clientY),
        });
      }}
    >
      <span className={styles.taskFx} aria-hidden="true">
        <span className={styles.energyRing} />
        {TASK_PARTICLES.map((particle) => (
          <span
            className={styles.particle}
            key={`${particle.x}-${particle.delay}`}
            style={
              {
                '--particle-x': `${particle.x}%`,
                '--particle-delay': `${particle.delay}s`,
                '--particle-duration': `${particle.duration}s`,
                '--particle-size': `${particle.size}px`,
                '--particle-drift': `${particle.drift}px`,
              } as CSSProperties
            }
          />
        ))}
      </span>
      <PetThemeAura
        aura={aura}
        lit={stageMotionActive || isDesktopPetInteractionState(state.visual)}
      />
      <span className={styles.touchFx} aria-hidden="true" />
      <span className={styles.reactionFx} aria-hidden="true" />
      {(() => {
        if (installed && motionPlan !== null) {
          return (
            <InstalledPetVisual
              pet={pet}
              preview={props.preview === true}
              reducedMotion={reducedMotion}
              visual={state.visual}
              sequence={sequence}
              frameIndex={workingFrameIndex}
              plan={motionPlan}
              onComplete={onMotionComplete}
            />
          );
        }
        if (showV1Sequence) {
          return (
            <span
              key={`${state.visual}-${sequence}`}
              className={styles.workingSequence}
              aria-hidden="true"
              data-pet-motion={state.visual}
              data-pet-frames-ready={workingFramesReady ? 'true' : 'false'}
              data-pet-frame-duration={frameDuration}
            >
              {workingFramesReady ? (
                <img
                  className={styles.workingFrame}
                  src={WORKING_FRAMES[workingFrameIndex]}
                  alt=""
                  draggable={false}
                  data-pet-active-frame={workingFrameIndex}
                />
              ) : (
                <img
                  className={styles.workingPoster}
                  src={WORKING_FRAMES[0]}
                  alt=""
                  draggable={false}
                  data-pet-poster="true"
                />
              )}
              {WORKING_FRAMES.map((frame) => (
                <img
                  className={styles.workingPreload}
                  src={frame}
                  alt=""
                  draggable={false}
                  data-pet-frame="true"
                  key={frame}
                  onLoad={() => {
                    loadedWorkingFramesRef.current.add(frame);
                    if (loadedWorkingFramesRef.current.size === WORKING_FRAMES.length) {
                      setWorkingFramesReady(true);
                    }
                  }}
                />
              ))}
            </span>
          );
        }
        return (
          <img
            key={`${state.visual}-${sequence}`}
            className={styles.image}
            src={image}
            alt=""
            draggable={false}
            data-pet-motion={state.visual}
          />
        );
      })()}
      <span className={styles.status} aria-live="polite">
        {feedback}
      </span>
    </Button>
  );
}
