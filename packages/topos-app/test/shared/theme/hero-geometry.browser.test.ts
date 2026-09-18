/**
 * **把预言机跟真引擎对一遍账。**
 *
 * `hero-geometry.ts` 的头注释写着「要证明浏览器里就是这样只能起真浏览器」。这份用例
 * 就是那句话的兑现：同一条 `background-position` 交给 Chromium 算一遍、交给求值器算
 * 一遍，两边必须落在同一个数上。
 *
 * **对照的方式是让求值器去读引擎自己的输出**：`getComputedStyle` 吐回来的是一条被
 * 引擎重写过的串（`calc(5e-7 * 100%)` 出来是 `5e-05%`，`center` 出来是 `50%`），
 * 与喂进去的那条并不同形。两条不同形的串被同一个求值器算成同一个数，才叫对上账。
 *
 * **顺带钉死「CSS 收不收指数写法」**：一轮评审曾在求值器身上验证这件事，因而把一个
 * 不存在的产品缺陷报成了待修项。这里由引擎自己回答。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。这一支不在 `pnpm test` 的范围内
 *（主配置排掉了 `*.browser.test.ts`），所以同目录的 `hero-geometry.test.ts` 另外
 * 钉了一份不依赖浏览器的期望值——那一份才是日常门禁上的防线。
 */
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { positionOf } from './hero-geometry.js';

/** 喂给引擎的写法。每一条 `source` 都含指数部分，`plain` 是同一条式子的十进制写法。 */
const CASES: readonly { readonly source: string; readonly plain: string }[] = [
  {
    source: 'calc(5e-7 * 100%) calc(0.5 * 100%)',
    plain: 'calc(0.0000005 * 100%) calc(0.5 * 100%)',
  },
  { source: 'calc(1E3 * 1%) calc(2.5e+2 * 1%)', plain: 'calc(1000 * 1%) calc(250 * 1%)' },
  { source: 'calc(2e1% + 1.5e1px) calc(5e-1 * 100%)', plain: 'calc(20% + 15px) calc(0.5 * 100%)' },
  { source: 'calc(1e2% - 2e1%) center', plain: 'calc(100% - 20%) center' },
];

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
});

async function resolveInEngine(
  values: readonly string[],
): Promise<readonly { readonly supported: boolean; readonly computed: string }[]> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  try {
    await page.setContent('<div id="probe" style="width:1000px;height:600px"></div>');
    return await page.evaluate((list: readonly string[]) => {
      const probe = document.getElementById('probe') as HTMLElement;
      return list.map((value) => {
        // 先清空：一条被判作废的声明会留着上一轮的值，那样读回来的是别人的数。
        probe.style.backgroundPosition = '';
        probe.style.backgroundPosition = value;
        return {
          supported: CSS.supports('background-position', value),
          computed: getComputedStyle(probe).backgroundPosition,
        };
      });
    }, values);
  } finally {
    await page.close();
  }
}

it('指数写法在真引擎里生效，且求值器与它算出同一个数', async () => {
  const resolved = await resolveInEngine(CASES.map((one) => one.source));

  for (const [at, one] of CASES.entries()) {
    const engine = resolved[at] as { readonly supported: boolean; readonly computed: string };
    expect(engine.supported, one.source).toBe(true);
    // 声明没被作废：作废的现象是计算值退回初始的 `0% 0%`，而这几条都不是那个数。
    expect(engine.computed, one.source).not.toBe('0% 0%');

    const fromEngine = positionOf(engine.computed);
    const fromHelper = positionOf(one.source);
    for (const axis of ['x', 'y'] as const) {
      expect(fromHelper[axis].percent, `${one.source} ${axis}`).toBeCloseTo(
        fromEngine[axis].percent,
        10,
      );
      expect(fromHelper[axis].px, `${one.source} ${axis}`).toBeCloseTo(fromEngine[axis].px, 10);
    }
  }
});

it('指数写法与同值的十进制写法在引擎里逐位相同', async () => {
  const resolved = await resolveInEngine([
    ...CASES.map((one) => one.source),
    ...CASES.map((one) => one.plain),
  ]);

  for (const [at, one] of CASES.entries()) {
    const exponent = resolved[at] as { readonly computed: string };
    const decimal = resolved[at + CASES.length] as { readonly computed: string };
    expect(exponent.computed, one.source).toBe(decimal.computed);
  }
});
