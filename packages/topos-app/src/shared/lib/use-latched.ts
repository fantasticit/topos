import { useState } from 'react';

/**
 * 曾经为真即一直为真（「首次连上之后」「第一次打开之后」一类判据）。
 *
 * 用「渲染时据上一次渲染调整状态」的写法，不在渲染期改写 ref：并发渲染丢弃的那一次不会留下痕迹。
 */
export function useLatched(value: boolean): boolean {
  const [latched, setLatched] = useState(value);
  if (value && !latched) {
    setLatched(true);
  }
  return latched || value;
}
