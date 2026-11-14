import { useEffect, useRef, useState } from 'react';

export const WAIT_FEEDBACK_DELAY_MS = 300;
export const WAIT_FEEDBACK_MINIMUM_MS = 500;

/** 只控制反馈的视觉时序；请求、结果和操作门闩独立于这个标志。 */
export function useWaitIndicator(
  active: boolean,
  delayMs = WAIT_FEEDBACK_DELAY_MS,
  minimumMs = WAIT_FEEDBACK_MINIMUM_MS,
): boolean {
  const [visible, setVisible] = useState(false);
  const visibleSince = useRef<number | undefined>(undefined);

  useEffect(() => {
    const show = () => {
      visibleSince.current = Date.now();
      setVisible(true);
    };
    const hide = () => {
      visibleSince.current = undefined;
      setVisible(false);
    };

    if (active) {
      if (visibleSince.current !== undefined) {
        return;
      }
      if (delayMs === 0) {
        show();
        return;
      }
      const timer = setTimeout(show, delayMs);
      return () => clearTimeout(timer);
    }

    const started = visibleSince.current;
    if (started === undefined) {
      return;
    }
    const remaining = minimumMs - (Date.now() - started);
    if (remaining <= 0) {
      hide();
      return;
    }
    const timer = setTimeout(hide, remaining);
    return () => clearTimeout(timer);
  }, [active, delayMs, minimumMs]);

  return visible;
}
