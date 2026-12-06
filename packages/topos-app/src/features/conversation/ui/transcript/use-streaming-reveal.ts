import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import {
  startPace,
  stepPace,
  withRenderCost,
} from '@/features/conversation/model/transcript/streaming-reveal.js';

/**
 * 流式正文按帧匀速放出（节奏判据在 `streaming-reveal.ts`）。
 *
 * 只管「显示到哪」：挂载时已有的正文一次给全（重开会话、滚出视口再滚回都不重放）；
 * 不再流式时直接给全文。复制与搜索读的是行上的全文，不经过这里。
 */
export function useStreamingReveal(text: string, live: boolean): string {
  const [shown, setShown] = useState(text);
  const pace = useRef(startPace(text.length, performance.now()));
  const latest = useRef({ text, shown });
  latest.current = { text, shown };
  const publishedAt = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (publishedAt.current !== undefined) {
      pace.current = withRenderCost(pace.current, performance.now() - publishedAt.current);
      publishedAt.current = undefined;
    }
  }, [shown]);
  const pending = live && shown !== text;
  useEffect(() => {
    if (!pending) {
      return undefined;
    }
    let frame = 0;
    const tick = (now: number): void => {
      const current = latest.current;
      const next = stepPace(pace.current, current.text, current.shown, now);
      if (next !== pace.current) {
        pace.current = next;
        publishedAt.current = performance.now();
        setShown(current.text.slice(0, next.shown));
      }
      if (next.shown < current.text.length) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  return live ? shown : text;
}
