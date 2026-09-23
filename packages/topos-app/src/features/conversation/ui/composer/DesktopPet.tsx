import { Button } from 'antd';
import { useEffect, useReducer } from 'react';

import petImage from '@/assets/xiaoda-pet.png';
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
};

export function DesktopPet(props: { readonly phase: UiSession['phase'] | undefined }) {
  const [state, dispatch] = useReducer(reduceDesktopPetState, props.phase, initialDesktopPetState);

  useEffect(() => {
    dispatch({ type: 'phase-changed', phase: props.phase });
  }, [props.phase]);

  const label = STATE_LABEL[state.stable];
  return (
    <Button
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-desktop-pet={state.visual}
      aria-label={`${BRAND_NAME}：${label}。点击打招呼`}
      title={`${BRAND_NAME} · ${label}`}
      onClick={() => dispatch({ type: 'interacted' })}
    >
      <img
        className={styles.image}
        src={petImage}
        alt=""
        draggable={false}
        data-pet-motion={state.visual}
        onAnimationEnd={() => {
          if (state.visual === 'celebrate' || state.visual === 'greet') {
            dispatch({ type: 'motion-finished' });
          }
        }}
      />
      <span className={styles.status} aria-live="polite">
        {label}
      </span>
    </Button>
  );
}
