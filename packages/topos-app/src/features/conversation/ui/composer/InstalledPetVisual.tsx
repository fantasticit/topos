import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import { PetWebglSprite } from '@/features/conversation/ui/composer/PetWebglSprite.js';
import { PetVideoSprite } from '@/features/conversation/ui/composer/PetVideoSprite.js';
import { petWebglSource } from '@/features/conversation/ui/composer/pet-webgl-renderer.js';
import { type DesktopPetMotionPlan } from '@/features/conversation/model/desktop-pet-motion.js';
import type { DesktopPetVisualState } from '@/features/conversation/model/desktop-pet-state.js';
import { type AnimatedDesktopPet } from '@/features/preferences/model/index.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

const VIDEO_FALLBACK_FRAME_DURATION = 1_000 / 6;

/**
 * Chromium/WebView2 能合成 VP9 WebM alpha；macOS WKWebView 会把透明像素画成黑色。
 * AppleWebKit 加 Chromium 标识的是 Chromium 壳，只有纯 WebKit/Safari 走图集降级。
 */
export function transparentWebmPlaybackSupported(userAgent: string): boolean {
  return !/AppleWebKit/u.test(userAgent) || /Chrom(?:e|ium)|Edg/u.test(userAgent);
}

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
    const supportsVideoAlpha = transparentWebmPlaybackSupported(navigator.userAgent);
    const videoAction = supportsVideoAlpha ? pet.videoMotion?.actions[plan.spriteRow] : undefined;
    if (videoAction !== undefined) {
      return (
        <PetVideoSprite
          action={videoAction}
          generation={props.sequence}
          loop={plan.loop}
          reducedMotion={props.reducedMotion}
          motion={props.visual}
          onComplete={props.onComplete}
        />
      );
    }
    const action = props.reducedMotion ? undefined : pet.motion?.actions[plan.spriteRow];
    const videoFallback = pet.videoMotion !== undefined && !supportsVideoAlpha;
    const sources = petWebglSource({
      spritesheet: action === undefined ? (pet.hdSpritesheet ?? pet.spritesheet) : pet.spritesheet,
      fallbackSpritesheet:
        action === undefined && pet.hdSpritesheet !== undefined ? pet.spritesheet : undefined,
      columns: pet.columns,
      rows: pet.rows,
      row: plan.spriteRow,
      frameCount: plan.frameCount,
      frameDuration:
        videoFallback && plan.frameDuration > 0
          ? VIDEO_FALLBACK_FRAME_DURATION
          : plan.frameDuration,
      loop: plan.loop,
      action,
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
