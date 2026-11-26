import { createContext, useCallback, useContext, useRef, type ComponentProps } from 'react';

import { prepareImageReveal } from './image-reveal.js';

export const ImageRevealContext = createContext(false);

/** 保持原生img结构，行内图片、错误处理和调用方的ref均不改变。 */
export function ProgressiveImage({
  ref,
  revealOnMount,
  ...props
}: ComponentProps<'img'> & { revealOnMount?: boolean | undefined }) {
  const enabled = useContext(ImageRevealContext);
  const cleanup = useRef<(() => void) | undefined>(undefined);
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      cleanup.current?.();
      cleanup.current =
        image === null || !enabled ? undefined : prepareImageReveal(image, revealOnMount);
      if (typeof ref === 'function') {
        const release = ref(image);
        return () => {
          cleanup.current?.();
          if (typeof release === 'function') {
            release();
          } else {
            ref(null);
          }
        };
      }
      if (ref !== undefined && ref !== null) {
        ref.current = image;
      }
      return () => {
        cleanup.current?.();
        if (ref !== undefined && ref !== null) {
          ref.current = null;
        }
      };
    },
    // 换图时重新建立加载监听，普通重渲不能重播。
    [ref, props.src, props.srcSet, enabled, revealOnMount],
  );
  return <img {...props} alt={props.alt ?? ''} ref={attach} />;
}
