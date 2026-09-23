import { Button } from 'antd';
import { useEffect, useReducer } from 'react';

import petImage from '@/assets/xiaoda-pet.png';
import workingPetImage from '@/assets/xiaoda-pet-working.png';
import {
  desktopPetInteractionAt,
  initialDesktopPetState,
  isDesktopPetInteractionState,
  reduceDesktopPetState,
  type DesktopPetInteractionState,
  type DesktopPetStableState,
} from '@/features/conversation/model/desktop-pet-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';
import { BRAND_NAME } from '@/shared/lib/brand.js';

const STATE_LABEL: Readonly<Record<DesktopPetStableState, string>> = {
  idle: '随时待命',
  working: '正在处理任务',
  attention: '正在等您确认',
  error: '任务遇到问题',
  sitting: '任务完成，坐下来休息',
};

const INTERACTION_LABEL = {
  curious: '正在看着您',
  'star-tickle': '星星被点亮了',
  'head-pat': '舒服地低下了头',
  'face-poke': '脸颊被轻轻戳了一下',
  'hand-five': '和您击了个掌',
  'tail-chase': '追着尾巴转过身',
  'foot-tickle': '脚底有点怕痒',
} as const satisfies Readonly<Record<'curious' | DesktopPetInteractionState, string>>;

function interactionAt(button: HTMLElement, clientX: number, clientY: number) {
  const rect = button.getBoundingClientRect();
  const x = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0.5;
  const y = rect.height > 0 ? Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) : 0.55;
  button.style.setProperty('--pet-touch-x', `${Math.round(x * 100)}%`);
  button.style.setProperty('--pet-touch-y', `${Math.round(y * 100)}%`);
  return desktopPetInteractionAt(x, y);
}

export function DesktopPet(props: { readonly phase: UiSession['phase'] | undefined }) {
  const [state, dispatch] = useReducer(reduceDesktopPetState, props.phase, initialDesktopPetState);

  useEffect(() => {
    dispatch({ type: 'phase-changed', phase: props.phase });
  }, [props.phase]);

  const label = STATE_LABEL[state.stable];
  const feedback =
    state.visual === 'curious' || isDesktopPetInteractionState(state.visual)
      ? INTERACTION_LABEL[state.visual]
      : label;
  const image = state.stable === 'working' ? workingPetImage : petImage;
  return (
    <Button
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-desktop-pet={state.visual}
      data-pet-task-state={state.stable}
      data-pet-placement="right"
      aria-label={`${BRAND_NAME}：${feedback}。移动鼠标抚摸，点击互动`}
      title={`${BRAND_NAME} · ${feedback}`}
      onPointerEnter={(event) =>
        dispatch({
          type: 'interacted',
          interaction: interactionAt(event.currentTarget, event.clientX, event.clientY),
          hovering: true,
        })
      }
      onPointerMove={(event) =>
        dispatch({
          type: 'interacted',
          interaction: interactionAt(event.currentTarget, event.clientX, event.clientY),
          hovering: true,
        })
      }
      onPointerLeave={() => dispatch({ type: 'hover-ended' })}
      onClick={(event) =>
        dispatch({
          type: 'interacted',
          interaction:
            event.detail === 0
              ? 'face-poke'
              : interactionAt(event.currentTarget, event.clientX, event.clientY),
          hovering: event.detail !== 0,
        })
      }
    >
      <span className={styles.touchFx} aria-hidden="true" />
      <img
        className={styles.image}
        src={image}
        alt=""
        draggable={false}
        data-pet-motion={state.visual}
        onAnimationEnd={() => {
          if (isDesktopPetInteractionState(state.visual)) {
            dispatch({ type: 'motion-finished' });
          }
        }}
      />
      <span className={styles.status} aria-live="polite">
        {feedback}
      </span>
    </Button>
  );
}
