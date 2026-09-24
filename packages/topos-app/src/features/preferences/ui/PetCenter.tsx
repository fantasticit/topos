import { Switch } from 'antd';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import styles from './pet-center.module.css';

export function PetCenter(props: {
  readonly visible: boolean;
  readonly dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <div className={styles.center} data-pet-center="true">
      <section className={styles.intro}>
        <div className={styles.copy}>
          <h3>{BRAND_NAME}桌宠</h3>
          <p>陪在输入框右侧，在任务执行、等待确认和完成时用动作回应您。</p>
        </div>
        <Switch
          checked={props.visible}
          checkedChildren="显示"
          unCheckedChildren="隐藏"
          aria-label={`显示${BRAND_NAME}桌宠`}
          data-pet-visible=""
          onChange={(visible) => props.dispatch({ type: 'pet-visibility', visible })}
        />
      </section>
      <section
        className={styles.preview}
        data-pet-preview="true"
        aria-label={`${BRAND_NAME}桌宠预览`}
      >
        <span className={styles.glow} aria-hidden />
        <DesktopPet phase="idle" preview />
        <div className={styles.caption}>
          <strong>{props.visible ? '正在陪伴' : '当前已隐藏'}</strong>
          <span>
            {props.visible
              ? `把鼠标移到${BRAND_NAME}身上，可以抚摸和触动它。`
              : `随时打开开关，${BRAND_NAME}会回到输入框旁。`}
          </span>
        </div>
      </section>
    </div>
  );
}
