import { Button } from 'antd';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

import {
  DEFAULT_DESKTOP_PET,
  isInstalledDesktopPet,
  type DesktopPetChoice,
} from '@/features/preferences/model/index.js';
import { desktopPetMotionPlan } from '@/features/conversation/model/desktop-pet-motion.js';
import {
  desktopPetInteractionAt,
  initialDesktopPetState,
  isDesktopPetInteractionState,
  reduceDesktopPetState,
  type DesktopPetInteractionState,
  type DesktopPetStableState,
} from '@/features/conversation/model/desktop-pet-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { standalonePetContentSize } from '@/shared/lib/desktop-pet-scale.js';
import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import { useSmoothSprite } from '@/features/conversation/ui/composer/use-smooth-strip.js';
import { PetThemeAura, themeAuraOf } from '@/features/conversation/ui/composer/PetThemeAura.js';
import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

const STATE_LABEL: Readonly<Record<DesktopPetStableState, string>> = {
  idle: '随时待命',
  working: '正在处理任务',
  attention: '正在等您确认',
  error: '任务遇到问题',
  sitting: '任务完成，坐下来休息',
  sleeping: '任务完成，安心睡着了',
};

const INTERACTION_LABEL = {
  curious: '正在看着您',
  'ear-rub': '耳朵被轻轻揉了一下',
  'head-pat': '舒服地低下了头',
  'face-poke': '脸颊被轻轻戳了一下',
  'hand-five': '和您击了个掌',
  'tail-chase': '追着尾巴转过身',
  'belly-bounce': '开心地跳了起来',
  dash: '嗖地飞扑过去',
  'foot-tickle': '脚底有点怕痒',
} as const satisfies Readonly<Record<'curious' | DesktopPetInteractionState, string>>;

const WORKING_FRAMES = DEFAULT_DESKTOP_PET.assets.working;

const V1_FRAME_DURATION = 380;
const V1_STATIC_INTERACTION_DURATION = 2_280;

const TASK_PARTICLES = [
  { x: 9, delay: -0.18, duration: 1.45, size: 4, drift: -8 },
  { x: 18, delay: -1.08, duration: 1.72, size: 3, drift: 6 },
  { x: 28, delay: -0.62, duration: 1.34, size: 6, drift: -4 },
  { x: 39, delay: -1.46, duration: 1.9, size: 3, drift: 9 },
  { x: 51, delay: -0.94, duration: 1.58, size: 5, drift: -7 },
  { x: 61, delay: -0.34, duration: 1.42, size: 3, drift: 5 },
  { x: 72, delay: -1.25, duration: 1.82, size: 6, drift: 8 },
  { x: 82, delay: -0.76, duration: 1.52, size: 4, drift: -6 },
  { x: 91, delay: -1.62, duration: 2.04, size: 3, drift: 4 },
] as const;

const DRAG_THRESHOLD = 6;
const VIEWPORT_GUTTER = 8;
const HOVER_EXIT_DELAY = 600;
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

interface QueuedPetInteraction {
  readonly interaction: DesktopPetInteractionState;
  readonly hovering: boolean;
  readonly touch: { readonly x: number; readonly y: number } | null;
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

function touchPointAt(button: HTMLElement, clientX: number, clientY: number) {
  const rect = button.getBoundingClientRect();
  const x = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0.5;
  const y = rect.height > 0 ? Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) : 0.55;
  return { x, y };
}

function applyTouchPoint(button: HTMLElement, touch: { readonly x: number; readonly y: number }) {
  const { x, y } = touch;
  button.style.setProperty('--pet-touch-x', `${Math.round(x * 100)}%`);
  button.style.setProperty('--pet-touch-y', `${Math.round(y * 100)}%`);
}

