import { configure } from '@testing-library/react';
import { createElement } from 'react';
import { vi } from 'vitest';

// jsdom 没有 Web Worker；真实 Monaco 与 worker 的装配由浏览器用例验证。
vi.mock('@topos/ui/shared/file-preview/ui/MonacoCodePreview.js', () => ({
  default: ({ text }: { text: string }) =>
    createElement('pre', { 'data-monaco-preview': 'test' }, text),
}));

/**
 * **等待窗对齐超时线，改的是"等多久"，不是"断言多严"。**
 *
 * `vitest.config.ts` 把 `testTimeout` 抬到了 20 秒，理由写在那儿：这个包的用例大多渲染
 * 整个 `App` 并驱动真实用户事件，根目录 `pnpm test` 六个包并行时最慢的一条要跑 4.9 秒。
 * **但 `waitFor` 不看 `testTimeout`**——它看的是 `@testing-library/dom` 自己的
 * `asyncUtilTimeout`，缺省 **1000 毫秒**（`dist/config.js` 里那个字面量）。于是一条
 * 20 秒的用例超时线，保护不了一条 1 秒的等待窗：负载一上来，先断的永远是这一档，
 * 而屏幕上打出来的是一句"元素没出现"的断言失败，看不出真正的原因是机器忙。
 *
 * 抬到 5 秒**不掩盖真卡死**，判据是两条同时成立：
 *
 *  1. 一个**永远不可能满足**的 `waitFor` 照样红，只是晚 4 秒——它红在自己的断言上，
 *     不是红在 vitest 超时上（5 秒仍远在 20 秒线内，实测过）；
 *  2. 5 秒仍然小于 `testTimeout`，因此"等待窗吃掉整条用例的时间预算"这种形态不会出现
 *     ——真挂死的用例最终仍由 20 秒那道线判。
 *
 * 唯一如实的代价：一次**本该 1 到 5 秒之间就红**的真回归（比如某个交互真的慢了 3 秒）
 * 会被判绿。
 *
 * **"这个包里没有一条用例把耗时当契约"是核过的，不是声明。** 全包扫过六个形态，
 * 逐条看过命中：
 *
 *  - `performance.now`：**零命中**；
 *  - `toBeLessThan` / `toBeGreaterThan`：全部落在**长度、对比度、条数、下标**上，
 *    没有一条比的是墙钟；
 *  - `Date.now() -`：除用例**自己的轮询退出条件**（`while (Date.now() - started <= 5_000)`
 *    ——那是等待的上限，不是对延迟的断言）之外，`sidebar-task-metadata.test.tsx` 还拿它
 *    **造夹具时间戳**，而那条用例开着 `vi.useFakeTimers()` + `setSystemTime`，读的是假钟；
 *  - `elapsed`：只在产品代码里（`SidebarSessionRow.tsx` 把时间戳格式化成"几分钟前"）；
 *  - `duration`：三处 `durationMs` 全是**夹具里写死的数**走一遍格式化，与真实耗时无关
 *    （`use-history-durations.test.tsx` 的 999 / 888 / 48_009、`transcript-time.test.tsx`
 *    的 10_600、`replay-center.test.tsx` 同形）；
 *  - **唯一一条真在比毫秒数的**是 `host-late-endpoint.test.ts`（断退避在变长，
 *    `slept[last] > slept[0]`）——但那里的 `pause` 是个只记录入参的桩，一次真觉都没睡，
 *    比的是**算出来的退避值**而不是墙钟，同样不受这一格影响。
 *
 * **这份枚举被独立复核过一次，上面三条括号里的补充就是那次补进来的。** 一句"我全扫过了"
 * 配一份不全的清单，比不写更坏——下一个人复核时会先怀疑结论。
 *
 * 那笔代价因此换来的是"红了就是真的有问题"，与 `testTimeout` 那次抬升是同一笔账。
 *
 * **顺带说清这一格的性质：它把散落的局部补丁收成一处，不是新开一个宽度。**
 * 那道 1 秒线在这个包里早就绕不过去了——**17 个用例文件**各自手写着上面那种 5 秒轮询
 * 循环，`summon-single-truth.test.tsx` 更是**5 处**逐个写着 `{ timeout: 5_000 }` 去覆盖它
 * （改动之后它们成了这一格的旁证：全包唯一的局部覆盖，值与这里一模一样）。
 * 5 秒不是这里新挑的数，是这个包**已经在用**的那个数。
 */
configure({ asyncUtilTimeout: 5_000 });

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }),
});

class ResizeObserverStub {
  observe(): void {
    return undefined;
  }
  unobserve(): void {
    return undefined;
  }
  disconnect(): void {
    return undefined;
  }
}

Object.defineProperty(window, 'ResizeObserver', {
  writable: true,
  value: ResizeObserverStub,
});

const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = ((element: Element, pseudoElt?: string | null) => {
  if (pseudoElt) {
    return {
      overflow: 'scroll',
      overflowX: 'hidden',
      overflowY: 'scroll',
      width: '0px',
      getPropertyValue: () => '',
    } as unknown as CSSStyleDeclaration;
  }
  return computed(element);
}) as typeof window.getComputedStyle;

const layoutBox: DOMRect = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 800,
  bottom: 24,
  width: 800,
  height: 24,
  toJSON() {
    return this;
  },
};

function clientRects(): DOMRectList {
  const list = [layoutBox] as unknown as DOMRectList;
  Object.assign(list, {
    item: (index: number) => (index === 0 ? layoutBox : null),
    length: 1,
  });
  return list;
}

window.scrollBy = () => undefined;
window.scrollTo = () => undefined;

document.elementFromPoint = () => document.body;

Range.prototype.getBoundingClientRect = () => layoutBox;
Range.prototype.getClientRects = () => clientRects();
Element.prototype.getBoundingClientRect = () => layoutBox;
Element.prototype.getClientRects = () => clientRects();
Object.defineProperty(Text.prototype, 'getBoundingClientRect', {
  configurable: true,
  value: () => layoutBox,
});
Object.defineProperty(Text.prototype, 'getClientRects', {
  configurable: true,
  value: () => clientRects(),
});
