import { BorderBeam } from 'border-beam';
import { useEffect, useState, type ReactNode } from 'react';

import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';

const BEAM_CSS = `
[data-beam="{id}"] {
  width: 100%;
  overflow: visible;
  --beam-inner-opacity: 0;
}
/* 保留零时长的结束事件，让库完成淡出，恢复动态效果时才能重新激活。 */
[data-beam="{id}"][data-still="true"] {
  animation-duration: 0s;
  animation-iteration-count: 1;
}
[data-beam="{id}"][data-still="true"]::before,
[data-beam="{id}"][data-still="true"]::after,
[data-beam="{id}"][data-still="true"] [data-beam-bloom] {
  display: none;
  animation: none;
}
`;

function surfaceState() {
  const root = document.documentElement;
  return {
    theme: root.dataset.theme === 'dark' ? ('dark' as const) : ('light' as const),
    reduced: root.dataset.motion === 'reduce',
    visible: document.visibilityState !== 'hidden',
  };
}

function useBeamSurface() {
  const [surface, setSurface] = useState(surfaceState);
  useEffect(() => {
    const update = () => setSurface(surfaceState());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-motion'],
    });
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return surface;
}

/** 装饰状态独立于编辑器，外观变化不能重挂载并丢失草稿或焦点。 */
export function ComposerBeam(props: { children: ReactNode; busy: boolean; disabled?: boolean }) {
  const [focused, setFocused] = useState(false);
  const surface = useBeamSurface();
  const reducedMotion = usePrefersReducedMotion();
  const still = reducedMotion || surface.reduced || !surface.visible || props.disabled === true;
  return (
    <BorderBeam
      size="md"
      colorVariant="colorful"
      strength={0.7}
      borderRadius={24}
      theme={surface.theme}
      active={!still && (focused || props.busy)}
      data-still={still}
      css={BEAM_CSS}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
    >
      {props.children}
    </BorderBeam>
  );
}
