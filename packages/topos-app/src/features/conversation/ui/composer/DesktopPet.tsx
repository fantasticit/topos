import { Button } from 'antd';
import { useEffect, useReducer } from 'react';

import petImage from '@/assets/xiaoda-pet.png';
import workingPetImage from '@/assets/xiaoda-pet-working.png';
import {
  initialDesktopPetState,
  reduceDesktopPetState,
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
  petted: '被您摸摸了',
  touched: '回应了您的触碰',
} as const;

export function DesktopPet(props: { readonly phase: UiSession['phase'] | undefined }) {
  const [state, dispatch] = useReducer(reduceDesktopPetState, props.phase, initialDesktopPetState);

  useEffect(() => {
    dispatch({ type: 'phase-changed', phase: props.phase });
  }, [props.phase]);

  const label = STATE_LABEL[state.stable];
  const feedback =
    state.visual === 'curious' || state.visual === 'petted' || state.visual === 'touched'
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
      onPointerEnter={() => dispatch({ type: 'hover-started' })}
      onPointerMove={() => dispatch({ type: 'petted' })}
      onPointerLeave={() => dispatch({ type: 'hover-ended' })}
      onClick={() => dispatch({ type: 'touched' })}
    >
      <img
        className={styles.image}
        src={image}
        alt=""
        draggable={false}
        data-pet-motion={state.visual}
        onAnimationEnd={() => {
          if (state.visual === 'petted' || state.visual === 'touched') {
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
