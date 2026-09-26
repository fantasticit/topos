import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import { PetWebglSprite } from '@/features/conversation/ui/composer/PetWebglSprite.js';
import { petWebglSource } from '@/features/conversation/ui/composer/pet-webgl-renderer.js';
import {
  desktopPetRowFrameCount,
  type DesktopPetMotionPlan,
} from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';
import {
  SMOOTH_FRAME_FACTOR,
  type AnimatedDesktopPet,
} from '@/features/preferences/model/index.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

export function InstalledPetVisual(props: {
  readonly pet: AnimatedDesktopPet;
  readonly preview: boolean;
  readonly reducedMotion: boolean;
  readonly visual: DesktopPetVisualState;
  readonly sequence: number;
  readonly frameIndex: number;
  readonly plan: DesktopPetMotionPlan;
  readonly onComplete: () => void;
}) {
  const { pet, plan } = props;
  if (!props.preview) {
    const smoothRow = props.reducedMotion ? undefined : pet.smoothRows?.[plan.spriteRow];
    const sources = petWebglSource({
      // 补帧条带已是 3 倍密度，动画时仅解码当前行；没有条带时才加载高清整图。
      spritesheet:
        smoothRow === undefined ? (pet.hdSpritesheet ?? pet.spritesheet) : pet.spritesheet,
      columns: pet.columns,
      rows: pet.rows,
      row: plan.spriteRow,
      frameCount: plan.frameCount,
      frameDuration: plan.frameDuration,
      loop: plan.loop,
      smoothRow,
      smoothKeyFrameCount: desktopPetRowFrameCount(plan.spriteRow),
      smoothTextureColumns: pet.smoothTextureColumns,
      smoothFactor: SMOOTH_FRAME_FACTOR,
      smoothFrameInterpolation: pet.smoothFrameInterpolation === true,
      smoothBlockedBlendFrames: pet.smoothBlockedBlendFrames?.[plan.spriteRow],
    });
    return (
      <PetWebglSprite
        sources={sources}
        loop={plan.loop}
        reducedMotion={props.reducedMotion}
        motion={props.visual}
        sequence={props.sequence}
        onComplete={props.onComplete}
      />
    );
  }
  return (
    <span
      key={`${pet.id}-${props.visual}-${String(props.sequence)}`}
      className={`${styles.image ?? ''} ${styles.sprite ?? ''}`}
      aria-hidden="true"
      data-pet-motion={props.visual}
      data-pet-sprite-row={plan.spriteRow}
      data-pet-frame-index={props.frameIndex}
      data-pet-frame-count={plan.frameCount}
      data-pet-frame-duration={plan.frameDuration}
      style={petSpriteStyle({
        sheet: pet.spritesheet,
        columns: pet.columns,
        rows: pet.rows,
        row: plan.spriteRow,
        frameIndex: props.frameIndex,
      })}
    />
  );
}
