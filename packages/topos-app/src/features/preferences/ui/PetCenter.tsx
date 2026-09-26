import { Alert, Button, Slider, Switch } from 'antd';
import { Sparkle } from '@phosphor-icons/react';
import { useRef, useState, type ReactNode } from 'react';

import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { DESKTOP_PET_SCALE_MAX, DESKTOP_PET_SCALE_MIN } from '@/shared/lib/desktop-pet-scale.js';
import {
  desktopPetChoices,
  DESKTOP_PET_V1,
  type DesktopPetChoice,
  type InstalledDesktopPet,
} from '@/features/preferences/model/desktop-pet-catalog.js';
import styles from './pet-center.module.css';
import { messageOf } from '@/shared/lib/report-error.js';

export function PetCenter(props: {
  readonly visible: boolean;
  readonly pets: readonly InstalledDesktopPet[];
  readonly selectedPetId: string;
  readonly scale: number;
  readonly independent: boolean;
  readonly onSaveIndependent?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly renderPreview?: ((pet: DesktopPetChoice) => ReactNode) | undefined;
  readonly dispatch: (
    action:
      | PreferenceAction
      | { readonly type: 'compose-skill'; readonly skill: string }
      | { readonly type: 'compose-prompt'; readonly text: string; readonly keepRoute?: true }
      | { readonly type: 'close-settings' },
  ) => void;
}) {
  const savingIndependentRef = useRef(false);
  const [savingIndependent, setSavingIndependent] = useState(false);
  const [independentError, setIndependentError] = useState('');
  const choices = desktopPetChoices(props.pets);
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
  const saveIndependent = async (enabled: boolean) => {
    if (props.onSaveIndependent === undefined || savingIndependentRef.current) {
      return;
    }
    savingIndependentRef.current = true;
    setSavingIndependent(true);
    setIndependentError('');
    try {
      await props.onSaveIndependent(enabled);
    } catch (error) {
      setIndependentError(`独立运行设置未保存：${messageOf(error)}。请检查应用数据目录后重试。`);
    } finally {
      savingIndependentRef.current = false;
      setSavingIndependent(false);
    }
  };
  return (
    <div className={styles.center} data-pet-center="true">
      <section className={styles.intro}>
        <div className={styles.copy}>
          <h3>启动桌面宠物</h3>
          <p>在输入框旁和独立窗口中显示当前宠物。</p>
        </div>
        <Switch
          checked={props.visible}
          checkedChildren="显示"
          unCheckedChildren="隐藏"
          aria-label={`启动${BRAND_NAME}桌宠`}
          data-pet-visible=""
          onChange={(visible) => props.dispatch({ type: 'pet-visibility', visible })}
        />
      </section>
      {props.onSaveIndependent === undefined ? null : (
        <section className={styles.sizeControl} aria-label="桌宠独立运行设置">
          <div className={styles.sizeCopy}>
            <strong>独立运行桌面宠物</strong>
            <span>关闭主窗口后继续运行后台服务和桌面宠物</span>
          </div>
          <Switch
            className={styles.independentSwitch ?? ''}
            checked={props.independent}
            disabled={savingIndependent}
            loading={savingIndependent}
            data-pet-independent=""
            aria-label="独立运行桌面宠物"
            onChange={(enabled) => void saveIndependent(enabled)}
          />
        </section>
      )}
      {independentError === '' ? null : (
        <Alert type="error" showIcon title={independentError} data-pet-independent-error="" />
      )}
      <section className={styles.sizeControl} aria-label="桌宠大小设置">
        <div className={styles.sizeCopy}>
          <strong>桌宠大小</strong>
          <span>调整输入框旁与独立窗口中的宠物尺寸</span>
        </div>
        <div className={styles.sliderWrap} data-pet-scale="">
          <Slider
            min={DESKTOP_PET_SCALE_MIN * 100}
            max={DESKTOP_PET_SCALE_MAX * 100}
            step={10}
            value={Math.round(props.scale * 100)}
            ariaLabelForHandle="桌宠大小"
            tooltip={{ formatter: (value) => `${value ?? 100}%` }}
            onChange={(value) => props.dispatch({ type: 'pet-scale', scale: value / 100 })}
          />
          <span className={styles.scaleValue}>{Math.round(props.scale * 100)}%</span>
        </div>
      </section>
      <section
        className={styles.preview}
        data-pet-preview="true"
        aria-label={`${selected.name}预览`}
      >
        <span className={styles.glow} aria-hidden />
        {props.renderPreview?.(selected)}
        <div className={styles.caption}>
          <strong>
            {selected.name} · {props.visible ? '正在陪伴' : '当前已隐藏'}
          </strong>
          <span>
            {props.visible
              ? `把鼠标移到${selected.name}身上，可以抚摸和触动它。`
              : `随时打开开关，${selected.name}会回到输入框旁。`}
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
      <section className={styles.library} aria-label="我的宠物" data-pet-library="true">
        {choices.map((pet) => {
          const active = pet.id === selected.id;
          return (
            <Button
              type="text"
              className={styles.petCard ?? ''}
              data-pet-id={pet.id}
              data-selected={active ? 'true' : 'false'}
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
                <small>{'description' in pet ? pet.description : '内置 · 默认桌面宠物'}</small>
              </span>
              {active ? <span className={styles.activeBadge}>使用中</span> : null}
            </Button>
          );
        })}
        <Button type="text" className={styles.createCard ?? ''} onClick={createPet}>
          <Sparkle size={22} />
          <strong>创造新宠物</strong>
          <small>让 AI 生成并校验标准动画包</small>
        </Button>
      </section>
    </div>
  );
}