function interactionAt(button: HTMLElement, clientX: number, clientY: number) {
  const { x, y } = touchPointAt(button, clientX, clientY);
  return { interaction: desktopPetInteractionAt(x, y), touch: { x, y } };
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
  const [interactionSequence, setInteractionSequence] = useState(0);
  const dragRef = useRef<PetDrag | null>(null);
  const suppressClickRef = useRef(false);
  const hoverExitTimerRef = useRef<number | null>(null);
  const loadedWorkingFramesRef = useRef(new Set<string>());
  const petRef = useRef<HTMLButtonElement | null>(null);
  const interactionActiveRef = useRef(false);
  const interactionQueueRef = useRef<QueuedPetInteraction[]>([]);

  const playInteraction = useCallback((request: QueuedPetInteraction) => {
    if (interactionActiveRef.current) {
      interactionQueueRef.current.push(request);
      return;
    }
    interactionActiveRef.current = true;
    setInteractionSequence((value) => value + 1);
    if (request.touch && petRef.current) {
      applyTouchPoint(petRef.current, request.touch);
    }
    dispatch({ type: 'interacted', interaction: request.interaction, hovering: request.hovering });
  }, []);

  const finishInteraction = useCallback(() => {
    const next = interactionQueueRef.current.shift();
    if (next) {
      setInteractionSequence((value) => value + 1);
      if (next.touch && petRef.current) {
        applyTouchPoint(petRef.current, next.touch);
      }
      dispatch({ type: 'interacted', interaction: next.interaction, hovering: next.hovering });
      return;
    }
    interactionActiveRef.current = false;
    dispatch({ type: 'motion-finished' });
  }, []);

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
    if (state.stable !== 'sitting' || state.hovering) {
      return undefined;
    }
    const timer = window.setTimeout(() => dispatch({ type: 'settled' }), SITTING_REST_DELAY);
    return () => window.clearTimeout(timer);
  }, [state.hovering, state.stable]);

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
    state.visual === 'working' || state.visual === 'belly-bounce' || state.visual === 'dash';
  const smooth = useSmoothSprite(pet, state.visual, {
    preview: props.preview === true,
    reducedMotion,
  });
  const motionPlan = installed
    ? desktopPetMotionPlan(state.visual, pet.columns, smooth.factor)
    : null;
  const spriteRow = motionPlan?.spriteRow ?? 0;
  const spriteFrameCount = motionPlan?.frameCount ?? WORKING_FRAMES.length;
  const frameDuration = motionPlan?.frameDuration ?? (showV1Sequence ? V1_FRAME_DURATION : 0);
  const frameSequenceActive = installed || showV1Sequence;
  const frameLoop = motionPlan?.loop ?? state.visual === 'working';
  const interactionDuration = isDesktopPetInteractionState(state.visual)
    ? (motionPlan?.duration ??
      (showV1Sequence ? WORKING_FRAMES.length * V1_FRAME_DURATION : V1_STATIC_INTERACTION_DURATION))
    : null;

  useEffect(() => {
    setWorkingFrameIndex(0);
  }, [installed, interactionSequence, pet.id, smooth.strip?.url, spriteRow, state.visual]);

  useEffect(() => {
    if (
      reducedMotion ||
      !frameSequenceActive ||
      (!installed && !workingFramesReady) ||
      frameDuration <= 0
    ) {
      return undefined;
    }
    let currentFrame = 0;
    const timer = window.setInterval(() => {
      if (!frameLoop && currentFrame >= spriteFrameCount - 1) {
        window.clearInterval(timer);
        finishInteraction();
        return;
      }
      currentFrame = frameLoop
        ? (currentFrame + 1) % spriteFrameCount
        : Math.min(currentFrame + 1, spriteFrameCount - 1);
      setWorkingFrameIndex(currentFrame);
    }, frameDuration);
    return () => window.clearInterval(timer);
  }, [
    finishInteraction,
    frameDuration,
    frameLoop,
    frameSequenceActive,
    installed,
    interactionSequence,
    pet.id,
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
  }, [
    finishInteraction,
    frameSequenceActive,
    interactionDuration,
    interactionSequence,
    reducedMotion,
  ]);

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
          startOffset: offset,
          base: {
            left: rect.left - offset.x,
            right: rect.right - offset.x,
            top: rect.top - offset.y,
          },
          dragging: false,
        };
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
        if (props.onWindowDrag !== undefined) {
          suppressClickRef.current = true;
          dragRef.current = null;
          void props.onWindowDrag().finally(() => setDragging(false));
          event.preventDefault();
          return;
        }
        setOffset(draggedOffset(drag, event.clientX, event.clientY));
        event.preventDefault();
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) {
          return;
        }
        suppressClickRef.current = drag.dragging;
        dragRef.current = null;
        setDragging(false);
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragging(false);
      }}
      onPointerLeave={() => {
        if (dragRef.current === null) {
          cancelHoverExit();
          hoverExitTimerRef.current = window.setTimeout(() => {
            hoverExitTimerRef.current = null;
            dispatch({ type: 'hover-ended' });
          }, HOVER_EXIT_DELAY);
        }
      }}
      onClick={(event) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          event.preventDefault();
          return;
        }
        const request =
          event.detail === 0
            ? { interaction: 'face-poke' as const, touch: null }
            : interactionAt(event.currentTarget, event.clientX, event.clientY);
        playInteraction({ ...request, hovering: event.detail !== 0 });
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
        lit={state.stable === 'working' || isDesktopPetInteractionState(state.visual)}
      />
      <span className={styles.touchFx} aria-hidden="true" />
      <span className={styles.reactionFx} aria-hidden="true" />
      {(() => {
        if (installed) {
          /* 预览可能同屏多只，只解码常规图集；启用的桌宠才加载高清图集。 */
          const sheet = (props.preview ? undefined : pet.hdSpritesheet) ?? pet.spritesheet;
          return (
            <span
              key={`${pet.id}-${state.visual}-${interactionSequence}`}
              className={`${styles.image ?? ''} ${styles.sprite ?? ''}`}
              aria-hidden="true"
              data-pet-motion={state.visual}
              data-pet-sprite-row={spriteRow}
              data-pet-frame-index={workingFrameIndex}
              data-pet-frame-count={spriteFrameCount}
              data-pet-frame-duration={frameDuration}
              style={petSpriteStyle({
                sheet,
                columns: pet.columns,
                rows: pet.rows,
                row: spriteRow,
                frameIndex: workingFrameIndex,
                strip: smooth.strip,
              })}
            />
          );
        }
        if (showV1Sequence) {
          return (
            <span
              key={`${state.visual}-${interactionSequence}`}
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
            key={`${state.visual}-${interactionSequence}`}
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
