import { Button } from 'antd';
import { useMemo, useRef, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';

import { DEFAULT_DESKTOP_PET, type DesktopPetChoice } from '@/features/preferences/model/index.js';
import { BUILTIN_KEYFRAME_FIXES } from '@topos/plugin-desktop-pet/browser';
import type { UiSession } from '@/features/conversation/model/session.js';
import { standalonePetContentSize } from '@/shared/lib/desktop-pet-scale.js';
import { TASK_PARTICLES } from '@/features/conversation/ui/composer/desktop-pet-particles.js';
import { PetThemeAura, themeAuraOf } from '@/features/conversation/ui/composer/PetThemeAura.js';
import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import type { PetWindowPort } from '@/features/conversation/ui/composer/pet-stage.js';
import { usePetDirector } from '@/features/conversation/ui/composer/use-pet-director.js';
import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

type Phase = UiSession['phase'];

const PHASE_LABEL: Readonly<Record<NonNullable<Phase> | 'none', string>> = {
  none: '随时待命',
  idle: '随时待命',
  queued: '任务正在排队',
  running: '正在处理任务',
  'needs-input': '正在等您确认',
  error: '任务遇到问题',
};

function taskStateOf(phase: Phase | undefined): string {
  if (phase === 'running' || phase === 'queued') {
    return 'working';
  }
  if (phase === 'needs-input') {
    return 'attention';
  }
  return phase === 'error' ? 'error' : 'idle';
}

interface DesktopPetProps {
  readonly phase: Phase | undefined;
  readonly preview?: boolean;
  readonly standalone?: boolean;
  readonly pet?: DesktopPetChoice | undefined;
  readonly scale?: number | undefined;
  /** 独立窗口：拖拽移动的是整个窗口（1:1 跟手、松手原地放下）。 */
  readonly windowPort?: PetWindowPort | undefined;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
  readonly onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
}

/** 设置页预览：静止的待机首帧，不装配编排器（二十只同时装配会耗尽 WebGL 上下文）。 */
function PreviewPet(props: { readonly pet: DesktopPetChoice }) {
  const { pet } = props;
  return (
    <Button
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-pet-id={pet.id}
      data-pet-preview-mode="true"
      style={{ '--pet-scale': 1 } as CSSProperties}
      aria-label={`${pet.name}：${PHASE_LABEL.none}`}
      title={`${pet.name} · ${PHASE_LABEL.none}`}
    >
      <span
        className={`${styles.image ?? ''} ${styles.sprite ?? ''}`}
        aria-hidden="true"
        style={petSpriteStyle({
          sheet: pet.spritesheet,
          columns: pet.columns,
          rows: pet.rows,
          row: 0,
          frameIndex: 0,
        })}
      />
    </Button>
  );
}

function LivePet(props: DesktopPetProps & { readonly pet: DesktopPetChoice }) {
  const { pet } = props;
  const petScale = props.scale ?? 1;
  const standaloneSize = props.standalone ? standalonePetContentSize(petScale) : undefined;
  const reducedMotion = usePrefersReducedMotion();
  const aura = themeAuraOf(pet, false);
  const button = useRef<HTMLButtonElement | null>(null);
  const visual = useRef<HTMLSpanElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const back = useRef<HTMLSpanElement | null>(null);
  const front = useRef<HTMLSpanElement | null>(null);
  const refs = useMemo(() => ({ button, visual, canvas, back, front }), []);
  const atlasUrl = pet.hdSpritesheet ?? pet.spritesheet;
  const atlas = useMemo(
    () => ({ url: atlasUrl, columns: pet.columns, rows: pet.rows }),
    [atlasUrl, pet.columns, pet.rows],
  );
  const director = usePetDirector(refs, {
    petId: pet.id,
    motion: pet.motion,
    atlas,
    // 修正表只按内置素材量出来；用户安装的同名宠物素材不同，不能套用。
    fixes: pet.origin === 'builtin' ? BUILTIN_KEYFRAME_FIXES[pet.id] : undefined,
    phase: props.phase,
    reducedMotion,
    windowPort: props.windowPort,
    onInputBusy: props.onInputBusy,
  });
  const taskState = taskStateOf(props.phase);
  const label = PHASE_LABEL[props.phase ?? 'none'];
  const point = (event: PointerEvent<HTMLElement>) => ({ x: event.clientX, y: event.clientY });
  /** 指针在桌宠盒内的相对位置（0–1），用来判断碰到了人物的哪个部位。 */
  const ratio = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5,
      y: rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5,
    };
  };

  return (
    <Button
      ref={button}
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-desktop-pet="live"
      data-pet-id={pet.id}
      data-pet-version={pet.spriteVersionNumber}
      data-pet-task-state={taskState}
      data-pet-themed={aura === undefined ? undefined : 'true'}
      data-pet-placement="right"
      data-pet-standalone={props.standalone ? 'true' : undefined}
      style={
        {
          '--pet-scale': petScale,
          '--pet-fx-counter-scale': props.standalone ? 1 / Math.max(petScale, 1) : 1,
          ...(standaloneSize === undefined ? {} : { width: `${standaloneSize}px`, scale: '1' }),
        } as CSSProperties
      }
      aria-label={`${pet.name}：${label}。拖动可移动，点击互动`}
      title={`${pet.name} · ${label}`}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.currentTarget.setPointerCapture?.(event.pointerId);
        event.currentTarget.dataset.petDragging = 'true';
        director.current?.pointerDown(point(event));
      }}
      onPointerMove={(event) => {
        if (event.buttons === 0) {
          director.current?.stroke(point(event), ratio(event));
          return;
        }
        director.current?.pointerMove(point(event));
      }}
      onPointerUp={(event) => {
        if (event.button !== 0) {
          return;
        }
        delete event.currentTarget.dataset.petDragging;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        director.current?.pointerUp(ratio(event));
      }}
      onPointerCancel={(event) => {
        delete event.currentTarget.dataset.petDragging;
        director.current?.pointerCancel();
      }}
      onClick={(event) => {
        // 鼠标点击已由指针事件处理；只接键盘与辅助技术产生的点击（detail 为 0）。
        if (event.detail === 0) {
          director.current?.activate();
        }
      }}
      onContextMenu={(event) => {
        if (props.onContextMenu !== undefined) {
          event.preventDefault();
          props.onContextMenu(event);
        }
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
      <PetThemeAura aura={aura} lit={taskState !== 'idle'} />
      <span ref={visual} className={styles.spriteStack} aria-hidden="true">
        <span ref={back} className={`${styles.image ?? ''} ${styles.spriteLayer ?? ''}`} />
        <span ref={front} className={`${styles.image ?? ''} ${styles.spriteLayer ?? ''}`} />
        <canvas ref={canvas} className={styles.webglSprite} data-pet-renderer="webgl" />
      </span>
      <span className={styles.status} aria-live="polite">
        {label}
      </span>
    </Button>
  );
}

export function DesktopPet(props: DesktopPetProps) {
  const pet = props.pet ?? DEFAULT_DESKTOP_PET;
  if (props.preview) {
    return <PreviewPet pet={pet} />;
  }
  return <LivePet {...props} pet={pet} />;
}
