import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * **身份恒定、行为取最新一次渲染的回调。**
 *
 * 给 `memo` 过的子组件传事件处理器用：上游每次渲染现造一个箭头函数，子组件的 memo
 * 就永远不命中；而单纯 `useCallback(fn, [])` 冻住的是闭包，点下去调的是挂载那一刻的
 * 逻辑。这里身份钉死，实现每次提交后换成最新的那份。
 *
 * **只许在事件里调，不许在渲染期调**：实现是在提交之后才换上的，渲染期拿到的会是
 * 上一次的那份。要在渲染里用的函数（返回界面的那种）身份就该跟着依赖变，别套这一层。
 */
export function useStableCallback<A extends unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
