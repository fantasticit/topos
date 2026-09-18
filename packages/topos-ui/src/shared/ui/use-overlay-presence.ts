import { useEffect, useState } from 'react';

/** 视觉退场与交互关闭分离；动画结束回收，快速重开取消旧卸载期限。 */
export function useOverlayPresence(open: boolean) {
  const [present, setPresent] = useState(open);
  useEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPresent(false);
      return;
    }
    const deadline = window.setTimeout(() => setPresent(false), 260);
    return () => window.clearTimeout(deadline);
  }, [open]);
  return {
    present: open || present,
    completeExit: () => {
      if (!open) {
        setPresent(false);
      }
    },
  };
}
