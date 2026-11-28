import { useWallpaperVisibilityLimit } from '@topos/ui/shared/theme/use-wallpaper-contrast.js';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { BackgroundResource } from '../model/background-resource.js';
import { resolveBackgroundComposition } from '@/shared/theme/background-composition.js';
import { setBackgroundContribution } from '@/shared/theme/background-contribution.js';
import { applyAppearance } from '@/shared/theme/appearance.js';
import type { AppearanceSnapshot } from '../model/preferences-state.js';
import styles from './preferences-v6.module.css';

function useSystemReduction(query: string) {
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setReduced(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return reduced;
}
export function BackgroundMedia(props: {
  resource: BackgroundResource | null;
  appearance: AppearanceSnapshot;
  onError: (message: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const latest = useRef(props.appearance);
  latest.current = props.appearance;
  const systemMotion = useSystemReduction('(prefers-reduced-motion: reduce)');
  const systemTransparency = useSystemReduction('(prefers-reduced-transparency: reduce)');
  const [hidden, setHidden] = useState(document.hidden);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [url, setUrl] = useState('');
  const media = props.resource;
  const reducedMotion = systemMotion || props.appearance.motion === 'reduce';
  const reducedTransparency = systemTransparency;
  const limit = useWallpaperVisibilityLimit(
    media?.kind === 'video' ? media.poster : media?.src,
    props.appearance.scheme,
    media?.contrastMode === 'average',
  );
  const composition = resolveBackgroundComposition({
    visibility: Math.min(
      limit,
      (props.appearance.scheme === 'dark'
        ? (media?.darkVisibility ?? media?.visibility)
        : media?.visibility) ?? 0,
    ),
    blur: media?.blur ?? 0,
    reduceMotion: reducedMotion,
    reduceTransparency: reducedTransparency,
    scheme: props.appearance.scheme,
  });
  const dynamic =
    media?.kind === 'video' &&
    media.playback === 'dynamic' &&
    composition.playMedia &&
    !hidden &&
    !failed;
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    setFailed(false);
    setPosterFailed(false);
  }, [media?.id, media?.playback]);
  const { onError } = props;
  useEffect(() => {
    if (posterFailed && !dynamic) {
      onError('背景资源无法显示，已恢复底色。请重新选择媒体。');
    } else if (failed) {
      onError('动态背景无法播放，已改用静态封面。请重新选择视频或使用静态模式。');
    } else {
      onError('');
    }
  }, [failed, posterFailed, dynamic, onError]);
  useEffect(() => {
    const root = document.documentElement;
    setBackgroundContribution(
      root,
      media === null
        ? null
        : { visibility: media.kind === 'none' ? 0 : composition.visibility, blur: media.blur },
    );
    applyAppearance(
      root,
      props.appearance,
      props.appearance.scheme,
      props.appearance.schemePreference,
    );
    return () => {
      setBackgroundContribution(root, null);
      applyAppearance(root, latest.current, latest.current.scheme, latest.current.schemePreference);
    };
  }, [media, props.appearance, composition.visibility]);
  useEffect(() => {
    const controller = new AbortController();
    let object = '';
    setUrl('');
    if (!dynamic || media?.src === undefined) {
      return undefined;
    }
    void fetch(media.src, { signal: controller.signal })
      .then((response) => response.blob())
      .then((blob) => {
        if (!controller.signal.aborted) {
          object = URL.createObjectURL(blob);
          setUrl(object);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      });
    return () => {
      controller.abort();
      if (object) {
        URL.revokeObjectURL(object);
      }
    };
  }, [dynamic, media?.src]);
  useEffect(() => {
    const element = video.current;
    if (!element || !url || !dynamic) {
      return undefined;
    }
    void element.play().catch(() => setFailed(true));
    return () => {
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [url, dynamic]);
  if (media === null || media.kind === 'none' || reducedTransparency) {
    return null;
  }
  const source = media.kind === 'video' ? media.poster : media.src;
  return createPortal(
    <div
      className={styles.background}
      aria-hidden="true"
      style={
        {
          '--background-visibility': String(composition.backgroundAlpha),
          '--background-position': `${(media.focalPoint?.x ?? 0.5) * 100}% ${(media.focalPoint?.y ?? 0.5) * 100}%`,
        } as CSSProperties
      }
    >
      {!posterFailed && source && !(dynamic && url) ? (
        <img alt="" src={source} onError={() => setPosterFailed(true)} />
      ) : null}
      {dynamic && url ? (
        <video
          ref={video}
          poster={media.poster}
          src={url}
          muted
          loop
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
        />
      ) : null}
      {failed ? <span data-background-playback="failed" /> : null}
    </div>,
    document.body,
  );
}
