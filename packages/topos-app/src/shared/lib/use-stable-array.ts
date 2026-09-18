import { useRef } from 'react';

/**
 * **元素一个没变，就交回上一份数组。**
 *
 * 转录的分块每帧都重新走一遍，交给每一块的行数组因此每帧都是新造的——哪怕里面的行一个
 * 都没变（行对象只在它自己变了时才换）。拿这种数组当记忆的依赖，记忆就每帧失效。这里按
 * 元素身份比一遍，没变就把上一份交回去，下游的 `useMemo` 才有东西可认。
 *
 * 比较是 O(n) 的，调用方要确认它比要省下的那次派生便宜。
 */
export function useStableArray<T>(items: readonly T[]): readonly T[] {
  const previous = useRef(items);
  const last = previous.current;
  if (
    last !== items &&
    (last.length !== items.length || items.some((item, index) => item !== last[index]))
  ) {
    previous.current = items;
  }
  return previous.current;
}
