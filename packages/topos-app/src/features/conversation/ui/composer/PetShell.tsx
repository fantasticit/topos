import { Button } from 'antd';
import type { CSSProperties, MouseEvent, PointerEvent, ReactNode, RefObject } from 'react';

import type { DesktopPetChoice } from '@/features/preferences/model/index.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { standalonePetContentSize } from '@/shared/lib/desktop-pet-scale.js';
import { TASK_PARTICLES } from '@/features/conversation/ui/composer/desktop-pet-particles.js';
import { PetThemeAura, themeAuraOf } from '@/features/conversation/ui/composer/PetThemeAura.js';
import type { PetPoint } from '@/features/conversation/ui/composer/pet-director-ports.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

export type PetPhaseProp = UiSession['phase'];

export const PHASE_LABEL: Readonly<Record<NonNullable<PetPhaseProp> | 'none', string>> = {
  none: '随时待命',
  idle: '随时待命',
  queued: '任务正在排队',
  running: '正在处理任务',
  'needs-input': '正在等您确认',
  error: '任务遇到问题',
};

export const PET_PHASE_NONE_LABEL = PHASE_LABEL.none;

function taskStateOf(phase: PetPhaseProp | undefined): string {
  if (phase === 'running' || phase === 'queued') {
    return 'working';
  }
  if (phase === 'needs-input') {
    return 'attention';
  }
  return phase === 'error' ? 'error' : 'idle';
}

/** 外壳把指针事件交给编排器：图集与视频两套引擎都实现这组方法。 */
export interface PetController {
  pointerDown(client: PetPoint): void;
  pointerMove(client: PetPoint): void;
  pointerUp(ratio?: PetPoint): void;
  pointerCancel(): void;
  stroke(point: PetPoint, ratio: PetPoint): void;
  activate(): void;
}

const point = (event: PointerEvent<HTMLElement>) => ({ x: event.clientX, y: event.clientY });

/** 指针在桌宠盒内的相对位置（0–1），用来判断碰到了人物的哪个部位。 */
function ratio(event: PointerEvent<HTMLElement>): PetPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    x: rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5,
    y: rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5,
  };
}

/**
 * 桌宠外壳：可聚焦按钮、指针与键盘事件、任务光效、主题光环、读屏文字。画面由引擎放在 `children` 里。
 */
export function PetShell(props: {
  readonly pet: DesktopPetChoice;
  readonly phase: PetPhaseProp | undefined;
  readonly scale?: number | undefined;
  readonly standalone?: boolean | undefined;
  readonly engine: 'atlas' | 'video';
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly controller: RefObject<PetController | null>;
  readonly onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** 配了双击（独立窗口）：读屏文字与悬停提示里说明如何打开快捷操作。 */
  readonly onDoubleTap?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const { pet, controller } = props;
  const petScale = props.scale ?? 1;
  const standaloneSize = props.standalone ? standalonePetContentSize(petScale) : undefined;
  const aura = themeAuraOf(pet, false);
  const taskState = taskStateOf(props.phase);
  const label = PHASE_LABEL[props.phase ?? 'none'];
  // 键盘与读屏用户做不了双击，能用的是右键菜单（读屏里的「显示菜单」）；两种入口一起说明。
  const menuHint = props.onDoubleTap === undefined ? '' : '双击或右键打开快捷操作';

  return (
    <Button
      ref={props.buttonRef}
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-desktop-pet="live"
      data-pet-engine={props.engine}
      data-pet-id={pet.id}
      data-pet-version={props.engine === 'video' ? 3 : pet.spriteVersionNumber}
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
      aria-label={`${pet.name}：${label}。拖动可移动，点击互动${menuHint === '' ? '' : `，${menuHint}`}`}
      title={`${pet.name} · ${label}${menuHint === '' ? '' : ` · ${menuHint}`}`}
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return;
        }
        event.currentTarget.setPointerCapture?.(event.pointerId);
        event.currentTarget.dataset.petDragging = 'true';
        controller.current?.pointerDown(point(event));
      }}
      onPointerMove={(event) => {
        if (event.buttons === 0) {
          controller.current?.stroke(point(event), ratio(event));
          return;
        }
        controller.current?.pointerMove(point(event));
      }}
      onPointerUp={(event) => {
        if (event.button !== 0) {
          return;
        }
        delete event.currentTarget.dataset.petDragging;
        event.currentTarget.releasePointerCapture?.(event.pointerId);
        controller.current?.pointerUp(ratio(event));
      }}
      onPointerCancel={(event) => {
        delete event.currentTarget.dataset.petDragging;
        controller.current?.pointerCancel();
      }}
      onClick={(event) => {
        // 鼠标点击已由指针事件处理；只接键盘与辅助技术产生的点击（detail 为 0）。
        if (event.detail === 0) {
          controller.current?.activate();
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
      {props.children}
      <span className={styles.status} aria-live="polite">
        {label}
      </span>
    </Button>
  );
}
