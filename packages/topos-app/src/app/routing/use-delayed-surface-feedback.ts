import { useEffect, useState } from 'react';

const FEEDBACK_DELAY_MS = 150;

/** 快速就绪的页面不显示占位；持续加载才给出视觉反馈。 */
export function useDelayedSurfaceFeedback(ready: boolean, delayed: boolean): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (ready) {
      setVisible(false);
      return;
    }
    if (!delayed) {
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), FEEDBACK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready, delayed]);

  return !ready && (!delayed || visible);
}
