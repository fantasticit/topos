import { useEffect, useState } from 'react';

const MINUTE_MS = 60_000;

/**
 * **每分钟换一次的「现在」。** 给「N 分钟前」这类相对时间用：它们所在的组件是 `memo`
 * 过的，不能再指望别的更新顺带把它刷新；而每秒刷新是白做——最小的单位就是分钟。
 */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}
