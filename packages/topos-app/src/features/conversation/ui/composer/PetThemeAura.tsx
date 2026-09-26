import {
  isInstalledDesktopPet,
  type DesktopPetChoice,
  type DesktopPetAura,
} from '@/features/preferences/model/index.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

/**
 * 主题光效只属于启用中的内置桌宠：预览不响应互动，也不叠加动画层；用户安装的宠物即使
 * 带着 aura 字段回流（例如被改动过的快照），也保持通用任务光效。
 */
export function themeAuraOf(pet: DesktopPetChoice, preview: boolean): DesktopPetAura | undefined {
  return isInstalledDesktopPet(pet) && pet.origin === 'builtin' && !preview ? pet.aura : undefined;
}

/** 主题光效层：光晕 + 两份错开半周期的粒子，位于宠物本体之后，只由 `lit` 决定点亮与否。 */
export function PetThemeAura(props: {
  readonly aura: DesktopPetAura | undefined;
  readonly lit: boolean;
}) {
  const { aura, lit } = props;
  if (aura === undefined) {
    return null;
  }
  return (
    <span className={styles.themeAura} aria-hidden="true" data-pet-aura={lit ? 'on' : 'off'}>
      <span
        className={styles.auraHalo}
        data-pet-aura-layer="halo"
        style={{ backgroundImage: `url(${aura.halo})` }}
      />
      {/* 两份粒子错开半周期叠放，一份淡出时另一份正在升起，形成连续上浮。 */}
      {(
        [
          ['early', styles.auraParticles],
          ['late', `${styles.auraParticles ?? ''} ${styles.auraParticlesLate ?? ''}`],
        ] as const
      ).map(([key, className]) => (
        <span
          key={key}
          className={className}
          data-pet-aura-layer="particles"
          style={{ backgroundImage: `url(${aura.particles})` }}
        />
      ))}
    </span>
  );
}
