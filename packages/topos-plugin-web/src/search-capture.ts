/**
 * 结果卡的侧通道（`openspec/changes/topos-web-config-ui` design §3.1）：`web_search` 执行收尾时把结构化结果按
 * **入参对象**登记在这里，执行后拦截点再按同一个对象取走。
 *
 * 为什么按入参对象作键：工具不知道自己的调用标识，而执行前拦截点的载荷带着调用标识与「执行用的就是它」的
 * 那一份入参（同一个对象引用）。同一次响应里两个逐字相同的调用也是两个对象，不会串；`WeakMap` 不阻止回收。
 * 入参不是对象时登记不了，卡片不发，通用工具行照常。
 */
import type { SearchFailureReason, WebSource } from './types.js';

export type SearchCapture =
  | {
      readonly kind: 'done';
      readonly queries: readonly string[];
      readonly sources: readonly WebSource[];
      readonly truncated: boolean;
    }
  | {
      readonly kind: 'failed';
      readonly queries: readonly string[];
      readonly reason: SearchFailureReason;
    };

const captures = new WeakMap<object, SearchCapture>();

function keyOf(input: unknown): object | undefined {
  return typeof input === 'object' && input !== null ? input : undefined;
}

export function recordSearchCapture(input: unknown, capture: SearchCapture): void {
  const key = keyOf(input);
  if (key !== undefined) {
    captures.set(key, capture);
  }
}

/** 取走并删除；没有登记过返回 `undefined`。 */
export function takeSearchCapture(input: unknown): SearchCapture | undefined {
  const key = keyOf(input);
  if (key === undefined) {
    return undefined;
  }
  const capture = captures.get(key);
  captures.delete(key);
  return capture;
}
