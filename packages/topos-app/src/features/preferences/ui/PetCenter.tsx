import { Button, Switch } from 'antd';
import { Sparkle } from '@phosphor-icons/react';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import {
  DESKTOP_PET_V1,
  type DesktopPetChoice,
  type InstalledDesktopPet,
} from '@/features/conversation/model/desktop-pet-catalog.js';
import styles from './pet-center.module.css';

export function PetCenter(props: {
  readonly visible: boolean;
  readonly pets: readonly InstalledDesktopPet[];
  readonly selectedPetId: string;
  readonly dispatch: (
    action:
      | PreferenceAction
      | { readonly type: 'compose-skill'; readonly skill: string }
      | { readonly type: 'compose-prompt'; readonly text: string; readonly keepRoute?: true }
      | { readonly type: 'close-settings' },
  ) => void;
}) {
  const choices: readonly DesktopPetChoice[] = [DESKTOP_PET_V1, ...props.pets];
  const selected = choices.find((pet) => pet.id === props.selectedPetId) ?? DESKTOP_PET_V1;
  const createPet = () => {
    props.dispatch({ type: 'compose-skill', skill: 'create-desktop-pet' });
    props.dispatch({
      type: 'compose-prompt',
      text: '请帮我创造一只新的桌面宠物。先和我确认角色视觉方向，再生成并校验完整动画宠物包。',
      keepRoute: true,
    });
    props.dispatch({ type: 'close-settings' });
  };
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
        <DesktopPet phase="idle" preview pet={selected} />
        <div className={styles.caption}>
          <strong>
            {selected.name} · {props.visible ? '正在陪伴' : '当前已隐藏'}
          </strong>
          <span>
            {props.visible
              ? `把鼠标移到${BRAND_NAME}身上，可以抚摸和触动它。`
              : `随时打开开关，${BRAND_NAME}会回到输入框旁。`}
          </span>
        </div>
      </section>
      <div className={styles.libraryHeader}>
        <h3>我的宠物</h3>
        <div className={styles.libraryActions}>
          <Button type="primary" icon={<Sparkle size={15} />} onClick={createPet}>
            AI 创造宠物
          </Button>
        </div>
      </div>
      <section className={styles.library} aria-label="我的宠物">
        {choices.map((pet) => {
          const active = pet.id === selected.id;
          return (
            <button
              className={styles.petCard}
              data-selected={active ? 'true' : 'false'}
              type="button"
              key={pet.id}
              onClick={() => props.dispatch({ type: 'pet-selection', id: pet.id })}
            >
              <span className={styles.cardVisual} aria-hidden="true">
                {'spritesheet' in pet ? (
                  <span
                    className={styles.cardSprite}
                    style={{
                      backgroundImage: `url(${pet.spritesheet})`,
                      backgroundSize: '800% 1100%',
                      backgroundPosition: '0% 0%',
                    }}
                  />
                ) : (
                  <img src={pet.assets.idle} alt="" draggable={false} />
                )}
              </span>
              <span className={styles.cardCopy}>
                <strong>{pet.name}</strong>
                <small>{'description' in pet ? pet.description : '内置 · 第一版桌面宠物'}</small>
              </span>
              {active ? <span className={styles.activeBadge}>使用中</span> : null}
            </button>
          );
        })}
        <button className={styles.createCard} type="button" onClick={createPet}>
          <Sparkle size={22} />
          <strong>创造新宠物</strong>
          <small>让 AI 生成并校验标准动画包</small>
        </button>
      </section>
    </div>
  );
}
