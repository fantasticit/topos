import { useEffect, useRef, type ReactNode } from 'react';
import styles from './wait-feedback.module.css';

/** 动画从按下开始，每次转完才检查是否继续；减少动态效果时只保留静态图标。 */
export function RefreshIcon(props: { readonly waiting: boolean; readonly children: ReactNode }) {
  const icon = useRef<HTMLSpanElement>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const waiting = useRef(false);
  useEffect(() => {
    waiting.current = props.waiting;
    const node = icon.current;
    if (!props.waiting || node === null || animation.current !== undefined) {
      return;
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const rotate = () => {
      if (
        !waiting.current ||
        reduceMotion?.matches === true ||
        typeof node.animate !== 'function'
      ) {
        return;
      }
      const turn = node.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
        duration: 640,
        easing: 'ease-in-out',
      });
      animation.current = turn;
      turn.onfinish = () => {
        animation.current = undefined;
        rotate();
      };
    };
    rotate();
  }, [props.waiting]);
  useEffect(
    () => () => {
      waiting.current = false;
      animation.current?.cancel();
      animation.current = undefined;
    },
    [],
  );
  return (
    <span ref={icon} className={styles.refreshIcon} aria-hidden="true">
      {props.children}
    </span>
  );
}
