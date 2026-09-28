import { Button } from 'antd';
import { useMemo, useRef, type CSSProperties, type MouseEvent } from 'react';
import {
  BUILTIN_KEYFRAME_FIXES,
  type DesktopPetVideoProfile,
} from '@topos/plugin-desktop-pet/browser';

import { DEFAULT_DESKTOP_PET, type DesktopPetChoice } from '@/features/preferences/model/index.js';
import { petSpriteStyle } from '@/features/conversation/ui/composer/pet-sprite-style.js';
import type { PetWindowPort } from '@/features/conversation/ui/composer/pet-stage.js';
import {
  PET_PHASE_NONE_LABEL,
  PetShell,
  type PetPhaseProp,
} from '@/features/conversation/ui/composer/PetShell.js';
import { usePetDirector } from '@/features/conversation/ui/composer/use-pet-director.js';
import { usePetVideoDirector } from '@/features/conversation/ui/composer/use-pet-video-director.js';
import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';
import styles from '@/features/conversation/ui/composer/desktop-pet.module.css';

interface DesktopPetProps {
  readonly phase: PetPhaseProp | undefined;
  readonly preview?: boolean;
  readonly standalone?: boolean;
  readonly pet?: DesktopPetChoice | undefined;
  readonly scale?: number | undefined;
  /** 独立窗口：拖拽移动的是整个窗口（1:1 跟手、松手原地放下）。 */
  readonly windowPort?: PetWindowPort | undefined;
  readonly onInputBusy?: ((busy: boolean) => void) | undefined;
  /** 双击桌宠：独立窗口开关快捷菜单。 */
  readonly onDoubleTap?: (() => void) | undefined;
  readonly onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
}

/** 设置页预览：静止画面，不装配编排器（二十只同时装配会耗尽 WebGL 上下文与解码器）。 */
function PreviewPet(props: { readonly pet: DesktopPetChoice }) {
  const { pet } = props;
  const poster = pet.video?.clips[pet.video.animations.idle[0] ?? '']?.poster;
  return (
    <Button
      className={styles.pet ?? ''}
      type="text"
      htmlType="button"
      data-pet-id={pet.id}
      data-pet-preview-mode="true"
      style={{ '--pet-scale': 1 } as CSSProperties}
      aria-label={`${pet.name}：${PET_PHASE_NONE_LABEL}`}
      title={`${pet.name} · ${PET_PHASE_NONE_LABEL}`}
    >
      {poster === undefined ? (
        <span
          className={`${styles.image ?? ''} ${styles.sprite ?? ''}`}
          aria-hidden="true"
          style={petSpriteStyle({
            sheet: pet.spritesheet,
            columns: pet.columns,
            rows: pet.rows,
            row: 0,
            frameIndex: 0,
          })}
        />
      ) : (
        <span className={styles.videoStack} aria-hidden="true">
          <img className={styles.videoLayer} data-pet-front="true" src={poster} alt="" />
        </span>
      )}
    </Button>
  );
}

/** v2 图集引擎：关键帧纹理，素材重做完成前的宠物走这里。 */
function AtlasPet(props: DesktopPetProps & { readonly pet: DesktopPetChoice }) {
  const { pet } = props;
  const reducedMotion = usePrefersReducedMotion();
  const button = useRef<HTMLButtonElement | null>(null);
  const visual = useRef<HTMLSpanElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const back = useRef<HTMLSpanElement | null>(null);
  const front = useRef<HTMLSpanElement | null>(null);
  const refs = useMemo(() => ({ button, visual, canvas, back, front }), []);
  const atlasUrl = pet.hdSpritesheet ?? pet.spritesheet;
  const atlas = useMemo(
    () => ({ url: atlasUrl, columns: pet.columns, rows: pet.rows }),
    [atlasUrl, pet.columns, pet.rows],
  );
  const director = usePetDirector(refs, {
    petId: pet.id,
    motion: pet.motion,
    atlas,
    // 修正表只按内置素材量出来；用户安装的同名宠物素材不同，不能套用。
    fixes: pet.origin === 'builtin' ? BUILTIN_KEYFRAME_FIXES[pet.id] : undefined,
    phase: props.phase,
    reducedMotion,
    windowPort: props.windowPort,
    onInputBusy: props.onInputBusy,
    onDoubleTap: props.onDoubleTap,
  });
  return (
    <PetShell {...props} engine="atlas" buttonRef={button} controller={director}>
      <span ref={visual} className={styles.spriteStack} aria-hidden="true">
        <span ref={back} className={`${styles.image ?? ''} ${styles.spriteLayer ?? ''}`} />
        <span ref={front} className={`${styles.image ?? ''} ${styles.spriteLayer ?? ''}`} />
        <canvas ref={canvas} className={styles.webglSprite} data-pet-renderer="webgl" />
      </span>
    </PetShell>
  );
}

/** v3 视频引擎：每个动作一段首尾同站姿的透明视频（严格参照 dsh-pet）。 */
function VideoPet(
  props: DesktopPetProps & {
    readonly pet: DesktopPetChoice;
    readonly profile: DesktopPetVideoProfile;
  },
) {
  const { pet, profile } = props;
  const reducedMotion = usePrefersReducedMotion();
  const button = useRef<HTMLButtonElement | null>(null);
  const visual = useRef<HTMLSpanElement | null>(null);
  const first = useRef<HTMLVideoElement | null>(null);
  const second = useRef<HTMLVideoElement | null>(null);
  const refs = useMemo(() => ({ button, visual, first, second }), []);
  const director = usePetVideoDirector(refs, {
    petId: pet.id,
    profile,
    phase: props.phase,
    reducedMotion,
    windowPort: props.windowPort,
    onInputBusy: props.onInputBusy,
    onDoubleTap: props.onDoubleTap,
  });
  const poster = profile.clips[profile.animations.idle[0] ?? '']?.poster;
  return (
    <PetShell {...props} engine="video" buttonRef={button} controller={director}>
      <span ref={visual} className={styles.videoStack} aria-hidden="true">
        <video ref={first} className={styles.videoLayer} poster={poster} muted playsInline />
        <video ref={second} className={styles.videoLayer} muted playsInline />
      </span>
    </PetShell>
  );
}

export function DesktopPet(props: DesktopPetProps) {
  const pet = props.pet ?? DEFAULT_DESKTOP_PET;
  if (props.preview) {
    return <PreviewPet pet={pet} />;
  }
  if (pet.video !== undefined) {
    return <VideoPet {...props} pet={pet} profile={pet.video} />;
  }
  return <AtlasPet {...props} pet={pet} />;
}
