/**
 * **打包出来叫什么、窗口标题写什么。**
 *
 * `tauri.conf.json` 的 `productName` 决定 macOS 装出来是 `GoodJob.app`、Windows
 * 产物叫 `GoodJob_*`；`app.windows[0].title` 是窗口标题栏。这两处是**用户第一眼
 * 看到的名字**，而改名那一轮它们谁也没守：下一个人照着两份 `brand.ts` 改完常量、
 * 跑测试全绿，打出来的包仍是旧名字——与本次要根除的失效形态（"没有任何一处会
 * 报错"）逐字相同。
 *
 * ## 判据为什么不是"等于某个字面量"
 *
 * 写死 `'GoodJob'` 的话，这条用例在下一次改名时会红在一个与它无关的理由上（它守的
 * 不是"叫什么"，是"三处叫得一样"）。所以判据是**与 `@topos/app` 那份常量对齐**——
 * 那是界面里对用户自称的名字，装出来的包与它不一致才是真问题。
 *
 * 引 app 的源码文件而不是它的包：`topos-desktop` 不依赖 `@topos/app`（前者是壳、
 * 后者是跑在 webview 里的界面，构建期才碰面）。读那一个常量比新增一条包依赖轻得多，
 * 而这条用例要的正好只是那一个字符串。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  productName: string;
  app: { windows: { title: string }[] };
};

/** 界面那一侧对用户自称的名字（`@topos/app` 的 `src/brand.ts`）。 */
function appBrandName(): string {
  const source = readFileSync(path.join(root, '../topos-app/src/brand.ts'), 'utf8');
  return /BRAND_NAME = '([^']+)'/.exec(source)?.[1] ?? '';
}

describe('装出来的名字与界面里自称的一致', () => {
  it('产品名与窗口标题是同一个词', () => {
    expect(conf.productName).toBe(conf.app.windows[0]?.title);
  });

  it('而且与界面里那份常量对得上——不然装出来一个名字、界面里另一个', () => {
    const name = appBrandName();

    expect(name).not.toBe('');
    expect(conf.productName).toBe(name);
  });
});
